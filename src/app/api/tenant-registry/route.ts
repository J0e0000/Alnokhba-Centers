import { ok, handler } from "@/lib/api";
import { platformHosts, verifiedTenantDomains } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/**
 * GET /api/tenant-registry — قايمة الهوستات المسموحة (المنصة + الدومينات الموثّقة).
 * عام عن قصد — فيه أسماء دومينات فقط، صفر أسرار وصفر بيانات مستأجرين.
 * الـ middleware بيستهلكه بكاش 60ث لكل isolate، والكاش في الـ CDN برضه 60ث.
 */
export const GET = handler(async () => {
  const domains = await verifiedTenantDomains();
  return ok(
    { hosts: [...platformHosts(), ...domains.map((d) => d.domain)] },
    { headers: { "Cache-Control": "s-maxage=60, stale-while-revalidate=300" } },
  );
});
