/**
 * اختبارات تكامل شاشة الاستقبال الموحدة (منطقة الحضور) — Implementation Prompt §10.
 * ------------------------------------------------------------
 * السيناريوهات الحائزة: بحث (اسم بتطبيع عربي/كود/موبايل/QR) + سيناريوهات
 * A (فريدة) وB (متعدد/الاتنين صراحةً + تداخل مدرسين) وC (غير مسجل) وD (جديد)
 * + منع الازدواج (طالب/تسجيل/حضور/دبل-كليك/سباق موظفين) + الذرية عند الفشل
 * + تصحيح بالتدقيق + «لم يُسجل ≠ غائب» + 4 حصص متزامنة ومئات الطلاب
 * + الصلاحيات على السيرفر + سلامة السجلات القديمة.
 * سيرفر standalone معزول على SQLite مؤقتة — صفر لمس لبيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/reception-flow.mts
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

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

async function call(path: string, opts: { as?: string | null; method?: string; body?: unknown } = {}): Promise<{ status: number; json: any }> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const t = opts.as === undefined ? tokens.rec : opts.as ? tokens[opts.as] : null;
  if (t) h["cookie"] = `nokhba_session=${t}`;
  const res = await fetch(`${baseUrl}${path}`, { method: opts.method ?? "GET", headers: h, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const stamp = Date.now();
const P = (n: number) => n; // بيastre — الأسعار بالبياستر

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  /* ─────────────── بذر مركز اختبار كامل ─────────────── */
  const centerA = await db.center.create({ data: { name: "سنتر استقبال أ", slug: `rec-a-${stamp}` } });
  const mgr = await db.user.create({ data: { username: `rec-mgr-${stamp}`, passwordHash: "x", name: "مدير الاستقبال", role: "MANAGER", centerId: centerA.id, isActive: true } });
  const rec = await db.user.create({ data: { username: `rec-rec-${stamp}`, passwordHash: "x", name: "موظف استقبال", role: "RECEPTIONIST", centerId: centerA.id, isActive: true, canAddStudents: true } });
  const recNoAdd = await db.user.create({ data: { username: `rec-noadd-${stamp}`, passwordHash: "x", name: "استقبال بلا إضافة", role: "RECEPTIONIST", centerId: centerA.id, isActive: true, canAddStudents: false } });
  const teach = await db.user.create({ data: { username: `rec-teach-${stamp}`, passwordHash: "x", name: "حساب مدرس", role: "TEACHER", centerId: centerA.id, isActive: true } });
  for (const [u, k] of [[mgr, "mgr"], [rec, "rec"], [recNoAdd, "recNoAdd"], [teach, "teach"]] as const) {
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[k] = token;
  }

  const gSec = await db.grade.create({ data: { centerId: centerA.id, name: "تالتة ثانوي", order: 3 } });
  const gPrep = await db.grade.create({ data: { centerId: centerA.id, name: "تالتة إعدادي", order: 1 } });
  const subjMath = await db.subject.create({ data: { centerId: centerA.id, name: `رياضيات ${stamp}` } });
  const subjSci = await db.subject.create({ data: { centerId: centerA.id, name: `علوم ${stamp}` } });
  const subjEng = await db.subject.create({ data: { centerId: centerA.id, name: `إنجليزي ${stamp}` } });
  const subjSci2 = await db.subject.create({ data: { centerId: centerA.id, name: `أحياء ${stamp}` } });
  const t1 = await db.teacher.create({ data: { centerId: centerA.id, name: "أ. محمود", loginCode: String(100000 + stamp % 100000) } });
  const t2 = await db.teacher.create({ data: { centerId: centerA.id, name: "أ. سعيد", loginCode: String(200000 + stamp % 100000) } });

  const gA = await db.group.create({ data: { centerId: centerA.id, name: `ثانوي ريا ${stamp}A`, gradeId: gSec.id, subjectId: subjMath.id, teacherId: t1.id, room: "قاعة 1", sessionPrice: 5000, teacherPercent: 50, isActive: true } });
  const gB = await db.group.create({ data: { centerId: centerA.id, name: `ثانوي علوم ${stamp}B`, gradeId: gSec.id, subjectId: subjSci.id, teacherId: t2.id, room: "قاعة 2", sessionPrice: 4000, teacherPercent: 60, isActive: true } });
  const gC = await db.group.create({ data: { centerId: centerA.id, name: `إعدادي إنج ${stamp}C`, gradeId: gPrep.id, subjectId: subjEng.id, teacherId: t1.id, room: "قاعة 3", sessionPrice: 3000, teacherPercent: 50, isActive: true } });
  const gD = await db.group.create({ data: { centerId: centerA.id, name: `ثانوي ريا ${stamp}D`, gradeId: gSec.id, subjectId: subjMath.id, teacherId: t2.id, room: "قاعة 4", sessionPrice: 4500, teacherPercent: 55, isActive: true } });
  const gE = await db.group.create({ data: { centerId: centerA.id, name: `ثانوي أحياء ${stamp}E`, gradeId: gSec.id, subjectId: subjSci2.id, teacherId: t2.id, room: "قاعة 2", sessionPrice: 3500, teacherPercent: 55, isActive: true } });
  const gF = await db.group.create({ data: { centerId: centerA.id, name: `إعدادي تجربة ${stamp}F`, gradeId: gPrep.id, subjectId: subjEng.id, teacherId: t1.id, room: "قاعة 5", sessionPrice: 2000, teacherPercent: 50, isActive: true } });

  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const slotA = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gA.id, startTime: "10:00", endTime: "11:30", room: "قاعة 1", isActive: true } });
  const slotB = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gB.id, startTime: "10:00", endTime: "11:30", room: "قاعة 2", isActive: true } });
  const slotC = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gC.id, startTime: "12:00", endTime: "13:30", room: "قاعة 3", isActive: true } });
  const slotD = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gD.id, startTime: "12:00", endTime: "13:30", room: "قاعة 4", isActive: true } });
  // slotE: قاعة 2 بنفس وقت حصة B — تعارض متعمد لاختبار التراجع الذري
  const slotE = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gE.id, startTime: "10:00", endTime: "11:30", room: "قاعة 2", isActive: true } });
  // slotZ: حصة ملغاة اليوم — بتختفي من الكروت وبتظهر كاقتراح قابل للإحياء.
  // وقتها ديناميكي (بعد الحين بـ120 دقيقة) عشان تفضل جوه نافذة العرض مهما كان وقت التشغيل.
  const nowMinRF = (() => {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
    const [h, m] = f.format(new Date()).split(":").map(Number);
    return h * 60 + m;
  })();
  const hhmmRF = (min: number) => { const mm = ((min % 1440) + 1440) % 1440; return `${String(Math.floor(mm / 60)).padStart(2, "0")}:${String(mm % 60).padStart(2, "0")}`; };
  const slotZ = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gD.id, startTime: hhmmRF(nowMinRF + 120), endTime: hhmmRF(nowMinRF + 210), room: "قاعة 4", isActive: true } });

  const openSess = (slot: { groupId: string; startTime: string; endTime: string; room: string | null; id: string }, price: number, percent: number, status = "OPEN") =>
    db.sessionInstance.create({
      data: {
        centerId: centerA.id, groupId: slot.groupId, date: today, scheduleId: slot.id,
        startTime: slot.startTime, endTime: slot.endTime, room: slot.room,
        price, teacherPercent: percent, studentSource: "ROSTER", status, openedBy: mgr.id,
      },
    });
  const sessionA = await openSess(slotA, 5000, 50);
  const sessionB = await openSess(slotB, 4000, 60);
  const sessionC = await openSess(slotC, 3000, 50);
  const sessionD = await openSess(slotD, 4500, 55);
  const sessionF = await db.sessionInstance.create({
    data: { centerId: centerA.id, groupId: gF.id, date: today, startTime: "12:00", endTime: "13:30", room: "قاعة 5", price: 2000, teacherPercent: 50, studentSource: "ROSTER", status: "OPEN", openedBy: mgr.id },
  });
  const sessionZ = await openSess(slotZ, 4500, 55, "CANCELLED");

  async function mkStudent(name: string, code: string, opts: { phone?: string; parentPhone?: string; gradeId?: string; regs?: string[] } = {}) {
    return db.student.create({
      data: {
        centerId: centerA.id, code, qrToken: randomBytes(24).toString("hex"),
        name, phone: opts.phone ?? null, parentName: "ولي أمر", parentPhone: opts.parentPhone ?? null,
        gradeId: opts.gradeId ?? null, status: "ACTIVE",
        registrations: { create: (opts.regs ?? []).map((gid) => ({ groupId: gid, registeredBy: mgr.id })) },
      },
    });
  }
  const S1 = await mkStudent("أحمد محمد علي", "10001", { phone: "01000000001", parentPhone: "01111111101", gradeId: gSec.id, regs: [gA.id] });
  const S2 = await mkStudent("سارة علي حسن", "10002", { phone: "01000000002", parentPhone: "01111111102", gradeId: gSec.id, regs: [gA.id, gB.id] });
  const S3 = await mkStudent("محمود سيد عباس", "10003", { phone: "01000000003", parentPhone: "01111111103", gradeId: gSec.id, regs: [gB.id] });
  const S4 = await mkStudent("هبة الله محمد فؤاد", "10004", { parentPhone: "01222222222", gradeId: gPrep.id, regs: [gC.id] });
  const S5 = await mkStudent("خالد إبراهيم فتحي", "10005", { parentPhone: "01222222222", gradeId: gPrep.id, regs: [gC.id] });
  const S6 = await mkStudent("عمر خالد عبد الله", "10006", { phone: "01000000006", parentPhone: "01111111106", gradeId: gSec.id, regs: [gA.id, gB.id] });
  const S7 = await mkStudent("ياسمين حسام الدين", "10007", { phone: "01000000007", gradeId: gSec.id, regs: [gB.id] });
  const S8 = await mkStudent("زياد أيمن رشدي", "10008", { phone: "01000000008", gradeId: gPrep.id, regs: [gC.id] });
  const S9 = await mkStudent("ليلى ماجد عثمان", "10009", { phone: "01000000009", gradeId: gSec.id, regs: [] });
  const S10 = await mkStudent("مالك وليد سمير", "10010", { phone: "01000000010", gradeId: gSec.id, regs: [] });
  const S11 = await mkStudent("نور الهدى سامح", "10011", { phone: "01000000011", gradeId: gPrep.id, regs: [gF.id] });
  const S12 = await mkStudent("ولاء شريف نبيل", "10012", { phone: "01000000012", gradeId: gPrep.id, regs: [gC.id] });
  await db.attendance.create({ data: { centerId: centerA.id, sessionId: sessionC.id, studentId: S12.id, status: "PRESENT", charged: 3000, recordedBy: mgr.id, method: "MANUAL" } });
  const bulkStudents: string[] = [];
  for (let i = 0; i < 100; i++) {
    const s = await mkStudent(`طالب قائمة ${stamp} رقم ${i}`, String(20000 + i), { gradeId: gPrep.id, regs: [gC.id] });
    bulkStudents.push(s.id);
  }
  const gCRosterTotal = 4 + 100; // S4 S5 S8 S12 + الـ100

  console.log("\n━━━ 1) البحث الموحد: اسم بتطبيع عربي / كود / موبايل / QR ━━━");
  // T01 — اسم بحروف عادية يطابق اسم مكتوب بهمزة (تطبيع عربي)
  const rs1 = await call(`/api/reception/search?q=${encodeURIComponent("احمد محمد علي")}&date=${today}`);
  check("T01 بحث بالاسم بعد إزالة الهمزة → UNIQUE", rs1.status === 200 && rs1.json.kind === "UNIQUE" && rs1.json.student?.code === "10001", JSON.stringify(rs1.json.kind));
  check("T01b الهدف = حصة A المفتوحة", rs1.json.option?.sessionId === sessionA.id);

  // T02 — الكود
  const rs2 = await call(`/api/reception/search?q=10002&date=${today}`);
  check("T02 بحث بالكود → سارة", rs2.json.student?.code === "10002");
  // T03 — الموبايل ورقم ولي الأمر
  const rs3 = await call(`/api/reception/search?q=${encodeURIComponent("01000000003")}&date=${today}`);
  check("T03 بحث بموبايل الطالب → محمود", rs3.json.student?.code === "10003");
  const rs3b = await call(`/api/reception/search?q=${encodeURIComponent("01111111101")}&date=${today}`);
  check("T03b بحث برقم ولي الأمر → أحمد", rs3b.json.student?.code === "10001");
  // رقم ولي أمر مشترك → قايمة اختيار (منع التخمين)
  const rs3c = await call(`/api/reception/search?q=${encodeURIComponent("01222222222")}&date=${today}`);
  check("T03c رقم ولي أمر مشترك → AMBIGUOUS باختيار", rs3c.json.kind === "AMBIGUOUS" && (rs3c.json.students?.length ?? 0) === 2);
  // T04 — QR token (من كارت الطالب)
  const rs4 = await call(`/api/reception/search?q=${encodeURIComponent(S1.qrToken)}&date=${today}`);
  check("T04 بحث بـ QR token → أحمد", rs4.json.student?.code === "10001");

  console.log("\n━━━ 2) سيناريو A: تسجيل مباشر في حصة فريدة ━━━");
  const at1 = await call("/api/reception/attend", { method: "POST", body: { studentId: S1.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }] } });
  check("T05 attend فريد → إنشاء", at1.status === 200 && at1.json.results?.[0]?.alreadyAttended === false && at1.json.results[0].charged === 5000, JSON.stringify(at1.json));
  const att1 = await db.attendance.findUnique({ where: { sessionId_studentId: { sessionId: sessionA.id, studentId: S1.id } } });
  check("T05b صف حضور PRESENT بتحميل 5000", att1?.status === "PRESENT" && att1?.charged === 5000);
  const txn1 = await db.studentTransaction.findFirst({ where: { studentId: S1.id, sessionId: sessionA.id, type: "CHARGE" } });
  check("T05c قيد تحميل سالب 5000", txn1?.amount === -5000);
  const audit1 = await db.auditLog.findFirst({ where: { entity: "ATTENDANCE", entityId: att1!.id } });
  check("T05d سجل تدقيق للحضور", !!audit1);
  const ev1 = await db.attendanceEvent.findFirst({ where: { sessionId: sessionA.id, studentId: S1.id } });
  check("T05e حدث حضور موحد مسجل", !!ev1);
  // الكارت اتحدث فورًا
  const card1 = await call(`/api/reception/sessions?sessionId=${sessionA.id}&date=${today}`);
  const st1 = card1.json.cards?.[0]?.stats;
  // كشف A فيه S1+S2+S6 — S1 حاضر، والاتنين التانيين لسه بلا رصد
  check("T05f إحصائيات الكارت: حاضر=1 لم يُسجل=2 (مش غائب)", st1?.present === 1 && st1?.unmarked === 2 && st1?.total === 3, JSON.stringify(st1));

  console.log("\n━━━ 3) سيناريو B: متعدد + التسجيل في الاتنين + تداخل المدرسين ━━━");
  const rs6 = await call(`/api/reception/search?q=10006&date=${today}`);
  check("T06 S6 (مسجل في A وB) → MULTIPLE بخيارين", rs6.json.kind === "MULTIPLE" && rs6.json.options?.length === 2);
  const optA = rs6.json.options?.find((o: any) => o.sessionId === sessionA.id);
  const optB = rs6.json.options?.find((o: any) => o.sessionId === sessionB.id);
  check("T06b تداخل زمني معلن في الاتنين (مدرسان مختلفان)", optA?.overlap?.includes(optB?.id) && optB?.overlap?.includes(optA?.id));
  // تسجيل في حصة واحدة بس (اختيار صريح)
  const at6 = await call("/api/reception/attend", { method: "POST", body: { studentId: S6.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }] } });
  check("T07 اختيار حصة واحدة → صف واحد بس", at6.json.results?.length === 1 && at6.json.results[0].sessionId === sessionA.id);
  const cnt6 = await db.attendance.count({ where: { studentId: S6.id } });
  check("T07b مفيش حضور اتسجل في B من غير اختيار", cnt6 === 1);
  // تسجيل صريح في الاتنين في عملية واحدة
  const at6b = await call("/api/reception/attend", { method: "POST", body: { studentId: S6.id, status: "PRESENT", targets: [{ sessionId: sessionB.id }] } });
  check("T08 التسجيل الثاني → تم", at6b.json.results?.[0]?.alreadyAttended === false);
  const cnt6b = await db.attendance.count({ where: { studentId: S6.id } });
  check("T08b الاتنين مسجلين بعد اختيارين صريحين", cnt6b === 2);
  // تسجيل الاتنين في نداء واحد ذري
  const S2at = await call("/api/reception/attend", { method: "POST", body: { studentId: S2.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }, { sessionId: sessionB.id }] } });
  check("T09 attend في الاتنين بنداء واحد → نتيجتان", S2at.json.results?.length === 2 && S2at.json.results.every((r: any) => r.alreadyAttended === false));
  const s2txns = await db.studentTransaction.count({ where: { studentId: S2.id, type: "CHARGE" } });
  check("T09b قيدي تحميل (5000+4000) في نفس العملية", s2txns === 2);

  console.log("\n━━━ 4) سيناريو C: موجود لكن غير مسجل في المجموعة ━━━");
  const rs3s = await call(`/api/reception/search?q=10003&sessionId=${sessionA.id}&date=${today}`);
  check("T10 scoped search → NOT_ENROLLED", rs3s.json.kind === "NOT_ENROLLED" && rs3s.json.option?.sessionId === sessionA.id);
  const at3 = await call("/api/reception/attend", { method: "POST", body: { studentId: S3.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }], enroll: true } });
  check("T10b إضافة للمجموعة + حضور (موظف مصرح)", at3.status === 200 && at3.json.enrolled?.[0]?.groupId === gA.id && at3.json.results[0].alreadyAttended === false, JSON.stringify(at3.json).slice(0, 120));
  const reg3 = await db.studentGroup.findUnique({ where: { studentId_groupId: { studentId: S3.id, groupId: gA.id } } });
  check("T10c تسجيل المجموعة اتعمل فعليًا", !!reg3 && reg3.status === "ACTIVE");
  const regAudit = await db.auditLog.findFirst({ where: { entity: "STUDENT", entityId: S3.id, action: { contains: "تسجيل" } } });
  check("T10d تدقيق تسجيل المجموعة", !!regAudit);
  // موظف بلا صلاحية إضافة → 403 وصفر أثر
  const s7Before = await db.studentGroup.count({ where: { studentId: S7.id } });
  const at7 = await call("/api/reception/attend", { as: "recNoAdd", method: "POST", body: { studentId: S7.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }], enroll: true } });
  check("T11 موظف بلا صلاحية → 403", at7.status === 403);
  const s7After = await db.studentGroup.count({ where: { studentId: S7.id } });
  const at7Rows = await db.attendance.count({ where: { studentId: S7.id } });
  check("T11b صفر أثر بعد الرفض (لا تسجيل ولا حضور)", s7Before === s7After && at7Rows === 0);

  console.log("\n━━━ 5) سيناريو D: طالب جديد + حضور في معاملة واحدة ━━━");
  const studentsBefore = await db.student.count({ where: { centerId: centerA.id } });
  const qr1 = await call("/api/reception/quick-register", { method: "POST", body: {
    name: "كريم وليد سامي", phone: "01200000001", parentName: "والد كريم", parentPhone: "01200000002",
    sessionId: sessionA.id, attend: true,
  } });
  check("T12 تسجيل سريع → 201 CREATED", qr1.status === 201 && qr1.json.kind === "CREATED", JSON.stringify(qr1.json).slice(0, 120));
  const newSt = qr1.json.student;
  const newStRow = await db.student.findUnique({ where: { id: newSt.id } });
  check("T12b كود 5 أرقام + qrToken 48 hex", /^\d{5}$/.test(newStRow?.code ?? "") && /^[0-9a-f]{48}$/.test(newStRow?.qrToken ?? ""));
  check("T12c المرحلة اتلحّقت من المجموعة تلقائيًا (بدون سؤال)", newStRow?.gradeId === gSec.id);
  const newReg = await db.studentGroup.findUnique({ where: { studentId_groupId: { studentId: newSt.id, groupId: gA.id } } });
  const newAtt = await db.attendance.findUnique({ where: { sessionId_studentId: { sessionId: sessionA.id, studentId: newSt.id } } });
  check("T12d تسجيل مجموعة + حضور في نفس العملية", !!newReg && newAtt?.status === "PRESENT" && newAtt?.charged === 5000);
  const studentsAfter = await db.student.count({ where: { centerId: centerA.id } });
  check("T12e طالب واحد جديد بالظبط", studentsAfter === studentsBefore + 1);

  console.log("\n━━━ 6) منع الازدواج والسباقات ━━━");
  const qr2 = await call("/api/reception/quick-register", { method: "POST", body: {
    name: "كريم وليد سامي", phone: "01200000001", parentName: "والد كريم", parentPhone: "01200000002",
    sessionId: sessionA.id, attend: true,
  } });
  check("T13 نفس الاسم+الموبايل → DUPLICATE مع الطالب الموجود", qr2.json.kind === "DUPLICATE" && qr2.json.existing?.id === newSt.id);
  const studentsAfter2 = await db.student.count({ where: { centerId: centerA.id } });
  check("T13b مفيش طالب تاني اتخدق", studentsAfter2 === studentsAfter);

  const at3again = await call("/api/reception/attend", { method: "POST", body: { studentId: S3.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }], enroll: true } });
  check("T14 enroll متكرر → alreadyAttended + تسجيل واحد", at3again.json.results?.[0]?.alreadyAttended === true);
  const reg3Count = await db.studentGroup.count({ where: { studentId: S3.id, groupId: gA.id } });
  check("T14b مفيش تسجيل مكرر", reg3Count === 1);

  const at1again = await call("/api/reception/attend", { method: "POST", body: { studentId: S1.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }] } });
  check("T15 دبل-كليك بدون idemKey → alreadyAttended", at1again.json.results?.[0]?.alreadyAttended === true);
  const idem = `test-${stamp}-idem`;
  const at1idem = await call("/api/reception/attend", { method: "POST", body: { studentId: S1.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }], idemKey: idem } });
  check("T16 idemKey يعيد نفس السجل", at1idem.json.results?.[0]?.alreadyAttended === true && at1idem.json.results[0].attendanceId === att1!.id);
  const s1txnCount = await db.studentTransaction.count({ where: { studentId: S1.id, sessionId: sessionA.id, type: "CHARGE" } });
  check("T16b تحميل واحد بس رغم كل المحاولات", s1txnCount === 1);

  // سباق موظفين: نداءان متوازيان لنفس الطالب/الحصة
  const [race1, race2] = await Promise.all([
    call("/api/reception/attend", { method: "POST", body: { studentId: S8.id, status: "PRESENT", targets: [{ sessionId: sessionC.id }], idemKey: `race-a-${stamp}` } }),
    call("/api/reception/attend", { method: "POST", body: { studentId: S8.id, status: "PRESENT", targets: [{ sessionId: sessionC.id }], idemKey: `race-b-${stamp}` } }),
  ]);
  check("T17 نداءان متوازيان → الاتنين 200", race1.status === 200 && race2.status === 200);
  const raceRows = await db.attendance.count({ where: { studentId: S8.id, sessionId: sessionC.id } });
  check("T17b صف حضور واحد بالظبط بعد السباق", raceRows === 1);
  const raceTxns = await db.studentTransaction.count({ where: { studentId: S8.id, sessionId: sessionC.id, type: "CHARGE" } });
  check("T17c تحميل واحد بالظبط", raceTxns === 1);

  console.log("\n━━━ 7) الذرية عند الفشل ━━━");
  // slotE متعارض (قاعة 2 بنفس وقت B) → فتح الحصة جوه الترانزاكشن يفشل → تراجع كامل
  const at10 = await call("/api/reception/attend", { method: "POST", body: { studentId: S10.id, status: "PRESENT", targets: [{ scheduleSlotId: slotE.id }], enroll: true } });
  check("T18 تعارض قاعة → فشل واضح", at10.status === 400 || at10.status === 409, JSON.stringify(at10.json).slice(0, 100));
  const eSessions = await db.sessionInstance.count({ where: { scheduleId: slotE.id } });
  const eRegs = await db.studentGroup.count({ where: { studentId: S10.id } });
  const eAtt = await db.attendance.count({ where: { studentId: S10.id } });
  check("T18b تراجع كامل: لا حصة اتفتحت ولا تسجيل ولا حضور", eSessions === 0 && eRegs === 0 && eAtt === 0);

  console.log("\n━━━ 8) تصحيح الحضور + التدقيق ━━━");
  const at1c = await call("/api/reception/attend", { method: "POST", body: { studentId: S1.id, status: "EXCUSED", targets: [{ sessionId: sessionA.id }] } });
  check("T19 تصحيح PRESENT→EXCUSED", at1c.json.results?.[0]?.corrected === true && at1c.json.results[0].charged === 0);
  const att1c = await db.attendance.findUnique({ where: { sessionId_studentId: { sessionId: sessionA.id, studentId: S1.id } } });
  check("T19b الحالة EXCUSED والتحميل صفر", att1c?.status === "EXCUSED" && att1c?.charged === 0);
  const reversal = await db.studentTransaction.findFirst({ where: { studentId: S1.id, sessionId: sessionA.id, type: "CHARGE", amount: { gt: 0 } } });
  check("T19c عكس التحميل بقيد موجب", reversal?.amount === 5000);
  const updAudit = await db.auditLog.findFirst({ where: { entity: "ATTENDANCE", entityId: att1!.id, action: { contains: "تعديل" } } });
  check("T19d تدقيق التعديل before/after", !!updAudit);

  console.log("\n━━━ 9) لم يُسجل ≠ غائب + الغياب الصريح ━━━");
  const cardF = await call(`/api/reception/sessions?sessionId=${sessionF.id}&date=${today}`);
  const stF = cardF.json.cards?.[0]?.stats;
  check("T20 طالب بلا رصد: unmarked=1 وabsent=0", stF?.total === 1 && stF?.unmarked === 1 && stF?.absent === 0, JSON.stringify(stF));
  const at11 = await call("/api/reception/attend", { method: "POST", body: { studentId: S11.id, status: "ABSENT", targets: [{ sessionId: sessionF.id }] } });
  check("T21 غياب صريح → صف ABSENT بدون تحميل", at11.json.results?.[0]?.status === "ABSENT" && at11.json.results[0].charged === 0);
  const att11 = await db.attendance.findUnique({ where: { sessionId_studentId: { sessionId: sessionF.id, studentId: S11.id } } });
  check("T21b صف الغياب محفوظ", att11?.status === "ABSENT" && att11?.charged === 0);
  const cardF2 = await call(`/api/reception/sessions?sessionId=${sessionF.id}&date=${today}`);
  check("T21c بعد الغياب: absent=1 unmarked=0", cardF2.json.cards?.[0]?.stats?.absent === 1 && cardF2.json.cards[0].stats.unmarked === 0);

  console.log("\n━━━ 10) أربع حصص متزامنة + مئات الطلاب + الفلاتر ━━━");
  const all1 = await call(`/api/reception/sessions?date=${today}`);
  const sessCards = all1.json.cards?.filter((c: any) => c.kind === "SESSION") ?? [];
  check("T22 كروت الحصص المفتوحة ≥ 4 (ديناميكية مش 4 جامدة)", sessCards.length >= 4, `عددها ${sessCards.length}`);
  const cardIds = new Set(all1.json.cards?.map((c: any) => c.id) ?? []);
  check("T22b الحصة الملغاة مش كارت", !cardIds.has(sessionZ.id));
  // قرب منتصف الليل: وقت slotZ الديناميكي (nowMin+120) ممكن يمر نص الليل →
  // الحصة بتتحول GONE صح والمقترح بيختفي — التوقع بيمشي مع السلوك الصحيح في الحالتين
  const wrapsZ = nowMinRF + 120 >= 1440;
  const sugg = all1.json.cards?.find((c: any) => c.kind === "SLOT" && c.scheduleSlotId === slotZ.id);
  check("T22c الـslot الملغاة: اقتراح قابل للإحياء (أو مخفي صح لو عدّت النافذة قرب نص الليل)",
    wrapsZ ? !sugg : !!sugg, `wrapsZ=${wrapsZ} sugg=${!!sugg}`);
  const cardC = all1.json.cards?.find((c: any) => c.sessionId === sessionC.id);
  check("T23 كارت 104 طلاب: rosterTotal صحيح + صفحة 80 + hasMore", cardC?.rosterTotal === gCRosterTotal && cardC?.roster?.length === 80 && cardC?.hasMore === true, JSON.stringify({ t: cardC?.rosterTotal, l: cardC?.roster?.length }));
  const cardC2 = await call(`/api/reception/sessions?sessionId=${sessionC.id}&date=${today}&rosterPage=2`);
  check("T23b الصفحة التانية تجيب الباقي", cardC2.json.cards?.[0]?.roster?.length === gCRosterTotal - 80);
  // الفلاتر بتضيّق الكروت بس
  const f1 = await call(`/api/reception/sessions?date=${today}&gradeId=${gPrep.id}`);
  check("T24 فلتر الصف: كروت الإعدادي بس", (f1.json.cards ?? []).every((c: any) => c.gradeId === gPrep.id) && (f1.json.cards ?? []).length >= 2);
  const f2 = await call(`/api/reception/sessions?date=${today}&gradeId=${gPrep.id}&subjectId=${subjEng.id}&teacherId=${t1.id}`);
  check("T24b فلاتر معتمدة: صف→مادة→مدرس", (f2.json.cards ?? []).every((c: any) => c.gradeId === gPrep.id && c.subjectId === subjEng.id && c.teacherId === t1.id));
  const f3 = await call(`/api/reception/filters`);
  check("T24c مسار الفلاتر: 2 صفوف + 4 مواد + 2 مدرسين + 6 مجموعات", f3.json.grades?.length === 2 && f3.json.subjects?.length === 4 && f3.json.teachers?.length === 2 && f3.json.groups?.length === 6, JSON.stringify({ g: f3.json.grades?.length, s: f3.json.subjects?.length, t: f3.json.teachers?.length, gr: f3.json.groups?.length }));

  console.log("\n━━━ 11) الصلاحيات على السيرفر + DONE_TODAY ━━━");
  const noPerm = await call("/api/reception/attend", { as: "teach", method: "POST", body: { studentId: S1.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }] } });
  check("T25 مدرس بلا صلاحية تعديل حضور → 403", noPerm.status === 403);
  const noSearch = await call(`/api/reception/search?q=أحمد&date=${today}`, { as: "teach" });
  check("T25b مدرس بلا صلاحية بحث → 403", noSearch.status === 403);
  const done = await call(`/api/reception/search?q=10012&date=${today}`);
  check("T26 طالب حضّر كل حصصه → DONE_TODAY بدون ازدواج", done.json.kind === "DONE_TODAY" && done.json.options?.[0]?.alreadyAttended === true);

  console.log("\n━━━ 12) سلامة السجلات القديمة ━━━");
  const s2Regs = await db.studentGroup.count({ where: { studentId: S2.id, status: "ACTIVE" } });
  check("T27 سجلات S2 (تسجيلات مجموعتين) سليمة", s2Regs === 2);
  const bulkIntact = await db.studentGroup.count({ where: { studentId: { in: bulkStudents }, status: "ACTIVE" } });
  check("T28 الـ100 طالب البيعدوا تسجيلاتهم سليمة", bulkIntact === 100);
  const attB = await db.attendance.findUnique({ where: { sessionId_studentId: { sessionId: sessionB.id, studentId: S2.id } } });
  check("T29 حضور B المطلوب صراحةً محفوظ بحمولته", attB?.status === "PRESENT" && attB?.charged === 4000);
  // الخروج (check-out) — نفس مسار الـcheckout الموجود
  const co = await call("/api/attendance/checkout", { method: "POST", body: { sessionId: sessionA.id, attendanceId: att1!.id, action: "check-out" } });
  check("T30 خروج من كارت الاستقبال عبر المسار الموجود", co.status === 200, JSON.stringify(co.json).slice(0, 100));
  const att1co = await db.attendance.findUnique({ where: { id: att1!.id } });
  check("T30b وقت الخروج اتحفظ", att1co?.checkoutAt != null);

  /* ─────────────── الخلاصة ─────────────── */
  console.log(`\n━━━ النتيجة: ${passed}/${passed + failed} ━━━`);
  if (failures.length) {
    console.log("فشل:");
    for (const f of failures) console.log("  - " + f);
  }
  await db.$disconnect();
  await srv.stop();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("💥 انفجر الاختبار:", e);
  try { await db?.$disconnect(); await srv?.stop(); } catch { /* ماشي */ }
  process.exit(1);
});
