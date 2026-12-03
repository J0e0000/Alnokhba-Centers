/* ============================================================
   mobile-390-check.mjs — اختبار موبايل 390 حقيقي (بند PART 1-3)
   1) اسم السنتر مايتقطعش في هيدر الموبايل
   2) البار السفلي بأسماء التابات الجديدة
   3) تبديل اللغة يبدل عناوين الشاشات (تأكيد إضافي من موبايل)
   الاختبار قراءة-فقط + تسجيل بحساب QAE التجريبي — مفيش كتابة.
============================================================ */
import { chromium } from "playwright";

const BASE = "https://alnokhba-centers-nine.vercel.app";
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? " | " + detail : ""}`); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();

// دخول بحساب QAE — نفس نمط الديباج اللي اشتغل (مهلة يدوية + تعبئة بـevaluate)
await page.goto(BASE + "/login", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForTimeout(5000);
const fields = await page.evaluate(() => {
  const u = [...document.querySelectorAll("input")].find(i => i.type === "text");
  const p = [...document.querySelectorAll("input")].find(i => i.type === "password");
  if (!u || !p) return "MISSING";
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  set.call(u, "qae-mgr-99"); u.dispatchEvent(new Event("input", { bubbles: true }));
  set.call(p, "Qae#2026"); p.dispatchEvent(new Event("input", { bubbles: true }));
  const btn = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "دخول");
  btn?.click();
  return "SUBMITTED";
});
if (fields !== "SUBMITTED") { console.log("FAIL — فورم الدخول مش ظاهر على الموبايل:", fields); await browser.close(); process.exit(1); }
await page.waitForTimeout(6000);

// 1) اسم السنتر في الهيدر — مش مقطوع
const name = await page.evaluate(() => {
  const h1 = [...document.querySelectorAll("h1")].find(x => x.className.includes("nk-brand-text"));
  if (!h1) return null;
  const cs = getComputedStyle(h1);
  return { text: h1.textContent.trim(), clamp: cs.webkitLineClamp || cs.lineClamp || "none", cutX: h1.scrollWidth > h1.clientWidth + 1, h: Math.round(h1.getBoundingClientRect().height) };
});
check("اسم السنتر موجود في هيدر 390", !!name, name ? `text=${name.text}` : "no element");
check("اسم السنتر مش مقطوع أفقيًا", !!name && !name.cutX, name ? `clamp=${name.clamp} h=${name.h}px` : "");

// 2) البار السفلي — التابات الجديدة
const tabs = await page.evaluate(() => {
  const nav = [...document.querySelectorAll("nav")].find(n => n.className.includes("nv-mobile-nav"));
  return nav ? [...nav.querySelectorAll("button")].map(b => b.textContent.trim()) : null;
});
const expectedAr = ["الرئيسية", "اليوم", "الطلاب", "المالية"];
const hasNewNames = !!tabs && expectedAr.every(n => tabs.some(t => t.includes(n)));
check("البار السفلي بأسماء التابات الجديدة", hasNewNames, tabs ? tabs.join(" | ") : "no nav");

// 3) تبديل اللغة يبدل عناوين الشاشة (الإعدادات → تفضيلاتي → English)
await page.evaluate(() => {
  const b = [...document.querySelectorAll("button")].filter(x => x.textContent.trim() === "الإعدادات");
  b[b.length - 1]?.click();
});
await page.waitForTimeout(1500);
await page.evaluate(() => {
  const b = [...document.querySelectorAll("button")].filter(x => x.textContent.trim() === "تفضيلاتي");
  b[b.length - 1]?.click();
});
await page.waitForTimeout(1200);
const lang = await page.evaluate(() => {
  const sel = [...document.querySelectorAll("select")].find(x => [...x.options].some(o => o.textContent.includes("English")));
  if (!sel) return "NO_SELECT";
  const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
  set.call(sel, "en");
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  return "switched";
});
await page.waitForTimeout(2200);
const enTitles = await page.evaluate(() => {
  const dir = document.documentElement.getAttribute("dir");
  const h = [...document.querySelectorAll("main h1, main h2")].slice(0, 4).map(x => x.textContent.trim().slice(0, 30));
  return { dir, h };
});
check("تبديل اللغة يقلب الشاشة (من موبايل)", enTitles.dir === "ltr" && enTitles.h.some(t => /Settings|Preferences|Nokhba/i.test(t)), `${lang} dir=${enTitles.dir} titles=${enTitles.h.join("/")}`);

// رجّع العربي (التحقق خلص) — التفضيل متزامن مع الحساب
await page.evaluate(() => {
  const sel = [...document.querySelectorAll("select")].find(x => [...x.options].some(o => o.textContent.includes("العربية")));
  if (sel) { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set; set.call(sel, "ar"); sel.dispatchEvent(new Event("change", { bubbles: true })); }
});

const pass = results.filter(r => r.ok).length;
console.log(`\nالنتيجة: ${pass}/${results.length} PASS`);
await browser.close();
process.exit(pass === results.length ? 0 : 1);
