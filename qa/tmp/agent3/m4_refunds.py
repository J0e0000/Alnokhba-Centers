"""M4: Refunds — SINGLE partial split, over-refund 409, reverse, CSV, summary, lecture cancel A/C preview + C execute, E without capability."""
import sys, json
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, rec_rich, pp
import urllib.request, urllib.error

out = {"checks": []}
def rec(name, ok, detail):
    out["checks"].append({"name": name, "ok": ok, "detail": detail})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {pp(detail, 450)}")

m = mgr()
poor_tok = "f8fcf094380f6cd0330df45c93bcb25b2102089171077630"
def poor_call(method, path, data=None):
    req = urllib.request.Request("http://127.0.0.1:4311" + path, method=method,
        data=json.dumps(data, ensure_ascii=False).encode() if data is not None else None,
        headers={"Content-Type": "application/json", "Cookie": f"nokhba_session={poor_tok}"})
    try:
        r = urllib.request.urlopen(req, timeout=30); status = r.status; payload = r.read()
    except urllib.error.HTTPError as e:
        status = e.code; payload = e.read()
    try: body = json.loads(payload.decode())
    except Exception: body = {"_raw": payload.decode("utf-8", "replace")[:200]}
    return {"status": status, "body": body}

# ---------- baseline summary ----------
base = m.call("GET", "/api/refunds?summary=1")
rec("GET refunds summary (manager)", base["status"] == 200, {"status": base["status"], "totals": pp(base["body"].get("totals"), 300)})
out["baseline_totals"] = base["body"].get("totals")
baseline_completed = (base["body"].get("totals") or {}).get("COMPLETED", {}).get("amount", 0)
print("baseline COMPLETED amount (piastres):", baseline_completed)

# ---------- 1. partial split refund on unrefunded payment ----------
ORIG = "cmxwusy4204invlkhfgveyxek"   # 6000 piastres = 60 EGP, student cmxwusxw800mxvlkhbmc2dx6p
STU = "cmxwusxw800mxvlkhbmc2dx6p"
bal_before = m.call("GET", f"/api/students/{STU}")["body"].get("balance")
r1 = m.call("POST", "/api/refunds", {"studentId": STU, "origTxnId": ORIG, "cashEgp": 10, "walletEgp": 5, "reason": "اختبار استرداد منقسم نقدي+محفظة"}, headers={"Idempotency-Key": "qa-agent3-split-1"})
rec("POST refund split cash10+wallet5", r1["status"] in (200, 201), {"status": r1["status"], "body": pp(r1["body"], 350)})
out["split_refund"] = r1["body"]
bal_after = m.call("GET", f"/api/students/{STU}")["body"].get("balance")
rec("wallet part only changes balance? (cash part -10EGP expected, wallet record-only)",
    isinstance(bal_before, (int, float)) and (bal_before - bal_after == 1000),
    {"bal_before": bal_before, "bal_after": bal_after, "expected_drop_piastres": 1000})

# idempotency replay: same key → same result, no double
r1b = m.call("POST", "/api/refunds", {"studentId": STU, "origTxnId": ORIG, "cashEgp": 10, "walletEgp": 5, "reason": "اختبار استرداد منقسم نقدي+محفظة"}, headers={"Idempotency-Key": "qa-agent3-split-1"})
replayed = r1b["status"] in (200, 201) and (r1b["body"].get("refundId") == r1["body"].get("refundId"))
rec("idempotency replay returns same refund", replayed, {"status": r1b["status"], "first": r1["body"].get("refundId"), "replay": r1b["body"].get("refundId") if isinstance(r1b["body"], dict) else "?"})

# ---------- 2. over-refund → 409 ----------
r2 = m.call("POST", "/api/refunds", {"studentId": STU, "origTxnId": ORIG, "cashEgp": 46, "walletEgp": 5, "reason": "اختبار استرداد زائد عن الدفعة"})
rec("over-refund (46+5 > 60 remaining 45) → 409", r2["status"] == 409, {"status": r2["status"], "body": pp(r2["body"], 250)})

# cumulative to exactly original then further refund → 409
r3 = m.call("POST", "/api/refunds", {"studentId": STU, "origTxnId": ORIG, "cashEgp": 45, "walletEgp": 0, "reason": "استكمال باقي الدفعة"})
rec("cumulative refund to full original (45) OK", r3["status"] in (200, 201), {"status": r3["status"], "body": pp(r3["body"], 250)})
r4 = m.call("POST", "/api/refunds", {"studentId": STU, "origTxnId": ORIG, "cashEgp": 1, "walletEgp": 0, "reason": "محاولة بعد استنفاد الدفعة"})
rec("refund after exhaustion → 409", r4["status"] == 409, {"status": r4["status"], "body": pp(r4["body"], 250)})

# negative amount
r5 = m.call("POST", "/api/refunds", {"studentId": STU, "cashEgp": -5, "reason": "مبلغ سالب"})
rec("negative cashEgp → 400", r5["status"] == 400, {"status": r5["status"], "body": pp(r5["body"], 200)})

# free-form cash refund above balance → 400 (pick student with tiny balance)
r6 = m.call("POST", "/api/refunds", {"studentId": STU, "cashEgp": 99999, "reason": "نقدي بدون دفعة أكبر من الرصيد"})
rec("free-form cash > balance → 400", r6["status"] == 400, {"status": r6["status"], "body": pp(r6["body"], 250)})

# ---------- 3. reverse the split refund ----------
split_id = (r1["body"] or {}).get("refundId") if isinstance(r1["body"], dict) else None
if split_id:
    rv = m.call("PATCH", "/api/refunds", {"id": split_id, "reason": "عكس اختبار الاسترداد المنقسم"})
    rec("PATCH reverse completed refund", rv["status"] == 200, {"status": rv["status"], "body": pp(rv["body"], 300)})
    lst = m.call("GET", f"/api/refunds?studentId={STU}")
    orig_row = [x for x in lst["body"]["refunds"] if x["id"] == split_id]
    rec("refund row now REVERSED", orig_row and orig_row[0]["status"] == "REVERSED", {"status": orig_row[0]["status"] if orig_row else None, "reversalId": orig_row[0].get("reversalId") if orig_row else None})
    rv2 = m.call("PATCH", "/api/refunds", {"id": split_id, "reason": "محاولة عكس تاني"})
    rec("double reverse → 409", rv2["status"] == 409, {"status": rv2["status"], "body": pp(rv2["body"], 200)})

# ---------- 4. CSV export + guard ----------
import http.client
def raw_get(path, cookie):
    conn = http.client.HTTPConnection("127.0.0.1", 4311, timeout=30)
    conn.request("GET", path, headers={"Cookie": f"nokhba_session={cookie}", "Accept": "*/*"})
    resp = conn.getresponse()
    return resp.status, resp.read(), dict(resp.headers)
mgr_tok = "abdcc18cc4782797bb8095b5a5e9714ce804895d50daa742"
rich_tok = "acd81386d9895a4802600249b0be6843cbb75a78447c9784"
st, bodyb, hd = raw_get("/api/refunds?format=csv", mgr_tok)
csv_ok = st == 200 and b"RF_ID" in bodyb
rec("CSV export as manager", csv_ok, {"status": st, "content-type": hd.get("content-type"), "bytes": len(bodyb), "head": bodyb[:200].decode("utf-8", "replace")})
st2, bodyb2, _ = raw_get("/api/refunds?format=csv", rich_tok)
rec("CSV export as receptionist → 403", st2 == 403, {"status": st2, "body": bodyb2[:150].decode("utf-8", "replace")})

# ---------- 5. summary consistency vs DB ----------
summ = m.call("GET", "/api/refunds?summary=1")
import sqlite3
db = sqlite3.connect("/home/z/my-project/qa/staging.db")
row = db.execute("SELECT COUNT(*) c, SUM(amount) a, SUM(cashAmount) cash, SUM(walletAmount) w FROM Refund WHERE centerId=? AND status='COMPLETED'", ("cmxwusxme0000vlkhfzvjspcy",)).fetchone()
api_completed = (summ["body"]["totals"] or {}).get("COMPLETED", {})
rec("summary COMPLETED matches DB (count+amount)", api_completed.get("count") == row[0] and api_completed.get("amount") == row[1],
    {"api": api_completed, "db": {"count": row[0], "amount": row[1], "cash": row[2], "wallet": row[3]}})

# ---------- 6. lecture cancellation ----------
S2 = "cmxwusxzg01yavlkh0vcbdwv9"
students4 = ["cmxwusxvw009rvlkhp8feszj3", "cmxwusxvw009svlkhs90qcbjf", "cmxwusxvw009tvlkh5ihe9u34", "cmxwusxvw009uvlkhpw2lvg8k"]
att = m.call("POST", "/api/reception/attend", {"sessionId": S2, "studentIds": students4, "status": "PRESENT", "method": "MANUAL"})
rec("attend 4 students on S2", att["status"] in (200, 201), {"status": att["status"], "body": pp(att["body"], 300)})

pvA = m.call("GET", f"/api/refunds/lecture?sessionId={S2}&policy=A")
rec("GET lecture preview policy A", pvA["status"] == 200, {"status": pvA["status"], "rows": len(pvA["body"].get("rows", [])), "sample": pp((pvA["body"].get("rows") or [{}])[0], 250)})
pvC = m.call("GET", f"/api/refunds/lecture?sessionId={S2}&policy=C&cashSharePercent=50")
rec("GET lecture preview policy C 50%", pvC["status"] == 200, {"status": pvC["status"], "rows": len(pvC["body"].get("rows", [])), "sample": pp((pvC["body"].get("rows") or [{}])[0], 250)})
out["preview_A"] = pvA["body"].get("rows")
out["preview_C"] = pvC["body"].get("rows")

# policy E without capability → 400
pE = m.call("POST", "/api/refunds/lecture", {"sessionId": S2, "policy": "E", "reason": "إلغاء بدون استرداد اختبار", "confirmText": "أؤكد الإلغاء بدون استرداد"})
rec("policy E without capability → 400", pE["status"] == 400, {"status": pE["status"], "body": pp(pE["body"], 250)})

# execute policy C on S2 (split 50% cash)
pC = m.call("POST", "/api/refunds/lecture", {"sessionId": S2, "policy": "C", "cashSharePercent": 50, "reason": "إلغاء الحصة اختبار سياسة C"})
rec("POST lecture cancel policy C", pC["status"] == 200, {"status": pC["status"], "body": pp(pC["body"], 600)})
out["lecture_C_result"] = pC["body"]

# verify session CANCELLED
sess = m.call("GET", "/api/sessions")
s2row = [s for s in sess["body"].get("sessions", []) if s["id"] == S2]
rec("session S2 now CANCELLED", s2row and s2row[0].get("status") == "CANCELLED", {"s2": pp(s2row[0], 200) if s2row else None})

# refund rows per student
lr = m.call("GET", f"/api/refunds?sessionId={S2}")
rows = lr["body"]["refunds"]
rec("per-student Refund rows for S2 (4)", len(rows) >= 4, {"count": len(rows), "policies": list({r["policy"] for r in rows}), "statuses": list({r["status"] for r in rows})})
for r in rows[:5]:
    print("   refund row:", pp(r, 260))

# double-cancel → 409 (session no longer OPEN)
pC2 = m.call("POST", "/api/refunds/lecture", {"sessionId": S2, "policy": "A", "reason": "إلغاء تاني لنفس الحصة"})
rec("re-cancel non-OPEN session → 409", pC2["status"] == 409, {"status": pC2["status"], "body": pp(pC2["body"], 200)})

# charge voids: DB check — void txns (REFUND type refTxnId→CHARGE) exist
voids = db.execute("SELECT COUNT(*) FROM StudentTransaction WHERE centerId=? AND type='REFUND' AND refTxnId IN (SELECT id FROM StudentTransaction WHERE sessionId=?)", ("cmxwusxme0000vlkhfzvjspcy", S2)).fetchone()[0]
rec("charge-void txns created for S2 charges", voids >= 1, {"void_txn_count": voids})
# Refund rows have chargeVoidTxnId set
cvrows = db.execute("SELECT policy, status, amount, cashAmount, walletAmount, chargeVoidTxnId FROM Refund WHERE sessionId=?", (S2,)).fetchall()
out["s2_refund_rows"] = [dict(zip(("policy","status","amount","cashAmount","walletAmount","chargeVoidTxnId"), r)) for r in cvrows]
print("   S2 Refund rows:", out["s2_refund_rows"])

# refunds by receptionist → 403
rpoor = poor_call("POST", "/api/refunds", {"studentId": STU, "cashEgp": 1, "reason": "كاشير بدون صلاحية"})
rec("poor receptionist POST /api/refunds → 403", rpoor["status"] == 403, {"status": rpoor["status"], "body": pp(rpoor["body"], 200)})

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/m4_results.json", "w"), ensure_ascii=False, indent=1, default=str)
