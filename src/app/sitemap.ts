import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { SITE_URL, PUBLIC_PATHS } from "@/lib/seo";
import { normalizeHost, verifiedTenantDomains } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/* sitemap.xml ديناميكي وحسب الهوست:
   - على دومين سنتر موثّق → خريطة موقع السنتر نفسه فقط.
   - على هوست المنصة → الصفحات العامة الفعلية للمنصة.
   ممنوع يضاف: الداشبورد، البورتالات، صفحات الدخول، الـ API،
   صفحات التوكنات المؤقتة (/s /a /c)، وصفحات noindex.
   لما يضاف منتج أو صفحة عامة جديدة → تتضاف في PUBLIC_PATHS في seo.ts. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const lastModified = new Date();

  const h = await headers();
  const host = normalizeHost(h.get("x-nk-tenant-host") ?? h.get("x-forwarded-host") ?? h.get("host"));
  if (host) {
    try {
      const list = await verifiedTenantDomains();
      if (list.some((d) => d.domain === host)) {
        // دومين سنتر موثّق — خريطة الموقع بتاعة هو
        return [{ url: `https://${host}/`, lastModified, changeFrequency: "weekly" as const, priority: 1 }];
      }
    } catch {
      /* فشل الـ registry → نرجّع خريطة المنصة عادي */
    }
  }

  return PUBLIC_PATHS.map((path) => ({
    url: `${SITE_URL}${path === "/" ? "" : path}`,
    lastModified,
    changeFrequency: "weekly" as const,
    priority: path === "/" ? 1 : 0.8,
  }));
}
