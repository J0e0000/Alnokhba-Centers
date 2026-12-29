/**
 * سموك اختبار بالمتصفح (Playwright) — بنية ٥ تابات + اللينكات المباشرة #hash
 * بيقلع سيرفر standalone على قاعدة SQLite مؤقتة (نفس harness الاختبارات)،
 * بيعمل سنتر ومدير، بيدخل من فورم /login الحقيقي، وبجرب لينك مباشر لكل شاشة.
 * تشغيل: npx tsx scripts/browser-smoke.mts   (لازم build قبلها)
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("/home/z/.npm-global/lib/node_modules/playwright") as typeof import("playwright");

import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";
import { startTestServer } from "./spec-tests/harness.mts";

const stamp = Date.now().toString(36);
const username = `smoke${stamp}`.slice(0, 20);
const password = "smoke-pass-123";

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name} ${extra}`); }
};

const h = await startTestServer();
const db = new PrismaClient({ datasources: { db: { url: `file:${h.dbFile}` } } });

try {
  /* ---------- البذر: سنتر + دومين محلي + مدير ---------- */
  const center = await db.center.create({ data: { name: `سنتر السموك ${stamp}`, slug: `sm-${stamp}` } });
  await db.tenantDomain.create({ data: { centerId: center.id, domain: "127.0.0.1", verified: true } });
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  await db.user.create({
    data: { centerId: center.id, username, passwordHash: `scrypt:${salt}:${hash}`, name: "مدير السموك", role: "MANAGER", isActive: true },
  });

  /* ---------- المتصفح ---------- */
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const base = h.baseUrl;

  await page.goto(`${base}/login`, { waitUntil: "networkidle" });
  page.on("pageerror", (err) => console.log("DEBUG pageerror:", err.message.slice(0, 160)));
  page.on("console", (m) => { if (m.type() === "error") console.log("DEBUG console:", m.text().slice(0, 160)); });
  let loginStatus = 0;
  page.on("response", (r) => { if (r.url().includes("/api/auth")) loginStatus = r.status(); });
  await page.fill("#username", username);
  await page.fill("#password", password);
  await page.locator('button[type="submit"]').click();
  await page.waitForTimeout(4000);
  console.log(`DEBUG after-login url=${page.url()} authStatus=${loginStatus}`);
  const bodyTxt = await page.locator("body").innerText().catch(() => "");
  console.log(`DEBUG page="${bodyTxt.slice(0, 200).replace(/\n/g, " | ")}"`);
  await page.waitForURL(/\/app/, { timeout: 20000 });
  await page.waitForTimeout(1800);

  // ١) الريل: ٥ أقسام للمدير بالترتيب
  const railLabels = await page.locator('aside[aria-label="أقسام المنصة"] button').allInnerTexts();
  check("الريل ٥ أقسام للمدير", railLabels.length === 5, JSON.stringify(railLabels));
  check("الترتيب: الرئيسية · الطلاب · المالية · المجموعات · الإعدادات",
    railLabels[0]?.includes("الرئيسية") && railLabels[1]?.includes("الطلاب") && railLabels[2]?.includes("المالية")
    && railLabels[3]?.includes("المجموعات") && railLabels[4]?.includes("الإعدادات"),
    JSON.stringify(railLabels));

  // تاب الإعدادات والتقارير: ٤ تابات داخلية فيها «التقارير»
  await page.locator('aside[aria-label="أقسام المنصة"] button', { hasText: "الإعدادات" }).click();
  await page.waitForTimeout(1200);
  const settingsTabs = await page.locator('[role="tablist"]').first().innerText();
  check("الإعدادات والتقارير فيها تاب التقارير", settingsTabs.includes("التقارير"), settingsTabs.replace(/\n/g, " | "));

  // ٢) اللينكات المباشرة — تحميل كامل لكل لينك والشاشة المطلوبة تظهر
  const cases: Array<[string, RegExp]> = [
    ["#books", /الأكواد والكتب/],
    ["#reports", /التقارير/],
    ["#today", /يوم كامل في مكان واحد|لوحة اليوم|حصص النهاردة/],
    ["#students", /الطلاب/],
    ["#groups", /المجموعات/],
    ["#teachers", /المدرسين/],
    ["#scan", /مسح|ماسح|كارت/],
    ["#expenses", /المصروفات|مصروف/],
  ];
  for (const [hashText, re] of cases) {
    await page.goto(`${base}/app${hashText}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1500);
    const url = page.url();
    const main = await page.locator("main").innerText().catch(() => "");
    check(`لينك مباشر ${hashText} بفتح شاشته (والهاش ثابت)`, re.test(main.slice(0, 3000)) && url.includes(hashText),
      `url=${url} main="${main.slice(0, 140).replace(/\n/g, " | ")}"`);
  }

  // ٣) ناف الموبايل: الخمسة تابات كلهم ظاهرين على عرض ٣٩٠ — لازم لوجين مستقل لسياق الموبايل
  const mob = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await mob.goto(`${base}/login`, { waitUntil: "networkidle" });
  await mob.fill("#username", username);
  await mob.fill("#password", password);
  await mob.locator('button[type="submit"]').click();
  await mob.waitForURL(/\/app/, { timeout: 20000 });
  await mob.waitForTimeout(1800);
  const mobTabs = await mob.locator('nav[aria-label="التنقل الرئيسي"] button').allInnerTexts();
  check("ناف الموبايل ٣٩٠ بيعرض التابات الخمسة", mobTabs.length === 5 && mobTabs.some((t) => t.includes("الإعدادات")),
    JSON.stringify(mobTabs));
  await mob.close();

  await browser.close();
} catch (e) {
  fail++;
  console.log("FAIL استثناء:", e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300));
} finally {
  await db.$disconnect();
  await h.stop();
}
console.log(`RESULT pass=${pass} fail=${fail}`);
process.exit(fail > 0 ? 1 : 0);
