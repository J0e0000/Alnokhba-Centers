import puppeteer from '/home/z/my-project/.ref-hallmark/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
const b = await puppeteer.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', headless: 'new' });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 800 });
await p.goto('http://localhost:3000/', { waitUntil: 'networkidle2', timeout: 45000 });
const info = await p.evaluate(() => {
  const tile = [...document.querySelectorAll('div')].find(d => d.className.includes('nk-brand-bg-soft') && d.textContent.includes('طالب نشط'));
  const txt = tile?.querySelector('p');
  const badge = [...document.querySelectorAll('span')].find(s => s.textContent.trim() === 'أنت هنا');
  return {
    tileBg: tile ? getComputedStyle(tile).backgroundColor : 'n/a',
    txtColor: txt ? getComputedStyle(txt).color : 'n/a',
    badgeBg: badge ? getComputedStyle(badge).backgroundColor : 'n/a',
    badgeColor: badge ? getComputedStyle(badge).color : 'n/a',
  };
});
console.log(JSON.stringify(info, null, 1));
await b.close();
