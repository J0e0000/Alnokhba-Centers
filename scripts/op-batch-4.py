#!/usr/bin/env python3
"""توصيل /api/portal و/api/teacher-portal و/api/auth بالحد الدائم + قفل الأكواد + تدقيق نظيف."""

# ===== 4) portal route =====
P = "/home/z/my-project/src/app/api/portal/route.ts"
s = open(P).read()
old = s[s.find("import {"):s.find("from \"@/lib/auth\"") + len("from \"@/lib/auth\"")]
assert "rateLimit" in old
s = s.replace(old, old.replace("rateLimit", "durableRateLimit, lockoutCheck, lockoutRecord, lockoutClear, rateLimit" if False else old[old.find("{")+1:old.rfind("}")].strip()))
# أعقد من اللازم — استبدال مباشر أدق:
s = open(P).read()
import re
m = re.search(r'import \{([^}]+)\} from "@/lib/auth";', s)
assert m, "auth import not found"
names = [n.strip() for n in m.group(1).split(",") if n.strip()]
for add in ("durableRateLimit", "lockoutCheck", "lockoutRecord", "lockoutClear"):
    if add not in names:
        names.append(add)
s = s.replace(m.group(0), 'import { ' + ", ".join(names) + ' } from "@/lib/auth";', 1)

# qr-login: durable
old = '''    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    rateLimit(`portal-login:${ip}`, 12, 600_000);'''
assert s.count(old) == 1
s = s.replace(old, '''    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    await durableRateLimit(`portal-login:${ip}`, 12, 600_000);''')

# login: durable + lockout (الرد بنفس رسالة الفشل العادية — مفيش كاشف وجود)
old = '''  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  rateLimit(`portal-login:${ip}`, 12, 600_000);
  const codeKey = String(body.code ?? "").replace(/\\D/g, "").slice(-5);
  if (codeKey) rateLimit(`portal-login-code:${codeKey}`, 6, 600_000);

  const result = await verifyStudentLogin(String(body.code ?? ""), String(body.phone ?? ""));
  if (!result.ok) throw new ApiError(result.error, 401);

  await createPortalSession(result.studentId);
  return ok({ ok: true });
});'''
assert s.count(old) == 1
s = s.replace(old, '''  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  await durableRateLimit(`portal-login:${ip}`, 12, 600_000);
  const codeKey = String(body.code ?? "").replace(/\\D/g, "").slice(-5);
  if (codeKey) await durableRateLimit(`portal-login-code:${codeKey}`, 6, 600_000);

  // قفل الكود بعد فشل متكرر (20 فشل/ساعة → تجميد 15 دقيقة، موافقة المالك 2026-12-01).
  // الكود المتجمّد بيرد بنفس رسالة فشل التحقق العادية — مفيش أي تمييز بينه وبين كود غلط.
  const lockKey = codeKey ? `portal-lock:${codeKey}` : "";
  const STUDENT_FAIL_MSG = "الكود أو رقم الموبايل مش متطابقين — تأكد منهم وجرب تاني.";
  if (lockKey && (await lockoutCheck(lockKey))) throw new ApiError(STUDENT_FAIL_MSG, 401);

  const result = await verifyStudentLogin(String(body.code ?? ""), String(body.phone ?? ""));
  if (!result.ok) {
    if (lockKey) await lockoutRecord(lockKey);
    throw new ApiError(result.error, 401);
  }
  if (lockKey) await lockoutClear(lockKey);

  await createPortalSession(result.studentId);
  return ok({ ok: true });
});''')
open(P, "w").write(s)
print("4) portal route ok")

# ===== 5) teacher-portal route =====
P = "/home/z/my-project/src/app/api/teacher-portal/route.ts"
s = open(P).read()
m = re.search(r'import \{([^}]+)\} from "@/lib/auth";', s)
assert m, "auth import not found"
names = [n.strip() for n in m.group(1).split(",") if n.strip()]
for add in ("durableRateLimit", "lockoutCheck", "lockoutRecord", "lockoutClear"):
    if add not in names:
        names.append(add)
s = s.replace(m.group(0), 'import { ' + ", ".join(names) + ' } from "@/lib/auth";', 1)

old = '''  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  rateLimit(`teacher-portal-login:${ip}`, 12, 600_000);
  const codeKey = String(body.code ?? "").replace(/\\D/g, "").slice(-4);
  if (codeKey) rateLimit(`teacher-login-code:${codeKey}`, 6, 600_000);

  const result = await verifyTeacherLogin(String(body.phone ?? ""), String(body.code ?? ""));
  if (!result.ok) throw new ApiError(result.error, 401);

  await createTeacherSession(result.teacherId);
  return ok({ ok: true });
});'''
assert s.count(old) == 1
s = s.replace(old, '''  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  await durableRateLimit(`teacher-portal-login:${ip}`, 12, 600_000);
  const codeKey = String(body.code ?? "").replace(/\\D/g, "").slice(-4);
  if (codeKey) await durableRateLimit(`teacher-login-code:${codeKey}`, 6, 600_000);

  // قفل كود المدرس بعد فشل متكرر — نفس رسالة الفشل العادية (مفيش كاشف وجود)
  const lockKey = codeKey ? `teacher-lock:${codeKey}` : "";
  const TEACHER_FAIL_MSG = "الموبايل أو الكود مش متطابقين — تأكد منهم وجرب تاني.";
  if (lockKey && (await lockoutCheck(lockKey))) throw new ApiError(TEACHER_FAIL_MSG, 401);

  const result = await verifyTeacherLogin(String(body.phone ?? ""), String(body.code ?? ""));
  if (!result.ok) {
    if (lockKey) await lockoutRecord(lockKey);
    throw new ApiError(result.error, 401);
  }
  if (lockKey) await lockoutClear(lockKey);

  await createTeacherSession(result.teacherId);
  return ok({ ok: true });
});'''
)
open(P, "w").write(s)
print("5) teacher-portal route ok")

# ===== 6) staff login → durable =====
P = "/home/z/my-project/src/app/api/auth/route.ts"
s = open(P).read()
m = re.search(r'import \{([^}]+)\} from "@/lib/auth";', s)
names = [n.strip() for n in m.group(1).split(",") if n.strip()]
if "durableRateLimit" not in names:
    names.append("durableRateLimit")
s = s.replace(m.group(0), 'import { ' + ", ".join(names) + ' } from "@/lib/auth";', 1)
old = '''  rateLimit(`login:${username}`, 8, 60_000);'''
assert s.count(old) == 1
s = s.replace(old, '''  await durableRateLimit(`login:${username}`, 8, 60_000);''')
old = '''  rateLimit(`login-ip:${__ip}`, 30, 60_000);'''
assert s.count(old) == 1
s = s.replace(old, '''  await durableRateLimit(`login-ip:${__ip}`, 30, 60_000);''')
open(P, "w").write(s)
print("6) staff login ok")

# ===== 7) التدقيق — أكواد مش بتتسجل =====
P = "/home/z/my-project/src/app/api/academics/route.ts"
s = open(P).read()
old = 'await logAudit({ user, action: AUDIT.TEACHER_CREATED, entity: "TEACHER", entityId: teacher.id, after: { name, loginCode } });'
assert s.count(old) == 1
s = s.replace(old, '''// التدقيق أنواع وIDs بس — الكود نفسه عمره ما يتسجل (موافقة المالك 2026-12-01)
    await logAudit({ user, action: AUDIT.TEACHER_CREATED, entity: "TEACHER", entityId: teacher.id, after: { event: "teacher-code-issued" } });''')
old = 'await logAudit({ user, action: AUDIT.GROUP_UPDATED, entity: "TEACHER", entityId: id, before: { name: teacher.name, loginCode: teacher.loginCode }, after: data });'
assert s.count(old) == 1
s = s.replace(old, '''// التدقيق أنواع وIDs بس — الكود القديم والجديد عمرهما ما يتسجلوا
    await logAudit({ user, action: AUDIT.GROUP_UPDATED, entity: "TEACHER", entityId: id, after: data.loginCode ? { event: "teacher-code-regenerated" } : data });''')
open(P, "w").write(s)
print("7) audit ok")
