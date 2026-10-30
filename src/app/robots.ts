import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { SITE_URL, PRIVATE_PATHS } from "@/lib/seo";
import { normalizeHost, verifiedTenantDomains } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/* robots.txt ديناميكي — مصدره نفس قائمة المسارات الخاصة في seo.ts.
   ⚠️ robots.txt أداة زحف مش أداة أمن: الحماية الفعلية للمسارات الخاصة
   هي المصادقة والتفويض في الـ API — هنا بنخلي الزحف نظيف بس.

   طبقات الحماية من سحب الواجهة (صعّب السرقة، ما تخبيش):
   ─ بوتات AI المهذبة: مسموح ليها صفحة الهبوط العامة بس (زي llms.txt)
     وممنوعة من شجرة المنصة والـ API.
   ─ سكرابرز عدوانية معروفة (تدريب جماعي/نسخ مواقع): ممنوعة من الموقع كله.
   ─ الباقي: نفس قواعد المسارات الخاصة.
   الحماية على مستوى الشبكة (AI Crawl Control / Bot Fight Mode) إعداد
   حساب Cloudflare بتاع المالك — مش من الكود.

   حسب الهوست: على دومين سنتر موثّق، لينك الـ sitemap والـ host بيبقوا
   بتوع السنتر نفسه — مش بتوع المنصة. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const privateRules = [...PRIVATE_PATHS, "/api/"];

  let sitemapUrl = `${SITE_URL}/sitemap.xml`;
  let hostUrl = SITE_URL;
  const h = await headers();
  const host = normalizeHost(h.get("x-nk-tenant-host") ?? h.get("x-forwarded-host") ?? h.get("host"));
  if (host) {
    try {
      const list = await verifiedTenantDomains();
      if (list.some((d) => d.domain === host)) {
        sitemapUrl = `https://${host}/sitemap.xml`;
        hostUrl = `https://${host}`;
      }
    } catch {
      /* فشل الـ registry → قيم المنصة الافتراضية */
    }
  }

  return {
    rules: [
      /* بوتات AI — صفحة الهبوط العامة بس */
      {
        userAgent: [
          "GPTBot",
          "OAI-SearchBot",
          "ChatGPT-User",
          "ClaudeBot",
          "Claude-User",
          "Claude-SearchBot",
          "Google-Extended",
          "Applebot-Extended",
          "PerplexityBot",
          "Perplexity-User",
          "cohere-ai",
          "Amazonbot",
          "meta-externalagent",
        ],
        allow: "/",
        disallow: privateRules,
      },
      /* سكرابرز عدوانية — ممنوعة كليًا */
      {
        userAgent: ["Bytespider", "CCBot", "Diffbot", "ImagesiftBot"],
        disallow: "/",
      },
      /* الباقي — محركات البحث والزواحف العامة */
      {
        userAgent: "*",
        allow: "/",
        disallow: privateRules,
      },
    ],
    sitemap: sitemapUrl,
    host: hostUrl,
  };
}
