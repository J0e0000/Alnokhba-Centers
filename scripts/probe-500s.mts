/**
 * probe-500s — صيد أخطاء 500 الثلاثة من الإنتاج: بروب شامل لكل راوت
 * اتلمس في Batch 1/2 على سيرفر معزول ببيانات إكسبريس-شبيه (نفس ما المالك
 * بينقر على الشاشات). أي ≥500 = خطأ حقيقي يتصلح قبل أي نشر.
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./spec-tests/harness.mts";


let srv: TestServer;
let db: PrismaClient;
let adminToken = "";
let mgrToken = "";
const fails: string[] = [];

function check(name: string, status: number, body: unknown): void {
  const bad = status >= 500;
  console.log(`  ${bad ? "❌ 500!" : "✅"} [${status}] ${name}${bad ? " — " + JSON.stringify(body).slice(0, 140) : ""}`);
  if (bad) fails.push(`${name} [${status}] ${JSON.stringify(body).slice(0, 200)}`);
}

async function call(path: string, method = "GET", body?: unknown, token?: string): Promise<{ status: number; json: any }> {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: `nokhba_session=${token ?? mgrToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function main() {
  srv = await startTestServer();
  // مهم: مكتبة التطبيق (db.ts) بتقرأ DATABASE_URL وقت التحميل — نوجّهها لقاعدة
  // الاختبار المؤقتة قبل أي استيراد لديناميكي، وإلا هتفتح قاعدة الديف (زي ما حصل)
  process.env.DATABASE_URL = `file:${srv.dbFile}`;
  const { seedCenterCurriculum: seed } = await import("../src/lib/curriculum-seed");
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  // ===== سنتر إكسبريس-شبيه (نفس حالة الإنتاج) + مدير + أدمن =====
  const center = await db.center.create({ data: { name: "سنتر إكسبريس", slug: "express" } });
  const seedRes = await seed(center.id);
  console.log(`منهج مبذور: ${JSON.stringify(seedRes.created)}`);
  const mgr = await db.user.create({
    data: { username: "mgr", passwordHash: "x", name: "مدير", role: "MANAGER", centerId: center.id, isActive: true },
  });
  mgrToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: mgrToken, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const admin = await db.user.create({
    data: { username: "adm", passwordHash: "x", name: "أدمن المنصة", role: "ADMIN", isActive: true },
  });
  adminToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: adminToken, userId: admin.id, expiresAt: new Date(Date.now() + 3600_000) } });

  const grades = await db.grade.findMany({ where: { centerId: center.id }, orderBy: { order: "asc" } });
  const g3 = grades[11], g2 = grades[10];
  const physics = await db.subject.findFirst({ where: { centerId: center.id, key: "physics" } });
  const math = await db.subject.findFirst({ where: { centerId: center.id, key: "math" } });
  const sciBio = await db.stream.findFirst({ where: { centerId: center.id, gradeId: g3.id, key: "sci_bio" } });

  console.log("\n━━━ شاشة المجموعات/المدرسين (GET academics) ━━━");
  const a = await call("/api/academics");
  check("GET /api/academics", a.status, a.json);

  console.log("\n━━━ إنشاء مدرس بنطاق ━━━");
  const t = await call("/api/academics", "POST", {
    type: "teacher", name: "أ. فيزياء", phone: "01011112222",
    grades: [g2.id, g3.id], subjectIds: [physics!.id, math!.id], streamKeys: ["sci_bio", "sci_math"], languageSection: "ARABIC",
  });
  check("POST teacher (بنطاق كامل)", t.status, t.json);
  const teacherId = String(t.json?.teacher?.id ?? "");

  console.log("\n━━━ إنشاء مجموعة (ورقة إنشاء كاملة) ━━━");
  const g = await call("/api/academics", "POST", {
    type: "group", name: "فيزياء تالتة علوم", gradeId: g3.id, subjectId: physics!.id, teacherId,
    price: 65, teacherPercent: 50, streamId: sciBio!.id,
    slots: [{ dayOfWeek: 6, start: "16:00", end: "17:30" }],
    whatsapp: "", codes: [], capacity: null,
  });
  check("POST group كامل الحقول", g.status, g.json);
  const groupId = String(g.json?.group?.id ?? "");

  console.log("\n━━━ شاشة الطلاب + التسجيل الموحد ━━━");
  const s = await call("/api/students", "POST", {
    name: "طالب تالتة علوم اختبار", phone: "01022223333", parentName: "ولي الطالب", parentPhone: "01122223333",
    gradeId: g3.id, streamId: sciBio!.id, groupIds: [groupId],
  });
  check("POST /api/students (بمجموعة وشعبة)", s.status, s.json);

  console.log("\n━━━ شاشات الاستقبال/اليوم/الجدول/الداشبورد ━━━");
  for (const p of ["/api/today", "/api/dashboard", "/api/reception/filters", "/api/schedule", "/api/payments?page=1", "/api/lookup"]) {
    const r = await call(p);
    check(`GET ${p}`, r.status, r.json);
  }

  console.log("\n━━━ لوحة الأدمن (إضافة سنتر + حسابات) ━━━");
  const ga = await call("/api/admin", "GET", undefined, adminToken);
  check("GET /api/admin", ga.status, ga.json);
  const cc = await call("/api/admin", "POST", { action: "center-create", name: "سنتر من اللوحة", slug: "panel-center", fullCurriculum: false }, adminToken);
  check("POST center-create (سلّم قياسي)", cc.status, cc.json);
  const ac = await call("/api/admin", "POST", { action: "admin-create", newUsername: "owner2", newName: "صاحب جديد", newPassword: "Passw0rd123" }, adminToken);
  check("POST admin-create", ac.status, ac.json);
  const rm = await call("/api/admin", "POST", { action: "admin-remove", targetUserId: String(ac.json?.admin?.id ?? "") }, adminToken);
  check("POST admin-remove", rm.status, rm.json);

  console.log("\n━━━ صفحات التطبيق (shell) ━━━");
  for (const p of ["/", "/app", "/login"]) {
    const res = await fetch(`${srv.baseUrl}${p}`);
    check(`GET ${p}`, res.status, {});
  }

  console.log(`\n━━━ النتيجة: ${fails.length ? "فيه 500s ✗" : "مفيش 500s ✓"} ━━━`);
  for (const f of fails) console.log("  " + f);
  await db.$disconnect();
  await srv.stop();
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.error("البروب وقع:", e); process.exit(1); });
