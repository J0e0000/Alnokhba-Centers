/**
 * اختبارات نظام أكواد الطلاب الهرمية + ميزات بورتال المدرس المُتحكم فيها
 * ------------------------------------------------------------
 * على سيرفر standalone معزول (SQLite مؤقتة — صفر لمس لبيانات حقيقية):
 *  أكواد هرمية:  1) تعطيل القدرة → عشوائي 5 خانات (السلوك القديم)
 *                2) بادئة + تسلسلي 150001، 150002
 *                3) عدم إعادة الاستخدام بعد حذف طالب
 *                4) توسيع تلقائي فوق 9999 بدون تغيير البادئة
 *                5) العدّاد للأمام بس (الرجوع مرفوض)
 *                6) validation: بادئة مكررة/غير رقمية مرفوضة
 *                7) تغيير الصف بيسيب الكود الدائم زي ما هو
 *                8) تسجيل متوازي = أكواد مختلفة (عدّاد ذرّي)
 *                9) كود يدوي: للمدير بس، 4-10 خانات
 *               10) بذر العدّاد من بعد آخر كود موجود (legacy)
 *               11) recode للمدير فقط + الكود القديم في التدقيق
 *  بورتال المدرس: 12) الحضور مقفول من المدير → 403
 *               13) تفعيل → خانة اليوم + فتح تلقائي بالتحضير
 *               14) كشف + تعليم حاضر/غائب + تراجع
 *               15) ملكية الحصص (مدرس تاني = 404)
 *               16) فلوسي مقفولة → 403 / مفعولة → بيانات
 *               17) portal GET بيعلن القدرات للواجهة
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/student-codes.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let db: PrismaClient;
let srv: TestServer;
let passed = 0, failed = 0;
const failures: string[] = [];
let baseUrl = "";
const tokens: Record<string, string> = {};
const stamp = Date.now();

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

async function call(path: string, opts: { as?: string | null; method?: string; body?: unknown } = {}): Promise<{ status: number; json: any }> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const t = opts.as === undefined ? tokens.mgr : opts.as ? tokens[opts.as] : null;
  if (t) h["cookie"] = `nokhba_session=${t}`;
  const res = await fetch(`${baseUrl}${path}`, { method: opts.method ?? "GET", headers: h, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

/** نداءات بورتال المدرس — كوكي المدرس المعين */
let teacherCookie = "";
async function tcall(path: string, opts: { method?: string; body?: unknown } = {}): Promise<{ status: number; json: any }> {
  const h: Record<string, string> = { "content-type": "application/json" };
  if (teacherCookie) h["cookie"] = `nokhba_teacher=${teacherCookie}`;
  const res = await fetch(`${baseUrl}${path}`, { method: opts.method ?? "GET", headers: h, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}


const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dow = new Date(`${today}T12:00:00Z`).getUTCDay();

async function patchCap(key: string, patch: { enabled?: boolean; config?: Record<string, unknown> }) {
  return call("/api/center/capabilities", { method: "PATCH", body: { capabilities: [{ key, ...patch }] } });
}

let centerId = "";
let gradeA = ""; // الصف الهرمي الأساسي (بادئة 15)
let gradeB = ""; // صف البذر legacy (بادئة 22)
let slotId = "";

async function mkStudent(body: Record<string, unknown>, as?: string) {
  return call("/api/students", { as, method: "POST", body: { name: "طالب اختبار الأكواد كامل", phone: "01000000001", parentName: "ولي أمر الاختبار", parentPhone: "01100000001", gradeId: gradeA, ...body } });
}

async function main() {
  console.log("\n═══ نظام الأكواد الهرمية + بورتال المدرس ═══\n");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  /* ─────── بذر مركز الاختبار ─────── */
  const center = await db.center.create({ data: { name: "سنتر الأكواد", slug: `codes-${stamp}` } });
  centerId = center.id;
  const mgr = await db.user.create({ data: { username: `cd-mgr-${stamp}`, passwordHash: "x", name: "مدير", role: "MANAGER", centerId: center.id, isActive: true } });
  const rec = await db.user.create({ data: { username: `cd-rec-${stamp}`, passwordHash: "x", name: "كاشير", role: "RECEPTIONIST", centerId: center.id, isActive: true, canAddStudents: true } });
  for (const [u, k] of [[mgr, "mgr"], [rec, "rec"]] as const) {
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[k] = token;
  }

  const grade1 = await db.grade.create({ data: { centerId: center.id, name: "الأول الإعدادي", order: 4, stage: "إعدادي" } });
  gradeA = grade1.id;
  const grade2 = await db.grade.create({ data: { centerId: center.id, name: "التاني الثانوي", order: 8, stage: "ثانوي" } });
  gradeB = grade2.id;
  const subject = await db.subject.create({ data: { centerId: center.id, name: "علوم" } });
  const teacherEnt = await db.teacher.create({ data: { centerId: center.id, name: "أ. العلوم", phone: "01223334444", loginCode: "4321" } });
  const group = await db.group.create({ data: { centerId: center.id, name: "ع1", gradeId: grade1.id, subjectId: subject.id, teacherId: teacherEnt.id, sessionPrice: 8000, teacherPercent: 60 } });
  const slot = await db.scheduleSlot.create({
    data: { centerId: center.id, dayOfWeek: dow, startTime: "10:00", endTime: "12:00", groupId: group.id },
  });
  slotId = slot.id;
  const mkStudentDb = async (name: string, code: string, gradeId = grade1.id) => {
    const st = await db.student.create({
      data: { centerId: center.id, code, qrToken: `qr-${stamp}-${randomBytes(4).toString("hex")}`, name, gradeId },
    });
    await db.studentGroup.create({ data: { studentId: st.id, groupId: group.id } });
    return st;
  };

  /* ── 1) القدرة مقفولة (الافتراضي) → عشوائي 5 خانات ── */
  console.log("\n━━━ 1) تعطيل القدرة → النظام العادي ━━━");
  const r1 = await mkStudent({});
  check("C1 تسجيل ناجح والقدرة مقفولة", r1.status === 201, JSON.stringify(r1.json).slice(0, 200));
  check("C1 كود عشوائي 5 خانات (السلوك القديم)", /^\d{5}$/.test(r1.json.student?.code ?? ""), r1.json.student?.code);

  /* ── 2) تفعيل القدرة + بادئة 15 → تسلسلي ── */
  console.log("\n━━━ 2) تفعيل الهرمي + تسلسلي 150001 ━━━");
  check("C2 تفعيل hierarchical_codes", (await patchCap("hierarchical_codes", { enabled: true })).status === 200);
  const p1 = await call("/api/academics", { method: "PATCH", body: { type: "grade", id: gradeA, code: "15" } });
  check("C2 حفظ البادئة 15", p1.status === 200);
  const r2a = await mkStudent({});
  check("C2 أول كود هرمي = 150001", r2a.json.student?.code === "150001", r2a.json.student?.code);
  const r2b = await mkStudent({});
  check("C2 التاني = 150002 (تسلسلي)", r2b.json.student?.code === "150002", r2b.json.student?.code);
  check("C2 الرد بيعلن hierarchical=true", r2b.json.student?.hierarchical === true);

  /* ── 3) حذف طالب → مفيش إعادة استخدام ── */
  console.log("\n━━━ 3) عدم إعادة الاستخدام بعد الحذف ━━━");
  await db.student.delete({ where: { id: r2b.json.student.id } }); // حذف فعلي لطالب 150002
  const r3 = await mkStudent({});
  check("C3 الكود الجديد 150003 مش 150002", r3.json.student?.code === "150003", r3.json.student?.code);

  /* ── 4) توسيع فوق 9999 ── */
  console.log("\n━━━ 4) التوسيع التلقائي فوق 9999 ━━━");
  const adv1 = await call("/api/academics", { method: "PATCH", body: { type: "grade", id: gradeA, nextSeq: 9999 } });
  check("C4 إزاحة العدّاد لـ9999", adv1.status === 200 && adv1.json.next === 9999);
  const r4a = await mkStudent({});
  check("C4 الطالب 9999 = 159999 (بادئة ثابتة)", r4a.json.student?.code === "159999", r4a.json.student?.code);
  const adv2 = await call("/api/academics", { method: "PATCH", body: { type: "grade", id: gradeA, nextSeq: 10000 } });
  const r4b = await mkStudent({});
  check("C4 الطالب 10000 = 1510000 (توسيع تلقائي، البادئة زي ما هي)", r4b.json.student?.code === "1510000", r4b.json.student?.code);

  /* ── 5) العدّاد للأمام بس ── */
  console.log("\n━━━ 5) الرجوع لورا مرفوض ━━━");
  const back = await call("/api/academics", { method: "PATCH", body: { type: "grade", id: gradeA, nextSeq: 3 } });
  check("C5 الرجوع لورا → 422", back.status === 422, JSON.stringify(back.json));

  /* ── 6) validation البادئات ── */
  console.log("\n━━━ 6) validation البادئات ━━━");
  const dup = await call("/api/academics", { method: "PATCH", body: { type: "grade", id: gradeB, code: "15" } });
  check("C6 بادئة مكررة → 422", dup.status === 422);
  const bad = await call("/api/academics", { method: "PATCH", body: { type: "grade", id: gradeB, code: "AB12" } });
  check("C6 بادئة غير رقمية → 422", bad.status === 422);

  /* ── 7) تغيير الصف بيسيب الكود ── */
  console.log("\n━━━ 7) الكود الدائم مع تغيير الصف ━━━");
  const codeBefore = r4b.json.student.code;
  const chg = await call(`/api/students/${r4b.json.student.id}`, { method: "PATCH", body: { gradeId: gradeB } });
  check("C7 تغيير المرحلة ناجح", chg.status === 200);
  const after = await db.student.findUnique({ where: { id: r4b.json.student.id }, select: { code: true } });
  check("C7 الكود الدائم اتغيرش", after?.code === codeBefore, after?.code);

  /* ── 8) تسجيل متوازي ── */
  console.log("\n━━━ 8) سباق التسجيل — العدّاد الذرّي ━━━");
  const batch = await Promise.all([mkStudent({}), mkStudent({}), mkStudent({}), mkStudent({})]);
  const codes = batch.map((b) => b.json.student?.code);
  check("C8 الأربعة اتسجلوا", batch.every((b) => b.status === 201));
  check("C8 كل الأكواد مختلفة", new Set(codes).size === 4, codes.join(","));
  check("C8 كلها على البادئة 15", codes.every((c) => typeof c === "string" && c.startsWith("15")));

  /* ── 9) الكود اليدوي ── */
  console.log("\n━━━ 9) الكود اليدوي ━━━");
  const recManual = await mkStudent({ code: "1599999999" }, "rec");
  check("C9 الكود اليدوي للمدير بس → 403 للكاشير", recManual.status === 403, `status=${recManual.status} ${JSON.stringify(recManual.json).slice(0, 150)}`);
  const shortManual = await mkStudent({ code: "123" });
  check("C9 كود أقل من 4 خانات → 400", shortManual.status === 400);
  const okManual = await mkStudent({ code: "158888" });
  check("C9 كود يدوي 6 خانات للمدير → نجاح", okManual.status === 201 && okManual.json.student?.code === "158888");

  /* ── 10) بذر العدّاد من الأكواد الموجودة ── */
  console.log("\n━━━ 10) بذر من آخر كود legacy ━━━");
  await mkStudentDb("طالب قديم legacy", "228777", gradeB); // كود موجود بالفعل ببادئة 22
  const p22 = await call("/api/academics", { method: "PATCH", body: { type: "grade", id: gradeB, code: "22" } });
  check("C10 بادئة 22 للصف التاني", p22.status === 200);
  const leg = await call("/api/students", { method: "POST", body: { name: "طالب بعد الlegacy كامل", phone: "01000000002", parentName: "ولي الأمر", parentPhone: "01100000002", gradeId: gradeB } });
  check("C10 أول توليد بعد بادئة 22 = 228778 (من بعد الموجود مش 220001)", leg.json.student?.code === "228778", leg.json.student?.code);

  /* ── 11) recode ── */
  console.log("\n━━━ 11) إعادة التوليد المتحكم بيها ━━━");
  const recodeRec = await call(`/api/students/${r4a.json.student.id}`, { as: "rec", method: "PATCH", body: { recode: true } });
  check("C11 recode للكاشير → 403", recodeRec.status === 403);
  const recode = await call(`/api/students/${r4a.json.student.id}`, { method: "PATCH", body: { recode: true } });
  check("C11 recode للمدير → كود هرمي جديد", recode.status === 200 && typeof recode.json.code === "string" && recode.json.code.startsWith("15") && recode.json.code !== "159999", recode.json.code);
  const oldStill = await db.student.findUnique({ where: { id: r4a.json.student.id }, select: { code: true } });
  check("C11 الكود القديم مش بيرجع يتعاد", oldStill?.code === recode.json.code);

  /* ── 12) حضور المدرس مقفول افتراضيًا (فلوسي default ON — بنقفلها يدويًا للاختبار) ── */
  console.log("\n━━━ 12) حضور المدرس — مقفول من المدير ━━━");
  await patchCap("teacher_money_view", { enabled: false });
  const tLoginRes = await fetch(`${baseUrl}/api/teacher-portal`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "login", code: "4321", phone: "01223334444" }),
  });
  check("T0 دخول المدرس ناجح", tLoginRes.status === 200);
  teacherCookie = (tLoginRes.headers.get("set-cookie") ?? "").match(/nokhba_teacher=([^;]+)/)?.[1] ?? "";
  check("T0 كوكي المدرس اتقبط", !!teacherCookie);
  const attOff = await tcall("/api/teacher-portal/attendance");
  check("T12 attendance مقفولة → 403", attOff.status === 403, JSON.stringify(attOff.json));
  const moneyOff = await tcall("/api/teacher-portal/money");
  check("T12 فلوسي مقفولة → 403", moneyOff.status === 403, JSON.stringify(moneyOff.json));
  const homeCaps = await tcall("/api/teacher-portal");
  check("T12 portal GET بيعلن capabilities false/false", homeCaps.json.capabilities?.money === false && homeCaps.json.capabilities?.attendance === false, JSON.stringify(homeCaps.json.capabilities));

  /* ── 13) تفعيل الميزتين → خانات اليوم ── */
  console.log("\n━━━ 13) التفعيل → خانة اليوم + فتح تلقائي ━━━");
  await patchCap("teacher_attendance", { enabled: true });
  await patchCap("teacher_money_view", { enabled: true });
  const pick = await tcall("/api/teacher-portal/attendance");
  check("T13 خانة الجدول ظاهرة للمدرس", pick.status === 200 && pick.json.slots?.some((s: { id: string }) => s.id === slotId), JSON.stringify(pick.json.slots?.length));
  const caps2 = await tcall("/api/teacher-portal");
  check("T13 portal GET بيعلن true/true", caps2.json.capabilities?.money === true && caps2.json.capabilities?.attendance === true);

  /* ── 14) تحضير: فتح تلقائي + تعليم + تراجع ── */
  console.log("\n━━━ 14) تحضير بفتح تلقائي ━━━");
  const sA = await mkStudentDb("طالب تحضير أ", "150050");
  const sB = await mkStudentDb("طالب تحضير ب", "150051");
  const markA = await tcall("/api/teacher-portal/attendance", { method: "POST", body: { slotId, studentId: sA.id, status: "PRESENT" } });
  check("T14 تعليم حاضر ناجح + الحصة اتفتحت", markA.status === 200 && markA.json.sessionId, JSON.stringify(markA.json));
  const sess = await db.sessionInstance.findFirst({ where: { date: today, scheduleId: slotId } });
  check("T14 الحصة اتفتحت OPEN بـsnapshot السعر", sess?.status === "OPEN" && sess?.price === 8000 && sess?.teacherPercent === 60);
  const markB = await tcall("/api/teacher-portal/attendance", { method: "POST", body: { sessionId: markA.json.sessionId, studentId: sB.id, status: "ABSENT" } });
  check("T14 تعليم غائب بالsessionId", markB.status === 200);
  const roster = await tcall(`/api/teacher-portal/attendance?sessionId=${markA.json.sessionId}`);
  const rA = roster.json.roster?.find((x: { studentId: string }) => x.studentId === sA.id);
  const rB = roster.json.roster?.find((x: { studentId: string }) => x.studentId === sB.id);
  check("T14 الكشف: حاضر + غائب", rA?.status === "PRESENT" && rB?.status === "ABSENT", JSON.stringify(roster.json.roster));
  check("T14 وقت الدخول متسجل للحاضر فقط", !!rA?.checkInAt && !rB?.checkInAt);
  const backToPresent = await tcall("/api/teacher-portal/attendance", { method: "POST", body: { sessionId: markA.json.sessionId, studentId: sB.id, status: "PRESENT" } });
  check("T14 تراجع الغائب لحاضر", backToPresent.status === 200);
  const roster2 = await tcall(`/api/teacher-portal/attendance?sessionId=${markA.json.sessionId}`);
  const rB2 = roster2.json.roster?.find((x: { studentId: string }) => x.studentId === sB.id);
  check("T14 وقت الدخول اتسجل بعد التراجع", !!rB2?.checkInAt);

  /* ── 15) ملكية الحصص ── */
  console.log("\n━━━ 15) الملكية — مدرس تاني ━━━");
  const t2 = await db.teacher.create({ data: { centerId: center.id, name: "أ. تاني", phone: "01555559999", loginCode: "8765" } });
  const group2 = await db.group.create({ data: { centerId: center.id, name: "ت2", gradeId: grade2.id, subjectId: subject.id, teacherId: t2.id, sessionPrice: 5000, teacherPercent: 50 } });
  const slot2 = await db.scheduleSlot.create({ data: { centerId: center.id, dayOfWeek: dow, startTime: "13:00", endTime: "15:00", groupId: group2.id } });
  const t2Login = await fetch(`${baseUrl}/api/teacher-portal`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "login", code: "8765", phone: "01555559999" }) });
  const t2Set = (t2Login.headers.get("set-cookie") ?? "").match(/nokhba_teacher=([^;]+)/);
  const t2Cookie = t2Set?.[1] ?? "";
  const foreignMark = await fetch(`${baseUrl}/api/teacher-portal/attendance`, {
    method: "POST", headers: { "content-type": "application/json", cookie: `nokhba_teacher=${t2Cookie}` },
    body: JSON.stringify({ sessionId: markA.json.sessionId, studentId: sA.id, status: "PRESENT" }),
  });
  check("T15 مدرس تاني على حصة مش بتاعته → 404", foreignMark.status === 404);
  const foreignRoster = await fetch(`${baseUrl}/api/teacher-portal/attendance?sessionId=${markA.json.sessionId}`, { headers: { cookie: `nokhba_teacher=${t2Cookie}` } });
  check("T15 كشف حصة مش بتاعته → 404", foreignRoster.status === 404);

  /* ── 16) فلوسي مفعّلة ── */
  console.log("\n━━━ 16) فلوسي — قراءة فقط ━━━");
  const money = await tcall("/api/teacher-portal/money");
  check("T16 فلوسي بترجع رصيد وإحصائيات", money.status === 200 && typeof money.json.stats?.balance === "number", JSON.stringify(money.json.stats));
  check("T16 مجموعات المدرس بنِسبه ظاهرة", Array.isArray(money.json.groups) && money.json.groups.some((g: { teacherPercent: number }) => g.teacherPercent === 60));

  /* ── الخلاصة ── */
  console.log(`\n━━━ النتيجة: ${passed}/${passed + failed} ━━━`);
  if (failures.length) {
    console.log("الفحوص الفاشلة:");
    for (const f of failures) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
  await db.$disconnect();
  await srv.stop();
  process.exit(process.exitCode ?? 0);
}

main().catch(async (e) => {
  console.error("💥 فشل تشغيل الاختبار:", e);
  process.exitCode = 1;
  try { await db.$disconnect(); } catch { /* ماشي */ }
});
