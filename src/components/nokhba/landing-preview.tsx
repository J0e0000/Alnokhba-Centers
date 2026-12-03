"use client";

/* ============================================================
   LandingPreview — إعادة تصميم صفحة الهبوط على /landing-preview
   spec المالك 3/12: قصة «يوم كامل مع أستاذ محمود» — 5 مشاهد من
   الصبح لليل + كارت تشغيل لايف متحرك. لغة عربية RTL، ألوان الهوية،
   Cairo + Poppins محليين، مفيش أسعار، الرقم من ثابت واحد (seo.ts).
   الأنيميشن CSS keyframes + interval صغير — وprefers-reduced-motion
   بيوقف كل حاجة ويورّي الحالة النهائية.
============================================================ */
import { useEffect, useState } from "react";
import { waLink } from "@/lib/seo";

const GOLD = "#c9a24b";
const NAVY = "#0f1f3d";
const CREAM2 = "#efe5cf";

/* أسماء الطلاب في لوب الكارت اللایف — توضيحية بالكامل */
const STUDENTS = ["أحمد سمير", "مريم خالد", "يوسف هاني", "نور محمود", "عمر طارق", "سلمى أيمن", "كريم وائل", "هنا عادل"];
const LIVE_STEPS = 14;   // 14 خطوة وبعدين لوب
const LIVE_START_ATT = 34;
const LIVE_START_COL = 5400;

/* خطوات الواتساب في المشهد 4: رسالة/رد/تذكير/بيكتب — لوب 11 ثانية */
const WA_STEPS = 4;
const WA_CYCLE_MS = 11_000;
const WA_MSG_MS = 1_700;

/* ===== الأنماط — كلها scoped تحت .lp ===== */
const CSS = `
@font-face { font-family:"Poppins"; src:url("/fonts/poppins-500.woff2") format("woff2"); font-weight:500; font-display:swap; }
@font-face { font-family:"Poppins"; src:url("/fonts/poppins-600.woff2") format("woff2"); font-weight:600; font-display:swap; }
.lp { background:#f7f0e1; color:#0f1f3d; font-family:Cairo,sans-serif; overflow-x:clip; }
.lp * { box-sizing:border-box; }
.lp .num { font-family:Poppins,Cairo,sans-serif; direction:ltr; unicode-bidi:isolate; }
.lp-wrap { max-width:1120px; margin-inline:auto; padding-inline:20px; }
@media (min-width:861px){ .lp-wrap{ padding-inline:28px; } }

/* أزرار — حد صلب واضح تحت، بيقصر عند الضغط */
.lp-btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; min-height:44px; padding:10px 22px; border-radius:12px; font-weight:800; font-size:15px; text-decoration:none; cursor:pointer; border:none; transition:transform .12s, box-shadow .12s; }
.lp-btn-navy { background:#0f1f3d; color:#f7f0e1; box-shadow:0 6px 0 -1px #081226; }
.lp-btn-navy:hover { background:#1a2f57; }
.lp-btn-gold { background:#c9a24b; color:#0f1f3d; box-shadow:0 6px 0 -1px #a9853a; }
.lp-btn-gold:hover { background:#d3b25e; }
.lp-btn-ghost { background:transparent; color:#0f1f3d; border:2px solid #0f1f3d; box-shadow:0 6px 0 -1px rgba(15,31,61,.18); }
.lp-btn-ghost-cream { background:transparent; color:#f7f0e1; border:2px solid #f7f0e1; box-shadow:0 6px 0 -1px rgba(0,0,0,.35); }
.lp-btn:active { transform:translateY(4px); box-shadow:0 2px 0 -1px rgba(0,0,0,.35); }

/* ===== توب بار ===== */
.lp-top { display:flex; align-items:center; justify-content:space-between; gap:12px; padding-block:14px; }
.lp-brand { display:flex; align-items:center; gap:10px; min-width:0; }
.lp-brand img { height:44px; width:auto; display:block; }
.lp-topbtn { font-size:14px; padding:9px 16px; }

/* ===== هيرو ===== */
.lp-hero { display:grid; gap:28px; align-items:center; padding-block:34px 46px; }
@media (min-width:861px){ .lp-hero { grid-template-columns:1.05fr .95fr; gap:36px; padding-block:56px 72px; } }
.lp-eyebrow { display:inline-flex; align-items:center; gap:8px; background:#efe5cf; border:1px solid #dcc9a0; border-radius:999px; padding:6px 14px; font-size:13px; font-weight:700; color:#0f1f3d; }
.lp-diamond { width:9px; height:9px; background:#c9a24b; transform:rotate(45deg); display:inline-block; flex-shrink:0; }
.lp-h1 { font-size:clamp(38px, 7.2vw, 76px); line-height:1.12; font-weight:800; margin:16px 0 14px; letter-spacing:-.01em; }
.lp-hl { position:relative; white-space:nowrap; }
.lp-hl::after { content:""; position:absolute; inset-inline:-6px; bottom:6%; height:34%; background:#c9a24b; opacity:.55; transform:skewX(-8deg) rotate(-1deg); z-index:-1; border-radius:3px; }
.lp-lead { font-size:18px; color:#5b6580; font-weight:600; line-height:1.75; margin:0 0 22px; max-width:34em; }
.lp-cta { display:flex; flex-wrap:wrap; gap:12px; align-items:center; }
.lp-hint { display:flex; align-items:center; gap:8px; margin-top:22px; color:#5b6580; font-size:13.5px; font-weight:700; }
.lp-bob { animation:lpBob 1.6s ease-in-out infinite; display:inline-flex; }
@keyframes lpBob { 0%,100%{ transform:translateY(0);} 50%{ transform:translateY(5px);} }

/* كارت التشغيل اللایف */
.lp-live { background:#0f1f3d; border-radius:22px; box-shadow:14px 14px 0 -2px #c9a24b; padding:16px; color:#f7f0e1; max-width:480px; justify-self:center; width:100%; }
@media (min-width:861px){ .lp-live{ justify-self:start; } }
.lp-live-head { display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:12.5px; font-weight:700; color:#c7d2e8; margin-bottom:12px; }
.lp-dot { width:9px; height:9px; border-radius:50%; background:#2f8f6b; display:inline-block; animation:lpPulse 1.4s ease-in-out infinite; margin-inline-end:7px; }
@keyframes lpPulse { 0%,100%{ box-shadow:0 0 0 0 rgba(47,143,107,.55);} 60%{ box-shadow:0 0 0 7px rgba(47,143,107,0);} }
.lp-scan { display:flex; align-items:center; gap:12px; background:#fffdf5; border-radius:14px; padding:12px; color:#0f1f3d; }
.lp-qr { width:54px; height:54px; border-radius:10px; background:#0f1f3d; display:grid; grid-template-columns:repeat(5,1fr); grid-template-rows:repeat(5,1fr); gap:2px; padding:6px; position:relative; overflow:hidden; flex-shrink:0; }
.lp-qr i { background:#f7f0e1; border-radius:1.5px; }
.lp-qr-line { position:absolute; inset-inline:4px; top:8%; height:3px; background:#c9a24b; border-radius:2px; animation:lpScan 1.6s linear infinite; box-shadow:0 0 8px rgba(201,162,75,.8); }
@keyframes lpScan { 0%{ top:6%; } 100%{ top:88%; } }
.lp-scan-name { min-width:0; }
.lp-scan-name b { display:block; font-size:15.5px; font-weight:800; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.lp-scan-name span { font-size:11.5px; color:#5b6580; font-weight:700; }
.lp-fadein { animation:lpFade .45s ease both; }
@keyframes lpFade { from{ opacity:0; transform:translateY(6px);} to{ opacity:1; transform:none;} }
.lp-tiles { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:10px; }
.lp-tile { background:#1a2f57; border-radius:14px; padding:12px 14px; }
.lp-tile small { display:block; font-size:11.5px; color:#c7d2e8; font-weight:700; margin-bottom:2px; }
.lp-tile .num { font-size:clamp(24px, 5vw, 34px); font-weight:600; color:#e2c27a; line-height:1.1; }
.lp-tile .num small { display:inline; font-size:14px; color:#c7d2e8; font-weight:500; font-family:Poppins,Cairo,sans-serif; }
.lp-wa { margin-top:10px; background:#0e4d38; border-radius:12px; padding:10px 12px; font-size:12.5px; font-weight:700; color:#d9efe2; display:flex; align-items:flex-start; gap:8px; }
.lp-wa svg { flex-shrink:0; margin-top:1px; }
.lp-live-foot { margin-top:10px; font-size:10.5px; color:#8fa0c0; font-weight:600; text-align:center; }

/* ===== explainer ===== */
.lp-explain { padding-block:10px 46px; }
.lp-h2 { font-size:clamp(26px, 4.6vw, 40px); font-weight:800; line-height:1.25; margin:14px 0 12px; }
.lp-p { font-size:18px; color:#5b6580; font-weight:600; line-height:1.8; margin:0; }
.lp-cards { display:grid; grid-template-columns:repeat(2,1fr); gap:12px; margin-top:24px; }
@media (min-width:861px){ .lp-cards { grid-template-columns:repeat(4,1fr); } }
.lp-card { background:#fffdf5; border:1.5px solid #e5d7b4; border-radius:16px; padding:14px 16px; box-shadow:0 4px 0 -1px #dcc9a0; }
.lp-card .num { color:#c9a24b; font-size:14px; font-weight:600; }
.lp-card b { display:block; font-size:15.5px; margin-top:4px; }
.lp-card span { display:block; font-size:12.5px; color:#5b6580; font-weight:600; margin-top:2px; line-height:1.6; }
.lp-bridge { display:flex; align-items:center; gap:10px; margin-top:30px; font-weight:800; font-size:16.5px; color:#0f1f3d; }
`;

/* ===== أيقونات سطرية (مفيش إيموجي) ===== */
const IcChat = ({ c = "#f7f0e1", s = 16 }: { c?: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.3 8.9 8.9 0 0 1-3.9-.9L3 20l1.2-4.2a8.2 8.2 0 0 1-1.2-4.3A8.4 8.4 0 0 1 10.5 3.2 8.4 8.4 0 0 1 21 11.5z" />
  </svg>
);
const IcDown = () => (
  <svg className="lp-bob" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 4v16M5 13l7 7 7-7" />
  </svg>
);

/* ===== كارت التشغيل اللایف (الهيرو) ===== */
function LiveCard({ reduced }: { reduced: boolean }) {
  const [step, setStep] = useState(reduced ? LIVE_STEPS - 1 : 0);
  useEffect(() => {
    if (reduced) return;
    const t = setInterval(() => setStep((s) => (s + 1) % LIVE_STEPS), 1700);
    return () => clearInterval(t);
  }, [reduced]);
  const name = STUDENTS[step % STUDENTS.length];
  const att = LIVE_START_ATT + step;
  const col = LIVE_START_COL + step * 150;
  return (
    <div className="lp-live" role="img" aria-label="كارت تشغيل توضيحي — حضور وتحصيل وواتساب">
      <div className="lp-live-head">
        <span><span className="lp-dot" aria-hidden />لوحة التشغيل · مباشر</span>
        <span>سنتر الأستاذ محمود</span>
      </div>
      <div className="lp-scan">
        <div className="lp-qr" aria-hidden>
          {[1,0,1,1,0, 0,1,0,1,1, 1,1,1,0,0, 0,1,1,1,0, 1,0,1,0,1].map((on, i) => <i key={i} style={{ opacity: on ? 1 : .18 }} />)}
          <span className="lp-qr-line" />
        </div>
        <div className="lp-scan-name">
          <b key={step} className="lp-fadein">{name}</b>
          <span>اتسجل حضور · فيزيا 3 ثانوي</span>
        </div>
      </div>
      <div className="lp-tiles">
        <div className="lp-tile">
          <small>حضروا النهارده</small>
          <div className="num">{att}<small> / 52</small></div>
        </div>
        <div className="lp-tile">
          <small>التحصيل (ج.م)</small>
          <div className="num">{col.toLocaleString("en-US")}</div>
        </div>
      </div>
      <div className="lp-wa" key={"wa" + step}>
        <IcChat c="#7fd0a8" s={15} />
        <span>اتبعِتت رسالة لولي أمر <b>{name}</b>: «وصل السنتر 4:02 م»</span>
      </div>
      <div className="lp-live-foot">أرقام وأسماء توضيحية لعرض الفكرة</div>
    </div>
  );
}

/* ===== الهيرو ===== */
function Hero({ reduced }: { reduced: boolean }) {
  return (
    <header className="lp-hero lp-wrap">
      <div>
        <span className="lp-eyebrow"><span className="lp-diamond" aria-hidden />يوم كامل مع أستاذ محمود</span>
        <h1 className="lp-h1">السنتر ماشي. <span className="lp-hl">وانت مرتاح.</span></h1>
        <p className="lp-lead">اتفرج على يوم صاحب سنتر عادي: من الكشكول وفوضى الصبح، لحد ما ولي الأمر يوصله التقرير على واتساب وهو نايم مرتاح.</p>
        <div className="lp-cta">
          <a className="lp-btn lp-btn-navy" href="#demo">احجز ديمو</a>
          <a className="lp-btn lp-btn-ghost" href={waLink()} target="_blank" rel="noopener noreferrer"><IcChat c={NAVY} />واتساب</a>
        </div>
        <div className="lp-hint"><IcDown />انزل وشوف يومه</div>
      </div>
      <LiveCard reduced={reduced} />
    </header>
  );
}

/* ===== يعني إيه النخبة سنتر؟ ===== */
const EXPLAINER = [
  { n: "01", t: "تسجيل الطلبة", d: "سريع، وأي عدد مرة واحدة" },
  { n: "02", t: "حضور بكارت QR", d: "الطالب يعدي والحضور يتسجل" },
  { n: "03", t: "مصاريف وتحصيل", d: "كل جنيه على اسم صاحبه" },
  { n: "04", t: "تقارير لأولياء الأمور", d: "على واتساب بشكل تلقائي" },
];
function Explainer() {
  return (
    <section className="lp-explain lp-wrap">
      <span className="lp-eyebrow"><span className="lp-diamond" aria-hidden />يعني إيه النخبة سنتر؟</span>
      <h2 className="lp-h2">نظام واحد بيدير السنتر كله من موبايلك.</h2>
      <p className="lp-p">النخبة سنتر منصة لأصحاب السناتر والمدرسين: بتسجل الطلبة، وتاخد الحضور بكارت QR، وتتابع المصاريف، وتبعت تقرير لولي الأمر على واتساب. من غير كشاكيل ولا ورق.</p>
      <div className="lp-cards">
        {EXPLAINER.map((c) => (
          <div className="lp-card" key={c.n}>
            <span className="num">{c.n}</span>
            <b>{c.t}</b>
            <span>{c.d}</span>
          </div>
        ))}
      </div>
      <div className="lp-bridge"><span className="lp-diamond" aria-hidden />تعالى نشوف ده بيحصل إزاي في يوم أستاذ محمود <IcDown /></div>
    </section>
  );
}

/* ===== أنماط المشاهد + الختام ===== */
const CSS2 = `
/* المشاهد — خلفية اليوم بيتغير */
.lp-scene { padding-block:62px; }
.lp-scene-s1 { background:#efe5cf; }
.lp-scene-s2 { background:#f2e6c8; }
.lp-scene-s3 { background:linear-gradient(180deg,#f2e6c8,#b9a98a); }
.lp-scene-s4 { background:linear-gradient(180deg,#5b6a8a,#22345c); color:#f7f0e1; }
.lp-scene-s5 { background:#0f1f3d; color:#f7f0e1; }
@media (min-width:861px){ .lp-scene{ padding-block:80px; } }
.lp-cols { display:grid; gap:30px; align-items:center; }
@media (min-width:861px){ .lp-cols{ grid-template-columns:1fr 1fr; gap:46px; } .lp-cols.flip > .lp-viz{ order:-1; } }
.lp-clockrow { display:flex; align-items:baseline; gap:14px; }
.lp-clock { font-family:Poppins,Cairo,sans-serif; font-weight:600; font-size:clamp(60px,10vw,120px); direction:ltr; unicode-bidi:isolate; line-height:1; letter-spacing:-.02em; }
.lp-scene-s4 .lp-clock, .lp-scene-s5 .lp-clock { color:#e2c27a; }
.lp-clocklabel { font-size:clamp(16px,2.4vw,22px); font-weight:800; display:flex; align-items:center; gap:8px; }
.lp-sun { width:12px; height:12px; background:#c9a24b; transform:rotate(45deg); display:inline-block; }
.lp-pill { display:inline-block; border-radius:999px; padding:5px 15px; font-size:12.5px; font-weight:800; margin-top:16px; }
.lp-pill-red { background:#9b3b2c; color:#f7f0e1; }
.lp-pill-green { background:#2f8f6b; color:#f7f0e1; }
.lp-scene .lp-h2 { margin-top:12px; }
.lp-quote { border-inline-start:4px solid #c9a24b; padding-inline-start:14px; font-weight:800; font-size:clamp(16px,2.4vw,19px); margin-top:18px; }
.lp-quote .num { color:#e2c27a; }
.lp-viz { min-width:0; }

/* مشهد 1: الكشكول */
.lp-nb { background:#fffdf5; border-radius:10px; transform:rotate(-1.6deg); box-shadow:0 16px 34px rgba(15,31,61,.20); position:relative; padding:20px 20px 24px; border-inline-start:12px solid #4a3220; max-width:430px; margin-inline:auto; }
.lp-nb h4 { margin:0 0 10px; font-size:14px; font-weight:800; color:#0f1f3d; }
.lp-nb-rows { color:#2b4a9b; font-weight:700; font-size:14.5px; line-height:2.15; background:repeating-linear-gradient(180deg,transparent 0 30px,#c9d4ea 30px 31.5px); }
.lp-del { text-decoration:line-through; text-decoration-color:#b04a3a; color:#b04a3a; }
.lp-sticky { position:absolute; font-size:11.5px; font-weight:800; color:#3a3220; padding:9px 12px; border-radius:4px; box-shadow:0 6px 14px rgba(0,0,0,.18); max-width:150px; }
.lp-sticky-y { top:-14px; inset-inline-end:-12px; background:#f7e79b; transform:rotate(3deg); animation:lpWobble 4.5s ease-in-out infinite; }
.lp-sticky-p { bottom:-16px; inset-inline-start:-10px; background:#f2c4cd; transform:rotate(-2.5deg); animation:lpWobble 5s ease-in-out infinite reverse; }
@keyframes lpWobble { 0%,100%{ transform:rotate(3deg);} 50%{ transform:rotate(-2deg);} }
.lp-coffee { position:absolute; inset-inline-start:8%; bottom:6%; width:74px; height:74px; border-radius:50%; border:7px solid rgba(139,94,60,.16); pointer-events:none; }

/* مشهد 2: شبكة القاعة */
.lp-panel { background:#0f1f3d; border-radius:22px; box-shadow:14px 14px 0 -2px #c9a24b; padding:16px; color:#f7f0e1; max-width:470px; margin-inline:auto; }
.lp-panel-head { display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:12.5px; font-weight:700; color:#c7d2e8; margin-bottom:12px; }
.lp-grid { display:grid; grid-template-columns:repeat(10,1fr); gap:6px; }
.lp-grid i { aspect-ratio:1; border-radius:4px; background:#1a2f57; animation:lpSeat 9s linear infinite; animation-delay:calc(var(--i)*.14s); }
@keyframes lpSeat { 0%{ background:#1a2f57; transform:scale(1);} 4%{ background:#c9a24b; transform:scale(1.2);} 7%{ transform:scale(1);} 88%{ background:#c9a24b;} 96%,100%{ background:#1a2f57; transform:scale(1);} }
.lp-panel-foot { display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:11.5px; color:#c7d2e8; font-weight:700; margin-top:12px; }
.lp-panel-foot .num { color:#e2c27a; font-size:15px; font-weight:600; }

/* مشهد 3: التحصيل */
.lp-till { background:#fffdf5; border-radius:18px; box-shadow:0 16px 34px rgba(15,31,61,.18); padding:18px; max-width:440px; margin-inline:auto; color:#0f1f3d; }
.lp-till small { display:block; font-size:12px; font-weight:800; color:#5b6580; }
.lp-till-num { font-size:clamp(38px,7vw,54px); font-weight:600; line-height:1.15; margin-block:2px 8px; }
.lp-pay { display:flex; align-items:center; gap:10px; padding-block:8px; border-bottom:1.5px dashed #dcc9a0; animation:lpRow 9s ease both infinite; animation-delay:calc(var(--i)*1.8s); }
.lp-pay:last-child { border-bottom:none; }
@keyframes lpRow { 0%{ opacity:0; transform:translateX(26px);} 7%{ opacity:1; transform:none;} 93%{ opacity:1; transform:none;} 100%{ opacity:0; transform:translateX(26px);} }
.lp-ava { width:34px; height:34px; border-radius:50%; background:#0f1f3d; color:#e2c27a; display:grid; place-items:center; font-weight:800; font-size:14px; flex-shrink:0; }
.lp-pay-name { min-width:0; flex:1; }
.lp-pay-name b { display:block; font-size:13.5px; }
.lp-pay-name span { display:block; font-size:11px; color:#5b6580; font-weight:600; }
.lp-pay-amt { color:#2f8f6b; font-weight:600; font-size:15px; font-family:Poppins,Cairo,sans-serif; direction:ltr; flex-shrink:0; }

/* مشهد 4: واتساب */
.lp-phone { width:min(330px,100%); margin-inline:auto; background:#111a2c; border-radius:34px; padding:12px; box-shadow:0 20px 44px rgba(0,0,0,.4); }
.lp-chat { background:#efe7dd; border-radius:24px; overflow:hidden; color:#1b1b1b; }
.lp-chat-head { background:#075e54; color:#fff; display:flex; align-items:center; gap:10px; padding:10px 14px; font-size:12px; font-weight:800; }
.lp-chat-ava { width:30px; height:30px; border-radius:50%; background:#c9a24b; display:grid; place-items:center; flex-shrink:0; }
.lp-chat-ava i { width:11px; height:11px; background:#0f1f3d; transform:rotate(45deg); display:block; }
.lp-chat-head small { display:block; font-size:9.5px; font-weight:600; opacity:.85; }
.lp-msgs { padding:12px; display:flex; flex-direction:column; gap:8px; min-height:300px; }
.lp-msg { background:#fff; border-radius:12px; padding:9px 12px; font-size:12.5px; font-weight:600; box-shadow:0 1px 1px rgba(0,0,0,.08); max-width:90%; align-self:flex-start; animation:lpFade .4s ease both; }
.lp-msg b { font-weight:800; }
.lp-msg-me { background:#d9fdd3; align-self:flex-end; }
.lp-msg time { display:block; font-size:9.5px; color:#8a8a8a; text-align:end; margin-top:3px; }
.lp-typing { display:inline-flex; gap:4px; padding:10px 12px; }
.lp-typing i { width:7px; height:7px; border-radius:50%; background:#8a8a8a; animation:lpType 1.2s ease-in-out infinite; }
.lp-typing i:nth-child(2){ animation-delay:.18s; } .lp-typing i:nth-child(3){ animation-delay:.36s; }
@keyframes lpType { 0%,100%{ opacity:.35; transform:translateY(0);} 50%{ opacity:1; transform:translateY(-3px);} }

/* مشهد 5: الفاتورة */
.lp-receipt { background:#fffdf5; transform:rotate(1.2deg); width:min(340px,100%); margin-inline:auto; padding:20px 20px 30px; box-shadow:0 18px 40px rgba(0,0,0,.45); color:#0f1f3d; clip-path:polygon(0 0,100% 0,100% calc(100% - 12px),94% 100%,88% calc(100% - 12px),82% 100%,76% calc(100% - 12px),70% 100%,64% calc(100% - 12px),58% 100%,52% calc(100% - 12px),46% 100%,40% calc(100% - 12px),34% 100%,28% calc(100% - 12px),22% 100%,16% calc(100% - 12px),10% 100%,4% calc(100% - 12px),0 100%); }
.lp-receipt h4 { margin:0; font-size:15px; font-weight:800; }
.lp-receipt small { display:block; font-size:10.5px; color:#5b6580; font-weight:700; margin-top:2px; }
.lp-rc-row { display:flex; align-items:baseline; justify-content:space-between; gap:10px; padding-block:9px; border-bottom:1.5px dashed #d3c39c; font-weight:700; font-size:13.5px; }
.lp-rc-row:last-child { border-bottom:none; font-size:15px; font-weight:800; margin-top:2px; }
.lp-rc-row .num { font-weight:600; }
.lp-rc-green { color:#2f8f6b; }

/* الختام */
.lp-close { padding-block:70px 40px; text-align:center; }
.lp-close .lp-h2 { margin-top:10px; }
.lp-price-card { background:transparent; border:2px solid #f7f0e1; border-radius:18px; max-width:520px; margin:26px auto 0; padding:22px; color:#f7f0e1; font-weight:700; font-size:16px; line-height:1.7; }
.lp-price-card .lp-btn { margin-top:16px; }
.lp-foot { text-align:center; color:#8fa0c0; font-size:12px; font-weight:700; padding-block:18px 26px; }

/* reduced motion — الحالة النهائية بدون حركة */
@media (prefers-reduced-motion: reduce) {
  .lp *, .lp *::before, .lp *::after { animation:none !important; transition:none !important; }
  .lp-qr-line { display:none; }
}
`;

/* ===== المشهد 1: الكشكول ===== */
function SceneNotebook() {
  return (
    <div className="lp-nb">
      <span className="lp-sticky lp-sticky-y" aria-hidden>مين دفع الشهر ده؟</span>
      <h4>كشكول الحضور · الخميس</h4>
      <div className="lp-nb-rows">
        <div><span className="lp-del">أحمد سمير ✓</span> أحمد سمير ✓؟؟</div>
        <div>مريم خالد</div>
        <div>يوسف هاني غايب؟</div>
        <div>نور محمود <span className="lp-del">200</span> 300؟</div>
        <div>عمر طارق — ؟</div>
        <div>سلمى أيمن 50 جنيه ناقصين</div>
      </div>
      <span className="lp-coffee" aria-hidden />
      <span className="lp-sticky lp-sticky-p" aria-hidden>ولي الأمر هيسأل عن الغياب</span>
    </div>
  );
}

/* ===== المشهد 2: شبكة القاعة ===== */
function SceneSeats() {
  return (
    <div className="lp-panel">
      <div className="lp-panel-head"><span>حصة الفيزياء · 3 ثانوي</span><span className="num">12:00</span></div>
      <div className="lp-grid" aria-hidden>
        {Array.from({ length: 50 }, (_, i) => <i key={i} style={{ "--i": i } as React.CSSProperties} />)}
      </div>
      <div className="lp-panel-foot"><span>كل طالب بيعدي كارته على الكاميرا</span><span className="num">48/50</span></div>
    </div>
  );
}

/* ===== المشهد 3: التحصيل ===== */
const PAYS = [
  { n: "أحمد سمير", d: "اشتراك شهر ديسمبر", a: "+300" },
  { n: "مريم خالد", d: "اشتراك شهر ديسمبر", a: "+300" },
  { n: "يوسف هاني", d: "متبقي من نوفمبر", a: "+150" },
  { n: "نور محمود", d: "اشتراك شهر ديسمبر", a: "+300" },
  { n: "سلمى أيمن", d: "متبقي 50 جنيه", a: "+50" },
];
function SceneCollection({ reduced }: { reduced: boolean }) {
  const [tick, setTick] = useState(reduced ? 8 : 0);
  useEffect(() => {
    if (reduced) return;
    const t = setInterval(() => setTick((s) => (s + 1) % 9), 1100);
    return () => clearInterval(t);
  }, [reduced]);
  const total = 12600 + tick * 350;
  return (
    <div className="lp-till">
      <small>تحصيل اليوم (ج.م)</small>
      <div className="lp-till-num num">{total.toLocaleString("en-US")}</div>
      {PAYS.map((p, i) => (
        <div className="lp-pay" key={p.n} style={{ "--i": i } as React.CSSProperties}>
          <span className="lp-ava" aria-hidden>{p.n.charAt(0)}</span>
          <span className="lp-pay-name"><b>{p.n}</b><span>{p.d}</span></span>
          <span className="lp-pay-amt">{p.a}</span>
        </div>
      ))}
    </div>
  );
}

/* ===== المشهد 4: واتساب ===== */
function SceneWhatsApp({ waStep, reduced }: { waStep: number; reduced: boolean }) {
  return (
    <div className="lp-phone">
      <div className="lp-chat">
        <div className="lp-chat-head">
          <span className="lp-chat-ava" aria-hidden><i /></span>
          <span>مركز الأستاذ محمود<small>النخبة سنتر</small></span>
        </div>
        <div className="lp-msgs">
          {(waStep >= 0 || reduced) && (
            <div className="lp-msg">
              <b>تقرير أحمد سمير · النهارده</b>
              <div>حضر حصة الفيزياء 4:02 م</div>
              <div>الواجب: اتسلم ✓</div>
              <div>درجة الكويز: 8 من 10</div>
              <div>المصاريف: مسددة لشهر ديسمبر</div>
              <time>9:00 م</time>
            </div>
          )}
          {(waStep >= 1 || reduced) && (
            <div className="lp-msg lp-msg-me">شكرًا يا أستاذ، كده مطمّن<time>9:06 م</time></div>
          )}
          {(waStep >= 2 || reduced) && (
            <div className="lp-msg">
              <b>تذكير بسيط</b>
              <div>حصة السبت الساعة 4 العصر، القاعة 2.</div>
              <time>9:06 م</time>
            </div>
          )}
          {waStep >= 3 && !reduced && (
            <div className="lp-msg lp-typing" aria-label="بيكتب الآن"><i /><i /><i /></div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ===== المشهد 5: فاتورة اليوم ===== */
function SceneReceipt() {
  return (
    <div className="lp-receipt">
      <h4>ملخص اليوم · تلقائي</h4>
      <small>النخبة سنتر · الخميس · أرقام توضيحية</small>
      <div className="lp-rc-row"><span>حضور</span><span className="num">48 / 52</span></div>
      <div className="lp-rc-row"><span>تحصيل</span><span className="num">15,400 EGP</span></div>
      <div className="lp-rc-row"><span>تقارير اتبعِتت لأولياء الأمور</span><span className="num">48</span></div>
      <div className="lp-rc-row"><span>ورق اتكتب بإيد</span><span className="num lp-rc-green">0</span></div>
    </div>
  );
}

/* ===== هيكل المشهد المشترك ===== */
function Scene({ id, s, clock, label, tag, tagRed, h2, text, quote, quoteGold, flip, reduced, waStep, children }: {
  id?: string; s: 1 | 2 | 3 | 4 | 5; clock: string; label: string; tag: string; tagRed?: boolean;
  h2: string; text: string; quote: string; quoteGold?: boolean; flip?: boolean; reduced: boolean; waStep?: number; children: React.ReactNode;
}) {
  return (
    <section className={`lp-scene lp-scene-s${s}`} id={id}>
      <div className={`lp-wrap lp-cols${flip ? " flip" : ""}`}>
        <div className="lp-scene-text">
          <div className="lp-clockrow">
            <span className="lp-clock">{clock}</span>
            <span className="lp-clocklabel"><span className="lp-sun" aria-hidden />{label}</span>
          </div>
          <span className={`lp-pill ${tagRed ? "lp-pill-red" : "lp-pill-green"}`}>{tag}</span>
          <h2 className="lp-h2">{h2}</h2>
          <p className={`lp-p${s >= 4 ? "" : ""}`} style={s >= 4 ? { color: "#c7d2e8" } : undefined}>{text}</p>
          <p className="lp-quote" style={quoteGold ? { color: "#e2c27a" } : undefined}>{quote}</p>
        </div>
        <div className="lp-viz">{children}</div>
      </div>
    </section>
  );
}

/* ===== الختام + الفوتر ===== */
function Closing() {
  return (
    <section className="lp-close">
      <div className="lp-wrap">
        <h3 className="lp-h2">السعر واضح من الأول</h3>
        <div className="lp-price-card">
          كلمنا على واتساب وهنقولك السعر المناسب لحجم سنترك.
          <div>
            <a className="lp-btn lp-btn-gold" href={waLink()} target="_blank" rel="noopener noreferrer"><IcChat c={NAVY} />كلمنا على واتساب</a>
          </div>
        </div>
        <div className="lp-foot">النخبة سنتر · جزء من منظومة النخبة</div>
      </div>
    </section>
  );
}

/* ===== الصفحة الكاملة ===== */
export function LandingPreview() {
  const [reduced, setReduced] = useState(false);
  const [waStep, setWaStep] = useState(WA_STEPS - 1);

  useEffect(() => {
    try { setReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch { /* ignore */ }
  }, []);

  /* لوب واتساب: رسالة كل 1.7 ثانية، السلسلة كلها لوب كل 11 ثانية */
  useEffect(() => {
    if (reduced) return;
    let start = Date.now();
    const t = setInterval(() => {
      const el = Date.now() - start;
      if (el >= WA_CYCLE_MS) { start = Date.now(); setWaStep(0); return; }
      setWaStep(Math.min(WA_STEPS - 1, Math.floor(el / WA_MSG_MS)));
    }, 240);
    return () => clearInterval(t);
  }, [reduced]);

  return (
    <div className="lp">
      <style dangerouslySetInnerHTML={{ __html: CSS + CSS2 }} />

      {/* A. توب بار */}
      <div className="lp-wrap">
        <div className="lp-top">
          <a className="lp-brand" href="/landing-preview" aria-label="النخبة سنتر — Alnokhba Management">
            <img src="/brand/alnokhba-mgmt-ar-stacked-light.svg" alt="النخبة سنتر — Alnokhba Management" />
          </a>
          <a className="lp-btn lp-btn-navy lp-topbtn" href={waLink()} target="_blank" rel="noopener noreferrer"><IcChat />كلمنا واتساب</a>
        </div>
      </div>

      {/* B. هيرو */}
      <Hero reduced={reduced} />

      {/* C. يعني إيه النخبة سنتر؟ */}
      <Explainer />

      {/* D. القصة — 5 مشاهد */}
      <Scene s={1} clock="07:30" label="صباحًا" tag="قبل" tagRed h2="الصبح: كشكول وورق وتخمين"
        text="الطلبة على الباب، والكشكول مفتوح على صفحة امبارح. مين دفع؟ مين غاب؟ وولي الأمر هيسأل."
        quote="أنا مدرس، مش محاسب." reduced={reduced} waStep={0}>
        <SceneNotebook />
      </Scene>
      <Scene s={2} clock="12:00" label="ظهرًا" tag="النخبة تدخل" flip h2="الظهر: كارت واحد على الكاميرا"
        text="كل طالب معاه كارت فيه QR. بيعدي، الحضور يتسجل، وعدد القاعة يتحدث لحظة بلحظة."
        quote="حتى الطالب اللي نسي كارته بيتدور عليه بالاسم." reduced={reduced} waStep={0}>
        <SceneSeats />
      </Scene>
      <Scene s={3} clock="16:00" label="عصرًا" tag="النخبة تدخل" h2="العصر: التحصيل بيعيد لوحده"
        text="كل جنيه اتدفع بيتسجل على اسم صاحبه. اللي عليه متبقي بيظهر، واللي دفع مفيش حد يسأله تاني."
        quote="آخر الشهر مفيش جرد." reduced={reduced} waStep={0}>
        <SceneCollection reduced={reduced} />
      </Scene>
      <Scene s={4} clock="21:00" label="مساءً" tag="النخبة تدخل" flip h2="بالليل: ولي الأمر عارف كل حاجة"
        text="تقرير الحضور والواجب والمصاريف بيوصله لكل ولي أمر على واتساب، من غير ما الأستاذ يكتب كلمة."
        quote="المكالمات ماتت. الشكر زاد." reduced={reduced} waStep={waStep}>
        <SceneWhatsApp waStep={waStep} reduced={reduced} />
      </Scene>
      <Scene s={5} id="demo" clock="22:30" label="ليلًا" tag="آخر اليوم" h2="وأستاذ محمود؟ نايم مرتاح."
        text="اليوم اتقفل لوحده. الأرقام جاهزة، والتقارير اتبعِتت، ومفيش ورقة."
        quote="عايز سنترك يبقى كده؟" quoteGold reduced={reduced} waStep={3}>
        <SceneReceipt />
        <div className="lp-cta" style={{ justifyContent: "center", marginTop: 18, flexWrap: "wrap" }}>
          <a className="lp-btn lp-btn-gold" href={waLink()} target="_blank" rel="noopener noreferrer">احجز ديمو على واتساب</a>
          <a className="lp-btn lp-btn-ghost-cream" href={waLink()} target="_blank" rel="noopener noreferrer"><IcChat />كلمنا</a>
        </div>
      </Scene>

      {/* E. الختام */}
      <Closing />
    </div>
  );
}
