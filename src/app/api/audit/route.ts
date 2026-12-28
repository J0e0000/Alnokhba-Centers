import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireUser, ApiError } from "@/lib/auth";
import { cairoDayBounds } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/**
 * GET /api/audit?action=&user=&day=&page=&export=csv — سجل العمليات (مراجعة 28/12 بند ١٣)
 * - فلتر واحد فوق في الشاشة: نوع العملية · الموظف · اليوم
 * - عمليات العرض/الطباعة الفردية مش بتتسجل أصلًا من مصادرها — السجل تغييرات بس
 * - تصدير CSV للفلتر الحالي (حتى 2000 سطر)
 */
export const GET = handler(async (req: Request) => {
  const user = await requireUser();
  if (user.role !== "MANAGER" && user.role !== "ADMIN") {
    throw new ApiError("سجل العمليات للمدير بس.", 403);
  }
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "";
  const staff = url.searchParams.get("user") ?? "";
  const day = url.searchParams.get("day") ?? "";
  const page = Math.max(1, parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const pageSize = 40;

  const where =
    user.role === "ADMIN"
      ? {}
      : { centerId: user.centerId };

  const filtered = {
    ...(action ? { action } : {}),
    ...(staff ? { userName: staff } : {}),
    ...(day ? { createdAt: { gte: cairoDayBounds(day).start, lte: cairoDayBounds(day).end } } : {}),
    ...where,
  };

  // تصدير CSV — نفس الفلتر اللي ظاهر في الشاشة
  if (url.searchParams.get("export") === "csv") {
    const rows = await db.auditLog.findMany({ where: filtered, orderBy: { createdAt: "desc" }, take: 2000 });
    const esc = (v: unknown) => {
      const s = String(v ?? "").replace(/"/g, '""');
      return /[",\n]/.test(s) ? `"${s}"` : s;
    };
    const head = "الوقت,الموظف,العملية,الكيان,التفاصيل";
    const body = rows.map((l) => [
      l.createdAt.toISOString().replace("T", " ").slice(0, 16),
      l.userName, l.action, l.entity, l.reason ?? "",
    ].map(esc).join(",")).join("\n");
    return new Response(`\uFEFF${head}\n${body}`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="audit-log-${day || "all"}.csv"`,
      },
    });
  }

  const [total, actions, staffRows, logs] = await Promise.all([
    db.auditLog.count({ where: filtered }),
    db.auditLog.groupBy({ by: ["action"], _count: { action: true }, where, orderBy: { _count: { action: "desc" } }, take: 30 }),
    db.auditLog.groupBy({ by: ["userName"], _count: { userName: true }, where, orderBy: { _count: { userName: "desc" } }, take: 30 }),
    db.auditLog.findMany({
      where: filtered,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return ok({
    total,
    page,
    pageSize,
    actions: actions.map((a) => ({ action: a.action, count: a._count.action })),
    staff: staffRows.map((s) => ({ name: s.userName, count: s._count.userName })),
    logs: logs.map((l) => ({
      id: l.id, userName: l.userName, action: l.action,
      entity: l.entity, entityId: l.entityId,
      before: l.before ? safeParse(l.before) : null,
      after: l.after ? safeParse(l.after) : null,
      reason: l.reason, createdAt: l.createdAt,
      centerId: l.centerId,
    })),
  });
});

function safeParse(s: string): unknown {
  try { return JSON.parse(s); } catch { return s; }
}
