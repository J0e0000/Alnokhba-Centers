/**
 * اختبارات تكامل الاستقبال الذكي — Smart Reception Prompt §14.
 * ------------------------------------------------------------
 * التفعيل التلقائي للحصص (نوافذ قابلة للضبط)، الفتح بأول حضور + firstAttendanceAt،
 * منع ازدواج الحصص (تحديث/سباق موظفين)، الزائر (تفعيل/أدوار/موافقة/وضع/سياسة مالية)،
 * مؤشرات الدفع (مدفوع/جزئي/غير مدفوع/معفى) بصلاحيات، إخفاء «متأخر» من العرض،
 * إعدادات الميزات (قراءة/كتابة للإدارة فقط + سريان فوري)، الاقتراحات، الدفعات،
 * ومنع أي ازدواج/فساد عند الفشل. سيرفر معزول SQLite مؤقتة — صفر لمس حقيقي.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/reception-smart-flow.mts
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

async function patchCap(key: string, patch: { enabled?: boolean; config?: Record<string, unknown> }, as = "mgr") {
  return call("/api/center/capabilities", { as, method: "PATCH", body: { capabilities: [{ key, ...patch }] } });
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const stamp = Date.now();

function cairoNowMin(): number {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const [h, m] = f.format(new Date()).split(":").map(Number);
  return h * 60 + m;
}
function hhmm(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  /* ─────────────── بذر ─────────────── */
  const centerA = await db.center.create({ data: { name: "سنتر ذكي", slug: `smart-${stamp}` } });
  const mgr = await db.user.create({ data: { username: `sm-mgr-${stamp}`, passwordHash: "x", name: "مدير", role: "MANAGER", centerId: centerA.id, isActive: true } });
  const rec = await db.user.create({ data: { username: `sm-rec-${stamp}`, passwordHash: "x", name: "استقبال", role: "RECEPTIONIST", centerId: centerA.id, isActive: true, canAddStudents: true } });
  const recNoAdd = await db.user.create({ data: { username: `sm-noadd-${stamp}`, passwordHash: "x", name: "استقبال بلا إضافة", role: "RECEPTIONIST", centerId: centerA.id, isActive: true, canAddStudents: false } });
  // استقبال بلا صلاحية مالية (عن طريق overrides) — للفصل بين المؤشر والمبالغ
  const recNoPay = await db.user.create({
    data: {
      username: `sm-nopay-${stamp}`, passwordHash: "x", name: "استقبال بلا مالية", role: "RECEPTIONIST",
      centerId: centerA.id, isActive: true, canAddStudents: true,
      permissions: JSON.stringify({ grants: { VIEW_STUDENT_FINANCIAL_STATUS: false } }),
    },
  });
  for (const [u, k] of [[mgr, "mgr"], [rec, "rec"], [recNoAdd, "recNoAdd"], [recNoPay, "recNoPay"]] as const) {
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[k] = token;
  }

  const gSec = await db.grade.create({ data: { centerId: centerA.id, name: "تالتة ثانوي", order: 3 } });
  const subj1 = await db.subject.create({ data: { centerId: centerA.id, name: `مادة1 ${stamp}` } });
  const subj2 = await db.subject.create({ data: { centerId: centerA.id, name: `مادة2 ${stamp}` } });
  const subj3 = await db.subject.create({ data: { centerId: centerA.id, name: `مادة3 ${stamp}` } });
  const t1 = await db.teacher.create({ data: { centerId: centerA.id, name: "أ. أول", loginCode: String(300000 + stamp % 100000) } });
  const t2 = await db.teacher.create({ data: { centerId: centerA.id, name: "أ. تاني", loginCode: String(400000 + stamp % 100000) } });
  const t3 = await db.teacher.create({ data: { centerId: centerA.id, name: "أ. تالت", loginCode: String(500000 + stamp % 100000) } });
  const t4 = await db.teacher.create({ data: { centerId: centerA.id, name: "أ. رابع", loginCode: String(600000 + stamp % 100000) } });

  const nowMin = cairoNowMin();
  const gA = await db.group.create({ data: { centerId: centerA.id, name: `مجموعة أ ${stamp}`, gradeId: gSec.id, subjectId: subj1.id, teacherId: t1.id, room: "قاعة 1", sessionPrice: 5000, teacherPercent: 50, isActive: true } });
  const gB = await db.group.create({ data: { centerId: centerA.id, name: `مجموعة ب ${stamp}`, gradeId: gSec.id, subjectId: subj2.id, teacherId: t2.id, room: "قاعة 2", sessionPrice: 4000, teacherPercent: 60, isActive: true } });
  const gNow = await db.group.create({ data: { centerId: centerA.id, name: `مجموعة الآن ${stamp}`, gradeId: gSec.id, subjectId: subj3.id, teacherId: t3.id, room: "قاعة 6", sessionPrice: 2500, teacherPercent: 50, isActive: true } });
  const gFar = await db.group.create({ data: { centerId: centerA.id, name: `مجموعة بعيدة ${stamp}`, gradeId: gSec.id, subjectId: subj3.id, teacherId: t1.id, room: "قاعة 3", sessionPrice: 3000, teacherPercent: 50, isActive: true } });
  const gAuto = await db.group.create({ data: { centerId: centerA.id, name: `مجموعة فتح ${stamp}`, gradeId: gSec.id, subjectId: subj1.id, teacherId: t4.id, room: "قاعة 7", sessionPrice: 2000, teacherPercent: 50, isActive: true } });

  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  // حصة جوه النافذة (بدأت قبل 5 دقايق — جوه lateMin=45)
  const slotNow = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gNow.id, startTime: hhmm(nowMin), endTime: hhmm(nowMin + 90), room: "قاعة 6", isActive: true } });
  // حصة وصل قبل بدايتها بـ15 دقيقة (جوه earlyMin=30 → متاحة — وصول مبكر)
  const slotSoon = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gB.id, startTime: hhmm(nowMin + 15), endTime: hhmm(nowMin + 105), room: "قاعة 2", isActive: true } });
  // حصة بعيدة 120 دقيقة (بره النافذة → قادمة فقط)
  const slotFar = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gFar.id, startTime: hhmm(nowMin + 120), endTime: hhmm(nowMin + 210), room: "قاعة 3", isActive: true } });
  // حصة للفتح اليدوي (اختبار rec_auto_open)
  const slotAuto = await db.scheduleSlot.create({ data: { centerId: centerA.id, dayOfWeek: dow, groupId: gAuto.id, startTime: hhmm(nowMin + 5), endTime: hhmm(nowMin + 95), room: "قاعة 7", isActive: true } });

  // حصة مادية مفتوحة لمجموعة أ — للدفع و«متأخر» التاريخي
  const sessionA = await db.sessionInstance.create({
    data: { centerId: centerA.id, groupId: gA.id, date: today, startTime: hhmm(nowMin - 5), endTime: hhmm(nowMin + 85), room: "قاعة 1", price: 5000, teacherPercent: 50, studentSource: "ROSTER", status: "OPEN", openedBy: mgr.id },
  });

  async function mkStudent(name: string, code: string, regs: string[] = []) {
    return db.student.create({
      data: {
        centerId: centerA.id, code, qrToken: randomBytes(24).toString("hex"),
        name, parentName: "ولي أمر", parentPhone: "01000000000", gradeId: gSec.id, status: "ACTIVE",
        registrations: { create: regs.map((gid) => ({ groupId: gid, registeredBy: mgr.id })) },
      },
    });
  }
  const SNow = await mkStudent("طالب الآن محمد", "11001", [gNow.id]);
  const SB = await mkStudent("طالب بيمة أحمد", "11002", [gB.id]);
  const SAB = await mkStudent("طالب مزدوج سعيد", "11003", [gA.id, gB.id]);
  const SPay = await mkStudent("طالب دفع كريم", "11004", [gA.id]);
  const SLate = await mkStudent("طالب متأخر قديم", "11005", [gA.id]);
  const SW = await mkStudent("طالب زائر وليد", "11006", []);
  const SW2 = await mkStudent("طالب زائر تاني", "11007", []);
  const SB1 = await mkStudent("دفعة أول سمير", "11008", [gB.id]);
  const SB2 = await mkStudent("دفعة تانية طارق", "11009", [gB.id]);
  const SB3 = await mkStudent("دفعة تالتة تامر", "11010", [gB.id]);
  const SEnr = await mkStudent("طالب تسجيل عادي", "11011", []);
  const SEarly = await mkStudent("طالب مبكر هاني", "11012", [gB.id]);
  const SAuto = await mkStudent("طالب فتح ياًسر", "11013", [gAuto.id]);
  const SBatch1 = await mkStudent("دفعة جماع فتحي", "11014", [gNow.id]);
  const SBatch2 = await mkStudent("دفعة جماع سامي", "11015", [gNow.id]);

  // «متأخر» تاريخي — يجب أن يُعرض حاضرًا (§8)
  await db.attendance.create({ data: { centerId: centerA.id, sessionId: sessionA.id, studentId: SLate.id, status: "LATE", charged: 5000, recordedBy: mgr.id, method: "MANUAL" } });

  console.log("\n━━━ 1) إعدادات الميزات (§1) ━━━");
  const caps1 = await call("/api/center/capabilities", { as: "rec" });
  check("S01 القدرات بتقرأ بمفاتيح rec_* مع الافتراضيات", caps1.json.capabilities?.rec_walkin?.enabled === false && caps1.json.capabilities?.rec_auto_detect?.enabled === true && caps1.json.capabilities?.rec_auto_detect?.config?.earlyMin === 30, JSON.stringify(caps1.json.capabilities?.rec_auto_detect));
  const caps2 = await patchCap("rec_auto_detect", { config: { earlyMin: 500 } });
  check("S02 المدير يضبط النوافذ بحدود أمان (500→240)", caps2.json.capabilities?.rec_auto_detect?.config?.earlyMin === 240, JSON.stringify(caps2.json.capabilities?.rec_auto_detect?.config));
  const caps3 = await patchCap("rec_auto_detect", {}, "rec");
  check("S03 الاستقبال ممنوع يعدل الإعدادات → 403", caps3.status === 403);
  await patchCap("rec_auto_detect", { config: { earlyMin: 30 } });

  console.log("\n━━━ 2) التفعيل التلقائي + النوافذ (§2/§3) ━━━");
  const all1 = await call(`/api/reception/sessions?date=${today}`, { as: "rec" });
  const slotNowCard = all1.json.cards?.find((c: any) => c.kind === "SLOT" && c.scheduleSlotId === slotNow.id);
  check("S04 حصة الجدول بتظهر لوحدها داخل النافذة (بدون فتح يدوي)", !!slotNowCard && slotNowCard.phase === "AVAILABLE");
  // قرب منتصف الليل: nowMin+120 يمر نص الليل → الحصة بتتحول GONE صح (مخفية)
  const wrapsFar = nowMin + 120 >= 1440;
  const farCard = all1.json.cards?.find((c: any) => c.kind === "SLOT" && c.scheduleSlotId === slotFar.id);
  check("S05 الحصة البعيدة: قادمة ظاهرة أو مخفية صح لو عدّت النافذة (قرب نص الليل)",
    wrapsFar ? !farCard : (!!farCard && farCard.phase === "UPCOMING"),
    `wrapsFar=${wrapsFar} farCard=${!!farCard} phase=${farCard?.phase}`);
  check("S05b الميزات واصلة للواجهة", all1.json.features?.autoDetect === true && all1.json.features?.walkin === false && all1.json.features?.windows?.earlyMin === 30);

  const rs = await call(`/api/reception/search?q=11001&date=${today}`);
  check("S06 البحث بيحدد حصة الجدول القادمة لوحدها", rs.json.kind === "UNIQUE" && rs.json.option?.scheduleSlotId === slotNow.id && rs.json.option?.phase === "AVAILABLE");

  const at = await call("/api/reception/attend", { method: "POST", body: { studentId: SNow.id, status: "PRESENT", targets: [{ scheduleSlotId: slotNow.id }] } });
  check("S07 أول حضور بيفتح الحصة تلقائيًا", at.status === 200 && at.json.autoOpened?.length === 1, JSON.stringify(at.json).slice(0, 160));
  const sessNow = await db.sessionInstance.findFirst({ where: { scheduleId: slotNow.id, date: today } });
  check("S07b الحصة اتفتحت OPEN", sessNow?.status === "OPEN");
  check("S08 firstAttendanceAt اتسجل لحظة أول حضور", sessNow?.firstAttendanceAt != null);
  check("S08b الرد فيه أول حضور", typeof at.json.firstAttendanceAt === "string");

  const all2 = await call(`/api/reception/sessions?date=${today}`);
  check("S09 الحصة المفتوحة ظاهرة ككارت نشط", all2.json.cards?.some((c: any) => c.kind === "SESSION" && c.groupId === gNow.id && (c.phase === "OPEN" || c.phase === "RUNNING")));

  const at2 = await call("/api/reception/attend", { method: "POST", body: { studentId: SNow.id, status: "PRESENT", targets: [{ scheduleSlotId: slotNow.id }] } });
  check("S10 تحديث الصفحة/إعادة المحاولة → alreadyAttended بدون ازدواج", at2.json.results?.[0]?.alreadyAttended === true);
  const sessCount = await db.sessionInstance.count({ where: { scheduleId: slotNow.id, date: today } });
  check("S10b حصة واحدة بالظبط رغم الإعادة", sessCount === 1);

  // وصول مبكر — البحث يحدد الحصة القادمة قبل فتحها (جوه النافذة المبكرة)
  const rsB = await call(`/api/reception/search?q=11012&date=${today}`);
  check("S12 الوصول المبكر: الحصة القادمة متاحة للتحضير", rsB.json.kind === "UNIQUE" && rsB.json.option?.scheduleSlotId === slotSoon.id && rsB.json.option?.phase === "AVAILABLE", JSON.stringify(rsB.json.kind));

  // سباق موظفين على نفس الحصة المجدولة (لسه متفتحتش)
  const [r1, r2] = await Promise.all([
    call("/api/reception/attend", { method: "POST", body: { studentId: SB1.id, status: "PRESENT", targets: [{ scheduleSlotId: slotSoon.id }] } }),
    call("/api/reception/attend", { as: "mgr", method: "POST", body: { studentId: SB2.id, status: "PRESENT", targets: [{ scheduleSlotId: slotSoon.id }] } }),
  ]);
  check("S11 موظفان بالتوازي → الاتنين 200", r1.status === 200 && r2.status === 200, JSON.stringify({ s1: r1.status, s2: r2.status, e1: r1.json.error?.slice(0, 80), e2: r2.json.error?.slice(0, 80) }));
  const soonCount = await db.sessionInstance.count({ where: { scheduleId: slotSoon.id, date: today } });
  check("S11b حصة واحدة للاثنين (قيد @@unique date+schedule)", soonCount === 1);
  const soonAtt = await db.attendance.count({ where: { session: { scheduleId: slotSoon.id } } });
  check("S11c حضوران منفصلان بدون ازدواج", soonAtt === 2);

  // بعد الفتح: تحضير الواصل المبكر يكمل عادي (عن الحصة المفتوحة)
  const atB = await call("/api/reception/attend", { method: "POST", body: { studentId: SEarly.id, status: "PRESENT", targets: [{ scheduleSlotId: slotSoon.id }] } });
  check("S12b تحضير الوصول المبكر نجح", atB.status === 200 && atB.json.results[0].alreadyAttended === false, JSON.stringify(atB.json).slice(0, 120));

  // بره النافذة → مرفوض برسالة واضحة
  const atFar = await call("/api/reception/attend", { method: "POST", body: { studentId: SB3.id, status: "PRESENT", targets: [{ scheduleSlotId: slotFar.id }] } });
  check("S13 بره النافذة → مرفوض برسالة النافذة", atFar.status === 400 && String(atFar.json.error ?? "").includes("نافذة"), JSON.stringify(atFar.json).slice(0, 120));
  check("S13b مفيش حصة اتفتحت من الرفض", (await db.sessionInstance.count({ where: { scheduleId: slotFar.id, date: today } })) === 0);

  console.log("\n━━━ 3) المطابقة الذكية + التداخل (§3) ━━━");
  const rsAB = await call(`/api/reception/search?q=11003&date=${today}`);
  check("S14 مسجل في مجموعتين → MULTIPLE بخيارات", rsAB.json.kind === "MULTIPLE" && (rsAB.json.options?.length ?? 0) >= 2);
  const optA = rsAB.json.options?.find((o: any) => o.groupId === gA.id);
  const optB = rsAB.json.options?.find((o: any) => o.groupId === gB.id);
  check("S14b الخيارات فيها تداخل زمني معلن", !!optA && !!optB && (optA.overlap?.includes(optB.id) || optB.overlap?.includes(optA.id)));
  const atAB = await call("/api/reception/attend", { method: "POST", body: { studentId: SAB.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }] } });
  check("S15 اختيار صريح لحصة واحدة → واحدة بس", atAB.json.results?.length === 1 && (await db.attendance.count({ where: { studentId: SAB.id } })) === 1);

  console.log("\n━━━ 4) فتح الحصة (rec_auto_open) ━━━");
  const offOpen = await patchCap("rec_auto_open", { enabled: false });
  check("S16 إيقاف الفتح التلقائي من الإعدادات", offOpen.status === 200 && offOpen.json.capabilities?.rec_auto_open?.enabled === false);
  const atAuto = await call("/api/reception/attend", { method: "POST", body: { studentId: SAuto.id, status: "PRESENT", targets: [{ scheduleSlotId: slotAuto.id }] } });
  check("S17 بدون فتح تلقائي → مرفوض برسالة واضحة", atAuto.status === 400 && String(atAuto.json.error ?? "").includes("الفتح التلقائي"), JSON.stringify(atAuto.json).slice(0, 120));
  const manualOpen = await call("/api/sessions", { method: "POST", body: { scheduleId: slotAuto.id } });
  check("S18 الفتح اليدوي من الكارت لسه شغال", manualOpen.status === 201 || manualOpen.status === 200);
  const atAuto2 = await call("/api/reception/attend", { method: "POST", body: { studentId: SAuto.id, status: "PRESENT", targets: [{ sessionId: manualOpen.json.session.id }] } });
  check("S18b بعد الفتح اليدوي التحضير شغال", atAuto2.status === 200 && atAuto2.json.results[0].alreadyAttended === false);
  await patchCap("rec_auto_open", { enabled: true });

  console.log("\n━━━ 5) الزائر Walk-in (§9) ━━━");
  await patchCap("rec_walkin", { enabled: true });
  const atW = await call("/api/reception/attend", { method: "POST", body: { studentId: SW.id, status: "PRESENT", targets: [{ sessionId: sessNow!.id }], walkin: true, walkinMode: "ONCE" } });
  check("S19 زائر مرة واحدة → حضور بدون تسجيل مجموعة", atW.status === 200 && atW.json.results[0].alreadyAttended === false, JSON.stringify(atW.json).slice(0, 140));
  const swReg = await db.studentGroup.count({ where: { studentId: SW.id } });
  check("S19b مفيش StudentGroup للزائر الواحد", swReg === 0);
  check("S19c الزائر بيتحمل سعر الحصة (مش مجاني تلقائيًا)", atW.json.results[0].charged === 2500);

  const atW2 = await call("/api/reception/attend", { method: "POST", body: { studentId: SW.id, status: "PRESENT", targets: [{ sessionId: sessNow!.id }], walkin: true, walkinMode: "ONCE" } });
  check("S20 نفس الزائر تاني → alreadyAttended (مفيش صف تاني)", atW2.json.results?.[0]?.alreadyAttended === true && (await db.attendance.count({ where: { studentId: SW.id } })) === 1);

  await patchCap("rec_walkin", { config: { mode: "PERMANENT" } });
  const atW3 = await call("/api/reception/attend", { method: "POST", body: { studentId: SW.id, status: "PRESENT", targets: [{ sessionId: sessNow!.id }], walkin: true } });
  check("S21 وضع دائم من السياسة → تسجيل مجموعة بدون سؤال", atW3.status === 200 && !!atW3.json.enrolled?.length);
  await patchCap("rec_walkin", { config: { mode: "ASK" } });

  await patchCap("rec_walkin", { config: { charge: false } });
  const atW4 = await call("/api/reception/attend", { method: "POST", body: { studentId: SW2.id, status: "PRESENT", targets: [{ sessionId: sessNow!.id }], walkin: true, walkinMode: "ONCE" } });
  check("S22 سياسة بدون تحميل → charged 0", atW4.json.results?.[0]?.charged === 0);
  await patchCap("rec_walkin", { config: { charge: true } });

  await patchCap("rec_walkin", { config: { roles: "MANAGER" } });
  const atW5 = await call("/api/reception/attend", { method: "POST", body: { studentId: SW2.id, status: "PRESENT", targets: [{ sessionId: sessNow!.id }], walkin: true, walkinMode: "ONCE" } });
  check("S23 دور غير مسموح → 403", atW5.status === 403);
  const atW6 = await call("/api/reception/attend", { as: "mgr", method: "POST", body: { studentId: SW2.id, status: "PRESENT", targets: [{ sessionId: sessNow!.id }], walkin: true, walkinMode: "ONCE" } });
  check("S23b المدير مسموح", atW6.status === 200);
  await patchCap("rec_walkin", { config: { roles: "MANAGER,RECEPTIONIST", approval: true } });
  const atW7 = await call("/api/reception/attend", { method: "POST", body: { studentId: SW2.id, status: "PRESENT", targets: [{ sessionId: sessNow!.id }], walkin: true, walkinMode: "ONCE" } });
  check("S24 الموافقة المطلوبة → الاستقبال 403", atW7.status === 403);
  await patchCap("rec_walkin", { config: { approval: false } });

  const offWalkin = await patchCap("rec_walkin", { enabled: false });
  check("S25 إيقاف الزائر من الإعدادات", offWalkin.status === 200 && offWalkin.json.capabilities?.rec_walkin?.enabled === false);
  const atW8 = await call("/api/reception/attend", { method: "POST", body: { studentId: SW.id, status: "PRESENT", targets: [{ sessionId: sessNow!.id }], walkin: true, walkinMode: "ONCE" } });
  check("S25b الزائر المقفول → 403", atW8.status === 403);
  const atEnr = await call("/api/reception/attend", { method: "POST", body: { studentId: SEnr.id, status: "PRESENT", targets: [{ sessionId: sessNow!.id }], enroll: true } });
  check("S26 إيقاف الزائر مابقاطلش المسار العادي (تسجيل+حضور)", atEnr.status === 200 && atEnr.json.enrolled && atEnr.json.results[0].alreadyAttended === false);

  console.log("\n━━━ 6) مؤشرات الدفع من الليدجر (§6/§7) ━━━");
  const atPay = await call("/api/reception/attend", { method: "POST", body: { studentId: SPay.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }] } });
  check("S27 تحضير بتحميل 5000", atPay.json.results?.[0]?.charged === 5000);
  const cardA1 = await call(`/api/reception/sessions?sessionId=${sessionA.id}&date=${today}`);
  const rowPay = cardA1.json.cards?.[0]?.roster?.find((r: any) => r.studentId === SPay.id);
  check("S28 غير مدفوع → UNPAID (أحمر)", rowPay?.payState === "UNPAID");
  check("S28b المؤشر نص مش لون بس", typeof rowPay?.payState === "string");
  const pay1 = await call("/api/payments", { method: "POST", body: { studentId: SPay.id, sessionId: sessionA.id, amount: 20, method: "CASH" } });
  check("S29 دفعة سريعة من الاستقبال (20 ج جزئي)", pay1.status === 200 || pay1.status === 201, JSON.stringify(pay1.json).slice(0, 100));
  const cardA2 = await call(`/api/reception/sessions?sessionId=${sessionA.id}&date=${today}`);
  check("S29b بعد الدفعة → PARTIAL (كهرماني)", cardA2.json.cards[0].roster.find((r: any) => r.studentId === SPay.id)?.payState === "PARTIAL");
  check("S29c إحصائية الدفع للكارت", cardA2.json.cards[0].payCounts?.partial === 1);
  const pay2 = await call("/api/payments", { method: "POST", body: { studentId: SPay.id, sessionId: sessionA.id, amount: 30, method: "CASH" } });
  const cardA3 = await call(`/api/reception/sessions?sessionId=${sessionA.id}&date=${today}`);
  check("S30 إتمام الدفع → PAID (أخضر) + متبقي صفر", cardA3.json.cards[0].roster.find((r: any) => r.studentId === SPay.id)?.payState === "PAID" && pay2.status < 300);
  const badPay = await call("/api/payments", { method: "POST", body: { studentId: SPay.id, sessionId: sessionA.id, amount: -5, method: "CASH" } });
  check("S31 مبلغ تالف → مرفوض بدون قيود", badPay.status >= 400);

  const cardNoPay = await call(`/api/reception/sessions?sessionId=${sessionA.id}&date=${today}`, { as: "recNoPay" });
  const rowNoPay = cardNoPay.json.cards?.[0]?.roster?.find((r: any) => r.studentId === SPay.id);
  check("S32 بلا صلاحية مالية → المؤشر موجود والمبالغ مخفية", rowNoPay?.payState === "PAID" && rowNoPay?.payDue === null && rowNoPay?.payPaid === null);
  const cardMgr = await call(`/api/reception/sessions?sessionId=${sessionA.id}&date=${today}`, { as: "mgr" });
  check("S33 المدير يشوف المبالغ", cardMgr.json.cards[0].roster.find((r: any) => r.studentId === SPay.id)?.payDue === 5000);

  console.log("\n━━━ 7) إخفاء «متأخر» من العرض (§8) ━━━");
  const rowLate = cardA3.json.cards[0].roster.find((r: any) => r.studentId === SLate.id);
  check("S34 LATE التاريخي بيتعرض حاضر", rowLate?.attStatus === "LATE" && rowLate?.attDisplay === "PRESENT");
  const statsA = cardA3.json.cards[0].stats;
  check("S34b إحصائية حاضر بتشمل المتأخر تاريخيًا (SAB+SPay+SLate)", statsA.present === 3 && statsA.late === 0, JSON.stringify(statsA));
  check("S34c وقت الدخول محفوظ كوقت (معلومات تشغيلية)", typeof rowLate?.checkInAt === "string");

  console.log("\n━━━ 8) الاقتراحات + الدفعات + حواجز الفشل (§10/§12/§13) ━━━");
  const sug = await call(`/api/reception/search?suggest=1&q=${encodeURIComponent("طالب دفع")}&date=${today}`);
  check("S35 اقتراحات أثناء الكتابة ≤6 بكود ومرحلة", sug.json.kind === "SUGGESTIONS" && (sug.json.students?.length ?? 0) >= 1 && sug.json.students[0].code && sug.json.students[0].grade !== undefined, JSON.stringify(sug.json).slice(0, 160));
  const sugOff = await patchCap("rec_smart_suggest", { enabled: false });
  const sug2 = await call(`/api/reception/search?suggest=1&q=${encodeURIComponent("طالب دفع")}&date=${today}`);
  check("S36 الاقتراحات مقفولة → البحث الكامل عادي (مش SUGGESTIONS)", sugOff.status === 200 && sug2.json.kind !== "SUGGESTIONS");
  await patchCap("rec_smart_suggest", { enabled: true });

  const batchOff = await patchCap("rec_batch", { enabled: false });
  const atBatchOff = await call("/api/reception/attend", { method: "POST", body: { studentIds: [SBatch1.id, SBatch2.id], status: "PRESENT", targets: [{ sessionId: sessNow!.id }] } });
  check("S37 الدفعات مقفولة → 400", batchOff.status === 200 && atBatchOff.status === 400);
  await patchCap("rec_batch", { enabled: true });
  const atBatch = await call("/api/reception/attend", { method: "POST", body: { studentIds: [SBatch1.id, SBatch2.id], status: "PRESENT", targets: [{ sessionId: sessNow!.id }] } });
  check("S38 تحضير جماعي صريح → الاثنين في نفس العملية", atBatch.json.batch?.total === 2 && (await db.attendance.count({ where: { studentId: { in: [SBatch1.id, SBatch2.id] }, sessionId: sessNow!.id } })) === 2, JSON.stringify(atBatch.json).slice(0, 140));

  const multiOff = await patchCap("rec_multi_group", { enabled: false });
  const atMulti = await call("/api/reception/attend", { method: "POST", body: { studentId: SAB.id, status: "PRESENT", targets: [{ sessionId: sessionA.id }, { scheduleSlotId: slotSoon.id }] } });
  check("S39 متعدد مقفول → 400", multiOff.status === 200 && atMulti.status === 400);
  await patchCap("rec_multi_group", { enabled: true });

  const badStatus = await call("/api/reception/attend", { method: "POST", body: { studentId: SB.id, status: "WEIRD", targets: [{ sessionId: sessNow!.id }] } });
  check("S40 حالة غير معروفة → 400 وصفر أثر", badStatus.status === 400 && (await db.attendance.count({ where: { studentId: SB.id, sessionId: sessNow!.id, status: "WEIRD" } })) === 0);

  const qrOff = await patchCap("rec_quick_register", { enabled: false });
  const qr = await call("/api/reception/quick-register", { method: "POST", body: { name: "طالب مقفول تجربة", phone: "01300000001", parentName: "والد", parentPhone: "01300000002", sessionId: sessNow!.id, attend: true } });
  check("S41 التسجيل السريع مقفول → 403", qrOff.status === 200 && qr.status === 403);
  await patchCap("rec_quick_register", { enabled: true });

  console.log("\n━━━ 9) سلامة السجلات ━━━");
  const lateRow = await db.attendance.findFirst({ where: { studentId: SLate.id } });
  check("S42 سجل LATE التاريخي مااتغيرش (لسه LATE في القاعدة)", lateRow?.status === "LATE");
  const swRows = await db.attendance.count({ where: { studentId: SW.id } });
  check("S43 حضور الزائر محفوظ صف واحد", swRows === 1);
  const swTxns = await db.studentTransaction.count({ where: { studentId: SW.id, sessionId: sessNow!.id } });
  check("S44 قيد تحميل الزائر واحد بالظبط (مش مجاني ولا مكرر)", swTxns === 1);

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
