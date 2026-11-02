const { chromium } = require("playwright");

const OUT = "/home/z/my-project/scratch/mq-test";
const PAGES = [
  { name: "platform", url: "http://localhost:3000/" },
  { name: "teachers", url: "http://localhost:3000/", host: "teacherscenter-xi.vercel.app" },
];

(async () => {
  const browser = await chromium.launch();
  for (const p of PAGES) {
    for (const vp of [{ w: 1440, tag: "desktop" }, { w: 390, tag: "mobile" }]) {
      const page = await browser.newPage({
        viewport: { width: vp.w, height: 900 },
        extraHTTPHeaders: p.host ? { "x-forwarded-host": p.host } : {},
      });
      await page.goto(p.url, { waitUntil: "networkidle", timeout: 60000 });
      await page.waitForTimeout(600);
      // الشريط نفسه — clipping على العنصر
      const bar = page.locator(".nk-mq-wrap").first();
      if (await bar.count()) {
        await bar.scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        await bar.screenshot({ path: `${OUT}/${p.name}-${vp.tag}-bar.png` });
      } else {
        console.log(`${p.name}: NO BAR FOUND`);
      }
      // سياق أوسع: الهيرو + الشريط بداية قسم بعده
      await page.evaluate(() => {
        const el = document.querySelector(".nk-mq-wrap");
        if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 380, behavior: "instant" });
      });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${OUT}/${p.name}-${vp.tag}-ctx.png` });
      await page.close();
      console.log(`${p.name}-${vp.tag} OK`);
    }
  }
  await browser.close();
})();
