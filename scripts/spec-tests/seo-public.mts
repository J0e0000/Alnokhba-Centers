/**
 * اختبارات SEO — الصفحات العامة والفهرسية ومركز التحكم
 * -----------------------------------------------------
 * A) الصفحة العامة /: 200 + title/description/canonical/OG/Twitter + JSON-LD سليم
 *    (Organization/WebSite/SoftwareApplication/FAQPage) + الـFAQ ظاهر فعليًا + لينكات داخلية حية
 * B) robots.txt: Sitemap reference + Disallow للمسارات الخاصة (/app و/api/ و/seo) + مفيش حجب كامل
 * C) sitemap.xml: XML سليم + مساراته = PUBLIC_PATHS بالظبط + مفيش مسار خاص
 * D) llms.txt: بيتولد من SITE_URL — regression لدومين قديم كان بيرجع 404
 * E) الفهرسية: كل صفحة خاصة noindex أو 404 + /api مصادقة + /seo محجوب بدون جلسة
 * F) مركز التحكم: /api/seo للـADMIN بس + فحص حي هيكّلي + قرارات موافقة/رفض في AuditLog
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/seo-public.mts
 * (بالترتيب بعد instant-pay-flow وtenant-isolation وgrade-match — السكويتات متتالية على نفس .next)
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let db: PrismaClient;
let srv: TestServer;
let passed = 0, failed = 0;
const failures: string[] = [];
let baseUrl = "";
/** SITE_URL الافتراضي في بيئة الاختبار (بدون NEXT_PUBLIC_SITE_URL) — نفس src/lib/seo.ts */
const SITE = "https://alnokhba-centers-nine.vercel.app";

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

async function get(path: string, cookie?: string, origin?: string): Promise<{ status: number; text: string; headers: Headers }> {
  const h: Record<string, string> = {};
  if (cookie) h["cookie"] = `nokhba_session=${cookie}`;
  if (origin) h["origin"] = origin;
  const res = await fetch(`${baseUrl}${path}`, { headers: h, redirect: "manual", signal: AbortSignal.timeout(15000) });
  return { status: res.status, text: await res.text(), headers: res.headers };
}

function metaOf(html: string, key: "name" | "property", value: string): string {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  const hit = tags.find((t) => new RegExp(`${key}\\s*=\\s*["']${value}["']`, "i").test(t));
  const m = hit?.match(/content\s*=\s*["']([^"']*)["']/i);
  return m?.[1] ?? "";
}

function jsonLdTypes(html: string): { types: string[]; faqCount: number; valid: boolean } {
  const blocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1] ?? "");
  const types: string[] = [];
  let faqCount = 0, valid = true;
  for (const b of blocks) {
    try {
      const o = JSON.parse(b.trim()) as { "@type"?: string; mainEntity?: unknown[] };
      if (o["@type"]) types.push(o["@type"]);
      if (o["@type"] === "FAQPage" && Array.isArray(o.mainEntity)) faqCount = o.mainEntity.length;
    } catch { valid = false; }
  }
  return { types, faqCount, valid };
}

async function main(): Promise<void> {
  console.log("\n━━━ تشغيل السيرفر الاختباري المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  console.log(`✓ ${baseUrl}`);

  /* ─────────────── A) الصفحة العامة ─────────────── */
  console.log("\n━━━ A) الصفحة العامة / ━━━");
  const home = await get("/");
  check("A1 الصفحة ترجع 200", home.status === 200, `HTTP ${home.status}`);
  check("A2 فيها H1", (home.text.match(/<h1[\s>]/gi) ?? []).length >= 1);
  check("A3 title غير فارغ", /<title[^>]*>[^<\s]/i.test(home.text), home.text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim());
  check("A4 meta description موجودة", metaOf(home.text, "name", "description").length >= 50, metaOf(home.text, "name", "description"));
  const canonical = (home.text.match(/rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) ?? home.text.match(/href=["']([^"']+)["'][^>]*rel=["']canonical["']/i))?.[1] ?? "";
  check("A5 canonical = SITE_URL بالظبط", canonical === SITE, `فعلي: ${canonical}`);
  const robotsMeta = metaOf(home.text, "name", "robots");
  check("A6 الصفحة العامة مفهرسة (no noindex)", robotsMeta !== "" && !/noindex/i.test(robotsMeta), robotsMeta);
  check("A7 og:title + og:image", metaOf(home.text, "property", "og:title") !== "" && metaOf(home.text, "property", "og:image") !== "");
  check("A8 twitter:card", metaOf(home.text, "name", "twitter:card") !== "");
  check("A9 lang=ar و dir=rtl", /<html[^>]+lang=["']ar["']/i.test(home.text) && /<html[^>]+dir=["']rtl["']/i.test(home.text));
  check("A10 meta viewport", metaOf(home.text, "name", "viewport") !== "");
  const ld = jsonLdTypes(home.text);
  check("A11 كل بلوكات JSON-LD صالحة", ld.valid);
  for (const t of ["Organization", "WebSite", "SoftwareApplication", "FAQPage"]) {
    check(`A12 JSON-LD فيه ${t}`, ld.types.includes(t), `الأنواع: ${ld.types.join(",")}`);
  }
  check("A13 FAQPage فيه 6 أسئلة", ld.faqCount === 6, `فعلي: ${ld.faqCount}`);
  check("A14 قسم الأسئلة ظاهر في الصفحة", home.text.includes("أسئلة شائعة"));
  check("A15 نص أول سؤال مطابق بين HTML وJSON-LD", home.text.includes("إزاي بيتسجل حضور الطلاب في النظام؟"));
  // لينكات داخلية حية
  {
    const hrefs = [...new Set([...home.text.matchAll(/<a[^>]+href=["']([^"'#]+)["']/gi)].map((m) => m[1] ?? "").filter((h) => h.startsWith("/") && !h.startsWith("//")))]
      .filter((h) => !["/api/", "/s/", "/a/", "/c/", "/prototypes", "/blocked-host"].some((s) => h.startsWith(s)) && !/\.(png|jpg|jpeg|webp|svg|ico|css|js|txt|xml|webmanifest)$/.test(h));
    let broken: string[] = [];
    for (const link of hrefs) {
      const r = await get(link);
      if (r.status < 200 || r.status >= 400) broken.push(`${link}→${r.status}`);
    }
    check("A16 كل اللينكات الداخلية حية", broken.length === 0, broken.join(" · "));
  }

  /* ─────────────── B) robots.txt ─────────────── */
  console.log("\n━━━ B) robots.txt ━━━");
  const rb = await get("/robots.txt");
  check("B1 robots.txt ترجع 200 (الديناميكي)", rb.status === 200 && /user-agent/i.test(rb.text), `HTTP ${rb.status}`);
  check("B2 فيها Sitemap reference", /sitemap:\s*\S+/i.test(rb.text) && rb.text.includes(`${SITE}/sitemap.xml`));
  check("B3 Disallow: /api/", rb.text.includes("Disallow: /api/"));
  check("B4 Disallow: /app", rb.text.includes("Disallow: /app"));
  check("B5 Disallow: /seo (مركز التحكم)", rb.text.includes("Disallow: /seo"));
  check("B6 مجموعة * مش حاجبة الموقع كله", rb.text.includes("Allow: /"), rb.text.split("User-agent: *").pop()?.slice(0, 200));
  // بوتات AI: سياسة صفحة الهبوط بس — نفس الـllms
  check("B7 قواعد بوتات AI موجودة", rb.text.includes("GPTBot") && rb.text.includes("ClaudeBot"));

  /* ─────────────── C) sitemap.xml ─────────────── */
  console.log("\n━━━ C) sitemap.xml ━━━");
  const sm = await get("/sitemap.xml");
  check("C1 XML سليم", sm.status === 200 && sm.text.includes("<?xml") && /<urlset/i.test(sm.text));
  const locs = [...sm.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1] ?? "");
  check("C2 مساراته = الصفحات العامة فقط", locs.length === 1 && locs[0] === SITE, JSON.stringify(locs));
  check("C3 مفيش مسار خاص", !locs.some((l) => /\/(app|portal|teacher|api|login|seo)/.test(l)), JSON.stringify(locs));

  /* ─────────────── D) llms.txt ─────────────── */
  console.log("\n━━━ D) llms.txt ━━━");
  const llms = await get("/llms.txt");
  check("D1 llms.txt ترجع 200", llms.status === 200, `HTTP ${llms.status}`);
  check("D2 الاسم الرسمي فيها", llms.text.includes("# AlNokhba Management"));
  check("D3 الكانوني = SITE_URL", llms.text.includes(SITE));
  check("D4 سطر الـsitemap فيها", llms.text.includes(`${SITE}/sitemap.xml`));
  check("D5 regression: مفيش الدومين الميت القديم", !llms.text.includes("alnokhba-centers.vercel.app"));
  check("D6 ملخص الـFAQ فيها", llms.text.includes("إزاي بيتسجل حضور الطلاب"));

  /* ─────────────── E) الفهرسية والخصوصية ─────────────── */
  console.log("\n━━━ E) فهرسية الصفحات الخاصة ━━━");
  for (const p of ["/login", "/app", "/portal", "/teacher", "/staff-screen", "/ux-lab", "/zaki-preview"]) {
    const r = await get(p);
    const okPrivate = r.status === 404 || (r.status >= 300 && r.status < 400) || (r.status === 200 && /name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(r.text));
    check(`E ${p} مش قابلة للفهرسة`, okPrivate, `HTTP ${r.status}`);
  }
  {
    const ch = await get("/center-home");
    check("E /center-home على هوست المنصة = 404", ch.status === 404, `HTTP ${ch.status}`);
    const tk = await get("/s/seo-probe-token");
    // سلوك الصفحة الموثق: client shell + تحقق سيرفر في claim API — 200 فاضية مقبولة،
    // المطلوب: noindex دايمًا (مش صفحة محتوى).
    const tkOk = tk.status === 404 || (tk.status === 200 && /name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(tk.text));
    check("E توكن شاذ في /s/ مش قابل للفهرسة", tkOk, `HTTP ${tk.status}`);
    const bh = await get("/blocked-host");
    check("E /blocked-host مباشرة = 404", bh.status === 404, `HTTP ${bh.status}`);
    const seoPage = await get("/seo");
    check("E /seo بدون جلسة = 404", seoPage.status === 404, `HTTP ${seoPage.status}`);
    const seoApi = await get("/api/seo");
    check("E /api/seo بدون جلسة = 401", seoApi.status === 401, `HTTP ${seoApi.status}`);
    const st = await get("/api/students");
    check("E /api/students بدون جلسة = 401", st.status === 401, `HTTP ${st.status}`);
    const csrf = await fetch(`${baseUrl}/api/seo`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" });
    check("E CSRF: Origin مخالف = 403", csrf.status === 403, `HTTP ${csrf.status}`);
  }

  /* ─────────────── F) مركز التحكم ─────────────── */
  console.log("\n━━━ F) مركز تحكم SEO ━━━");
  const stamp = Date.now();
  const admin = await db.user.create({ data: { username: `seo-admin-${stamp}`, passwordHash: "x", name: "SEO Admin", role: "ADMIN", centerId: null, isActive: true } });
  const token = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token, userId: admin.id, expiresAt: new Date(Date.now() + 3600_000) } });

  const rep1 = await fetch(`${baseUrl}/api/seo`, { headers: { cookie: `nokhba_session=${token}` }, signal: AbortSignal.timeout(60000) });
  check("F1 GET /api/seo للأدمن = 200", rep1.status === 200, `HTTP ${rep1.status}`);
  const j1 = (await rep1.json().catch(() => ({}))) as {
    report?: { score?: number; grade?: string; issues?: { id: string; severity: string; page: string; title: string; explanation: string; fix: string }[]; checks?: { name: string; ok: boolean; details: string }[]; stats?: Record<string, number> };
    history?: unknown[]; decisions?: unknown[];
  };
  check("F2 التقرير بدرجة 0–100", typeof j1.report?.score === "number" && j1.report.score >= 0 && j1.report.score <= 100, `score=${j1.report?.score}`);
  check("F3 فيه grade بالعربي", !!j1.report?.grade, j1.report?.grade);
  check("F4 المشاكل معرّفة بالكامل", (j1.report?.issues ?? []).every((i) => i.id && i.severity && i.page && i.title && i.explanation && i.fix));
  check("F5 درجات الخطورة من القايمة", (j1.report?.issues ?? []).every((i) => ["critical", "high", "medium", "low"].includes(i.severity)));
  const byName = (n: string) => j1.report?.checks?.find((c) => c.name === n);
  check("F6 فحص sitemap شغال", byName("sitemap.xml")?.ok === true, byName("sitemap.xml")?.details);
  check("F7 فحص robots شغال", byName("robots.txt")?.ok === true, byName("robots.txt")?.details);
  check("F8 فحص llms شغال", byName("llms.txt")?.ok === true, byName("llms.txt")?.details);
  check("F9 فحص فهرسية الخاصة شغال", byName("فهرسية الصفحات الخاصة")?.ok === true, byName("فهرسية الصفحات الخاصة")?.details);
  check("F10 مفيش مشكلة حرجة (أساسيات سليمة)", !(j1.report?.issues ?? []).some((i) => i.severity === "critical"), JSON.stringify((j1.report?.issues ?? []).filter((i) => i.severity === "critical").map((i) => i.id)));
  check("F11 الدرجة ≥ 75 (مش ضروري 100)", (j1.report?.score ?? 0) >= 75, `score=${j1.report?.score} — المشاكل: ${JSON.stringify((j1.report?.issues ?? []).map((i) => `${i.id}[${i.severity}]`))}`);

  // POST run — فحص جديد متسجل في AuditLog
  const runRes = await fetch(`${baseUrl}/api/seo`, { method: "POST", headers: { cookie: `nokhba_session=${token}`, "content-type": "application/json" }, body: JSON.stringify({ action: "run" }) });
  check("F12 POST run = 200", runRes.status === 200, `HTTP ${runRes.status}`);
  const rep2 = await get("/api/seo", token);
  const j2 = JSON.parse(rep2.text) as typeof j1;
  check("F13 الفحص متسجل في الهيستوري", (j2.history?.length ?? 0) >= 1, `history=${j2.history?.length}`);

  // قرارات الأدمن — موافقة ورفض يتسجلوا
  const dec1 = await fetch(`${baseUrl}/api/seo`, { method: "POST", headers: { cookie: `nokhba_session=${token}`, "content-type": "application/json" }, body: JSON.stringify({ action: "decide", fixId: "og-image-heavy", decision: "approve", note: "موافقة اختبار" }) });
  check("F14 POST decide approve = 200", dec1.status === 200, `HTTP ${dec1.status}`);
  const dec2 = await fetch(`${baseUrl}/api/seo`, { method: "POST", headers: { cookie: `nokhba_session=${token}`, "content-type": "application/json" }, body: JSON.stringify({ action: "decide", fixId: "twitter-card-/1", decision: "reject", note: "رفض اختبار" }) });
  check("F15 POST decide reject = 200", dec2.status === 200, `HTTP ${dec2.status}`);
  const rep3 = await get("/api/seo", token);
  const j3 = JSON.parse(rep3.text) as { decisions?: { fixId: string; decision: string }[] };
  check("F16 القرارات راجعة من AuditLog", (j3.decisions ?? []).some((d) => d.fixId === "og-image-heavy" && d.decision === "approve") && (j3.decisions ?? []).some((d) => d.decision === "reject"));

  // إجراء غير معروف → 400
  const bad = await fetch(`${baseUrl}/api/seo`, { method: "POST", headers: { cookie: `nokhba_session=${token}`, "content-type": "application/json" }, body: JSON.stringify({ action: "nope" }) });
  check("F17 إجراء غير معروف = 400", bad.status === 400, `HTTP ${bad.status}`);

  await db.$disconnect();
  srv.stop();
  await new Promise((r) => setTimeout(r, 500));

  console.log(`\n━━━ النتيجة: ${passed} عدى · ${failed} فشل ━━━`);
  if (failures.length) { console.log(failures.map((f) => `  • ${f}`).join("\n")); process.exit(1); }
}

main().catch(async (e) => {
  console.error("❌ السكويت وقع:", e instanceof Error ? e.message : e);
  try { await db.$disconnect(); } catch { /* */ }
  try { srv?.stop(); } catch { /* */ }
  process.exit(1);
});
