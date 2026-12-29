import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { resolveAnnouncementAudience, sendPushToStudents } from "@/lib/push";
import { recordUndo } from "@/lib/undo";
import {
  ANNOUNCEMENT_IMAGE_LIMITS, ANNOUNCEMENT_TEXT_LIMITS, ALLOWED_IMAGE_MIME,
  imageExpired, sweepExpiredAnnouncementImages,
} from "@/lib/announcements";

export const dynamic = "force-dynamic";

/** إ sniffing لأبعاد الملف الفعلية — مش بنثق في MIME المعلن من العميل.
 *  بنشيك الهيدر + الـ trailer: بيكشف الملفات المزوّرة والمقطوعة مش الهيدر بس. */
function sniffImageMime(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  const t = b.length;
  if (t < 12) return null;
  // JPEG: SOI (ff d8 ff) في الأول + EOI (ff d9) في الآخر
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return b[t - 2] === 0xff && b[t - 1] === 0xd9 ? "image/jpeg" : null;
  }
  // PNG: magic 8 بايتات + IEND chunk كامل آخر 12 بايت (00000000 "IEND" ae426082)
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return b[t - 12] === 0x00 && b[t - 11] === 0x00 && b[t - 10] === 0x00 && b[t - 9] === 0x00 &&
      b[t - 8] === 0x49 && b[t - 7] === 0x45 && b[t - 6] === 0x4e && b[t - 5] === 0x44 &&
      b[t - 4] === 0xae && b[t - 3] === 0x42 && b[t - 2] === 0x60 && b[t - 1] === 0x82
      ? "image/png" : null;
  }
  // WebP: RIFF....WEBP
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

/** GET /api/announcements — إعلانات السنتر + خيارات الجمهور (مدير + استقبال + مدرس لمجموعاته) */
export const GET = handler(async () => {
  const user = await requireCenterUser();
  const isTeacher = user.role === "TEACHER";

  const [announcements, grades, groups, subjects] = await Promise.all([
    db.announcement.findMany({
      where: { centerId: user.centerId },
      orderBy: { createdAt: "desc" },
      take: 40,
      // الصور metadata بس — البايتات عمرها ما بتخرج في القايمات
      include: {
        images: {
          select: { id: true, byteSize: true, mimeType: true, expiresAt: true, deletedAt: true },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
    db.grade.findMany({ where: { centerId: user.centerId }, orderBy: { order: "asc" }, select: { id: true, name: true } }),
    // المدرس يشوف مجموعاته هو بس كخيارات نشر — الباقي للإدارة
    db.group.findMany({
      where: { centerId: user.centerId, isActive: true, ...(isTeacher ? { teacherId: user.teacherRefId ?? "__none__" } : {}) },
      include: { grade: { select: { name: true } }, subject: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.subject.findMany({ where: { centerId: user.centerId }, select: { id: true, name: true } }),
  ]);

  return ok({
    announcements: announcements.map((a) => ({
      id: a.id, title: a.title, body: a.body,
      audienceType: a.audienceType, audienceName: a.audienceName,
      recipients: a.recipients, createdByName: a.createdByName, createdAt: a.createdAt,
      images: a.images.map((img) => ({
        id: img.id, byteSize: img.byteSize, mimeType: img.mimeType,
        expired: imageExpired(img),
      })),
    })),
    audienceOptions: {
      grades: grades.map((g) => ({ id: g.id, name: g.name })),
      // العدّاد الحي بيجي من /api/announcements/audience مع تغيير الجمهور (بند ١) —
      // studentCount المتثبّت بـ 0 اتشال
      groups: groups.map((g) => ({
        id: g.id,
        name: `${g.grade.name} — ${g.subject.name} (مجموعة ${g.name})`,
      })),
      subjects: subjects.map((s) => ({ id: s.id, name: s.name })),
    },
    // الواجهة بتقفل باقي الأنواع على المدرس — والسيرفر بيفرض كمان
    publisherScope: isTeacher ? "OWN_GROUPS" : "FULL",
    limits: ANNOUNCEMENT_IMAGE_LIMITS,
  });
});

type CreateBody = {
  title?: string;
  body?: string;
  audienceType?: "ALL" | "GRADE" | "GROUP" | "SUBJECT" | "STUDENT";
  audienceId?: string | null;
  ttlHours?: number;
};

/**
 * POST /api/announcements — نشر إعلان بجمهور مستهدف.
 * الصلاحيات: مدير + استقبال لكل الجماهير · المدرس لمجموعاته هو بس (GROUP + teacherId بتاعه)
 * · الطلاب مفيش لهم طريق أصلاً (راوتات البورتال قراءة فقط).
 * الرفع: JSON زي ما هو (متوافق رجعيًا) أو multipart/form-data لو فيه صور —
 * الصور اختيارية بحد 3 صور × 2MB، نوع مدقق بالبايتات الفعلية، صلاحية إجبارية (افتراضي 24 ساعة).
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();

  const ct = req.headers.get("content-type") ?? "";
  let title = "", text = "", rawType: string | undefined, audienceIdRaw: string | null = null;
  let ttlHoursRaw: number | undefined;
  const files: File[] = [];

  if (ct.includes("multipart/form-data")) {
    const fd = await req.formData().catch(() => null);
    if (!fd) throw new ApiError("البيانات المتبعتة مش مظبوطة.", 400);
    title = String(fd.get("title") ?? "").trim();
    text = String(fd.get("body") ?? "").trim();
    rawType = (fd.get("audienceType") as string | null) ?? undefined;
    const aid = fd.get("audienceId");
    audienceIdRaw = typeof aid === "string" && aid.trim() ? aid.trim() : null;
    const ttl = fd.get("ttlHours");
    if (typeof ttl === "string" && ttl.trim()) ttlHoursRaw = Number(ttl);
    for (const v of fd.getAll("images")) {
      if (typeof v !== "string") files.push(v);
    }
  } else {
    const body = await readJson<CreateBody>(req);
    title = String(body.title ?? "").trim();
    text = String(body.body ?? "").trim();
    rawType = body.audienceType;
    audienceIdRaw = body.audienceId ?? null;
    ttlHoursRaw = body.ttlHours;
  }

  // المدرس بينشر لمجموعاته هو بس — البث الجماعي للإدارة (تدقيق المرحلة 2 — #9)
  if (user.role === "TEACHER") {
    if (!user.teacherRefId) {
      throw new ApiError("حسابك مش مربوط بمدرس في الجدول — كلم الإدارة تربطه الأول.", 403);
    }
    if (rawType !== "GROUP") {
      throw new ApiError("المدرس بينشر لمجموعاته هو بس — اختار مجموعة من مجموعاتك.", 403);
    }
  }

  const titleLen = title.length, textLen = text.length;
  const TL = ANNOUNCEMENT_TEXT_LIMITS;
  if (titleLen < TL.TITLE_MIN) throw new ApiError("اكتب عنوان واضح للإعلان (3 حروف على الأقل).");
  if (textLen < TL.BODY_MIN) throw new ApiError("اكتب نص الإعلان (3 حروف على الأقل).");
  if (titleLen > TL.TITLE_MAX) throw new ApiError(`العنوان طويل أوي — الحد ${TL.TITLE_MAX} حرف.`);
  if (textLen > TL.BODY_MAX) throw new ApiError(`نص الإعلان طويل أوي — الحد ${TL.BODY_MAX} حرف.`);

  const audienceType: "ALL" | "GRADE" | "GROUP" | "SUBJECT" | "STUDENT" =
    rawType === "GRADE" || rawType === "GROUP" || rawType === "SUBJECT" || rawType === "STUDENT" ? rawType : "ALL";
  if (audienceType !== "ALL" && !audienceIdRaw) {
    throw new ApiError("اختار الجمهور (مرحلة / مجموعة / مادة / طالب).");
  }

  // ===== الصور: تحقق كامل قبل إنشاء أي حاجة (مفيش إعلان ينشر نص صورة بايظة) =====
  const L = ANNOUNCEMENT_IMAGE_LIMITS;
  if (files.length > L.MAX_IMAGES) {
    throw new ApiError(`أقصى ${L.MAX_IMAGES} صور للإعلان.`);
  }
  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  if (totalBytes > L.MAX_TOTAL_BYTES) {
    throw new ApiError("حجم الصور أكبر من المسموح — جرب صور أصغر.");
  }
  const expiresAt = new Date(
    Date.now() +
    Math.min(L.MAX_TTL_HOURS, Math.max(L.MIN_TTL_HOURS, Number.isFinite(ttlHoursRaw) ? Number(ttlHoursRaw) : L.DEFAULT_TTL_HOURS)) * 3600_000
  );
  const prepared: { data: Buffer; mimeType: string; byteSize: number }[] = [];
  for (const f of files) {
    if (f.size > L.MAX_IMAGE_BYTES) {
      throw new ApiError("واحدة من الصور أكبر من 2MB — اضغطها وجرب تاني.");
    }
    const buf = Buffer.from(await f.arrayBuffer());
    const mime = sniffImageMime(new Uint8Array(buf));
    if (!mime || !(ALLOWED_IMAGE_MIME as readonly string[]).includes(mime)) {
      throw new ApiError("نوع الملف مش صورة مدعومة — المسموح JPG / PNG / WebP بس.");
    }
    prepared.push({ data: buf, mimeType: mime, byteSize: buf.length });
  }

  const audience = await resolveAnnouncementAudience(user.centerId, audienceType, audienceIdRaw);
  if (audience.error) throw new ApiError(audience.error, 404);
  if (audience.studentIds.length === 0) {
    throw new ApiError("مفيش طلاب في الجمهور المحدد — راجع الاختيار.");
  }

  // مالك الإعلان: المدرس بينشر لمجموعته — المجموعة لازم تكون من مجموعاته فعلًا
  if (user.role === "TEACHER") {
    const g = await db.group.findFirst({
      where: { id: audienceIdRaw ?? "", centerId: user.centerId },
      select: { teacherId: true },
    });
    if (!g || g.teacherId !== user.teacherRefId) {
      throw new ApiError("المجموعة دي مش من مجموعاتك.", 403);
    }
  }

  // بنود لوحة الإعلانات ٤ — منع التكرار: نفس الإعلان (سنتر + عنوان + نص + جمهور)
  // في آخر 60 ثانية = داسة مزدوجة → بيرجع بدل ما ينشئ نسخة تانية
  const recentDuplicate = await db.announcement.findFirst({
    where: {
      centerId: user.centerId,
      title,
      body: text,
      audienceType,
      audienceId: audienceType === "ALL" ? null : audienceIdRaw,
      createdAt: { gte: new Date(Date.now() - 60_000) },
    },
    select: { id: true },
  });
  if (recentDuplicate) {
    throw new ApiError("نفس الإعلان اتنشر من ثواني — مش هيتكرر، لو متأكد إنه جديد غيّر النص شوية.", 409);
  }

  const announcement = await db.announcement.create({
    data: {
      centerId: user.centerId, title, body: text,
      audienceType, audienceId: audienceIdRaw,
      audienceName: audience.audienceName,
      recipients: audience.studentIds.length,
      createdBy: user.id, createdByName: user.name,
      ...(prepared.length > 0 && {
        images: {
          create: prepared.map((p) => ({
            data: p.data, mimeType: p.mimeType, byteSize: p.byteSize, expiresAt,
          })),
        },
      }),
    },
  });

  // إشعار لكل طالب — على دفعات (SQLite حد 999 متغير)
  const CHUNK = 500;
  for (let i = 0; i < audience.studentIds.length; i += CHUNK) {
    const chunk = audience.studentIds.slice(i, i + CHUNK);
    await db.studentNotification.createMany({
      data: chunk.map((studentId) => ({
        centerId: user.centerId, studentId,
        type: "ANNOUNCEMENT", title, body: text,
        announcementId: announcement.id,
      })),
    });
  }

  // Push لكل المشتركين — في الخلفية (مش بيأخر الرد)
  void sendPushToStudents(user.centerId, audience.studentIds, {
    title: `📢 ${title}`,
    body: text.length > 90 ? `${text.slice(0, 90)}…` : text,
    url: "/portal",
    tag: `ann-${announcement.id}`,
  }).catch(() => {});

  // Sweep فرصي — صور قديمة انتهت صلاحيتها تمسح فيزيائيًا (fire-and-forget)
  void sweepExpiredAnnouncementImages().catch(() => {});

  await logAudit({
    user,
    action: AUDIT.ANNOUNCEMENT_PUBLISHED,
    entity: "ANNOUNCEMENT",
    entityId: announcement.id,
    after: {
      title, audience: audience.audienceName, recipients: audience.studentIds.length,
      images: prepared.length,
      imagesExpireAt: prepared.length > 0 ? expiresAt.toISOString() : null,
    },
  });

  // قابل للتراجع (spec §13) — التراجع بيمسح الإعلان وإشعاراته وصوره (cascade)
  await recordUndo({
    user, entity: "ANNOUNCEMENT", entityId: announcement.id, action: "CREATE",
    label: `نشر الإعلان «${title}»`,
    forward: { id: announcement.id },
    inverse: { id: announcement.id },
  });

  return ok({
    announcement: { id: announcement.id, title, audienceName: audience.audienceName },
    recipients: audience.studentIds.length,
    images: prepared.length,
    imagesExpireAt: prepared.length > 0 ? expiresAt.toISOString() : null,
    message: `تم نشر الإعلان لـ ${audience.studentIds.length} طالب.`,
  }, { status: 201 });
});
