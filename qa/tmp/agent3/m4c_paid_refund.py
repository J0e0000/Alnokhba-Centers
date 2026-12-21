"""M4c: open ad-hoc session for g1 group, attend a member, pay session-linked, execute policy A → verify cash refund path."""
import sys, json, sqlite3
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, pp

out = {"checks": []}
def rec(name, ok, detail):
    out["checks"].append({"name": name, "ok": ok, "detail": detail})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {pp(detail, 400)}")

m = mgr()
db = sqlite3.connect("/home/z/my-project/qa/staging.db")
G1 = "cmxwusxuy0024vlkhbg1l3ghi"
stu = db.execute("SELECT sg.studentId, s.name FROM StudentGroup sg JOIN Student s ON s.id=sg.studentId WHERE sg.groupId=? AND sg.status='ACTIVE' AND s.status='ACTIVE' LIMIT 1", (G1,)).fetchone()
print("g1 member:", stu)

# 1. open ad-hoc session for g1 today
op = m.call("POST", "/api/sessions", {"groupId": G1, "date": "2026-12-21", "startTime": "21:00", "endTime": "22:00"})
rec("POST /api/sessions open session for g1", op["status"] in (200, 201), {"status": op["status"], "body": pp(op["body"], 300)})
S3 = (op["body"] or {}).get("session", {}).get("id") if isinstance(op["body"], dict) else None
if not S3 and isinstance(op["body"], dict):
    S3 = op["body"].get("id")
print("S3 =", S3)

if S3 and stu:
    sid = stu[0]
    # 2. attend member
    att = m.call("POST", "/api/reception/attend", {"targets": [{"sessionId": S3}], "studentId": sid, "status": "PRESENT"})
    rec("attend member on S3", att["status"] in (200, 201), {"status": att["status"], "body": pp(att["body"], 250)})
    # 3. session-linked payment 100 EGP
    pay = m.call("POST", "/api/payments", {"studentId": sid, "amount": 100, "method": "CASH", "sessionId": S3})
    rec("session-linked payment 100EGP on S3", pay["status"] in (200, 201), {"status": pay["status"], "body": pp(pay["body"], 220)})
    # 4. preview policy A
    pv = m.call("GET", f"/api/refunds/lecture?sessionId={S3}&policy=A")
    rows = pv["body"].get("rows", [])
    row0 = rows[0] if rows else None
    rec("preview A: paid=100EGP for attended member", row0 and row0.get("paid") == 10000 and row0.get("charged", 0) == 10000, {"row": pp(row0, 250)})
    out["preview_A_s3"] = rows
    # 5. execute policy A
    ex = m.call("POST", "/api/refunds/lecture", {"sessionId": S3, "policy": "A", "reason": "اختبار سياسة A على طالب مدفوع"})
    rec("execute policy A on S3", ex["status"] in (200, 201), {"status": ex["status"], "body": pp(ex["body"], 400)})
    out["exec_A_s3"] = ex["body"]
    # 6. verify refund row: cash refund of paid (100EGP) OR charge void covering charge; per applyLecturePolicy A: cash=paid, wallet=0, chargeVoid for charged
    rr = db.execute("SELECT amount, cashAmount, walletAmount, chargeVoidTxnId, status FROM Refund WHERE sessionId=? AND studentId=?", (S3, sid)).fetchone()
    rec("Refund row: cash 100EGP + charge void", rr and rr[1] == 10000 and rr[0] == 10000 and rr[3], {"row": rr})
    # void txn of the charge
    if rr and rr[3]:
        vt = db.execute("SELECT type, amount, refTxnId FROM StudentTransaction WHERE id=?", (rr[3],)).fetchone()
        charge_amt = db.execute("SELECT amount FROM StudentTransaction WHERE id=?", (vt[2],)).fetchone()[0] if vt and vt[2] else None
        rec("charge-void txn created (opposite of charge)", vt and charge_amt is not None and vt[1] == -charge_amt or (vt and vt[1] == abs(charge_amt or 0)),
            {"void_txn": vt, "original_charge_amount": charge_amt})
    # balance math: pay +100, charge -100, refund cash -100 cash + void +100? verify consistency
    bal = db.execute("SELECT SUM(amount) FROM StudentTransaction WHERE studentId=?", (sid,)).fetchone()[0]
    print("   student ledger sum (balance):", bal)

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/m4c_results.json", "w"), ensure_ascii=False, indent=1, default=str)
