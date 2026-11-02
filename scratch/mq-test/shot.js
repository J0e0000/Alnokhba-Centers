const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 220 } });
  await page.goto("file:///home/z/my-project/scratch/mq-test/mq.html");
  // freeze animation at 0% and at 50% of the cycle to compare seamlessness
  for (const [name, delay] of [["t0", "0s"], ["t50", "-13s"], ["t25", "-6.5s"]]) {
    await page.addStyleTag({ content: `.mq{animation-delay:${delay} !important}` });
    await page.waitForTimeout(120);
    await page.screenshot({ path: `/home/z/my-project/scratch/mq-test/${name}.png` });
  }
  // measure: does any blank gap show at right edge mid-cycle?
  const gap = await page.evaluate(() => {
    const track = document.getElementById("track");
    const r = track.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    return { trackRight: r.right, trackLeft: r.left, vw, dir: getComputedStyle(track).direction };
  });
  console.log(JSON.stringify(gap));
  await browser.close();
})();
