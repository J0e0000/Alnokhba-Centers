/* ============================================================
   lp-preview-check.mjs — فحص معاينة الـlanding (spec 3/12)
   ديسكتوب 1280 + موبايل 390 + 320 بدون سكرول أفقي + reduced-motion
   + سكريينشوتات لكل مشهد — قراءة فقط على سيرفر محلي.
============================================================ */
import { chromium } from "playwright";
import { mkdirSync } from "fs";

const BASE = process.env.LP_BASE || "http://localhost:3117";
const OUT = process.env.LP_OUT || "/tmp/lp-shots";
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? " | " + detail : ""}`); };

const browser = await chromium.launch();

/* ===== ديسكتوب 1280 ===== */
const d = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const dp = await d.newPage();
await dp.goto(BASE + "/landing-preview", { waitUntil: "domcontentloaded", timeout: 30000 });
await dp.waitForTimeout(2500);
const dstate = await dp.evaluate(() => {
  const scenes = [...document.querySelectorAll(".lp-scene")];
  const h1 = document.querySelector(".lp-h1");
  const live = document.querySelector(".lp-live");
  const heroCols = getComputedStyle(document.querySelector(".lp-hero")).gridTemplateColumns.split(" ").length;
  const waBtn = [...document.querySelectorAll("a")].filter(a => (a.href || "").startsWith("https://wa.me/201288311778")).length;
  const demoAnchor = !!document.querySelector("#demo");
  const prices = document.body.textContent.match(/\d+\s*(ج|EGP|جنيه)\s*\/\s*شهر|خطة|باقة/) || [];
  return {
    scenes: scenes.length,
    clocks: scenes.map(s => s.querySelector(".lp-clock")?.textContent.trim()).filter(Boolean),
    h1: h1?.textContent.trim().slice(0, 40),
    liveNums: live ? [...live.querySelectorAll(".lp-tile .num")].map(x => x.textContent.trim()) : [],
    heroCols, waBtn, demoAnchor, prices,
    hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    cards: document.querySelectorAll(".lp-card").length,
  };
});
check("ديسكتوب: 5 مشاهد بالترتيب", dstate.scenes === 5, `scenes=${dstate.scenes}`);
check("الساعات: 07:30→22:30", ["07:30", "12:00", "16:00", "21:00", "22:30"].every((c, i) => dstate.clocks[i] === c), dstate.clocks.join("،"));
check("الهيرو عمودين على الديسكتوب", dstate.heroCols === 2, `cols=${dstate.heroCols}`);
check("الكارت اللایف شغال (حضور يبدأ 34/35 بعد أول tick والتحصيل 5,400/5,550)", dstate.liveNums.length === 2 && /^(34|35) \/ 52$/.test(dstate.liveNums[0]) && /^(5,400|5,550)$/.test(dstate.liveNums[1]), dstate.liveNums.join(" | "));
check("لينكات واتساب من الثابت 201288311778", dstate.waBtn >= 4, `waLinks=${dstate.waBtn}`);
check("أنكر #demo موجود", dstate.demoAnchor);
check("مفيش أسعار/خطط", dstate.prices.length === 0, dstate.prices.join("،"));
check("ديسكتوب بدون سكرول أفقي", !dstate.hScroll);
check("explainer 4 كروت", dstate.cards === 4, `cards=${dstate.cards}`);
await dp.screenshot({ path: OUT + "/desktop-full.png", fullPage: true });
// سكريينشوت لكل مشهد
const sceneBoxes = await dp.evaluate(() => [...document.querySelectorAll(".lp-scene")].map(s => { const r = s.getBoundingClientRect(); return { y: r.top + scrollY, h: r.height }; }));
for (let i = 0; i < sceneBoxes.length; i++) {
  await dp.screenshot({ path: `${OUT}/desktop-scene-${i + 1}.png`, clip: { x: 0, y: sceneBoxes[i].y, width: 1280, height: Math.min(sceneBoxes[i].h, 1600) } }).catch(() => dp.screenshot({ path: `${OUT}/desktop-scene-${i + 1}.png`, fullPage: false }));
}
const heroEl = await dp.$(".lp-hero");
await heroEl?.screenshot({ path: OUT + "/desktop-hero.png" }).catch(() => {});

/* ===== الكارت اللایف بيتحرك (خطوة بعد 1.8 ثانية) ===== */
const before = dstate.liveNums[0];
await dp.waitForTimeout(2100);
const after = await dp.evaluate(() => [...document.querySelectorAll(".lp-live .lp-tile .num")][0].textContent.trim());
check("الكارت اللایف بيزيد كل 1.7 ثانية", before !== after, `${before} → ${after}`);

/* ===== موبايل 390 ===== */
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const mp = await m.newPage();
await mp.goto(BASE + "/landing-preview", { waitUntil: "domcontentloaded", timeout: 30000 });
await mp.waitForTimeout(2200);
const mstate = await mp.evaluate(() => {
  const btns = [...document.querySelectorAll(".lp-btn")].map(b => b.getBoundingClientRect().height);
  const heroCols = getComputedStyle(document.querySelector(".lp-hero")).gridTemplateColumns.split(" ").length;
  return {
    hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    minBtn: Math.round(Math.min(...btns)),
    heroCols,
    h1W: document.querySelector(".lp-h1")?.getBoundingClientRect().width ?? 0,
    clockW: [...document.querySelectorAll(".lp-clock")].map(c => ({ t: c.textContent, w: Math.round(c.getBoundingClientRect().width), vw: innerWidth })),
  };
});
check("موبايل 390 بدون سكرول أفقي", !mstate.hScroll);
check("الأزرار ≥44px", mstate.minBtn >= 44, `min=${mstate.minBtn}`);
check("موبايل: الهيرو عمود واحد (نص فوق)", mstate.heroCols === 1, `cols=${mstate.heroCols}`);
check("الساعات مفيش overflow (390)", mstate.clockW.every(c => c.w <= c.vw), mstate.clockW.map(c => `${c.t}:${c.w}px`).join("،"));
await mp.screenshot({ path: OUT + "/mobile-full.png", fullPage: true });

/* ===== 320 بدون سكرول أفقي + الساعات ===== */
const s = await browser.newContext({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true });
const sp = await s.newPage();
await sp.goto(BASE + "/landing-preview", { waitUntil: "domcontentloaded", timeout: 30000 });
await sp.waitForTimeout(1800);
const sstate = await sp.evaluate(() => ({
  hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  clockOk: [...document.querySelectorAll(".lp-clock")].every(c => c.getBoundingClientRect().width <= innerWidth),
}));
check("موبايل 320 بدون سكرول أفقي", !sstate.hScroll);
check("الساعات مش بتطلع بره عند 320", sstate.clockOk);

/* ===== reduced-motion: الحالة النهائية بدون حركة ===== */
const r = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
const rp = await r.newPage();
await rp.goto(BASE + "/landing-preview", { waitUntil: "domcontentloaded", timeout: 30000 });
await rp.waitForTimeout(1500);
const rstate = await rp.evaluate(() => {
  const msgs = document.querySelectorAll(".lp-msg").length;
  const anim = getComputedStyle(document.querySelector(".lp-qr i") || document.querySelector(".lp-dot")).animationName;
  return { msgs, anim };
});
check("reduced-motion: كل رسايل الواتساب ظاهرة", rstate.msgs >= 3, `msgs=${rstate.msgs}`);
check("reduced-motion: الأنيميشن مطفي", rstate.anim === "none", `anim=${rstate.anim}`);

/* noindex على الإنتاج */
if (process.env.LP_BASE) {
  const res = await fetch(BASE + "/landing-preview");
  const html = await res.text();
  const xr = res.headers.get("x-robots-tag") || "";
  const meta = html.match(/<meta[^>]*name=["']robots["'][^>]*content=["']([^"']*)["']/i)?.[1] || "";
  check("noindex (meta/X-Robots-Tag)", /noindex/i.test(meta) || /noindex/i.test(xr), `meta=${meta || "-"} x-robots=${xr || "-"}`);
}
const pass = results.filter(Boolean).length;
console.log(`\nالنتيجة: ${pass}/${results.length} PASS — السكريينشوتات في ${OUT}`);
await browser.close();
process.exit(pass === results.length ? 0 : 1);
