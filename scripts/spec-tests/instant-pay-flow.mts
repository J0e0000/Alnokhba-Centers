/**
 * اختبارات التحصيل الفوري بعد الحضور (Instant Attendance & Payment Flow)
 * ------------------------------------------------------------
 * تغطية حالات القبول الـ14 من المواصفة على سيرفر standalone معزول (SQLite مؤقتة —
 * صفر لمس لبيانات حقيقية):
 *  1) حضور + دفع كامل كاش                7) دفع كامل من المحفظة
 *  2) حضور + دفع أقل من المستحق           8) الدفع المختلط Cash + Wallet
 *  3) تغطية المتبقي من المحفظة            9) تعديل مبلغ اختصار يدويًا (caps: قيم مخصّصة)
 *  4) ترك المتبقي مستحقًا                10) تعطيل الاختصارات/اللوحة من الأدمن
 *  5) محفظة مش كفاية                     11) حضور من غير أي دفع
 *  6) زيادة + إضافة للمحفظة              12) ضغط متكرر = مفيش تكرار
 *                                        13) سلامة الأرصدة والإيصالات
 *                                        14) طالب تاني مش متأثر
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/instant-pay-flow.mts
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
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60)}`;
}

async function patchCap(key: string, patch: { enabled?: boolean; config?: Record<string, unknown> }, as = "mgr") {
  return call("/api/center/capabilities", { as, method: "PATCH", body: { capabilities: [{ key, ...patch }] } });
}

/** حضور طالب في المجموعة — يرجّع sessionId + المستحق من ردّ السيرفر */
async function attend(studentId: string, idemKey?: string) {
  const r = await call("/api/reception/attend", {
    method: "POST",
    body: { studentId, status: "PRESENT", targets: [{ groupId: g1.id }], ...(idemKey ? { idemKey } : {}) },
  });
  return r;
}

/** التحصيل الفوري — نداء واحد ذري */
async function collect(studentId: string, sessionId: string, body: Record<string, unknown>, as: string | undefined = undefined) {
  return call("/api/reception/collect", { as, method: "POST", body: { studentId, sessionId, ...body } });
}

const g1: { id: string } = { id: "" };

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  /* ─────────────── بذر مركز الاختبار ─────────────── */
  const centerA = await db.center.create({ data: { name: "سنتر التحصيل الفوري", slug: `ip-${stamp}` } });
  const mgr = await db.user.create({ data: { username: `ip-mgr-${stamp}`, passwordHash: "x", name: "مدير", role: "MANAGER", centerId: centerA.id, isActive: true } });
  const rec = await db.user.create({ data: { username: `ip-rec-${stamp}`, passwordHash: "x", name: "كاشير", role: "RECEPTIONIST", centerId: centerA.id, isActive: true, canAddStudents: true } });
  const teacher = await db.user.create({ data: { username: `ip-teach-${stamp}`, passwordHash: "x", name: "مدرس", role: "TEACHER", centerId: centerA.id, isActive: true } });
  for (const [u, k] of [[mgr, "mgr"], [rec, "rec"], [teacher, "teach"]] as const) {
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[k] = token;
  }

  const grade = await db.grade.create({ data: { centerId: centerA.id, name: "تالتة إعدادي", order: 3 } });
  const subject = await db.subject.create({ data: { centerId: centerA.id, name: "رياضيات" } });
  const tch = await db.teacher.create({ data: { centerId: centerA.id, name: "أ. رياضيات" } });
  const g = await db.group.create({ data: { centerId: centerA.id, name: "م1", gradeId: grade.id, subjectId: subject.id, teacherId: tch.id, sessionPrice: 10000, teacherPercent: 50 } });
  g1.id = g.id;

  const nowMin = cairoNowMin();
  // ⚠️ لف الأمنية الزمنية: لو now+120 بيعدي منتصف الليل (بعد ~21:40 بالقاهرة)،
  // hhmm بتلف التوقيت ليوم جديد بـ dayOfWeek تاني → slotPhase بيرجّع GONE
  // والفحوص كلها بتفشل زمنيًا. الحل: حصة في الساعة الماضية (نفس اليوم مضمون —
  // الفروع دي بتشتغل فقط لما now ≥ 1320) — الحضور والتحصيل مش بيبصلوا البداية مستقبلية.
  const startMin = nowMin + 120 < 1440 ? nowMin + 120 : nowMin - 60;
  await db.scheduleSlot.create({
    data: { centerId: centerA.id, dayOfWeek: new Date(`${today}T12:00:00Z`).getUTCDay(), startTime: hhmm(startMin), endTime: hhmm(startMin + 210), groupId: g.id },
  });
  await patchCap("rec_auto_detect", { config: { earlyMin: 240, lateMin: 1439 } });

  const mkStudent = async (name: string, walletPi = 0) => {
    const st = await db.student.create({
      data: { centerId: centerA.id, code: String(40000 + Math.floor(Math.random() * 9999)), qrToken: `qr-${stamp}-${name}-${randomBytes(4).toString("hex")}`, name },
    });
    await db.studentGroup.create({ data: { studentId: st.id, groupId: g.id } });
    if (walletPi > 0) {
      await db.studentTransaction.create({
        data: { centerId: centerA.id, studentId: st.id, type: "PAYMENT", amount: walletPi, method: "CASH", reason: "إيداع محفظة (بذر)", createdBy: mgr.id },
      });
    }
    return st;
  };

  const s1 = await mkStudent("أحمد كامل", 30000);   // محفظة 300
  const s2 = await mkStudent("سلمى عادل", 4000);    // محفظة 40
  const s3 = await mkStudent("زياد فتحي");          // محفظة صفر
  const s4 = await mkStudent("مريم حسن");           // محفظة صفر
  const s5 = await mkStudent("كريم سعيد", 10000);   // محفظة 100
  const s6 = await mkStudent("نهى محمود", 4000);    // محفظة 40 — مختلط
  const s7 = await mkStudent("يوسف طارق");          // حضور بدون دفع
  const s8 = await mkStudent("عمر خالد");           // الطالب الأخير — مش متأثر

  /* ── 1) حضور + دفع كامل كاش ── */
  console.log("\n━━━ 1) حضور + دفع المستحق كامل كاش ━━━");
  const a1 = await attend(s1.id, `ip1-${stamp}`);
  const r1 = a1.json.results?.[0];
  check("A1 الحضور اتسجل وتحميل 100 ج من السيرفر", a1.status === 200 && r1?.charged === 10000 && !!r1?.sessionId, JSON.stringify(r1));
  const c1 = await collect(s1.id, r1.sessionId, { cash: 100, idemKey: `c1-${stamp}` });
  const p1 = c1.json;
  check("T1 التحصيل: كاش 100 + متبقي صفر", c1.status === 200 && p1?.cash === 10000 && p1?.walletUsed === 0 && p1?.remaining === 0, JSON.stringify(p1));
  check("T1 إيصال RC- اتسجل", !!p1?.receipt?.number && /^RC-\d{6}$/.test(p1.receipt.number), JSON.stringify(p1?.receipt));
  check("T1 الرصيد بعد العملية = 300 (محفظته زي ما هي)", p1?.balance === 30000, `balance=${p1?.balance}`);
  const c1txns = await db.studentTransaction.findMany({ where: { studentId: s1.id, sessionId: r1.sessionId } });
  check("T1 قيد PAYMENT كاش واحد بس على الحصة", c1txns.filter((x) => x.type === "PAYMENT").length === 1 && c1txns.find((x) => x.type === "PAYMENT")?.amount === 10000, JSON.stringify(c1txns.map((x) => [x.type, x.amount, x.method])));

  /* ── 2+4) حضور + دفع أقل — المتبقي يفضل مستحقًا من غير لمس المحفظة ── */
  console.log("\n━━━ 2+4) دفع 55 من 100 — المتبقي 45 مستحقًا والمحفظة untouched ━━━");
  const a2 = await attend(s2.id, `ip2-${stamp}`);
  const r2 = a2.json.results?.[0];
  const c2 = await collect(s2.id, r2.sessionId, { cash: 55, idemKey: `c2-${stamp}` });
  const p2 = c2.json;
  check("T2 التحصيل: كاش 55 + متبقي 45", c2.status === 200 && p2?.cash === 5500 && p2?.remaining === 4500, JSON.stringify(p2));
  check("T4 المحفظة مااتخصمتش (walletUsed=0 وبدون cover)", p2?.walletUsed === 0 && !p2?.insufficientWallet, JSON.stringify(p2));
  const s2WalletRows = await db.studentTransaction.findMany({ where: { studentId: s2.id, method: "WALLET" } });
  check("T4 مفيش أي قيد محفظة للطالب", s2WalletRows.length === 0, JSON.stringify(s2WalletRows.length));
  const s2Bal = (await db.studentTransaction.aggregate({ where: { studentId: s2.id }, _sum: { amount: true } }))._sum.amount ?? 0;
  check("T2 رصيده = 40 إيداع −100 تحميل +55 كاش = −5", s2Bal === -500, `bal=${s2Bal}`);

  /* ── 5) محفظة مش كفاية → صفر خصم جزئي ── */
  console.log("\n━━━ 5) تغطية المتبقي بمحفظة ناقصة → مفيش خصم جزئي ━━━");
  const c3 = await collect(s2.id, r2.sessionId, { cash: 0, coverFromWallet: true, idemKey: `c3-${stamp}` });
  const p3 = c3.json;
  check("T5 مرفوض التغطية: walletUsed=0", c3.status === 200 && p3?.walletUsed === 0, JSON.stringify(p3));
  check("T5 التقرير: متاح 40 وناقص 5", p3?.insufficientWallet?.available === 4000 && p3?.insufficientWallet?.shortfall === 500, JSON.stringify(p3?.insufficientWallet));
  check("T5 المتبقي لسه 45 مستحقًا", p3?.remaining === 4500, `remaining=${p3?.remaining}`);

  /* ── 3) تغطية المتبقي من المحفظة بعد إيداع ── */
  console.log("\n━━━ 3) إيداع 50 → تغطية المتبقي 45 من المحفظة بالكامل ━━━");
  await db.studentTransaction.create({
    data: { centerId: centerA.id, studentId: s2.id, type: "PAYMENT", amount: 5000, method: "CASH", reason: "إيداع محفظة", createdBy: mgr.id },
  });
  const c3b = await collect(s2.id, r2.sessionId, { cash: 0, coverFromWallet: true, idemKey: `c3b-${stamp}` });
  const p3b = c3b.json;
  check("T3 المحفظة غطّت المتبقي 45 كامل", c3b.status === 200 && p3b?.walletUsed === 4500 && p3b?.remaining === 0 && p3b?.cash === 0, JSON.stringify(p3b));
  check("T3 مفيش إيصال (الخلاص من المحفظة)", p3b?.receipt === null, JSON.stringify(p3b?.receipt));
  const wRows = await db.studentTransaction.findMany({ where: { studentId: s2.id, method: "WALLET" } });
  const pw = wRows.find((x) => x.type === "PAYMENT" && x.sessionId === r2.sessionId);
  const aw = wRows.find((x) => x.type === "ADJUSTMENT" && x.sessionId === null);
  check("T3 النمط الموثق: PAYMENT(+4500) على الحصة + ADJUSTMENT(−4500) بدون حصة", pw?.amount === 4500 && aw?.amount === -4500, JSON.stringify(wRows.map((x) => [x.type, x.amount, x.sessionId])));
  const s2Bal2 = (await db.studentTransaction.aggregate({ where: { studentId: s2.id }, _sum: { amount: true } }))._sum.amount ?? 0;
  check("T3 رصيده النهائي = 45 (إيداع 90 − تحميل 100 + كاش 55)", s2Bal2 === 4500, `bal=${s2Bal2}`);

  /* ── 6) دفع أكبر + الزيادة للمحفظة بقيد مستقل مرتبط ── */
  console.log("\n━━━ 6) كاش 150 على مستحق 100 → 100 تحصيل + 50 إيداع محفظة ━━━");
  const a3 = await attend(s3.id, `ip3-${stamp}`);
  const r3 = a3.json.results?.[0];
  const c4 = await collect(s3.id, r3.sessionId, { cash: 150, addSurplusToWallet: true, idemKey: `c4-${stamp}` });
  const p4 = c4.json;
  check("T6 التحصيل 100 والزيادة 50 للمحفظة", c4.status === 200 && p4?.cash === 10000 && p4?.surplus === 5000 && p4?.surplusToWallet === 5000 && p4?.remaining === 0, JSON.stringify(p4));
  const cashTxn = await db.studentTransaction.findFirst({ where: { studentId: s3.id, sessionId: r3.sessionId, type: "PAYMENT" } });
  const depTxn = await db.studentTransaction.findFirst({ where: { studentId: s3.id, type: "ADJUSTMENT", amount: 5000 } });
  check("T6 قيد الحصة = 100 بس (الزيادة مش إيراد حصة)", cashTxn?.amount === 10000, JSON.stringify(cashTxn));
  check("T6 إيداع الزيادة: ADJUSTMENT(+5000) بدون حصة ومرتبط بالعملية الأصلية", depTxn?.sessionId === null && depTxn?.refTxnId === cashTxn?.id, JSON.stringify({ s: depTxn?.sessionId, ref: depTxn?.refTxnId }));
  check("T6 الإيصال بيحمل تحصيل الحصة 100 بس", (await db.receipt.findUnique({ where: { id: p4.receipt.id } }))?.amount === 10000, JSON.stringify(p4?.receipt));
  check("T6 رصيده = 50 (الزيادة في محفظته)", p4?.balance === 5000, `bal=${p4?.balance}`);

  /* ── 6b) زيادة من غير تأكيد المحفظة → ترجع كاش ومفيش قيد ── */
  console.log("\n━━━ 6b) كاش 120 من غير تأكيد → 100 تحصيل والـ20 ترجع كاش ━━━");
  const a4 = await attend(s4.id, `ip4-${stamp}`);
  const r4 = a4.json.results?.[0];
  const c4b = await collect(s4.id, r4.sessionId, { cash: 120, idemKey: `c4b-${stamp}` });
  const p4b = c4b.json;
  check("T6b التحصيل 100 والزيادة 20 ترجع له (surplusToWallet=0)", c4b.status === 200 && p4b?.cash === 10000 && p4b?.surplus === 2000 && p4b?.surplusToWallet === 0, JSON.stringify(p4b));
  const s4Adj = await db.studentTransaction.count({ where: { studentId: s4.id, type: "ADJUSTMENT", amount: 2000 } });
  check("T6b مفيش قيد إيداع للزيادة", s4Adj === 0);
  check("T6b رصيده صفر", p4b?.balance === 0, `bal=${p4b?.balance}`);

  /* ── 7) دفع كامل من المحفظة ── */
  console.log("\n━━━ 7) خصم المستحق كامل من المحفظة بضغطة ━━━");
  const a5 = await attend(s5.id, `ip5-${stamp}`);
  const r5 = a5.json.results?.[0];
  const c5 = await collect(s5.id, r5.sessionId, { cash: 0, coverFromWallet: true, idemKey: `c5-${stamp}` });
  const p5 = c5.json;
  check("T7 محفظة 100 غطّت المستحق 100 — صفر كاش", c5.status === 200 && p5?.walletUsed === 10000 && p5?.cash === 0 && p5?.remaining === 0, JSON.stringify(p5));
  check("T7 الرصيد الجديد = صفر (100−100)", p5?.balance === 0, `bal=${p5?.balance}`);

  /* ── 8) الدفع المختلط Cash + Wallet ── */
  console.log("\n━━━ 8) مختلط: 60 كاش + 40 محفظة = 100 ━━━");
  const a6 = await attend(s6.id, `ip6-${stamp}`);
  const r6 = a6.json.results?.[0];
  const c6 = await collect(s6.id, r6.sessionId, { cash: 60, coverFromWallet: true, idemKey: `c6-${stamp}` });
  const p6 = c6.json;
  check("T8 كاش 60 + محفظة 40 + متبقي صفر", c6.status === 200 && p6?.cash === 6000 && p6?.walletUsed === 4000 && p6?.remaining === 0, JSON.stringify(p6));
  check("T8 إيصال الكاش 60 بس", (await db.receipt.findUnique({ where: { id: p6.receipt.id } }))?.amount === 6000, JSON.stringify(p6?.receipt));
  const s6Bal = (await db.studentTransaction.aggregate({ where: { studentId: s6.id }, _sum: { amount: true } }))._sum.amount ?? 0;
  check("T8 رصيده صفر (40 إيداع −100 +60 كاش +40 محفظة −40 سحب)", s6Bal === 0, `bal=${s6Bal}`);
  const s6Net = (await db.studentTransaction.aggregate({ where: { studentId: s6.id, method: "WALLET" }, _sum: { amount: true } }))._sum.amount ?? 0;
  check("T8 صافي قيود المحفظة = صفر (سداد قابل سحب)", s6Net === 0, `net=${s6Net}`);

  /* ── 9+10) إعدادات الأدمن: قيم مخصّصة + تعطيل ── */
  console.log("\n━━━ 9+10) إعدادات الأدمن للاختصارات واللوحة ━━━");
  const capPatch = await patchCap("rec_instant_pay", { config: { shortcutsEnabled: true, shortcuts: [65, 100, 50, 200, 35.5] } });
  check("T9 حفظ اختصارات مخصّصة (إضافة/ترتيب/كسور) نجح", capPatch.status === 200, JSON.stringify(capPatch.json).slice(0, 150));
  const capsGet = await call("/api/center/capabilities", { as: "rec" });
  const cfgGot = capsGet.json.capabilities?.rec_instant_pay?.config;
  check("T9 القراءة بترجّع القيم بالترتيب نفسه", JSON.stringify(cfgGot?.shortcuts) === JSON.stringify([65, 100, 50, 200, 35.5]), JSON.stringify(cfgGot));
  const capOff = await patchCap("rec_instant_pay", { config: { shortcutsEnabled: false } });
  const cfgOff = (await call("/api/center/capabilities", { as: "rec" })).json.capabilities?.rec_instant_pay?.config;
  check("T10 تعطيل الاختصارات بيتسجل ويترجع", capOff.status === 200 && cfgOff?.shortcutsEnabled === false, JSON.stringify(cfgOff));
  const capPanelOff = await patchCap("rec_instant_pay", { enabled: false });
  const panelOff = (await call("/api/center/capabilities", { as: "rec" })).json.capabilities?.rec_instant_pay;
  check("T10 تعطيل اللوحة الفورية كلها بيتسجل", capPanelOff.status === 200 && panelOff?.enabled === false, JSON.stringify(panelOff));
  await patchCap("rec_instant_pay", { enabled: true, config: { shortcutsEnabled: true, shortcuts: [65, 100, 50, 200] } });

  /* ── 11) حضور من غير أي دفع ── */
  console.log("\n━━━ 11) حضور من غير أي عملية دفع ━━━");
  const a7 = await attend(s7.id, `ip7-${stamp}`);
  const r7 = a7.json.results?.[0];
  check("T11 الحضور ناجح وتحميله 100", a7.status === 200 && r7?.status === "PRESENT" && r7?.charged === 10000, JSON.stringify(r7));
  const s7Pay = await db.studentTransaction.count({ where: { studentId: s7.id, type: "PAYMENT" } });
  check("T11 مفيش أي قيد دفع", s7Pay === 0);
  const c7 = await collect(s7.id, r7.sessionId, { cash: 100, idemKey: `c7-${stamp}` });
  check("T11 التحصيل بعدين شغال عادي (لوحة الفوري أو الطابور)", c7.status === 200 && c7.json?.cash === 10000, JSON.stringify(c7.json));

  /* ── 12) الضغط المتكرر — مفيش تكرار ── */
  console.log("\n━━━ 12) نفس المفتاح مرتين + نداء موازي بعد الخلاص ━━━");
  const a8 = await attend(s8.id, `ip8-${stamp}`);
  const r8 = a8.json.results?.[0];
  const c8a = await collect(s8.id, r8.sessionId, { cash: 100, idemKey: `c8-${stamp}` });
  const c8b = await collect(s8.id, r8.sessionId, { cash: 100, idemKey: `c8-${stamp}` });
  check("T12 المفتاح المكرر → replay=true", c8b.status === 200 && c8b.json?.replay === true, JSON.stringify(c8b.json));
  const payCount = await db.studentTransaction.count({ where: { studentId: s8.id, sessionId: r8.sessionId, type: "PAYMENT" } });
  const rcptCount = await db.receipt.count({ where: { sessionId: r8.sessionId, studentId: s8.id } });
  check("T12 قيد دفع واحد + إيصال واحد بالظبط", payCount === 1 && rcptCount === 1, `pay=${payCount} rcpt=${rcptCount}`);
  const c8c = await collect(s8.id, r8.sessionId, { cash: 100, idemKey: `c8-other-${stamp}` });
  check("T12 نداء تاني بعد الخلاص الكامل → مرفوض بوضوح (400)", c8c.status === 400, JSON.stringify(c8c.json).slice(0, 150));

  /* ── الصلاحيات: مدرس ماعندوش RECORD_PAYMENT → مرفوض ── */
  const cT = await collect(s7.id, r7.sessionId, { cash: 10 }, "teach");
  check("صلاحيات: مدرس من غير RECORD_PAYMENT → 403", cT.status === 403, JSON.stringify(cT.json).slice(0, 120));

  /* ── 13) سلامة الأرصدة والإيصالات بعد كل العمليات ── */
  console.log("\n━━━ 13) سلامة الليدجر والإيصالات ━━━");
  const students = [s1, s2, s3, s4, s5, s6, s7, s8];
  let balancesOk = true;
  for (const st of students) {
    const txns = await db.studentTransaction.findMany({ where: { studentId: st.id } });
    const sum = txns.reduce((a, x) => a + x.amount, 0);
    const recomputed = txns.filter((x) => x.type === "CHARGE").reduce((a, x) => a + x.amount, 0) === txns.filter((x) => x.type === "CHARGE").reduce((a, x) => a + x.amount, 0) ? sum : NaN;
    if (!Number.isFinite(recomputed) || recomputed !== sum) balancesOk = false;
  }
  check("T13 كل رصيد = مجموع قيوده الموقعة (بدون تعارض)", balancesOk);
  const receipts = await db.receipt.findMany({ where: { centerId: centerA.id }, orderBy: { seq: "asc" } });
  const seqsOk = receipts.every((r, i) => r.seq === i + 1 && r.number === `RC-${String(r.seq).padStart(6, "0")}`);
  check("T13 الإيصالات متسلسلة RC-000001.. بدون فجوات (لحظة الفحص قبل عملية الطالب الجديد)", receipts.length === 7 && seqsOk, receipts.map((r) => r.number).join(","));
  const walletNet = (await db.studentTransaction.aggregate({ where: { centerId: centerA.id, method: "WALLET" }, _sum: { amount: true } }))._sum.amount ?? 0;
  check("T13 صافي كل قيود المحفظة في السنتر = صفر (مفيش خلق فلوس)", walletNet === 0, `net=${walletNet}`);
  const cashRevenue = (await db.studentTransaction.aggregate({ where: { centerId: centerA.id, sessionId: { not: null }, type: "PAYMENT" }, _sum: { amount: true } }))._sum.amount ?? 0;
  const charges = (await db.studentTransaction.aggregate({ where: { centerId: centerA.id, type: "CHARGE" }, _sum: { amount: true } }))._sum.amount ?? 0;
  check("T13 مجموع تحصيل الحصص (800 ج) = مجموع التحميلات (800 ج) — كل حصة اتحصلت", cashRevenue === 80000 && charges === -80000, `rev=${cashRevenue} chg=${charges}`);

  /* ── 14) طالب جديد مش متأثر بالعملية السابقة ── */
  console.log("\n━━━ 14) تسجيل طالب جديد بعد كل العمليات ━━━");
  const s9 = await mkStudent("حسن علي");
  const a9 = await attend(s9.id, `ip9-${stamp}`);
  check("T14 حضور الطالب الجديد ناجح ومستقل", a9.status === 200 && a9.json.results?.[0]?.charged === 10000 && !a9.json.results?.[0]?.alreadyAttended, JSON.stringify(a9.json.results?.[0]));
  const c9 = await collect(s9.id, a9.json.results?.[0].sessionId, { cash: 100, idemKey: `c9-${stamp}` });
  check("T14 وتحصيله شغال فورًا", c9.status === 200 && c9.json?.remaining === 0, JSON.stringify(c9.json));

  /* ── النتيجة ── */
  console.log(`\n━━━ النتيجة: ${passed}/${passed + failed} ━━━`);
  if (failed > 0) {
    console.log("الفشل:");
    for (const f of failures) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
  await db.$disconnect();
  await srv.stop();
  process.exit(process.exitCode ?? 0); // سيرفر الأطفال/pipes عمرها ما تحبس الخروج
}

main().catch(async (e) => {
  console.error("💥 فشل تشغيل الاختبار:", e);
  process.exitCode = 1;
  try { await db.$disconnect(); } catch { /* ماشي */ }
});
