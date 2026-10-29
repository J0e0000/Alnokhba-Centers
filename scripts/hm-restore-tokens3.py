#!/usr/bin/env python3
"""Restore self-referential token definitions (v3) — proper scope tracking."""
import re, subprocess

P = 'src/app/globals.css'
cur = open(P).read()
head = subprocess.run(['git', 'show', 'HEAD:src/app/globals.css'], capture_output=True, text=True, cwd='/home/z/my-project').stdout

SCOPES = [
    ('[data-mode="dark"][data-area="nkx"]', '.dark .nkx'),
    ('html[data-theme="orbit"] [data-area="nkx"]', 'body[data-skin="orbit"] .nkx'),
    ('html[data-theme="orbit"] [data-scheme="light"]', 'body[data-skin="orbit"] .light-locked'),
    ('html[data-theme="orbit"]', 'body[data-skin="orbit"]'),
    ('[data-scheme="light"]', '.light-locked'),
    ('[data-mode="dark"]', '.dark'),
    ('[data-area="nkx"]', '.nkx'),
    ('@theme inline', '@theme inline'),
    (':root', ':root'),
]

def block_bodies(css, selector):
    outs = []
    for m in re.finditer(r'(?m)^(?:' + re.escape(selector) + r')\s*\{', css):
        i = m.end() - 1
        depth = 0; j = i
        while j < len(css):
            if css[j] == '{': depth += 1
            elif css[j] == '}':
                depth -= 1
                if depth == 0: break
            j += 1
        outs.append(css[i+1:j])
    return outs

head_tokens = {}
for cur_sel, head_sel in SCOPES:
    vals = {}
    for body in block_bodies(head, head_sel):
        for m in re.finditer(r'--([\w-]+):\s*([^;]+);', body):
            # later blocks override earlier base blocks EXCEPT when the value would self-reference
            v = m.group(2).strip()
            if f'var(--{m.group(1)})' not in v:
                vals[m.group(1)] = v
            vals.setdefault(m.group(1), v)
    head_tokens[cur_sel] = vals

NEW = {
    'pure': '#ffffff', 'void': '#000000', 'shadow-ink': '#143159',
    'nk-ok-strong': '#34d399', 'nk-warn-strong': '#fbbf24', 'nk-danger-strong': '#fb7185',
    'nk-info-strong': '#7dd3fc', 'nk-orange-strong': '#fdba74',
    'amber-soft': '#fcd34d', 'amber-faint': '#fde68a', 'sky-soft': '#bae6fd',
    'violet-soft-ink': '#c4b5fd', 'flip-emerald-300': '#6ee7b7',
    'nkx-muted': '#eef1f5', 'nkx-input': '#d8dfe8',
    'subject-ink': '#10131a', 'subject-ink-dark': '#7b8ca2',
    'print-ink-mute': '#56677b', 'print-rule': '#dce3eb', 'print-wash': '#f7f9fc',
    'print-wash-2': '#edf1f6', 'print-rule-soft': '#e4eaf0', 'print-ghost': '#9aa7b5',
    'print-ink-2': '#444', 'flip-emerald-200': '#a7f3d0', 'flip-red-400': '#f87171',
    'ok-ink': '#2e7d5b', 'ok-solid': '#059669', 'amber-ink': '#b45309', 'info-solid': '#0369a1',
    'indigo-soft': '#a5b4fc', 'indigo-mid': '#818cf8', 'on-gold-ink': '#04241b',
    'success-ink-strong': '#065f46', 'badge-red-ink': '#b91c1c',
    'dark-wash-bg': '#0d1522', 'dark-wash-card': '#141e2e', 'dark-wash-ink': '#e8edf4',
    'dark-wash-mut': '#93a1b3', 'dark-wash-mut-strong': '#9aa8ba', 'dark-wash-line': '#24344a',
    'dark-wash-mut-2': '#1a2637', 'dark-wash-input': '#2c3d55', 'dark-wash-navy-soft': '#7e97b4',
    'dark-wash-sage': '#a8c8b4', 'dark-wash-sage-deep': '#c2dccd', 'dark-wash-ok': '#7fc9a6',
    'dark-warn-ink': '#e3b04b', 'dark-danger-ink': '#ef8b84', 'dark-info-ink': '#85b3e0',
    'dark-pending-ink': '#a5a5ef', 'dark-ok-wash': '#2e7d5b', 'dark-warn-wash': '#9a6b16',
    'dark-danger-wash': '#b4362f', 'dark-info-wash': '#33639d', 'dark-pending-wash': '#5252c7',
    'flip-emerald-300': '#6ee7b7', 'tour-ink': '#0f172a', 'deep-void': '#020c28',
    'shimmer-a': '#1a2436', 'shimmer-b': '#232f47', 'dark-card-2': '#1b2635',
    'indigo-ink': '#4338ca', 'sky-solid': '#0ea5e9', 'flip-teal-300': '#5eead4',
    'flip-blue-300': '#93c5fd', 'flip-blue-200': '#b7ccff', 'flip-blue-soft': '#9ec6f3',
    'flip-slate-400': '#94a3b8', 'flip-gray-400': '#9ca3af', 'flip-green-300': '#86efac',
    'flip-red-300': '#fca5a5', 'flip-rose-300': '#fda4af', 'amber-line-dark': '#92400e',
    'rose-line-dark': '#9f1239', 'dark-rose-line': '#862a44', 'dark-emerald-line': '#145c42',
    'dark-emerald-wash': '#04281d', 'dark-emerald-wash-2': '#052018', 'dark-amber-wash': '#211204',
    'dark-amber-wash-2': '#2a1707', 'dark-rose-wash': '#230a0e', 'dark-rose-wash-2': '#2c0d12',
    'dark-ok-soft': '#7fe0bd', 'badge-muted-bg': '#64748b', 'badge-muted-ink': '#cbd5e1',
    'badge-m-wash': '#eef2f6', 'scrollbar-ink': '#8fa3c8', 'scrollbar-ink-soft': '#c3cfe2',
    'print-rule-3': '#c9d2dc', 'error-wash': '#fff0f0', 'error-line': '#fecaca',
    'error-ink': '#a80d0d', 'success-wash': '#f0fdf4', 'success-line-soft': '#bbf7d0',
    'warning-wash': '#fffbea', 'warn-ink-strong': '#7c4a03', 'green-wash': '#ecfdf3',
    'green-wash-2': '#f6fef9', 'green-50': '#f0fdf4', 'ok-wash': '#dff0e6', 'red-wash': '#fff8f8',
    'orange-wash': '#fffcf7', 'gold-line-soft': '#f3d7a8', 'rose-solid': '#f43f5e',
    'amber-solid': '#f59e0b', 'orange-solid': '#f97316', 'paper-wash': '#f7fafc',
    'orb-popover': '#0f1830', 'orb-on-accent': '#04121c', 'orb-input': '#24335a',
    'orb-danger': '#e11d48', 'orb-sky': '#7dd3fc', 'orb-blue-soft': '#60a5fa',
    'orb-blue-mid': '#3b82f6', 'orb-indigo': '#6366f1', 'orb-indigo-deep': '#312e81',
    'orb-stat-a': '#101b3a', 'orb-stat-b': '#1e2a5e', 'orb-stat-c': '#1b1443',
    'orb-hero-a': '#0b1226', 'orb-teal-deep': '#0e7490', 'orb-line-strong': '#31456f',
    'orb-white': '#ffffff', 'orb-navy-deep': '#0a1226', 'orb-navy-soft': '#7f92b6',
    'paper-wash-2': '#f9fbfc', 'scan-veil': 'rgba(0, 0, 0, 0.45)',
    'scan-flash': 'rgba(52, 211, 153, 0.9)', 'scan-line-glow': 'rgba(255, 255, 255, 0.55)',
}

# build list of (start, end, scope) for top-level blocks by brace walk with selector capture
events = []  # (pos, kind, payload)
i, n = 0, len(cur)
sel_start = 0
stack = []  # (depth_at_open, scope)
pos = 0
while i < n:
    ch = cur[i]
    if ch == '{':
        sel = cur[sel_start:i].strip()
        # strip leading comment fragments: take text after last '*/'
        if '*/' in sel: sel = sel.split('*/')[-1].strip()
        marker = None
        if stack == []:  # top-level scope only
            for cur_sel, _ in SCOPES:
                if cur_sel in sel:
                    marker = cur_sel; break
        stack.append(marker)
        events.append((i, 'open', marker))
        sel_start = i + 1
    elif ch == '}':
        if stack: stack.pop()
        events.append((i, 'close', None))
        sel_start = i + 1
    elif ch == ';' and not stack:
        sel_start = i + 1
    i += 1

# simpler: recompute current scope per line using the events
# build scope ranges
ranges = []  # (start, end, scope)
open_pos = []
for pos, kind, marker in events:
    if kind == 'open':
        open_pos.append((pos, marker))
    else:
        if open_pos:
            s, m = open_pos.pop()
            if m: ranges.append((s, pos, m))

def scope_of(index):
    for s, e, m in ranges:
        if s <= index <= e: return m
    return None

lines = cur.split('\n')
offset = 0
fixed = 0; unresolved = []
out_lines = []
for line in lines:
    start = offset
    work = line
    for d in re.finditer(r'--([\w-]+):\s*([^;]+);', line):
        name, val = d.group(1), d.group(2).strip()
        if f'var(--{name})' in val:
            sc = scope_of(start + d.start())
            lit = head_tokens.get(sc, {}).get(name) or NEW.get(name)
            if lit:
                work = work.replace(f'--{name}: {val};', f'--{name}: {lit};', 1)
                fixed += 1
            else:
                unresolved.append((sc, name))
    out_lines.append(work)
    offset += len(line) + 1

open(P, 'w').write('\n'.join(out_lines))
print(f"restored {fixed}; unresolved: {unresolved[:10]} ({len(unresolved)})")
