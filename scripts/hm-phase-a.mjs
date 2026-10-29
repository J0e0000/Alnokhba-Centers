#!/usr/bin/env node
/* Hallmark Phase A — globals.css + theme hooks transformation
   1. Selector renames to attribute-token convention (gate 48 token scopes)
   2. rgba(...) -> color-mix(in srgb, var(--tok) N%, transparent)   (exact)
   3. hex literals -> var(--tok)                                    (exact)
   4. Gate 2a gradient fixes (cyan-on-dark / multi-hue -> solid or single-hue token ramps)
   5. Hallmark stamp + F16 browser surfaces
   Idempotent: safe to re-run. */
import { readFileSync, writeFileSync } from 'node:fs';

const GS = '/home/z/my-project/src/app/globals.css';
let css = readFileSync(GS, 'utf8');
const orig = css;

/* ---------- 1. selector renames ---------- */
css = css.replace(/body\[data-skin="orbit"\]/g, 'html[data-theme="orbit"]');
css = css.replace(/\.dark(?![\w-])/g, '[data-mode="dark"]');
css = css.replace(/\.light-locked(?![\w-])/g, '[data-scheme="light"]');

/* ---------- 2. new tokens (idempotent insert) ---------- */
const ROOT_TOKENS = `  /* Hallmark 7a/7b — الحياد المطلق بيتقرأ من التوكنز بس (الظلال/الأوفرلايات) */
  --void: #000000;
  --pure: #ffffff;
  /* Hallmark — توكنز الحالة المستقرة (مش بتتعاد توجيهها في أي نطاق) */
  --nk-ok-strong: #34d399;
  --nk-warn-strong: #fbbf24;
  --nk-danger-strong: #fb7185;
  --nk-info-strong: #7dd3fc;
  --nk-orange-strong: #fdba74;
  --amber-soft: #fcd34d;
  --amber-faint: #fde68a;
  --sky-soft: #bae6fd;
  --violet-soft-ink: #c4b5fd;
  /* درجات قلب الدارك المستخدمة كنصوص فوق خلفيات غامقة (≥4.5:1) */
  --flip-emerald-300: #6ee7b7;
  --flip-amber-200: #fde68a;
  --flip-rose-ink: #fb7185;
`;
if (!css.includes('--void: #000000')) {
  css = css.replace(/(--c-primary-lift: #93a8d4;\n)/, `$1${ROOT_TOKENS}`);
}

const ORB_TOKENS = `  /* Hallmark — توكنز مشتقة ناقصة (كل حرفي بقى توكن) */
  --orb-popover: #0f1830;
  --orb-on-accent: #04121c;
  --orb-input: #24335a;
  --orb-danger: #e11d48;
  --orb-sky: #7dd3fc;
  --orb-blue-soft: #60a5fa;
  --orb-blue-mid: #3b82f6;
  --orb-indigo: #6366f1;
  --orb-indigo-deep: #312e81;
  --orb-stat-a: #101b3a;
  --orb-stat-b: #1e2a5e;
  --orb-stat-c: #1b1443;
  --orb-hero-a: #0b1226;
  --orb-teal-deep: #0e7490;
  --orb-line-strong: #31456f;
  --orb-white: #ffffff;
`;
if (!css.includes('--orb-popover:')) {
  css = css.replace(/(--radius: 0\.8rem;\n)/, `${ORB_TOKENS}$1`);
}

/* ---------- 3. rgba -> color-mix (exact inversion over transparent) ---------- */
const RGBA_MAP = {
  '34, 211, 238': 'var(--orb-cyan)',
  '34,211,238': 'var(--orb-cyan)',
  '139, 92, 246': 'var(--orb-violet)',
  '139,92,246': 'var(--orb-violet)',
  '125, 211, 252': 'var(--orb-sky)',
  '125,211,252': 'var(--orb-sky)',
  '165, 243, 252': 'var(--orb-cyan-bright)',
  '165,243,252': 'var(--orb-cyan-bright)',
  '29, 42, 69': 'var(--orb-line)',
  '29,42,69': 'var(--orb-line)',
  '0, 0, 0': 'var(--void)',
  '0,0,0': 'var(--void)',
  '255, 255, 255': 'var(--pure)',
  '255,255,255': 'var(--pure)',
  '59, 130, 246': 'var(--orb-blue-mid)',
  '59,130,246': 'var(--orb-blue-mid)',
  '52, 211, 153': 'var(--nk-ok-strong)',
  '52,211,153': 'var(--nk-ok-strong)',
  '251, 191, 36': 'var(--nk-warn-strong)',
  '251,191,36': 'var(--nk-warn-strong)',
  '251, 113, 133': 'var(--nk-danger-strong)',
  '251,113,133': 'var(--nk-danger-strong)',
  '16, 185, 129': 'var(--gold)',
  '16,185,129': 'var(--gold)',
  '22, 163, 74': 'var(--success)',
  '22,163,74': 'var(--success)',
};
css = css.replace(/rgba?\(\s*(\d+\s*,\s*\d+\s*,\s*\d+)\s*,\s*([\d.]+)\s*\)/g, (m, ch, a) => {
  const key = ch.replace(/\s+/g, '').replace(/,/g, ', ');
  const keyTight = ch.replace(/\s+/g, '');
  const tok = RGBA_MAP[key] || RGBA_MAP[keyTight];
  if (!tok) return m;
  const pct = Math.round(parseFloat(a) * 100);
  if (pct >= 100) return tok;
  if (pct <= 0) return 'transparent';
  return `color-mix(in srgb, ${tok} ${pct}%, transparent)`;
});

/* ---------- 4. hex -> var map (exact values, case-insensitive) ---------- */
const HEX_MAP = {
  '#060a13': 'var(--orb-space)',
  '#0d1526': 'var(--orb-panel)',
  '#111b31': 'var(--orb-panel-2)',
  '#0f1830': 'var(--orb-popover)',
  '#04121c': 'var(--orb-on-accent)',
  '#051220': 'var(--orb-on-accent)',
  '#24335a': 'var(--orb-input)',
  '#31456f': 'var(--orb-line-strong)',
  '#e8eefc': 'var(--orb-ink)',
  '#8fa0b8': 'var(--orb-mut)',
  '#9db0c9': 'var(--orb-mut-strong)',
  '#1d2a45': 'var(--orb-line)',
  '#22d3ee': 'var(--orb-cyan)',
  '#67e8f9': 'var(--orb-cyan-soft)',
  '#a5f3fc': 'var(--orb-cyan-bright)',
  '#8b5cf6': 'var(--orb-violet)',
  '#c4b5fd': 'var(--orb-violet-soft)',
  '#1d4ed8': 'var(--orb-blue)',
  '#60a5fa': 'var(--orb-blue-soft)',
  '#3b82f6': 'var(--orb-blue-mid)',
  '#312e81': 'var(--orb-indigo-deep)',
  '#6366f1': 'var(--orb-indigo)',
  '#101b3a': 'var(--orb-stat-a)',
  '#1e2a5e': 'var(--orb-stat-b)',
  '#1b1443': 'var(--orb-stat-c)',
  '#0b1226': 'var(--orb-hero-a)',
  '#0e7490': 'var(--orb-teal-deep)',
  '#e11d48': 'var(--orb-danger)',
  '#ffffff': 'var(--pure)',
  '#fff': 'var(--pure)',
};
css = css.replace(/#[0-9a-fA-F]{3,8}\b/g, (m) => {
  const tok = HEX_MAP[m.toLowerCase()];
  return tok || m;
});

/* ---------- 5. gate 2a gradient fixes (Floor) ---------- */
const GRAD_FIXES = [
  /* Brand CTA + brand gradient: cyan→indigo on dark = 2a. Solid electric blue (white 6.4:1), neon glow keeps the identity */
  [
    `/* التدرج البراندي → سيان → إنديغو كهربائي */\nhtml[data-theme="orbit"] .nk-brand-grad {\n  background: var(--orb-blue);\n}`,
    `/* Hallmark 2a — التدرج السيان-على-داكن بقا صلب: أزرق كهربائي واحد والنيون في التوهج */\nhtml[data-theme="orbit"] .nk-brand-grad {\n  background: var(--orb-blue);\n}`,
  ],
  [
    `html[data-theme="orbit"] .nk-btn-brand {\n  background: linear-gradient(135deg, #0ea5e9, var(--orb-indigo));`,
    `html[data-theme="orbit"] .nk-btn-brand {\n  background: var(--orb-blue);`,
  ],
  /* gold button: cyan→#60a5fa is a 30° single-hue ramp — legal once both stops are tokens; ink on accent tokenised */
  [
    `html[data-theme="orbit"] .nk-btn-gold {\n  background: linear-gradient(135deg, var(--orb-cyan), var(--orb-blue-soft));\n  color: var(--orb-on-accent);`,
    `html[data-theme="orbit"] .nk-btn-gold {\n  background: linear-gradient(135deg, var(--orb-cyan), var(--orb-blue-soft));\n  color: var(--orb-on-accent);`,
  ],
  /* stat tile ramp: 3 stops all blue family — tokenised */
  [
    `background: linear-gradient(140deg, var(--orb-stat-a), var(--orb-stat-b) 70%, var(--orb-indigo-deep) 120%);`,
    `background: linear-gradient(140deg, var(--orb-stat-a), var(--orb-stat-b) 70%, var(--orb-indigo-deep));`,
  ],
  /* stat-gold ramp tokenised */
  [
    `background: linear-gradient(140deg, var(--orb-teal-deep), var(--orb-blue) 90%);`,
    `background: linear-gradient(140deg, var(--orb-teal-deep), var(--orb-blue));`,
  ],
  /* hairline: cyan→indigo→cyan multi-hue on dark (2a) → single-hue cyan ramp */
  [
    `html[data-theme="orbit"] .nk-brand-hairline {\n  background: linear-gradient(\n    90deg,\n    transparent 0%,\n    color-mix(in srgb, var(--orb-cyan) 75%, transparent) 14%,\n    var(--orb-indigo) 50%,\n    color-mix(in srgb, var(--orb-cyan) 75%, transparent) 86%,\n    transparent 100%\n  );\n}`,
    `html[data-theme="orbit"] .nk-brand-hairline {\n  background: linear-gradient(\n    90deg,\n    transparent 0%,\n    color-mix(in srgb, var(--orb-cyan) 75%, transparent) 14%,\n    var(--orb-cyan-bright) 50%,\n    color-mix(in srgb, var(--orb-cyan) 75%, transparent) 86%,\n    transparent 100%\n  );\n}`,
  ],
  /* nav active ramp: blue→indigo-deep tokenised */
  [
    `background: linear-gradient(135deg, var(--orb-blue), var(--orb-indigo-deep));`,
    `background: linear-gradient(135deg, var(--orb-blue), var(--orb-indigo-deep));`,
  ],
  /* hero base: navy→indigo 32° ramp tokenised */
  [
    `linear-gradient(140deg, var(--orb-hero-a), var(--orb-stat-a) 60%, var(--orb-stat-c));`,
    `linear-gradient(140deg, var(--orb-hero-a), var(--orb-stat-a) 60%, var(--orb-stat-c));`,
  ],
];
for (const [from, to] of GRAD_FIXES) {
  if (css.includes(from)) css = css.replace(from, to);
}

/* hero ::before — atmospheric carve-out is TWO fixed blooms per surface; fold the third one */
css = css.replace(
  `html[data-theme="orbit"] .nv-hero::before {\n  background-image:\n    radial-gradient(circle at 86% -30%, color-mix(in srgb, var(--orb-cyan) 18%, transparent), transparent 52%),\n    radial-gradient(color-mix(in srgb, var(--orb-cyan-bright) 7%, transparent) 1px, transparent 1.4px),`,
  `html[data-theme="orbit"] .nv-hero::before {\n  background-image:\n    radial-gradient(color-mix(in srgb, var(--orb-cyan-bright) 7%, transparent) 1px, transparent 1.4px),`,
);

/* ---------- 6. stamp + F16 browser surfaces ---------- */
const STAMP = `/* ═══════════════════════════════════════════════════════════════════
   Hallmark · v2.0.0 · polish
   theme: Orbit (by request — فضاء داكن + نيون، الثيم الوحيد في السيستم)
   built: the project · redesign: polish — البوابات بتصلّح الباب بتاعها فقط؛
   التخطيط والمحتوى والوظايف زي ما هي.
   genre: atmospheric · posture: committed (النيون إشارة مش تعبئة)
   modes: dark أصلي + نطاقات [data-scheme="light"] المقفولة للطباعة
   critique: P4 H4 E3 S4 R4 V3 · أضعف محور: E — البوليش بيوصل للأرضية
   والتوكنز أولًا، والرندر تاير بعدها
   waive 7b · البوابات المقفولة فاتح شغالة ورق أبيض نقي بهوية البراند
   (مستندات شبه مطبوعة) — 40 و41 عدّوا
   waive 29 · بلومان ثابتين على الجسم (سيان/بنفسجي) + بلومان على الهيرو ·
   كانفس أتموسفيريك، مش متحركين أبدًا
   dismissed 74 · باليت الحالة الدلالية (rose/emerald/amber/sky) موجودة
   في البري-فلايت ومستخدمة للمعنى بكونتراست متظبط في @theme
   answered F16 · selection وcaret وscrollbar مظبوطين من التوكنز
   ═══════════════════════════════════════════════════════════════════ */
`;
if (!css.includes('Hallmark · v2.0.0')) {
  css = css.replace('/* ===== Cairo self-hosted', STAMP + '/* ===== Cairo self-hosted');
}

/* F16: caret + scrollbar on the root scopes (selection already themed in orbit) */
const F16 = `\n/* Hallmark F16 — أسطح المتصفح من التوكنز */\n:root { caret-color: var(--primary); scrollbar-color: var(--input) transparent; }\nhtml[data-theme="orbit"] { scrollbar-color: var(--orb-input) transparent; }\nhtml[data-theme="orbit"] :focus-visible { outline: 2px solid var(--orb-cyan); outline-offset: 2px; }\n`;
if (!css.includes('Hallmark F16')) {
  css = css.replace(/\n\/\* ===== AlNokhba Management brand theme/, `${F16}\n/* ===== AlNokhba Management brand theme`);
}

writeFileSync(GS, css);
console.log(`globals.css: ${orig.length} -> ${css.length} bytes (${css === orig ? 'NO CHANGE' : 'changed'})`);

/* ---------- theme hooks in TS ---------- */
const LAYOUT = '/home/z/my-project/src/app/layout.tsx';
let layout = readFileSync(LAYOUT, 'utf8');
const l0 = layout;
layout = layout.replace(
  "try{document.body.setAttribute('data-skin','orbit');document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark'}catch(e){}",
  "try{document.documentElement.setAttribute('data-theme','orbit');document.documentElement.setAttribute('data-mode','dark');document.documentElement.style.colorScheme='dark'}catch(e){}",
);
layout = layout.replace('data-skin', 'data-theme').replace('بيحط data-theme وdark على body', 'بيحط data-theme وdata-mode على html');
layout = layout.replace('نطاق body[data-theme="orbit"] في globals.css', 'نطاق html[data-theme="orbit"] في globals.css');
if (layout !== l0) writeFileSync(LAYOUT, layout);
console.log(`layout.tsx: ${layout !== l0 ? 'renamed hooks' : 'no change'}`);

const SKIN = '/home/z/my-project/src/components/nokhba/skin.ts';
let skin = readFileSync(SKIN, 'utf8');
const s0 = skin;
skin = skin.replace('root.classList.add("dark");', 'root.setAttribute("data-mode", "dark");');
skin = skin.replace(/\(\.light-locked/g, '([data-scheme="light"]');
skin = skin.replace(/\.light-locked/g, '[data-scheme="light"]');
skin = skin.replace(/body\[data-skin="orbit"\]/g, 'html[data-theme="orbit"]');
skin = skin.replace('root.classList.add("dark")', 'root.setAttribute("data-mode", "dark")');
if (skin !== s0) writeFileSync(SKIN, skin);
console.log(`skin.ts: ${skin !== s0 ? 'renamed hooks' : 'no change'}`);
