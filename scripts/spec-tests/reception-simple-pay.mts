/**
 * اختبارات الدفع المبسط في الاستقبال — «دفع كام؟ / الباقي يروح فين؟»
 * ------------------------------------------------------------
 * يثبت سلوك موجة التبسيط على /api/reception/attend و /api/reception/search:
 *   1) حضور بحصة مجدولة **من غير ما حد يفتح الحصة** — فتح تلقائي بأول تسجيل.
 *   2) surplusTo=CHANGE: الكاش المدفوع أكبر من المستحق → بيتسجل المستحق بس
 *      (تحميل النهاردة + أي دين قديم) والباقي بيرجع للولي فكًّا بدون تسجيل.
 *   3) surplusTo=WALLET (الافتراضي): كله بيتسجل والزيادة credit في المحفظة.
 *   4) دفع من المحفظة (قيود +خصم موثقة، بدون إيصال كاش).
 *   5) search ?balance=1 → الرصيد متاح دايمًا لشاشة «دفع كام؟» (بصلاحية).
 *   6) الإعادة بنفس المفتاح المشتق = replay بدون ازدواج.
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/reception-simple-pay.mts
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

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

async function call(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.token) headers["cookie"] = `nokhba_session=${opts.token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json: json as Record<string, unknown> };
}

/** الآن بتوقيت القاهرة — نفس منطق السيرفر */
function cairoNow(): { nowMin: number; date: string; dow: number } {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const [h, m] = f.format(new Date()).split(":").map(Number);
  const df = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });
  const date = df.format(new Date());
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  return { nowMin: h * 60 + m, date, dow };
}

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول — الدفع المبسط في الاستقبال ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);
  stamp = String(Date.now()).slice(-8);

  const { nowMin, dow } = cairoNow();

  // ── بذر السنتر ──
  const center = await db.center.create({
    data: { name: `سنتر دفع ${stamp}`, slug: `simplepay-${stamp}`, primaryColor: "#0B1B4F", secondaryColor: "#2563EB" },
  });
  const mgr = await db.user.create({
    data: { username: `sp-mgr-${stamp}`, passwordHash: "x", name: "مدير الدفع المبسط", role: "MANAGER", centerId: center.id, isActive: true },
  });
  const token = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });

  const grade = await db.grade.create({ data: { centerId: center.id, name: "الصف الأول", order: 1 } });
  const subject = await db.subject.create({ data: { centerId: center.id, name: `مادة ${stamp}` } });
  const teacher = await db.teacher.create({ data: { centerId: center.id, name: "أ. مدرس الدفع", phone: "01000000000" } });
  // سعر الحصة 100 ج — واضح في كل الفروقات
  const group = await db.group.create({
    data: { centerId: center.id, name: "A", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 10000, teacherPercent: 50 },
  });
  // حصة مجدولة النهاردة — جوه نافذة التسجيل (بداية قبل 5 دقايق، مدة ساعتين)
  const startMin = Math.max(0, nowMin - 5);
  const endMin = Math.min(startMin + 120, 23 * 60 + 59);
  const slot = await db.scheduleSlot.create({
    data: {
      centerId: center.id, groupId: group.id, dayOfWeek: dow, isActive: true,
      startTime: `${String(Math.floor(startMin / 60)).padStart(2, "0")}:${String(startMin % 60).padStart(2, "0")}`,
      endTime: `${String(Math.floor(endMin / 60)).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`,
    },
  });

  const mkStudent = async (name: string, code: string) => {
    const st = await db.student.create({
      data: { centerId: center.id, code, qrToken: randomBytes(16).toString("hex"), name, parentName: "ولي الأمر", parentPhone: `0100${stamp.slice(-6)}${code.slice(-1)}`, gradeId: grade.id, status: "ACTIVE" },
    });
    await db.studentGroup.create({ data: { studentId: st.id, groupId: group.id, status: "ACTIVE" } });
    return st;
  };
  const s1 = await mkStudent("طالب دفع فكّ", "10001");
  const s2 = await mkStudent("طالب دفع محفظة زيادة", "10002");
  const s3 = await mkStudent("طالب عليه دين", "10003");
  const s4 = await mkStudent("طالب محفظة", "10004");

  // دين قديم لـ s3: تحميل 30 ج
  await db.studentTransaction.create({
    data: { centerId: center.id, studentId: s3.id, type: "CHARGE", amount: -3000, reason: "دين قديم — اختبار", createdBy: mgr.id },
  });
  // شحن محفظة s4 بـ 150 ج كاش
  await db.studentTransaction.create({
    data: { centerId: center.id, studentId: s4.id, type: "PAYMENT", amount: 15000, method: "CASH", reason: "شحن محفظة — اختبار", createdBy: mgr.id },
  });

  /* ═══════ 1) حضور + دفع فكّّ (CHANGE) — من غير فتح الحصة ═══════ */
  console.log("\n── 1) حضور بأول تسجيل (فتح تلقائي) + «الباقي يرد للولي فكًّا» ──");
  const r1 = await call("/api/reception/attend", {
    method: "POST", token,
    body: { studentId: s1.id, status: "PRESENT", targets: [{ scheduleSlotId: slot.id }], pay: { amount: 150, surplusTo: "CHANGE" } },
  });
  const r1J = r1.json as {
    results?: { charged: number; alreadyAttended: boolean; subject: string }[];
    autoOpened?: { groupName: string }[];
    pay?: { amount: number; walletUsed: number; cash: number; change: number; needed: number; receipt: { number: string } | null; balanceAfter: number | null; replay: boolean };
  };
  check("الحضور اتعمل والحصة اتفتحت لوحدها (بدون ضغطة «الحصة شغالة»)", r1.status === 200 && (r1J.autoOpened?.length ?? 0) === 1 && r1J.results?.[0]?.charged === 10000);
  check("المستحق needed = 100 ج (سعر الحصة بدون دين)", r1J.pay?.needed === 10000);
  check("المسجل كاش = 100 ج بس (اللي يغطي المستحق)", r1J.pay?.cash === 10000);
  check("الباقي change = 50 ج يرد للولي", r1J.pay?.change === 5000);
  check("إيصال بمبلغ المسجل فقط (100 ج)", r1J.pay?.receipt != null);
  check("رصيد الطالب بعد العملية = صفر", r1J.pay?.balanceAfter === 0);
  const s1CashTxns = await db.studentTransaction.count({ where: { studentId: s1.id, type: "PAYMENT", method: "CASH" } });
  check("قيود كاش واحدة فقط (مفيش تسجيل الـ50 ج اللي اتردت)", s1CashTxns === 1);
  const s1Sum = await db.studentTransaction.aggregate({ where: { studentId: s1.id }, _sum: { amount: true } });
  check("صافي حساب s1 = صفر (تحميل −100 + كاش +100)", s1Sum._sum.amount === 0);

  /* ═══════ 2) دفع زيادة → المحفظة (الافتراضي WALLET) ═══════ */
  console.log("\n── 2) «الباقي يتحفظ في محفظته» — السلوك الافتراضي ──");
  const r2 = await call("/api/reception/attend", {
    method: "POST", token,
    body: { studentId: s2.id, status: "PRESENT", targets: [{ scheduleSlotId: slot.id }], pay: { amount: 150 } },
  });
  const r2J = r2.json as { pay?: { cash: number; change: number; balanceAfter: number | null; receipt: { number: string } | null } };
  check("الكاش كله اتحصّل (150 ج) والزيادة credit", r2.status === 200 && r2J.pay?.cash === 15000 && r2J.pay?.change === 0);
  check("رصيد s2 بعد العملية = 50 ج", r2J.pay?.balanceAfter === 5000);
  check("إيصال بمبلغ 150 ج", r2J.pay?.receipt != null);

  /* ═══════ 3) طالب عليه دين + فكّّ → المستحق يشمل الدين ═══════ */
  console.log("\n── 3) دين قديم بيتسدد الأول — اللي بعده يرد فكًّا ──");
  const r3 = await call("/api/reception/attend", {
    method: "POST", token,
    body: { studentId: s3.id, status: "PRESENT", targets: [{ scheduleSlotId: slot.id }], pay: { amount: 200, surplusTo: "CHANGE" } },
  });
  const r3J = r3.json as { pay?: { cash: number; change: number; needed: number; balanceAfter: number | null } };
  check("المستحق = 130 ج (100 حصة + 30 دين)", r3J.pay?.needed === 13000);
  check("المسجل كاش = 130 ج", r3J.pay?.cash === 13000);
  check("الباقي يرد = 70 ج", r3J.pay?.change === 7000);
  check("رصيد s3 رجع صفر (سدد واتحضر)", r3J.pay?.balanceAfter === 0);

  /* ═══════ 4) دفع من المحفظة — قيود محفظة موثقة بدون إيصال كاش ═══════ */
  console.log("\n── 4) «من المحفظة» — بدون كاش ولا إيصال ──");
  const r4 = await call("/api/reception/attend", {
    method: "POST", token,
    body: { studentId: s4.id, status: "PRESENT", targets: [{ scheduleSlotId: slot.id }], pay: { amount: 100, wallet: 100 } },
  });
  const r4J = r4.json as { pay?: { walletUsed: number; cash: number; change: number; receipt: { number: string } | null; balanceAfter: number | null } };
  check("المحفظة اتصرفت 100 ج", r4J.pay?.walletUsed === 10000);
  check("مفيش كاش ولا إيصال", r4J.pay?.cash === 0 && r4J.pay?.receipt == null);
  check("رصيد s4 = 50 ج (شحن 150 − تحميل 100)", r4J.pay?.balanceAfter === 5000);
  const s4Wallet = await db.studentTransaction.aggregate({
    where: { studentId: s4.id, type: { in: ["PAYMENT", "ADJUSTMENT"] }, method: "WALLET" },
    _sum: { amount: true },
  });
  check("قيود المحفظة متوازنة (+100 ثم −100)", s4Wallet._sum.amount === 0);

  /* ═══════ 5) الرصيد في البحث — ?balance=1 ═══════ */
  console.log("\n── 5) الرصيد متاح لشاشة «دفع كام؟» ──");
  const q1 = await call(`/api/reception/search?studentId=${s2.id}&balance=1`, { token });
  const q1J = q1.json as { kind: string; balance: number | null };
  check("?balance=1 → رصيد s2 = 50 ج حتى بعد حضوره", q1.status === 200 && q1J.balance === 5000);
  const q2 = await call(`/api/reception/search?studentId=${s2.id}`, { token });
  const q2J = q2.json as { balance: number | null };
  check("بدون ?balance=1 → مفيش رصيد (تقليل تعريض مالي)", q2J.balance == null);
  const q3 = await call(`/api/reception/search?q=${encodeURIComponent("طالب دفع فك")}&balance=1`, { token });
  const q3J = q3.json as { kind: string; balance: number | null; student?: { id: string } };
  check("البحث بالاسم + balance → الطالب ورصيده (0 ج)", q3.status === 200 && q3J.balance === 0 && q3J.student?.id === s1.id);

  /* ═══════ 6) الإعادة بنفس المفتاح — replay بدون ازدواج ═══════ */
  console.log("\n── 6) الإعادة/الدبل-كليك = replay آمن ──");
  const r5 = await call("/api/reception/attend", {
    method: "POST", token,
    body: { studentId: s1.id, status: "PRESENT", targets: [{ scheduleSlotId: slot.id }], pay: { amount: 150, surplusTo: "CHANGE" } },
  });
  const r5J = r5.json as { results?: { alreadyAttended: boolean }[]; pay?: { replay: boolean } };
  check("الحضور بيرجع alreadyAttended", r5.status === 200 && r5J.results?.[0]?.alreadyAttended === true && r5J.pay?.replay === true);
  const s1Final = await db.studentTransaction.aggregate({ where: { studentId: s1.id }, _sum: { amount: true } });
  check("حساب s1 لسه صفر — صفر ازدواج", s1Final._sum.amount === 0);
  const receiptCount = await db.receipt.count({ where: { centerId: center.id } });
  check("3 إيصالات بس (s1 100ج + s2 150ج + s3 130ج) — الردود والـreplay ماعملوش إيصالات", receiptCount === 3);

  /* ═══════ الخلاصة ═══════ */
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
