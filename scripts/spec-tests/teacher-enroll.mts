/**
 * اختبارات تسجيل التلاميذ من كارت المدرس (POST /api/teachers/enroll)
 * — فايدة نسخ السنترات المباعة بس (NK_SINGLE_TENANT=1).
 * ------------------------------------------------------------
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/teacher-enroll.mts
 */
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { startTestServer, type TestServer } from "./harness.mts";

let db: PrismaClient;
let srv: TestServer;
let passed = 0, failed = 0;
const failures: string[] = [];
let baseUrl = "";
let centerId = "";

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

async function call(path: string, token: string | null, init: RequestInit = {}): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { "Cookie": `nokhba_session=${token}` } : {}),
      ...(init.headers as Record<string, string> ?? {}),
    },
    signal: AbortSignal.timeout(15000),
  });
}

async function main(): Promise<void> {
  console.log("\n=== تسجيل التلاميذ من كارت المدرس (نسخ السنترات بس) ===");
  process.env.NK_SINGLE_TENANT = "1"; // لازم قبل startTestServer (بيرث env)
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  const stamp = Date.now().toString(36);
  const center = await db.center.create({
    data: { name: `سنتر المدرس ${stamp}`, slug: `t-${stamp}`, primaryColor: "#7C3AED", secondaryColor: "#1F2937" },
  });
  centerId = center.id;

  const mkUser = async (name: string, role: string, opts: { canAddStudents?: boolean } = {}) => {
    const u = await db.user.create({
      data: {
        centerId, username: `${role.toLowerCase()}-${name}-${stamp}`, name, role,
        passwordHash: "x", isActive: true, canAddStudents: opts.canAddStudents ?? false,
      },
    });
    const tok = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token: tok, userId: u.id, expiresAt: new Date(Date.now() + 86400_000) } });
    return { user: u, token: tok };
  };

  const manager = await mkUser("المدير", "MANAGER");
  const recep = await mkUser("استقبال-الكاشير", "RECEPTIONIST", { canAddStudents: true });
  const recepNoAdd = await mkUser("استقبال-مقيد", "RECEPTIONIST", { canAddStudents: false });

  const grade = await db.grade.create({ data: { centerId, name: "1 ثانوي", order: 1 } });
  const subject = await db.subject.create({ data: { centerId, name: "رياضة" } });
  const teacher = await db.teacher.create({ data: { centerId, name: "أ/ محمود الشريف" } });
  const g1 = await db.group.create({ data: { centerId, name: "سبت 10ص", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 5000, teacherPercent: 60 } });
  const g2 = await db.group.create({ data: { centerId, name: "حواديت 6م", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 6000, teacherPercent: 60 } });
  // مجموعة لمدرس تاني (لاختبار رفض المجموعة الغريبة)
  const otherTeacher = await db.teacher.create({ data: { centerId, name: "أ/ حد الناس" } });
  const gOther = await db.group.create({ data: { centerId, name: "مجموعة غريبة", gradeId: grade.id, subjectId: subject.id, teacherId: otherTeacher.id, sessionPrice: 4000, teacherPercent: 50 } });
  const lonelyTeacher = await db.teacher.create({ data: { centerId, name: "أ/ من غير مجموعات" } });

  // ─── 1) المسار السعيد: استقبال عنده صلاحية يسجّل تلميذين مع المدرس ───
  console.log("\n[1] المسار السعيد — تلميذين في طلب واحد");
  const happy = await call("/api/teachers/enroll", recep.token, {
    method: "POST",
    body: JSON.stringify({
      teacherId: teacher.id,
      students: [
        { name: "أحمد محمد علي", phone: "01012345678", parentPhone: "01112345678" }, // من غير مجموعة → أول مجموعة ليه
        { name: "منى خالد سعيد", groupId: g2.id, parentName: "والد منى", phone: "01223456789" },
      ],
    }),
  });
  const happyBody = await happy.json() as { created?: number; students?: Array<{ id: string; code: string; name: string; groupId: string }> };
  check("HTTP 201", happy.status === 201, `بقى ${happy.status}`);
  check("اتسجل تلميذين", happyBody.created === 2 && happyBody.students?.length === 2);
  const s1 = happyBody.students?.[0];
  const s2 = happyBody.students?.[1];
  const s1db = s1 ? await db.student.findUnique({ where: { id: s1.id }, include: { registrations: true } }) : null;
  const s2db = s2 ? await db.student.findUnique({ where: { id: s2.id }, include: { registrations: true } }) : null;
  check("التلميذ الأول في أول مجموعة للمدرس (الافتراضي)", s1db?.registrations[0]?.groupId === g1.id);
  check("التلميذ التاني في المجموعة المختارة", s2db?.registrations[0]?.groupId === g2.id);
  check("المرحلة اتورثت من المجموعة", s1db?.gradeId === grade.id && s2db?.gradeId === grade.id);
  check("registeredBy = اللي سجّل", s1db?.registrations[0]?.registeredBy === recep.user.id);
  check("الكود 5 أرقام + qrToken موجودين", !!s1db?.code?.match(/^\d{5}$/) && !!s1db?.qrToken);
  check("الطالب ACTIVE وولي الأمر اتسجل", s1db?.status === "ACTIVE" && !!s1db?.parentName);

  // ─── 2) إشعار الكاشير + المدير — واللي سجّل بنفسه مش بيتنبّه ───
  console.log("\n[2] إشعار الكاشير (الاستقبال) + المدير");
  const notifs = await db.staffNotification.findMany({ where: { centerId, type: "ENROLLMENT" } });
  const notifUsers = new Set(notifs.map((n) => n.userId));
  check("اتولد إشعار", notifs.length >= 1);
  check("المدير استلم إشعار", notifUsers.has(manager.user.id));
  check("الكاشير التاني (الاستقبال) استلم", notifUsers.has(recepNoAdd.user.id));
  check("اللي سجّل بنفسه ما اتزعّلش", !notifUsers.has(recep.user.id));
  check("عنوان الإشعار فيه اسم المدرس", notifs[0]?.title.includes("محمود الشريف") === true);
  check("الإشعار بيفتح تاب الطلاب", notifs[0]?.link === "students");

  // ─── 3) تكرار جوّه الفورم → 422 وصفر تسجيل ───
  console.log("\n[3] التكرار جوّه الفورم مرفوض (all-or-nothing)");
  const dupBatch = await call("/api/teachers/enroll", recep.token, {
    method: "POST",
    body: JSON.stringify({
      teacherId: teacher.id,
      students: [
        { name: "سالم عمر حسن", phone: "01055500011" },
        { name: "سالم عمر حسن", phone: "01055500011" },
      ],
    }),
  });
  const dupBatchBody = await dupBatch.json() as { created?: number; errors?: Array<{ row: number; message: string }> };
  check("HTTP 422", dupBatch.status === 422, `بقى ${dupBatch.status}`);
  check("مفيش حد اتسجل", dupBatchBody.created === 0);
  check("الأخطاء شايلة رقم التلميذ", (dupBatchBody.errors?.length ?? 0) >= 1 && dupBatchBody.errors?.some((e) => e.row === 2));
  const salmans = await db.student.count({ where: { centerId, name: { contains: "سالم" } } });
  check("صفر طلاب اتكتبوا في الداتابيز", salmans === 0);

  // ─── 4) تكرار مع طالب موجود (نفس الموبايل) → 422 ───
  console.log("\n[4] التكرار مع طالب موجود مرفوض");
  await db.student.create({
    data: { centerId, code: "99901", qrToken: `tok-${stamp}-1`, name: "كريم فؤاد سلامة", phone: "01077700022", parentName: "فؤاد", parentPhone: "01077700022", gradeId: grade.id, status: "ACTIVE" },
  });
  const dupExisting = await call("/api/teachers/enroll", recep.token, {
    method: "POST",
    body: JSON.stringify({
      teacherId: teacher.id,
      students: [{ name: "كريم فؤاد سلامة التاني", phone: "01077700022" }],
    }),
  });
  check("HTTP 422 لطالب موجود بنفس الموبايل", dupExisting.status === 422);
  const dupExistingBody = await dupExisting.json() as { errors?: Array<{ message: string }> };
  check("رسالة الخطأ بتقوله استخدم صفحة الطلاب", dupExistingBody.errors?.[0]?.message.includes("صفحة الطلاب") === true);

  // ─── 5) مجموعة مش من مجموعات المدرس → 422 ───
  console.log("\n[5] مجموعة مدرس تاني مرفوضة");
  const alienGroup = await call("/api/teachers/enroll", recep.token, {
    method: "POST",
    body: JSON.stringify({
      teacherId: teacher.id,
      students: [{ name: "زياد طارق نبيل", phone: "01099900033", groupId: gOther.id }],
    }),
  });
  check("HTTP 422", alienGroup.status === 422);
  const alienBody = await alienGroup.json() as { errors?: Array<{ message: string }> };
  check("الرسالة بتوضح إنها مش من مجموعاته", alienBody.errors?.[0]?.message.includes("مجموعات المدرس") === true);

  // ─── 6) مدرس من غير مجموعات → 409 ───
  console.log("\n[6] مدرس من غير مجموعات مرفوض برسالة واضحة");
  const lonely = await call("/api/teachers/enroll", recep.token, {
    method: "POST",
    body: JSON.stringify({ teacherId: lonelyTeacher.id, students: [{ name: "حسن علي حسن", phone: "01088800044" }] }),
  });
  check("HTTP 409", lonely.status === 409, `بقى ${lonely.status}`);
  const lonelyBody = await lonely.json() as { error?: string };
  check("الرسالة بتوجهه للمجموعات", lonelyBody.error?.includes("تاب المجموعات") === true);

  // ─── 7) استقبال من غير صلاحية الإضافة → 403 ───
  console.log("\n[7] صلاحية الإضافة مطبقة (نفس قاعدة إضافة الطلاب)");
  const noAdd = await call("/api/teachers/enroll", recepNoAdd.token, {
    method: "POST",
    body: JSON.stringify({ teacherId: teacher.id, students: [{ name: "محمد سيد محمد", phone: "01066600055" }] }),
  });
  check("HTTP 403", noAdd.status === 403, `بقى ${noAdd.status}`);

  // ─── 8) المنصة الأساسية (غير النسخة المفردة) بترفض الفايدة خالص ───
  console.log("\n[8] بوابة الوضع: المنصة الأساسية (NK_SINGLE_TENANT≠1) بترفض");
  process.env.NK_SINGLE_TENANT = "0";
  const srv2 = await startTestServer();
  const db2 = new PrismaClient({ datasources: { db: { url: `file:${srv2.dbFile}` } } });
  const c2 = await db2.center.create({ data: { name: `منصة ${stamp}`, slug: `p-${stamp}`, primaryColor: "#000000", secondaryColor: "#111111" } });
  const u2 = await db2.user.create({ data: { centerId: c2.id, username: `mgr2-${stamp}`, name: "مدير منصة", role: "MANAGER", passwordHash: "x", isActive: true } });
  const tok2 = randomBytes(32).toString("hex");
  await db2.authSession.create({ data: { token: tok2, userId: u2.id, expiresAt: new Date(Date.now() + 86400_000) } });
  const platformCall = await fetch(`${srv2.baseUrl}/api/teachers/enroll`, {
    method: "POST",
    headers: { "content-type": "application/json", "Cookie": `nokhba_session=${tok2}` },
    body: JSON.stringify({ teacherId: "whatever", students: [{ name: "أحمد محمد علي", phone: "01012345678" }] }),
    signal: AbortSignal.timeout(15000),
  });
  check("HTTP 403 على المنصة الأساسية", platformCall.status === 403, `بقى ${platformCall.status}`);
  const platformBody = await platformCall.json() as { error?: string };
  check("الرسالة بتوضح إنها للنسخ المباعة", platformBody.error?.includes("نسخ السنترات") === true);
  await db2.$disconnect();
  await srv2.stop();
  process.env.NK_SINGLE_TENANT = "1";

  // ─── الخلاصة ───
  console.log("\n" + "═".repeat(56));
  console.log(`✅ نجح: ${passed} — ❌ فشل: ${failed}`);
  if (failures.length) { console.log("الإخفاقات:"); for (const f of failures) console.log("  - " + f); }
  await db.$disconnect();
  await srv.stop();
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => {
  console.error("💥 انفجر الاختبار:", e);
  try { await db?.$disconnect(); await srv?.stop(); } catch {}
  process.exit(1);
});
