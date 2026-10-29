import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';
const OUT = '/home/z/my-project/qae/results/restyle1';
const BASE = 'http://localhost:3000';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const b = await chromium.launch({ args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

await p.goto(BASE + '/login', { waitUntil: 'networkidle', timeout: 60000 });
await p.fill('#username', 'vismgr');
await p.fill('#password', 'vis1234');
await p.click('button[type="submit"]');
await sleep(6000);

for (const id of ['students', 'teachers', 'groups', 'accounting', 'books', 'messages', 'settings', 'emergency', 'approvals']) {
  await p.goto(BASE + '/app#' + id, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await sleep(3200);
  await p.screenshot({ path: `${OUT}/m2-${id}.png` });
  console.log('shot', id, await p.evaluate(() => location.hash));
}
await b.close();
console.log('DONE');
