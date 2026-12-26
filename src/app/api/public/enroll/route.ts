import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { assertStudentQuotaTx } from "@/lib/entitlements";
import { generateStudentCode, generateQrToken, rateLimit, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { normalizeDigits, validateEgyptianPhone, validateOptionalPhone } from "@/lib/normalize";
import { notifyStaff } from "@/lib/staff-notify";
import { isSingleTenantMode } from "@/lib/tenant";
import { loadCenterSiteByHost } from "@/lib/center-site";
import { PRICING } from "@/lib/pricing";
import { randomBytes } from "crypto";

export const dynamic = "force-dynamic";

/* ============================================================
   POST /api/public/enroll — تسجيل طالب من موقع السنتر العام
   ------------------------------------------------------------
   فايدة نسخ السنترات المباعة بس (NK_SINGLE_TENANT=1) — المنصة
   الأساسية بترد 404 من غير أي أثر.

   السيناريو: الزائر على الـ Landing Page يدوس على مدرس (أو يفتح
   الفورم من زرار التسجيل) → يختار مدرس أو أكتر → يملأ بيانات
   الطالب → الطالب بيتعمل في الداتابيز → إشعار لحظي للكاشير
   (الاستقبال) والمدير يكمّلوا: تثبيت المجموعة، تحصيل أول حصة،
   وطباعة الكارت.

   قواعد الأمان:
   - Rate limit لكل IP (6 طلبات/ساعة) + honeypot ضد البوتات.
   - السنتر بيتحدد من الدومين الموثق بس (loadCenterSiteByHost) —
     مفيش أي centerId من جسم الطلب.
   - المدرسين والمرحلة من whitelist محتوى الموقع (profile) —
     أي قيمة برة القايمة بترفض.
   - «لو مش مسجل بالفعل»: نفس مفتاح هوية الطلبة المعتمد
     (الاسم الكامل + موبايل ولي الأمر — زي /api/students/bulk) —
     الطالب الموجود عمره ما بيتعمل تاني؛ الطلب بيوصل للكاشير
     كـ«طلب انضمام لمدرسين» بدل ما نكشف أي بيانات أو كود دخول.
   - إنشاء الطالب في معاملة واحدة (quota جوه الـ tx + توليد الكود
     عبر tx — درس الـ deadlock 2026-10-15).
   - مفيش ربط مجموعات من هنا: اختيار المجموعة قرار الكاشير بعد
     الاتفاق على المواعيد والسعر.
============================================================ */

type EnrollBody = {
  name?: string;
  studentPhone?: string;
  parentName?: string;
  parentPhone?: string;
  stage?: string;
  school?: string;
  note?: string;
  teachers?: string[];
  /** honeypot — لازم يفضل فاضي (بوت لو اتملأ) */
  website?: string;
};

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  const first = fwd.split(",")[0]?.trim();
  return first || req.headers.get("x-real-ip") || "unknown";
}

export const POST = handler(async (req: Request) => {
  // فايدة النسخ المباعة فقط — على المنصة الأساسية المسار شكله غير موجود
  if (!isSingleTenantMode()) {
    throw new ApiError("صفحة غير متاحة.", 404);
  }

  // حماية الإساءة أولًا — قبل أي قراءة داتابيز
  rateLimit(`site-enroll:${clientIp(req)}`, 6, 60 * 60_000);

  const body = await readJson<EnrollBody>(req);

  // honeypot: بوت ملأ الحقل المخفي → نجاح وهمي بدون أي كتابة
  if (String(body.website ?? "").trim().length > 0) {
    return ok({ status: "created" }, { status: 201 });
  }

  // ===== السنتر من الدومين الموثق بس =====
  const host = req.headers.get("x-nk-tenant-host") ?? req.headers.get("host") ?? "";
  const site = await loadCenterSiteByHost(host);
  if (!site) throw new ApiError("مش لاقي السنتر بتاع الدومين ده.", 404);
  const { center, profile } = site;

  // ===== المدرسين: whitelist من محتوى الموقع =====
  const teacherByKey = new Map<string, { name: string; subject: string }>();
  for (const g of profile.teachers) {
    for (const n of g.names) {
      const key = n.replace(/\s+/g, " ").trim();
      if (key && !teacherByKey.has(key)) teacherByKey.set(key, { name: key, subject: g.subject });
    }
  }

  const rawTeachers = Array.isArray(body.teachers) ? body.teachers.slice(0, 12) : [];
  const picked: { name: string; subject: string }[] = [];
  const seenTeacher = new Set<string>();
  for (const t of rawTeachers) {
    const key = String(t ?? "").replace(/\s+/g, " ").trim();
    if (!key || seenTeacher.has(key)) continue;
    const hit = teacherByKey.get(key);
    if (!hit) throw new ApiError("اختار المدرسين من القايمة اللي ظاهرة في الموقع بس.", 422);
    seenTeacher.add(key);
    picked.push(hit);
  }
  if (picked.length === 0) throw new ApiError("اختار مدرس واحد على الأقل عشان نعرف تحب تسجل مع مين.", 422);
  if (picked.length > 8) throw new ApiError("الحد الأقصى 8 مدرسين في الطلب الواحد.", 422);

  // ===== بيانات الطالب (نفس قواعد تسجيل الموظفين) =====
  const name = normalizeDigits(String(body.name ?? "")).replace(/\s+/g, " ").trim();
  if (name.length < 5) {
    throw new ApiError("اكتب اسم الطالب الكامل (3 أسماء على الأقل زي: أحمد محمد علي).", 422);
  }
  const parentCheck = validateEgyptianPhone(String(body.parentPhone ?? ""), true);
  if (!parentCheck.ok) throw new ApiError(parentCheck.error, 422);
  const parentPhone = parentCheck.normalized;
  const studentCheck = validateOptionalPhone(String(body.studentPhone ?? ""), "موبايل الطالب");
  if (!studentCheck.ok) throw new ApiError(studentCheck.error ?? "موبايل الطالب مش صح.", 422);
  // نفس احتياطي الموظفين: من غير موبايل طالب → موبايل ولي الأمر
  const studentPhone = studentCheck.normalized || parentPhone;

  let parentName = String(body.parentName ?? "").replace(/\s+/g, " ").trim();
  if (!parentName) {
    const parts = name.split(" ").filter(Boolean);
    parentName = parts.length >= 2 ? parts[1] : parts[0] ?? "";
  }

  // المرحلة: اختيارية ومن مراحل الموقع بس
  const stageSet = new Set(profile.stages.map((s) => s.name));
  const stageRaw = String(body.stage ?? "").trim();
  const stage = stageRaw && stageSet.has(stageRaw) ? stageRaw : "";

  const school = String(body.school ?? "").trim().slice(0, 80);
  const note = String(body.note ?? "").trim().slice(0, 200);

  const teachersLine = picked.map((t) => `${t.name} (${t.subject})`).join("، ");
  const detailsLine = [
    `مدرسين مطلوبين: ${teachersLine}`,
    stage ? `الصف: ${stage}` : "",
    school ? `مدرسة: ${school}` : "",
    note ? `ملاحظات: ${note}` : "",
  ].filter(Boolean).join(" — ");

  // ===== «لو مش مسجل بالفعل» — مفتاح الهوية: الاسم الكامل + موبايل ولي الأمر =====
  const existing = await db.student.findFirst({
    where: { centerId: center.id, name, parentPhone, status: { not: "ARCHIVED" } },
    select: { id: true, name: true, code: true },
  });

  if (existing) {
    // مسجل بالفعل: مفيش إنشاء ولا كود بيتسرب — الكاشير يستلم طلب الانضمام
    await notifyStaff(
      center.id,
      {
        type: "ENROLLMENT",
        title: `طلب تسجيل من الموقع لطالب مسجل — ${existing.name}`,
        body: `ولي الأمر (${parentName} — ${parentPhone}) طلب من موقع السنتر تسجيل الطالب ${existing.name} (كود ${existing.code}) مع: ${teachersLine}.${stage ? ` الصف: ${stage}.` : ""} الكاشير يكمل: تثبيت المجموعات والمواعيد والتحصيل.`,
        link: "students",
        refId: `site-enroll-${existing.id}`,
      },
      { roles: ["RECEPTIONIST", "MANAGER"] },
    );
    await logAudit({
      // anonymous = id وهمي معروف لـ logAudit (بيتخزن userId=null وuserName محفوظ)
      user: { id: "anonymous", name: "موقع السنتر", centerId: center.id },
      action: AUDIT.STUDENT_CREATED,
      entity: "STUDENT",
      entityId: existing.id,
      after: { via: "site", existing: true, parentPhone, details: detailsLine },
    });
    return ok({ status: "existing", name: existing.name });
  }

  // ===== سعة الحساب (نفس /api/students) =====
  const nonArchived = await db.student.count({ where: { centerId: center.id, status: { not: "ARCHIVED" } } });
  if (nonArchived + 1 > PRICING.hardLimitStudents) {
    throw new ApiError("وصلنا الحد الأقصى لعدد الطلبة حاليًا — كلم السنتر تليفونًا وهنظبطك.", 409);
  }

  // ===== إنشاء الطالب — معاملة واحدة =====
  const created = await db.$transaction(async (tx) => {
    await assertStudentQuotaTx(tx, center.id);
    // ⚠️ الكود بيتولد عبر tx — على db العام جوه المعاملة بيعمل deadlock (2026-10-15)
    const code = await generateStudentCode(center.id, tx);
    return tx.student.create({
      data: {
        centerId: center.id,
        code,
        qrToken: generateQrToken(),
        name,
        phone: studentPhone,
        parentName,
        parentPhone,
        status: "ACTIVE",
        notes: `تسجيل من موقع السنتر — ${detailsLine}`,
      },
      select: { id: true, name: true, code: true, qrToken: true },
    });
  });

  // ===== توكن دخول البورتال الفوري (brief الإنتاج D) =====
  // 15 دقيقة، استخدام واحد، مربوط بالطالب — شاشة النجاح بتحوله لزر
  // «افتح بوابة الطالب». الفشل هنا مش مسموح يكسر التسجيل (لو جدول التوكن
  // لسه متزامنش على الإنتاج مثلًا) — بنرجع token=null والشاشة ترجع للجملة العادية.
  let entryToken: string | null = null;
  try {
    entryToken = randomBytes(24).toString("hex");
    await db.portalEntryToken.create({
      data: {
        token: entryToken,
        studentId: created.id,
        centerId: center.id,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
  } catch {
    entryToken = null;
  }

  // ===== إشعار الكاشير (الاستقبال) + المدير =====
  // best-effort — فشله عمره ما بيكسر التسجيل (staff-notify بيمسك بنفسه)
  await notifyStaff(
    center.id,
    {
      type: "ENROLLMENT",
      title: `طالب جديد من الموقع — ${created.name} (كود ${created.code})`,
      body: `${parentName} سجّل الطالب من موقع السنتر: ${detailsLine}. موبايل ولي الأمر: ${parentPhone}. بوابة الطالب: يدخل بالكود (${created.code}) + آخر 4 أرقام من موبايل ولي الأمر (••••${parentPhone.slice(-4)}) — ابعتله اللينك ده لو احتاج. الكاشير يكمل: اختيار المجموعة، تحصيل أول حصة/اشتراك، وطباعة الكارت.`,
      link: "students",
      refId: `site-enroll-${created.id}`,
    },
    { roles: ["RECEPTIONIST", "MANAGER"] },
  );

  await logAudit({
    // anonymous = id وهمي معروف لـ logAudit (بيتخزن userId=null وuserName محفوظ)
    user: { id: "anonymous", name: "موقع السنتر", centerId: center.id },
    action: AUDIT.STUDENT_CREATED,
    entity: "STUDENT",
    entityId: created.id,
    after: { via: "site", code: created.code, parentPhone, details: detailsLine },
  });

  return ok(
    {
      status: "created",
      name: created.name,
      code: created.code,
      qrToken: created.qrToken,
      entryToken, // لينك دخول فوري للبورتال (15 دقيقة/استخدام واحد) — brief الإنتاج D
      phoneTail: parentPhone.slice(-4),
    },
    { status: 201 },
  );
});
