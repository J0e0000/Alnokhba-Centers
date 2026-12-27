/**
 * اختبارات Batch 2 — النموذج المترابط (brief §8 على سيرفر standalone معزول)
 * ------------------------------------------------------------
 *  1) إضافة سنتر بالمنهج الكامل من API الأدمن (أرقام البريف بالظبط)
 *  2) نطاق المدرس: زوج صحيح يتحفظ، «فيزياء لأولى ابتدائي» يترفض، ثانوي بدون شعبة يترفض
 *  3) المجموعة: بدون وقت → 422، مدرس بره نطاقه → 422، صحيحة → مجموعة+سلوت في معاملة
 *     واحدة، تعارض نفس المدرس بنفس الوقت → 409 باسم المجموعة المتعارضة
 *  4) enrollStudent: مادة بالمصفوفة + مجموعة متوافقة + centerId من المجموعة
 *     + رفض طالب سنتر تاني (عزل)
 *  5) إدارة حسابات الأدمن: إنشاء، منع حذف النفس، حذف عادي، حماية آخر أدمن
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/batch2-model.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let db: PrismaClient;
let srv: TestServer;
let baseUrl = "";
const stamp = randomBytes(3).toString("hex");
let adminToken = "";
let mgrToken = "";

function check(name: string, cond: boolean, extra = ""): void {
  console.log(`  ${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
  if (!cond) process.exitCode = 1;
}

async function call(path: string, method: string, body?: unknown, token?: string): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: `nokhba_session=${token ?? adminToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function main() {
  console.log("\n━━━ سيرفر الاختبار المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  // أدمن منصة + مدير سنتر (للاختبارات الأخرى)
  const admin = await db.user.create({
    data: { username: `adm-${stamp}`, passwordHash: "x", name: "أدمن المنصة", role: "ADMIN", isActive: true },
  });
  adminToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: adminToken, userId: admin.id, expiresAt: new Date(Date.now() + 3600_000) } });

  /* ─━━ 1) إضافة سنتر بالمنهج الكامل من API الأدمن ━━━ */
  console.log("\n━━━ 1) center-create بالمنهج الكامل ━━━");
  const c1 = await call("/api/admin", "POST", { action: "center-create", name: "سنتر اختبار المنهج", slug: `cur-${stamp}`, fullCurriculum: true });
  check("إنشاء السنتر 201", c1.status === 201, JSON.stringify(c1.json).slice(0, 90));
  const s = c1.json?.seedSummary ?? {};
  check("3 مراحل · 12 صف · 37 مادة", s.stages === 3 && s.grades === 12 && s.subjects === 37, JSON.stringify(s));
  const centerId = String(c1.json?.center?.id ?? "");
  const grades = await db.grade.findMany({ where: { centerId }, orderBy: { order: "asc" }, include: { stageRef: true } });
  check("كل الصفوف مربوطة بمرحلة فعلية (stageId)", grades.length === 12 && grades.every((g) => g.stageId));
  const s2streams = await db.stream.count({ where: { centerId, gradeId: grades[10].id } });
  const s3streams = await db.stream.count({ where: { centerId, gradeId: grades[11].id } });
  check("تانية ثانوي 7 شعب · تالتة ثانوي 8 شعب", s2streams === 7 && s3streams === 8, `${s2streams}/${s3streams}`);
  const s3Bacc = await db.stream.count({ where: { centerId, gradeId: grades[11].id, system: "BACCALAUREATE", isActive: false } });
  check("مسارات بكالوريا تالتة موجودة ومعطلة السنة دي", s3Bacc === 4, String(s3Bacc));
  const matrix = await db.subjectGrade.count({ where: { centerId } });
  check("مصفوفة الصف→مادة = 166 صف", matrix === 166, String(matrix));
  const s2Math = await db.subjectGrade.count({ where: { centerId, gradeId: grades[10].id, streamId: { not: null }, subject: { key: "math" } } });
  check("الرياضيات في تانية ثانوي مقيدة بشعب: علمي + أدبي + مسار الطب (elective) = 3 — الهندسة/الأعمال مش فيهم رياضيات حسب المنهج", s2Math === 3, String(s2Math));

  /* ━━━ 2) نطاق المدرس ━━━ */
  console.log("\n━━━ 2) نطاق المدرس (setTeacherScope) ━━━");
  const g2 = grades[10], g3 = grades[11], p1 = grades[0];
  const physics = await db.subject.findFirst({ where: { centerId, key: "physics" } });
  const math = await db.subject.findFirst({ where: { centerId, key: "math" } });
  const sciBio = await db.stream.findFirst({ where: { centerId, gradeId: g3.id, key: "sci_bio" } });
  const sciMath = await db.stream.findFirst({ where: { centerId, gradeId: g3.id, key: "sci_math" } });

  const mgrUser = await db.user.create({
    data: { username: `mgr-${stamp}`, passwordHash: "x", name: "مدير المنهج", role: "MANAGER", centerId, isActive: true },
  });
  mgrToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: mgrToken, userId: mgrUser.id, expiresAt: new Date(Date.now() + 3600_000) } });

  const t1 = await call("/api/academics", "POST", {
    type: "teacher", name: "أ. فيزياء", phone: "01011112222",
    grades: [g2.id, g3.id], subjectIds: [physics!.id], streamKeys: ["sci_bio", "sci_math"], languageSection: "ARABIC",
  }, mgrToken);
  check("مدرس فيزياء (ثانوي + شعب) → 201", t1.status === 201, JSON.stringify(t1.json).slice(0, 80));
  const teacherId = String(t1.json?.teacher?.id ?? "");
  const scopeRows = await db.teacherGrade.count({ where: { teacherId } });
  check("نطاق المدرس اتكتب كامل (صفوف+مواد+شعب)", scopeRows === 2 && (await db.teacherSubject.count({ where: { teacherId } })) === 1 && (await db.teacherStream.count({ where: { teacherId } })) === 2);

  const tBad = await call("/api/academics", "POST", {
    type: "teacher", name: "أ. غلط", grades: [p1.id], subjectIds: [physics!.id], languageSection: "ARABIC",
  }, mgrToken);
  check("«فيزياء لأولى ابتدائي» → 422 برسالة عربية", tBad.status === 422 && String(tBad.json?.error).includes("مش بتُدرَّس"), JSON.stringify(tBad.json).slice(0, 80));
  const tNoStream = await call("/api/academics", "POST", {
    type: "teacher", name: "أ. بدون شعبة", grades: [g3.id], subjectIds: [math!.id], languageSection: "ARABIC",
  }, mgrToken);
  check("ثانوي بدون شعبة → 422 «اختار الشعبة»", tNoStream.status === 422, JSON.stringify(tNoStream.json).slice(0, 70));

  /* ━━━ 3) المجموعة: موعد إجباري + تعارض ━━━ */
  console.log("\n━━━ 3) المجموعة (createGroup) ━━━");
  const gNoSlot = await call("/api/academics", "POST", {
    type: "group", name: "بدون وقت", gradeId: g3.id, subjectId: physics!.id, teacherId, price: 65, teacherPercent: 50,
  }, mgrToken);
  check("مجموعة بدون وقت → 422 «لازم وقت»", gNoSlot.status === 422, JSON.stringify(gNoSlot.json).slice(0, 70));
  const gOk = await call("/api/academics", "POST", {
    type: "group", name: "فيزياء تالتة علوم", gradeId: g3.id, subjectId: physics!.id, teacherId,
    price: 65, teacherPercent: 50, streamId: sciBio!.id, slots: [{ dayOfWeek: 6, start: "16:00", end: "17:30" }],
  }, mgrToken);
  check("مجموعة صحيحة → 201", gOk.status === 201, JSON.stringify(gOk.json).slice(0, 80));
  const groupId = String(gOk.json?.group?.id ?? "");
  const groupRow = await db.group.findUnique({ where: { id: groupId } });
  const slotRow = await db.scheduleSlot.findFirst({ where: { groupId } });
  check("المجموعة مربوطة بـsubjectGrade + السلوت بموقعه الرقمي", !!groupRow?.subjectGradeId && slotRow?.startMin === 960 && slotRow?.endMin === 1050);
  const gClash = await call("/api/academics", "POST", {
    type: "group", name: "تعارض", gradeId: g3.id, subjectId: physics!.id, teacherId,
    price: 65, teacherPercent: 50, streamId: sciBio!.id, slots: [{ dayOfWeek: 6, start: "17:00", end: "18:30" }],
  }, mgrToken);
  check("تعارض نفس المدرس بنفس الوقت → 409 باسم المجموعة المتعارضة", gClash.status === 409 && String(gClash.json?.error).includes("فيزياء تالتة علوم"), JSON.stringify(gClash.json).slice(0, 90));
  // مدرس تاني بره نطاق المادة
  const t2 = await call("/api/academics", "POST", {
    type: "teacher", name: "أ. رياضيات", grades: [g2.id, g3.id], subjectIds: [math!.id], streamKeys: ["general"], languageSection: "BOTH",
  }, mgrToken);
  const gWrongTeacher = await call("/api/academics", "POST", {
    type: "group", name: "مدرس غلط", gradeId: g3.id, subjectId: physics!.id, teacherId: String(t2.json?.teacher?.id),
    price: 65, teacherPercent: 50, streamId: sciBio!.id, slots: [{ dayOfWeek: 5, start: "16:00", end: "17:30" }],
  }, mgrToken);
  check("مدرس مش بيدرّس الفيزياء → 422 بالجملة المطلوبة", gWrongTeacher.status === 422 && String(gWrongTeacher.json?.error).includes("مش بيدرّس"), JSON.stringify(gWrongTeacher.json).slice(0, 90));

  /* ━━━ 4) enrollStudent — المادة بالمصفوفة + العزل ━━━ */
  console.log("\n━━━ 4) التسجيل الموحد (enrollStudentTx عبر /api/students) + العزل ━━━");
  const enr = await call("/api/students", "POST", {
    name: "طالب تالتة علوم اختبار", phone: "01022223333", parentName: "ولي الطالب", parentPhone: "01122223333",
    gradeId: g3.id, streamId: sciBio!.id, groupIds: [groupId],
  }, mgrToken);
  check("تسجيل طالب بمجموعة عبر المسار الموحد → 201", enr.status === 201, JSON.stringify(enr.json).slice(0, 80));
  const studentId = String(enr.json?.student?.id ?? "");
  const ssRow = await db.studentSubject.findFirst({ where: { studentId }, include: { subject: true } });
  const sgRow = await db.studentGroup.findFirst({ where: { studentId } });
  check("المادة اتسجلت بالمصفوفة (فيزياء) + العضوية ACTIVE بـcenterId من المجموعة",
    ssRow?.subject.key === "physics" && sgRow?.status === "ACTIVE" && sgRow?.centerId === centerId,
    `${ssRow?.subject.key ?? "?"}/${sgRow?.status ?? "?"}`);
  const mirrored = await db.student.findUnique({ where: { id: studentId }, select: { subjects: true } });
  check("مرآة الأسماء اتكتبت من الإشارة", String(mirrored?.subjects ?? "").includes("الفيزياء"));
  // عزل: مدير سنتر تاني يحاول يسجل طالبه في مجموعة سنترنا
  const otherCenter = await db.center.create({ data: { name: "سنتر تاني", slug: `other-${stamp}` } });
  const otherGrade = await db.grade.create({ data: { centerId: otherCenter.id, name: "تالتة ثانوي", order: 12 } });
  const otherCenterMgr = await db.user.create({
    data: { username: `other-${stamp}`, passwordHash: "x", name: "مدير تاني", role: "MANAGER", centerId: otherCenter.id, isActive: true },
  });
  const otherToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: otherToken, userId: otherCenterMgr.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const cross = await call("/api/students", "POST", {
    name: "طالب محاول عبور", phone: "01033334444", parentName: "ولي محاول", parentPhone: "01133334444",
    gradeId: otherGrade.id, groupIds: [groupId],
  }, otherToken);
  check("طالب سنتر تاني على مجموعة سنترنا → مرفوض (عزل)", cross.status >= 400 && String(cross.json?.error ?? "").includes("مش موجودة"), JSON.stringify(cross.json).slice(0, 70));

  /* ━━━ 5) إدارة حسابات الأدمن ━━━ */
  console.log("\n━━━ 5) حسابات الأدمن ━━━");
  const mkAdmin = async (uname: string) => {
    const r = await call("/api/admin", "POST", { action: "admin-create", newUsername: uname, newName: `أدمن ${uname}`, newPassword: "Passw0rd123" });
    return { r, id: String(r.json?.admin?.id ?? "") };
  };
  const a1 = await mkAdmin(`owner-${stamp}`);
  check("حساب أدمن جديد → 201", a1.r.status === 201, JSON.stringify(a1.r.json).slice(0, 60));
  const selfRemove = await call("/api/admin", "POST", { action: "admin-remove", targetUserId: admin.id });
  check("مينفعش تمسح نفسك → 400", selfRemove.status === 400, JSON.stringify(selfRemove.json).slice(0, 60));
  const rm1 = await call("/api/admin", "POST", { action: "admin-remove", targetUserId: a1.id });
  check("إزالة أدمن تاني (فيه أدمن تاني نشط) → 200", rm1.status === 200, JSON.stringify(rm1.json).slice(0, 60));
  const rmAgain = await call("/api/admin", "POST", { action: "admin-remove", targetUserId: a1.id });
  check("إزالة حساب مش موجود → 404", rmAgain.status === 404, String(rmAgain.status));
  const lastGuard = await call("/api/admin", "POST", { action: "admin-remove", targetUserId: admin.id });
  check("حماية آخر أدمن نشط → 400", lastGuard.status === 400, JSON.stringify(lastGuard.json).slice(0, 60));

  await db.$disconnect();
  await srv.stop();
  console.log(`\n━━━ النتيجة: ${process.exitCode ? "فشل ✗" : "كله PASS ✓"} ━━━`);
  process.exit(process.exitCode ?? 0);
}

main().catch((e) => { console.error("✗ الاختبار وقع:", e); process.exit(1); });
