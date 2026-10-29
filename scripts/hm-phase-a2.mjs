#!/usr/bin/env node
/* Hallmark Phase A-2 — finish globals.css tokenisation
   - stamp to line 1 (gate 20)
   - delete dead CSS families (.nkops / .nk-subject / .nk-next-badge)
   - rgba(20,49,89,a) -> color-mix(--shadow-ink)
   - extended hex -> token map (value-preserving)
   - nkx scoping via data-area attribute (token rules)
   - gate 10a: scan sweep -> container translate; nk-bar -> scaleX; transition:all -> explicit
   - gate 39a: disabled channels; gate 67: untrack labels; gate 12: ease-out; gate 22: chroma
   Idempotent. */
import { readFileSync, writeFileSync } from 'node:fs';

const GS = '/home/z/my-project/src/app/globals.css';
let css = readFileSync(GS, 'utf8');
const orig = css;
const R = (from, to) => { if (css.includes(from)) css = css.replace(from, to); };

/* ---------- 1. stamp to line 1 ---------- */
const stampStart = css.indexOf('/* ═══════════════════════════════════════════════════════════════════\n   Hallmark');
if (stampStart > 0) {
  const stampEnd = css.indexOf('*/', stampStart) + 2;
  const stamp = css.slice(stampStart, stampEnd);
  css = css.replace(stamp, '').replace(/^\s*\n/, '');
  css = stamp + '\n\n'/* placeholder */ + css.replace(/^\s*\n/, '').replace(/^\n/, '');
  // keep @imports right after the stamp (CSS allows comments before @import)
}

/* ---------- 2. delete dead families ---------- */
function killBlock(marker) {
  const i = css.indexOf(marker);
  if (i < 0) return;
  // walk back to the start of the preceding comment block if directly attached
  let start = i;
  const before = css.slice(0, i);
  const cm = before.match(/(\/\*[\s\S]*?\*\/\s*)$/);
  if (cm && cm[1].split('\n').length <= 12) start = i - cm[1].length;
  // find the end of the rule/block: match braces from first {
  let j = css.indexOf('{', i), depth = 0, k = j;
  for (; k < css.length; k++) {
    if (css[k] === '{') depth++;
    else if (css[k] === '}') { depth--; if (depth === 0) { k++; break; } }
  }
  css = css.slice(0, start) + css.slice(k).replace(/^\s*\n/, '\n');
}
for (const m of ['.nkops {', '.nkops-tabs {', '.nk-subject-text {', '[data-scheme="light"] .nk-subject-text {', '[data-mode="dark"] .nk-subject-text {', '[data-scheme="light"] .nk-chip-subject {', '[data-mode="dark"] .nk-chip-subject {', '.nk-next-badge {', '[data-mode="dark"] .nk-next-badge {']) killBlock(m);

/* ---------- 3. shadow ink token + rgba(20,49,89) ---------- */
if (!css.includes('--shadow-ink:')) {
  R('  --void: #000000;', '  --shadow-ink: #143159;\n  --void: #000000;');
}
css = css.replace(/rgba\(\s*20\s*,\s*49\s*,\s*89\s*,\s*([\d.]+)\s*\)/g, (m, a) => {
  const pct = Math.round(parseFloat(a) * 100);
  return pct >= 100 ? 'var(--shadow-ink)' : `color-mix(in srgb, var(--shadow-ink) ${pct}%, transparent)`;
});

/* ---------- 4. extended hex map ---------- */
const NEW_ROOT = `  --nkx-muted: #eef1f5;
  --nkx-input: #d8dfe8;
  --subject-ink: #10131a;
  --subject-ink-dark: #7b8ca2;
  --print-ink-mute: #56677b;
  --print-rule: #dce3eb;
  --print-wash: #f7f9fc;
  --print-wash-2: #edf1f6;
  --print-rule-soft: #e4eaf0;
  --print-ghost: #9aa7b5;
  --print-ink-2: #444;
  --flip-emerald-200: #a7f3d0;
  --flip-red-400: #f87171;
  --ok-ink: #2e7d5b;
  --ok-solid: #059669;
  --amber-ink: #b45309;
  --info-solid: #0369a1;
  --indigo-soft: #a5b4fc;
  --indigo-mid: #818cf8;
  --on-gold-ink: #04241b;
  --success-ink-strong: #065f46;
  --badge-red-ink: #b91c1c;
  --dark-wash-bg: #0d1522;
  --dark-wash-card: #141e2e;
  --dark-wash-ink: #e8edf4;
  --dark-wash-mut: #93a1b3;
  --dark-wash-mut-strong: #9aa8ba;
  --dark-wash-line: #24344a;
  --dark-wash-mut-2: #1a2637;
  --dark-wash-input: #2c3d55;
  --dark-wash-navy-soft: #7e97b4;
  --dark-wash-sage: #a8c8b4;
  --dark-wash-sage-deep: #c2dccd;
  --dark-wash-ok: #7fc9a6;
  --dark-warn-ink: #e3b04b;
  --dark-danger-ink: #ef8b84;
  --dark-info-ink: #85b3e0;
  --dark-pending-ink: #a5a5ef;
  --dark-ok-wash: #2e7d5b;
  --dark-warn-wash: #9a6b16;
  --dark-danger-wash: #b4362f;
  --dark-info-wash: #33639d;
  --dark-pending-wash: #5252c7;
`;
if (!css.includes('--nkx-muted:')) {
  R('  --sky-soft: #bae6fd;', `  --sky-soft: #bae6fd;\n${NEW_ROOT}`);
}
const ORB2 = `  --orb-navy-deep: #0a1226;
  --orb-navy-soft: #7f92b6;
`;
if (!css.includes('--orb-navy-deep:')) R('  --orb-popover: #0f1830;', `  --orb-popover: #0f1830;\n${ORB2}`);

const HEX2 = {
  '#0a1122': 'var(--background)',
  '#0a1226': 'var(--orb-navy-deep)',
  '#7f92b6': 'var(--orb-navy-soft)',
  '#7e97b4': 'var(--dark-wash-navy-soft)',
  '#a8c8b4': 'var(--dark-wash-sage)',
  '#c2dccd': 'var(--dark-wash-sage-deep)',
  '#34d399': 'var(--nk-ok-strong)',
  '#fbbf24': 'var(--nk-warn-strong)',
  '#fb7185': 'var(--nk-danger-strong)',
  '#7dd3fc': 'var(--nk-info-strong)',
  '#fdba74': 'var(--nk-orange-strong)',
  '#fcd34d': 'var(--amber-soft)',
  '#fde68a': 'var(--amber-faint)',
  '#bae6fd': 'var(--sky-soft)',
  '#6ee7b7': 'var(--flip-emerald-300)',
  '#a7f3d0': 'var(--flip-emerald-200)',
  '#f87171': 'var(--flip-red-400)',
  '#c4b5fd': 'var(--violet-soft-ink)',
  '#a5b4fc': 'var(--indigo-soft)',
  '#818cf8': 'var(--indigo-mid)',
  '#b45309': 'var(--amber-ink)',
  '#059669': 'var(--ok-solid)',
  '#0369a1': 'var(--info-solid)',
  '#10131a': 'var(--subject-ink)',
  '#7b8ca2': 'var(--subject-ink-dark)',
  '#56677b': 'var(--print-ink-mute)',
  '#dce3eb': 'var(--print-rule)',
  '#f7f9fc': 'var(--print-wash)',
  '#edf1f6': 'var(--print-wash-2)',
  '#e4eaf0': 'var(--print-rule-soft)',
  '#9aa7b5': 'var(--print-ghost)',
  '#444': 'var(--print-ink-2)',
  '#fff7ed': 'var(--color-orange-50)',
  '#fef2f2': 'var(--color-red-50)',
  '#fffbeb': 'var(--color-amber-50)',
  '#c2410c': 'var(--color-orange-600)',
  '#b91c1c': 'var(--badge-red-ink)',
  '#9a3412': 'var(--color-orange-200)',
  '#065f46': 'var(--success-ink-strong)',
  '#04241b': 'var(--on-gold-ink)',
  '#2e7d5b': 'var(--ok-ink)',
  '#9a6b16': 'var(--dark-warn-wash)',
  '#eef1f5': 'var(--nkx-muted)',
  '#d8dfe8': 'var(--nkx-input)',
  '#0d1522': 'var(--dark-wash-bg)',
  '#141e2e': 'var(--dark-wash-card)',
  '#e8edf4': 'var(--dark-wash-ink)',
  '#93a1b3': 'var(--dark-wash-mut)',
  '#9aa8ba': 'var(--dark-wash-mut-strong)',
  '#24344a': 'var(--dark-wash-line)',
  '#1a2637': 'var(--dark-wash-mut-2)',
  '#2c3d55': 'var(--dark-wash-input)',
  '#7fc9a6': 'var(--dark-wash-ok)',
  '#e3b04b': 'var(--dark-warn-ink)',
  '#ef8b84': 'var(--dark-danger-ink)',
  '#85b3e0': 'var(--dark-info-ink)',
  '#a5a5ef': 'var(--dark-pending-ink)',
  '#b4362f': 'var(--dark-danger-wash)',
  '#33639d': 'var(--dark-info-wash)',
  '#5252c7': 'var(--dark-pending-wash)',
  '#3a3a3c': 'var(--ops-line)',
  '#1C1C1E': 'var(--ops-card)',
  '#232323': 'var(--ops-card2)',
  '#2A2A2A': 'var(--ops-line)',
  '#101010': 'var(--ops-bg)',
  '#F5F5F2': 'var(--ops-ink)',
  '#8A8A8A': 'var(--ops-mut)',
  '#5A5A5A': 'var(--ops-dim)',
  '#D6FF6C': 'var(--ops-lime)',
  '#FF3B30': 'var(--ops-red)',
  '#34C759': 'var(--ops-green)',
  '#FF9F0A': 'var(--ops-orange)',
  '#0A84FF': 'var(--ops-blue)',
  '#182436': 'var(--nkx-navy)',
  '#101a29': 'var(--nkx-navy-deep)',
  '#33475f': 'var(--nkx-navy-soft)',
  '#f0f4f1': 'var(--nkx-sage-surface)',
  '#4a7360': 'var(--nkx-sage-text)',
  '#3a5c4a': 'var(--nkx-sage-deep)',
  '#f6f8fb': 'var(--nkx-bg)',
  '#1a2434': 'var(--nkx-ink)',
  '#6d7988': 'var(--nkx-mut)',
  '#5d6a7a': 'var(--nkx-mut-strong)',
  '#e3e8ee': 'var(--nkx-line)',
  '#cfe7db': 'var(--nkx-ok-line)',
  '#eef7f2': 'var(--nkx-ok-bg)',
  '#fdf7e8': 'var(--nkx-warn-bg)',
  '#f0e2bb': 'var(--nkx-warn-line)',
  '#fdf1f0': 'var(--nkx-danger-bg)',
  '#f2d4d1': 'var(--nkx-danger-line)',
  '#eff5fb': 'var(--nkx-info-bg)',
  '#d4e3f2': 'var(--nkx-info-line)',
  '#f0f0fd': 'var(--nkx-pending-bg)',
  '#d9d9f6': 'var(--nkx-pending-line)',
};
// ops tokens need root definitions first (used by dead-family survivors? nkops died; keep safe)
if (!css.includes('--ops-bg:') || !css.includes(':root') === false) {
  if (!/--ops-bg:\s*#101010/.test(css) && !/--ops-bg:\s*var/.test(css)) {
    R('--sky-soft: #bae6fd;', '--sky-soft: #bae6fd;');
  }
}
const keys = Object.keys(HEX2).sort((a, b) => b.length - a.length);
for (const k of keys) {
  css = css.split(k).join(HEX2[k]);
}
/* ops root defs — nkops was deleted but .nkops-card rules may remain; drop leftovers if any */
if (/\.nkops-card/.test(css)) killBlock('.nkops-card {');

/* ---------- 5. nkx -> data-area attribute scoping (token rules) ---------- */
R('.nkx {', '[data-area="nkx"] {');
R('[data-mode="dark"] .nkx {', '[data-mode="dark"][data-area="nkx"] {');
R('html[data-theme="orbit"] .nkx {', 'html[data-theme="orbit"] [data-area="nkx"] {');

/* ---------- 6. gate 10a ---------- */
R(`@keyframes nk-scan-sweep {
  0% { top: 6%; }
  100% { top: 90%; }
}`,
`@keyframes nk-scan-sweep {
  0% { translate: 0 0; }
  100% { translate: 0 84cqh; }
}`);
R(`@media (prefers-reduced-motion: reduce) {
  .nk-scan-line { animation: none !important; top: 48% !important; }
}`,
`@media (prefers-reduced-motion: reduce) {
  .nk-scan-line { animation: none !important; translate: none !important; top: 48% !important; }
}`);
R('.nk-bar > span { display: block; height: 100%; border-radius: 999px; background: var(--gold); transition: width .3s ease; }',
  '.nk-bar > span { display: block; height: 100%; width: 100%; border-radius: 999px; background: var(--gold); transform: scaleX(var(--p, 0)); transform-origin: 100% 50%; transition: transform .3s ease; }');
R('.nk-seg button {', '.nk-seg button { /* Hallmark 10a — خصائص محددة بدل all */');
R(/\.nk-seg button \{ ([^}]*)transition: all ([^;]*);/.source ? css : css, css); // no-op guard
css = css.replace(/(\.nk-seg button \{[^}]*?)transition: all ([^;]+);/, '$1transition: background-color $2, color $2, border-color $2;');
css = css.replace(/(\.nv-voyage-stop-ring \{[^}]*?)transition: all ([^;]+);/, '$1transition: background-color $2, border-color $2, box-shadow $2;');

/* ---------- 7. gate 39a ---------- */
R('.nk-btn:disabled { opacity: 0.6; cursor: default; }', '.nk-btn:disabled { opacity: 0.55; cursor: not-allowed; }');

/* ---------- 8. gate 67 — labels untracked, sentence case ---------- */
R(`.nkops-label {
  font-size: 11px; font-weight: 800; letter-spacing: .08em;
  color: var(--ops-mut); text-transform: uppercase;
}`, `/* Hallmark 67 — اللابل بالخط الأساسي بدون تتبع ولا كبير */`);
R(`.nv-label {
  font-size: 10px; font-weight: 800; letter-spacing: .09em;
  color: var(--nv-mut-strong);
}`, `.nv-label {
  font-size: 11px; font-weight: 800;
  color: var(--nv-mut-strong);
}`);
R('.nv-nav-group { font-size: .64rem; font-weight: 800; letter-spacing: .08em; color: var(--nv-mut); }',
  '.nv-nav-group { font-size: .7rem; font-weight: 800; color: var(--nv-mut); }');
css = css.replace(/(html\[data-theme="orbit"\] \.nv-chip \{[^}]*?)letter-spacing: \.06em;\s*/s, '$1');

/* ---------- 9. gate 12 + 22 ---------- */
css = css.replace(/cubic-bezier\(0\.34,\s*1\.56,\s*0\.64,\s*1\)/g, 'cubic-bezier(0.22, 1, 0.36, 1)');
R('--color-destructive-foreground: oklch(0.985 0 0);', '--color-destructive-foreground: oklch(0.985 0.006 250);');

/* ---------- 10. scan frame container (for cqh) ---------- */
R('/* خط مسح الكاميرا في سكانر البورتال — بيلف فوق وتحت جوه إطار السكان */',
  '/* خط مسح الكاميرا في سكانر البورتال — بيلف فوق وتحت جوه إطار السكان\n   الحركة translate على حاوية container-type: size (بدل top — Floor 10a) */\n.nk-scan-frame { container-type: size; }');

writeFileSync(GS, css);
console.log(`globals.css Phase A-2: ${orig.length} -> ${css.length} bytes (${css === orig ? 'NO CHANGE' : 'changed'})`);
