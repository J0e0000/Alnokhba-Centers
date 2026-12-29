import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { resolveAnnouncementAudience } from "@/lib/push";

export const dynamic = "force-dynamic";

/* ============================================================
   بنود لوحة الإعلانات ١ — عدّاد المستلمين قبل الإرسال
   GET /api/announcements/audience?type=&id=
   بيرجّع {count, label} من نفس resolveAnnouncementAudience اللي النشر
   بيستخدمه فعليًا — يعني الرقم ده هو الرقم الصح اللي هيوصله الإعلان.
   الصلاحيات زي ما هي: مدير + استقبال لكل الجمهور، المدرس لمجموعاته بس.
============================================================ */

export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? "ALL";
  const id = url.searchParams.get("id");

  const audienceType: "ALL" | "GRADE" | "GROUP" | "SUBJECT" | "STUDENT" =
    type === "GRADE" || type === "GROUP" || type === "SUBJECT" || type === "STUDENT" ? type : "ALL";
  if (audienceType !== "ALL" && !id) throw new ApiError("اختار الجمهور الأول.", 400);

  // المدرس: مجموعاته هو بس — نفس قاعدة النشر بالحرف
  if (user.role === "TEACHER") {
    if (!user.teacherRefId) {
      throw new ApiError("حسابك مش مربوط بمدرس في الجدول — كلم الإدارة تربطه الأول.", 403);
    }
    if (audienceType !== "GROUP") {
      throw new ApiError("المدرس بينشر لمجموعاته هو بس.", 403);
    }
    const g = await db.group.findFirst({
      where: { id: id ?? "", centerId: user.centerId },
      select: { teacherId: true },
    });
    if (!g || g.teacherId !== user.teacherRefId) {
      throw new ApiError("المجموعة دي مش من مجموعاتك.", 403);
    }
  }

  const audience = await resolveAnnouncementAudience(user.centerId, audienceType, id);
  if (audience.error) throw new ApiError(audience.error, 404);
  return ok({ count: audience.studentIds.length, label: audience.audienceName });
});
