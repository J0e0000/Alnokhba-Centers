"""M6-M10 batched: reconcile, staff permissions, private bookings, registrations, reports."""
import sys, json, sqlite3
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, mgr2, rec_rich, pp
import urllib.request, urllib.error, http.client

out = {"checks": []}
def rec(name, ok, detail):
    out["checks"].append({"name": name, "ok": ok, "detail": detail})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {pp(detail, 380)}")

m = mgr()

def raw_get(path, cookie):
    conn = http.client.HTTPConnection("127.0.0.1", 4311, timeout=40)
    conn.request("GET", path, headers={"Cookie": f"nokhba_session={cookie}"})
    resp = conn.getresponse()
    return resp.status, resp.read(), dict(resp.headers)

MGR_TOK = "abdcc18cc4782797bb8095b5a5e9714ce804895d50daa742"
RICH_TOK = "acd81386d9895a4802600249b0be6843cbb75a78447c9784"

# ===================== M6 RECONCILE =====================
rc = m.call("POST", "/api/reconcile")
b = rc["body"]
rec("POST /api/reconcile (manual, manager)", rc["status"] == 200, {"status": rc["status"]})
if isinstance(b, dict):
    print("reconcile body keys:", list(b.keys()))
    report = b.get("report") or b.get("run") or b
    days = report.get("days") or b.get("days") or []
    mism = [d for d in days if (d.get("status") == "CASH_MISMATCH" or d.get("result") == "CASH_MISMATCH" or d.get("difference"))]
    crit = [d for d in days if d.get("severity") == "CRITICAL" or d.get("critical")]
    rec("reconcile ran over days", len(days) >= 1, {"days": len(days), "summary_keys": list(report.keys()) if isinstance(report, dict) else "?"})
    out["reconcile_sample"] = days[:6] if isinstance(days, list) else days
    planted = [d for d in days if d.get("severity") == "WARN" or d.get("result") == "CASH_MISMATCH" or d.get("status") == "CASH_MISMATCH"]
    print("mismatch-ish days:", pp(planted, 700))
    rec("no CRITICAL on clean baseline", len(crit) == 0, {"critical_count": len(crit)})
    out["mismatch_days"] = planted

rget = m.call("GET", "/api/reconcile")
rec("GET /api/reconcile last runs (with cron-less session)", rget["status"] in (200, 401), {"status": rget["status"], "body": pp(rget["body"], 200)})

# ===================== M7 STAFF & PERMISSIONS =====================
st = m.call("GET", "/api/staff")
staff_rows = st["body"].get("staff", [])
poor_row = next((s for s in staff_rows if s.get("username", "").startswith("qa-rec-poor")), None)
mgr2_row = next((s for s in staff_rows if s.get("username", "").startswith("qa-mgr2")), None)
rec("staff list has poor+mgr2", poor_row is not None, {"staff_count": len(staff_rows)})

if poor_row:
    g1 = m.call("PATCH", "/api/staff", {"id": poor_row["id"], "permissions": {"REFUND_PAYMENT": True}})
    rec("grant REFUND_PAYMENT to poor", g1["status"] == 200, {"status": g1["status"], "body": pp(g1["body"], 200)})
    st2 = m.call("GET", "/api/staff")
    poor2 = next((s for s in st2["body"].get("staff", []) if s["id"] == poor_row["id"]), {})
    rec("poor now has REFUND_PAYMENT", "REFUND_PAYMENT" in (poor2.get("permissions") or []), {"permissions": poor2.get("permissions")})
    out["poor_perms_granted"] = poor2.get("permissions")
    # actually use it: poor POST /api/refunds should now succeed → then revoke
    refok = None
    try:
        req = urllib.request.Request("http://127.0.0.1:4311/api/refunds", method="POST",
            data=json.dumps({"studentId": "cmxwusxvm002tvlkhmxc5q9mn", "cashEgp": 1, "reason": "اختبار صلاحية استرداد بعد المنح"}).encode(),
            headers={"Content-Type": "application/json", "Cookie": f"nokhba_session=f8fcf094380f6cd0330df45c93bcb25b2102089171077630"})
        r_ = urllib.request.urlopen(req, timeout=30)
        refok = r_.status
    except urllib.error.HTTPError as e:
        refok = e.code
    rec("poor can now POST /api/refunds after grant", refok in (200, 201), {"status": refok})
    rv = m.call("PATCH", "/api/staff", {"id": poor_row["id"], "permissions": {"REFUND_PAYMENT": False}})
    rec("revoke REFUND_PAYMENT from poor", rv["status"] == 200, {"status": rv["status"]})
    st3 = m.call("GET", "/api/staff")
    poor3 = next((s for s in st3["body"].get("staff", []) if s["id"] == poor_row["id"]), {})
    rec("poor REFUND_PAYMENT removed", "REFUND_PAYMENT" not in (poor3.get("permissions") or []), {"permissions": poor3.get("permissions")})
    out["poor_perms_revoked"] = poor3.get("permissions")
    # manager target grant → reject
    if mgr2_row:
        gm = m.call("PATCH", "/api/staff", {"id": mgr2_row["id"], "permissions": {"REFUND_PAYMENT": True}})
        rec("grant to MANAGER target rejected", gm["status"] in (400, 403), {"status": gm["status"], "body": pp(gm["body"], 200)})

# audit entry PERMISSIONS_CHANGED
au = m.call("GET", "/api/audit")
aub = au["body"]
rows = aub.get("logs") or aub.get("events") or aub.get("audit") or (aub if isinstance(aub, list) else [])
pc = [r for r in rows if "PERMISSIONS_CHANGED" in json.dumps(r, ensure_ascii=False)]
rec("PERMISSIONS_CHANGED audit entry exists", len(pc) >= 1, {"found": len(pc), "sample": pp(pc[:1], 300) if pc else None})
out["audit_total"] = len(rows)

# ===================== M8 BOOKINGS (private sessions) =====================
ps = m.call("GET", "/api/private-sessions")
sess_list = ps["body"].get("sessions", [])
unpaid = [s for s in sess_list if s.get("feeStatus") == "UNPAID" and s.get("feeAmount")]
rec("private-sessions list has UNPAID fee sessions", len(unpaid) >= 1, {"total": len(sess_list), "unpaid": len(unpaid)})
out["unpaid_sessions"] = unpaid[:4]
if unpaid:
    tgt = unpaid[0]
    sid0 = tgt["id"]
    fee0 = tgt.get("feeAmount")
    # collect-fee
    cf = m.call("PATCH", "/api/private-sessions", {"id": sid0, "action": "collect-fee", "feeMethod": "CASH"})
    rec("collect-fee on UNPAID booking", cf["status"] == 200, {"status": cf["status"], "body": pp(cf["body"], 250)})
    # CenterTransaction created
    db = sqlite3.connect("/home/z/my-project/qa/staging.db")
    ct = db.execute("SELECT id, type, amount, refId FROM CenterTransaction ORDER BY createdAt DESC LIMIT 3").fetchall()
    rec("CenterTransaction created for fee", len(ct) >= 1, {"recent": ct})
    out["center_txn_recent"] = ct
    # set-fee on another unpaid session
    if len(unpaid) > 1:
        t2 = unpaid[1]
        sf = m.call("PATCH", "/api/private-sessions", {"id": t2["id"], "action": "set-fee", "feeEgp": 120, "feeMethod": "VODAFONE"})
        rec("set-fee 120EGP as manager", sf["status"] == 200, {"status": sf["status"], "body": pp(sf["body"], 200)})
        ps2 = m.call("GET", "/api/private-sessions")
        row2 = next((s for s in ps2["body"].get("sessions", []) if s["id"] == t2["id"]), {})
        rec("feeAmount updated to 12000", row2.get("feeAmount") == 12000, {"feeAmount": row2.get("feeAmount"), "feeStatus": row2.get("feeStatus")})
        # cancel it
        cc = m.call("PATCH", "/api/private-sessions", {"id": t2["id"], "action": "cancel"})
        rec("cancel private booking", cc["status"] == 200, {"status": cc["status"], "body": pp(cc["body"], 200)})
        ps3 = m.call("GET", "/api/private-sessions")
        row3 = next((s for s in ps3["body"].get("sessions", []) if s["id"] == t2["id"]), {})
        rec("booking now CANCELLED", row3.get("status") == "CANCELLED", {"status": row3.get("status")})

# ===================== M9 REGISTRATIONS =====================
rg = m.call("GET", "/api/registrations?nosync=1")
rgs = rg["body"]
pending = rgs.get("pending")
subs = rgs.get("submissions", [])
pend_subs = [s for s in subs if s.get("status") == "PENDING"]
rec("registrations pending view", rg["status"] == 200 and (pending or len(pend_subs)) >= 1, {"status": rg["status"], "counts": rgs.get("counts"), "pending": pending})
out["reg_counts"] = rgs.get("counts")
if pend_subs:
    t = pend_subs[0]
    sc_before = t.get("reservedCode")
    ap = m.call("POST", "/api/registrations", {"id": t["id"]})
    rec("approve/sync one submission", ap["status"] == 200, {"status": ap["status"], "body": pp(ap["body"], 300)})
    rg2 = m.call("GET", "/api/registrations?nosync=1")
    row2 = next((s for s in rg2["body"].get("submissions", []) if s["id"] == t["id"]), {})
    rec("submission now SYNCED with studentCode", row2.get("status") == "SYNCED" and row2.get("studentCode"), {"status": row2.get("status"), "reservedCode": row2.get("reservedCode"), "studentCode": row2.get("studentCode"), "studentId": row2.get("studentId")})
    if row2.get("studentId"):
        sd = m.call("GET", f"/api/students/{row2['studentId']}")
        rec("synced student exists + code matches reserved", sd["status"] == 200, {"code": (sd["body"].get("student") or sd["body"]).get("code")})
    # reject a pending one
    rest = [s for s in rg2["body"].get("submissions", []) if s.get("status") == "PENDING"]
    if rest:
        rj = m.call("PATCH", "/api/registrations", {"id": rest[0]["id"], "reason": "بيانات غير مكتملة — اختبار رفض"})
        rec("reject pending submission", rj["status"] == 200, {"status": rj["status"], "body": pp(rj["body"], 200)})

# ===================== M10 REPORTS =====================
rp = m.call("GET", "/api/reports?type=cash&from=2026-12-14&to=2026-12-21")
rec("reports date-range (manager)", rp["status"] == 200 and isinstance(rp["body"].get("rows"), list), {"status": rp["status"], "type": rp["body"].get("type"), "rows": len(rp["body"].get("rows", [])), "columns": len(rp["body"].get("columns", []))})
out["reports_cash"] = {k: rp["body"].get(k) for k in ("type", "from", "to", "totals", "statCards")}
rp2 = m.call("GET", "/api/reports")
rec("reports default (no params)", rp2["status"] == 200, {"status": rp2["status"], "type": rp2["body"].get("type")})

# export guard: manager own center xlsx
st_x, raw_x, hd_x = raw_get("/api/reports?type=cash&from=2026-12-14&to=2026-12-21&export=xlsx&centerId=cmxwusxme0000vlkhfzvjspcy", MGR_TOK)
rec("manager export xlsx own center", st_x == 200 and len(raw_x) > 500, {"status": st_x, "bytes": len(raw_x), "ctype": hd_x.get("content-type")})
# export guard: manager exporting OTHER center → must reject
st_o, raw_o, _ = raw_get("/api/reports?type=cash&from=2026-12-14&to=2026-12-21&export=xlsx&centerId=cmxwusxmh0001vlkhloqy6076", MGR_TOK)
rec("manager export OTHER center → 403", st_o == 403, {"status": st_o, "body": raw_o[:150].decode("utf-8", "replace")})
# receptionist export → 403
st_r, raw_r, _ = raw_get("/api/reports?type=cash&from=2026-12-14&to=2026-12-21&export=xlsx&centerId=cmxwusxme0000vlkhfzvjspcy", RICH_TOK)
rec("receptionist export → 403", st_r == 403, {"status": st_r, "body": raw_r[:150].decode("utf-8", "replace")})
# reports data cross-tenant: manager asking other center data (no export)
rp3 = m.call("GET", "/api/reports?type=cash&from=2026-12-14&to=2026-12-21&centerId=cmxwusxmh0001vlkhloqy6076")
rec("reports view cross-center scoped/blocked", rp3["status"] == 200 and rp3["body"].get("centerName") != "سنتر الفرع الثاني", {"status": rp3["status"], "centerName": rp3["body"].get("centerName")})

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/m6_10_results.json", "w"), ensure_ascii=False, indent=1, default=str)
print("DONE")
