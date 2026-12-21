import { ok, handler, readJson } from "@/lib/api";
import { requireManager, ApiError } from "@/lib/auth";
import { db } from "@/lib/db";
import { runReconciliation } from "@/lib/reconcile";

export const dynamic = "force-dynamic";

/**
 * GET /api/reconcile — التسوية المالية اليومية (spec §3 Daily reconciliation)
 * ------------------------------------------------------------
 * - Vercel Cron (يوميًا 05:30) → كل السنترات النشطة. الحماية: CRON_SECRET bearer
 *   (نفس نمط /api/alerts/cron) — لو مش متعرّف، GET بيرجع 401 دايمًا (أكثر أمانًا
 *   لأن التسوية بيكتب تقرير وإشعارات — مش مجرد عدّادات).
 * - إدارة اليدوي: POST من مدير السنتر (MANUAL) — تقرير سنتره هو بس.
 */
export const GET = handler(async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || auth !== `Bearer ${secret}`) throw new ApiError("غير مصرح — التسوية الآلية بتشتغل بالـcron أو يدويًا من المدير.", 401);

  const centers = await db.center.findMany({ where: { status: "ACTIVE" }, select: { id: true, name: true } });
  const runs = [];
  for (const c of centers) {
    const s = await runReconciliation(c.id, "CRON");
    runs.push({ center: c.name, ...s });
  }
  return ok({
    ran: runs.length,
    totalIssues: runs.reduce((a, r) => a + r.issues, 0),
    totalCritical: runs.reduce((a, r) => a + r.critical, 0),
    runs,
    note: "قراءة فقط — مفيش أي تعديل تلقائي على الأرصدة (spec: never silently fix).",
  });
});

/**
 * POST /api/reconcile — تسوية يدوية فورية لمدير السنتر + آخر التقارير
 */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  await readJson<Record<string, unknown>>(req).catch(() => ({}));
  const summary = await runReconciliation(user.centerId, "MANUAL");
  const [lastRuns, openIssues] = await Promise.all([
    db.reconciliationRun.findMany({
      where: { centerId: user.centerId }, orderBy: { createdAt: "desc" }, take: 7,
      include: { issuesList: { orderBy: { severity: "desc" }, take: 8 } },
    }),
    db.reconciliationIssue.findMany({
      where: { centerId: user.centerId, severity: "CRITICAL" }, orderBy: { createdAt: "desc" }, take: 20,
    }),
  ]);
  return ok({ summary, runs: lastRuns, criticalIssues: openIssues });
});
