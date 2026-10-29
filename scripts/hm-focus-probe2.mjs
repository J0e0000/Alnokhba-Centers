import puppeteer from '/home/z/my-project/.ref-hallmark/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
const b = await puppeteer.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', headless: 'new' });
const p = await b.newPage();
await p.setViewport({ width: 1440, height: 900 });
await p.goto('http://localhost:3000/', { waitUntil: 'networkidle2', timeout: 45000 });
const info = await p.evaluate(() => {
  const rules = [];
  for (const s of document.styleSheets) {
    try { for (const r of s.cssRules) { if (r.cssText && r.selectorText === ':focus-visible') rules.push(r.cssText); } } catch {}
  }
  const a = document.querySelector('a.px-3');
  const cs = getComputedStyle(a);
  return {
    focusVisibleRules: rules,
    ring: cs.getPropertyValue('--ring'),
    outline: cs.outline,
    sheets: [...document.styleSheets].map(s => (s.href || 'inline').split('/').pop()),
  };
});
console.log(JSON.stringify(info, null, 1).slice(0, 900));
await b.close();
