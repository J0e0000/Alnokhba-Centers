import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireManager, ApiError, generateQrToken as randomToken } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";

export const dynamic = "force-dynamic";

/* ============================================================
   روابط التسجيل الذاتي — إنشاء / إيقاف / تجديد (المدير فقط)
   ------------------------------------------------------------
   كل لينك = token opaque مرتبط بالسنتر من الداتابيز (مفيش centerId
   في الرابط). التسجيل عبر /api/public/registration بيتحل للسنتر من
   التوكن — يعني اللينكات شغالة على أي دومين (المنصة أو دومين السنتر).
   التجديد (regenerate) = قفل كل اللينكات النشطة + توكن جديد.
============================================================ */

export const GET = handler(async () => {
  const user = await requireManager();
  const links = await db.registrationLink.findMany({
    where: { centerId: user.centerId },
    orderBy: { createdAt: "desc" },
  });
  const submissionsByLink = await db.registrationSubmission.groupBy({
    by: ["linkId"],
    where: { centerId: user.centerId },
    _count: { _all: true },
  });
  const counts = new Map(submissionsByLink.map((s) => [s.linkId, s._count._all]));
  return ok({
    links: links.map((l) => ({
      id: l.id,
      token: l.token,
      label: l.label,
      isActive: l.isActive,
      useCount: l.useCount,
      submissions: counts.get(l.id) ?? 0,
      createdAt: l.createdAt,
      revokedAt: l.revokedAt,
      createdByName: l.createdByName,
    })),
  });
});

type Body = {
  action?: "create" | "regenerate";
  label?: string;
};

/** POST — إنشاء لينك جديد أو تجديد (قفل القديم + توكن جديد) */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<Body>(req);
  const label = String(body.label ?? "").trim().slice(0, 60) || "لينك التسجيل";

  if (body.action === "regenerate") {
    const old = await db.registrationLink.findMany({
      where: { centerId: user.centerId, isActive: true },
      select: { id: true },
    });
    await db.registrationLink.updateMany({
      where: { id: { in: old.map((o) => o.id) } },
      data: { isActive: false, revokedAt: new Date() },
    });
  }

  const link = await db.registrationLink.create({
    data: {
      centerId: user.centerId,
      token: randomToken(),
      label,
      createdById: user.id,
      createdByName: user.name,
    },
  });
  await logAudit({
    user,
    action: body.action === "regenerate" ? AUDIT.REGISTRATION_LINK_UPDATED : AUDIT.REGISTRATION_LINK_CREATED,
    entity: "REGISTRATION_LINK",
    entityId: link.id,
    after: { label, regenerated: body.action === "regenerate" },
  });
  return ok({ link: { id: link.id, token: link.token, label: link.label, isActive: link.isActive } }, { status: 201 });
});

type PatchBody = { id?: string; isActive?: boolean; label?: string };

/** PATCH — إيقاف/تشغيل أو إعادة تسمية لينك */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<PatchBody>(req);
  const link = await db.registrationLink.findFirst({
    where: { id: String(body.id ?? ""), centerId: user.centerId },
  });
  if (!link) throw new ApiError("اللينك ده مش موجود.", 404);

  const data: { isActive?: boolean; label?: string } = {};
  if (typeof body.isActive === "boolean") {
    // الإيقاف المؤقت بس مش إبطال نهائي: revokedAt بيتبقى للتجديد فقط —
    // اللينك الموقوف بيرد 403 «التسجيل مقفول» مش 404 «مش موجود»
    data.isActive = body.isActive;
  }
  const newLabel = String(body.label ?? "").trim().slice(0, 60);
  if (newLabel) data.label = newLabel;
  if (Object.keys(data).length === 0) throw new ApiError("مفيش تعديل مطلوب.", 400);

  await db.registrationLink.update({ where: { id: link.id }, data });
  await logAudit({
    user,
    action: AUDIT.REGISTRATION_LINK_UPDATED,
    entity: "REGISTRATION_LINK",
    entityId: link.id,
    before: { isActive: link.isActive, label: link.label },
    after: data,
  });
  return ok({ ok: true });
});
