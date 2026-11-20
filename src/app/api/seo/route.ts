import { headers } from "next/headers";
import { ok, handler, readJson } from "@/lib/api";
import { requireAdmin, ApiError } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { getOrRunSeoReport, type SeoIssue } from "@/lib/seo-audit";

export const dynamic = "force-dynamic";

/* ============================================================
   /api/seo — مركز تحكم SEO (أدمن المنصة فقط — requireAdmin)
   GET  → التقرير (كاش 10 دقايق) + القرارات + آخر فحوصات من AuditLog
   POST → run: فحص جديد (يتسجل في AuditLog) · decide: موافقة/رفض اقتراح
   مبدأ: مفيش تعديل تلقائي على أي توجيه فهرسة أو محتوى إنتاج —
   القرارات بتتسجل في سجل التدقيق append-only والتنفيذ بيتطبق في
   الكود (seo.ts) بالمراجعة والنشر — موثق في docs/SEO.md.
============================================================ */

const ACTION_APPROVED = "SEO_FIX_APPROVED";
const ACTION_REJECTED = "SEO_FIX_REJECTED";

/** الـbase اللي هنفحصه = هوست الطلب نفسه (في الاختبار: 127.0.0.1:port — في الإنتاج: الدومين) */
async function auditBase(): Promise<string> {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0]!.trim().toLowerCase();
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

function severityCount(report: { issues: SeoIssue[] }, severity: SeoIssue["severity"]): number {
  return report.issues.filter((i) => i.severity === severity).length;
}

function safeParse(s: string | null): unknown {
  try { return s ? JSON.parse(s) : null; } catch { return null; }
}

/** GET /api/seo */
export const GET = handler(async () => {
  await requireAdmin();
  const base = await auditBase();
  const decisions = await db.auditLog.findMany({
    where: { action: { in: [ACTION_APPROVED, ACTION_REJECTED] }, entity: "seo-fix" },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  // الرفض بيخرج الاقتراح من الحسبة — الموافقة بتوثق القرار بس (التنفيذ في الكود بالمراجعة)
  const dismissed = decisions.filter((d) => d.action === ACTION_REJECTED).map((d) => d.entityId ?? "").filter(Boolean);
  const report = await getOrRunSeoReport(base, dismissed, false);
  const history = await db.auditLog.findMany({ where: { action: "SEO_AUDIT" }, orderBy: { createdAt: "desc" }, take: 10 });
  return ok({
    report,
    history: history.map((h) => ({ at: h.createdAt, by: h.userName, summary: safeParse(h.after) })),
    decisions: decisions.map((d) => ({
      fixId: d.entityId ?? "",
      decision: d.action === ACTION_APPROVED ? "approve" : "reject",
      by: d.userName, note: d.reason ?? "", at: d.createdAt,
    })),
  });
});

/** POST /api/seo — { action: "run" } | { action: "decide", fixId, decision, note? } */
export const POST = handler(async (req: Request) => {
  const user = await requireAdmin();
  const body = await readJson<{ action?: string; fixId?: string; decision?: string; note?: string }>(req);
  const base = await auditBase();

  if (body.action === "run") {
    const rejected = await db.auditLog.findMany({
      where: { action: ACTION_REJECTED, entity: "seo-fix" },
      orderBy: { createdAt: "desc" }, take: 100,
    });
    const dismissed = rejected.map((d) => d.entityId ?? "").filter(Boolean);
    const report = await getOrRunSeoReport(base, dismissed, true);
    await logAudit({
      user,
      action: "SEO_AUDIT",
      entity: "seo-report",
      after: {
        score: report.score, grade: report.grade, baseUrl: report.baseUrl,
        critical: severityCount(report, "critical"), high: severityCount(report, "high"),
        medium: severityCount(report, "medium"), low: severityCount(report, "low"),
        pages: report.stats.pagesChecked, elapsedMs: report.stats.elapsedMs,
      },
    });
    return ok({ report });
  }

  if (body.action === "decide") {
    const fixId = String(body.fixId ?? "").trim();
    if (!fixId || fixId.length > 80) throw new ApiError("معرّف الإصلاح غير صالح.", 400);
    if (body.decision !== "approve" && body.decision !== "reject") throw new ApiError("القرار لازم يكون approve أو reject.", 400);
    await logAudit({
      user,
      action: body.decision === "approve" ? ACTION_APPROVED : ACTION_REJECTED,
      entity: "seo-fix",
      entityId: fixId,
      reason: String(body.note ?? "").slice(0, 300) || undefined,
      after: { fixId },
    });
    return ok({ done: true });
  }

  throw new ApiError("إجراء غير معروف.", 400);
});
