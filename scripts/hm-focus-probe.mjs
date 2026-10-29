import puppeteer from '/home/z/my-project/.ref-hallmark/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
const b = await puppeteer.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', headless: 'new' });
const p = await b.newPage();
await p.setViewport({ width: 1440, height: 900 });
await p.goto('http://localhost:3000/', { waitUntil: 'networkidle2', timeout: 45000 });
await p.keyboard.press('Tab'); await new Promise(r => setTimeout(r, 400));
for (let i = 0; i < 6; i++) {
  const info = await p.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return 'body';
    const cs = getComputedStyle(el);
    return `${el.tagName}.${(el.className||'').toString().split(' ')[0]} "${(el.textContent||'').trim().slice(0,14)}" outline=${cs.outlineWidth}/${cs.outlineStyle}/${cs.outlineColor} fv=${el.matches(':focus-visible')}`;
  });
  console.log(i, info);
  await p.keyboard.press('Tab'); await new Promise(r => setTimeout(r, 150));
}
await b.close();
