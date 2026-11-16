/**
 * اختبارات الدفع المدموج مع الحضور + التسجيل بالمجموعة مباشرة (عطل الوقت/العمليات المتفرقة).
 * ------------------------------------------------------------
 * المطلوب من المستخدم:
 *  1) الكاشير يسجل حضور طالب في مجموعة مباشرة ({ groupId }) — من غير ما يفتح/يدور على حصة:
 *     حصة اليوم بتتحل وتتفتح لوحدها، والمجموعة اللي ملهاش حصة النهاردة بتفتح حصة استثنائية.
 *  2) دفع ذكي في نفس العملية: محفظة C بالرصيد المتاح (قص تلقائي) + الباقي كاش بإيصال
 *     — ولو المحفظة كفت مفيش كاش ولا سؤال «الباقي فين».
 *  3) عملية واحدة فعلاً: حضور + تحميل + دفعة (+خصم محفظة) في نداء/معاملة واحدة،
 *     ومن غير ازدواج عند التكرار، والتعديل بعدين شغال.
 * سيرفر standalone معزول على SQLite مؤقتة — صفر لمس لبيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/reception-pay-combined.mts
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

function cairoNowMin(): number {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const [h, m] = f.format(new Date()).split(":").map(Number);
  return h * 60 + m;
}
function hhmm(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

async function patchCap(key: string, patch: { enabled?: boolean; config?: Record<string, unknown> }, as = "mgr") {
  return call("/api/center/capabilities", { as, method: "PATCH", body: { capabilities: [{ key, ...patch }] } });
}

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  /* ─────────────── بذر مركز الاختبار ─────────────── */
  const centerA = await db.center.create({ data: { name: "سنتر الدفع المدموج", slug: `pay-a-${stamp}` } });
  const mgr = await db.user.create({ data: { username: `pay-mgr-${stamp}`, passwordHash: "x", name: "مدير", role: "MANAGER", centerId: centerA.id, isActive: true } });
  const rec = await db.user.create({ data: { username: `pay-rec-${stamp}`, passwordHash: "x", name: "كاشير", role: "RECEPTIONIST", centerId: centerA.id, isActive: true, canAddStudents: true } });
  for (const [u, k] of [[mgr, "mgr"], [rec, "rec"]] as const) {
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[k] = token;
  }

  const grade = await db.grade.create({ data: { centerId: centerA.id, name: "تالتة إعدادي", order: 3 } });
  const subject = await db.subject.create({ data: { centerId: centerA.id, name: "علوم" } });
  const teacher = await db.teacher.create({ data: { centerId: centerA.id, name: "أ. علوم" } });

  // G1: ليها حصة مجدولة النهاردة (الفتح التلقائي) — G2: ملهاش حصة النهاردة أصلًا (حصة استثنائية)
  const g1 = await db.group.create({ data: { centerId: centerA.id, name: "م1", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 10000, teacherPercent: 50 } });
  const g2 = await db.group.create({ data: { centerId: centerA.id, name: "م2", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 5000, teacherPercent: 50 } });

  const nowMin = cairoNowMin();
  await db.scheduleSlot.create({
    data: { centerId: centerA.id, dayOfWeek: new Date(`${today}T12:00:00Z`).getUTCDay(), startTime: hhmm(nowMin + 120), endTime: hhmm(nowMin + 210), groupId: g1.id },
  });

  // نوافذ واسعة للتخلص من هشاشة التوقيت (قفل earlyMin على 240 حسب حاجز الأمان)
  await patchCap("rec_auto_detect", { config: { earlyMin: 240, lateMin: 1439 } });

  const mkStudent = async (name: string) => db.student.create({ data: { centerId: centerA.id, code: String(30000 + Math.floor(Math.random() * 9999)), qrToken: `qr-${stamp}-${name}-${randomBytes(4).toString("hex")}`, name } });
  const s1 = await mkStudent("أحمد بحامد");
  const s2 = await mkStudent("سلمى عادل");
  const s3 = await mkStudent("زياد زائر");
  await db.studentGroup.create({ data: { studentId: s1.id, groupId: g1.id } });
  await db.studentGroup.create({ data: { studentId: s1.id, groupId: g2.id } }); // مسجل في المجموعتين — عشان سيناريو الحصة الاستثنائية
  await db.studentGroup.create({ data: { studentId: s2.id, groupId: g1.id } });

  // محافظ: S1 = 300 ج، S2 = 40 ج، S3 = 0 — إيداع PAYMENT كاش على مستوى الطالب
  for (const [st, pi] of [[s1, 30000], [s2, 4000]] as const) {
    await db.studentTransaction.create({
      data: { centerId: centerA.id, studentId: st.id, type: "PAYMENT", amount: pi, method: "CASH", reason: "إيداع محفظة (بذر الاختبار)", createdBy: mgr.id },
    });
  }

  /* ─────────────── 1) عملية واحدة: تسجيل بالمجموعة + دفعة محفظة كاملة ─────────────── */
  console.log("\n━━━ 1) عملية واحدة: groupId → فتح تلقائي + حضور + دفعة محفظة كاملة ━━━");
  const t1 = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, status: "PRESENT", targets: [{ groupId: g1.id }], idemKey: `t1-${stamp}`, pay: { amount: 100, wallet: 100 } },
  });
  check("T1 العملية نجحت 200", t1.status === 200, JSON.stringify(t1.json).slice(0, 200));
  const r1 = t1.json.results?.[0];
  check("T1 حصة م1 اتفتحت لوحدها (مش استثنائية)", !!r1?.sessionId && t1.json.autoOpened?.[0]?.adhoc !== true, JSON.stringify(t1.json.autoOpened));
  check("T1 الحضور PRESENT بتحميل 100 ج", r1?.status === "PRESENT" && r1?.charged === 10000, JSON.stringify(r1));
  const p1 = t1.json.pay;
  check("T1 الدفع: محفظة 100 ج كاملة + صفر كاش", p1?.amount === 10000 && p1?.walletUsed === 10000 && p1?.cash === 0, JSON.stringify(p1));
  check("T1 مفيش إيصال (الخلاص كامل من المحفظة)", p1?.receipt === null, JSON.stringify(p1?.receipt));
  check("T1 الرصيد بعد العملية = 200 ج (300 − تحميل)", p1?.balanceAfter === 20000, `balanceAfter=${p1?.balanceAfter}`);
  const att1 = await db.attendance.findUnique({ where: { sessionId_studentId: { sessionId: r1.sessionId, studentId: s1.id } } });
  check("T1 صف حضور واحد بس", !!att1 && att1.status === "PRESENT" && att1.charged === 10000);
  const walletRows = await db.studentTransaction.findMany({ where: { studentId: s1.id, method: "WALLET" } });
  const payW = walletRows.find((x) => x.type === "PAYMENT" && x.sessionId === r1.sessionId);
  const adjW = walletRows.find((x) => x.type === "ADJUSTMENT" && x.sessionId === null);
  check("T1 نمط المحفظة الموثق: PAYMENT(+10000) على الحصة + ADJUSTMENT(−10000) بدون حصة", payW?.amount === 10000 && adjW?.amount === -10000, JSON.stringify(walletRows.map((x) => [x.type, x.amount, x.sessionId])));
  const txns1 = await db.studentTransaction.findMany({ where: { studentId: s1.id } });
  check("T1 مفيش قيد دفع كاش على الحصة دي (المحفظة كفت)", !txns1.some((x) => x.type === "PAYMENT" && x.method === "CASH" && x.sessionId === r1.sessionId));
  const sess1 = await db.sessionInstance.findUnique({ where: { id: r1.sessionId } });
  check("T1 أول حضور فعلًا اتسجل (firstAttendanceAt)", sess1?.firstAttendanceAt != null);

  /* ─────────────── 2) إعادة نفس الطلب = مفيش ازدواج ─────────────── */
  console.log("\n━━━ 2) إعادة الطلب بنفس المفتاح ━━━");
  const t2 = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, status: "PRESENT", targets: [{ groupId: g1.id }], idemKey: `t1-${stamp}`, pay: { amount: 100, wallet: 100 } },
  });
  check("T2 رجع 200 والطالب alreadyAttended", t2.status === 200 && t2.json.results?.[0]?.alreadyAttended === true, JSON.stringify(t2.json.results?.[0]));
  check("T2 الدفعة replay مش تاني", t2.json.pay?.replay === true, JSON.stringify(t2.json.pay));
  const attCount2 = await db.attendance.count({ where: { studentId: s1.id, sessionId: r1.sessionId } });
  const payCount2 = await db.studentTransaction.count({ where: { studentId: s1.id, sessionId: r1.sessionId, type: "PAYMENT" } });
  check("T2 حضور واحد + دفعة واحدة بالظبط (العملية الواحدة مااتكررتش)", attCount2 === 1 && payCount2 === 1, `att=${attCount2} pay=${payCount2}`);

  /* ─────────────── 3) المحفظة مش كفاية → قص ذكي + الباقي كاش بإيصال ─────────────── */
  console.log("\n━━━ 3) محفظة 40 ج + مبلغ 100 ج → محفظة 40 + كاش 60 بإيصال ━━━");
  const t3 = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s2.id, status: "PRESENT", targets: [{ groupId: g1.id }], idemKey: `t3-${stamp}`, pay: { amount: 100, wallet: 100 } },
  });
  const p3 = t3.json.pay;
  check("T3 القص الذكي: محفظة 40 ج + كاش 60 ج", p3?.walletUsed === 4000 && p3?.cash === 6000 && p3?.amount === 10000, JSON.stringify(p3));
  check("T3 إيصال كاش RC- باتسجل", !!p3?.receipt?.number && /^RC-\d{6}$/.test(p3.receipt.number), JSON.stringify(p3?.receipt));
  const rcpt3 = p3?.receipt ? await db.receipt.findUnique({ where: { id: p3.receipt.id } }) : null;
  // رصيد الإيصال = لحظة قيد الكاش: بعد تحميل الحصة وقبل الدفع (−60 ج) → بعد الكاش صفر
  check("T3 الإيصال بيحمل الكاش بس (60 ج) ورصيد قبل/بعد صح", rcpt3?.amount === 6000 && rcpt3?.balanceBefore === -6000 && rcpt3?.balanceAfter === 0, JSON.stringify({ a: rcpt3?.amount, b: rcpt3?.balanceBefore, c: rcpt3?.balanceAfter }));
  check("T3 الرصيد بعد العملية = صفر (دفع كل حاجة)", p3?.balanceAfter === 0, `balanceAfter=${p3?.balanceAfter}`);

  /* ─────────────── 4) التعديل بعدين: دفعة تانية لطالب محضر أصلًا ─────────────── */
  console.log("\n━━━ 4) طالب محضر + دفعة كاش جديدة (ينفع أعدل) ━━━");
  const t4 = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, status: "PRESENT", targets: [{ groupId: g1.id }], pay: { amount: 50, wallet: 0 } },
  });
  check("T4 الحضور متكررش (alreadyAttended)", t4.status === 200 && t4.json.results?.[0]?.alreadyAttended === true, JSON.stringify(t4.json.results?.[0]));
  check("T4 الدفعة الجديدة اتسجلت كاش 50 ج", t4.json.pay?.cash === 5000 && t4.json.pay?.walletUsed === 0 && !t4.json.pay?.replay, JSON.stringify(t4.json.pay));
  const attCount4 = await db.attendance.count({ where: { studentId: s1.id, sessionId: r1.sessionId } });
  check("T4 مفيش صف حضور جديد ولا تحميل جديد", attCount4 === 1, `att=${attCount4}`);
  const cash4 = await db.studentTransaction.findFirst({ where: { studentId: s1.id, type: "PAYMENT", method: "CASH", sessionId: r1.sessionId } });
  check("T4 قيد كاش +50 ج على الحصة موجود", cash4?.amount === 5000, JSON.stringify(cash4));

  /* ─────────────── 5) مجموعة ملهاش حصة النهاردة → حصة استثنائية على طول ─────────────── */
  console.log("\n━━━ 5) حصة استثنائية لمجموعة من غير جدول النهاردة ━━━");
  const t5 = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, status: "PRESENT", targets: [{ groupId: g2.id }], idemKey: `t5-${stamp}`, pay: { amount: 50, wallet: 50 } },
  });
  const r5 = t5.json.results?.[0];
  check("T5 العملية نجحت", t5.status === 200 && !!r5, JSON.stringify(t5.json).slice(0, 300));
  check("T5 اتفتحت حصة استثنائية (adhoc)", t5.status === 200 && t5.json.autoOpened?.[0]?.adhoc === true, JSON.stringify(t5.json.autoOpened));
  if (!r5?.sessionId) { console.log(`\n━━━ النتيجة: ${passed}/${passed + failed} ━━━`); process.exitCode = 1; return; }
  const sess5 = await db.sessionInstance.findUnique({ where: { id: r5.sessionId } });
  check("T5 الحصة الاستثنائية: بدون جدول + OPEN + سعر م2", sess5?.scheduleId === null && sess5?.status === "OPEN" && sess5?.price === 5000 && sess5?.groupId === g2.id, JSON.stringify({ s: sess5?.scheduleId, p: sess5?.price }));
  check("T5 التحميل 50 ج حسب سعر م2", r5?.charged === 5000, JSON.stringify(r5));
  check("T5 الدفع محفظة 50 كاملة (رصيد كان 250−50 تحميل)", t5.json.pay?.walletUsed === 5000 && t5.json.pay?.cash === 0, JSON.stringify(t5.json.pay));
  const t5b = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, status: "PRESENT", targets: [{ groupId: g2.id }], idemKey: `t5b-${stamp}` },
  });
  const adhocCount = await db.sessionInstance.count({ where: { centerId: centerA.id, date: today, groupId: g2.id, scheduleId: null } });
  check("T5b نفس الحصة الاستثنائية بتعاد (مفيش ازدواج)", t5b.status === 200 && t5b.json.results?.[0]?.sessionId === r5.sessionId && adhocCount === 1, `count=${adhocCount} sid=${t5b.json.results?.[0]?.sessionId}`);

  /* ─────────────── 6) طالب مش مسجل أصلاً → تسجيل + حضور + دفعة في نداء واحد ─────────────── */
  console.log("\n━━━ 6) غير مسجل: enroll + حضور + دفعة كاش = عملية واحدة ━━━");
  const t6 = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s3.id, status: "PRESENT", targets: [{ groupId: g1.id }], enroll: true, idemKey: `t6-${stamp}`, pay: { amount: 100, wallet: 0 } },
  });
  check("T6 اتسجل في المجموعة وحضر (enrolled)", t6.status === 200 && !!t6.json.enrolled?.length && t6.json.results?.[0]?.alreadyAttended === false, JSON.stringify({ e: t6.json.enrolled, r: t6.json.results?.[0] }));
  check("T6 تحميل 100 ج + دفعة كاش 100 ج في نفس العملية", t6.json.results?.[0]?.charged === 10000 && t6.json.pay?.cash === 10000, JSON.stringify(t6.json.pay));
  const bal6 = t6.json.pay?.balanceAfter;
  check("T6 رصيده بعد العملية = صفر", bal6 === 0, `balanceAfter=${bal6}`);
  const reg6 = await db.studentGroup.findUnique({ where: { studentId_groupId: { studentId: s3.id, groupId: g1.id } } });
  check("T6 التسجيل الدائم متسجل في القاعدة", !!reg6);

  /* ─────────────── 7) حواجز: الدفع المدموج لطالب واحد + مبالغ منطقية ─────────────── */
  console.log("\n━━━ 7) حواجز التحقق ━━━");
  const t7a = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, studentIds: [s1.id, s2.id], targets: [{ groupId: g1.id }], pay: { amount: 50 } },
  });
  check("T7a الدفع المدموج مرفوض مع دفعة طلاب", t7a.status === 400, JSON.stringify(t7a.json).slice(0, 120));
  const t7b = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, targets: [{ groupId: g1.id }], pay: { amount: 200, wallet: 300 } },
  });
  check("T7b محفظة أكبر من المبلغ → بتتقص على المبلغ (بلاش أسئلة)", t7b.status === 200 && t7b.json.pay?.walletUsed === 20000 && t7b.json.pay?.cash === 0, JSON.stringify(t7b.json.pay));
  const t7c = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, targets: [{ groupId: g1.id }], pay: { amount: 0 } },
  });
  check("T7c مبلغ صفر/سلبي → مرفوض", t7c.status === 400, JSON.stringify(t7c.json).slice(0, 120));
  const t7d = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, targets: [{ groupId: g1.id }, { groupId: g2.id }], pay: { amount: 50 } },
  });
  check("T7d الدفع مع أكتر من هدف → مرفوض (لحصة واحدة)", t7d.status === 400, JSON.stringify(t7d.json).slice(0, 120));
  const t7e = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId: s1.id, targets: [{ groupId: "nonexistent" }] },
  });
  check("T7e مجموعة غير موجودة → 404", t7e.status === 404, JSON.stringify(t7e.json).slice(0, 120));

  /* ─────────────── 8) التسلسل المالي النهائي (لقطة المراجعة) ─────────────── */
  console.log("\n━━━ 8) سلامة الليدger بعد كل العمليات ━━━");
  const receipts = await db.receipt.findMany({ where: { centerId: centerA.id }, orderBy: { seq: "asc" } });
  check("T8 الإيصالات متسلسلة RC-000001.. بدون فجوات", receipts.length === 3 && receipts.map((x) => x.number).join(",") === "RC-000001,RC-000002,RC-000003", receipts.map((x) => x.number).join(","));
  const s2Txns = await db.studentTransaction.findMany({ where: { studentId: s2.id } });
  const s2Balance = s2Txns.reduce((a, x) => a + x.amount, 0);
  check("T8 رصيد سلمى النهائي = صفر بالظبط (40+60−100)", s2Balance === 0, `balance=${s2Balance}`);
  const s1WalletNet = (await db.studentTransaction.aggregate({ where: { studentId: s1.id, method: "WALLET" }, _sum: { amount: true } }))._sum.amount ?? 0;
  check("T8 صافي قيود المحفظة لأحمد = صفر (سداد قابله سحب)", s1WalletNet === 0, `net=${s1WalletNet}`);

  /* ─────────────── النتيجة ─────────────── */
  console.log(`\n━━━ النتيجة: ${passed}/${passed + failed} ━━━`);
  if (failed > 0) {
    console.log("الفشل:");
    for (const f of failures) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
  await db.$disconnect();
}

main().catch(async (e) => {
  console.error("💥 فشل تشغيل الاختبار:", e);
  process.exitCode = 1;
  try { await db.$disconnect(); } catch { /* ماشي */ }
});
