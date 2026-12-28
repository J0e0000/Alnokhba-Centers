import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireUser, ApiError } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** أنماط الرسائل التقنية الخاصة بالمطور/الأدمن — متظهرش في جرس مدير السنتر أو الاستقبال */
const TECH_NOTIF_RE = /(سلسلة الإيصالات|RC-\d+|≠|backup:pg|احتياطي قاعدة البيانات|Reconciliation|فحص الاتساق|فرق أرصدة|رصيد سالب|طلاب مدينين|cron|runbook)/i;

/**
 * GET /api/notifications/staff — إشعارات الموظف الحالي (مدير/أدمن/استقبال).
 * سريعة ومباشرة من الداتابيز — الواجهة بتقراها بالبولينج كل 15 ثانية.
 * للمدير والاستقبال: إشعارات تشغيلية مفهومة فقط (الأعطال التقنية للأدمن).
 */
export const GET = handler(async () => {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";
  // مراجعة 28/12 بند ١٠: البادج = عدد غير المقروء الحقيقي اللي الجرس بيعرضه —
  // مصدر واحد للحقيقة: نفس القايمة المعروضة. والإشعارات الأقدم من 45 يوم بتعتبى مقروءة تلقائيًا
  // عشان التكدس القديم ما يفضلش نافخ البادج (كان بيطلع 99+ والقايمة فيها ٣ إشعارات).
  await db.staffNotification.updateMany({
    where: { userId: user.id, readAt: null, createdAt: { lt: new Date(Date.now() - 45 * 86400000) } },
    data: { readAt: new Date() },
  });
  const items = await db.staffNotification.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: isAdmin ? 40 : 80,
  });
  const visible = isAdmin
    ? items
    : items.filter((n) => !TECH_NOTIF_RE.test(`${n.title}\n${n.body}`)).slice(0, 40);
  const unread = visible.filter((n) => !n.readAt).length;
  return ok({
    unread,
    notifications: visible.map((n) => ({
      id: n.id, type: n.type, title: n.title, body: n.body,
      link: n.link, refId: n.refId, read: !!n.readAt, createdAt: n.createdAt,
    })),
  });
});

type Body = { action?: "read" | "readAll"; id?: string };

/** POST /api/notifications/staff — تحديد مقروء (واحد أو الكل) */
export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await readJson<Body>(req);

  if (body.action === "readAll") {
    const r = await db.staffNotification.updateMany({
      where: { userId: user.id, readAt: null },
      data: { readAt: new Date() },
    });
    return ok({ marked: r.count });
  }

  if (body.action === "read" && body.id) {
    await db.staffNotification.updateMany({
      where: { id: String(body.id), userId: user.id },
      data: { readAt: new Date() },
    });
    return ok({ marked: 1 });
  }

  throw new ApiError("طلب غير معروف.", 400);
});
