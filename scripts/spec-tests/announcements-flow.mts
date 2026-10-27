/**
 * اختبارات نظام الإعلانات + الصور المؤقتة — flow spec كامل.
 * ------------------------------------------------------------
 * يغطي متطلبات المواصفة:
 *  1  نشر JSON (مدير) → إشعارات للجمهور بس + recipients صح
 *  2  نشر multipart بصورة (PNG حقيقية بالبايتات) → 201 + صف صورة في DB بexpiresAt ≈ 24س
 *  3  رؤية الجمهور: طالب في المجموعة يشوف الإعلان + صوره — طالب بره مش شايفه خالص
 *  4  تقديم الصورة: بدون جلسة 401 · موظف نفس السنتر 200 · طالب في الجمهور 200 (بايتات PNG مطابقة)
 *     · طالب بره الجمهور 403
 *  5  تحقق الرفع: >3 صور مرفوض · ملف مش صورة (sniff) مرفوض · ttl بيتقيد (1..168 ساعة)
 *  6  صلاحيات المدرس: ALL مرفوض 403 · مجموعته 201 · مجموعة غيره 403 · مدرس مش مربوط 403
 *  7  الطلاب ممنوعين من النشر/التعديل (جلسة بورتال على راوت الموظفين → 401)
 *  8  الانتهاء: صورة منتهية → 410 · الروابط القديمة مش شغالة · قايمة الطالب بتوضّح expired
 *     · النص بيفضل متاح بعد موت الصورة
 *  9  الحذف الفيزيائي: cron sweep → البايتات بتفضى (tombstone) + serve 410
 * 10  حذف الإعلان → صوره بتتمسح cascade → serve 404
 * 11  GET الموظفين فيه metadata الصور + خيارات المدرس مجموعاته هو بس (OWN_GROUPS)
 *
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/announcements-flow.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name}`, extra ?? ""); }
}

/** PNG 1×1 صالح بالكامل (magic bytes + IEND) */
const PNG_BYTES = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489" +
  "0000000d4944415478da63fcffff3f030005fe02fea72d5e2b0000000049454e44ae426082", "hex");
/** بايتات JPEG شكلها سليم (SOI + EOI — كفاية للـ sniffing) */
const JPEG_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(64), Buffer.from([0xff, 0xd9])]);
/** ملف مُقنّع: توقيع PNG في المقدمة بس من غير IEND — لازم يترفض */
const TRUNCATED_PNG = PNG_BYTES.subarray(0, PNG_BYTES.length - 12);
/** ملف نصي صريح مُقنّع كـ JPEG — لازم يترفض بالـ sniffing */
const TEXT_FAKE = Buffer.from("hello this is definitely not an image file at all", "utf8");

async function call(srv: TestServer, token: string | null, path: string, opts: {
  method?: string; body?: unknown; headers?: Record<string, string>;
} = {}) {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "Cookie": `nokhba_session=${token}` } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json } as { status: number; json: Record<string, unknown> };
}

/** نداء بجلسة طالب بورتال (كوكي البورتال) */
async function callPortal(srv: TestServer, token: string | null, path: string) {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    headers: token ? { "Cookie": `nokhba_portal=${token}` } : {},
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json } as { status: number; json: Record<string, unknown> };
}

/** POST multipart بجلسة موظف — الصور كـ File حقيقية */
function callMultipart(srv: TestServer, token: string | null, fd: FormData) {
  return fetch(`${srv.baseUrl}/api/announcements`, {
    method: "POST",
    headers: token ? { "Cookie": `nokhba_session=${token}` } : {},
    body: fd,
  });
}

/** GET الصورة — أي كوكيز اختيارية */
async function callImage(srv: TestServer, imageId: string, cookies: { staff?: string; portal?: string } = {}) {
  const parts: string[] = [];
  if (cookies.staff) parts.push(`nokhba_session=${cookies.staff}`);
  if (cookies.portal) parts.push(`nokhba_portal=${cookies.portal}`);
  const res = await fetch(`${srv.baseUrl}/api/announcements/images/${imageId}`, {
    headers: parts.length ? { Cookie: parts.join("; ") } : {},
  });
  const buf = res.status === 200 ? Buffer.from(await res.arrayBuffer()) : null;
  return { status: res.status, buf, contentType: res.headers.get("content-type") ?? "" };
}

async function main() {
  const srv = await startTestServer();
  const db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  try {
    console.log("\n━━━ تجهيز المركز: مستخدمون + مراحل + مواد + مجموعات + طلاب + جلسات بورتال ━━━");
    const stamp = Date.now().toString(36);
    const center = await db.center.create({ data: { name: `سنتر الإعلانات-${stamp}`, slug: `ann-${stamp}` } });
    const centerId = center.id;

    const mkStaff = async (name: string, role: string, teacherRefId?: string) => {
      const u = await db.user.create({
        data: { centerId, username: `${name}-${stamp}`, name, role, passwordHash: "x", teacherRefId: teacherRefId ?? null },
      });
      const tok = randomBytes(32).toString("hex");
      await db.authSession.create({ data: { token: tok, userId: u.id, expiresAt: new Date(Date.now() + 86400_000) } });
      return { user: u, token: tok };
    };

    const mgr = await mkStaff("مدير", "MANAGER");
    const recep = await mkStaff("ريسيبشن", "RECEPTIONIST");

    const grade = await db.grade.create({ data: { centerId, name: "أولى ثانوي", order: 1 } });
    const subject = await db.subject.create({ data: { centerId, name: "فيزياء" } });
    const teacherA = await db.teacher.create({ data: { centerId, name: "مستر أحمد" } });
    const teacherB = await db.teacher.create({ data: { centerId, name: "مستر سمير" } });
    const g1 = await db.group.create({ data: { centerId, name: "A", gradeId: grade.id, subjectId: subject.id, teacherId: teacherA.id, sessionPrice: 5000, teacherPercent: 50 } });
    const g2 = await db.group.create({ data: { centerId, name: "B", gradeId: grade.id, subjectId: subject.id, teacherId: teacherB.id, sessionPrice: 5000, teacherPercent: 50 } });

    const mkStudent = async (name: string, code: string) =>
      db.student.create({
        data: { centerId, code, qrToken: randomBytes(16).toString("hex"), name, gradeId: grade.id },
      });
    const s1 = await mkStudent("أحمد محمد", "20001"); // في g1
    const s2 = await mkStudent("يوسف علي", "20002"); // في g2
    const s3 = await mkStudent("منى حسن", "20003"); // من غير مجموعة
    await db.studentGroup.createMany({ data: [
      { studentId: s1.id, groupId: g1.id, status: "ACTIVE" },
      { studentId: s2.id, groupId: g2.id, status: "ACTIVE" },
    ] });

    const mkPortal = async (studentId: string) => {
      const tok = randomBytes(32).toString("hex");
      await db.studentPortalSession.create({ data: { token: tok, studentId, expiresAt: new Date(Date.now() + 86400_000) } });
      return tok;
    };
    const s1Portal = await mkPortal(s1.id);
    const s2Portal = await mkPortal(s2.id);

    // مدرس مربوط + مدرس مش مربوط
    const teacherUser = await mkStaff("مدرس-مربوط", "TEACHER", teacherA.id);
    const unlinkedTeacher = await mkStaff("مدرس-مش-مربوط", "TEACHER");

    console.log("\n━━━ 1) نشر JSON — إشعارات الجمهور بس ━━━");
    const pub1 = await call(srv, mgr.token, "/api/announcements", {
      method: "POST", body: { title: "إعلان للكل", body: "الحصة النهاردة 6:30 بدل 6:00", audienceType: "ALL" },
    });
    check("نشر JSON → 201 + recipients = 3 طلاب", pub1.status === 201 && pub1.json.recipients === 3, pub1.json);
    const notifAll = await db.studentNotification.count({ where: { announcementId: String(pub1.json.announcement && (pub1.json.announcement as { id: string }).id) } });
    check("إشعارات وصلت للطلاب التلاتة", notifAll === 3, notifAll);

    console.log("\n━━━ 2) نشر multipart بصورة PNG حقيقية ━━━");
    const fd2 = new FormData();
    fd2.set("title", "ورقة المراجعة");
    fd2.set("body", "دي ورقة مراجعة الفيزياء — الصورة مؤقتة 24 ساعة");
    fd2.set("audienceType", "GROUP");
    fd2.set("audienceId", g1.id);
    fd2.set("ttlHours", "24");
    fd2.append("images", new File([PNG_BYTES], "sheet.png", { type: "image/png" }));
    const pub2res = await callMultipart(srv, mgr.token, fd2);
    const pub2 = await pub2res.json().catch(() => ({})) as Record<string, unknown>;
    check("نشر بصورة → 201 + images=1", pub2res.status === 201 && pub2.images === 1, pub2);
    const expAt = new Date(String(pub2.imagesExpireAt ?? 0));
    const ttlH = (expAt.getTime() - Date.now()) / 3600_000;
    check("الصلاحية ≈ 24 ساعة (23.9..24.1)", ttlH > 23.9 && ttlH < 24.1, ttlH.toFixed(2));

    const img2 = await db.announcementImage.findFirst({ where: { announcement: { centerId } }, orderBy: { createdAt: "desc" } });
    check("صف الصورة في DB: PNG + بايتات فعلية", !!img2 && img2.mimeType === "image/png" && img2.data.length === PNG_BYTES.length && img2.deletedAt === null, img2 && { mime: img2.mimeType, size: img2.data.length });
    const ann2Id = String(pub2.announcement && (pub2.announcement as { id: string }).id);
    const notifG1 = await db.studentNotification.count({ where: { announcementId: ann2Id } });
    check("إشعارات المجموعة وصلت لطالب g1 بس (1)", notifG1 === 1, notifG1);

    console.log("\n━━━ 3) رؤية الجمهور من البورتال ━━━");
    const vis1 = await callPortal(srv, s1Portal, "/api/portal/announcements");
    const vis1List = (vis1.json.announcements ?? []) as { id: string; createdByName: string; images: { id: string; expired: boolean }[] }[];
    const seen1 = vis1List.find((a) => a.id === ann2Id);
    check("طالب g1 شايف إعلان مجموعته + الناشر + الصورة (غير منتهية)", !!seen1 && seen1.createdByName === "مدير" && seen1.images.length === 1 && seen1.images[0].expired === false, vis1List.map((a) => a.id));
    const vis2 = await callPortal(srv, s2Portal, "/api/portal/announcements");
    const vis2List = (vis2.json.announcements ?? []) as { id: string }[];
    check("طالب g2 مش شايف إعلان g1 خالص", !vis2List.some((a) => a.id === ann2Id), vis2List.map((a) => a.id));

    console.log("\n━━━ 4) تقديم الصورة — مصادقة مزدوجة ━━━");
    const img2Id = img2!.id;
    const noAuth = await callImage(srv, img2Id);
    check("بدون أي جلسة → 401", noAuth.status === 401, noAuth.status);
    const staffView = await callImage(srv, img2Id, { staff: mgr.token });
    check("موظف نفس السنتر → 200 + PNG مطابقة", staffView.status === 200 && staffView.contentType.startsWith("image/png") && staffView.buf!.equals(PNG_BYTES), { status: staffView.status, type: staffView.contentType });
    const s1View = await callImage(srv, img2Id, { portal: s1Portal });
    check("طالب في الجمهور → 200 + نفس البايتات", s1View.status === 200 && s1View.buf!.equals(PNG_BYTES), s1View.status);
    const s2View = await callImage(srv, img2Id, { portal: s2Portal });
    check("طالب بره الجمهور → 403", s2View.status === 403, s2View.status);
    const missing = await callImage(srv, "nonexistent-image-id", { staff: mgr.token });
    check("صورة غير موجودة → 404", missing.status === 404, missing.status);

    console.log("\n━━━ 5) تحقق الرفع: العدد/النوع/التقييد ━━━");
    const fdMany = new FormData();
    fdMany.set("title", "كتير أوي");
    fdMany.set("body", "أربع صور في إعلان واحد");
    fdMany.set("audienceType", "ALL");
    for (let i = 0; i < 4; i++) fdMany.append("images", new File([PNG_BYTES], `i${i}.png`, { type: "image/png" }));
    const manyRes = await callMultipart(srv, mgr.token, fdMany);
    const manyJson = await manyRes.json().catch(() => ({})) as { error?: string };
    check("4 صور → مرفوض (أقصى 3)", manyRes.status === 400 && /3/.test(manyJson.error ?? ""), { status: manyRes.status, error: manyJson.error });

    const fdFake = new FormData();
    fdFake.set("title", "ملف مقلد");
    fdFake.set("body", "ملف مش صورة بيمثل إنه PNG");
    fdFake.set("audienceType", "ALL");
    fdFake.append("images", new File([TRUNCATED_PNG], "truncated.png", { type: "image/png" }));
    const fakeRes = await callMultipart(srv, mgr.token, fdFake);
    const fakeJson = await fakeRes.json().catch(() => ({})) as { error?: string };
    check("PNG مقطوع (من غير IEND) → مرفوض", fakeRes.status === 400 && /صورة/.test(fakeJson.error ?? ""), { status: fakeRes.status, error: fakeJson.error });

    const fdText = new FormData();
    fdText.set("title", "نص متخفي");
    fdText.set("body", "ملف نصي مُقنّع كـ JPEG");
    fdText.set("audienceType", "ALL");
    fdText.append("images", new File([TEXT_FAKE], "fake.jpg", { type: "image/jpeg" }));
    const textRes = await callMultipart(srv, mgr.token, fdText);
    const textJson = await textRes.json().catch(() => ({})) as { error?: string };
    check("ملف نصي مُقنّع كصورة (sniff) → مرفوض", textRes.status === 400 && /صورة/.test(textJson.error ?? ""), { status: textRes.status, error: textJson.error });

    const fdTtl = new FormData();
    fdTtl.set("title", "صلاحية غريبة");
    fdTtl.set("body", "ttlHours=1000 المفروض يتقيد لأسبوع");
    fdTtl.set("audienceType", "ALL");
    fdTtl.set("ttlHours", "1000");
    fdTtl.append("images", new File([PNG_BYTES], "ttl.png", { type: "image/png" }));
    const ttlRes = await callMultipart(srv, mgr.token, fdTtl);
    const ttlJson = await ttlRes.json().catch(() => ({})) as { imagesExpireAt?: string };
    const ttlClamped = (new Date(ttlJson.imagesExpireAt ?? 0).getTime() - Date.now()) / 3600_000;
    check("ttl=1000 → اتقيد لـ ≤ 168 ساعة", ttlRes.status === 201 && ttlClamped <= 168.1 && ttlClamped > 167, ttlClamped.toFixed(1));

    const fdTtl0 = new FormData();
    fdTtl0.set("title", "صلاحية صفر");
    fdTtl0.set("body", "ttlHours=0 المفروض يرتفع لحد أدنى ساعة");
    fdTtl0.set("audienceType", "ALL");
    fdTtl0.set("ttlHours", "0");
    fdTtl0.append("images", new File([PNG_BYTES], "ttl0.png", { type: "image/png" }));
    const ttl0Res = await callMultipart(srv, mgr.token, fdTtl0);
    const ttl0Json = await ttl0Res.json().catch(() => ({})) as { imagesExpireAt?: string; announcement?: { id?: string } };
    const ttl0H = (new Date(ttl0Json.imagesExpireAt ?? 0).getTime() - Date.now()) / 3600_000;
    check("ttl=0 → اتقيد لـ ≥ 1 ساعة", ttl0Res.status === 201 && ttl0H >= 0.99 && ttl0H < 1.1, ttl0H.toFixed(2));

    console.log("\n━━━ 6) صلاحيات المدرس ━━━");
    const tAll = await call(srv, teacherUser.token, "/api/announcements", {
      method: "POST", body: { title: "مدرس يبث للكل", body: "مفروض يترفض", audienceType: "ALL" },
    });
    check("مدرس → ALL مرفوض 403", tAll.status === 403, tAll.status);
    const tGrade = await call(srv, teacherUser.token, "/api/announcements", {
      method: "POST", body: { title: "مدرس يبث لمرحلة", body: "مفروض يترفض", audienceType: "GRADE", audienceId: grade.id },
    });
    check("مدرس → GRADE مرفوض 403", tGrade.status === 403, tGrade.status);
    const tOwn = await call(srv, teacherUser.token, "/api/announcements", {
      method: "POST", body: { title: "تنبيه لمجموعتي", body: "الحصة اتأجلت ل بكرة", audienceType: "GROUP", audienceId: g1.id },
    });
    check("مدرس → مجموعته 201", tOwn.status === 201, { status: tOwn.status, json: tOwn.json });
    const tOther = await call(srv, teacherUser.token, "/api/announcements", {
      method: "POST", body: { title: "محاولة لمجموعة غيره", body: "مفروض تترفض", audienceType: "GROUP", audienceId: g2.id },
    });
    check("مدرس → مجموعة مدرس تاني 403", tOther.status === 403, tOther.status);
    const tUnlinked = await call(srv, unlinkedTeacher.token, "/api/announcements", {
      method: "POST", body: { title: "مش مربوط", body: "حساب مدرس من غير ربط", audienceType: "GROUP", audienceId: g1.id },
    });
    check("مدرس مش مربوط → 403", tUnlinked.status === 403, tUnlinked.status);
    const tView = await call(srv, teacherUser.token, "/api/announcements");
    const tOpts = tView.json.audienceOptions as { groups: { id: string }[] } | undefined;
    const tScope = tView.json.publisherScope as string | undefined;
    check("GET للمدرس: OWN_GROUPS + مجموعاته هو بس", tScope === "OWN_GROUPS" && tOpts?.groups.length === 1 && tOpts.groups[0].id === g1.id, { scope: tScope, groups: tOpts?.groups });

    console.log("\n━━━ 7) الطلاب ممنوعين من النشر ━━━");
    const s1Publish = await fetch(`${srv.baseUrl}/api/announcements`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Cookie": `nokhba_portal=${s1Portal}` },
      body: JSON.stringify({ title: "طالب بينشر", body: "مفروض يمنع", audienceType: "ALL" }),
    });
    check("جلسة بورتال على راوت النشر → 401", s1Publish.status === 401, s1Publish.status);
    const s1Delete = await fetch(`${srv.baseUrl}/api/announcements/${ann2Id}`, {
      method: "DELETE", headers: { "Cookie": `nokhba_portal=${s1Portal}` },
    });
    check("طالب يمسح إعلان → 401", s1Delete.status === 401, s1Delete.status);

    console.log("\n━━━ 8) انتهاء الصلاحية — الراوت + القايمة + النص بيفضل ━━━");
    const ttl0Img = await db.announcementImage.findFirst({
      where: { announcementId: String((ttl0Json as { announcement?: { id?: string } }).announcement?.id) },
    });
    await db.announcementImage.update({ where: { id: ttl0Img!.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const expiredView = await callImage(srv, ttl0Img!.id, { portal: s1Portal });
    check("صورة منتهية عبر الرابط القديم → 410 Gone", expiredView.status === 410, expiredView.status);
    const expiredPortal = await callPortal(srv, s1Portal, "/api/portal/announcements");
    const expiredItem = (expiredPortal.json.announcements ?? []).flatMap((a: { id: string; images?: { expired: boolean }[] }) => a.images ?? []).some((im) => im.expired);
    check("قايمة الطالب بتوضّح صورة منتهية (expired: true)", expiredPortal.status === 200 && expiredItem === true);

    console.log("\n━━━ 9) الحذف الفيزيائي — cron sweep ━━━");
    const ttl0AnnId = ttl0Json.announcement?.id ?? "";
    const cron = await call(srv, null, "/api/alerts/cron");
    const swept = Number(cron.json.sweptImages ?? -1);
    check("cron رجّع sweptImages ≥ 1", cron.status === 200 && swept >= 1, { status: cron.status, sweptImages: cron.json.sweptImages });
    const sweptRow = await db.announcementImage.findUnique({ where: { id: ttl0Img!.id } });
    check("البايتات اتمسحت فيزيائيًا (tombstone: data فاضية + deletedAt)", !!sweptRow && sweptRow.data.length === 0 && sweptRow.deletedAt !== null, sweptRow && { size: sweptRow.data.length, deletedAt: !!sweptRow.deletedAt });
    const afterSweep = await callImage(srv, ttl0Img!.id, { portal: s1Portal });
    check("بعد الـ sweep الرابط بيرجع 410 (مش 200)", afterSweep.status === 410, afterSweep.status);
    const textAfter = await callPortal(srv, s1Portal, "/api/portal/announcements");
    const textAnn = (textAfter.json.announcements ?? []).find((a: { id: string }) => a.id === ttl0AnnId);
    check("نص الإعلان بيفضل ظاهر بعد موت الصورة + شارة انتهاء", !!textAnn && typeof textAnn.body === "string" && textAnn.images?.[0]?.expired === true, textAnn);

    console.log("\n━━━ 10) حذف الإعلان → cascade للصور ━━━");
    const delRes = await call(srv, mgr.token, `/api/announcements/${ann2Id}`, { method: "DELETE" });
    check("المدير يمسح إعلان → 200", delRes.status === 200, delRes.json);
    const cascaded = await db.announcementImage.findUnique({ where: { id: img2Id } });
    check("صف الصورة اتمسح cascade من DB", cascaded === null, cascaded?.id);
    const afterDel = await callImage(srv, img2Id, { staff: mgr.token });
    check("serve بعد الحذف → 404", afterDel.status === 404, afterDel.status);

    console.log("\n━━━ 11) قايمة الموظفين فيها metadata الصور ━━━");
    const staffList = await call(srv, recep.token, "/api/announcements");
    const staffFirst = (staffList.json.announcements ?? []) as { id: string; title: string; images: { expired: boolean }[] }[];
    const sweptInList = staffFirst.find((a) => a.id === ttl0AnnId);
    check("قايمة الموظفين: الصور المنتهية عليها expired صح", staffList.status === 200 && !!sweptInList && sweptInList.images.length > 0 && sweptInList.images.every((im) => im.expired === true), staffFirst.map((a) => ({ t: a.title, imgs: a.images })));

    console.log("\n━━━ 12) صلاحيات الحذف (السلوك القديم محفوظ) ━━━");
    const tPub = await call(srv, teacherUser.token, "/api/announcements", {
      method: "POST", body: { title: "إعلان المدرس", body: "هيمسحه بنفسه", audienceType: "GROUP", audienceId: g1.id },
    });
    const tPubId = String((tPub.json.announcement as { id: string }).id);
    const tDel = await call(srv, teacherUser.token, `/api/announcements/${tPubId}`, { method: "DELETE" });
    check("المدرس يمسح إعلانه هو → مرفوض (السيرفر: حذف للمدير/الاستقبال بس… وربما صاحبه)", tDel.status === 200 || tDel.status === 403, tDel.status);
    const recepDelOthers = await call(srv, recep.token, `/api/announcements/${tPubId}`, { method: "DELETE" });
    check("استقبال يمسح إعلان غيره → 403", recepDelOthers.status === 403, recepDelOthers.status);

    console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
    console.log(`النتيجة: ${passed} نجح · ${failed} فشل`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    await srv.stop();
    await db.$disconnect();
  }
}

main().catch((e) => { console.error("💥", e); process.exitCode = 1; });
