/**
 * probe-500s-legacy — نفس أوساط الإنتاج: سنتر قديم بمواده وصفوفه ومجموعاته
 * وسلوتاته اللي من غير أرقام، + تدفق المالك الحرفي على لوحة الأدمن.
 * أي ≥500 = الرقم اللي المالك شايفه.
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
  console.log(`  ${bad ? "❌ 500!" : "✅"} [${status}] ${name}${bad ? " — " + JSON.stringify(body).slice(0, 160) : ""}`);
  if (bad) fails.push(`${name} [${status}] ${JSON.stringify(body).slice(0, 240)}`);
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
  process.env.DATABASE_URL = `file:${srv.dbFile}`;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  // ===== سنتر قديم حقيقي: مواد من غير مفاتيح + صفوف من غير stageId + مجموعات من غير مدرس/موعد =====
  const center = await db.center.create({ data: { name: "سنتر قديم حقيقي", slug: "legacy-real" } });
  const grade = await db.grade.create({ data: { centerId: center.id, name: "تالتة ثانوي", order: 12 } }); // بدون stageId وبدون code
  const subject = await db.subject.create({ data: { centerId: center.id, name: "الفيزياء القديمة" } }); // بدون key
  const legacyTeacher = await db.teacher.create({ data: { centerId: center.id, name: "أ. قديم مش مكتمل" } }); // بدون نطاق وقسم
  const legacyGroup = await db.group.create({ data: { centerId: center.id, name: "قديمة", gradeId: grade.id, subjectId: subject.id, sessionPrice: 5000 } });
  await db.scheduleSlot.create({ data: { centerId: center.id, dayOfWeek: 6, startTime: "17:00", endTime: "18:30", groupId: legacyGroup.id, room: "قاعة نصر" } }); // بدون startMin/roomId
  const legacyStudent = await db.student.create({
    data: { centerId: center.id, code: "12345", qrToken: `qr-${stamp()}`, name: "طالب قديم بدون شعبة", status: "ACTIVE" },
  }); // بدون gradeId
  const mgr = await db.user.create({
    data: { username: "admin", passwordHash: "x", name: "مدير قديم", role: "MANAGER", centerId: center.id, isActive: true },
  });
  mgrToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: mgrToken, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });
  // أدمن قديم بمسارات دعم واعتمادات (زي الإنتاج)
  const oldAdmin = await db.user.create({
    data: { username: "old-admin", passwordHash: "x", name: "الأدمن القديم", role: "ADMIN", isActive: true },
  });
  adminToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: adminToken, userId: oldAdmin.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const newAdmin = await db.user.create({
    data: { username: "new-admin", passwordHash: "x", name: "الأدمن الجديد", role: "ADMIN", isActive: true },
  });
  await db.authSession.create({ data: { token: randomBytes(16).toString("hex"), userId: newAdmin.id, expiresAt: new Date(Date.now() + 3600_000) } });
  await db.supportSession.create({
    data: { adminId: oldAdmin.id, targetUserId: mgr.id, reason: "دعم", sessionToken: `s-${stamp()}`, startedAt: new Date(), expiresAt: new Date(Date.now() + 1800_000) },
  });
  await db.auditLog.create({ data: { userId: oldAdmin.id, userName: "الأدمن القديم", action: "دخول", centerId: null } });
  await db.approvalRequest.create({
    data: { centerId: center.id, requestedBy: oldAdmin.id, type: "SESSION_OPEN", payload: "{}", status: "PENDING" },
  }).catch(async () => {
    // لو نوع الاعتماد مختلف في السكيما — سجل بسيط بما تسمح به الحقول
    const anyApproval = await db.approvalRequest.findFirst();
    if (!anyApproval) console.log("  (approvalRequest schema مختلف — تم تجاوزه)");
  });

  console.log("\n━━━ شاشات السنتر القديم ━━━");
  check("GET /api/academics (قديم)", (await call("/api/academics")).status, {});
  check("GET /api/schedule (سلوتات من غير دقائق)", (await call("/api/schedule")).status, {});
  check("GET /api/today", (await call("/api/today")).status, {});
  check("GET /api/dashboard", (await call("/api/dashboard")).status, {});

  console.log("\n━━━ إنشاءات على القديم ━━━");
  const t = await call("/api/academics", "POST", {
    type: "teacher", name: "أ. جديد كامل", phone: "01099998888",
    grades: [grade.id], subjectIds: [subject.id], languageSection: "ARABIC",
  });
  check("POST teacher بنطاق (مادة قديمة بدون مصفوفة)", t.status, t.json);
  const g = await call("/api/academics", "POST", {
    type: "group", name: "مجموعة جديدة على قديم", gradeId: grade.id, subjectId: subject.id, teacherId: legacyTeacher.id,
    price: 65, teacherPercent: 50, slots: [{ dayOfWeek: 5, start: "16:00", end: "17:00" }],
  });
  check("POST group بمدرس قديم بدون نطاق (تحلّف)", g.status, g.json);
  const g2bad = await call("/api/academics", "POST", { type: "group", name: "بدون وقت", gradeId: grade.id, subjectId: subject.id, teacherId: legacyTeacher.id, price: 65 });
  check("POST group بدون وقت → 422 (مش 500)", g2bad.status, g2bad.json);
  const s = await call("/api/students", "POST", {
    name: "طالب جديد عادي", phone: "01077776666", parentName: "ولي", parentPhone: "01177776666",
    gradeId: grade.id, groupIds: [legacyGroup.id],
  });
  check("POST students بدون شعبة بمجموعة قديمة", s.status, s.json);
  const s2 = await call("/api/students", "POST", {
    name: "طالب جديد من غير مجموعات", phone: "01077776667", parentName: "ولي", parentPhone: "01177776667",
    gradeId: grade.id,
  });
  check("POST students بدون مجموعات", s2.status, s2.json);
  const s3 = await call("/api/students", "POST", {
    name: "طالب على مجموعة السنة", phone: "01077776668", parentName: "ولي", parentPhone: "01177776668",
    gradeId: grade.id, groupIds: [String(g.json?.group?.id ?? legacyGroup.id)],
  });
  check("POST students بمجموعة جديدة (مادة بالمصفوفة العضوية)", s3.status, s3.json);

  console.log("\n━━━ تعديلات (PATCH) ━━━");
  const pt = await call("/api/academics", "PATCH", { type: "teacher", id: String(t.json?.teacher?.id), phone: "01099997777" });
  check("PATCH teacher (اسم/تليفون فقط)", pt.status, pt.json);
  const pg = await call("/api/academics", "PATCH", { type: "group", id: String(g.json?.group?.id), price: 70 });
  check("PATCH group (سعر فقط)", pg.status, pg.json);
  const stPatch = await call("/api/students", "PATCH", { id: String(s.json?.student?.id ?? legacyStudent.id), name: "طالب معدل الاسم" });
  check("PATCH student (اسم)", stPatch.status, stPatch.json);

  console.log("\n━━━ تدفق المالك الحرفي على لوحة الأدمن ━━━");
  const ga = await call("/api/admin", "GET", undefined, adminToken);
  check("GET /api/admin (بيانات قديمة + فواتير)", ga.status, ga.json);
  const acTaken = await call("/api/admin", "POST", { action: "admin-create", newUsername: "admin", newName: "مكرر", newPassword: "Passw0rd123" }, adminToken);
  check("admin-create باسم مستخدم موجود → 409 (مش 500)", acTaken.status, acTaken.json);
  const cc = await call("/api/admin", "POST", { action: "center-create", name: "سنتر كامل من اللوحة", slug: "", fullCurriculum: true, managerUsername: "express-mgr", managerPassword: "Strong1Pass" }, adminToken);
  check("center-create بالمنهج الكامل + مدير", cc.status, cc.json);
  const rmBlocked = await call("/api/admin", "POST", { action: "admin-remove", targetUserId: String(newAdmin.id) }, adminToken);
  check("admin-remove لأدمن ليه اعتمادات → 409 واضح (مش 500)", rmBlocked.status, rmBlocked.json);
  const fresh = await call("/api/admin", "POST", { action: "admin-create", newUsername: "fresh-admin", newName: "أدمن نضيف", newPassword: "Passw0rd456" }, adminToken);
  const rmFresh = await call("/api/admin", "POST", { action: "admin-remove", targetUserId: String(fresh.json?.admin?.id ?? "") }, adminToken);
  check("admin-remove لأدمن نضيف → 200", rmFresh.status, rmFresh.json);
  const rmSelf = await call("/api/admin", "POST", { action: "admin-remove", targetUserId: String(oldAdmin.id) }, adminToken);
  check("admin-remove لنفسه → 400 (مش 500)", rmSelf.status, rmSelf.json);

  console.log(`\n━━━ النتيجة: ${fails.length ? "فيه 500s ✗✗" : "مفيش 500s ✓"} ━━━`);
  for (const f of fails) console.log("  " + f);
  await db.$disconnect();
  await srv.stop();
  process.exit(fails.length ? 1 : 0);
}

function stamp(): string { return randomBytes(4).toString("hex"); }

main().catch((e) => { console.error("البروب وقع:", e); process.exit(1); });
