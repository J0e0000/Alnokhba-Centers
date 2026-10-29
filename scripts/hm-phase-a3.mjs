#!/usr/bin/env node
/* Hallmark Phase A-3 — final globals.css token pass */
import { readFileSync, writeFileSync } from 'node:fs';
const GS = '/home/z/my-project/src/app/globals.css';
let css = readFileSync(GS, 'utf8');
const orig = css;
const R = (from, to) => { if (css.includes(from)) css = css.replace(from, to); };

/* 1. stamp first line must start with the word Hallmark */
css = css.replace(/^\/\* ═+ *\n(\s*Hallmark)/m, '/* $1');

/* 2. kill leftovers */
function killBlock(marker) {
  const i = css.indexOf(marker);
  if (i < 0) return;
  let j = css.indexOf('{', i), depth = 0, k = j;
  for (; k < css.length; k++) {
    if (css[k] === '{') depth++;
    else if (css[k] === '}') { depth--; if (depth === 0) { k++; break; } }
  }
  css = css.slice(0, i) + css.slice(k);
}
killBlock('.nkops-tab-pill {');
killBlock('.nk-subject-text {');
killBlock('.nk-chip-subject {');

/* 3. root tokens for the long tail */
const TAIL = `  /* Hallmark — الذيل الطويل: كل قيمة حرفية بقت توكن */
  --tour-ink: #0f172a;
  --deep-void: #020c28;
  --shimmer-a: #1a2436;
  --shimmer-b: #232f47;
  --dark-card-2: #1b2635;
  --indigo-ink: #4338ca;
  --sky-solid: #0ea5e9;
  --flip-teal-300: #5eead4;
  --flip-blue-300: #93c5fd;
  --flip-blue-200: #b7ccff;
  --flip-blue-soft: #9ec6f3;
  --flip-slate-400: #94a3b8;
  --flip-gray-400: #9ca3af;
  --flip-green-300: #86efac;
  --flip-red-300: #fca5a5;
  --flip-rose-300: #fda4af;
  --amber-line-dark: #92400e;
  --rose-line-dark: #9f1239;
  --dark-rose-line: #862a44;
  --dark-emerald-line: #145c42;
  --dark-emerald-wash: #04281d;
  --dark-emerald-wash-2: #052018;
  --dark-amber-wash: #211204;
  --dark-amber-wash-2: #2a1707;
  --dark-rose-wash: #230a0e;
  --dark-rose-wash-2: #2c0d12;
  --dark-ok-soft: #7fe0bd;
  --badge-muted-bg: #64748b;
  --badge-muted-ink: #cbd5e1;
  --badge-m-wash: #eef2f6;
  --scrollbar-ink: #8fa3c8;
  --scrollbar-ink-soft: #c3cfe2;
  --print-rule-3: #c9d2dc;
  --error-wash: #fff0f0;
  --error-line: #fecaca;
  --error-ink: #a80d0d;
  --success-wash: #f0fdf4;
  --success-line-soft: #bbf7d0;
  --warning-wash: #fffbea;
  --warn-ink-strong: #7c4a03;
  --green-wash: #ecfdf3;
  --green-wash-2: #f6fef9;
  --green-50: #f0fdf4;
  --ok-wash: #dff0e6;
  --red-wash: #fff8f8;
  --orange-wash: #fffcf7;
  --gold-line-soft: #f3d7a8;
  --rose-solid: #f43f5e;
  --amber-solid: #f59e0b;
  --orange-solid: #f97316;
  --paper-wash: #f7fafc;
  --paper-wash-2: #f9fbfc;
`;
if (!css.includes('--tour-ink:')) R('  --on-gold-ink: #04241b;', `  --on-gold-ink: #04241b;\n${TAIL}`);

/* 4. rgba channel map */
css = css.replace(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/g, (m, r, g, b, a) => {
  const key = `${r},${g},${b}`;
  const tok = {
    '11,27,79': 'var(--navy)',
    '13,21,38': 'var(--orb-panel)',
    '15,118,110': 'var(--gold-deep)',
    '15,23,42': 'var(--tour-ink)',
    '2,12,40': 'var(--deep-void)',
    '24,36,54': 'var(--nkx-navy)',
    '46,125,91': 'var(--ok-ink)',
    '154,107,22': 'var(--dark-warn-wash)',
    '180,54,47': 'var(--dark-danger-wash)',
    '51,99,157': 'var(--dark-info-wash)',
    '82,82,199': 'var(--dark-pending-wash)',
    '168,200,180': 'var(--dark-wash-sage)',
    '129,140,248': 'var(--indigo-mid)',
  }[key];
  if (!tok) return m;
  const pct = Math.round(parseFloat(a) * 100);
  return pct >= 100 ? tok : `color-mix(in srgb, ${tok} ${pct}%, transparent)`;
});

/* 5. hex tail map */
const HEX3 = {
  '#0b1b4f': 'var(--navy)', '#0B1B4F': 'var(--navy)',
  '#10b981': 'var(--gold)', '#10B981': 'var(--gold)',
  '#0F766E': 'var(--gold-deep)',
  '#047857': 'var(--color-emerald-600)',
  '#101a30': 'var(--foreground)',
  '#4e5e76': 'var(--muted-foreground)',
  '#ecfdf5': 'var(--gold-50)',
};
const HEX4 = {
  '#04281d': 'var(--dark-emerald-wash)', '#052018': 'var(--dark-emerald-wash-2)',
  '#145c42': 'var(--dark-emerald-line)', '#211204': 'var(--dark-amber-wash)',
  '#2a1707': 'var(--dark-amber-wash-2)', '#230a0e': 'var(--dark-rose-wash)',
  '#2c0d12': 'var(--dark-rose-wash-2)', '#0ea5e9': 'var(--sky-solid)',
  '#1a2436': 'var(--shimmer-a)', '#232f47': 'var(--shimmer-b)',
  '#1b2635': 'var(--dark-card-2)', '#4338ca': 'var(--indigo-ink)',
  '#5eead4': 'var(--flip-teal-300)', '#64748b': 'var(--badge-muted-bg)',
  '#7c4a03': 'var(--warn-ink-strong)', '#7fe0bd': 'var(--dark-ok-soft)',
  '#862a44': 'var(--dark-rose-line)', '#86efac': 'var(--flip-green-300)',
  '#8fa3c8': 'var(--scrollbar-ink)', '#92400e': 'var(--amber-line-dark)',
  '#93c5fd': 'var(--flip-blue-300)', '#94a3b8': 'var(--flip-slate-400)',
  '#9ca3af': 'var(--flip-gray-400)', '#9ec6f3': 'var(--flip-blue-soft)',
  '#9f1239': 'var(--rose-line-dark)', '#a80d0d': 'var(--error-ink)',
  '#b7ccff': 'var(--flip-blue-200)', '#bbf7d0': 'var(--success-line-soft)',
  '#c3cfe2': 'var(--scrollbar-ink-soft)', '#c9d2dc': 'var(--print-rule-3)',
  '#cbd5e1': 'var(--badge-muted-ink)', '#dff0e6': 'var(--ok-wash)',
  '#ecfdf3': 'var(--green-wash)', '#eef2f6': 'var(--badge-m-wash)',
  '#f0fdf4': 'var(--success-wash)', '#f3d7a8': 'var(--gold-line-soft)',
  '#f43f5e': 'var(--rose-solid)', '#f59e0b': 'var(--amber-solid)',
  '#f6fef9': 'var(--green-wash-2)', '#f7fafc': 'var(--paper-wash)',
  '#f97316': 'var(--orange-solid)', '#f9fbfc': 'var(--paper-wash-2)',
  '#fca5a5': 'var(--flip-red-300)', '#fda4af': 'var(--flip-rose-300)',
  '#fecaca': 'var(--error-line)', '#fff0f0': 'var(--error-wash)',
  '#fff8f8': 'var(--red-wash)', '#fffbea': 'var(--warning-wash)',
  '#fffcf7': 'var(--orange-wash)', '#86efac': 'var(--flip-green-300)',
};
for (const [k, v] of Object.entries(HEX3)) css = css.split(k).join(v);
const keys4 = Object.keys(HEX4).sort((a, b) => b.length - a.length);
for (const k of keys4) css = css.split(k).join(HEX4[k]);

writeFileSync(GS, css);
console.log(`Phase A-3: ${orig.length} -> ${css.length} (${css === orig ? 'NO CHANGE' : 'changed'})`);
