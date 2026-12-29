import "server-only";
import { db } from "@/lib/db";

// ============================================================
// إعلانات السنتر — مساعدات مشتركة (نشر/صور مؤقتة/جمهور طالب)
// الصور: بايتات في DB (serverless read-only FS — لا ملفات ولا خدمات خارجية)
// مع انتهاء صلاحية إجباري + حذف فيزيائي بالـ cron اليومي + sweep فرصي عند النشر
// ============================================================

/** الحدود الصارمة للنص — بنود لوحة الإعلانات ٣ (السيرفر بيفرضها والواجهة بتعرض عدّاد حروف) */
export const ANNOUNCEMENT_TEXT_LIMITS = {
  /** أقصى حروف العنوان */
  TITLE_MAX: 80,
  /** أقصى حروف النص */
  BODY_MAX: 500,
  /** أقل حروف مقبولة للعنوان/النص */
  TITLE_MIN: 3,
  BODY_MIN: 3,
} as const;

/** الحدود الصارمة للرفع — السيرفر بيفرضها (الواجهة بتحترمها كمان) */
export const ANNOUNCEMENT_IMAGE_LIMITS = {
  /** أقصى عدد صور للإعلان الواحد */
  MAX_IMAGES: 3,
  /** أقصى حجم للصورة الواحدة (بعد ضغط العميل عادة ~300KB) */
  MAX_IMAGE_BYTES: 2 * 1024 * 1024,
  /** أقصى إجمالي payload الصور للطلب الواحد (حد Vercel body 4.5MB) */
  MAX_TOTAL_BYTES: 3500 * 1024,
  /** أقل مدة صلاحية بالساعات */
  MIN_TTL_HOURS: 1,
  /** أقصى مدة صلاحية بالساعات (أسبوع) */
  MAX_TTL_HOURS: 8766, // سنة كاملة — الصور عمليًا دائمة (مراجعة 28/12 بند ٩)
  /** الافتراضي حسب المواصفة */
  DEFAULT_TTL_HOURS: 2160, // 90 يوم — مش 24 ساعة
} as const;

/** الأنواع المسموحة فقط — أي حاجة تانية ترفض (مش بنتعتمد على رأس الملف بس) */
export const ALLOWED_IMAGE_MIME = ["image/jpeg", "image/png", "image/webp"] as const;

/** صلاحية الصورة انتهت أو اتمسحت فيزيائيًا؟ (tombstone = deletedAt) */
export function imageExpired(img: { expiresAt: Date; deletedAt: Date | null }, now = new Date()): boolean {
  return img.deletedAt != null || img.expiresAt.getTime() <= now.getTime();
}

/** شكل مصغّر للصورة في الردود — عمره ما بيحمل بايتات أو مسارات تخزين */
export type AnnouncementImageMeta = {
  id: string;
  byteSize: number;
  mimeType: string;
  expired: boolean;
  /** عدد صور المنتهية/الممسوحة — للشارة في القايمات */
};

/**
 * مطابقة إعلان واحد لطالب واحد — نفس منطق latestAnnouncementsFor بالظبط
 * (ALL / مرحلة الطالب / مجموعاته النشطة / مواد مجموعاته) بس لإعلان مفرد.
 * بتُستخدم في راوت تقديم الصورة: الطالب يشوف صورة إعلان لو هو في جمهوره أصلًا.
 */
export function announcementMatchesStudent(
  a: { audienceType: string; audienceId: string | null },
  student: { gradeId: string | null },
  groupIds: Set<string>,
  subjectIds: Set<string>,
): boolean {
  if (a.audienceType === "ALL") return true;
  if (a.audienceType === "GRADE") return !!student.gradeId && a.audienceId === student.gradeId;
  if (a.audienceType === "GROUP") return groupIds.has(a.audienceId ?? "");
  if (a.audienceType === "SUBJECT") return subjectIds.has(a.audienceId ?? "");
  return false;
}

/** مجموعات الطالب النشطة + موادها — لفحص الجمهور في راوت الصورة */
export async function studentAudienceSets(studentId: string) {
  const regs = await db.studentGroup.findMany({
    where: { studentId, status: "ACTIVE" },
    select: { groupId: true, group: { select: { subjectId: true } } },
  });
  return {
    groupIds: new Set(regs.map((r) => r.groupId)),
    subjectIds: new Set(regs.map((r) => r.group.subjectId)),
  };
}

/**
 * Sweep فرصي — tombstone لكل الصور اللي صلاحيتها خلصت:
 * البايتات نفسها بتفضى (حذف فيزيائي من TOAST/page storage) والصف بيفضل
 * metadata صغيرة عشان البورتال يعرض «الصورة انتهت» بدل اختفاء صامت.
 * بتتنادى fire-and-forget من النشر + من الـ cron اليومي (المصدر الرسمي).
 */
export async function sweepExpiredAnnouncementImages(): Promise<number> {
  const r = await db.announcementImage.updateMany({
    where: { deletedAt: null, expiresAt: { lte: new Date() } },
    data: { data: Buffer.alloc(0), deletedAt: new Date() },
  });
  return r.count;
}
