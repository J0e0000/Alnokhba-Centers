import { db } from "@/lib/db";
import { handler } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { getPortalStudent } from "@/lib/portal-auth";
import {
  announcementMatchesStudent, imageExpired, studentAudienceSets,
} from "@/lib/announcements";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ imageId: string }> };

/**
 * GET /api/announcements/images/[imageId] — تقديم صورة إعلان بشكل آمن:
 * - مصادقة مزدوجة: موظف (جلسة سنتر — نفس السنتر) أو طالب بورتال (في جمهور الإعلان أصلًا)
 * - مفيش روابط عامة ولا مسارات تخزين مكشوفة — الصورة بتخرج جوه الاستجابة بس
 * - بعد expiresAt (أو tombstone الـ sweep) → 410 Gone — الرابط القديم مابيشتغلش أبدًا
 * - الكاش خاص ومحدود (5 دقايق) عشان صورة منتهية ما تفضلش عالقة في كاش المتصفح
 */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const { imageId } = await ctx.params;

  const img = await db.announcementImage.findUnique({
    where: { id: imageId },
    include: { announcement: { select: { centerId: true, audienceType: true, audienceId: true } } },
  });
  // 404 بدل 403 لغير الموجود — ما بنكشفش وجود IDs لأي حد
  if (!img) throw new ApiError("الصورة دي مش موجودة.", 404);

  // ===== مصادقة الموظف الأول (requireCenterUser بيرمي 401 لو مفيش جلسة موظف) =====
  let authed = false;
  try {
    const staff = await requireCenterUser();
    if (staff.centerId === img.announcement.centerId) authed = true;
    else throw new ApiError("الصورة دي مش موجودة.", 404);
  } catch (e) {
    // موظف متصله بالفعل بس سنتر تاني → مش موجود عنده
    if (e instanceof ApiError && e.status === 404) throw e;
    // مش موظف → نجرب جلسة الطالب
  }

  if (!authed) {
    const student = await getPortalStudent();
    if (!student) throw new ApiError("لازم تسجل دخول الأول.", 401);
    if (student.centerId !== img.announcement.centerId) {
      throw new ApiError("الصورة دي مش موجودة.", 404);
    }
    const { groupIds, subjectIds } = await studentAudienceSets(student.id);
    if (!announcementMatchesStudent(img.announcement, student, groupIds, subjectIds)) {
      throw new ApiError("الإعلان ده مش من إعلاناتك.", 403);
    }
  }

  // انتهت الصلاحية أو الـ sweep عملها tombstone → مش متاحة نهائيًا
  if (imageExpired(img)) throw new ApiError("الصورة انتهت صلاحيتها.", 410);

  return new Response(new Uint8Array(img.data), {
    status: 200,
    headers: {
      "Content-Type": img.mimeType,
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=300, no-cache=Set-Cookie",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
