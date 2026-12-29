import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { ApiError, requireCenterUser } from "@/lib/auth";
import { getPortalTeacher } from "@/lib/teacher-auth";
import { getVapidKeys } from "@/lib/push";

export const dynamic = "force-dynamic";

/* ============================================================
   برومبت V2 — اشتراك Push للموظفين (إشعار نظام حقيقي على ويندوز/الموبايل)
   ------------------------------------------------------------
   نفس شكل /api/portal/push بالظبط، بس بجلسة الموظف:
   · جلسة staff (مدير/استقبال/مدرس بحساب مربوط على /app) — requireCenterUser
   · أو جلسة بورتال المدرس (كوكي المدرس) — بترتبط بحسابه المربوط في User
     (الإشعارات المكتوبة للمدرس بتترتبط بحسابه — نفس منطق notifyUser)
   · الطالب اشتراكاته على /api/portal/push زي ما هي — مش بيتلمسوا هنا
   نفس الجهاز بيتنقل لصاحب الجلسة الحالية (زي ما البورتال بيعمل).
============================================================ */

/** هوية صاحب الاشتراك من الجلسة — staff الأول، وبعدها بورتال المدرس (حساب مربوط لو موجود) */
async function resolveIdentity(): Promise<{
  centerId: string; userId: string | null; role: string; linked: boolean;
} | null> {
  try {
    const user = await requireCenterUser();
    return { centerId: user.centerId, userId: user.id, role: user.role, linked: true };
  } catch { /* مش جلسة staff — نكمل على جلسة المدرس */ }

  const teacher = await getPortalTeacher();
  if (!teacher) return null;
  const linked = await db.user.findFirst({
    where: { centerId: teacher.centerId, role: "TEACHER", teacherRefId: teacher.id, isActive: true },
    select: { id: true },
  });
  return { centerId: teacher.centerId, userId: linked?.id ?? null, role: "TEACHER", linked: !!linked };
}

/** GET /api/notifications/push — المفتاح العام للـ VAPID + حالة الربط */
export const GET = handler(async () => {
  const identity = await resolveIdentity();
  if (!identity) return ok({ publicKey: null, role: null, linked: false });
  const keys = await getVapidKeys(identity.centerId);
  return ok({ publicKey: keys.publicKey, role: identity.role, linked: identity.linked });
});

type SubBody = { action?: string; endpoint?: string; subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } } };

/** POST /api/notifications/push — تسجيل/تحديث اشتراك الموظف */
export const POST = handler(async (req: Request) => {
  const identity = await resolveIdentity();
  if (!identity) throw new ApiError("لازم تسجل دخول الأول.", 401);
  const body = await readJson<SubBody>(req);

  const sub = body.subscription;
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) {
    throw new ApiError("بيانات الاشتراك ناقصة.", 400);
  }

  await db.pushSubscription.upsert({
    where: { endpoint: sub.endpoint },
    create: {
      centerId: identity.centerId, userId: identity.userId, role: identity.role,
      studentId: null,
      endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth,
    },
    // نفس الجهاز بيتنقل لصاحب الجلسة الحالية دايمًا — إعادة ربط كاملة
    // (userId/role الجداد + studentId null عشان الجهاز ما يفضلش مربوط بطالب قديم)
    update: {
      centerId: identity.centerId, userId: identity.userId, role: identity.role,
      studentId: null, p256dh: sub.keys.p256dh, auth: sub.keys.auth,
    },
  });

  return ok({ ok: true, linked: identity.linked });
});

/** DELETE /api/notifications/push?endpoint= — إلغاء الاشتراك */
export const DELETE = handler(async (req: Request) => {
  const identity = await resolveIdentity();
  if (!identity) throw new ApiError("لازم تسجل دخول الأول.", 401);
  const endpoint = new URL(req.url).searchParams.get("endpoint");
  if (!endpoint) throw new ApiError("الاشتراك مش محدد.", 400);
  await db.pushSubscription.deleteMany({ where: { endpoint, centerId: identity.centerId } });
  return ok({ ok: true });
});
