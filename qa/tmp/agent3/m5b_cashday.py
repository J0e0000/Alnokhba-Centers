"""M5b: precise expected-cash math + close-day with/without difference (field: reason)."""
import sys, json
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, pp

out = {"checks": []}
def rec(name, ok, detail):
    out["checks"].append({"name": name, "ok": ok, "detail": detail})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {pp(detail, 400)}")

m = mgr()

def expected():
    b = m.call("GET", "/api/accounting")["body"]
    return b.get("expected"), b.get("opening"), b.get("cashIn"), b.get("cashOut"), b.get("expensesTotal"), b.get("refunds")

e0, opening, cashIn, cashOut, expTotal, ref = expected()
print("expected:", e0, "opening:", opening, "cashIn:", cashIn, "cashOut:", cashOut, "expenses:", expTotal, "refunds:", ref)
rec("expected == opening + cashIn - cashOut - expenses - refunds (math check)", 
    e0 == (opening or 0) + (cashIn or 0) - (cashOut or 0) - (expTotal or 0) - (ref or 0),
    {"e0": e0, "computed": (opening or 0) + (cashIn or 0) - (cashOut or 0) - (expTotal or 0) - (ref or 0)})

# add an expense and watch expected drop exactly
e1 = m.call("POST", "/api/expenses", {"amount": "12.34", "category": "OTHER", "note": "فحص رياضيات المتوقع"})
e1v, *_ = expected()
rec("expected drops exactly 12.34 EGP after expense", e1v == e0 - 1234, {"before": e0, "after": e1v})

# close-day with counted == expected → no reason needed, difference 0
cd = m.call("POST", "/api/accounting", {"action": "close-day", "countedCash": e1v / 100})
rec("close-day exact counted (no reason) → 200 diff 0", cd["status"] == 200 and cd["body"].get("difference") == 0, {"status": cd["status"], "body": pp(cd["body"], 200)})

# reopen the day for later reconciliation checks
od = m.call("POST", "/api/accounting", {"action": "open-day", "openingCash": 500})
rec("reopen day opening 500EGP", od["status"] == 200, {"status": od["status"], "body": pp(od["body"], 200)})

# close with over-count +5 EGP and reason field
e2, *_ = expected()
cd2 = m.call("POST", "/api/accounting", {"action": "close-day", "countedCash": (e2 + 500) / 100, "reason": "فرق مقصود للاختبار"})
rec("close-day over-count +5EGP with reason → 200, diff +500", cd2["status"] == 200 and cd2["body"].get("difference") == 500, {"status": cd2["status"], "body": pp(cd2["body"], 250)})

# close again → "اليوم ده مقفول خلاص"
cd3 = m.call("POST", "/api/accounting", {"action": "close-day", "countedCash": 500})
rec("close after CLOSED → 400", cd3["status"] == 400, {"status": cd3["status"], "body": pp(cd3["body"], 200)})

# reopen for a clean state (baseline for reconciliation M6)
od2 = m.call("POST", "/api/accounting", {"action": "open-day", "openingCash": 500})
print("reopen:", od2["status"], pp(od2["body"], 150))

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/m5b_results.json", "w"), ensure_ascii=False, indent=1, default=str)
