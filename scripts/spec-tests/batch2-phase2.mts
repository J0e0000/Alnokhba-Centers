/**
 * اختبارات Phase 2 — التسجيل المقيّد خطوة بخطوة + صفحة الانتشار والصحة
 * ------------------------------------------------------------
 *  1) /api/public/enroll-options: 404 على المنصة الأساسية · الخطوات مقيدة
 *     (مرحلة→صفوف→شعب+مواد→مدرسين بالنطاق→مجموعات بمواعيدها)
 *  2) /api/public/enroll بالمسار الجديد: طالب بصف وشعبة ومجموعة → PENDING
 *     + StudentSubject بالمصفوفة + المرآة · مادة بره النطاق → 422 · مجموعة
 *     كملت → 409
 *  3) /api/admin/propagation: الـ16 بند + صحة كل سنتر
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/batch2-phase2.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let srv: TestServer;
let db: PrismaClient;
let adminToken = "";
let mgrToken = "";
const stamp = randomBytes(3).toString("hex");

function check(name: string, cond: boolean, extra = ""): void {
  console.log(`  ${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
  if (!cond) process.exitCode = 1;
}

async function call(path: string, method = "GET", body?: unknown, opts?: { token?: string; host?: string; captureToken?: boolean }): Promise<{ status: number; json: any; setCookie?: string }> {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(opts?.token ? { cookie: `nokhba_session=${opts.token}` } : {}),
      ...(opts?.host ? { host: opts.host, "x-forwarded-host": opts.host } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  const setCookie = res.headers.get("set-cookie") ?? undefined;
  return { status: res.status, json, setCookie };
}

async function main() {
  // الوضع الأحادي قبل إقلاع السيرفر (الهارناس بينسخ البيئة)
  process.env.NK_SINGLE_TENANT = "1";
  srv = await startTestServer();
  process.env.DATABASE_URL = `file:${srv.dbFile}`;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  console.log("\n━━━ تجهيز: سنتر بالمنهج الكامل من API الأدمن (مسار المنتج نفسه) ━━━");
  const admin = await db.user.create({ data: { username: `adm-${stamp}`, passwordHash: "x", name: "أدمن", role: "ADMIN", isActive: true } });
  adminToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: adminToken, userId: admin.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const mk = await call("/api/admin", "POST", {
    action: "center-create", name: "سنتر التسجيل", slug: `enroll-${stamp}`,
    fullCurriculum: true, managerUsername: `mgr-${stamp}`, managerPassword: "TestPass123",
  }, { token: adminToken });
  check("center-create بالمنهج الكامل 201", mk.status === 201 && mk.json?.seedSummary?.subjectGrades === 166, `status=${mk.status} body=${JSON.stringify(mk.json).slice(0, 220)}`);
  const centerId = String(mk.json?.center?.id ?? "");
  await db.tenantDomain.create({ data: { centerId, domain: `enroll-${stamp}.test`, verified: true, verifiedAt: new Date() } });
  // دخول المدير الحقيقي (username+password) — نفس تدفق المالك
  const login = await call("/api/auth", "POST", { username: `mgr-${stamp}`, password: "TestPass123" });
  const setCookieHdr = login.setCookie ?? "";
  mgrToken = /nokhba_session=([^;]+)/.exec(setCookieHdr)?.[1] ?? "";
  check("دخول المدير بالكلمة السرية", mgrToken.length > 20 && login.json?.user?.role === "MANAGER", String(login.json?.user?.role));

  const host = `enroll-${stamp}.test`;

  console.log("\n━━━ 1) خيارات التسجيل المقيدة ━━━");
  const off = await call("/api/public/enroll-options", "GET", undefined, { host: `off-${stamp}.test` });
  check("دومين مش موثق → 404/422 (مش بيكشف حاجة)", off.status === 404 || off.status === 422 || off.status === 400, String(off.status));
  const s1 = await call("/api/public/enroll-options", "GET", undefined, { host });
  check("الخطوة 1: مراحل السلّم = 3", s1.status === 200 && (s1.json.stages ?? []).length === 3, JSON.stringify(s1.json.stages));
  const g12 = await call(`/api/public/enroll-options?stage=${encodeURIComponent("ثانوي")}`, "GET", undefined, { host });
  check("الخطوة 2: صفوف ثانوي = 3", (g12.json.grades ?? []).length === 3, JSON.stringify(g12.json.grades?.map((g: { name: string }) => g.name)));
  const s3grade = (g12.json.grades ?? []).find((g: { name: string }) => g.name.includes("الثالث"));
  const s2 = await call(`/api/public/enroll-options?gradeId=${s3grade.id}`, "GET", undefined, { host });
  check("الخطوة 3: شعب تالتة النشطة = 4 (المسارات معطلة مش بتظهر للعميل)", (s2.json.streams ?? []).length === 4, JSON.stringify((s2.json.streams ?? []).map((x: { name: string }) => x.name)));
  check("الخطوة 3: مواد تالتة ظاهرة (عربي/إنجليزي + شعبي)", (s2.json.subjects ?? []).length >= 2, JSON.stringify((s2.json.subjects ?? []).map((s: { name: string }) => s.name).slice(0, 6)));
  const sciBio = (s2.json.streams ?? []).find((s: { key?: string; name: string }) => s.name === "علمي علوم");
  const phys = (s2.json.subjects ?? []).find((s: { name: string }) => s.name === "الفيزياء");
  check("الفيزياء ظاهرة في تالتة (مصفوفة)", !!phys && !!sciBio);

  // مدرس بنطاق (من API المدير) + مجموعة بموعد
  const rt = await call("/api/academics", "POST", {
    type: "teacher", name: "أ. فيزياء الموقع", phone: "01077778888",
    grades: [s3grade.id], subjectIds: [phys!.subjectId], streamKeys: ["sci_bio"], languageSection: "ARABIC",
  }, { token: mgrToken });
  check("مدرس بنطاق اتأنشأ", rt.status === 201, JSON.stringify(rt.json).slice(0, 80));
  const teacherId = String(rt.json?.teacher?.id ?? "");
  const s4 = await call(`/api/public/enroll-options?gradeId=${s3grade.id}&subjectId=${phys!.subjectId}`, "GET", undefined, { host });
  check("الخطوة 4: المدرس يظهر لأن نطاقه بيدرّس المادة في الصف", (s4.json.teachers ?? []).some((t: { id: string }) => t.id === teacherId), JSON.stringify(s4.json.teachers));
  const rg = await call("/api/academics", "POST", {
    type: "group", name: "فيزياء موقع", gradeId: s3grade.id, subjectId: phys!.subjectId, teacherId,
    price: 70, teacherPercent: 50, streamId: sciBio!.id, capacity: 1,
    slots: [{ dayOfWeek: 6, start: "17:00", end: "18:30" }],
  }, { token: mgrToken });
  check("مجموعة بموعد اتأنشأت (سعة 1)", rg.status === 201, JSON.stringify(rg.json).slice(0, 80));
  const s5 = await call(`/api/public/enroll-options?gradeId=${s3grade.id}&subjectId=${phys!.subjectId}&teacherId=${teacherId}`, "GET", undefined, { host });
  const chip = (s5.json.groups ?? []).find((g: { groupId: string }) => g.groupId === String(rg.json?.group?.id));
  check("الخطوة 5: chip المواعيد بييجي باليوم/الوقت والمقاعد", !!chip && (chip.slots ?? []).some((s: { label: string }) => s.label.includes("17:00")), JSON.stringify(s5.json.groups).slice(0, 160));

  console.log("\n━━━ 2) التسجيل بالمسار الجديد ━━━");
  const enr = await call("/api/public/enroll", "POST", {
    name: "وليد سعيد الموقع", studentPhone: "01055556666", parentName: "ولي وليد", parentPhone: "01155556666",
    gradeId: s3grade.id, streamId: sciBio!.id, subjectId: phys!.subjectId, groupId: String(rg.json?.group?.id),
  }, { host });
  check("تسجيل من الموقع 201", enr.status === 201, JSON.stringify(enr.json).slice(0, 120));
  const stRow = enr.json?.code ? await db.student.findFirst({ where: { centerId, code: String(enr.json.code) } }) : null;
  const studentId = stRow?.id ?? "";
  check("الطالب متسجل بالصف والشعبة", stRow?.gradeId === s3grade.id && stRow?.streamId === sciBio!.id, `${stRow?.gradeId}/${stRow?.streamId}`);
  const sg = await db.studentGroup.findFirst({ where: { studentId } });
  const ss = await db.studentSubject.findFirst({ where: { studentId }, include: { subject: true } });
  check("العضوية PENDING (مستنية الكاشير) + المادة بالمصفوفة", sg?.status === "PENDING" && sg?.centerId === centerId && ss?.subject.name === "الفيزياء", `${sg?.status}/${ss?.subject.name}`);
  const mirror = await db.student.findUnique({ where: { id: studentId }, select: { subjects: true } });
  check("المرآة اتكتبت للعرض", String(mirror?.subjects ?? "").includes("الفيزياء"));
  const bad = await call("/api/public/enroll", "POST", {
    name: "مجرب بره النطاق", parentName: "ولي", parentPhone: "01177776666",
    gradeId: s3grade.id, subjectId: "xx-not-a-subject",
  }, { host });
  check("مادة بره النطاق → 422", bad.status === 422, JSON.stringify(bad.json).slice(0, 90));
  // المجموعة كملت (سعة 1 والطالب ACTIVE؟ العضوية PENDING مش بتعد — نحط عضوية ACTIVE يدوي ونجرب)
  await db.studentGroup.update({ where: { id: sg!.id }, data: { status: "ACTIVE" } });
  const full = await call("/api/public/enroll", "POST", {
    name: "طالب تاني موقع", parentName: "ولي تاني", parentPhone: "01188887777",
    gradeId: s3grade.id, streamId: sciBio!.id, groupId: String(rg.json?.group?.id),
  }, { host });
  check("مجموعة كملت → 409 برسالة واضحة", full.status === 409, JSON.stringify(full.json).slice(0, 110));

  console.log("\n━━━ 3) الانتشار + الصحة ━━━");
  const pr = await call("/api/admin/propagation", "GET", undefined, { token: adminToken });
  check("الـ16 بند كاملين", pr.status === 200 && (pr.json.items ?? []).length === 16, String((pr.json.items ?? []).length));
  const items = pr.json.items ?? [];
  check("بند المادة×الصف فيه الـ166", items.find((i: { key: string }) => i.key === "subject-grade")?.stats.total === 166, String(items.find((i: { key: string }) => i.key === "subject-grade")?.stats.total));
  check("الصحة: سنتر التسجيل سليم", (pr.json.health ?? []).some((h: { centerName: string; clean: boolean }) => h.centerName === "سنتر التسجيل" && h.clean));
  const dirty = await db.teacher.update({ where: { id: teacherId }, data: { languageSection: null } });
  void dirty;
  const pr2 = await call("/api/admin/propagation", "GET", undefined, { token: adminToken });
  const hRow = (pr2.json.health ?? []).find((h: { centerName: string }) => h.centerName === "سنتر التسجيل");
  check("فجوة القسم اللغوي بتظهر في الصحة فورًا", hRow && !hRow.clean && (hRow.checks ?? []).some((c: { key: string; value: number }) => c.key === "teacher-section" && c.value === 1));

  await db.$disconnect();
  await srv.stop();
  console.log(`\n━━━ النتيجة: ${process.exitCode ? "فشل ✗" : "كله PASS ✓"} ━━━`);
  process.exit(process.exitCode ?? 0);
}

main().catch((e) => { console.error("✗ الاختبار وقع:", e); process.exit(1); });
