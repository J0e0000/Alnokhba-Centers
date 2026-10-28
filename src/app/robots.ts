import type { MetadataRoute } from "next";
import { SITE_URL, PRIVATE_PATHS } from "@/lib/seo";

/* robots.txt ديناميكي — مصدره نفس قائمة المسارات الخاصة في seo.ts.
   ⚠️ robots.txt أداة زحف مش أداة أمن: الحماية الفعلية للمسارات الخاصة
   هي المصادقة والتفويض في الـ API — هنا بنخلي الزحف نظيف بس.

   طبقات الحماية من سحب الواجهة (صعّب السرقة، ما تخبيش):
   ─ بوتات AI المهذبة: مسموح ليها صفحة الهبوط العامة بس (زي llms.txt)
     وممنوعة من شجرة المنصة والـ API.
   ─ سكرابرز عدوانية معروفة (تدريب جماعي/نسخ مواقع): ممنوعة من الموقع كله.
   ─ الباقي: نفس قواعد المسارات الخاصة.
   الحماية على مستوى الشبكة (AI Crawl Control / Bot Fight Mode) إعداد
   حساب Cloudflare بتاع المالك — مش من الكود. */
export default function robots(): MetadataRoute.Robots {
  const privateRules = [...PRIVATE_PATHS, "/api/"];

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
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
