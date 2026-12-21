"""M4b addendum: attend with correct shape, policy A execute on S1 with paid+charged students, void txn verification."""
import sys, json, sqlite3
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, pp

out = {"checks": []}
def rec(name, ok, detail):
    out["checks"].append({"name": name, "ok": ok, "detail": detail})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {pp(detail, 400)}")

m = mgr()
S1 = "cmxwusxzf01y8vlkhjpzbqhyt"
stuA = "cmxwusxvw009wvlkhkvb872s1"  # 20255
stuB = "cmxwusxvw009xvlkhnnqmiovq"  # 20256

# 1. attend correctly shaped (batch of 2)
att = m.call("POST", "/api/reception/attend", {"targets": [{"sessionId": S1}], "studentIds": [stuA, stuB], "status": "PRESENT"})
rec("attend batch 2 on S1 (targets shape)", att["status"] in (200, 201), {"status": att["status"], "body": pp(att["body"], 350)})

# 2. make stuA a PAID student for S1 (payment linked to session)
pay = m.call("POST", "/api/payments", {"studentId": stuA, "amount": 100, "method": "CASH", "sessionId": S1})
rec("payment 100EGP linked to S1 for stuA", pay["status"] in (200, 201), {"status": pay["status"], "body": pp(pay["body"], 300)})

# 3. preview policy A on S1
pvA = m.call("GET", f"/api/refunds/lecture?sessionId={S1}&policy=A")
rows = {r["studentId"]: r for r in pvA["body"].get("rows", [])}
rec("preview A has stuA with paid=100EGP", stuA in rows and rows[stuA].get("paid") == 10000, {"stuA_row": pp(rows.get(stuA), 250)})
rec("preview A charged students get chargeVoid", stuB in rows and rows[stuB].get("charged", 0) == 10000 and rows[stuB].get("chargeVoid") is True, {"stuB_row": pp(rows.get(stuB), 250)})
out["preview_A_s1"] = pvA["body"].get("rows")

# 4. execute policy A
exA = m.call("POST", "/api/refunds/lecture", {"sessionId": S1, "policy": "A", "reason": "إلغاء الحصة اختبار سياسة A"})
rec("POST lecture cancel policy A", exA["status"] in (200, 201), {"status": exA["status"], "body": pp(exA["body"], 500)})
out["lecture_A_result"] = exA["body"]

# 5. verify
sess = m.call("GET", "/api/sessions")
s1row = [s for s in sess["body"].get("sessions", []) if s["id"] == S1]
rec("session S1 CANCELLED", s1row and s1row[0].get("status") == "CANCELLED", {"status": s1row[0].get("status") if s1row else None})

lr = m.call("GET", f"/api/refunds?sessionId={S1}")
rows2 = lr["body"]["refunds"]
a_row = [r for r in rows2 if r["policy"] == "LECTURE_A"]
rec("LECTURE_A refund rows on S1", len(a_row) >= 2, {"count": len(a_row)})
# stuA: paid 100EGP → refund cash 100EGP? per policy A 100% cash of paid
stuA_row = [r for r in a_row if r.get("student") and r["student"]["id"] == stuA]
rec("paid student refunded cash 100EGP", stuA_row and stuA_row[0]["cashAmount"] == 10000 and stuA_row[0]["amount"] == 10000,
    {"row": pp(stuA_row[0], 300) if stuA_row else None})
# stuB: charged → chargeVoid
db = sqlite3.connect("/home/z/my-project/qa/staging.db")
r_ = db.execute("SELECT amount, cashAmount, walletAmount, chargeVoidTxnId FROM Refund WHERE sessionId=? AND studentId=?", (S1, stuB)).fetchone()
rec("charged student gets charge-void (0 amount + void txn)", r_ and r_[0] == 0 and r_[3], {"row": r_})

# void txn type verification
vt = db.execute("SELECT id, type, amount, refTxnId FROM StudentTransaction WHERE id=?", (r_[3],)).fetchone() if r_ else None
rec("void txn exists and references charge", vt is not None and vt[3], {"void_txn": vt})
if vt:
    print("   void txn:", vt)
# cash refund txn for stuA exists (REFUND negative cash)
if stuA_row:
    ct = db.execute("SELECT id, type, amount FROM StudentTransaction WHERE id=?", (stuA_row[0].get("id"),)).fetchone()
    print("   (info) refund row id:", ct)

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/m4b_results.json", "w"), ensure_ascii=False, indent=1, default=str)
