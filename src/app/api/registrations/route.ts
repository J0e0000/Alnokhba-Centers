import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireManager, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { syncRegistrations, type SyncOutcome } from "@/lib/registrations";

export const dynamic = "force-dynamic";

/* ============================================================
   صندوق التسجيلات الواردة (cloud registration queue inbox)
   ------------------------------------------------------------
   GET  — قايمة التسجيلات + الملخص. المزامنة بتتسمى أوتوماتيك أول ما
          الإدارة تفتح الشاشة (لما جهاز السنتر يبقى أونلاين) — ?nosync=1
          يوقفها (للعرض الخام).
   POST — مزامنة يدوية صريحة: كل المعلّق أو صف واحد { id }.
          آمنة للتكرار: التسجيل المزامن بيرجع نفس الطالب دايمًا.
   PATCH — رفض تسجيل وارد (سبام/بيانات بايظة) — قرار مدير مُدقّق.
============================================================ */

export const GET = handler(async (req: Request) => {
  const user = await requireManager();
  const url = new URL(req.url);
  const nosync = url.searchParams.get("nosync") === "1";

  // المزامنة التلقائية: أول ما الإدارة تبقى متاحة بتسحب المعلّق من الطابور السحابي
  let sync: SyncOutcome | null = null;
  if (!nosync) {
    sync = await syncRegistrations(user.centerId, user);
  }

  const [submissions, summary] = await Promise.all([
    db.registrationSubmission.findMany({
      where: { centerId: user.centerId },
      orderBy: { submittedAt: "desc" },
      take: 100,
      select: {
        id: true, name: true, studentPhone: true, parentName: true, parentPhone: true,
        gradeName: true, school: true, note: true, status: true, submittedAt: true,
        reservedCode: true, studentCode: true, studentId: true, syncAttempts: true,
        lastError: true, syncedAt: true, submitIp: true,
        link: { select: { label: true } },
      },
    }),
    db.registrationSubmission.groupBy({
      by: ["status"],
      where: { centerId: user.centerId },
      _count: { _all: true },
    }),
  ]);

  const counts: Record<string, number> = {};
  for (const s of summary) counts[s.status] = s._count._all;

  return ok({
    submissions,
    counts,
    pending: counts["PENDING"] ?? 0,
    synced: counts["SYNCED"] ?? 0,
    duplicates: counts["SKIPPED_DUPLICATE"] ?? 0,
    rejected: counts["REJECTED"] ?? 0,
    lastSync: sync,
  });
});

type SyncBody = { id?: string };

/** POST — مزامنة صريحة (زرار يدوي / polling من جهاز السنتر) */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<SyncBody>(req).catch(() => ({}) as SyncBody);
  const result = await syncRegistrations(user.centerId, user, body.id ? String(body.id) : undefined);
  return ok({ ok: true, result });
});

type RejectBody = { id?: string; reason?: string };

/** PATCH — رفض تسجيل وارد (مفيش طالب بيتعمل، والصف بيتقفل REJECTED) */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<RejectBody>(req);
  const sub = await db.registrationSubmission.findFirst({
    where: { id: String(body.id ?? ""), centerId: user.centerId },
  });
  if (!sub) throw new ApiError("التسجيل الوارد ده مش موجود.", 404);
  if (sub.status === "SYNCED" || sub.status === "SKIPPED_DUPLICATE") {
    throw new ApiError("التسجيل ده اتزامن خلاص واتعمل منه طالب — مش قابل للرفض.", 409);
  }
  const reason = String(body.reason ?? "").trim().slice(0, 300);
  await db.registrationSubmission.update({
    where: { id: sub.id },
    data: { status: "REJECTED", lastError: reason || null },
  });
  await logAudit({
    user,
    action: AUDIT.REGISTRATION_SUBMISSION_REJECTED,
    entity: "REGISTRATION_SUBMISSION",
    entityId: sub.id,
    reason: reason || undefined,
    before: { status: sub.status },
    after: { status: "REJECTED", name: sub.name },
  });
  return ok({ ok: true });
});
