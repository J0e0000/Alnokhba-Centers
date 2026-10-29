import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';
import { mkdirSync } from 'fs';

const OUT = '/home/z/my-project/qae/results/restyle1';
mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:3000';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const b = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
p.on('pageerror', e => console.log('PAGE-ERR:', String(e).slice(0, 160)));

// ---------- PUBLIC screens (desktop) ----------
await p.setViewportSize({ width: 1440, height: 900 });
await p.goto(BASE + '/', { waitUntil: 'networkidle', timeout: 60000 });
await sleep(2200);
await p.screenshot({ path: OUT + '/d-landing.png', fullPage: true });
console.log('shot d-landing');

await p.goto(BASE + '/login', { waitUntil: 'networkidle', timeout: 60000 });
await sleep(1500);
await p.screenshot({ path: OUT + '/d-login.png' });
console.log('shot d-login');

// ---------- login ----------
await p.fill('#username', 'vismgr');
await p.fill('#password', 'vis1234');
await p.click('button[type="submit"]');
await sleep(6000);

const TABS = [
  ['home', 'الرئيسية'], ['today', 'حصص اليوم'], ['scan', 'الحضور'], ['schedule', 'الجداول'],
  ['emergency', 'الطوارئ'], ['students', 'الطلاب'], ['teachers', 'المدرسين'], ['groups', 'المجموعات'],
  ['payments', 'الدفع'], ['accounting', 'الحسابات'], ['books', 'الكتب'], ['reports', 'التقارير'],
  ['messages', 'الرسائل'], ['approvals', 'الموافقات'], ['settings', 'الإعدادات'],
];

async function clickTab(label) {
  try {
    await p.locator('button', { hasText: label }).first().click({ timeout: 4000 });
    return true;
  } catch { return false; }
}

for (const [id, label] of TABS) {
  const ok = await clickTab(label);
  await sleep(2600);
  await p.screenshot({ path: OUT + `/d-tab-${id}.png` });
  console.log('shot d-tab-' + id, ok ? '' : '(CLICK FAIL)');
}

// ---------- portal (separate context) ----------
const ctx2 = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p2 = await ctx2.newPage();
try {
  await p2.goto(BASE + '/portal', { waitUntil: 'networkidle', timeout: 60000 });
  await sleep(1800);
  await p2.screenshot({ path: OUT + '/d-portal-entry.png' });
  // try login with student code + parent phone
  const inputs2 = await p2.locator('input:visible').all();
  if (inputs2.length >= 2) {
    await inputs2[0].fill('90001');
    await inputs2[1].fill('01200000001');
    await p2.locator('button:visible').last().click().catch(() => {});
    await sleep(3500);
  }
  await p2.screenshot({ path: OUT + '/d-portal-inside.png' });
  console.log('shot portal ->', p2.url());
} catch (e) { console.log('portal fail:', String(e).slice(0, 120)); }

// ---------- teacher ----------
try {
  await p2.goto(BASE + '/teacher', { waitUntil: 'networkidle', timeout: 60000 });
  await sleep(2500);
  await p2.screenshot({ path: OUT + '/d-teacher.png' });
  console.log('shot teacher ->', p2.url());
} catch (e) { console.log('teacher fail:', String(e).slice(0, 120)); }

// ================= MOBILE PASS (390x844) =================
await p.setViewportSize({ width: 390, height: 844, });
await sleep(1000);
await p.goto(BASE + '/', { waitUntil: 'networkidle', timeout: 60000 });
await sleep(2200);
await p.screenshot({ path: OUT + '/m-landing.png', fullPage: true });
console.log('shot m-landing');

for (const [id, label] of TABS.slice(0, 4)) {
  const ok = await clickTab(label);
  if (!ok) {
    // open "المزيد" sheet
    await p.locator('button', { hasText: 'المزيد' }).first().click({ timeout: 3000 }).catch(() => {});
    await sleep(1200);
    await clickTab(label);
  }
  await sleep(2400);
  await p.screenshot({ path: OUT + `/m-tab-${id}.png` });
  console.log('shot m-tab-' + id);
}

// mobile: students + payments + settings via "المزيد"
for (const [id, label] of [['students', 'الطلاب'], ['payments', 'الدفع'], ['settings', 'الإعدادات'], ['reports', 'التقارير']]) {
  await p.locator('button', { hasText: 'المزيد' }).first().click({ timeout: 4000 }).catch(() => { console.log('more-btn fail'); });
  await sleep(1400);
  const ok = await clickTab(label);
  await sleep(2400);
  await p.screenshot({ path: OUT + `/m-tab-${id}.png` });
  console.log('shot m-tab-' + id, ok ? '' : '(FAIL)');
}

await b.close();
console.log('DONE');
