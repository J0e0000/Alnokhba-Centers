#!/usr/bin/env node
/**
 * قياس Core Web Vitals مختبري (Lighthouse) عبر PageSpeed Insights API
 * -------------------------------------------------------------------
 * الاستخدام:
 *   PSI_API_KEY=<مفتاحك المجاني> node scripts/psi-measure.mts [url]
 *   (افتراضي: https://alnokhba-centers-nine.vercel.app/)
 *
 * المفتاح مجاني دقيقتين: console.cloud.google.com → مشروع جديد →
 * API Library → "PageSpeed Insights API" → Enable → Credentials →
 * API key → نسخ. (بدون مفتاح الـAPI بيشتغل بحصة يومية مشتركة صغيرة
 * بتخلص بسرعة — بالمعرّف ده السكريبت بيرجع رسالة quota واضحة.)
 *
 * بيطلع: درجات الأقسام + FCP/LCP/TBT/CLS/SI/TTI بالمللي ثانية
 * + بيانات المستخدمين الحقيقيين (CrUX) لو متوفرة.
 */
const KEY = process.env.PSI_API_KEY || "";
const URL_TO_TEST = process.argv[2] || "https://alnokhba-centers-nine.vercel.app/";

if (!KEY) {
  console.error("حط المفتاح: PSI_API_KEY=... node scripts/psi-measure.mts");
  console.error("خطوات المفتاح المجاني فوق في الهيدر.");
  process.exit(1);
}

type Metrics = Record<string, number>;

async function run(strategy: "mobile" | "desktop"): Promise<void> {
  const api = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
  api.searchParams.set("url", URL_TO_TEST);
  api.searchParams.set("strategy", strategy);
  api.searchParams.set("key", KEY);
  for (const c of ["performance", "seo", "best-practices", "accessibility"]) {
    api.searchParams.set("category", c);
  }
  const res = await fetch(api, { signal: AbortSignal.timeout(120_000) });
  const json = (await res.json()) as {
    error?: { message?: string };
    lighthouseResult?: {
      finalDisplayedUrl?: string;
      categories?: Record<string, { score?: number | null }>;
      audits?: Record<string, { details?: { items?: Metrics[] } }>;
    };
    loadingExperience?: { overall_category?: string; metrics?: Record<string, { percentile?: number; category?: string }> };
  };
  if (json.error) {
    console.error(`[${strategy}] API:`, json.error.message ?? "فشل");
    return;
  }
  const lr = json.lighthouseResult!;
  const cats = Object.fromEntries(
    Object.entries(lr.categories ?? {}).map(([k, v]) => [k, Math.round((v.score ?? 0) * 100)]),
  );
  const m = lr.audits?.metrics?.details?.items?.[0] ?? {};
  console.log(`\n━━━ ${strategy.toUpperCase()} — ${lr.finalDisplayedUrl} ━━━`);
  console.log("الأقسام:", cats);
  console.log(
    [
      `FCP=${m.firstContentfulPaint}ms`,
      `LCP=${m.largestContentfulPaint}ms (المستهدف ≤2500)`,
      `TBT=${m.totalBlockingTime}ms (وكيل INP)`,
      `CLS=${m.cumulativeLayoutShift} (المستهدف <0.1)`,
      `SI=${m.speedIndex}ms`,
      `TTI=${m.interactive}ms`,
    ].join(" · "),
  );
  const lex = json.loadingExperience;
  if (lex?.overall_category && lex.overall_category !== "NONE") {
    console.log("CrUX (مستخدمين حقيقيين):", lex.overall_category);
    for (const [k, v] of Object.entries(lex.metrics ?? {})) {
      console.log(`  ${k}: p75=${v.percentile} ${v.category}`);
    }
  } else {
    console.log("CrUX (مستخدمين حقيقيين): لسه مفيش بيانات كفاية — بتتكون تلقائيًا بعد الترافيك الميداني.");
  }
}

await run("mobile");
await run("desktop");
