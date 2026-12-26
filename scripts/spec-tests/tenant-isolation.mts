/**
 * اختبارات عزل المستأجرين (Tenant Isolation) — إثبات آلي إن سنتر A مبيوصلش
 * لداتا سنتر B بأي شكل: IDs متلاعب بيها، exports، صور إعلانات، سجل الدومينات،
 * وحاجز الهوست في الـ middleware.
 * ------------------------------------------------------------
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/tenant-isolation.mts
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
let stamp = "";
let idA = "", idB = "";
let studentAId = "", studentBId = "";
let imgAId = "", imgBId = "";
let secretA = "", secretB = "";
let domainA = "";

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

/** استدعاء API بجلسة ستاف محفوظة */
async function call(path: string, opts: { as?: string | null; method?: string; body?: unknown; host?: string } = {}): Promise<Response> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const t = opts.as === undefined ? tokens.mgrA : opts.as ? tokens[opts.as] : null;
  if (t) h["cookie"] = `nokhba_session=${t}`;
  if (opts.body !== undefined) h["content-type"] = "application/json";
  const headers: Record<string, string> = { ...h };
  // x-forwarded-host هو اللي بيحدد الهوست في إنتاج Vercel — وundici بيتجاهل host اليدوي
  if (opts.host) headers["x-forwarded-host"] = opts.host;
  return fetch(`${baseUrl}${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
}

/** بذر سنتر كامل باسم/بيانات مميزة — بيرجع معرفاته */
async function seedCenter(tag: "A" | "B") {
  const center = await db.center.create({
    data: {
      name: `سنتر ${tag} سري ${stamp}`,
      slug: `iso-${tag.toLowerCase()}-${stamp}`,
      primaryColor: tag === "A" ? "#111111" : "#222222",
      secondaryColor: "#333333",
    },
  });
  const grade = await db.grade.create({ data: { centerId: center.id, name: `صف ${tag}`, order: 1 } });
  const student = await db.student.create({
    data: {
      centerId: center.id, code: tag === "A" ? "10001" : "20002",
      qrToken: randomBytes(16).toString("hex"),
      name: `طالب${tag}سري${stamp}`,
      phone: tag === "A" ? `0100${stamp.slice(-7)}` : `0111${stamp.slice(-7)}`,
      parentName: `ولي${tag}`, parentPhone: `0122${stamp.slice(-7)}`,
      gradeId: grade.id,
    },
  });
  // إعلان بصورة 1x1 PNG حقيقية — عنوان سري كمؤشر تسريب
  const secretTitle = `إعلان${tag}سري${stamp}`;
  const ann = await db.announcement.create({
    data: {
      centerId: center.id, title: secretTitle, body: "نص سري",
      audienceType: "ALL", audienceName: "كل الطلاب", recipients: 1,
      createdBy: "seed", createdByName: "seed",
      images: {
        create: {
          data: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
            "base64",
          ),
          mimeType: "image/png", byteSize: 70,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      },
    },
  });
  const img = await db.announcementImage.findFirstOrThrow({ where: { announcementId: ann.id } });
  return { center, student, ann, img, secretTitle };
}

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  /* ─── بذر: سنترين منعزلين بالكامل ─── */
  stamp = String(Date.now());
  const A = await seedCenter("A");
  const B = await seedCenter("B");
  idA = A.center.id; idB = B.center.id;
  studentAId = A.student.id; studentBId = B.student.id;
  imgAId = A.img.id; imgBId = B.img.id;
  secretA = A.secretTitle; secretB = B.secretTitle;
  domainA = `center-a-${stamp}.example.com`;

  // مستخدمو ستاف + جلسات مباشرة في الداتابيز (نفس نمط باقي السبيكات)
  const mkUser = async (tag: string, role: string, centerId: string | null) => {
    const u = await db.user.create({
      data: { username: `iso-${tag}-${stamp}`, passwordHash: "x", name: `مستخدم${tag}`, role, centerId, isActive: true },
    });
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: u.id, expiresAt: new Date(Date.now() + 3600_000) } });
    tokens[tag] = token;
    return u;
  };
  await mkUser("mgrA", "MANAGER", idA);
  await mkUser("mgrB", "MANAGER", idB);
  await mkUser("recA", "RECEPTIONIST", idA);
  await mkUser("admin", "ADMIN", null); // أدمن المنصة (بدون سنتر)

  // جلسة بورتال لطالب A
  const portalToken = randomBytes(32).toString("hex");
  await db.studentPortalSession.create({ data: { token: portalToken, studentId: studentAId, expiresAt: new Date(Date.now() + 3600_000) } });
  tokens.portalA = portalToken;

  /* ═══ 1) القوائم بترجع سنترك بس ═══ */
  console.log("\n━━━ 1) القوائم محصورة بالسنتر ━━━");
  const listA = await call("/api/students");
  const listAJson = await listA.json();
  const namesA = JSON.stringify(listAJson);
  check("GET /api/students 200", listA.status === 200);
  check("قايمة طلاب A فيها طالب A", namesA.includes(`طالبAسري${stamp}`));
  check("قايمة طلاب A مفيهاش طالب B (مفيش تسريب)", !namesA.includes(`طالبBسري${stamp}`));
  check("مفيش رقم تليفون طالب B في الرد", !namesA.includes(`0111${stamp.slice(-7)}`));

  /* ═══ 2) IDs متلاعب بيها ═══ */
  console.log("\n━━━ 2) الوصول المباشر لمعرفات سنتر تاني ━━━");
  const getB = await call(`/api/students/${studentBId}`);
  check("GET طالب B بمستخدم A → 404", getB.status === 404, `got ${getB.status}`);
  const patchB = await call(`/api/students/${studentBId}`, { method: "PATCH", body: { name: "اختراق" } });
  check("PATCH طالب B بمستخدم A → مرفوض", [403, 404].includes(patchB.status), `got ${patchB.status}`);
  const bAfter = await db.student.findUnique({ where: { id: studentBId } });
  check("اسم طالب B ماتغيرش في الداتابيز", bAfter?.name === `طالبBسري${stamp}`);
  const payB = await call("/api/payments", { method: "POST", body: { studentId: studentBId, amount: 100, method: "CASH" } });
  check("POST دفعة على طالب B بمستخدم A → مرفوضة", [400, 403, 404].includes(payB.status), `got ${payB.status}`);
  const txnsB = await db.studentTransaction.count({ where: { studentId: studentBId } });
  check("مفيش أي حركة مالية اتسجلت لطالب B", txnsB === 0, `count=${txnsB}`);

  /* ═══ 3) صور الإعلانات (بايتات داخل الداتابيز) ═══ */
  console.log("\n━━━ 3) صور الإعلانات مش بتتسرب بين السنترات ━━━");
  const imgBbyA = await call(`/api/announcements/images/${imgBId}`);
  check("صورة إعلان B بمستخدم ستاف A → 404", imgBbyA.status === 404, `got ${imgBbyA.status}`);
  const imgAbyA = await call(`/api/announcements/images/${imgAId}`);
  check("صورة إعلان A بنفس المستخدم → 200 (control)", imgAbyA.status === 200, `got ${imgAbyA.status}`);
  const imgBbyPortalA = await fetch(`${baseUrl}/api/announcements/images/${imgBId}`, { headers: { cookie: `nokhba_portal=${tokens.portalA}` } });
  check("صورة إعلان B بجلسة بورتال طالب A → 404", imgBbyPortalA.status === 404, `got ${imgBbyPortalA.status}`);
  const annsA = await (await call("/api/announcements")).json();
  check("إعلانات A ظاهرة لستاف A", JSON.stringify(annsA).includes(secretA));
  check("عناوين إعلانات B مش ظاهرة لستاف A", !JSON.stringify(annsA).includes(secretB));

  /* ═══ 4) centerId من الطلب — مرفوض لغير أدمن المنصة ═══ */
  console.log("\n━━━ 4) centerId من البراوزر مش بيتقبل ━━━");
  const repB = await call(`/api/reports?centerId=${idB}`);
  check("reports?centerId=B بمدير A → البيانات بتاعت A بس", repB.status === 200 && !JSON.stringify(await repB.clone().text()).includes(`طالبBسري${stamp}`));
  const backupB = await call(`/api/backup?center=${idB}`);
  check("backup لسنتر B بمدير A → مرفوض", [403, 404].includes(backupB.status), `got ${backupB.status}`);
  const adminAsMgr = await call("/api/admin", { as: "mgrA" });
  check("إدارة المنصة بمدير سنتر → 403", adminAsMgr.status === 403, `got ${adminAsMgr.status}`);
  const addDomainAsMgr = await call("/api/admin/tenant-domains", { as: "mgrA", method: "POST", body: { centerId: idA, domain: "x.example.com" } });
  check("تسجيل دومين بمدير سنتر → 403 (قرار منصة)", addDomainAsMgr.status === 403, `got ${addDomainAsMgr.status}`);

  /* ═══ 5) سجل الدومينات + الهوست جيت ═══ */
  console.log("\n━━━ 5) سجل الدومينات وحاجز الهوست ━━━");
  const reg0 = await call("/api/tenant-registry", { as: null });
  check("السجل مش عام — من غير الهيدر الداخلي = 404 (brief F1)", reg0.status === 404, `got ${reg0.status}`);
  const addDom = await call("/api/admin/tenant-domains", { as: "admin", method: "POST", body: { centerId: idA, domain: domainA } });
  check("أدمن المنصة بيسجل دومين A → 201", addDom.status === 201, `got ${addDom.status} ${JSON.stringify(await addDom.clone().text())}`);
  const domRow = (await addDom.json()).domain;
  // توثيق مباشر في الداتابيز (محاكاة المرور برابط التحقق على الدومين نفسه)
  await db.tenantDomain.update({ where: { id: domRow.id }, data: { verified: true, verifiedAt: new Date() } });
  // السجل بقى إجابة بنعم/لا لهوست واحد بس (brief F1) — الهيدر الداخلي مطلوب، مفيش أي قايمة بترجع
  const reg1 = await fetch(`${baseUrl}/api/tenant-registry?host=${encodeURIComponent(domainA)}`, { headers: { "x-nk-internal": "1" } });
  check("السجل الداخلي بيجاوب {verified:true} للدومين الموثق", reg1.status === 200 && (await reg1.clone().json()).verified === true);
  const regBogus = await fetch(`${baseUrl}/api/tenant-registry?host=bogus-host.example.com`, { headers: { "x-nk-internal": "1" } });
  check("هوست مجهول بيرجع {verified:false} بدون أي قايمة", regBogus.status === 200 && (await regBogus.json()).verified === false);
  const regNoHeader = await fetch(`${baseUrl}/api/tenant-registry`, { headers: { "x-forwarded-host": domainA } });
  check("السجل من غير الهيدر الداخلي = 404 حتى ليهوست موثق", regNoHeader.status === 404);
  const brand = await fetch(`${baseUrl}/api/tenant/branding`, { headers: { "x-forwarded-host": domainA } });
  const brandJson = await brand.json();
  check("branding من دومين A بيرجع هوية السنتر", brandJson.tenant?.centerId === idA || brandJson.tenant?.name?.includes("سنتر A"), JSON.stringify(brandJson).slice(0, 120));
  // الهوست المجهول مبيوصلش لراوت البراندنغ أصلًا — الحاجز بيحجبه قبل الراوت (404 HTML)
  const brandUnknown = await fetch(`${baseUrl}/api/tenant/branding`, { headers: { "x-forwarded-host": "unknown-host.example.com" } });
  check("branding من هوست مجهول → محجوبة 404 قبل الراوت", brandUnknown.status === 404, `got ${brandUnknown.status}`);

  // حاجز الهوست: طلب بهوست مسجل يعدّي، ومجهول يتحجب 404 قبل أي راوت
  // (undici بيتجاهل هيدر host اليدوي — x-forwarded-host هو القناة المعتمدة زي إنتاج Vercel بالظبط)
  const viaKnown = await fetch(`${baseUrl}/api/students`, { headers: { "x-forwarded-host": domainA, cookie: `nokhba_session=${tokens.mgrA}` } });
  check("طلبات عبر دومين موثّق بتعدّي الحاجز", viaKnown.status === 200, `got ${viaKnown.status}`);
  const viaKnown2 = await fetch(`${baseUrl}/`, { headers: { "x-forwarded-host": domainA } });
  check("الصفحة الرئيسية عبر دومين موثّق ✓", viaKnown2.status === 200);
  const viaEvil = await fetch(`${baseUrl}/api/students`, { headers: { "x-forwarded-host": "evil-tenant.example.com", cookie: `nokhba_session=${tokens.mgrA}` } });
  check("هوست مجهول → 404 محجوبة قبل الراوت", viaEvil.status === 404, `got ${viaEvil.status}`);
  const evilBody = await viaEvil.text();
  check("صفحة الحجب مفيهاش أي داتا (ولا اسم ولا طالب)", !evilBody.includes(`طالبAسري${stamp}`) && !evilBody.includes(idA));
  const viaEvil2 = await fetch(`${baseUrl}/api/announcements/images/${imgAId}`, { headers: { "x-forwarded-host": "evil-tenant.example.com", cookie: `nokhba_session=${tokens.mgrA}` } });
  check("حتى صور سنتر نفسه محجوبة على هوست مجهول", viaEvil2.status === 404, `got ${viaEvil2.status}`);

  /* ═══ 5.5) الموقع العام للسنتر (/center-home + preview + site-profile) ═══ */
  console.log("\n━━━ 5.5) الموقع العام للسنتر ━━━");
  // "/" على دومين موثّق = موقع السنتر (مش صفحة المنصة)
  const siteA = await fetch(`${baseUrl}/`, { headers: { "x-forwarded-host": domainA } });
  const siteHtml = await siteA.text();
  check("الرئيسية على دومين A بترندر موقع السنتر (اسمه ظاهر)", siteA.status === 200 && siteHtml.includes(`سنتر A سري ${stamp}`), `got ${siteA.status}`);
  check("الرئيسية على دومين A مفيهاش هويّة صفحة المنصة", !siteHtml.includes("طبقة إدارة واحدة"));
  // "/" على هوست المنصة = صفحة المنصة زي ما هي
  const platHome = await fetch(`${baseUrl}/`);
  const platHtml = await platHome.text();
  check("الرئيسية على هوست المنصة بتفضل صفحة المنصة", platHome.status === 200 && platHtml.includes("طبقة إدارة واحدة"));
  check("الرئيسية على المنصة مفيهاش اسم سنتر A", !platHtml.includes(`سنتر A سري ${stamp}`));
  // /center-home مباشرة على هوست المنصة → 404
  const directHome = await fetch(`${baseUrl}/center-home`);
  check("/center-home على هوست المنصة → 404", directHome.status === 404, `got ${directHome.status}`);
  // معاينة الأدمن بس
  const prevAnon = await fetch(`${baseUrl}/preview/${A.center.slug}`);
  check("/preview بدون جلسة → 404", prevAnon.status === 404, `got ${prevAnon.status}`);
  const prevMgr = await call(`/preview/${A.center.slug}`, { as: "mgrA" });
  check("/preview بمدير سنتر → 404", prevMgr.status === 404, `got ${prevMgr.status}`);
  const prevAdmin = await call(`/preview/${A.center.slug}`, { as: "admin" });
  const prevHtml = await prevAdmin.text();
  check("/preview بأدمن المنصة → 200 وموقع A", prevAdmin.status === 200 && prevHtml.includes(`سنتر A سري ${stamp}`), `got ${prevAdmin.status}`);
  // محتوى الموقع: قراءة للمدير + تعديل + ظهور حي + تحكم الأعلام
  const profGet = await call("/api/center/site-profile", { as: "mgrA" });
  check("GET site-profile لمدير سنتره → 200", profGet.status === 200, `got ${profGet.status}`);
  const profPatch = await call("/api/center/site-profile", {
    as: "mgrA", method: "PATCH",
    body: { profile: { teachers: [{ subject: "فيزياء", names: [`أستاذسري${stamp}`] }], branches: [{ label: "فرع", address: `عنوانسري${stamp}` }] } },
  });
  check("PATCH profile بمدير سنتره → 200", profPatch.status === 200, `got ${profPatch.status}`);
  const withTeachers = await fetch(`${baseUrl}/`, { headers: { "x-forwarded-host": domainA } });
  const withTeachersHtml = await withTeachers.text();
  check("المحتوى الجديد ظاهر في موقع السنتر", withTeachersHtml.includes(`أستاذسري${stamp}`) && withTeachersHtml.includes(`عنوانسري${stamp}`));
  const flagOff = await call("/api/center/site-profile", { as: "mgrA", method: "PATCH", body: { flags: [{ key: "site_teachers", enabled: false }] } });
  check("إطفاء site_teachers بمدير السنتر → 200", flagOff.status === 200, `got ${flagOff.status}`);
  const withoutTeachers = await fetch(`${baseUrl}/`, { headers: { "x-forwarded-host": domainA } });
  const withoutTeachersHtml = await withoutTeachers.text();
  check("قسم المدرسين اختفى من الموقع بعد الإطفاء", !withoutTeachersHtml.includes(`أستاذسري${stamp}`));
  check("باقي المحتوى مازال ظاهر (العلم محدود النطاق)", withoutTeachersHtml.includes(`عنوانسري${stamp}`));
  const badFlag = await call("/api/center/site-profile", { as: "mgrA", method: "PATCH", body: { flags: [{ key: "dynamic_qr", enabled: false }] } });
  check("مفتاح غير site_* مرفوض من راوت الموقع → 400", badFlag.status === 400, `got ${badFlag.status}`);
  const recPatch = await call("/api/center/site-profile", { as: "recA", method: "PATCH", body: { profile: {} } });
  check("PATCH بموظف استقبال → 403", recPatch.status === 403, `got ${recPatch.status}`);
  const flagOn = await call("/api/center/site-profile", { as: "mgrA", method: "PATCH", body: { flags: [{ key: "site_teachers", enabled: true }] } });
  check("إرجاع site_teachers شغال تاني → 200", flagOn.status === 200, `got ${flagOn.status}`);

  /* ═══ 6) مستأجر تاني (B) مش شايف A — الاتجاه المعاكس ═══ */
  console.log("\n━━━ 6) العزل في الاتجاه المعاكس ━━━");
  const listB = await call("/api/students", { as: "mgrB" });
  const listBJson = await listB.json();
  check("طلاب B ظاهرين لمدير B", JSON.stringify(listBJson).includes(`طالبBسري${stamp}`));
  check("طلاب A مش ظاهرين لمدير B", !JSON.stringify(listBJson).includes(`طالبAسري${stamp}`));
  const getA = await call(`/api/students/${studentAId}`, { as: "mgrB" });
  check("GET طالب A بمدير B → 404", getA.status === 404, `got ${getA.status}`);

  /* ─── الخلاصة ─── */
  console.log(`\n━━━ النتيجة: ${passed} PASS / ${failed} FAIL ━━━`);
  if (failures.length) { console.log("الفشل:"); for (const f of failures) console.log(`  - ${f}`); }
  await db.$disconnect();
  await srv.stop();
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => {
  console.error("انفجر السكريبت:", e);
  try { await db?.$disconnect(); await srv?.stop(); } catch { /* ignore */ }
  process.exit(1);
});
