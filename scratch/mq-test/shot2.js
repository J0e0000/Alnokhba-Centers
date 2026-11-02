const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 300 } });
  await page.goto("file:///home/z/my-project/download/landing_prototypes/Alsafwa_Academy_Landing.html");
  await page.waitForTimeout(300);
  const info = await page.evaluate(() => {
    const de = document.documentElement;
    const mq = document.querySelector(".mq");
    const r = mq.getBoundingClientRect();
    return {
      dir: de.dir, scrollWidth: de.scrollWidth, clientWidth: de.clientWidth,
      scrollLeft: de.scrollLeft, mqRect: { left: r.left, right: r.right, width: r.width },
      bodyDir: getComputedStyle(document.body).direction,
    };
  });
  console.log("INFO:", JSON.stringify(info));
  // freeze at several points of the cycle
  for (const [name, delay] of [["p0", "0s"], ["p25", "-6.5s"], ["p50", "-13s"], ["p75", "-19.5s"]]) {
    const p2 = await browser.newPage({ viewport: { width: 390, height: 300 } });
    await p2.goto("file:///home/z/my-project/download/landing_prototypes/Alsafwa_Academy_Landing.html");
    await p2.addStyleTag({ content: `.mq{animation-delay:${delay} !important; animation-duration: 400s !important}` });
    await p2.waitForTimeout(150);
    const el = await p2.$(".trust");
    await el.screenshot({ path: `/home/z/my-project/scratch/mq-test/${name}.png` });
    await p2.close();
  }
  await browser.close();
  console.log("done");
})();
