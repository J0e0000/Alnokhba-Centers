#!/usr/bin/env node
/* Inventory of colour-literal declarations in globals.css OUTSIDE token-scope rules
   (token scope = :root / [data-mode=dark] / [data-scheme=light] / html[data-theme=orbit] blocks,
   approximated by tracking brace depth from those selector lines). */
import { readFileSync } from 'node:fs';
const css = readFileSync('/home/z/my-project/src/app/globals.css', 'utf8');
const lines = css.split('\n');
const TOKEN_START = /^:root\b|^\[data-mode="dark"\]|^\[data-scheme="light"\]|^html\[data-theme="orbit"\]|^@theme|^@font-face/;
// after rename: .dark -> [data-mode="dark"], .light-locked -> [data-scheme="light"], body[data-skin="orbit"] -> html[data-theme="orbit"]
const RENAMED = /^\[data-mode="dark"\]\s*\{|^\[data-scheme="light"\]\s*\{|^html\[data-theme="orbit"\]\s*\{/;
const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)/g;
let depth = 0, inToken = 0, cur = null;
const out = [];
for (let i = 0; i < lines.length; i++) {
  const L = lines[i];
  const open = (L.match(/{/g) || []).length, close = (L.match(/}/g) || []).length;
  const trimmed = L.trim();
  if (depth === 0 && (TOKEN_START.test(trimmed) || RENAMED.test(trimmed))) { inToken++; cur = trimmed; }
  else if (depth === 0 && open > 0 && trimmed && !trimmed.startsWith('/*') && !trimmed.startsWith('@') && !trimmed.startsWith('//')) { cur = trimmed; }
  if (depth > 0 || open > 0) {
    if (!(inToken > 0)) {
      const m = L.match(COLOR);
      if (m && !trimmed.startsWith('/*') && !trimmed.startsWith('*')) {
        out.push(`${i + 1}\t${(cur || '?').slice(0, 60)}\t${m.join(' ')}`);
      }
    }
  }
  depth += open - close;
  if (depth <= 0) { depth = 0; if (inToken > 0) inToken--; }
}
console.log(out.join('\n'));
console.error(`total literal-bearing lines outside token blocks: ${out.length}`);
