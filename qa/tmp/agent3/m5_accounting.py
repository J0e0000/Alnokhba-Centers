"""M5: Accounting — cashday open/close with expected math, expenses valid/invalid/negative, journal."""
import sys, json
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, rec_rich, pp

out = {"checks": []}
def rec(name, ok, detail):
    out["checks"].append({"name": name, "ok": ok, "detail": detail})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {pp(detail, 400)}")

m = mgr()

# 0. GET accounting (all sections)
ac = m.call("GET", "/api/accounting")
b = ac["body"]
rec("GET /api/accounting (all)", ac["status"] == 200, {"status": ac["status"], "keys": list(b.keys())})
expected_before = b.get("expected")
cash_day = b.get("cashDay")
print("cashDay:", pp(cash_day, 300))
print("expected cash:", pp(expected_before, 300))
out["expected_before"] = expected_before

# journal view
jr = m.call("GET", "/api/accounting?section=journal")
rec("GET accounting?section=journal", jr["status"] == 200 and "journal" in jr["body"], {"status": jr["status"], "count": len(jr["body"].get("journal", []))})
out["journal_sample"] = (jr["body"].get("journal") or [])[:3]

# expenses via /api/expenses
ex = m.call("GET", "/api/expenses")
day_total_before = ex["body"].get("dayTotal")
rec("GET /api/expenses", ex["status"] == 200, {"dayTotal": day_total_before, "dayCount": ex["body"].get("dayCount")})

# 1. add valid expense 75.50 EGP SUPPLIES
e1 = m.call("POST", "/api/expenses", {"amount": "75.50", "category": "SUPPLIES", "note": "اختبار مصروف قرطاسية"})
rec("POST expense valid 75.50 SUPPLIES", e1["status"] in (200, 201), {"status": e1["status"], "body": pp(e1["body"], 250)})

# 2. invalid category → 422
e2 = m.call("POST", "/api/expenses", {"amount": "20", "category": "BRIBES", "note": "فئة غير معروفة"})
rec("expense invalid category → 422", e2["status"] == 422, {"status": e2["status"], "body": pp(e2["body"], 200)})

# 3. negative amount → 422
e3 = m.call("POST", "/api/expenses", {"amount": "-50", "category": "OTHER", "note": "مبلغ سالب"})
rec("expense negative amount → 422", e3["status"] == 422, {"status": e3["status"], "body": pp(e3["body"], 200)})

# 4. zero amount → 422
e4 = m.call("POST", "/api/expenses", {"amount": "0", "category": "OTHER"})
rec("expense zero amount → 422", e4["status"] == 422, {"status": e4["status"], "body": pp(e4["body"], 200)})

# receptionist rich can add expense (has ADD_EXPENSE)
e5 = rec_rich().call("POST", "/api/expenses", {"amount": "10", "category": "CLEANING", "note": "مصروف من الكاشير"})
rec("receptionist ADD_EXPENSE allowed", e5["status"] in (200, 201), {"status": e5["status"], "body": pp(e5["body"], 200)})

# verify day total updated
ex2 = m.call("GET", "/api/expenses")
day_total_after = ex2["body"].get("dayTotal")
rec("dayTotal increased by 85.50 EGP", day_total_after == day_total_before + 8550, {"before": day_total_before, "after": day_total_after, "delta_piastres": 8550})

# 5. accounting expected cash after expense: expected should drop by expense (cash out)
ac2 = m.call("GET", "/api/accounting")
expected_after = ac2["body"].get("expected")
eb = (expected_before or {}).get("expected") if isinstance(expected_before, dict) else None
ea = (expected_after or {}).get("expected") if isinstance(expected_after, dict) else None
rec("expected cash reduced by 85.50 EGP after expenses", ea is not None and eb is not None and (eb - ea) == 8550, {"expected_before": eb, "expected_after": ea, "delta": eb - ea if None not in (eb, ea) else None})

# 6. cashday open + close with counted mismatch → difference recorded
od = m.call("POST", "/api/accounting", {"action": "open-day", "openingCash": 200})
rec("open-day openingCash 200EGP", od["status"] in (200, 201), {"status": od["status"], "body": pp(od["body"], 250)})

ac3 = m.call("GET", "/api/accounting")
exp3 = ac3["body"].get("expected")
exp_val = exp3.get("expected") if isinstance(exp3, dict) else None
counted = (exp_val + 500) / 100 if exp_val is not None else None  # over-count by 5 EGP
cd = m.call("POST", "/api/accounting", {"action": "close-day", "countedCash": counted, "discrepancyReason": "فرق مقصود للاختبار"})
rec("close-day with counted != expected", cd["status"] in (200, 201), {"status": cd["status"], "body": pp(cd["body"], 350)})
if isinstance(cd["body"], dict):
    diff = cd["body"].get("difference")
    rec("difference = counted - expected = 500 piastres", diff == 500, {"difference": diff})
out["close_day"] = cd["body"]

# close again → error/idempotent?
cd2 = m.call("POST", "/api/accounting", {"action": "close-day", "countedCash": counted})
rec("close-day twice behavior (documented)", cd2["status"] in (200, 201, 400, 409), {"status": cd2["status"], "body": pp(cd2["body"], 200)})

# negative opening → 400
od2 = m.call("POST", "/api/accounting", {"action": "open-day", "openingCash": -100})
rec("open-day negative opening → 400", od2["status"] == 400, {"status": od2["status"], "body": pp(od2["body"], 200)})

# non-manager accounting access → 403
rich = rec_rich()
acp = rich.call("GET", "/api/accounting")
rec("receptionist GET /api/accounting → 403", acp["status"] == 403, {"status": acp["status"], "body": pp(acp["body"], 200)})

# expense access: receptionist CAN read own? expenses GET is receptionist-level
exp_rich = rich.call("GET", "/api/expenses")
rec("receptionist GET /api/expenses", exp_rich["status"] in (200, 403), {"status": exp_rich["status"]})

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/m5_results.json", "w"), ensure_ascii=False, indent=1, default=str)
