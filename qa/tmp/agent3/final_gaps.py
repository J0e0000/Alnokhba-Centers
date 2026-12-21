"""Final gap-closer: reconcile runs detail, audit keys, private-sessions wider range, registrations synced students."""
import sys, json, sqlite3
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, pp

out = {}
m = mgr()

rc = m.call("POST", "/api/reconcile")
b = rc["body"]
out["reconcile_summary"] = b.get("summary")
out["reconcile_criticalIssues"] = b.get("criticalIssues")
runs = b.get("runs") or []
out["runs_count"] = len(runs)
r0 = runs[0] if runs else {}
out["run0_keys"] = list(r0.keys()) if isinstance(r0, dict) else None
days = r0.get("days") or r0.get("report") or []
if isinstance(days, dict):
    days = days.get("days") or []
out["days_sample"] = days[:8] if isinstance(days, list) else days
print("RECONCILE summary:", pp(out["reconcile_summary"], 200))
print("run0 keys:", out["run0_keys"])
print("days_sample:", pp(out["days_sample"], 900))
mm = [d for d in days if d.get("result") == "CASH_MISMATCH" or d.get("status") == "CASH_MISMATCH" or (d.get("difference") not in (0, None))]
out["mismatch_days_found"] = mm
print("MISMATCH DAYS:", pp(mm, 900))
out["critical"] = r0.get("critical") if isinstance(r0, dict) else None

au = m.call("GET", "/api/audit")
aub = au["body"]
print("AUDIT keys:", list(aub.keys()) if isinstance(aub, dict) else type(aub))
rows = None
if isinstance(aub, dict):
    for k in ("logs", "events", "entries", "audit", "items", "rows", "data"):
        if k in aub and isinstance(aub[k], list):
            rows = aub[k]; break
    if rows is None and aub.get("log"):
        rows = aub["log"]
if rows is None:
    rows = aub if isinstance(aub, list) else []
pc = [r for r in rows if "PERMISSIONS_CHANGED" in json.dumps(r, ensure_ascii=False)]
out["audit_keys"] = list(aub.keys()) if isinstance(aub, dict) else None
out["audit_rows"] = len(rows)
out["permissions_changed_found"] = len(pc)
out["permissions_changed_sample"] = pc[:1]
print("AUDIT rows:", len(rows), "PERMISSIONS_CHANGED:", len(pc))
if pc: print("  sample:", pp(pc[0], 400))

ps = m.call("GET", "/api/private-sessions?days=60")
sess = ps["body"].get("sessions", [])
out["ps_total_60d"] = len(sess)
unpaid = [s for s in sess if s.get("feeStatus") == "UNPAID" and s.get("feeAmount")]
out["ps_unpaid"] = unpaid[:5]
print("private sessions 60d:", len(sess), "unpaid:", len(unpaid))
for s in unpaid[:3]:
    print("  unpaid:", pp({k: s.get(k) for k in ("id", "date", "startTime", "teacher", "feeAmount", "feeStatus", "status")}, 250))

# collect-fee on first unpaid
if unpaid:
    t = unpaid[0]
    cf = m.call("PATCH", "/api/private-sessions", {"id": t["id"], "action": "collect-fee", "feeMethod": "CASH"})
    out["collect_fee"] = {"status": cf["status"], "body": cf["body"]}
    print("collect-fee:", cf["status"], pp(cf["body"], 250))
    db = sqlite3.connect("/home/z/my-project/qa/staging.db")
    ct = db.execute("SELECT type, amount, refType, refId FROM CenterTransaction ORDER BY rowid DESC LIMIT 3").fetchall()
    out["center_txn"] = ct
    print("center txns:", ct)
    if len(unpaid) > 1:
        t2 = unpaid[1]
        sf = m.call("PATCH", "/api/private-sessions", {"id": t2["id"], "action": "set-fee", "feeEgp": 120, "feeMethod": "VODAFONE"})
        out["set_fee"] = {"status": sf["status"], "body": sf["body"]}
        cc = m.call("PATCH", "/api/private-sessions", {"id": t2["id"], "action": "cancel"})
        out["cancel"] = {"status": cc["status"], "body": cc["body"]}
        ps2 = m.call("GET", "/api/private-sessions?days=60")
        row2 = next((s for s in ps2["body"]["sessions"] if s["id"] == t2["id"]), {})
        out["set_fee_row"] = {k: row2.get(k) for k in ("feeAmount", "feeStatus", "feeMethod", "status")}
        print("set-fee+cancel row:", pp(out["set_fee_row"], 200))

rg = m.call("GET", "/api/registrations?nosync=1")
subs = rg["body"].get("submissions", [])
synced = [s for s in subs if s.get("status") == "SYNCED"]
out["reg_synced"] = len(synced)
out["reg_synced_sample"] = [{k: s.get(k) for k in ("id", "name", "reservedCode", "studentCode", "studentId", "syncedAt")} for s in synced[:3]]
print("synced subs:", len(synced))
if synced:
    s0 = synced[0]
    if s0.get("studentId"):
        sd = m.call("GET", f"/api/students/{s0['studentId']}")
        st_obj = (sd["body"].get("student") or sd["body"]) if isinstance(sd["body"], dict) else {}
        out["synced_student"] = {"status": sd["status"], "code": st_obj.get("code"), "name": st_obj.get("name")}
        print("synced student:", pp(out["synced_student"], 200))
        rec_match = st_obj.get("code") == s0.get("studentCode")
        out["reserved_code_match"] = rec_match
        print("reservedCode==student.code:", rec_match)
# reject flow on a PENDING (if any)
pend = [s for s in subs if s.get("status") == "PENDING"]
if pend:
    rj = m.call("PATCH", "/api/registrations", {"id": pend[0]["id"], "reason": "بيانات ناقصة — اختبار رفض"})
    out["reject"] = {"status": rj["status"], "body": rj["body"]}
    print("reject pending:", rj["status"], pp(rj["body"], 200))
else:
    out["reject"] = "no pending left (all auto-synced by earlier GET)"

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/final_gaps.json", "w"), ensure_ascii=False, indent=1, default=str)
print("SAVED")
