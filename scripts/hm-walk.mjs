import puppeteer from '/home/z/my-project/.ref-hallmark/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js';
const b = await puppeteer.launch({ executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 800 });
await p.goto('http://localhost:3000/login', { waitUntil: 'networkidle2', timeout: 60000 });
// login as manager
await p.waitForSelector('input', { timeout: 20000 });
const inputs = await p.$$('input');
await inputs[0].type('manager');
await inputs[1].type('nokhba123');
await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {}), p.keyboard.press('Enter')]);
await new Promise(r => setTimeout(r, 4000));
console.log('after login url:', p.url());
const shots = [
  ['app-home', '/app'],
  ['app-students', '/app?tab=students'],
  ['app-finance', '/app?tab=finance'],
  ['app-attendance', '/app?tab=attendance'],
];
for (const [name, path] of shots) {
  await p.goto('http://localhost:3000' + path, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 2500));
  await p.screenshot({ path: `.hallmark/walk-${name}.png` });
  console.log('shot', name, p.url());
}
// mobile pass
await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
for (const [name, path] of [['mobile-home', '/app'], ['mobile-attendance', '/app?tab=attendance']]) {
  await p.goto('http://localhost:3000' + path, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 2500));
  await p.screenshot({ path: `.hallmark/walk-${name}.png` });
  console.log('shot', name);
}
await b.close();
