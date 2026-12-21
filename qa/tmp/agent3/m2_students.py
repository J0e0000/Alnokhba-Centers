"""M2: Students — quick-register, POST create, edit, duplicate code, invalid inputs, roster."""
import sys, json
sys.path.insert(0, "/home/z/my-project/qa/tmp/agent3")
from helper import mgr, rec_rich, rec_poor, pp

out = {"checks": []}

def rec(name, ok, detail):
    out["checks"].append({"name": name, "ok": ok, "detail": detail})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {pp(detail, 500)}")

m = mgr()
r = m.call("GET", "/api/academics")
acad = r["body"]
grades = acad.get("grades") or acad.get("data") or []
if isinstance(acad, dict) and "groups" in acad:
    groups = acad["groups"]
else:
    groups = []
print("academics keys:", pp(list(acad.keys()) if isinstance(acad, dict) else type(acad)))
grade_id = grades[0]["id"] if grades else None
print("grade0:", pp(grades[0] if grades else None, 200))
g1 = None
ac_groups = acad.get("groups", [])
for g in ac_groups:
    if g.get("id") == "cmxwusxuy0024vlkhbg1l3ghi":
        g1 = g
print("g1:", pp(g1, 300))
if not g1 and ac_groups:
    g1 = ac_groups[0]
GROUP_ID = g1["id"] if g1 else "cmxwusxuy0024vlkhbg1l3ghi"

# --- 1. quick-register as manager (valid) ---
uniq = "QAمدير تسجيل سريع فريد"[:40] + "٩٩٧"
qr = m.call("POST", "/api/reception/quick-register", {
    "name": uniq, "phone": "01099110099", "parentName": "ولي أمر تسجيل سريع", "parentPhone": "01099110098",
    "groupId": GROUP_ID, "attend": False,
})
rec("quick-register valid (manager)", qr["status"] in (200, 201), {"status": qr["status"], "body": qr["body"]})
qr_student = None
if isinstance(qr["body"], dict):
    qr_student = (qr["body"].get("student") or qr["body"])
    print("quick-register student:", pp(qr_student, 300))

# duplicate quick-register → expect 409
qr2 = m.call("POST", "/api/reception/quick-register", {
    "name": uniq, "phone": "01099110099", "parentName": "ولي أمر تسجيل سريع", "parentPhone": "01099110098",
    "groupId": GROUP_ID, "attend": False,
})
rec("quick-register duplicate → 409", qr2["status"] == 409, {"status": qr2["status"], "body": pp(qr2["body"], 300)})

# --- 2. POST /api/students as manager with manual code ---
code_new = None
existing_codes = set()
page = m.call("GET", "/api/students?pageSize=100&page=1")
for s in page["body"].get("students", []):
    existing_codes.add(s["code"])
print("existing codes sample:", len(existing_codes))
import random
while True:
    cand = str(random.randint(90000, 99999))
    if cand not in existing_codes:
        code_new = cand
        break
full_name = "طالب اختبار المدير الكامل"
cr = m.call("POST", "/api/students", {
    "name": full_name, "phone": "01088220088", "parentName": "ولي أمر المدير",
    "parentPhone": "01088220077", "gradeId": grade_id, "groupIds": [GROUP_ID], "code": code_new,
})
rec("POST /api/students valid w/ manual code", cr["status"] in (200, 201), {"status": cr["status"], "body": pp(cr["body"], 300)})
student_id = None
if cr["status"] in (200, 201):
    st = cr["body"].get("student") or cr["body"]
    student_id = st.get("id")
    rec("manual code respected", st.get("code") == code_new, {"expected": code_new, "got": st.get("code")})

# duplicate code rejection
cr_dup = m.call("POST", "/api/students", {
    "name": "طالب كود مكرر اختبار", "phone": "01088220066", "parentName": "ولي أمر آخر",
    "parentPhone": "01088220055", "gradeId": grade_id, "groupIds": [GROUP_ID], "code": code_new,
})
rec("duplicate manual code → 409/400", cr_dup["status"] in (400, 409), {"status": cr_dup["status"], "body": pp(cr_dup["body"], 250)})

# --- 3. invalid inputs ---
def expect_400(name, payload):
    r = m.call("POST", "/api/students", payload)
    rec(name, r["status"] in (400, 422), {"status": r["status"], "body": pp(r["body"], 200)})

expect_400("short name (<5 chars)", {"name": "أحمد", "phone": "01011112222", "parentName": "ولي", "parentPhone": "01011113333", "gradeId": grade_id})
expect_400("invalid phone (not Egyptian)", {"name": "طالب موبايل غلط اختبار", "phone": "12345", "parentName": "ولي أمر", "parentPhone": "01011114444", "gradeId": grade_id})
expect_400("missing parentName", {"name": "طالب بدون ولي اختبار", "phone": "01011115555", "parentPhone": "01011116666", "gradeId": grade_id})
expect_400("bad gradeId", {"name": "طالب مرحلة غلط اختبار", "phone": "01011117777", "parentName": "ولي أمر", "parentPhone": "01011118888", "gradeId": "nonexistent-grade-xyz"})
expect_400("nonexistent groupId", {"name": "طالب مجموعة غلط اختبار", "phone": "01011119999", "parentName": "ولي أمر", "parentPhone": "01022220000", "gradeId": grade_id, "groupIds": ["nope-group"]})

# emoji / RTL name
em = m.call("POST", "/api/students", {
    "name": "طالب إيموجي 🎓😀 اختبار", "phone": "01055667788", "parentName": "ولي أمر إيموجي",
    "parentPhone": "01055667799", "gradeId": grade_id, "groupIds": [GROUP_ID],
})
rec("emoji name accepted (document behavior)", em["status"] in (200, 201, 400), {"status": em["status"], "body": pp(em["body"], 250)})

# negative price override — where does price override live? try in students PATCH later; check payments
# --- 4. edit student ---
if student_id:
    ed = m.call("PATCH", f"/api/students/{student_id}", {"name": "طالب اختبار المدير المعدل", "school": "مدرسة QA الثانوية"})
    rec("PATCH student edit", ed["status"] == 200, {"status": ed["status"], "body": pp(ed["body"], 250)})
    got = m.call("GET", f"/api/students/{student_id}")
    rec("GET student detail after edit", got["status"] == 200, {"status": got["status"], "name": (got["body"].get("student") or got["body"]).get("name") if isinstance(got["body"], (dict,)) else "?"})

# --- 5. roster check: student in group roster ---
if student_id:
    gs = m.call("GET", f"/api/students?groupId={GROUP_ID}&pageSize=200")
    ids = [s["id"] for s in gs["body"].get("students", [])]
    rec("created student appears in group roster", student_id in ids, {"groupId": GROUP_ID, "roster_size": len(ids), "contains_new": student_id in ids})

# archive student (direct PATCH to ARCHIVED as manager has ARCHIVE_STUDENT)
if student_id:
    arc = m.call("PATCH", f"/api/students/{student_id}", {"status": "ARCHIVED"})
    rec("archive via PATCH status=ARCHIVED", arc["status"] == 200, {"status": arc["status"], "body": pp(arc["body"], 200)})
    st2 = m.call("GET", f"/api/students/{student_id}")
    b = st2["body"]
    st_obj = b.get("student") if isinstance(b, dict) else None
    rec("student shows ARCHIVED", (st_obj or {}).get("status") == "ARCHIVED" or b.get("status") == "ARCHIVED", {"status_field": st_obj or b})

# STUDENT_CANCEL approval flow: receptionist poor requests archive of another student
# pick the emoji student if created, else qr student
target_id = None
if em["status"] in (200, 201):
    st = em["body"].get("student") or em["body"]
    target_id = st.get("id")
elif qr_student and qr_student.get("id"):
    target_id = qr_student.get("id")
if target_id:
    poor = rec_poor()
    pr = poor.call("POST", "/api/approvals", {"type": "STUDENT_CANCEL", "studentId": target_id, "reason": "اختبار أرشفة عبر الموافقة"})
    rec("poor receptionist STUDENT_CANCEL request", pr["status"] in (200, 201), {"status": pr["status"], "body": pp(pr["body"], 300)})
    out["student_cancel_request"] = pr["body"]

json.dump(out, open("/home/z/my-project/qa/tmp/agent3/m2_results.json", "w"), ensure_ascii=False, indent=1, default=str)
print("\nIDs: student_id=", student_id, " target_id=", target_id, " code=", code_new)
