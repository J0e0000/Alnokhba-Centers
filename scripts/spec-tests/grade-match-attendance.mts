/**
 * اختبارات حضور بمطابقة المرحلة + الفتح التلقائي + الدفع على المحفظة
 * -----------------------------------------------------------------
 * قرار منتج 2026-11-19 (طلب صاحب السنتر):
 *  G1) الطالب مش مسجل في المجموعة بس مرحلته هي دي (الشعبة عمليًا عربي/لغات صف منفصل)
 *      → المسح يوجّه له الحصة (GREEN + gradeMatch) والتسجيل بيسجّله في المجموعة تلقائيًا.
 *  G2) الفتح التلقائي مرحلة 2: مفيش حصة مفتوحة لمجموعاته المسجلة (أو مش مسجل أصلًا)
 *      → حصة مجموعة نفس مرحلته بتتفتح لوحدها — الموظف مش محتاج يفتحها يدوي.
 *  G3) مرحلة مختلفة / من غير مرحلة → لسه مرفوض برسالة واضحة (مفيش تجاوز).
 *  G4) الصلاحيات: موظف من غير «تسجيل طلاب» → 403.
 *  G5) زرار الدفع على المحفظة: كاش فوق المستحق → الزيادة ADJUSTMENT شحن محفظة.
 *  G6) ريجريشن: الطالب المسجل زي ما هو (registered / رسالة أصلية).
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/grade-match-attendance.mts
 * (بعد instant-pay-flow.mts — السكويتات بتشتغل بالترتيب مش بالتوازي على نفس .next)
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
  const t = opts.as === undefined ? tokens.mgr : opts.as ? tokens[opts.as] : null;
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

const scan = (code: string, extra: Record<string, unknown> = {}) => call("/api/attendance/scan", { method: "POST", body: { query: code, autoRoute: true, ...extra } });
const mark = (studentId: string, sessionId: string, as?: string) => call("/api/attendance/mark", { as, method: "POST", body: { studentId, sessionId, status: "PRESENT", method: "MANUAL" } });

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  /* ─────────────── بذر مركز الاختبار ─────────────── */
  const center = await db.center.create({ data: { name: "سنتر مطابقة المرحلة", slug: `gm-${stamp}` } });
  const mgr = await db.user.create({ data: { username: `gm-mgr-${stamp}`, passwordHash: "x", name: "مدير", role: "MANAGER", centerId: center.id, isActive: true } });
  const recNo = await db.user.create({ data: { username: `gm-rec-${stamp}`, passwordHash: "x", name: "موظف بلا صلاحية", role: "RECEPTIONIST", centerId: center.id, isActive: true, canAddStudents: false } });
  for (const [u, k] of [[mgr, "mgr"], [recNo, "recNo"]] as const) {
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[k] = token;
  }

  const gradeAr = await db.grade.create({ data: { centerId: center.id, name: "تالتة ثانوي عربي", order: 12 } });
  const gradeLng = await db.grade.create({ data: { centerId: center.id, name: "تالتة ثانوي لغات", order: 13 } });
  const subject = await db.subject.create({ data: { centerId: center.id, name: "فيزياء" } });
  const tch = await db.teacher.create({ data: { centerId: center.id, name: "أ. فيزياء" } });
  const g = await db.group.create({ data: { centerId: center.id, name: "م1", gradeId: gradeAr.id, subjectId: subject.id, teacherId: tch.id, sessionPrice: 10000, teacherPercent: 50 } });

  const nowMin = cairoNowMin();
  const startMin = nowMin + 120 < 1440 ? nowMin + 120 : nowMin - 60;
  await db.scheduleSlot.create({
    data: { centerId: center.id, dayOfWeek: new Date(`${today}T12:00:00Z`).getUTCDay(), startTime: hhmm(startMin), endTime: hhmm(startMin + 180), groupId: g.id },
  });

  const mk = async (name: string, gradeId: string | null, enroll = false) => {
    const st = await db.student.create({
      data: { centerId: center.id, code: String(41000 + Math.floor(Math.random() * 9999)), qrToken: `qr-${stamp}-${name}-${randomBytes(4).toString("hex")}`, name, gradeId },
    });
    if (enroll) await db.studentGroup.create({ data: { studentId: st.id, groupId: g.id } });
    return st;
  };
  const sEnrolled = await mk("طارق مسجل", gradeAr.id, true);      // G6 ريجريشن
  const sMatch = await mk("حسن مطابقة", gradeAr.id);              // G1: نفس المرحلة من غير تسجيل
  const sWrong = await mk("سعيد مرحلة تانية", gradeLng.id);       // G3: مرحلة مختلفة
  const sNoGrade = await mk("منير بلا مرحلة", null);              // G3: من غير مرحلة
  const sMatch2 = await mk("كريم مطابقة تاني", gradeAr.id);       // G1 عبر sessionId صريح
  const sMatch3 = await mk("مجدي للصلاحية", gradeAr.id);          // G4: 403

  /* ── G2+G1) الفتح التلقائي مرحلة 2 + التوجيه بمطابقة المرحلة ── */
  console.log("\n━━━ G1+G2) مسح طالب نفس المرحلة من غير تسجيل → فتح تلقائي + توجيه ━━━");
  const sc1 = await scan(sMatch.code);
  const j1 = sc1.json;
  check("G2 الحصة اتفتحت لوحدها (autoOpened)", sc1.status === 200 && j1?.autoOpened?.length === 1 && j1.autoOpened[0].groupName === "م1", JSON.stringify(j1?.autoOpened));
  check("G1 التوجيه: GREEN + UNIQUE + جلسة محددة", j1?.status === "GREEN" && j1?.route === "UNIQUE" && !!j1?.session?.id, JSON.stringify({ status: j1?.status, route: j1?.route }));
  check("G1 gradeMatch=true والمسجل=false", j1?.gradeMatch === true && j1?.registered === false, JSON.stringify({ gm: j1?.gradeMatch, reg: j1?.registered }));
  check("G1 رسالة التطابق ظاهرة", String(j1?.message ?? "").includes("مرحلته متطابقة"), j1?.message);
  check("G1 المستحق محسوب بسعر المجموعة (100 ج)", j1?.amountDue === 10000, `due=${j1?.amountDue}`);

  console.log("\n━━━ G1) mark بيسجّله في المجموعة تلقائيًا ويحضّره ━━━");
  const mk1 = await mark(sMatch.id, j1.session.id);
  check("G1 الحضور اتسجل وتحميل 100 ج", mk1.status === 200 && mk1.json?.charged === 10000, JSON.stringify(mk1.json));
  const reg1 = await db.studentGroup.findFirst({ where: { studentId: sMatch.id, groupId: g.id, status: "ACTIVE" } });
  check("G1 الطالب اتسجل في المجموعة تلقائيًا (ACTIVE)", !!reg1, JSON.stringify(reg1));
  const bal1 = (await db.studentTransaction.aggregate({ where: { studentId: sMatch.id }, _sum: { amount: true } }))._sum.amount ?? 0;
  check("G1 الرصيد −100 بعد التحميل", bal1 === -10000, `bal=${bal1}`);
  const sc1b = await scan(sMatch.code);
  check("G1 إعادة المسح = متسجل من قبل (بدون ازدواج)", sc1b.json?.alreadyAttended === true, JSON.stringify(sc1b.json?.alreadyAttended));

  /* ── G3) مرحلة مختلفة / بلا مرحلة → لسه مرفوض ── */
  console.log("\n━━━ G3) مرحلة مختلفة أو بلا مرحلة → مرفوض برسالة واضحة ━━━");
  const scW = await scan(sWrong.code);
  check("G3 مرحلة تانية: NONE_TODAY برسالة الأصل", scW.json?.autoHint?.kind === "NONE_TODAY" && String(scW.json.autoHint.message).includes("مش مسجل في أي مجموعة"), JSON.stringify(scW.json?.autoHint));
  const mkW = await mark(sWrong.id, j1.session.id);
  check("G3 mark مرحلة تانية → 409", mkW.status === 409, `${mkW.status} ${JSON.stringify(mkW.json)}`);
  const scN = await scan(sNoGrade.code);
  check("G3 بلا مرحلة: NONE_TODAY", scN.json?.autoHint?.kind === "NONE_TODAY", JSON.stringify(scN.json?.autoHint));
  const mkN = await mark(sNoGrade.id, j1.session.id);
  check("G3 mark بلا مرحلة → 409", mkN.status === 409, `${mkN.status}`);

  /* ── G1b) مطابقة عبر جلسة صريحة (الكارت اليدوي: اختار حصة من فوق) ── */
  console.log("\n━━━ G1b) جلسة صريحة + مطابقة مرحلة → GREEN والتسجيل التلقائي ━━━");
  const g2 = await db.group.create({ data: { centerId: center.id, name: "م2", gradeId: gradeAr.id, subjectId: subject.id, teacherId: tch.id, sessionPrice: 12000, teacherPercent: 50 } });
  const sess2 = await db.sessionInstance.create({
    data: { centerId: center.id, groupId: g2.id, date: today, startTime: hhmm(startMin), endTime: hhmm(startMin + 120), price: 12000, teacherPercent: 50, studentSource: "ROSTER", status: "OPEN", openedBy: mgr.id },
  });
  const sc2 = await scan(sMatch2.code, { autoRoute: false, sessionId: sess2.id });
  check("G1b GREEN + gradeMatch + سعر م2 (120 ج)", sc2.json?.status === "GREEN" && sc2.json?.gradeMatch === true && sc2.json?.price === 12000, JSON.stringify({ s: sc2.json?.status, gm: sc2.json?.gradeMatch, p: sc2.json?.price }));
  const mk2 = await mark(sMatch2.id, sess2.id);
  check("G1b الحضور اتسجل في م2", mk2.status === 200 && mk2.json?.charged === 12000, JSON.stringify(mk2.json));
  const reg2 = await db.studentGroup.findFirst({ where: { studentId: sMatch2.id, groupId: g2.id, status: "ACTIVE" } });
  check("G1b التسجيل التلقائي في م2", !!reg2, JSON.stringify(reg2));

  /* ── G4) صلاحيات: موظف بلا «تسجيل طلاب» → 403 ── */
  console.log("\n━━━ G4) موظف من غير صلاحية تسجيل الطلاب → 403 ━━━");
  const mk3 = await mark(sMatch3.id, j1.session.id, "recNo");
  check("G4 mark بمطابقة المرحلة بلا صلاحية → 403", mk3.status === 403 && String(mk3.json?.error ?? "").includes("صلاحية"), `${mk3.status} ${JSON.stringify(mk3.json)}`);
  const reg3 = await db.studentGroup.findFirst({ where: { studentId: sMatch3.id } });
  check("G4 مفيش تسجيل حصل فعلًا", !reg3, JSON.stringify(reg3));

  /* ── G5) زرار الدفع على المحفظة: كاش فوق المستحق → شحن محفظة ── */
  console.log("\n━━━ G5) الدفع على المحفظة (كاش 150 → مستحق 100 + شحن 50) ━━━");
  const col = await call("/api/reception/collect", { method: "POST", body: { studentId: sMatch.id, sessionId: j1.session.id, cash: 150, addSurplusToWallet: true, idemKey: `gm-dep-${stamp}` } });
  check("G5 surplusToWallet=50", col.status === 200 && col.json?.surplusToWallet === 5000, JSON.stringify({ s: col.json?.surplusToWallet, sup: col.json?.surplus }));
  const adj = await db.studentTransaction.findFirst({ where: { studentId: sMatch.id, type: "ADJUSTMENT", amount: 5000 } });
  check("G5 قيد ADJUSTMENT شحن محفظة اتسجل", !!adj, JSON.stringify(adj));
  const balF = (await db.studentTransaction.aggregate({ where: { studentId: sMatch.id }, _sum: { amount: true } }))._sum.amount ?? 0;
  check("G5 الرصيد النهائي = −100 تحميل +150 كاش = 50 محفظة", balF === 5000, `bal=${balF}`);

  /* ── G6) ريجريشن: الطالب المسجل الأصلي زي ما هو ── */
  console.log("\n━━━ G6) ريجريشن: الطالب المسجل — قايمة المرشحين + الجلسة الصريحة ━━━");
  const scE = await scan(sEnrolled.code, { autoRoute: true });
  // عند النقطة دي فيه حصتين مفتوحتين من نفس مرحلته (م1 اتفتحت في G1 + م2 في G1b)
  // → MULTIPLE بقائمة مرشحين، والمرشح المسجل لازم يتعلّم registered:true
  const cM1 = scE.json?.candidates?.find((c: any) => c.groupName === "م1");
  const cM2 = scE.json?.candidates?.find((c: any) => c.groupName === "م2");
  check("G6a MULTIPLE: مرشح م1 المسجل registered=true", scE.json?.status === "GREEN" && cM1?.registered === true, JSON.stringify(scE.json?.candidates));
  check("G6a مرشح م2 (نفس المرحلة من غير تسجيل) موجود registered=false", !!cM2 && cM2.registered === false, JSON.stringify(cM2));
  const scE2 = await scan(sEnrolled.code, { autoRoute: false, sessionId: j1.session.id });
  check("G6b جلسة صريحة: registered + رسالة أصلية", scE2.json?.registered === true && scE2.json?.message === "الطالب مسجل في المجموعة دي", JSON.stringify({ reg: scE2.json?.registered, msg: scE2.json?.message }));

  console.log(`\n━━━ النتيجة: ${passed} PASS / ${failed} FAIL ━━━`);
  if (failures.length) { console.log(failures.map((f) => `  ✗ ${f}`).join("\n")); process.exitCode = 1; }
  await db.$disconnect();
  await srv.stop();
}

main().catch(async (e) => { console.error("انفجر:", e); try { await srv?.stop(); } catch { /* ignore */ } process.exit(1); });
