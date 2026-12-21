import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { ApiError } from "@/lib/auth";
import { getPortalStudent } from "@/lib/portal-auth";
import { imageExpired } from "@/lib/announcements";

export const dynamic = "force-dynamic";

const TYPE_META: Record<string, { icon: string; label: string }> = {
  ANNOUNCEMENT: { icon: "📢", label: "إعلان" },
  SCHEDULE_CHANGE: { icon: "📅", label: "تحديث جدول" },
  TIME_CHANGE: { icon: "⏰", label: "تغيير ميعاد" },
  LOCATION_CHANGE: { icon: "📍", label: "تغيير مكان" },
  PAYMENT: { icon: "💰", label: "دفعة" },
  REFUND: { icon: "↩️", label: "استرداد" },
  ADJUSTMENT: { icon: "⚖️", label: "تسوية" },
  ATTENDANCE: { icon: "✅", label: "حضور" },
  WALLET: { icon: "👛", label: "محفظة" },
  QUIZ: { icon: "📝", label: "كويز" },
};

/** §10 فئات الإشعارات لمركز رسائل الطالب — مفرّقة في الواجهة بتبويبات */
const CATEGORY_OF: Record<string, string> = {
  ANNOUNCEMENT: "announcements",
  SCHEDULE_CHANGE: "schedule",
  TIME_CHANGE: "schedule",
  LOCATION_CHANGE: "schedule",
  ATTENDANCE: "attendance",
  PAYMENT: "finance",
  REFUND: "finance",
  ADJUSTMENT: "finance",
  WALLET: "finance",
  QUIZ: "study",
};

/** GET /api/portal/notifications — رسائل الطالب (إعلانات + إشعارات النظام) + الغير مقروء */
export const GET = handler(async () => {
  const student = await getPortalStudent();
  if (!student) return ok({ student: null, notifications: [], unread: 0 });

  const [items, unread] = await Promise.all([
    db.studentNotification.findMany({
      where: { studentId: student.id },
      orderBy: { createdAt: "desc" },
      take: 80,
      include: {
        announcement: { select: { id: true, audienceName: true, createdByName: true } },
      },
    }),
    db.studentNotification.count({ where: { studentId: student.id, readAt: null } }),
  ]);

  // metadata صور إعلانات الرسائل (id + حالة الصلاحية) — البايتات بتتجيب من الراوت المصادق لوحده.
  // الإشعار اتبعت أصلًا لجمهور الإعلان بالظبط → مين يشوف metadata غير اللي الإعلان بتاعه أصلاً،
  // والتقديم نفسه بيراجع الصلاحية لكل طلب — مفيش رابط عام ولا بايتات هنا.
  const annIds = [...new Set(items.map((n) => n.announcement?.id).filter((x): x is string => !!x))];
  const imgs = annIds.length
    ? await db.announcementImage.findMany({
        where: { announcementId: { in: annIds } },
        select: { id: true, announcementId: true, expiresAt: true, deletedAt: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const imgsByAnn = new Map<string, { id: string; expired: boolean }[]>();
  for (const im of imgs) {
    const arr = imgsByAnn.get(im.announcementId) ?? [];
    arr.push({ id: im.id, expired: imageExpired(im) });
    imgsByAnn.set(im.announcementId, arr);
  }

  return ok({
    student: { name: student.name },
    unread,
    notifications: items.map((n) => ({
      id: n.id, type: n.type, typeMeta: TYPE_META[n.type] ?? TYPE_META.ANNOUNCEMENT,
      category: CATEGORY_OF[n.type] ?? "announcements",
      title: n.title, body: n.body, read: !!n.readAt, createdAt: n.createdAt,
      announcement: n.announcement
        ? { audienceName: n.announcement.audienceName, senderName: n.announcement.createdByName }
        : null,
      images: n.announcement ? (imgsByAnn.get(n.announcement.id) ?? []) : [],
    })),
  });
});

type Body = { action?: string; id?: string };

/** POST /api/portal/notifications — تحديد مقروء (واحد أو الكل) */
export const POST = handler(async (req: Request) => {
  const student = await getPortalStudent();
  if (!student) throw new ApiError("لازم تسجل دخول الأول.", 401);
  const body = await readJson<Body>(req);

  if (body.action === "readAll") {
    const r = await db.studentNotification.updateMany({
      where: { studentId: student.id, readAt: null },
      data: { readAt: new Date() },
    });
    return ok({ marked: r.count });
  }

  if (body.action === "read" && body.id) {
    await db.studentNotification.updateMany({
      where: { id: String(body.id), studentId: student.id },
      data: { readAt: new Date() },
    });
    return ok({ marked: 1 });
  }

  throw new ApiError("طلب غير معروف.", 400);
});
