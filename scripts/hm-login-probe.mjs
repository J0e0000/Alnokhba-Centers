import puppeteer from '/home/z/my-project/.ref-hallmark/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
const b = await puppeteer.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', headless: 'new' });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 800 });
await p.goto('http://localhost:3000/login', { waitUntil: 'networkidle2', timeout: 45000 });
const info = await p.evaluate(() => {
  const h = [...document.querySelectorAll('h1 span, h1')].find(e => e.textContent.includes('AlNokhba')) || document.querySelector('h1');
  const span = [...document.querySelectorAll('span.block')].find(e => e.textContent.includes('إدارة السنترات'));
  const cs = getComputedStyle(h);
  const cs2 = span ? getComputedStyle(span) : null;
  return {
    h1color: cs.color, h1cprim: cs.getPropertyValue('--c-primary-strong'),
    spanSize: cs2 ? cs2.fontSize : 'n/a', spanColor: cs2 ? cs2.color : 'n/a',
  };
});
console.log(JSON.stringify(info, null, 1));
await b.close();
