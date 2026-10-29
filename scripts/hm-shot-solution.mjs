import puppeteer from '/home/z/my-project/.ref-hallmark/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
const b = await puppeteer.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', headless: 'new' });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 800 });
await p.goto('http://localhost:3000/', { waitUntil: 'networkidle2', timeout: 45000 });
await p.evaluate(() => document.querySelector('#solution')?.scrollIntoView());
await new Promise(r => setTimeout(r, 600));
await p.screenshot({ path: '.hallmark/solution.png' });
await b.close();
