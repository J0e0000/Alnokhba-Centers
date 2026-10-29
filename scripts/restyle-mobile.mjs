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

// mobile: use the horizontal chips strip at top (all tabs)
const TABS = [['home','الرئيسية'],['today','حصص اليوم'],['scan','الحضور'],['schedule','الجداول'],['students','الطلاب'],['teachers','المدرسين'],['groups','المجموعات'],['payments','الدفع'],['accounting','الحسابات'],['books','الكتب'],['reports','التقارير'],['messages','الرسائل'],['settings','الإعدادات']];
for (const [id, label] of TABS) {
  const ok = await p.evaluate((lbl) => {
    const btns = [...document.querySelectorAll('button')].filter(b => b.getClientRects().length > 0);
    const el = btns.find(b => (b.textContent || '').trim() === lbl)
      || btns.find(b => { const t = (b.textContent || '').trim(); return t.includes(lbl) && t.length < lbl.length + 6; });
    if (!el) return false;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    el.click();
    return true;
  }, label);
  if (!ok) {
    // غالبًا لسه في شاشة الحضور (nkx) مغطية الشل — ارجع الرئيسية من الناف السفلي وكرر
    const back = await p.evaluate(() => {
      const btns = [...document.querySelectorAll('button')].filter(b => b.getClientRects().length > 0 && (b.textContent || '').trim() === 'الرئيسية');
      if (!btns.length) return false;
      btns[btns.length - 1].click();
      return true;
    });
    if (!back) { console.log('FAIL', id); continue; }
    await sleep(2000);
    const retry = await p.evaluate((lbl) => {
      const btns = [...document.querySelectorAll('button')].filter(b => b.getClientRects().length > 0);
      const el = btns.find(b => (b.textContent || '').trim() === lbl)
        || btns.find(b => { const t = (b.textContent || '').trim(); return t.includes(lbl) && t.length < lbl.length + 6; });
      if (!el) return false;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      el.click();
      return true;
    }, label);
    if (!retry) { console.log('FAIL', id); continue; }
  }
  await sleep(2300);
  await p.screenshot({ path: `${OUT}/m2-${id}.png` });
  console.log('shot', id);
}

// portal mobile
const p2 = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
try {
  await p2.goto(BASE + '/portal', { waitUntil: 'networkidle' });
  await sleep(1500);
  const ins = await p2.locator('input:visible').all();
  if (ins.length >= 2) { await ins[0].fill('90001'); await ins[1].fill('01200000001'); await p2.locator('button:visible').last().click(); await sleep(4500); }
  await p2.screenshot({ path: `${OUT}/m2-portal.png` });
  console.log('shot portal', p2.url());
} catch (e) { console.log('portal err', String(e).slice(0, 100)); }

await b.close();
console.log('DONE');
