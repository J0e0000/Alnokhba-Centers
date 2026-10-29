import { ok, handler } from "@/lib/api";
import { isPlatformHost, normalizeHost, resolveTenantByHost } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/**
 * GET /api/tenant/branding — هوية السنتر العامة حسب الهوست (للانتشار/اللوجين).
 * عام: أسماء وألوان ولوغو فقط (نفس اللي بيظهر في الواجهة أصلًا).
 * هوست المنصة → { tenant: null } والواجهة تستخدم الهوية الافتراضية.
 */
export const GET = handler(async (req: Request) => {
  const host = normalizeHost(req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  if (!host || isPlatformHost(host)) return ok({ tenant: null });
  const tenant = await resolveTenantByHost(host);
  return ok(
    {
      tenant: tenant
        ? {
            name: tenant.name, slogan: tenant.slogan, logo: tenant.logo,
            primaryColor: tenant.primaryColor, secondaryColor: tenant.secondaryColor,
            accentColor: tenant.accentColor,
          }
        : null,
    },
    { headers: { "Cache-Control": "s-maxage=120, stale-while-revalidate=600" } },
  );
});
