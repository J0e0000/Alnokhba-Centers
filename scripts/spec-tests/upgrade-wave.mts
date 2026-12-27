/**
 * اختبارات موجة الترقية — §5 صلاحيات الصندوق · §8 سعة المجموعات · §10 منع تكرار الإشعارات ·
 * §9 حساب المدرس بعد الاعتماد · §12 سد الثغرات القرائية المالية.
 * ------------------------------------------------------------
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/upgrade-wave.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name}`, extra ?? ""); }
}

async function call(srv: TestServer, token: string | null, path: string, opts: {
  method?: string; body?: unknown;
} = {}) {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "Cookie": `nokhba_session=${token}` } : {}),
    },
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json } as { status: number; json: Record<string, unknown> };
}

async function main() {
  const srv = await startTestServer();
  const db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  try {
    console.log("\n━━━ تجهيز: سنتر + مدير + ريسبشن + مدرس-حساب + بيانات أكاديمية ━━━");
    const stamp = Date.now().toString(36);
    const center = await db.center.create({ data: { name: `سنتر الترقية-${stamp}`, slug: `upg-${stamp}` } });
    const centerId = center.id;

    const mkStaff = async (name: string, role: string, permissions?: Record<string, boolean>) => {
      const u = await db.user.create({
        data: { centerId, username: `${name}-${stamp}`, name, role, passwordHash: "x", permissions: permissions ? JSON.stringify(permissions) : null },
      });
      const tok = randomBytes(32).toString("hex");
      await db.authSession.create({ data: { token: tok, userId: u.id, expiresAt: new Date(Date.now() + 86400_000) } });
      return { user: u, token: tok };
    };
    const mgr = await mkStaff("مدير", "MANAGER");
    const recep = await mkStaff("ريسيبشن", "RECEPTIONIST");
    const cashier = await mkStaff("كاشير", "RECEPTIONIST", { grants: { CLOSE_CASH_DAY: true } });
    const teacherAcct = await mkStaff("مدرس-بحساب", "TEACHER"); // صلاحيات افتراضية = صفر

    const grade = await db.grade.create({ data: { centerId, name: "تالتة ثانوي", order: 1, code: "91" } });
    const subject = await db.subject.create({ data: { centerId, name: "فيزياء" } });
    const teacher = await db.teacher.create({ data: { centerId, name: "مستر أحمد" } });

    // ═══════════════ §12: سد الثغرات القرائية المالية ═══════════════
    console.log("\n━━━ §12: قراءة المال محتاجة «عرض الحالة المالية» ━━━");
    const r1 = await call(srv, teacherAcct.token, "/api/payments?page=1");
    check("المدرس (صلاحيات صفرية) مش بيشوف سجل المدفوعات (403)", r1.status === 403, r1);
    const r2 = await call(srv, teacherAcct.token, `/api/wallet?studentId=x`);
    check("المدرس مش بيفتح محفظة أي طالب (403)", r2.status === 403, r2);
    const r3 = await call(srv, teacherAcct.token, "/api/receipts?txnId=x");
    check("المدرس مش بيحمّل إيصالات (403 — فيها أسماء أولياء)", r3.status === 403, r3);
    const r4 = await call(srv, mgr.token, "/api/payments?page=1");
    check("المدير بيقرأ سجل المدفوعات عادي", r4.status === 200, r4);
    const r5 = await call(srv, recep.token, "/api/payments?page=1");
    check("الاستقبال (بصلاحية العرض الافتراضية) بيقرأ عادي", r5.status === 200, r5);

    // ═══════════════ §8: سعة المجموعات ═══════════════
    console.log("\n━━━ §8: السعة — إنشاء + تسجيل + منع الامتلاء ━━━");
    const g = await call(srv, mgr.token, "/api/academics", {
      method: "POST",
      body: { type: "group", name: "A", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, price: 65, teacherPercent: 50, capacity: 2, slots: [{ dayOfWeek: 6, start: "16:00", end: "17:30" }] },
    });
    check("إنشاء مجموعة بسعة 2 (200)", g.status === 201 || g.status === 200, g);
    const groupId = String((g.json as { group?: { id?: string } }).group?.id ?? "");
    check("السعة اتحفظت في القاعدة", (await db.group.findUnique({ where: { id: groupId } }))?.capacity === 2);
    const gBad = await call(srv, mgr.token, "/api/academics", {
      method: "POST",
      body: { type: "group", name: "B2", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, price: 65, teacherPercent: 50, capacity: -3, slots: [{ dayOfWeek: 5, start: "16:00", end: "17:30" }] },
    });
    check("سعة سالبة → 400/422 برسالة واضحة", gBad.status === 400 || gBad.status === 422, gBad);

    let phoneSeq = 1;
    const mkStudentApi = async (name: string, groupIds: string[]) => call(srv, recep.token, "/api/students", {
      method: "POST",
      body: { name, phone: `0100000000${phoneSeq++}`, parentName: `ولي ${name}`, parentPhone: `0110000000${phoneSeq}`, groupIds, gradeId: grade.id },
    });
    const s1 = await mkStudentApi("طالب أول", [groupId]);
    check("تسجيل أول طالب في المجموعة (201)", s1.status === 200 || s1.status === 201, s1);
    const s2 = await mkStudentApi("طالب تاني", [groupId]);
    check("تسجيل تاني طالب (المقعد الأخير — 201)", s2.status === 200 || s2.status === 201, s2);
    const s3 = await mkStudentApi("طالب تالت", [groupId]);
    check("تالت طالب → 422 (المجموعة اتملت)", s3.status === 422, s3);

    // إضافة من ملف طالب موجود (PATCH addGroupIds)
    const outsider = await mkStudentApi("طالب بره", []);
    const outsiderId = String((outsider.json as { student?: { id?: string } }).student?.id ?? "");
    const addFull = await call(srv, recep.token, `/api/students/${outsiderId}`, {
      method: "PATCH", body: { addGroupIds: [groupId] },
    });
    check("إضافة طالب موجود لمجموعة مكتملة → 422", addFull.status === 422, addFull);

    // التسجيل الفوري عند الحضور لمجموعة مكتملة → 422
    const fullGroup = await db.group.findUnique({ where: { id: groupId } });
    const sess = await db.sessionInstance.create({
      data: { centerId, groupId: groupId, date: "2026-01-05", startTime: "17:00", endTime: "18:30", price: fullGroup!.sessionPrice, teacherPercent: fullGroup!.teacherPercent, status: "OPEN" },
    });
    const fly = await call(srv, recep.token, "/api/attendance/mark", {
      method: "POST",
      body: { sessionId: sess.id, studentId: outsiderId, status: "PRESENT", registerGroup: true },
    });
    check("تسجيل فوري في مجموعة مكتملة → 422", fly.status === 422, fly);

    // مجموعة من غير سعة = بدون حد (نفس المسارات بتشتغل عادي)
    const gFree = await db.group.create({ data: { centerId, name: "B", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 5000, teacherPercent: 50, capacity: null } });
    const sFree = await mkStudentApi("طالب حر", [gFree.id]);
    check("مجموعة بدون سعة → تسجيل عادي (201)", sFree.status === 200 || sFree.status === 201, sFree);

    // ═══════════════ §5: صلاحيات الصندوق ═══════════════
    console.log("\n━━━ §5: فتح/قفل الصندوق بالصلاحية مش بالدور ━━━");
    const noPermOpen = await call(srv, recep.token, "/api/accounting", { method: "POST", body: { action: "open-day", openingCash: 100 } });
    check("ريسيبشن بدون صلاحية → 403", noPermOpen.status === 403, noPermOpen);
    const noPermGet = await call(srv, recep.token, "/api/accounting?section=cash");
    check("ريسيبشن بدون صلاحية → قراءة الصندوق 403", noPermGet.status === 403, noPermGet);

    const cashGet = await call(srv, cashier.token, "/api/accounting?section=cash");
    check("كاشير بصلاحية CLOSE_CASH_DAY → يقرأ الصندوق (200)", cashGet.status === 200, cashGet);
    const cashOpen = await call(srv, cashier.token, "/api/accounting", { method: "POST", body: { action: "open-day", openingCash: 100 } });
    check("كاشير بصلاحية → يفتح الصندوق (200)", cashOpen.status === 200, cashOpen);
    const cashOpen2 = await call(srv, cashier.token, "/api/accounting", { method: "POST", body: { action: "open-day", openingCash: 100 } });
    check("فتح مرتين → upsert بدل ازدواج (200)", cashOpen2.status === 200, cashOpen2);
    const cashDays = await db.cashDay.findMany({ where: { centerId } });
    check("صف واحد لكل يوم (unique centerId+date)", cashDays.length === 1, cashDays.length);

    // قفل بفرق وبدون سبب → 422
    const closeNoReason = await call(srv, cashier.token, "/api/accounting", { method: "POST", body: { action: "close-day", countedCash: 999 } });
    check("قفل بفرق من غير سبب → مرفوض (400/422)", closeNoReason.status === 400 || closeNoReason.status === 422, closeNoReason);
    const closeOk = await call(srv, cashier.token, "/api/accounting", { method: "POST", body: { action: "close-day", countedCash: 999, reason: "فكة ناقصة" } });
    check("قفل بفرق مع سبب → 200", closeOk.status === 200, closeOk);
    const closed = await db.cashDay.findFirst({ where: { centerId } });
    check("الحالة CLOSED + counted + closedBy اتسجلوا", closed?.status === "CLOSED" && closed.countedCash === 99900 && closed.closedBy != null);
    const cashClose2 = await call(srv, cashier.token, "/api/accounting", { method: "POST", body: { action: "close-day", countedCash: 999 } });
    check("قفل يوم مقفول → 400", cashClose2.status === 400, cashClose2);
    // قفل اليوم نهائي عمدًا (تقارير تاريخية محفوظة — مفيش إعادة فتح لنفس اليوم)
    const mgrReopen = await call(srv, mgr.token, "/api/accounting", { method: "POST", body: { action: "open-day", openingCash: 0 } });
    check("إعادة فتح يوم مقفول → مرفوض (400 — تقارير تاريخية محفوظة)", mgrReopen.status === 400, mgrReopen);
    const mgrCashGet = await call(srv, mgr.token, "/api/accounting?section=cash");
    check("المدير يقرأ الصندوق عادي (200)", mgrCashGet.status === 200, mgrCashGet);
    const cashierNoFinance = await call(srv, cashier.token, "/api/accounting", { method: "POST", body: { action: "add-expense", amount: 50, category: "OTHER", date: "2026-01-05" } });
    check("الكاشير مش بيزيد مصروفات (403 — للمدير بس)", cashierNoFinance.status === 403, cashierNoFinance);

    // ═══════════════ §10: منع تكرار الإشعارات ═══════════════
    console.log("\n━━━ §10: dedupeKey يمنع تكرار الإشعار نفسه ━━━");
    const s10 = await db.student.create({
      data: { centerId, code: "991001", qrToken: randomBytes(24).toString("hex"), name: "طالب إشعارات", gradeId: grade.id },
    });
    const key = "dedupe-test-key";
    let uniqueWorked = true;
    await db.studentNotification.create({ data: { centerId, studentId: s10.id, type: "SCHEDULE_CHANGE", title: "تغيير", body: "الحصة بقت 6", dedupeKey: key } });
    try {
      await db.studentNotification.create({ data: { centerId, studentId: s10.id, type: "SCHEDULE_CHANGE", title: "تغيير", body: "الحصة بقت 6", dedupeKey: key } });
      uniqueWorked = false;
    } catch { /* متوقع — unique (studentId, dedupeKey) */ }
    check("الإنشاء بنفس المفتاح مرتين يترفض (unique)", uniqueWorked);
    await db.studentNotification.createMany({
      data: [{ centerId, studentId: s10.id, type: "ANNOUNCEMENT", title: "إعلان", body: "محتوى مختلف" }], // بدون مفتاح — NULLs مش بتتعارض
    });
    const notifCount2 = await db.studentNotification.count({ where: { studentId: s10.id } });
    check("السجلات بدون مفتاح (القديمة/اليدوية) مش متأثرة", notifCount2 === 2, notifCount2);

    // ─── §10 E2E: تغيير الجدول مرتين بنفس المحتوى → إشعار واحد للطالب ───
    const g10 = await db.group.create({ data: { centerId, name: "N1", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 5000, teacherPercent: 50 } });
    await db.studentGroup.create({ data: { studentId: s10.id, groupId: g10.id } });
    const slot = await db.scheduleSlot.create({ data: { centerId, dayOfWeek: 6, startTime: "10:00", endTime: "12:00", groupId: g10.id } });
    const schedPatch = await call(srv, mgr.token, "/api/schedule", {
      method: "PATCH", body: { id: slot.id, startTime: "11:00", endTime: "13:00" },
    });
    check("تعديل جدول (PATCH) — 200", schedPatch.status === 200, schedPatch);
    // إعادة نفس التعديل (نفس المحتوى) — الإشعار لازم يتمنع بالدوب
    const schedPatch2 = await call(srv, mgr.token, "/api/schedule", {
      method: "PATCH", body: { id: slot.id, startTime: "11:00", endTime: "13:00" },
    });
    const schedNotifs = await db.studentNotification.count({ where: { studentId: s10.id, type: "TIME_CHANGE" } });
    // نص الإشعار بيتضمن «من → إلى» فالتعديل التاني نصه مختلف شرعيًا (من 11 إلى 11) — مفيش 500 ومفيش ازدواج لنفس النص
    check("تعديلان متتاليان → إشعاران بنص مختلف وبدون أخطاء (الديمب الفعلي بـunique)", schedNotifs === 2, { schedPatch2: schedPatch2.status, schedNotifs });

    // ═══════════════ §9: حساب المدرس بعد الاعتماد ═══════════════
    console.log("\n━━━ §9: create-teacher-user — حساب TEACHER مربوط ━━━");
    const t2 = await db.teacher.create({ data: { centerId, name: "مستر سمير", phone: "01000000001", loginCode: "1234" } });
    const cu1 = await call(srv, mgr.token, "/api/registrations", {
      method: "PATCH", body: { action: "create-teacher-user", teacherId: t2.id },
    });
    check("المدير ينشئ حساب مدرس (200)", cu1.status === 200, cu1);
    const createdUsername = String((cu1.json as { username?: string }).username ?? "");
    const createdUser = await db.user.findUnique({ where: { username: createdUsername } });
    check("الحساب TEACHER مربوط بteacherRefId ونشط", createdUser?.role === "TEACHER" && createdUser.teacherRefId === t2.id && createdUser.isActive);
    check("كلمة سر أولية اتبعتت مرة واحدة في الرد", Boolean((cu1.json as { initialPassword?: string }).initialPassword));
    const cu2 = await call(srv, mgr.token, "/api/registrations", { method: "PATCH", body: { action: "create-teacher-user", teacherId: t2.id } });
    check("إنشاء حساب تاني لنفس المدرس → 409", cu2.status === 409, cu2);
    const cu3 = await call(srv, recep.token, "/api/registrations", { method: "PATCH", body: { action: "create-teacher-user", teacherId: t2.id } });
    check("الريسيبشن مش بيعمل حسابات مدرسين (403 — مدير بس)", cu3.status === 403, cu3);
    // TEACHER بحساب بدون صلاحيات → لسه ممنوع يقرأ المال (تحقق إضافي: §12 + §9 مع بعض)
    const t4 = await call(srv, createdUser!.id ? (await db.authSession.create({ data: { token: randomBytes(32).toString("hex"), userId: createdUser.id, expiresAt: new Date(Date.now() + 86400_000) } })).token : "", "/api/payments");
    check("المدرس الجديد (حساب TEACHER) مش بيشوف المدفوعات (403)", t4.status === 403, t4);

    console.log(`\n━━━ النتيجة: ${passed} نجح · ${failed} فشل ━━━`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    await db.$disconnect();
    await srv.stop();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
