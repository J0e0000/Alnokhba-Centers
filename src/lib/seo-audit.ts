import "server-only";
import { PUBLIC_PATHS, PRIVATE_PATHS, SITE_URL, SITE_NAME } from "./seo";

/* ============================================================
   محرك تدقيق SEO (مركز تحكم SEO — أدمن المنصة فقط)
   ------------------------------------------------------------
   بيجري فحص فعلي حي: بيجيب الصفحات العامة + sitemap + robots +
   llms من نفس السيرفر اللي هوست الطلب، ويحلل الـHTML بـregex
   (صفر تبعيات جديدة — قرار موثق في docs/SEO.md).
   مبدأ صارم: كل مشكلة بتتقرأ من الاستجابة الفعلية — مفيش افتراضات.
   مفيش تعديل تلقائي على أي توجيه فهرسة أو محتوى من هنا أبدًا —
   التوجيهات ملك الكود (seo.ts) وتتطبق بالمراجعة والنشر فقط.
============================================================ */

export type SeoSeverity = "critical" | "high" | "medium" | "low";

export type SeoAutomation = "self-healing" | "manual" | "none";

export type SeoIssue = {
  id: string; // مفتاح ثابت — بيتسجل في AuditLog مع قرار الأدمن
  severity: SeoSeverity;
  page: string;
  title: string;
  explanation: string;
  fix: string;
  automation: SeoAutomation;
};

export type SeoCheckGroup = {
  name: string;
  ok: boolean;
  details: string;
  elapsedMs?: number;
};

export type SeoReport = {
  score: number;
  grade: string;
  baseUrl: string;
  generatedAt: string;
  issues: SeoIssue[];
  checks: SeoCheckGroup[];
  stats: { pagesChecked: number; linksChecked: number; linksBroken: number; htmlBytes: number; ttfbMs: number; elapsedMs: number };
};

type FetchResult = { status: number; text: string; bytes: number; ms: number };

async function grab(url: string, method: "GET" | "HEAD" = "GET", timeoutMs = 12_000): Promise<FetchResult> {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "AlNokhbaSeoAudit/1.0" },
    });
    const text = method === "GET" ? await res.text() : "";
    return { status: res.status, text, bytes: method === "GET" ? text.length : Number(res.headers.get("content-length") ?? 0), ms: Date.now() - t0 };
  } catch {
    return { status: 0, text: "", bytes: 0, ms: Date.now() - t0 };
  }
}

/* ---------- تحليل HTML بـregex (مفيش DOM سيرفر — قرارات خفيفة) ---------- */

function attr(tags: string[], key: string): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const m = tag.match(new RegExp(`${key}\\s*=\\s*["']([^"']*)["']`, "i"));
    if (m) out.push(m[1] ?? "");
  }
  return out;
}

function extractTags(html: string, tag: string): string[] {
  return html.match(new RegExp(`<${tag}\\b[^>]*>`, "gi")) ?? [];
}

function metaContent(html: string, key: "name" | "property", value: string): string {
  const tags = extractTags(html, "meta");
  const hit = tags.find((t) => new RegExp(`${key}\\s*=\\s*["']${value}["']`, "i").test(t));
  if (!hit) return "";
  return attr([hit], "content")[0] ?? "";
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function jaccardText(a: string, b: string): number {
  const shingle = (s: string) => {
    const words = s.split(" ").filter((w) => w.length > 1);
    return new Set(words.slice(0, -1).map((_, i) => words.slice(i, i + 4).join(" ")));
  };
  const A = shingle(a), B = shingle(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

const SEVERITY_WEIGHT: Record<SeoSeverity, number> = { critical: 25, high: 10, medium: 5, low: 1 };

function gradeOf(score: number): string {
  if (score >= 90) return "ممتاز";
  if (score >= 75) return "جيد";
  if (score >= 50) return "يحتاج تحسين";
  return "حرج";
}

/** مسارات خاصة بتوكنات — بنفحصها بصيغة توكن تجريبي (متوقع 404) */
const TOKEN_PREFIXES = ["/s/", "/a/", "/c/"];

function isPrivatePathCovered(path: string, robotsTxt: string): boolean {
  // قاعدة Disallow بتغطي المسار؟ (بدون regex كامل — كفاية إن بادئة المسار متجاهلة)
  const disallows = [...robotsTxt.matchAll(/^Disallow:\s*(\S*)/gim)].map((m) => m[1] ?? "");
  return disallows.some((d) => d && (path === d || path.startsWith(d)));
}

/* ---------- الفحص الفعلي ---------- */

export async function runSeoAudit(baseUrl: string, dismissed: string[] = []): Promise<SeoReport> {
  const issues: SeoIssue[] = [];
  const checks: SeoCheckGroup[] = [];
  const t0 = Date.now();
  const base = baseUrl.replace(/\/+$/, "");

  // ===== 1) الصفحات العامة =====
  const pages = PUBLIC_PATHS.map((p) => ({ path: p, url: `${base}${p === "/" ? "" : p}` }));
  const pageResults: { path: string; res: FetchResult }[] = [];
  let ttfb = 0;
  let htmlBytes = 0;

  for (const page of pages) {
    const res = await grab(page.url);
    pageResults.push({ path: page.path, res });
    if (page.path === "/") { ttfb = res.ms; htmlBytes = res.bytes; }
    if (res.status !== 200 || !res.text) {
      issues.push({
        id: `page-status-${page.path}`, severity: "critical", page: page.path,
        title: `الصفحة العامة ${page.path} مش بترجع 200`,
        explanation: `الحالة الفعلية: ${res.status || "فشل اتصال"}. محرك البحث مش هيقدر يفهرس الصفحة.`,
        fix: "افحص السجلات وسباق النشر — الصفحة لازم ترجع 200 بمحتوى HTML كامل.", automation: "none",
      });
      continue;
    }
    const html = res.text;

    // العنوان والوصف
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim();
    if (!title) {
      issues.push({ id: `title-missing-${page.path}`, severity: "critical", page: page.path, title: "عنوان الصفحة (title) ناقص", explanation: "مفيش <title> في الـHTML — أهم عنصر مفرد في الـSERP.", fix: "أضف title عبر pageMetadata() في src/lib/seo.ts.", automation: "manual" });
    } else if (title.length < 15 || title.length > 65) {
      issues.push({ id: `title-length-${page.path}`, severity: "medium", page: page.path, title: `طول العنوان ${title.length} حرف (المدى الموصى به 15–65)`, explanation: "العناوين الطويلة بتتقص في نتائج البحث والقصيرة بتضعف الرؤية.", fix: "اضبط نص العنوان في pageMetadata للصفحة.", automation: "manual" });
    }
    const desc = metaContent(html, "name", "description");
    if (!desc) {
      issues.push({ id: `desc-missing-${page.path}`, severity: "high", page: page.path, title: "الوصف (meta description) ناقص", explanation: "جوجل بيكتب snippet عشوائي لما الوصف يغيب — CTA أضعف.", fix: "أضف description في pageMetadata().", automation: "manual" });
    } else if (desc.length < 50 || desc.length > 165) {
      issues.push({ id: `desc-length-${page.path}`, severity: "medium", page: page.path, title: `طول الوصف ${desc.length} حرف (المدى الموصى به 50–165)`, explanation: "الوصف الطويل بيتقص، والقصير بيضيّع مساحة الـSERP.", fix: "اضبط الوصف في pageMetadata().", automation: "manual" });
    }

    // الفهرسة — الصفحة العامة ممنوع يكون عليها noindex بالغلط
    const robotsMeta = metaContent(html, "name", "robots");
    if (robotsMeta && /noindex/i.test(robotsMeta)) {
      issues.push({ id: `noindex-on-public-${page.path}`, severity: "critical", page: page.path, title: "الصفحة العامة عليها noindex بالغلط", explanation: `robots meta = "${robotsMeta}" — الصفحة مش هتتضاف للفهرس أصلًا.`, fix: "شيل noindex من metadata الصفحة العامة (راقب privateLayoutMetadata).", automation: "manual" });
    }

    // الكانوني — مطلق ومطابق
    const canonical = attr(extractTags(html, "link").filter((t) => /rel\s*=\s*["']canonical["']/i.test(t)), "href")[0] ?? "";
    const expectedCanonical = `${SITE_URL}${page.path === "/" ? "" : page.path}`;
    if (!canonical) {
      issues.push({ id: `canonical-missing-${page.path}`, severity: "high", page: page.path, title: "Canonical URL ناقص", explanation: "بدون canonical، نسخ الـURL (?utm=، trailing slash) ممكن تتعد محتوى مكرر.", fix: "أضف alternates.canonical في pageMetadata() — بتتولد أوتوماتيك.", automation: "manual" });
    } else if (canonical !== expectedCanonical) {
      issues.push({ id: `canonical-mismatch-${page.path}`, severity: "high", page: page.path, title: "الكانوني مش مطابق للمسار", explanation: `المتوقع: ${expectedCanonical} — الفعلي: ${canonical}.`, fix: "حتى canonical في pageMetadata() بالمسار الصحيح — أو حدّث NEXT_PUBLIC_SITE_URL لو الدومين الرسمي اتغير.", automation: "self-healing" });
    }

    // OG + Twitter
    if (!metaContent(html, "property", "og:title")) issues.push({ id: `og-title-${page.path}`, severity: "medium", page: page.path, title: "og:title ناقص", explanation: "مشاركة الصفحة على السوشيال هتظهر بدون عنوان مضبوط.", fix: "أضف openGraph في pageMetadata().", automation: "manual" });
    if (!metaContent(html, "property", "og:image")) issues.push({ id: `og-image-${page.path}`, severity: "medium", page: page.path, title: "og:image ناقص", explanation: "المشاركات هتظهر بدون صورة — أضعف تفاعل.", fix: "أضف صورة OG في pageMetadata() (وجود /og.jpg في public/).", automation: "manual" });
    if (!metaContent(html, "name", "twitter:card")) issues.push({ id: `twitter-card-${page.path}`, severity: "low", page: page.path, title: "twitter:card ناقص", explanation: "كروت تويتر/X هتظهر بسيطة.", fix: "أضف twitter.card في pageMetadata().", automation: "manual" });

    // H1 — بنفحص وجوده والترتيب، ومن غير فرض «H1 واحد بس» (مش شرط فهرسة)
    const h1Count = (html.match(/<h1[\s>]/gi) ?? []).length;
    if (h1Count === 0) issues.push({ id: `h1-missing-${page.path}`, severity: "high", page: page.path, title: "مفيش H1 في الصفحة", explanation: "العنوان الرئيسي بيساعد المحرك والقارئ يفهم موضوع الصفحة.", fix: "أضف H1 واحد واضح في أعلى المحتوى.", automation: "manual" });
    const headings = [...html.matchAll(/<h([1-6])[\s>]/gi)].map((m) => Number(m[1]));
    let sawH2 = false;
    for (const lvl of headings) {
      if (lvl <= 2) sawH2 = true;
      else if (!sawH2) { issues.push({ id: `heading-order-${page.path}`, severity: "low", page: page.path, title: "تسلسل العناوين ناقص (H3 قبل أي H1/H2)", explanation: "الهرمية السليمة بتسهّل الفهم للقارئ والزاحف.", fix: "رتّب العناوين: H1 ثم H2 ثم H3 تحت أقرب H2.", automation: "manual" }); break; }
    }

    // الصور — alt إلزامي + lazy تحت الطية + أبعاد ضد الـCLS
    const imgs = extractTags(html, "img");
    const missingAlt = imgs.filter((t) => !attr([t], "alt").length).length;
    if (missingAlt > 0) issues.push({ id: `img-alt-${page.path}`, severity: "medium", page: page.path, title: `${missingAlt} صورة من غير alt`, explanation: "الـalt إتاحة + فهم المحرك لمحتوى الصورة.", fix: "أضف alt وصفي لكل <img> (ولو decorative: alt=\"\").", automation: "manual" });
    const noDims = imgs.filter((t) => !attr([t], "width").length && !attr([t], "height").length).length;
    if (noDims > 0) issues.push({ id: `img-dims-${page.path}`, severity: "low", page: page.path, title: `${noDims} صورة بدون width/height`, explanation: "الأبعاد المحجوزة بتمنع layout shift (CLS).", fix: "حدد width/height أو استخدم next/image.", automation: "manual" });

    // JSON-LD — لازم يترجم JSON سليم
    const ldBlocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1] ?? "");
    const parsed: Record<string, unknown>[] = [];
    for (const block of ldBlocks) {
      try { parsed.push(JSON.parse(block.trim()) as Record<string, unknown>); }
      catch { issues.push({ id: `ldjson-invalid-${page.path}`, severity: "high", page: page.path, title: "بلوك JSON-LD مش صالح", explanation: "بيانات منظمة معطوبة بتتجاهل من جوجل وبتقدر تضر الثقة.", fix: "صحح الـJSON في منشئ البيانات في src/lib/seo.ts.", automation: "manual" }); }
    }
    const types = parsed.map((p) => p["@type"]).filter(Boolean);
    if (page.path === "/") {
      for (const required of ["Organization", "WebSite", "SoftwareApplication", "FAQPage"]) {
        if (!types.includes(required)) issues.push({ id: `ldjson-${required}-${page.path}`, severity: "medium", page: page.path, title: `نوع ${required} مش موجود في JSON-LD`, explanation: "النوع ده متوقع في صفحة الهبوط لأن محتواها فعليًا بيشمله.", fix: `أضف منشئ ${required} في seo.ts وطابقه مع المحتوى الظاهر.`, automation: "manual" });
      }
    }

    // الروابط الداخلية — كلها لازم تعيش
    const hrefs = attr(extractTags(html, "a"), "href")
      .map((h) => h.trim())
      .filter((h) => h.startsWith("/") && !h.startsWith("//"));
    const SKIP = ["/api/", "/s/", "/a/", "/c/", "/prototypes", "/blocked-host", "/logout"];
    const internal = [...new Set(hrefs.filter((h) => !SKIP.some((s) => h.startsWith(s)) && !/\.(png|jpg|jpeg|webp|svg|ico|css|js|txt|xml|webmanifest)$/.test(h)))];
    let broken = 0;
    for (const link of internal) {
      const r = await grab(`${base}${link}`, "GET", 8000);
      if (r.status < 200 || r.status >= 400) {
        broken++;
        issues.push({ id: `broken-link-${link}`, severity: "high", page: page.path, title: `لينك داخلي مكسور: ${link}`, explanation: `الحالة الفعلية ${r.status} — الروابط المكسورة بتشتت الزاحف وبتضعف الزحف.`, fix: "صلح اللينك أو شيله من الصفحة.", automation: "manual" });
      }
    }

    // أساسات أداء من الـHTML نفسه (مؤشرات — CWV الكامل بمقياس حقيقي على الإنتاج)
    if (!metaContent(html, "name", "viewport")) issues.push({ id: `viewport-${page.path}`, severity: "high", page: page.path, title: "meta viewport ناقص", explanation: "بدونه الجوال بيرندر سطح مكتب مكبّر — ضرر موبايل مباشر.", fix: "أضف viewport في layout (موجود في generateViewport).", automation: "manual" });
    if (!/<html[^>]+lang\s*=/i.test(html)) issues.push({ id: `lang-${page.path}`, severity: "low", page: page.path, title: "سمة lang ناقصة على <html>", explanation: "اللغة بتساعد المحرك والأدوات الإتاحة.", fix: "أضف lang=\"ar\" على html في layout.tsx.", automation: "manual" });
    const scriptCount = (html.match(/<script\b/gi) ?? []).length;
    if (htmlBytes > 300_000) issues.push({ id: `html-weight-${page.path}`, severity: "medium", page: page.path, title: `حجم HTML كبير (${Math.round(htmlBytes / 1024)}KB)`, explanation: "HTML تقيل بيبطئ LCP على الشبكات الضعيفة.", fix: "قلل المحتوى فوق الطية أو قسّم الأقسام.", automation: "manual" });

    checks.push({ name: `صفحة ${page.path}`, ok: res.status === 200, details: `${res.status} · ${Math.round(res.bytes / 1024)}KB · ${scriptCount} سكريبت · ${internal.length} لينك داخلي`, elapsedMs: res.ms });
  }

  // ===== 2) تكرار العناوين/الأوصاف/المحتوى بين الصفحات العامة =====
  if (pageResults.length > 1) {
    const okPages = pageResults.filter((p) => p.res.status === 200);
    const titles = okPages.map((p) => (p.res.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim());
    const dupTitles = titles.filter((t, i) => t && titles.indexOf(t) !== i);
    if (dupTitles.length) issues.push({ id: "dup-titles", severity: "high", page: "متعدد", title: "عناوين مكررة بين الصفحات العامة", explanation: `عنوان متكرر: ${dupTitles[0]}. التمييز بين الصفحات أساسي للفهرسة.`, fix: "خصّص title لكل صفحة.", automation: "manual" });
    const descs = okPages.map((p) => metaContent(p.res.text, "name", "description"));
    const dupDescs = descs.filter((d, i) => d && descs.indexOf(d) !== i);
    if (dupDescs.length) issues.push({ id: "dup-descs", severity: "medium", page: "متعدد", title: "أوصاف meta مكررة بين الصفحات", explanation: "الوصف الموحد بيفقد أهميته في الـSERP.", fix: "اكتب وصف مميز لكل صفحة.", automation: "manual" });
    for (let i = 0; i < okPages.length; i++) {
      for (let j = i + 1; j < okPages.length; j++) {
        const sim = jaccardText(stripTags(okPages[i].res.text), stripTags(okPages[j].res.text));
        if (sim > 0.9) issues.push({ id: `dup-content-${i}-${j}`, severity: "medium", page: `${okPages[i].path} ↔ ${okPages[j].path}`, title: `تشابه محتوى ${Math.round(sim * 100)}%`, explanation: "محتوى متشابه جدًا = محتوى مكرر عمليًا.", fix: "خصّص المحتوى لكل صفحة أو وجّه بـcanonical.", automation: "manual" });
      }
    }
  }

  // ===== 3) sitemap.xml =====
  const sm = await grab(`${base}/sitemap.xml`);
  {
    const smOk = sm.status === 200 && /<urlset/i.test(sm.text) && sm.text.includes("<?xml");
    checks.push({ name: "sitemap.xml", ok: smOk, details: smOk ? `${(sm.text.match(/<loc>/g) ?? []).length} مسار · ${sm.ms}ms` : `HTTP ${sm.status || "فشل"}`, elapsedMs: sm.ms });
    if (!smOk) {
      issues.push({ id: "sitemap-missing", severity: "high", page: "/sitemap.xml", title: "الـsitemap مش شغال أو مش XML سليم", explanation: "خريطة الموقع هي دليل الزحف الأساسي.", fix: "راجع src/app/sitemap.ts.", automation: "self-healing" });
    } else {
      const locs = [...sm.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => (m[1] ?? "").replace(/\/+$/, "") || "/");
      for (const loc of locs) {
        const path = loc.replace(/^https?:\/\/[^/]+/, "") || "/";
        if (PRIVATE_PATHS.some((p) => path === p || path.startsWith(p))) {
          issues.push({ id: `sitemap-private-${path}`, severity: "critical", page: "/sitemap.xml", title: `مسار خاص في الـsitemap: ${path}`, explanation: "صفحة خاصة معلنة للزحف — تسريب فهرسة.", fix: "شيلها من PUBLIC_PATHS في seo.ts — الـsitemap بيولد منها.", automation: "self-healing" });
        } else if (!PUBLIC_PATHS.includes(path as (typeof PUBLIC_PATHS)[number])) {
          issues.push({ id: `sitemap-extra-${path}`, severity: "medium", page: "/sitemap.xml", title: `مسار في الـsitemap مش في سجل الصفحات العامة: ${path}`, explanation: "كل URL في الـsitemap لازم يكون صفحة عامة حقيقية.", fix: "زامن PUBLIC_PATHS في src/lib/seo.ts مع sitemap.ts.", automation: "self-healing" });
        }
        const r = await grab(loc, "GET", 8000);
        if (r.status !== 200) issues.push({ id: `sitemap-dead-${path}`, severity: "high", page: "/sitemap.xml", title: `URL في الـsitemap بيرجع ${r.status}: ${loc}`, explanation: "URL ميت في الخريطة بيهدر ميزانية الزحف.", fix: "شيله أو صلحه.", automation: "self-healing" });
      }
    }
  }

  // ===== 4) robots.txt =====
  const rb = await grab(`${base}/robots.txt`);
  {
    const rbOk = rb.status === 200 && /user-agent/i.test(rb.text);
    checks.push({ name: "robots.txt", ok: rbOk, details: rbOk ? `${rb.text.split("User-agent").length - 1} مجموعة قواعد · ${rb.ms}ms` : `HTTP ${rb.status || "فشل"}`, elapsedMs: rb.ms });
    if (!rbOk) issues.push({ id: "robots-missing", severity: "high", page: "/robots.txt", title: "robots.txt مش متاح", explanation: "الزواحف بتفترض السماح الكامل بدون الملف — خطر تسريب مسارات خاصة.", fix: "راجع src/app/robots.ts.", automation: "self-healing" });
    else {
      if (!/sitemap:\s*\S+/i.test(rb.text)) issues.push({ id: "robots-sitemap-ref", severity: "high", page: "/robots.txt", title: "robots.txt مفيهوش سطر Sitemap:", explanation: "الزاحف بيتعلم مكان الخريطة من السطر ده.", fix: "راجع robots.ts — بيرجع sitemap أوتوماتيك.", automation: "self-healing" });
      for (const p of PRIVATE_PATHS) {
        if (!isPrivatePathCovered(p, rb.text)) {
          issues.push({ id: `robots-uncovered-${p}`, severity: "medium", page: "/robots.txt", title: `مسار خاص ${p} مش متغطي بـDisallow في robots`, explanation: "الصفحة الخاصة مسموحة للزحف رغم إنها noindex — حماية مزدوجة أحسن.", fix: "اتأكد إن PRIVATE_PATHS في seo.ts شاملة المسار.", automation: "self-healing" });
        }
      }
      // فحص «الحجب الكامل» جوه بلوك User-agent: * بس — عشان
      // Disallow: / بتاعة مجموعة السكرابرز (Bytespider…) ما تتقراش غلط كـحرجة
      const starBlock = rb.text.split(/^user-agent:\s*\*\s*$/im).slice(1).join("\n");
      if (starBlock && /^disallow:\s*\/\s*$/im.test(starBlock) && !/^allow:\s*\//im.test(starBlock)) {
        issues.push({ id: "robots-block-all", severity: "critical", page: "/robots.txt", title: "robots.txt بيمنع الزحف للموقع كله", explanation: "Disallow: / تحت User-agent: * بيفصل الموقع عن البحث تمامًا.", fix: "راجع قواعد robots.ts فورًا.", automation: "self-healing" });
      }
    }
  }

  // ===== 5) llms.txt =====
  const llms = await grab(`${base}/llms.txt`);
  {
    const okLlms = llms.status === 200 && llms.text.includes(SITE_NAME);
    checks.push({ name: "llms.txt", ok: okLlms, details: okLlms ? `${llms.bytes} بايت · ${llms.ms}ms` : `HTTP ${llms.status || "فشل"}`, elapsedMs: llms.ms });
    if (!okLlms) issues.push({ id: "llms-missing", severity: "medium", page: "/llms.txt", title: "llms.txt مش متاح", explanation: "ملف تعريف المنصة للأنظمة الآلية (مش متطلب ترتيب من جوجل — أداة توضيح بس).", fix: "راجع src/app/llms.txt/route.ts — بيتولد من seo.ts.", automation: "self-healing" });
    else {
      const foreign = [...llms.text.matchAll(/https:\/\/([^/\s)]+)/g)].map((m) => m[1]).filter((h) => !SITE_URL.includes(h.replace(/^www\./, "")) && !h.startsWith(new URL(SITE_URL).host));
      if (foreign.length) issues.push({ id: "llms-stale-url", severity: "medium", page: "/llms.txt", title: `روابط بدومين قديم في llms.txt: ${foreign.slice(0, 3).join(", ")}`, explanation: "دومين مش هو الكانوني الحالي — زي ما حصل مع دومين قديم بيرجع 404.", fix: "الملف بيتولد من SITE_URL في seo.ts — حدّث NEXT_PUBLIC_SITE_URL أو الافتراضي.", automation: "self-healing" });
    }
  }

  // ===== 6) الفهرسية الفعلية للصفحات الخاصة =====
  {
    const pageLike = [...PRIVATE_PATHS].filter((p) => !TOKEN_PREFIXES.some((t) => p.startsWith(t)) && p !== "/prototypes");
    let indexed = 0, checked = 0;
    for (const p of pageLike) {
      const r = await grab(`${base}${p}`, "GET", 8000);
      checked++;
      if (r.status === 200 && r.text) {
        const robotsMeta = metaContent(r.text, "name", "robots");
        const noindex = /noindex/i.test(robotsMeta);
        if (!noindex) { indexed++; issues.push({ id: `private-indexable-${p}`, severity: "high", page: p, title: `صفحة خاصة (${p}) قابلة للفهرسة`, explanation: "بتترجع 200 بدون noindex — ممكن تتخزن في محركات البحث.", fix: "أضف privateLayoutMetadata() في layout الصفحة.", automation: "manual" }); }
      }
    }
    for (const t of TOKEN_PREFIXES) {
      const r = await grab(`${base}${t}seo-probe-token`, "GET", 8000);
      // سلوك الصفحة الموثق: client shell + تحقق سيرفر في claim API —
      // فالتوكن الشاذ بيرجع 200 فاضية من أي داتا. المطلوب الوحيد: مفيش فهرسة.
      if (r.status === 200 && r.text && !/noindex/i.test(metaContent(r.text, "name", "robots"))) {
        issues.push({ id: `token-route-indexable-${t}`, severity: "high", page: t, title: `مسار توكن ${t} بيرجع 200 بدون noindex`, explanation: "روابط التوكنات المؤقتة لازم تكون مستثناة من الفهرسة دايمًا.", fix: "اتأكد إن layout المسار بستخدم privateLayoutMetadata().", automation: "manual" });
      }
    }
    checks.push({ name: "فهرسية الصفحات الخاصة", ok: indexed === 0, details: `${checked} صفحة خاصة مفحوصة + ${TOKEN_PREFIXES.length} بادئة توكن — ${indexed} قابلة للفهرسة` });
  }

  // ===== 7) حراسة API + صورة OG =====
  {
    const api = await grab(`${base}/api/students`, "GET", 8000);
    if (api.status === 200) issues.push({ id: "api-anon-open", severity: "critical", page: "/api/students", title: "API خاص بيرد 200 بدون جلسة", explanation: "ده مش SEO بس — تسريب بيانات محتمل (الحراسة مش شغالة).", fix: "افحص requireCenterUser في الراوت فورًا — ثغرة أمنية.", automation: "none" });
    checks.push({ name: "حراسة API", ok: api.status === 401, details: `GET /api/students بدون جلسة → ${api.status || "فشل"} (متوقع 401)` });

    const og = await grab(`${base}/og.jpg`, "HEAD", 8000);
    if (og.status !== 200) issues.push({ id: "og-image-missing", severity: "medium", page: "/og.jpg", title: "صورة OG مش متاحة", explanation: "metadata بتشاور على صورة ميتة.", fix: "أعد رفع public/og.jpg.", automation: "manual" });
    else if (og.bytes > 500_000) issues.push({ id: "og-image-heavy", severity: "low", page: "/og.jpg", title: `صورة OG تقيلة (${Math.round(og.bytes / 1024)}KB)`, explanation: "أكثر من 500KB بتظهر بطيء في المعاينات.", fix: "اضغط الصورة (هدف <200KB JPEG 1200×630).", automation: "manual" });
    checks.push({ name: "صورة OG", ok: og.status === 200, details: `${og.status} · ${Math.round(og.bytes / 1024)}KB` });
  }

  // ===== النتيجة =====
  const visible = issues.filter((i) => !dismissed.includes(i.id));
  const score = Math.max(0, 100 - visible.reduce((sum, i) => sum + SEVERITY_WEIGHT[i.severity], 0));
  return {
    score,
    grade: gradeOf(score),
    baseUrl: base,
    generatedAt: new Date().toISOString(),
    issues: visible,
    checks,
    stats: {
      pagesChecked: pages.length,
      linksChecked: checks.filter((c) => c.name.startsWith("صفحة")).length,
      linksBroken: visible.filter((i) => i.id.startsWith("broken-link-")).length,
      htmlBytes, ttfbMs: ttfb,
      elapsedMs: Date.now() - t0,
    },
  };
}

/* ---------- كاش قصير (10 دقايق) عشان الفحص بيجيب صفحات فعلية ---------- */
let cache: { at: number; base: string; report: SeoReport } | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000;

/** الفحص مع كاش 10 دقايق — force=true بي تجاوزه (زر «فحص جديد») */
export async function getOrRunSeoReport(baseUrl: string, dismissed: string[], force: boolean): Promise<SeoReport> {
  const base = baseUrl.replace(/\/+$/, "");
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS && cache.base === base) return cache.report;
  const report = await runSeoAudit(base, dismissed);
  cache = { at: Date.now(), base, report };
  return report;
}
