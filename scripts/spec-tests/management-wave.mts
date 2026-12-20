/**
 * اختبارات موجة الإدارة — التسجيل الذاتي + رسائل المدرسين + الجلسات الخاصة + المصروفات
 * ------------------------------------------------------------
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التغطية:
 *   1) روابط التسجيل: إنشاء (مدير) + عام يشوف بيانات السنتر
 *   2) التسجيل الذاتي: idempotency كاملة — إرسال مكرر = نفس الكود بدون صف تاني،
 *      honeypot بدون كتابة، لينك مقفول مرفوض، المزامنة مرتين = طالب واحد بس
 *   3) عزل المستأجرين: مدير سنتر B مش بيشوف تسجيلات ولا مصروفات A
 *   4) رسائل المدرسين: تحضير → موافقة → طابور واتساب dedupeKey — اعتماد مكرر
 *      مبيضاعّش عناصر تانية، والرفض محتاج سبب
 *   5) الجلسات الخاصة: فتح/عدد المدرس/قفل — والمدرس مش بيشوف غير جلساته
 *   6) المصروفات: الكاشير يضيف (ADD_EXPENSE)، التعديل/الحذف للمدير بس،
 *      الحذف ناعم وبيختفي من التقارير، ومسار التدقيق موجود
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/management-wave.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let db: PrismaClient;
let srv: TestServer;
let passed = 0, failed = 0;
const failures: string[] = [];
let baseUrl = "";
let stamp = "";
let idA = "", idB = "";

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

async function call(path: string, opts: { as?: string; method?: string; body?: unknown } = {}): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.as) headers["cookie"] = `nokhba_session=${opts.as}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json: json as Record<string, unknown> };
}

/** استدعاء ببورتال المدرس (كوكي nokhba_teacher) */
async function tcall(path: string, opts: { token: string; method?: string; body?: unknown }): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers: { "content-type": "application/json", cookie: `nokhba_teacher=${opts.token}` },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json: json as Record<string, unknown> };
}

async function seedCenter(tag: "A" | "B") {
  const center = await db.center.create({
    data: {
      name: `سنتر ${tag} موجة ${stamp}`,
      slug: `wave-${tag.toLowerCase()}-${stamp}`,
      primaryColor: tag === "A" ? "#0B1B4F" : "#111111",
      secondaryColor: "#2563EB",
    },
  });
  const mkUser = async (role: string, username: string) => {
    const u = await db.user.create({
      data: { username, passwordHash: "x", name: role === "MANAGER" ? `مدير${tag}` : `كاشير${tag}`, role, centerId: center.id, isActive: true },
    });
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    return { user: u, token };
  };
  const mgr = await mkUser("MANAGER", `wave-mgr-${tag}-${stamp}`);
  const cashier = await mkUser("RECEPTIONIST", `wave-cash-${tag}-${stamp}`);
  return { center, mgrToken: mgr.token, cashierToken: cashier.token };
}

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول — موجة الإدارة ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);
  stamp = String(Date.now()).slice(-8);

  const A = await seedCenter("A");
  const B = await seedCenter("B");
  idA = A.center.id; idB = B.center.id;

  /* ═════════════ 1) روابط التسجيل ═════════════ */
  console.log("\n── 1) روابط التسجيل الذاتي ──");
  const rl = await call("/api/registration-links", { as: A.mgrToken, method: "POST", body: { action: "create", label: "لينك سبتمبر" } });
  check("إنشاء لينك — 201 ومدير فقط", rl.status === 201 && typeof (rl.json as { link?: { token?: string } }).link?.token === "string");
  const linkToken = (rl.json as { link: { token: string } }).link.token;

  const rlCashier = await call("/api/registration-links", { as: A.cashierToken, method: "POST", body: { action: "create" } });
  check("الكاشير مش بيبني لينك (مدير بس) — 403", rlCashier.status === 403);

  const lookup = await call(`/api/public/registration?t=${linkToken}`);
  const lookupJ = lookup.json as { center?: { name: string }; grades?: string[] };
  check("العام يشوف بيانات السنتر من التوكن (بدون centerId في الرابط)", lookup.status === 200 && String(lookupJ.center?.name ?? "").includes("سنتر A") && Array.isArray(lookupJ.grades));

  /* ═════════════ 2) التسجيل الذاتي + idempotency ═════════════ */
  console.log("\n── 2) التسجيل الذاتي — الطابور السحابي والمزامنة ──");
  const regBody = { token: linkToken, name: "أحمد محمد علي", studentPhone: "01011112222", parentName: "محمد علي", parentPhone: "01222223333", gradeName: "الصف الأول الإعدادي", note: "من فورم الاختبار" };
  const reg1 = await call("/api/public/registration", { method: "POST", body: regBody });
  const reg1J = reg1.json as { status?: string; code?: string };
  check("أول تسجيل — 201 + كود مبدئي", reg1.status === 201 && reg1J.status === "created" && !!reg1J.code);
  const reservedCode = reg1J.code ?? "";

  const reg2 = await call("/api/public/registration", { method: "POST", body: regBody });
  const reg2J = reg2.json as { status?: string; code?: string };
  check("إرسال مكرر (نفس الاسم + موبايل ولي الأمر) — نفس الصف ونفس الكود بدون تكرار", reg2.status === 200 && reg2J.status === "existing" && reg2J.code === reservedCode);

  const subCount = await db.registrationSubmission.count({ where: { centerId: idA, name: "أحمد محمد علي" } });
  check("صف واحد فعليًا في الطابور (idemKey فريد على مستوى الداتابيز)", subCount === 1);

  const regHoney = await call("/api/public/registration", { method: "POST", body: { ...regBody, name: "بوت وهمي تجريبي", website: "spam" } });
  const honeyRows = await db.registrationSubmission.count({ where: { centerId: idA, name: "بوت وهمي تجريبي" } });
  check("honeypot: بوت مالي الحقل المخفي — نجاح وهمي بدون كتابة", regHoney.status === 201 && honeyRows === 0);

  // مزامنة تلقائية — أول قراءة للإدارة بتحوّل الطابور لطلاب
  const inbox1 = await call("/api/registrations", { as: A.mgrToken });
  const inbox1J = inbox1.json as { pending?: number; synced?: number; lastSync?: { created?: number } };
  check("المزامنة التلقائية على أول قراءة — PENDING صفر وSYNCED 1", inbox1.status === 200 && inbox1J.pending === 0 && inbox1J.synced === 1 && inbox1J.lastSync?.created === 1);

  const studentsA = await db.student.findMany({ where: { centerId: idA, name: "أحمد محمد علي" } });
  check("طالب واحد بالظبط اتعمل من التسجيل", studentsA.length === 1 && !!studentsA[0]?.qrToken);

  const inbox2 = await call("/api/registrations", { as: A.mgrToken });
  const inbox2J = inbox2.json as { lastSync?: { created?: number; processed?: number } };
  check("مزامنة معادة (retry بعد النجاح) — صفر إنشاء جديد (idempotent)", inbox2.status === 200 && (inbox2J.lastSync?.created ?? 0) === 0);

  // مزامنة صف واحد يدويًا لصف مُزامن بالفعل — مفيش شغل جديد ومفيش طالب إضافي
  const subRow = await db.registrationSubmission.findFirstOrThrow({ where: { centerId: idA, name: "أحمد محمد علي" } });
  const manualSync = await call("/api/registrations", { as: A.mgrToken, method: "POST", body: { id: subRow.id } });
  const msJ = manualSync.json as { result?: { created?: number; duplicates?: number; processed?: number } };
  check("مزامنة يدوية صريحة لصف مُزامن — صفر شغل جديد (idempotent)", manualSync.status === 200 && msJ.result?.created === 0 && msJ.result?.processed === 0);
  const studentsAfterManual = await db.student.count({ where: { centerId: idA, name: "أحمد محمد علي" } });
  check("لسه طالب واحد بعد كل محاولات المزامنة", studentsAfterManual === 1);

  // إيقاف اللينك → أي تسجيل جديد مرفوض
  const linkRow = await db.registrationLink.findFirstOrThrow({ where: { token: linkToken } });
  await call("/api/registration-links", { as: A.mgrToken, method: "PATCH", body: { id: linkRow.id, isActive: false } });
  const regClosed = await call("/api/public/registration", { method: "POST", body: { token: linkToken, name: "وليد سعيد عباس", parentPhone: "01055556666" } });
  check("لينك مقفول — التسجيل الجديد مرفوض 403", regClosed.status === 403);

  // تجديد اللينك = قفع القديم + توكن جديد
  const rl2 = await call("/api/registration-links", { as: A.mgrToken, method: "POST", body: { action: "regenerate", label: "لينك أكتوبر" } });
  const newToken = (rl2.json as { link: { token: string } }).link.token;
  const oldRows = await db.registrationLink.count({ where: { centerId: idA, isActive: true } });
  check("تجديد اللينك — لينك جديد نشط والقديم اتقفل", rl2.status === 201 && newToken !== linkToken && oldRows === 1);
  const regOpen = await call("/api/public/registration", { method: "POST", body: { token: newToken, name: "وليد سعيد عباس", parentPhone: "01055556666" } });
  check("التسجيل شغال على اللينك الجديد", regOpen.status === 201);

  /* ═════════════ 3) عزل المستأجرين ═════════════ */
  console.log("\n── 3) عزل المستأجرين ──");
  const inboxB = await call("/api/registrations", { as: B.mgrToken });
  const inboxBJ = inboxB.json as { submissions?: { name: string }[] };
  check("مدير B مش بيشوف تسجيلات A", inboxB.status === 200 && (inboxBJ.submissions ?? []).every((s) => !String(s.name).includes("أحمد")));
  const expB = await call("/api/expenses", { as: B.mgrToken });
  const expBJ = expB.json as { expenses?: unknown[] };
  check("مدير B مش بيشوف مصروفات A (قايمة فاضية ليه)", expB.status === 200 && (expBJ.expenses ?? []).length === 0);

  /* ═════════════ 4) رسائل المدرسين — طابور الموافقة ═════════════ */
  console.log("\n── 4) رسائل المدرسين — موافقة المدير ──");
  const teacher = await db.teacher.create({ data: { centerId: idA, name: "أ. محمود التجريبي", phone: "01099998888" } });
  const tTok = randomBytes(32).toString("hex");
  await db.teacherPortalSession.create({ data: { token: tTok, teacherId: teacher.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const gradeA = await db.grade.create({ data: { centerId: idA, name: `صف موجة ${stamp}`, order: 1 } });
  const subjectA = await db.subject.create({ data: { centerId: idA, name: `مادة ${stamp}` } });
  const groupA = await db.group.create({ data: { centerId: idA, name: "A", gradeId: gradeA.id, subjectId: subjectA.id, sessionPrice: 5000, teacherPercent: 50, teacherId: teacher.id } });
  const parentPhone = `01234567${stamp.slice(-3)}`;
  const stu = await db.student.create({ data: { centerId: idA, code: `W${stamp}`, qrToken: randomBytes(16).toString("hex"), name: "طالب رسايل", parentName: "ولي رسايل", parentPhone, gradeId: gradeA.id } });
  await db.studentGroup.create({ data: { groupId: groupA.id, studentId: stu.id, status: "ACTIVE" } });

  const tm1 = await tcall("/api/teacher-portal/message-students", { token: tTok, method: "POST", body: { targetType: "student", studentId: stu.id, text: "الحصة بتاعة بكرة معداة ساعة" } });
  const tm1J = tm1.json as { message?: { id: string; number: string } };
  check("المدرس يحضّر رسالة لطالب من طلابه — 201 PENDING", tm1.status === 201 && !!tm1J.message?.number);

  // مرفوض: طالب مش من طلابه
  const teacher2 = await db.teacher.create({ data: { centerId: idA, name: "أ. آخر مدرس", phone: "01077776666" } });
  const tTok2 = randomBytes(32).toString("hex");
  await db.teacherPortalSession.create({ data: { token: tTok2, teacherId: teacher2.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const tmForeign = await tcall("/api/teacher-portal/message-students", { token: tTok2, method: "POST", body: { targetType: "student", studentId: stu.id, text: "رسالة لطالب مش طلابي" } });
  check("المدرس التاني مش بيبعت لطالب مش من طلابه — 403", tmForeign.status === 403);

  // طابور المدير + الاعتماد
  const tmList1 = await call("/api/teacher-messages", { as: A.mgrToken });
  const tmList1J = tmList1.json as { pendingCount?: number; messages?: { id: string; status: string }[] };
  const pendingMsg = (tmList1J.messages ?? []).find((m) => m.status === "PENDING");
  check("طابور المدير بيشوف الرسالة PENDING", tmList1.status === 200 && tmList1J.pendingCount === 1 && !!pendingMsg);

  const approve1 = await call("/api/teacher-messages", { as: A.mgrToken, method: "PATCH", body: { id: pendingMsg?.id, action: "approve" } });
  const approve1J = approve1.json as { queued?: number; recipients?: number };
  check("اعتماد الرسالة — عنصر واحد في طابور الواتساب", approve1.status === 200 && approve1J.queued === 1 && approve1J.recipients === 1);
  const queueCount1 = await db.messageQueueItem.count({ where: { centerId: idA, templateKey: "teacher_msg" } });
  check("طابور واتساب فيه عنصر واحد بالظبط", queueCount1 === 1);

  // اعتماد مكرر — مرفوض + مفيش عنصر تاني
  const approve2 = await call("/api/teacher-messages", { as: A.mgrToken, method: "PATCH", body: { id: pendingMsg?.id, action: "approve" } });
  const queueCount2 = await db.messageQueueItem.count({ where: { centerId: idA, templateKey: "teacher_msg" } });
  check("اعتماد مكرر — 409 ومفيش إرسال مزدوج (قفل حالة + dedupeKey)", approve2.status === 409 && queueCount2 === 1);

  // رفض بدون سبب → مرفوض، وبسبب → بيوصّل
  const tm2 = await tcall("/api/teacher-portal/message-students", { token: tTok, method: "POST", body: { targetType: "group", groupId: groupA.id, text: "رسالة تانية للمراجعة" } });
  check("رسالة تانية للمجموعة — 201", tm2.status === 201);
  const tmList2 = await call("/api/teacher-messages", { as: A.mgrToken });
  const pending2 = (tmList2.json as { messages: { id: string; status: string }[] }).messages.find((m) => m.status === "PENDING");
  const rejNoReason = await call("/api/teacher-messages", { as: A.mgrToken, method: "PATCH", body: { id: pending2?.id, action: "reject", note: "" } });
  check("رفض بدون سبب — 400", rejNoReason.status === 400);
  const rej = await call("/api/teacher-messages", { as: A.mgrToken, method: "PATCH", body: { id: pending2?.id, action: "reject", note: "المواعيد مش مظبوطة" } });
  check("رفض بسبب — 200", rej.status === 200);

  // المدرس يشوف حالته (بورتاله بس)
  const myMsgs = await tcall("/api/teacher-portal/message-students", { token: tTok });
  const myMsgsJ = myMsgs.json as { messages?: { status: string }[] };
  check("المدرس يشوف رسايله وحالتها (APPROVED + REJECTED)", myMsgs.status === 200 && (myMsgsJ.messages ?? []).some((m) => m.status === "APPROVED") && (myMsgsJ.messages ?? []).some((m) => m.status === "REJECTED"));

  /* ═════════════ 5) الجلسات الخاصة ═════════════ */
  console.log("\n── 5) الجلسات الخاصة (عدد الحضور الكلي فقط) ──");
  const psOpen = await call("/api/private-sessions", { as: A.cashierToken, method: "POST", body: { teacherId: teacher.id, date: new Date().toISOString().slice(0, 10), startTime: "17:00" } });
  check("الكاشير يفتح جلسة خاصة (مدرس + وقت) — 201", psOpen.status === 201);
  const psId = (psOpen.json as { id?: string }).id ?? "";

  const psTeacherGet = await tcall("/api/teacher-portal/private-session", { token: tTok });
  const psTeacherGetJ = psTeacherGet.json as { sessions?: { id: string; attendanceCount: number | null }[] };
  check("المدرس يشوف جلسته الشغالة في بورتاله", psTeacherGet.status === 200 && (psTeacherGetJ.sessions ?? []).some((s) => s.id === psId));

  const psCount = await tcall("/api/teacher-portal/private-session", { token: tTok, method: "PATCH", body: { sessionId: psId, attendanceCount: 14 } });
  check("المدرس يسجل عدد الحضور الكلي (14)", psCount.status === 200);
  const psRow = await db.privateSession.findUniqueOrThrow({ where: { id: psId } });
  check("العدد محفوظ باسم المدرس وبدون أي بيانات طلاب", psRow.attendanceCount === 14 && psRow.countUpdatedByName?.includes("محمود") === true);

  const psForeign = await tcall("/api/teacher-portal/private-session", { token: tTok2, method: "PATCH", body: { sessionId: psId, attendanceCount: 99 } });
  check("المدرس التاني مش بيسجل عدد جلسة مش بتاعته — 404", psForeign.status === 404);

  const psStaffCount = await call("/api/private-sessions", { as: A.cashierToken, method: "PATCH", body: { id: psId, action: "set-count", attendanceCount: 20 } });
  check("الكاشير مش بيسجل عدد الحضور (للمدرس من بورتاله أو المدير) — 403", psStaffCount.status === 403);

  const psClose = await call("/api/private-sessions", { as: A.cashierToken, method: "PATCH", body: { id: psId, action: "close", endTime: "19:00" } });
  check("قفل الجلسة من الكاشير — CLOSED", psClose.status === 200);
  const psClose2 = await call("/api/private-sessions", { as: A.cashierToken, method: "PATCH", body: { id: psId, action: "close" } });
  check("قفل مكرر — 409", psClose2.status === 409);

  // الجلسة الخاصة بره الحضور الفردي — مفيش أي Attendance اتولد
  const attCount = await db.attendance.count({ where: { session: { centerId: idA } } });
  check("مفيش سجلات حضور فردي من الجلسات الخاصة", attCount === 0);

  /* ═════════════ 6) المصروفات — الصلاحيات والتدقيق ═════════════ */
  console.log("\n── 6) المصروفات — إضافة/تعديل/حذف بمسار تدقيق ──");
  const expAdd = await call("/api/expenses", { as: A.cashierToken, method: "POST", body: { category: "WATER", amount: "150.5", note: "فاتورة مياه", date: new Date().toISOString().slice(0, 10) } });
  check("الكاشير يضيف مصروف (ADD_EXPENSE) — 201", expAdd.status === 201);
  const expId = (expAdd.json as { id?: string }).id ?? "";
  const expRow = await db.expense.findUniqueOrThrow({ where: { id: expId } });
  check("المبلغ اتحول قروش صح (150.50 ج = 15050)", expRow.amount === 15050);

  const expBad = await call("/api/expenses", { as: A.cashierToken, method: "POST", body: { category: "WATER", amount: "-5" } });
  check("مبلغ سالب — مرفوض 422", expBad.status === 422);
  const expFuture = await call("/api/expenses", { as: A.cashierToken, method: "POST", body: { category: "WATER", amount: "10", date: "2030-01-01" } });
  check("تاريخ مستقبلي — مرفوض 422", expFuture.status === 422);

  const expEditCashier = await call("/api/expenses", { as: A.cashierToken, method: "PATCH", body: { id: expId, amount: "200" } });
  check("الكاشير مش ب يعدّل (EDIT_EXPENSE للمدير) — 403", expEditCashier.status === 403);

  const expEdit = await call("/api/expenses", { as: A.mgrToken, method: "PATCH", body: { id: expId, amount: "200", category: "CLEANING" } });
  const expRow2 = await db.expense.findUniqueOrThrow({ where: { id: expId } });
  check("المدير يعدّل — 200 وحقول التدقيق اتملت", expEdit.status === 200 && expRow2.amount === 20000 && expRow2.category === "CLEANING" && !!expRow2.updatedByName);

  const expDel = await call("/api/expenses", { as: A.mgrToken, method: "PATCH", body: { id: expId, action: "delete" } });
  const expRow3 = await db.expense.findUniqueOrThrow({ where: { id: expId } });
  check("الحذف ناعم — deletedAt/by محفوظين", expDel.status === 200 && !!expRow3.deletedAt && !!expRow3.deletedByName);

  const expGet = await call("/api/expenses", { as: A.mgrToken });
  const expGetJ = expGet.json as { expenses?: { id: string }[]; dayTotal?: number };
  check("المحذوف اختفى من القايمة والتقرير اليومي", expGet.status === 200 && (expGetJ.expenses ?? []).every((e) => e.id !== expId) && expGetJ.dayTotal === 0);

  const auditCount = await db.auditLog.count({ where: { centerId: idA, entity: "EXPENSE" } });
  check("مسار التدقيق: إضافة + تعديل + حذف مسجلين (3+)", auditCount >= 3);

  // التقارير التشغيلية فيها الجلسات الخاصة
  const today = new Date().toISOString().slice(0, 10);
  await db.expense.create({ data: { centerId: idA, category: "ELECTRICITY", amount: 30000, date: today, createdBy: "seed", createdByName: "seed" } });
  const rep = await call(`/api/reports?type=daily&from=${today}&to=${today}`, { as: A.mgrToken });
  const repJ = rep.json as { rows?: { privateCount?: number; privatePresent?: number }[] };
  check("التقرير اليومي فيه عمود الجلسات الخاصة (1 جلسة / 14 حضور)", rep.status === 200 && (repJ.rows ?? []).some((r) => r.privateCount === 1 && r.privatePresent === 14));

  /* ═════════════ الخلاصة ═════════════ */
  console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log(`✅ PASS: ${passed}   ❌ FAIL: ${failed}`);
  if (failures.length) {
    console.log("\nالإخفاقات:");
    for (const f of failures) console.log(`  • ${f}`);
  }
  await db.$disconnect();
  await srv.stop();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("💥 انفجر الاختبار:", e);
  try { await db?.$disconnect(); } catch { /* ignore */ }
  try { await srv?.stop(); } catch { /* ignore */ }
  process.exit(1);
});
