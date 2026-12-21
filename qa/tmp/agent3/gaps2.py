"""Last gap-closer: reconcile issuesList, audit action filter, private-sessions from DB."""
import sys, json, sqlite3
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, pp

out = {}
m = mgr()
rc = m.call("POST", "/api/reconcile")
runs = rc["body"].get("runs") or []
r0 = runs[0] if runs else {}
il = r0.get("issuesList") or []
out["issuesList"] = il
out["issues_count"] = r0.get("issues")
warn = [i for i in il if i.get("severity") == "WARN"]
crit = [i for i in il if i.get("severity") == "CRITICAL"]
out["warn_issues"] = warn
out["critical_issues"] = crit
print("ISSUES:", r0.get("issues"), "WARN:", len(warn), "CRITICAL:", len(crit))
for i in il[:6]:
    print("  issue:", pp(i, 300))

au = m.call("GET", "/api/audit?action=PERMISSIONS_CHANGED&pageSize=50")
logs = (au["body"] or {}).get("logs") or []
out["audit_pc"] = [{"action": l.get("action"), "entity": l.get("entity"), "after": l.get("after"), "before": l.get("before")} for l in logs[:3]]
out["audit_pc_count"] = (au["body"] or {}).get("total") or len(logs)
print("audit PERMISSIONS_CHANGED total:", out["audit_pc_count"])
for l in out["audit_pc"]:
    print("  pc:", pp(l, 350))

db = sqlite3.connect("/home/z/my-project/qa/staging.db")
db.row_factory = sqlite3.Row
cols = [r[1] for r in db.execute("PRAGMA table_info(PrivateSession)")]
rows = db.execute("SELECT * FROM PrivateSession ORDER BY date DESC LIMIT 10").fetchall()
print("PrivateSession cols:", cols)
sess = [dict(r) for r in rows]
unpaid = [s for s in sess if s.get("feeStatus") == "UNPAID" and s.get("feeAmount")]
out["db_private_total"] = len(sess)
out["db_unpaid"] = [{k: s.get(k) for k in ("id", "date", "startTime", "feeAmount", "feeStatus", "status", "teacherId")} for s in unpaid]
print("db unpaid:", pp(out["db_unpaid"], 600))
# API: use date param of first unpaid
if unpaid:
    t = unpaid[0]
    ps = m.call("GET", f"/api/private-sessions?date={t['date']}")
    lst = ps["body"].get("sessions") or []
    row = next((x for x in lst if x.get("id") == t["id"]), None)
    out["api_found_unpaid"] = bool(row)
    print("api by date found:", bool(row), pp(row, 250) if row else "")
    cf = m.call("PATCH", "/api/private-sessions", {"id": t["id"], "action": "collect-fee", "feeMethod": "CASH"})
    out["collect_fee"] = {"status": cf["status"], "body": cf["body"]}
    print("collect-fee:", cf["status"], pp(cf["body"], 250))
    ps2 = m.call("GET", f"/api/private-sessions?date={t['date']}")
    row2 = next((x for x in (ps2["body"].get("sessions") or []) if x.get("id") == t["id"]), {})
    out["after_collect"] = {k: row2.get(k) for k in ("feeStatus", "feeMethod")}
    ct = db.execute("SELECT type, amount, refType FROM CenterTransaction ORDER BY rowid DESC LIMIT 3").fetchall()
    out["center_txn_after_collect"] = [list(c) for c in ct]
    print("after:", out["after_collect"], "centerTxn:", out["center_txn_after_collect"])
    if len(unpaid) > 1:
        t2 = unpaid[1]
        sf = m.call("PATCH", "/api/private-sessions", {"id": t2["id"], "action": "set-fee", "feeEgp": 120, "feeMethod": "VODAFONE"})
        cc = m.call("PATCH", "/api/private-sessions", {"id": t2["id"], "action": "cancel"})
        ps3 = m.call("GET", f"/api/private-sessions?date={t2['date']}")
        row3 = next((x for x in (ps3["body"].get("sessions") or []) if x.get("id") == t2["id"]), {})
        out["setfee_cancel"] = {"set_fee": sf["status"], "cancel": cc["status"], "row": {k: row3.get(k) for k in ("feeAmount", "feeStatus", "status")}}
        print("setfee_cancel:", pp(out["setfee_cancel"], 250))

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/gaps2.json", "w"), ensure_ascii=False, indent=1, default=str)
print("SAVED")
