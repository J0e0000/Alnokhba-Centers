"""M3: Approvals — list pending, create REFUND/ADJUSTMENT as poor, decide as manager."""
import sys, json
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, rec_rich, pp
import urllib.request, urllib.error, http.cookiejar

BASE = "http://127.0.0.1:4311"
CREDS = json.load(open("/home/z/my-project/qa/staging-credentials.json"))

def client_with_token(token):
    """Direct token-cookie client (poor login password mismatch workaround)."""
    class C: pass
    c = C()
    c.label = "poor-token"
    def call(method, path, data=None):
        req = urllib.request.Request(BASE + path, method=method,
            data=json.dumps(data, ensure_ascii=False).encode() if data is not None else None,
            headers={"Content-Type": "application/json", "Cookie": f"nokhba_session={token}"})
        try:
            r = urllib.request.urlopen(req, timeout=30); status = r.status; payload = r.read()
        except urllib.error.HTTPError as e:
            status = e.code; payload = e.read()
        try: body = json.loads(payload.decode())
        except Exception: body = {"_nonjson": payload.decode("utf-8", "replace")[:300]}
        return {"status": status, "body": body}
    c.call = call
    return c

poor_tok = [x for x in CREDS["users"] if x["username"].startswith("qa-rec-poor-")][0]["token"]
poor = client_with_token(poor_tok)
m = mgr()
out = {"checks": []}

def rec(name, ok, detail):
    out["checks"].append({"name": name, "ok": ok, "detail": detail})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {pp(detail, 420)}")

# 0. verify poor token works
who = poor.call("GET", "/api/auth")
rec("poor token auth works", who["status"] == 200 and who["body"].get("user", {}).get("role") == "RECEPTIONIST", {"status": who["status"], "user": who["body"].get("user", {}).get("username")})

# 1. approvals list as manager
al = m.call("GET", "/api/approvals")
reqs = al["body"].get("requests", [])
pending = [r for r in reqs if r.get("status") == "PENDING"]
rec("approvals list 200 + isManager", al["status"] == 200 and al["body"].get("isManager") is True,
    {"status": al["status"], "isManager": al["body"].get("isManager"), "pendingCount": al["body"].get("pendingCount"), "total": len(reqs)})
print("  pending types:", [(r["type"], r.get("number")) for r in pending])
out["pending_types"] = [(r["type"], r.get("number")) for r in pending]

# non-manager listing scope=mine
pr_mine = poor.call("GET", "/api/approvals?scope=mine")
rec("poor approvals?scope=mine 200", pr_mine["status"] == 200, {"status": pr_mine["status"], "count": len(pr_mine["body"].get("requests", []))})

# poor cannot decide
if pending:
    pr_decide = poor.call("PATCH", "/api/approvals", {"id": pending[0]["id"], "action": "approve"})
    rec("poor decide → 403", pr_decide["status"] == 403, {"status": pr_decide["status"], "body": pp(pr_decide["body"], 200)})

# 2. find a student with balance to refund (from payments)
pay = m.call("GET", "/api/payments")
payments = pay["body"].get("payments", [])
student_with_balance = None
for p in payments[:10]:
    sid = p.get("studentId")
    if sid:
        sd = m.call("GET", f"/api/students/{sid}")
        b = sd["body"]
        bal = b.get("balance") if isinstance(b, dict) else None
        if isinstance(bal, (int, float)) and bal > 0:
            student_with_balance = {"id": sid, "name": b.get("student", b).get("name") if isinstance(b.get("student", b), dict) else b.get("name"), "balance": bal}
            break
if not student_with_balance:
    # fallback: known seeded student (credentials file "first") — computed balance 150 EGP
    student_with_balance = {"id": "cmxwusxvm002tvlkhmxc5q9mn", "name": "طالب QA 20000", "balance": "computed-150EGP"}
print("student_with_balance:", pp(student_with_balance))
out["refund_student"] = student_with_balance

# 3. poor creates REFUND request
refund_amount = 5
ref_req = None
if student_with_balance:
    rr = poor.call("POST", "/api/approvals", {"type": "REFUND", "studentId": student_with_balance["id"], "amount": refund_amount, "reason": "اختبار استرداد من الكاشير المقيد"})
    rec("poor REFUND request created", rr["status"] in (200, 201), {"status": rr["status"], "body": pp(rr["body"], 300)})
    ref_req = rr["body"].get("request") or rr["body"]

# 4. poor creates ADJUSTMENT request (+500)
adj_req = None
if student_with_balance:
    ar = poor.call("POST", "/api/approvals", {"type": "ADJUSTMENT", "studentId": student_with_balance["id"], "amount": 500, "reason": "اختبار تسوية إضافة رصيد"})
    rec("poor ADJUSTMENT request created", ar["status"] in (200, 201), {"status": ar["status"], "body": pp(ar["body"], 300)})
    adj_req = ar["body"].get("request") or ar["body"]

# invalid: refund amount <= 0
neg = poor.call("POST", "/api/approvals", {"type": "REFUND", "studentId": student_with_balance["id"] if student_with_balance else "", "amount": -3, "reason": "استرداد سالب"})
rec("negative REFUND amount → 400", neg["status"] == 400, {"status": neg["status"], "body": pp(neg["body"], 200)})

# 5. manager approve ADJUSTMENT → executedTxnId + balance increase
if adj_req and adj_req.get("id"):
    bal_before = None
    if student_with_balance:
        b = m.call("GET", f"/api/students/{student_with_balance['id']}")["body"]
        bal_before = b.get("balance")
    ap = m.call("PATCH", "/api/approvals", {"id": adj_req["id"], "action": "approve", "note": "اعتماد تسوية الاختبار"})
    rec("manager approve ADJUSTMENT", ap["status"] == 200, {"status": ap["status"], "body": pp(ap["body"], 400)})
    exec_id = (ap["body"] or {}).get("executedTxnId") if isinstance(ap["body"], dict) else None
    rec("ADJUSTMENT executedTxnId present", bool(exec_id), {"executedTxnId": exec_id})
    if student_with_balance:
        b2 = m.call("GET", f"/api/students/{student_with_balance['id']}")["body"]
        bal_after = b2.get("balance")
        delta = (bal_after - bal_before) if (isinstance(bal_before, (int, float)) and isinstance(bal_after, (int, float))) else None
        rec("balance increased by 500 EGP after ADJUSTMENT", delta == 500, {"before": bal_before, "after": bal_after, "delta": delta})
    # double decide → 409
    ap2 = m.call("PATCH", "/api/approvals", {"id": adj_req["id"], "action": "approve"})
    rec("double approve → 409", ap2["status"] == 409, {"status": ap2["status"], "body": pp(ap2["body"], 200)})

# 6. manager approve REFUND → Refund row created
if ref_req and ref_req.get("id"):
    ap = m.call("PATCH", "/api/approvals", {"id": ref_req["id"], "action": "approve", "note": "اعتماد استرداد الاختبار"})
    rec("manager approve REFUND", ap["status"] == 200, {"status": ap["status"], "body": pp(ap["body"], 400)})
    exec_id = (ap["body"] or {}).get("executedTxnId") if isinstance(ap["body"], dict) else None
    rec("REFUND executedTxnId present", bool(exec_id), {"executedTxnId": exec_id})
    rf = m.call("GET", "/api/refunds")
    rows = rf["body"].get("refunds", [])
    match = [r for r in rows if r.get("approvalRequestId") == ref_req["id"] or r.get("approvalId") == ref_req["id"]]
    rec("Refund row created for approval", len(match) >= 1, {"refunds_total": len(rows), "matched": pp(match[:1], 300)})
    out["refund_rows_total_after_approval"] = len(rows)

# 7. reject flow with short note → 400, then proper note → REJECTED
if ref_req:
    rr2 = poor.call("POST", "/api/approvals", {"type": "REFUND", "studentId": student_with_balance["id"] if student_with_balance else None, "amount": 3, "reason": "اختبار رفض"})
    if rr2["status"] in (200, 201):
        rid = (rr2["body"].get("request") or rr2["body"])["id"]
        rej_short = m.call("PATCH", "/api/approvals", {"id": rid, "action": "reject", "note": "لأ"})
        rec("reject with short note → 400", rej_short["status"] == 400, {"status": rej_short["status"], "body": pp(rej_short["body"], 200)})
        rej = m.call("PATCH", "/api/approvals", {"id": rid, "action": "reject", "note": "مرفض لأسباب اختبار"})
        rec("reject with valid note → 200 REJECTED", rej["status"] == 200 and rej["body"].get("status") == "REJECTED", {"status": rej["status"], "body": pp(rej["body"], 200)})

# 8. unknown type
unk = poor.call("POST", "/api/approvals", {"type": "NOT_A_TYPE", "reason": "x"})
rec("unknown approval type → 400", unk["status"] == 400, {"status": unk["status"], "body": pp(unk["body"], 200)})

# 9. cancel own request by requester
cr = poor.call("POST", "/api/approvals", {"type": "ADJUSTMENT", "studentId": student_with_balance["id"] if student_with_balance else None, "amount": 50, "reason": "هيلغيها"})
if cr["status"] in (200, 201):
    cid = (cr["body"].get("request") or cr["body"])["id"]
    cx = poor.call("PATCH", "/api/approvals", {"id": cid, "action": "cancel"})
    rec("requester cancel own → 200 CANCELLED", cx["status"] == 200 and cx["body"].get("status") == "CANCELLED", {"status": cx["status"], "body": pp(cx["body"], 200)})

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/m3_results.json", "w"), ensure_ascii=False, indent=1, default=str)
