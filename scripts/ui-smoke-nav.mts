/**
 * فحص بصري للشل الجديد (ريل الأيقونات + شرائط التابات) على سيرفر اختبار معزول
 * التشغيل: بعد npm run build → npx tsx scripts/ui-smoke-nav.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./spec-tests/harness.mts";
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

let srv: TestServer;
const db = new PrismaClient();

async function main(): Promise<void> {
  srv = await startTestServer();
  const client = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  const baseUrl = srv.baseUrl;
  console.log(`✓ ${baseUrl}`);

  const stamp = Date.now().toString(36);
  const center = await client.center.create({ data: { name: "سنتر الفحص البصري", slug: `ui-${stamp}` } });
  const mgr = await client.user.create({ data: { username: `ui-mgr-${stamp}`, passwordHash: "x", name: "مدير الفحص", role: "MANAGER", centerId: center.id, isActive: true } });
  const token = randomBytes(32).toString("hex");
  await client.authSession.create({ data: { token, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });

  // بذر بسيط: مرحلة + مادة + مجموعة بسعة + طالبان مسجلان — عشان شريط التابات يلاقي داتا
  const grade = await client.grade.create({ data: { centerId: center.id, name: "تالتة إعدادي", order: 3 } });
  const subject = await client.subject.create({ data: { centerId: center.id, name: "رياضيات" } });
  const group = await client.group.create({ data: { centerId: center.id, name: "م1", gradeId: grade.id, subjectId: subject.id, sessionPrice: 10000, teacherPercent: 50, capacity: 20 } });
  for (const n of ["أحمد فتحي", "سيد إبراهيم"]) {
    const st = await client.student.create({ data: { centerId: center.id, code: String(10000 + Math.floor(Math.random() * 89999)), qrToken: randomBytes(16).toString("hex"), name: n, gradeId: grade.id } });
    await client.studentGroup.create({ data: { studentId: st.id, groupId: group.id } });
  }
  await client.$disconnect();

  mkdirSync("/tmp/render", { recursive: true });
  const browser = await chromium.launch();
  const results: string[] = [];
  const fails: string[] = [];
  const check = (name: string, cond: boolean) => {
    results.push(`${cond ? "✅" : "❌"} ${name}`);
    if (!cond) fails.push(name);
  };

  // ===== ديسكتوب: الريل + شريط التابات =====
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ar-EG" });
  await ctx.addCookies([{ name: "nokhba_session", value: token, domain: "127.0.0.1", path: "/", httpOnly: true }]);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${baseUrl}/app`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-tour="rail-reception"]', { timeout: 20000 });
  await page.waitForTimeout(1200);

  const railCount = await page.locator('aside button[data-tour^="rail-"]').count();
  check(`الريل فيه 6 أيقونات (مدير) — الفعلي ${railCount}`, railCount === 6);
  const receptionActive = await page.locator('button[data-tour="rail-reception"][data-active="true"]').count();
  check("أيقونة استقبال الحضور هي النشطة عند الفتح", receptionActive === 1);
  const mainHasReception = await page.locator('main').innerText();
  check("المحتوى الافتراضي = استقبال الحضور (مش لوحة اليوم)", mainHasReception.includes("استقبال") || mainHasReception.includes("حضور"));
  const subBarPills = await page.locator('[role="tablist"] button[role="tab"]').count();
  check(`شريط التابات الداخلي ظاهر لاستقبال الحضور (4 تابات) — الفعلي ${subBarPills}`, subBarPills === 4);
  const privBtn = await page.locator('[data-tour="rec-private-new"]').count();
  check("زرار «جلسة خاصة جديدة» ظاهر جنب الحصص في الاستقبال", privBtn >= 1);
  const pingCount = await page.locator('aside .animate-ping').count();
  check("مفيش blink في الريل (صفر animate-ping)", pingCount === 0);
  await page.screenshot({ path: "/tmp/render/ui-desktop-reception.jpg", type: "jpeg", quality: 55 });

  // المالية: 4 تابات داخلية (الدفع/الحسابات/المصروفات/الأكواد والكتب)
  // الـapp بيقرأ الـhash عند الإقلاع بس — نفس سلوك النظام القديم، فالفحص بـreload
  await page.goto(`${baseUrl}/app#payments`, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const finPills = await page.locator('[role="tablist"] button[role="tab"]').count();
  const finText = await page.locator('[role="tablist"]').innerText().catch(() => "");
  check(`شريط المالية فيه 4 تابات — الفعلي ${finPills}`, finPills === 4);
  check("تابات المالية: الدفع/الحسابات/المصروفات/الأكواد", finText.includes("الدفع") && finText.includes("الحسابات") && finText.includes("المصروفات") && finText.includes("الأكواد والكتب"));
  const railFinanceActive = await page.locator('button[data-tour="rail-finance"][data-active="true"]').count();
  check("أيقونة المالية هي النشطة على #payments", railFinanceActive === 1);
  await page.screenshot({ path: "/tmp/render/ui-desktop-finance.jpg", type: "jpeg", quality: 55 });

  // لينك قديم #today → استقبال الحضور
  await page.goto(`${baseUrl}/app#today`, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const todayRedirected = await page.locator('button[data-tour="rail-reception"][data-active="true"]').count();
  check("لينك #today القديم بيفتح استقبال الحضور (redirect)", todayRedirected === 1);
  await ctx.close();

  // ===== موبايل: الناف السفلي =====
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar-EG", isMobile: true, hasTouch: true });
  await mctx.addCookies([{ name: "nokhba_session", value: token, domain: "127.0.0.1", path: "/", httpOnly: true }]);
  const mpage = await mctx.newPage();
  await mpage.goto(`${baseUrl}/app`, { waitUntil: "networkidle" });
  await mpage.waitForTimeout(1800);
  const mobileItems = await mpage.locator('nav.nv-mobile-nav .nv-mobile-item').count();
  check(`الناف السفلي: 4 تابات + المزيد — الفعلي ${mobileItems}`, mobileItems === 5);
  await mpage.screenshot({ path: "/tmp/render/ui-mobile.jpg", type: "jpeg", quality: 55 });
  await mctx.close();

  // ===== دارك مود: نفس الرحلة بوضع غامق (localStorage nk-mode=dark قبل الإقلاع) =====
  const dctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ar-EG" });
  await dctx.addCookies([{ name: "nokhba_session", value: token, domain: "127.0.0.1", path: "/", httpOnly: true }]);
  await dctx.addInitScript(() => { try { localStorage.setItem("nk-mode", "dark"); } catch { /* تجاهل */ } });
  const dpage = await dctx.newPage();
  await dpage.goto(`${baseUrl}/app`, { waitUntil: "networkidle" });
  await dpage.waitForTimeout(1600);
  await dpage.screenshot({ path: "/tmp/render/ui-dark-reception.jpg", type: "jpeg", quality: 55 });
  await dpage.goto(`${baseUrl}/app#students`, { waitUntil: "networkidle" });
  await dpage.reload({ waitUntil: "networkidle" });
  await dpage.waitForTimeout(1800);
  await dpage.screenshot({ path: "/tmp/render/ui-dark-students.jpg", type: "jpeg", quality: 55 });
  // المبدأ: خلفية الجسم فعلًا غامقة (مش فاتحة قصدي الـlight cream)
  const darkBg = await dpage.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const darkCard = await dpage.evaluate(() => { const el = document.querySelector('main .bg-card, main .rounded-2xl'); return el ? getComputedStyle(el).backgroundColor : ""; });
  check(`الدارك: خلفية الجسم غامقة — الفعلي ${darkBg}`, darkBg !== "rgb(246, 241, 228)");
  check(`الدارك: أسطح الكروت غامقة — الفعلي ${darkCard}`, !darkCard.startsWith("rgb(255") && darkCard !== "rgb(246, 241, 228)");
  await dctx.close();

  check(`صفر أخطاء JS في الصفحة — الفعلي ${errors.length}`, errors.length === 0);
  await browser.close();
  await srv.stop();

  console.log(results.join("\n"));
  if (fails.length) { console.error(`\n❌ فشل ${fails.length} فحص`); process.exit(1); }
  console.log("\n━━━ الفحص البصري: كله تمام ━━━");
}

main().catch(async (e) => {
  console.error("FATAL:", e);
  try { await srv?.stop(); } catch { /* ignore */ }
  process.exit(1);
});
