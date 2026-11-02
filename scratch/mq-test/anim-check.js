const { chromium } = require("playwright");
const PAGES = [
  { name: "platform", url: "http://localhost:3000/" },
  { name: "teachers", url: "http://localhost:3000/", host: "teacherscenter-xi.vercel.app" },
];
(async () => {
  const browser = await chromium.launch();
  for (const p of PAGES) {
    const page = await browser.newPage({
      viewport: { width: 900, height: 600 },
      extraHTTPHeaders: p.host ? { "x-forwarded-host": p.host } : {},
    });
    await page.goto(p.url, { waitUntil: "networkidle", timeout: 60000 });
    const res = await page.evaluate(async () => {
      const mq = document.querySelector(".nk-mq");
      if (!mq) return { found: false };
      const cs = getComputedStyle(mq);
      const x1 = new DOMMatrixReadOnly(getComputedStyle(mq).transform).m41;
      await new Promise((r) => setTimeout(r, 1500));
      const x2 = new DOMMatrixReadOnly(getComputedStyle(mq).transform).m41;
      return {
        found: true,
        anim: cs.animationName + " " + cs.animationDuration + " " + cs.animationTimingFunction,
        playState: cs.animationPlayState,
        x1: x1.toFixed(1), x2: x2.toFixed(1), moved: (x2 - x1).toFixed(1),
        sets: document.querySelectorAll(".nk-mq-set").length,
      };
    });
    console.log(p.name, JSON.stringify(res));
    await page.close();
  }
  await browser.close();
})();
