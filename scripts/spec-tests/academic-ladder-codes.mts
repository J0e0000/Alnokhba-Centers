/**
 * اختبارات brief الإنتاج A1+A2+C+D — مستوى الداتابيز (tsx + قاعدة محلية)
 * ------------------------------------------------------------
 * شروط التشغيل: سكريبت بذر السنتر اشتغل قبلها:
 *   npx tsx scripts/seed-teachers-center.ts --confirm
 * يغطي:
 *   A1: السلّم الكامل (3 مراحل/12 صف/أكواد صف من رقمين) + التفرد
 *   A2: كود الطالب STAGE_GRADE_5 (5 خانات، تسلسلي، توسيع فوق 999)
 *       + checksum أن الأكواد الحية ما بتتلمس
 *   C:  loadTeacherTimes — شيبس مواعيد حقيقية من الجدول الحي
 *   D:  توكن دخول البورتال — 15 دقيقة/استخدام واحد/قفل ذري
 */
import path from "node:path";
import Module from "node:module";
import { fileURLToPath } from "node:url";
import { db } from "../../src/lib/db";
import { EGYPT_LADDER, gradeCodeFor, EGYPT_SUBJECTS } from "../../src/lib/academic-ladder";

// اختبار خارج Next (tsx/CJS): libs السيرفر بتبدأ بـimport "server-only"
// اللي بيرمي خارج RSC — بنحوّله لوحدة فاضية قبل أي استيراد ديناميكي.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const M = Module as unknown as {
  _resolveFilename: (request: string, ...rest: unknown[]) => string;
};
const origResolve = M._resolveFilename;
M._resolveFilename = function (request: string, ...rest: unknown[]) {
  if (request === "server-only") return path.join(HERE, "stubs", "server-only-stub.js");
  return origResolve.call(this, request, ...rest);
};
const { generateStudentCodeInTx } = await import("../../src/lib/student-codes");
const { loadTeacherTimes } = await import("../../src/lib/center-site");

const results: [string, string, boolean][] = [];
function check(name: string, ok: boolean, note = "") {
  results.push([name, ok ? "PASS" : "FAIL", note]);
  console.log(`[${ok ? "PASS" : "FAIL"}] ${name}${note ? ` — ${note}` : ""}`);
}

async function main() {
  const center = await db.center.findUnique({ where: { slug: "teachers-center" } });
  if (!center) throw new Error("سنتر التجربة مش موجود — شغّل scripts/seed-teachers-center.ts --confirm الأول");
  const CID = center.id;

  // تنظيف مخلفات أي تشغيل سابق وقع قبل التنضيف النهائي — الاختبار قابل لإعادة التشغيل
  await db.portalEntryToken.deleteMany({ where: { centerId: CID } });
  await db.scheduleSlot.deleteMany({ where: { centerId: CID } });
  await db.student.deleteMany({ where: { centerId: CID, OR: [{ code: { startsWith: "21" } }, { code: "99999" }, { code: "650123" }] } });
  await db.group.deleteMany({ where: { centerId: CID } });
  await db.teacher.deleteMany({ where: { centerId: CID } });

  // ===== A1: السلّم =====
  const stages = await db.stage.findMany({ where: { centerId: CID }, orderBy: { order: "asc" } });
  check("A1: 3 مراحل بالترتيب الابتدائي/إعدادي/ثانوي",
    stages.length === 3 && stages.map((s) => s.name).join(",") === "ابتدائي,إعدادي,ثانوي");
  check("A1: كود المرحلة = 1/2/3", stages.every((s) => s.code === String(s.order)));

  const grades = await db.grade.findMany({ where: { centerId: CID }, orderBy: { order: "asc" } });
  const wantCodes = EGYPT_LADDER.flatMap((s) => s.grades.map((_, i) => gradeCodeFor(s.code, i)));
  check("A1: 12 صف بكودين صحيحين 11..33 بالترتيب",
    grades.length === 12 && grades.map((g) => g.code).join(",") === wantCodes.join(","));
  check("A1: كل الصف مربوط بمرحلة فعلية (stageRef)",
    grades.every((g) => !!g.stageId && stages.some((s) => s.id === g.stageId)));
  const subjects = await db.subject.findMany({ where: { centerId: CID } });
  check("A1: قايمة المواد القياسية مع fromGradeOrder",
    subjects.length >= EGYPT_SUBJECTS.length && subjects.every((s) => s.fromGradeOrder === null || s.fromGradeOrder >= 1));

  // ===== A2: كود الطالب =====
  const grade21 = grades.find((g) => g.code === "21")!;
  const legacy = await db.student.create({
    data: { centerId: CID, name: "طالب كروت مطبوعة (legacy)", code: "650123", qrToken: `t-legacy-${Math.random()}` },
    select: { id: true, code: true },
  });
  const before = await db.student.findMany({ where: { centerId: CID }, select: { code: true } });

  const mk = async (name: string) => {
    return db.$transaction(async (tx) => {
      const gen = await generateStudentCodeInTx(tx, CID, grade21.id, { hierarchical: true });
      return tx.student.create({
        data: { centerId: CID, name, code: gen.code, qrToken: `t-${Math.random()}`, gradeId: grade21.id },
        select: { code: true },
      });
    }, { timeout: 20000 });
  };
  // العدّاد بيزيد للأمام فقط (سلوك التصميم) — نصفّره قبل الفحص عشان التوقعات تثبت
  await db.gradeCodeCounter.upsert({
    where: { gradeId: grade21.id },
    update: { next: 1 },
    create: { centerId: CID, gradeId: grade21.id, next: 1 },
  });
  const s1 = await mk("طالب كود ١");
  const s2 = await mk("طالب كود ٢");
  check("A2: أول طالب في الأول الإعدادي = 21 + 001 (5 خانات)", s1.code === "21001", s1.code);
  check("A2: التسلسلي بيزيد (21002)", s2.code === "21002", s2.code);

  // التوسيع فوق 999: العدّاد لـ999 → الكود التالي 21999، وبعده 211000 (6 خانات) — التسجيل ما بيفشلش
  await db.gradeCodeCounter.upsert({
    where: { gradeId: grade21.id },
    update: { next: 999 },
    create: { centerId: CID, gradeId: grade21.id, next: 999 },
  });
  const s999 = await mk("طالب ٩٩٩");
  const s1000 = await mk("طالب ١٠٠٠");
  check("A2: الطالب 999 = 21999 (آخر 5 خانات)", s999.code === "21999", s999.code);
  check("A2: الطالب 1000 = 211000 (توسيع تلقائي 6 خانات ومفيش فشل)", s1000.code === "211000", s1000.code);

  const after = await db.student.findMany({ where: { centerId: CID }, select: { code: true } });
  const afterSet = new Set(after.map((r) => r.code));
  check("A2: الأكواد اللي كانت موجودة قبل الاختبار متلمستش",
    before.every((r) => afterSet.has(r.code)) && afterSet.has("650123"), `legacy=${legacy.code}`);
  const uniq = new Set(after.map((r) => r.code));
  check("A2: التفرد مضمون عبر الأكواد القديمة والجديدة", uniq.size === after.length, `${after.length} طالب`);

  // ===== C: مواعيد المدرسين =====
  const teacher = await db.teacher.create({
    data: { centerId: CID, name: "أ. تجربة الكيمياء", isActive: true },
  });
  // مدرس حقيقي تاني من غير أي مجموعات — لازم يرجع بمصفوفة فاضية (fallback)
  await db.teacher.create({ data: { centerId: CID, name: "أ. مدرس بدون مواعيد", isActive: true } });
  const chem = subjects.find((s) => s.name === "كيمياء")!;
  const group = await db.group.create({
    data: { centerId: CID, name: "ج١", gradeId: grade21.id, subjectId: chem.id, teacherId: teacher.id, sessionPrice: 5000 },
  });
  await db.scheduleSlot.create({
    data: { centerId: CID, dayOfWeek: 6, startTime: "15:00", endTime: "16:30", groupId: group.id, isActive: true },
  });
  const times = await loadTeacherTimes(CID, ["أ. تجربة الكيمياء", "أ. مدرس بدون مواعيد", "أ. مش موجود في الجدول"]);
  const chips = times["أ. تجربة الكيمياء"];
  check("C: المواعيد بتطلع من الجدول الحي (السبت 15:00، الصف، المادة)",
    Array.isArray(chips) && chips.length === 1 && chips[0].day === 6 && chips[0].start === "15:00" && chips[0].grade === grade21.name && chips[0].subject === "كيمياء",
    JSON.stringify(chips));
  check("C: المدرس الحقيقي من غير مواعيد = مصفوفة فاضية (fallback «هتتأكد من الاستقبال»)",
    Array.isArray(times["أ. مدرس بدون مواعيد"]) && times["أ. مدرس بدون مواعيد"].length === 0);
  check("C: الاسم اللي مش مدرس حقيقي = مش موجود في الرد", !("أ. مش موجود في الجدول" in times));
  const payload = JSON.stringify(times);
  check("C: الحمولة العامة نضيفة (صفر تليفونات/أسعار)", !payload.includes("0") || (!payload.includes("phone") && !payload.includes("price") && !payload.includes("wa.me")));

  // ===== D: توكن دخول البورتال =====
  const entryStudent = await db.student.create({
    data: { centerId: CID, name: "طالب البورتال", code: "99999", qrToken: `t-entry-${Math.random()}` },
    select: { id: true, code: true },
  });
  const { randomBytes } = await import("crypto");
  const token = randomBytes(24).toString("hex");
  await db.portalEntryToken.create({
    data: { token, studentId: entryStudent.id, centerId: CID, expiresAt: new Date(Date.now() + 15 * 60 * 1000) },
  });
  // القفل الذري (نفس منطق /api/portal/entry): أول تحديث يكسب، والتاني صفر صفوف
  const won1 = await db.portalEntryToken.updateMany({
    where: { token, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  const won2 = await db.portalEntryToken.updateMany({
    where: { token, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  check("D: التوكن بيشتغل مرة واحدة بالظبط (قفل ذري)", won1.count === 1 && won2.count === 0);
  const expired = await db.portalEntryToken.updateMany({
    where: { token: "expired-x", usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  check("D: توكن منتهي/مش موجود بيرفض", expired.count === 0);
  check("D: التوكن opaque بدون أي PII", !token.includes(entryStudent.code) && token.length === 48);

  // ===== تنظيف بيانات الاختبار (السنتر التجريبي المحلي بس) =====
  await db.portalEntryToken.deleteMany({ where: { centerId: CID } });
  await db.scheduleSlot.deleteMany({ where: { centerId: CID } });
  await db.student.deleteMany({ where: { centerId: CID, OR: [{ code: { startsWith: "21" } }, { code: "99999" }] } });
  await db.group.deleteMany({ where: { centerId: CID } });
  await db.teacher.deleteMany({ where: { centerId: CID } });

  const fails = results.filter(([, st]) => st === "FAIL").length;
  console.log(`\n=== ${results.length - fails}/${results.length} PASS${fails ? ` — ${fails} FAIL` : " ✓"} ===`);
  process.exit(fails ? 1 : 0);
}

main()
  .catch((e) => {
    console.error("✗ الاختبار وقع:", e);
    process.exit(1);
  });
