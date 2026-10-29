import puppeteer from '/home/z/my-project/.ref-hallmark/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
const b = await puppeteer.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', headless: 'new' });
const p = await b.newPage();
await p.setViewport({ width: 1440, height: 900 });
await p.goto('http://localhost:3000/', { waitUntil: 'networkidle2', timeout: 45000 });
const hits = await p.evaluate(() => {
  const out = [];
  for (const g of document.querySelectorAll('div.grid')) {
    const kids = [...g.children];
    if (kids.length < 3) continue;
    const withIconHead = kids.filter(k => (k.querySelector('svg') || /icon/i.test(k.className)) && k.querySelector('h2,h3,h4'));
    if (withIconHead.length === kids.length) {
      const widths = new Set(kids.map(k => Math.round(k.getBoundingClientRect().width)));
      out.push({ kids: kids.length, sameWidth: widths.size === 1, first: kids[0].className.slice(0, 60), h: kids[0].querySelector('h2,h3,h4')?.textContent?.slice(0, 30) });
    }
  }
  return out;
});
console.log(JSON.stringify(hits, null, 1));
await b.close();
