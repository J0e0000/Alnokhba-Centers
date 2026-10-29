import { db } from "@/lib/db";
import { fail, handler, ok, readJson } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";
import { invalidateTenantCache, normalizeHost } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/* ============================================================
   إدارة دومينات السنترات — منصة-ADMIN فقط (موافقة النطاقات قرار منصّة).
   POST   { centerId, domain }        → إضافة دومين + توليد توكن تحقق
   GET    ?centerId=…                 → قايمة دومينات سنتر (+ التوكن للغير موثق)
   PATCH  { id, verified:false }      → إلغاء توثيق (تعليق نطاق فورًا)
   DELETE ?id=…                       → مسح الدومين
   كل العمليات بتفضّي كاش الـ middleware خلال ≤60ث.
============================================================ */

const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

export const GET = handler(async (req: Request) => {
  await requireAdmin();
  const centerId = new URL(req.url).searchParams.get("centerId");
  if (!centerId) return fail("حدد centerId", 400);
  const rows = await db.tenantDomain.findMany({
    where: { centerId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, domain: true, verified: true, verificationToken: true,
      verifiedAt: true, createdAt: true,
    },
  });
  return ok({ domains: rows });
});

export const POST = handler(async (req: Request) => {
  await requireAdmin();
  const body = await readJson<{ centerId?: string; domain?: string }>(req);
  const centerId = body.centerId ?? "";
  const domain = normalizeHost(body.domain ?? "");
  if (!centerId || !domain) return fail("centerId و domain مطلوبين", 400);
  if (!DOMAIN_RE.test(domain)) return fail("الدومين مش شكله صح — زي centers.example.com", 400);
  const center = await db.center.findUnique({ where: { id: centerId }, select: { id: true, status: true } });
  if (!center) return fail("مفيش سنتر بالمعرف ده", 404);
  const dup = await db.tenantDomain.findUnique({ where: { domain } });
  if (dup) return fail(dup.centerId === centerId ? "الدومين ده متسجل لنفس السنتر" : "الدومين ده مسجل لسنتر تاني", 409);
  const row = await db.tenantDomain.create({ data: { centerId, domain } });
  invalidateTenantCache();
  return ok({ domain: row }, { status: 201 });
});

export const PATCH = handler(async (req: Request) => {
  await requireAdmin();
  const body = await readJson<{ id?: string; verified?: boolean; rotateToken?: boolean }>(req);
  if (!body.id) return fail("حدد id", 400);
  // rotateToken → توكن جديد عشان إعادة التحقق (القديم يبقى لغي القيمة فورًا)
  // verified:false → تعليق النطاق فورًا (السجل هيتشال من allowlist خلال ≤60ث)
  const data: { verified?: boolean; verifiedAt?: Date | null; verificationToken?: string } = {};
  if (body.rotateToken) data.verificationToken = crypto.randomUUID().replaceAll("-", "") + Math.random().toString(36).slice(2, 10);
  if (body.verified === false) { data.verified = false; data.verifiedAt = null; }
  const row = await db.tenantDomain.update({ where: { id: body.id }, data });
  invalidateTenantCache();
  return ok({ domain: row });
});

export const DELETE = handler(async (req: Request) => {
  await requireAdmin();
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return fail("حدد id", 400);
  await db.tenantDomain.delete({ where: { id } });
  invalidateTenantCache();
  return ok({ deleted: true });
});
