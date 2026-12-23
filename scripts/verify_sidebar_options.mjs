// scripts/verify_sidebar_options.mjs — screenshot sidebar-options.html at 2 widths + check overflow
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const file = "file://" + path.join(root, "download", "sidebar-options.html");
const outDir = "/tmp/render";
import { mkdirSync } from "node:fs";
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const results = [];
for (const [name, width, height] of [["desktop", 1280, 900], ["mobile", 375, 720]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(file, { waitUntil: "load" });
  // تفاعل: افتح أكورديون «الطلاب» + قايمة «المزيد»
  await page.click('button[aria-controls="acc-p-people"]');
  await page.click("#more-btn");
  await page.waitForTimeout(300);
  // overflow check
  const overflow = await page.evaluate(() => {
    const d = document.documentElement;
    return { scrollW: d.scrollWidth, clientW: d.clientWidth, pageOverflow: d.scrollWidth > d.clientWidth };
  });
  // state checks
  const state = await page.evaluate(() => ({
    accOpen: document.querySelector('[aria-controls="acc-p-people"]').getAttribute("aria-expanded"),
    accPanelVisible: !document.getElementById("acc-p-people").hidden,
    moreOpen: document.getElementById("more-btn").getAttribute("aria-expanded") === "true",
    moreVisible: !document.getElementById("more-panel").hidden,
  }));
  // التقط الصفحة كاملة بعد التفاعل، وقسم للجزء العلوي فقط في الموبايل
  await page.screenshot({ path: `${outDir}/sb-${name}.jpg`, quality: 55, type: "jpeg", fullPage: name === "desktop" ? false : false });
  results.push({ name, overflow, state, errors });
  await page.close();
}
await browser.close();
console.log(JSON.stringify(results, null, 1));
