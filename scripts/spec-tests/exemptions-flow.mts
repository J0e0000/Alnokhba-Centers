/**
 * اختبارات تكامل الإعفاءات والخصومات — Master Prompt §8.5 + §9.
 * ------------------------------------------------------------
 * الصلاحيات (403 لغير المدير) + التحقق من المدخلات + الخصم الفعلي بعد الإعفاء
 * (رصد فردي/جماعي) + مطابقة النطاق (GROUP/SUBJECT/ALL) + نوافذ السريان
 * + الإلغاء الناعم + سجل التدقيق + سبب الفرق في قفل الصندوق + عزل السنترات.
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/exemptions-flow.mts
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

async function call(path: string, opts: { as?: string | null; method?: string; body?: unknown } = {}): Promise<Response> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const t = opts.as === undefined ? tokens.mgr : opts.as ? tokens[opts.as] : null;
  if (t) h["cookie"] = `nokhba_session=${t}`;
  return fetch(`${baseUrl}${path}`, { method: opts.method ?? "GET", headers: h, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" })
  .format(new Date(Date.now() + 24 * 3600_000));

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  /* ─── بذر ─── */
  const centerA = await db.center.create({ data: { name: "سنتر إعفاءات أ", slug: `ex-a-${Date.now()}` } });
  const centerB = await db.center.create({ data: { name: "سنتر إعفاءات ب", slug: `ex-b-${Date.now()}` } });
  const stamp = Date.now();
  const mgrA = await db.user.create({ data: { username: `ex-mgr-${stamp}`, passwordHash: "x", name: "مدير أ", role: "MANAGER", centerId: centerA.id, isActive: true } });
  const recA = await db.user.create({ data: { username: `ex-rec-${stamp}`, passwordHash: "x", name: "استقبال", role: "RECEPTIONIST", centerId: centerA.id, isActive: true } });
  const mgrB = await db.user.create({ data: { username: `ex-mgrb-${stamp}`, passwordHash: "x", name: "مدير ب", role: "MANAGER", centerId: centerB.id, isActive: true } });
  for (const [u, k] of [[mgrA, "mgr"], [recA, "rec"], [mgrB, "mgrB"]] as const) {
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[k] = token;
  }
  const grade = await db.grade.create({ data: { centerId: centerA.id, name: "تالتة ثانوي" } });
  const subject = await db.subject.create({ data: { centerId: centerA.id, name: `رياضيات-${stamp}` } });
  const teacher = await db.teacher.create({ data: { centerId: centerA.id, name: "مدرس الرياضيات", loginCode: String(100000 + stamp % 100000) } });
  const group = await db.group.create({
    data: { centerId: centerA.id, name: `مجموعة رياضيات-${stamp}`, gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 5000, teacherPercent: 50, isActive: true },
  });
  const otherGroup = await db.group.create({
    data: { centerId: centerA.id, name: `مجموعة تانية-${stamp}`, gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 5000, teacherPercent: 50, isActive: true },
  });

  let studentSeq = 90001;
  const mkStudent = async (name: string, groupIds: string[]) => {
    const st = await db.student.create({
      data: { centerId: centerA.id, code: String(studentSeq++), name, qrToken: randomBytes(24).toString("hex"), status: "ACTIVE",
        registrations: { create: groupIds.map((gid) => ({ groupId: gid, status: "ACTIVE", registeredBy: mgrA.id })) } },
    });
    return st;
  };
  const openSession = async (groupId: string) =>
    db.sessionInstance.create({
      data: { centerId: centerA.id, groupId, date: today, startTime: "10:00", endTime: "11:30", price: 5000, teacherPercent: 50, status: "OPEN", studentSource: "ROSTER", openedBy: mgrA.id },
    });

  /* ─── 1) الصلاحيات ─── */
  console.log("\n━━━ 1) الصلاحيات — المدير بس ━━━");
  const s0 = await mkStudent("طالب صلاحيات", [group.id]);
  const rec403 = await call("/api/exemptions", { as: "rec", method: "POST", body: { studentId: s0.id, kind: "PERCENT", value: 50, reason: "x" } });
  check("موظف استقبال → 403", rec403.status === 403);
  const get403 = await call("/api/exemptions", { as: "rec" });
  check("قراءة القايمة للموظف → 403 (بيانات مالية)", get403.status === 403);

  /* ─── 2) التحقق من المدخلات ─── */
  console.log("\n━━━ 2) التحقق من المدخلات ━━━");
  const noReason = await call("/api/exemptions", { method: "POST", body: { studentId: s0.id, kind: "PERCENT", value: 50, reason: "" } });
  check("من غير سبب → 400", noReason.status === 400);
  const badPct = await call("/api/exemptions", { method: "POST", body: { studentId: s0.id, kind: "PERCENT", value: 150, reason: "غلط" } });
  check("نسبة >100 → 400", badPct.status === 400);
  const badGroup = await call("/api/exemptions", { method: "POST", body: { studentId: s0.id, scope: "GROUP", groupId: "nope", kind: "PERCENT", value: 50, reason: "غلط" } });
  check("مجموعة مش موجودة → 400", badGroup.status === 400);
  const badStudent = await call("/api/exemptions", { method: "POST", body: { studentId: "nope", kind: "PERCENT", value: 50, reason: "غلط" } });
  check("طالب مش موجود → 404", badStudent.status === 404);

  /* ─── 3) الخصم بعد الإعفاء — رصد فردي ─── */
  console.log("\n━━━ 3) رصد فردي: إعفاء 50% على سعر 50 ج ━━━");
  const s1 = await mkStudent("طالب إعفاء نسبة", [group.id]);
  const cr1 = await call("/api/exemptions", { method: "POST", body: { studentId: s1.id, scope: "ALL", kind: "PERCENT", value: 50, reason: "حالة اجتماعية" } });
  check("إنشاء إعفاء → 201", cr1.status === 201);
  const sess1 = await openSession(group.id);
  const mark1 = await call("/api/attendance/mark", { method: "POST", body: { sessionId: sess1.id, studentId: s1.id, status: "PRESENT" } });
  check("رصد الحضور → 200", mark1.status === 200);
  const att1 = await db.attendance.findFirstOrThrow({ where: { sessionId: sess1.id, studentId: s1.id } });
  check("المحصل فعليًا = 25 ج (بعد إعفاء 50%)", att1.charged === 2500, `charged=${att1.charged}`);
  const txn1 = await db.studentTransaction.findFirstOrThrow({ where: { sessionId: sess1.id, studentId: s1.id, type: "CHARGE" } });
  check("قيد الخصم = −2500 قرش", txn1.amount === -2500, `amount=${txn1.amount}`);
  check("سبب القيد بيوضح الإعفاء", (txn1.reason ?? "").includes("إعفاء") && (txn1.reason ?? "").includes("حالة اجتماعية"), txn1.reason ?? "");

  /* ─── 4) رصد جماعي: إعفاء ثابت 10 ج + طالب من غير إعفاء ─── */
  console.log("\n━━━ 4) رصد جماعي (bulk) ━━━");
  const s2 = await mkStudent("طالب إعفاء ثابت", [group.id]);
  const s3 = await mkStudent("طالب عادي", [group.id]);
  await call("/api/exemptions", { method: "POST", body: { studentId: s2.id, scope: "ALL", kind: "FIXED", value: 1000, reason: "كامل الدفعة دافعة" } });
  const sess2 = await openSession(group.id);
  const mark2 = await call("/api/attendance/mark", { method: "POST", body: { sessionId: sess2.id, bulk: true } });
  check("التحضير الجماعي → 200", mark2.status === 200);
  const att2 = await db.attendance.findFirstOrThrow({ where: { sessionId: sess2.id, studentId: s2.id } });
  const att3 = await db.attendance.findFirstOrThrow({ where: { sessionId: sess2.id, studentId: s3.id } });
  check("الإعفاء الثابت: 50 − 10 = 40 ج", att2.charged === 4000, `charged=${att2.charged}`);
  check("من غير إعفاء: السعر كامل 50 ج", att3.charged === 5000, `charged=${att3.charged}`);

  /* ─── 5) مطابقة النطاق والنوافذ ─── */
  console.log("\n━━━ 5) النطاق ونافذة السريان ━━━");
  const s4 = await mkStudent("طالب إعفاء مجموعة تانية", [group.id, otherGroup.id]);
  await call("/api/exemptions", { method: "POST", body: { studentId: s4.id, scope: "GROUP", groupId: otherGroup.id, kind: "PERCENT", value: 100, reason: "إعفاء المجموعة التانية بس" } });
  const sess3 = await openSession(group.id);
  await call("/api/attendance/mark", { method: "POST", body: { sessionId: sess3.id, studentId: s4.id, status: "PRESENT" } });
  const att4 = await db.attendance.findFirstOrThrow({ where: { sessionId: sess3.id, studentId: s4.id } });
  check("إعفاء مجموعة تانية ما انطبقش هنا (سعر كامل)", att4.charged === 5000, `charged=${att4.charged}`);

  const s5 = await mkStudent("طالب إعفاء مستقبلي", [group.id]);
  await call("/api/exemptions", { method: "POST", body: { studentId: s5.id, scope: "ALL", kind: "PERCENT", value: 100, startsOn: tomorrow, reason: "إعفاء الشهر الجاي" } });
  const sess4 = await openSession(group.id);
  await call("/api/attendance/mark", { method: "POST", body: { sessionId: sess4.id, studentId: s5.id, status: "PRESENT" } });
  const att5 = await db.attendance.findFirstOrThrow({ where: { sessionId: sess4.id, studentId: s5.id } });
  check("نافذة تبدأ بكرة → النهاردة سعر كامل", att5.charged === 5000, `charged=${att5.charged}`);

  const s6 = await mkStudent("طالب إعفاء SUBJECT", [group.id]);
  await call("/api/exemptions", { method: "POST", body: { studentId: s6.id, scope: "SUBJECT", subjectId: subject.id, kind: "PERCENT", value: 40, reason: "متفوق في المادة" } });
  const sess5 = await openSession(group.id);
  await call("/api/attendance/mark", { method: "POST", body: { sessionId: sess5.id, studentId: s6.id, status: "PRESENT" } });
  const att6 = await db.attendance.findFirstOrThrow({ where: { sessionId: sess5.id, studentId: s6.id } });
  check("إعفاء SUBJECT: 50 × 60% = 30 ج", att6.charged === 3000, `charged=${att6.charged}`);

  /* ─── 6) الإلغاء الناعم + التدقيق ─── */
  console.log("\n━━━ 6) الإلغاء والتدقيق ━━━");
  const list = await call("/api/exemptions", { method: "GET" });
  const jList = (await list.json()) as { exemptions: { id: string; status: string; student: { id: string } }[] };
  const s1Ex = jList.exemptions.find((e) => e.student.id === s1.id)!;
  const noWhy = await call("/api/exemptions", { method: "PATCH", body: { id: s1Ex.id, action: "revoke", reason: "" } });
  check("إلغاء من غير سبب → 400", noWhy.status === 400);
  const rev = await call("/api/exemptions", { method: "PATCH", body: { id: s1Ex.id, action: "revoke", reason: "الوضع تحسن" } });
  check("إلغاء بسبب → 200", rev.status === 200);
  const revokedRow = await db.exemption.findUniqueOrThrow({ where: { id: s1Ex.id } });
  check("السجل بقى REVOKED (مش اتمسح)", revokedRow.status === "REVOKED" && revokedRow.revokedBy === mgrA.id);
  const sess6 = await openSession(group.id);
  await call("/api/attendance/mark", { method: "POST", body: { sessionId: sess6.id, studentId: s1.id, status: "PRESENT" } });
  const att7 = await db.attendance.findFirstOrThrow({ where: { sessionId: sess6.id, studentId: s1.id } });
  check("بعد الإلغاء: السعر كامل تاني", att7.charged === 5000, `charged=${att7.charged}`);
  const audits = await db.auditLog.findMany({ where: { entity: "EXEMPTION" } });
  check("تدقيق إنشاء + إلغاء موجود", audits.filter((a) => a.action === "إنشاء إعفاء").length >= 1 && audits.filter((a) => a.action === "إلغاء إعفاء").length >= 1);

  /* ─── 7) عزل السنترات ─── */
  console.log("\n━━━ 7) عزل السنترات ━━━");
  const listB = await call("/api/exemptions", { as: "mgrB", method: "GET" });
  const jB = (await listB.json()) as { exemptions: unknown[] };
  check("مدير سنتر B مش شايف إعفاءات A", listB.status === 200 && jB.exemptions.length === 0);
  const crossRevoke = await call("/api/exemptions", { as: "mgrB", method: "PATCH", body: { id: s1Ex.id, action: "revoke", reason: "محاولة عابرة" } });
  check("إلغاء عابر للسنترات → 404", crossRevoke.status === 404);

  /* ─── 8) سبب الفرق في قفل الصندوق (spec §9) ─── */
  console.log("\n━━━ 8) قفل الصندوق: الفرق لازم له سبب ━━━");
  await call("/api/accounting", { method: "POST", body: { action: "open-day", openingCash: 0 } });
  const closeNoReason = await call("/api/accounting", { method: "POST", body: { action: "close-day", countedCash: 100 } });
  check("فرق من غير سبب → 400", closeNoReason.status === 400);
  const closeOk = await call("/api/accounting", { method: "POST", body: { action: "close-day", countedCash: 100, reason: "خصم مصروف نثريات" } });
  const jClose = (await closeOk.json()) as { counted: number; expected: number; difference: number };
  check("فرق بسبب → 200 والفرق محسوب", closeOk.status === 200 && typeof jClose.difference === "number");

  /* ─── الخلاصة ─── */
  console.log(`\n━━━ النتيجة: ${passed}/${passed + failed} ━━━`);
  if (failures.length) console.log("الفاشل:\n" + failures.map((f) => "  - " + f).join("\n"));
  await db.$disconnect();
  await srv.stop();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("فشل التشغيل:", e);
  try { await db.$disconnect(); await srv?.stop(); } catch { /* noop */ }
  process.exit(1);
});
