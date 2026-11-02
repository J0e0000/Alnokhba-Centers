// Render intro/closing frames (1920x1080 navy) + caption overlays (transparent PNG)
// via Playwright for correct Arabic shaping.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const OUT = '/home/z/my-project/scripts/showcase/video';
const LOGO = 'file:///home/z/my-project/scripts/showcase/assets/shots/logo_white.png';

const captions = [
  { id: 's2_dashboard', title: 'لوحة التحكم', sub: 'يومك الدراسي في مسار واحد' },
  { id: 's3_groups',    title: 'المجموعات والحصص', sub: 'كل جروب وشغله قدامك' },
  { id: 's4_wallet',    title: 'المتابعة المالية', sub: 'الفلوس محسوبة ومكتوبة' },
  { id: 's5_portal',    title: 'بوابة الطالب', sub: 'سنترك له واجهة على النت' },
  { id: 's6_mobile',    title: 'البوابة من الموبايل', sub: 'الطالب وجدوله في جيبه', dark: true },
  { id: 's7_register',  title: 'تسجيل وإدارة الطلاب', sub: 'تسجيل طالب في دقيقة' },
  { id: 's8_backup',    title: 'الأمان والاستمرارية', sub: 'بياناتك محفوظة وشغالة دايمًا' },
];

const endFrames = [
  { id: 's1_intro', logo: true, big: 'النخبة', en: 'ALNOKHBA SYSTEM',
    sub: 'نظام تشغيل السنترات التعليمية — الحصص والحضور والمالية والطلاب في مكان واحد' },
  { id: 's9_close', logo: true, big: 'ابدأ دلوقتي', en: 'ALNOKHBA SYSTEM',
    sub: 'نظام عملي وسهل لإدارة سنترك — بسيط · عملي · سهل' },
];

const baseCss = `
  @font-face { font-family:'Cairo'; src:url('file:///home/z/my-project/scripts/showcase/assets/fonts/Cairo-VF.ttf') format('truetype-variations'); font-weight:200 1000; }
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family:'Cairo', sans-serif; width:1920px; height:1080px; position:relative; overflow:hidden; }
`;

const darkFrame = (f) => `
<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
${baseCss}
body { background:#0B1B4F; color:#F2F6FF; }
.glow { position:absolute; inset:0; background:
  radial-gradient(700px 700px at 85% 10%, rgba(37,99,235,.20), rgba(37,99,235,0) 70%),
  radial-gradient(800px 800px at 12% 92%, rgba(16,185,129,.12), rgba(16,185,129,0) 70%); }
.frame { position:absolute; top:70px; bottom:70px; left:80px; right:80px; border:2px solid rgba(37,99,235,.55); border-radius:6px; }
.center { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; }
.logo { height:170px; }
.big { margin-top:38px; font-size:120px; font-weight:900; line-height:1.15; }
.en { margin-top:8px; font-size:40px; font-weight:700; letter-spacing:16px; color:#7EA6FF; }
.bar { margin-top:42px; width:90px; height:5px; border-radius:3px; background:#10B981; }
.sub { margin-top:34px; font-size:36px; color:#B9C8E8; max-width:1250px; line-height:1.8; }
</style></head><body>
<div class="glow"></div><div class="frame"></div>
<div class="center">
  <img class="logo" src="${LOGO}">
  <div class="big">${f.big}</div>
  <div class="en">${f.en}</div>
  <div class="bar"></div>
  <div class="sub">${f.sub}</div>
</div></body></html>`;

const caption = (c) => `
<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
${baseCss}
body { background:transparent; }
.card {
  position:absolute; bottom:70px; left:50%; transform:translateX(-50%);
  background:${c.dark ? 'rgba(11,27,79,.82)' : 'rgba(255,255,255,.96)'};
  border-radius:26px; padding:26px 64px 24px; text-align:center;
  box-shadow:0 18px 50px rgba(11,27,79,${c.dark ? '.5' : '.22'});
  border:1px solid ${c.dark ? 'rgba(126,166,255,.35)' : 'rgba(216,225,239,1)'};
}
.t { font-size:58px; font-weight:900; color:${c.dark ? '#F2F6FF' : '#0B1B4F'}; line-height:1.35; }
.s { margin-top:2px; font-size:33px; font-weight:600; color:${c.dark ? '#B9C8E8' : '#5B6B88'}; line-height:1.5; }
</style></head><body>
<div class="card"><div class="t">${c.title}</div><div class="s">${c.sub}</div></div>
</body></html>`;

(async () => {
  fs.mkdirSync(`${OUT}/bg`, { recursive: true });
  fs.mkdirSync(`${OUT}/cap`, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });

  for (const f of endFrames) {
    await page.setContent(darkFrame(f));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/bg/${f.id}.png` });
    console.log('frame:', f.id);
  }
  for (const c of captions) {
    await page.setContent(caption(c));
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/cap/${c.id}.png`, omitBackground: true });
    console.log('caption:', c.id);
  }
  await browser.close();
  console.log('ALL FRAMES DONE');
})();
