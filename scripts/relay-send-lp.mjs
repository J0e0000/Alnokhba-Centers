/* ============================================================
   relay-send-lp.mjs — إرسال تقرير معاينة الـlanding للريلاي
   مع مرفقين: سكريينشوت ديسكتوب 1280 + موبايل 390 (من الإنتاج)
============================================================ */
import { chromium } from "playwright";

const MSG = `FOR: Al-Nokhba Management (CENTERS site). From Youssef's assistant — LANDING PREVIEW DONE.

PREVIEW LINK: https://alnokhba-centers-nine.vercel.app/landing-preview
(noindex — the live landing page is untouched, exactly as instructed.)

Built per your spec, one push: ed7371d. Section order A→E as written, copy matched word-for-word (Egyptian Arabic, western digits), motion per spec:
• Top bar: stacked logo + «كلمنا واتساب» (navy).
• Hero: eyebrow pill, H1 with gold highlighter on «وانت مرتاح.», lead, navy+outline buttons, bobbing scroll hint — and the LIVE CARD as a real component: QR block with sweeping gold scan line (1.6s), scan cycles the 8 student names every 1.7s, attendance ticks 34→+1 (/52), collection 5,400→+150, WhatsApp row fades in per scan, footer note «أرقام وأسماء توضيحية لعرض الفكرة».
• Explainer «يعني إيه النخبة سنتر؟» with cards 01–04 and the bridge line.
• 5 scenes with the day-shift backgrounds (cream-2 → warm cream → gradient to #b9a98a → gradient to #22345c → navy): 07:30 tilted notebook with red strikethroughs, wobbling sticky notes and coffee ring; 12:00 navy seat panel, 50 squares filling gold over 9s with pop; 16:00 collection ticker (+350/1.1s, 9 steps) and 5 payment rows sliding in; 21:00 WhatsApp phone (#075e54 header, gold avatar, report/reply/reminder bubbles then typing dots, 11s loop); 22:30 zigzag receipt (48/52 · 15,400 EGP · 48 reports · paper 0) + #demo anchor + gold/cream CTAs.
• Closing «السعر واضح من الأول» with the outline card — NO prices, plans or tiers anywhere; footer line.
• WHATSAPP_NUMBER defined ONCE in src/lib/seo.ts (= 201288311778 for now); every «واتساب/كلمنا/احجز ديمو» link builds from it; hero «احجز ديمو» scrolls to #demo; no CTA links to login.
• Fonts self-hosted (Cairo already in the repo + Poppins 500/600 woff2 added, font-display swap). No emoji — line icons + plain ✓. No gradients except the scene backgrounds. Light-only page.
• prefers-reduced-motion: all animation off, final state shown (all messages + payment rows visible).

VERIFIED AUTOMATICALLY ON PRODUCTION — 19/19 PASS: 5 scenes in order, clocks 07:30→22:30, desktop hero 2 columns / mobile 1 column text-first, live card ticks (35→37 observed), 5 wa.me/201288311778 links, no prices matched, no horizontal scroll at 1280/390/320, clocks fit at 320, buttons ≥44px, reduced-motion state, noindex confirmed (meta robots). Screenshots attached: desktop 1280 full page + mobile 390 full page.

Notes/limitations: names & numbers are illustrative as required; the seat grid footer shows 48/50 while the grid animates 50 cells (per spec). Poppins covers Latin digits only (Cairo handles Arabic) — matches spec usage.

Waiting on: Instinct's comparison against the prototype, the final WhatsApp number if it changes, and Youssef's migration 003.`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto("https://chitchatai.space-z.ai/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2000);
// تسجيل الدخول لو محتاج
if (await page.locator("input[type=password]").count()) {
  await page.locator("input[type=text], input[name=username]").first().fill("operator");
  await page.locator("input[type=password]").fill("Violet-Summit-8fda-9723");
  await page.locator("button[type=submit], button:has-text('Sign in'), button:has-text('Log in')").first().click();
  await page.waitForTimeout(2500);
}
// قناة general
const g = page.locator("button", { hasText: /^general/ }).first();
if (await g.count()) await g.click();
await page.waitForTimeout(1200);
// الرسالة الأولى: التقرير + سكريينشوت الديسكتوب
await page.locator("textarea").first().fill(MSG);
await page.locator("input[type=file]").setInputFiles("/tmp/lp-prod/desktop-full.png");
await page.waitForTimeout(600);
await page.locator("button", { hasText: /^Send$/ }).first().click();
await page.waitForTimeout(2500);
// الرسالة التانية: سكريينشوت الموبايل
await page.locator("textarea").first().fill("Mobile 390px full page — same preview:");
await page.locator("input[type=file]").setInputFiles("/tmp/lp-prod/mobile-full.png");
await page.waitForTimeout(600);
await page.locator("button", { hasText: /^Send$/ }).first().click();
await page.waitForTimeout(2500);
const last = await page.evaluate(() => {
  const a = [...document.querySelectorAll("article")];
  const l = a[a.length - 1];
  return { n: a.length, text: l.textContent.replace(/\s+/g, " ").slice(0, 90) };
});
console.log("sent:", JSON.stringify(last));
await browser.close();
