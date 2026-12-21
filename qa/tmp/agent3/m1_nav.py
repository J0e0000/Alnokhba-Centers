"""M1: Dashboard + page loads + nav backing endpoints as MANAGER."""
import sys, json
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, pp

c = mgr()
print("LOGIN:", c.login_status, pp(c.login_body, 400))

results = []

def check(name, method, path, data=None, expect=200):
    r = c.call(method, path, data)
    ok = (r["status"] == expect) if expect else True
    body = r["body"]
    keys = list(body.keys())[:12] if isinstance(body, dict) else (f"list[{len(body)}]" if isinstance(body, list) else str(body)[:120])
    results.append({"name": name, "method": method, "path": path, "status": r["status"], "expect": expect, "ok": ok, "keys": keys})
    print(f"[{'PASS' if ok else 'FAIL'}] {method} {path} -> {r['status']} (exp {expect}) keys={pp(keys, 300)}")
    if not ok:
        print("   BODY:", pp(body, 600))
    return r

# Page loads (static HTML behind nav)
for page in ["/", "/login", "/staff-screen"]:
    r = c.call("GET", page, raw=True)
    ok = r["status"] == 200
    print(f"[{'PASS' if ok else 'FAIL'}] GET {page} -> {r['status']} len={len(r['raw'])}")
    results.append({"name": f"page {page}", "method": "GET", "path": page, "status": r["status"], "expect": 200, "ok": ok, "keys": f"html {len(r['raw'])}B"})

# Dashboard
check("dashboard", "GET", "/api/dashboard")
check("dashboard?today", "GET", "/api/dashboard?range=today")

# Nav backing endpoints (GET, read-only first pass)
nav = [
    ("students list", "/api/students?pageSize=5"),
    ("students search", "/api/students?q=20000"),
    ("payments list", "/api/payments"),
    ("schedule", "/api/schedule"),
    ("groups", "/api/groups"),
    ("teachers", "/api/teachers"),
    ("books", "/api/books"),
    ("teacher-messages", "/api/teacher-messages"),
    ("accounting", "/api/accounting"),
    ("settings", "/api/settings"),
    ("approvals", "/api/approvals"),
    ("approvals mine", "/api/approvals?scope=mine"),
    ("expenses", "/api/expenses"),
    ("private-sessions", "/api/private-sessions"),
    ("reglink", "/api/registration-links"),
    ("teachrequests", "/api/teacher-requests?status=PENDING"),
    ("registrations", "/api/registrations"),
    ("reports", "/api/reports"),
    ("staff", "/api/staff"),
    ("sessions", "/api/sessions"),
    ("rooms", "/api/rooms"),
    ("queue", "/api/queue"),
    ("today", "/api/today"),
    ("codes", "/api/codes?report=today"),
    ("lookup", "/api/lookup?q=20000"),
    ("refunds summary", "/api/refunds?summary=1"),
    ("refunds list", "/api/refunds"),
    ("refunds lecture preview", "/api/refunds/lecture"),
    ("exemptions", "/api/exemptions"),
    ("announcements", "/api/announcements"),
    ("notifications", "/api/notifications"),
]
for name, path in nav:
    check(name, "GET", path)

print("\nSUMMARY M1:", sum(1 for x in results if x["ok"]), "pass,", sum(1 for x in results if not x["ok"]), "fail, total", len(results))
json.dump(results, open("/home/z/my-project/qa/tmp/agent3/m1_results.json", "w"), ensure_ascii=False, indent=1)
