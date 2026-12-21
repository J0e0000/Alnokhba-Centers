// scripts/spec-tests/refunds-reconcile.mts — اختبار مواصفة الاستردادات + التسوية اليومية
// ─── تشغيل معزول: npx tsx scripts/spec-tests/refunds-reconcile.mts ───
// يغطي spec: Refunds & Cancellation (§1–4) + Daily Reconciliation (§3) + صلاحيات + idempotency + سباق.
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let srv: TestServer | null = null;
let baseUrl = "";
let db: PrismaClient;
let passed = 0, failed = 0;
const failures: string[] = [];
const tokens: Record<string, string> = {};
const stamp = Date.now();

function check(name: string, cond: boolean, extra = "") {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

async function call(path: string, opts: { as?: string; method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const h: Record<string, string> = { "content-type": "application/json", ...(opts.headers ?? {}) };
  const t = opts.as === undefined ? tokens.mgr : opts.as ? tokens[opts.as] : null;
  if (t) h["cookie"] = `nokhba_session=${t}`;
  const res = await fetch(`${baseUrl}${path}`, { method: opts.method ?? "GET", headers: h, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, ok: res.ok };
}

const g1: { id: string } = { id: "" };

/** حضور طالب في المجموعة — نفس نمط instant-pay: استقبال + كشف تلقائي للحصة الجارية */
async function attend(studentId: string) {
  const r = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId, status: "PRESENT", targets: [{ groupId: g1.id }] },
  });
  if (!r.ok) throw new Error(`reception/attend فشل: ${JSON.stringify(r.json).slice(0, 200)}`);
  return r.json as { sessionId: string; charged?: number };
}

async function pay(studentId: string, egp: number, sessionId?: string, key?: string) {
  return call("/api/payments", {
    method: "POST",
    body: { studentId, amount: egp, method: "CASH", type: "PAYMENT", ...(sessionId ? { sessionId } : {}), ...(key ? { idemKey: key } : {}) },
  });
}

async function refund(body: Record<string, unknown>, key?: string, as = "mgr") {
  return call("/api/refunds", { as, method: "POST", body, headers: key ? { "idempotency-key": key } : {} });
}

const center = { id: "" };
const students: Record<string, { id: string }> = {};
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
let mgrId = "";

async function mkStudent(name: string, code: number) {
  const st = await db.student.create({
    data: { centerId: center.id, code: String(code), qrToken: `qr-${stamp}-${code}-${randomBytes(3).toString("hex")}`, name },
  });
  return st.id;
}

/** بذر حصة مفتوحة + حضور بخصم (محاكاة ناتج تسجيل الحضور) — بذر مباشر بدون توقيت حقيقي */
async function makeSessionWithAttendance(attendees: string[], charge = 10000): Promise<{ sessionId: string }> {
  const s = await db.sessionInstance.create({
    data: { centerId: center.id, groupId: g1.id, date: today, startTime: "07:00", endTime: "09:00", price: charge, teacherPercent: 50, status: "OPEN", openedBy: mgrId },
  });
  for (const sid of attendees) {
    await db.attendance.create({
      data: { centerId: center.id, sessionId: s.id, studentId: sid, status: "PRESENT", method: "MANUAL", charged: charge },
    });
    await db.studentTransaction.create({
      data: { centerId: center.id, studentId: sid, sessionId: s.id, type: "CHARGE", amount: -charge, createdBy: mgrId },
    });
  }
  return { sessionId: s.id };
}

async function main(): Promise<void> {
  console.log("\n━━━ سيرفر اختباري معزول (استردادات + تسوية) ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  const c = await db.center.create({ data: { name: "سنتر الاستردادات", slug: `rf-${stamp}` } });
  center.id = c.id;
  const mgr = await db.user.create({ data: { username: `rf-mgr-${stamp}`, passwordHash: "x", name: "مدير الاستردادات", role: "MANAGER", centerId: c.id, isActive: true } });
  const rec = await db.user.create({ data: { username: `rf-rec-${stamp}`, passwordHash: "x", name: "كاشير", role: "RECEPTIONIST", centerId: c.id, isActive: true, canAddStudents: true } });
  for (const [u, k] of [[mgr, "mgr"], [rec, "rec"]] as const) {
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[k] = token;
  }
  const grade = await db.grade.create({ data: { centerId: c.id, name: "أولى ثانوي", order: 1 } });
  const subject = await db.subject.create({ data: { centerId: c.id, name: "فيزياء" } });
  const tch = await db.teacher.create({ data: { centerId: c.id, name: "أ. فيزياء" } });
  const grp = await db.group.create({ data: { centerId: c.id, name: "م1", gradeId: grade.id, subjectId: subject.id, teacherId: tch.id, sessionPrice: 10000, teacherPercent: 50 } });
  g1.id = grp.id;
  mgrId = mgr.id;

  students.s1 = { id: await mkStudent("أحمد كامل", 50001) };
  students.s2 = { id: await mkStudent("سلمى عادل", 50002) };
  students.s3 = { id: await mkStudent("زياد فتحي", 50003) };

  /* ─────────────── §1 استرداد فردي: جزئي/كامل/حد أقصى/idempotency/عكس ─────────────── */
  console.log("\n━━━ §1 الاسترداد الفردي ━━━");
  const sess1 = await makeSessionWithAttendance([students.s1.id, students.s2.id]);
  const pay1 = await pay(students.s1.id, 50, sess1.sessionId);
  check("دفعة 50ج على الحصة نجحت", pay1.ok && pay1.json.txn?.amount === 5000, JSON.stringify(pay1.json).slice(0, 120));
  const P1 = pay1.json.txn.id as string;

  const r1 = await refund({ studentId: students.s1.id, origTxnId: P1, cashEgp: 20, reason: "استرداد جزئي 1" });
  check("استرداد جزئي 20ج → 201 COMPLETED", r1.status === 201 && r1.json.refund?.status === "COMPLETED", JSON.stringify(r1.json).slice(0, 140));
  check("قيد نقدي −2000 واتسجل", r1.json.refund?.cashAmount === 2000);
  check("الرصيد اتحدث فورًا (5000−2000−10000 = −7000)", r1.json.balance === -7000, `actual=${r1.json.balance}`);

  const r2 = await refund({ studentId: students.s1.id, origTxnId: P1, cashEgp: 30, reason: "استرداد جزئي 2" }, "idem-rf-1");
  check("استرداد جزئي تاني 30ج (المتبقي 3000)", r2.status === 201);

  const rOver = await refund({ studentId: students.s1.id, origTxnId: P1, cashEgp: 10, reason: "محاولة تجاوز" });
  check("التجاوز على الدفعة مرفوض 409 EXCEEDS", rOver.status === 409, `status=${rOver.status}`);

  const rReplay = await refund({ studentId: students.s1.id, origTxnId: P1, cashEgp: 30, reason: "replay بنفس المفتاح" }, "idem-rf-1");
  const rReplay2 = await refund({ studentId: students.s1.id, origTxnId: P1, cashEgp: 30, reason: "replay بنفس المفتاح" }, "idem-rf-1");
  check("نفس الـIdempotency-Key = replay نفس الاسترداد (حتى بعد ما المتبقي خلص)", rReplay.json.refund?.id === r2.json.refund.id && rReplay2.json.refund?.id === r2.json.refund.id && rReplay.json.refund?.replayed === true, `r1=${rReplay.json.refund?.id} r2=${rReplay2.json.refund?.id} orig=${r2.json.refund?.id}`);

  const dupCount = await db.refund.count({ where: { origTxnId: P1 } });
  check("مفيش صفوف Refund مزدوجة على نفس الدفعة", dupCount === 2, `count=${dupCount}`); // r1 + r2(المفتاح)

  const rRec = await refund({ studentId: students.s2.id, cashEgp: 5, reason: "كاشير من غير صلاحية" }, undefined, "rec");
  check("استقبال بدون صلاحية → 403", rRec.status === 403, `status=${rRec.status}`);

  const rFree = await refund({ studentId: students.s2.id, cashEgp: 999, reason: "أكتر من الرصيد" });
  check("استرداد حر أكتر من الرصيد → 400", rFree.status === 400, `status=${rFree.status}`);

  // العكس (REVERSED)
  const reverse = await call("/api/refunds", { method: "PATCH", body: { id: r2.json.refund.id, reason: "الطالب رجّع الفلوس" } });
  check("عكس الاسترداد → REVERSED + صف REVERSAL", reverse.ok && reverse.json.status === "REVERSED" && !!reverse.json.reversalId, JSON.stringify(reverse.json).slice(0, 120));
  const afterReverse = await db.refund.findFirst({ where: { id: r2.json.refund.id }, select: { status: true, reversalId: true } });
  check("الأصل معلَّم REVERSED ومربوط بالعكسي", afterReverse?.status === "REVERSED" && afterReverse.reversalId === reverse.json.reversalId);
  const revRow = await db.refund.findUnique({ where: { idemKey: `refund:rev:${r2.json.refund.id}` } });
  check("صف العكسي موجود بقيود مضادة", !!revRow && revRow.policy === "REVERSAL");
  const doubleReverse = await call("/api/refunds", { method: "PATCH", body: { id: r2.json.refund.id, reason: "عكس تاني" } });
  check("عكس مرتين → 409", doubleReverse.status === 409, `status=${doubleReverse.status}`);

  // السباق: استردادين متزامنين على المتبقي الوحيد
  const sess1b = await makeSessionWithAttendance([students.s3.id]);
  const pay2 = await pay(students.s3.id, 40, sess1b.sessionId);
  const P2 = pay2.json.txn.id as string;
  const [race1, race2] = await Promise.all([
    refund({ studentId: students.s3.id, origTxnId: P2, cashEgp: 40, reason: "سباق 1" }, "idem-race-a"),
    refund({ studentId: students.s3.id, origTxnId: P2, cashEgp: 40, reason: "سباق 2" }, "idem-race-b"),
  ]);
  const raceRows = await db.refund.count({ where: { origTxnId: P2 } });
  const raceOk = race1.status === 201 && raceRows === 1 && (race2.status === 409 || race2.json.refund?.replayed === true);
  check("استردادان متزامنان → تنفيذ واحد فقط (التاني 409 أو replay)", raceOk, `rows=${raceRows} s1=${race1.status} s2=${race2.status}`);

  /* ─────────────── §2 إلغاء محاضرة بالسياسات A–E ─────────────── */
  console.log("\n━━━ §2 إلغاء المحاضرة (A–E) ━━━");
  // جلسة A: s3 دفع 30ج + خصم 100ج
  const sessA = await makeSessionWithAttendance([students.s3.id]);
  await pay(students.s3.id, 30, sessA.sessionId);
  const previewA = await call(`/api/refunds/lecture?sessionId=${sessA.sessionId}&policy=A`);
  check("معاينة A: صف لكل مستحق بالمبلغ والطريقة", previewA.ok && previewA.json.rows?.length >= 1 && previewA.json.rows.every((r: { cash: number; wallet: number }) => typeof r.cash === "number"), JSON.stringify(previewA.json).slice(0, 150));
  check("معاينة A: النقدي = 30ج", previewA.json.totals?.cash === 3000, `totals=${JSON.stringify(previewA.json.totals)}`);

  const execA = await call("/api/refunds/lecture", { method: "POST", body: { sessionId: sessA.sessionId, policy: "A", reason: "غياب المدرس" } });
  check("تنفيذ A → 201 والحصة اتلغت", execA.status === 201 && execA.json.cancelled === true, JSON.stringify(execA.json).slice(0, 140));
  const sessAAfter = await db.sessionInstance.findUnique({ where: { id: sessA.sessionId }, select: { status: true } });
  check("حالة الحصة = CANCELLED", sessAAfter?.status === "CANCELLED");
  const voidTxn = await db.studentTransaction.findFirst({ where: { sessionId: sessA.sessionId, type: "ADJUSTMENT", amount: 10000 } });
  check("عكس الخصم +100ج اتسجل (refTxnId مرتبط)", !!voidTxn && !!voidTxn.refTxnId);
  const lectureRefund = await db.refund.findFirst({ where: { sessionId: sessA.sessionId, policy: "LECTURE_A", studentId: students.s3.id } });
  check("صف Refund policy=LECTURE_A للطالب", !!lectureRefund && lectureRefund.cashAmount === 3000);
  const reExecA = await call("/api/refunds/lecture", { method: "POST", body: { sessionId: sessA.sessionId, policy: "A", reason: "تاني" } });
  check("إعادة الإلغاء لنفس الحصة → 409 (مفيش ازدواج)", reExecA.status === 409, `status=${reExecA.status}`);

  // جلسة B: محفظة 100% — رصيد مايتحركش من جزء المحفظة
  const sessB = await makeSessionWithAttendance([students.s1.id]);
  const balBeforeB = (await pay(students.s1.id, 40, sessB.sessionId)).json.balance as number;
  const execB = await call("/api/refunds/lecture", { method: "POST", body: { sessionId: sessB.sessionId, policy: "B", reason: "إلغاء مخطط" } });
  const rB = await db.refund.findFirst({ where: { sessionId: sessB.sessionId, policy: "LECTURE_B" } });
  check("تنفيذ B: المحفظة 40ج بدون قيد نقدي", execB.ok && rB?.walletAmount === 4000 && rB.cashAmount === 0 && !rB.cashTxnId);
  const cashTxnB = await db.studentTransaction.count({ where: { sessionId: sessB.sessionId, type: "REFUND", method: "CASH" } });
  check("B مفيش قيد REFUND نقدي (الرصيد ما اتتحركش)", cashTxnB === 0);

  // جلسة C: منقسم 60% نقدي
  const sessC = await makeSessionWithAttendance([students.s3.id]);
  await pay(students.s3.id, 20, sessC.sessionId);
  const execC = await call("/api/refunds/lecture", { method: "POST", body: { sessionId: sessC.sessionId, policy: "C", cashSharePercent: 60, reason: "تقسيم" } });
  const rC = await db.refund.findFirst({ where: { sessionId: sessC.sessionId, policy: "LECTURE_C" } });
  check("تنفيذ C: 60% نقدي (1200) + 40% محفظة (800)", execC.ok && rC?.cashAmount === 1200 && rC?.walletAmount === 800, `cash=${rC?.cashAmount} wallet=${rC?.walletAmount}`);

  // جلسة D: قرار فردي
  const sessD = await makeSessionWithAttendance([students.s1.id, students.s3.id]);
  await pay(students.s1.id, 60, sessD.sessionId);
  await pay(students.s3.id, 20, sessD.sessionId);
  const execD = await call("/api/refunds/lecture", {
    method: "POST",
    body: { sessionId: sessD.sessionId, policy: "D", reason: "قرارات فردية", overrides: { [students.s1.id]: { cashEgp: 50 }, [students.s3.id]: { cashEgp: 0 } } },
  });
  const rD1 = await db.refund.findFirst({ where: { sessionId: sessD.sessionId, policy: "LECTURE_D", studentId: students.s1.id } });
  const rD3 = await db.refund.findFirst({ where: { sessionId: sessD.sessionId, policy: "LECTURE_D", studentId: students.s3.id } });
  check("تنفيذ D: s1 نقدًا 50ج حسب قراره", execD.ok && rD1?.cashAmount === 5000);
  // s3 قراره صفر ماليًا لكن خصمه بيتعكس (عكس الخصم مش استرداد فلوس) → صف بمبلغ 0
  check("تنفيذ D: s3 بدون فلوس + عكس خصمه فقط", !!rD3 && rD3.amount === 0 && rD3.cashAmount === 0 && !!rD3.chargeVoidTxnId, `amount=${rD3?.amount}`);

  // سياسة E المحمية
  const sessE = await makeSessionWithAttendance([students.s2.id]);
  const eNoCap = await call("/api/refunds/lecture", { method: "POST", body: { sessionId: sessE.sessionId, policy: "E", reason: "بدون قدرة", confirmText: "أؤكد الإلغاء بدون استرداد" } });
  check("E بدون تفعيل القدرة → 400", eNoCap.status === 400, `status=${eNoCap.status}`);
  await db.centerCapability.create({ data: { centerId: c.id, key: "no_refund_on_cancel", enabled: true, config: "{}" } });
  const eNoConfirm = await call("/api/refunds/lecture", { method: "POST", body: { sessionId: sessE.sessionId, policy: "E", reason: "بدون تأكيد" } });
  check("E بدون نص التأكيد الحرفي → 400", eNoConfirm.status === 400);
  const eOk = await call("/api/refunds/lecture", { method: "POST", body: { sessionId: sessE.sessionId, policy: "E", reason: "قرار إداري موثق", confirmText: "أؤكد الإلغاء بدون استرداد" } });
  const eTxns = await db.studentTransaction.count({ where: { sessionId: sessE.sessionId, type: { in: ["REFUND", "ADJUSTMENT"] } } });
  check("E بتأكيد حرفي → الحصة اتلغت بدون أي أثر مالي", eOk.ok && eTxns === 0, `txns=${eTxns}`);

  /* ─────────────── §5 لوحة الاستردادات ─────────────── */
  console.log("\n━━━ §5 اللوحة المالية ━━━");
  const dash = await call("/api/refunds?summary=1");
  check("الملخص فيه COMPLETED/PARTIAL_COUNT/REVERSED", dash.ok && dash.json.totals?.COMPLETED && "PARTIAL_COUNT" in dash.json.totals && "REVERSED" in dash.json.totals);
  const partialCount = dash.json.totals.PARTIAL_COUNT as number;
  check("عد الاستردادات الجزئية صح (r1 جزئي)", partialCount >= 1, `count=${partialCount}`);
  const csv = await fetch(`${baseUrl}/api/refunds?format=csv`, { headers: { cookie: `nokhba_session=${tokens.mgr}` } });
  const csvText = await csv.text();
  check("تصدير CSV شغال بصفوف", csv.status === 200 && csvText.split("\n").length > 3, `status=${csv.status} head=${csvText.slice(0, 80)}`);

  /* ─────────────── §3 التسوية اليومية ─────────────── */
  console.log("\n━━━ §3 التسوية المالية ━━━");
  const recRun = await call("/api/reconcile", { method: "POST", body: {} });
  check("تسوية يدوية بتشتغل وتكتب Run", recRun.ok && !!recRun.json.summary?.runId, JSON.stringify(recRun.json).slice(0, 120));
  check("قاعدة نظيفة → OK صفر مشاكل حرجة", recRun.json.summary?.status === "OK" && recRun.json.summary?.critical === 0, JSON.stringify(recRun.json.summary));

  // حقن كسر: إيصال سلسلة متكسرة + استرداد أكبر من الدفعة
  const anyReceipt = await db.receipt.findFirst({ select: { id: true } });
  if (anyReceipt) await db.receipt.update({ where: { id: anyReceipt.id }, data: { balanceAfter: 999999 } });
  const overOrig = await db.studentTransaction.findFirst({ where: { centerId: c.id, type: "PAYMENT", id: P1 }, select: { id: true, amount: true } });
  await db.refund.create({
    data: {
      centerId: c.id, studentId: students.s1.id, origTxnId: overOrig!.id,
      amount: overOrig!.amount + 5000, cashAmount: overOrig!.amount + 5000, walletAmount: 0,
      policy: "SINGLE", status: "COMPLETED", idemKey: `inject-over-${stamp}`, reason: "حقن فحص",
      requestedById: mgr.id, requestedByName: "مدير", completedAt: new Date(),
    },
  });
  const recRun2 = await call("/api/reconcile", { method: "POST", body: {} });
  check("التسوية كشفت الكسر: ISSUES + حرجة", recRun2.json.summary?.status === "ISSUES" && recRun2.json.summary?.critical >= 1, JSON.stringify(recRun2.json.summary));
  const kinds = await db.reconciliationIssue.findMany({ where: { centerId: c.id }, select: { kind: true } });
  const kindSet = new Set(kinds.map((k) => k.kind));
  check("RECEIPT_CHAIN اتحسبت", kindSet.has("RECEIPT_CHAIN"));
  check("OVER_REFUND اتحسبت", kindSet.has("OVER_REFUND"));

  // cron: بدون bearer → 401 دايمًا (أشد أمانًا)
  const cronNoAuth = await fetch(`${baseUrl}/api/reconcile`);
  check("cron بدون توكن → 401", cronNoAuth.status === 401, `status=${cronNoAuth.status}`);

  // التنبيه للمديرين
  const notifs = await db.staffNotification.count({ where: { centerId: c.id, type: "SYSTEM", title: { contains: "تسوية" } } });
  check("إشعار تسوية وصل للمديرين", notifs >= 1, `count=${notifs}`);

  /* ─────────────── الصلاحيات: تدقيق تغيير الصلاحيات ─────────────── */
  const permPatch = await call("/api/staff", { method: "PATCH", body: { id: rec.id, permissions: { RECORD_PAYMENT: false } } });
  check("PATCH صلاحيات كاشير", permPatch.ok, JSON.stringify(permPatch.json).slice(0, 100));
  const permLog = await db.auditLog.findFirst({ where: { centerId: c.id, action: "تغيير صلاحيات مستخدم" } });
  check("PERMISSIONS_CHANGED مسجل في التدقيق", !!permLog && permLog.entityId === rec.id);

  console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log(`✅ PASS: ${passed}   ❌ FAIL: ${failed}`);
  if (failed) { console.log("الفشل:"); for (const f of failures) console.log(`  - ${f}`); process.exit(1); }
}

main()
  .catch((e) => { console.error("CRASH:", e); process.exit(1); })
  .finally(async () => { try { await db?.$disconnect(); } catch {} if (srv) await srv.stop().catch(() => {}); });
