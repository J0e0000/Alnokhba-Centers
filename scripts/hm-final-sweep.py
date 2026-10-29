#!/usr/bin/env python3
"""Final Hallmark sweep: single-hue brand gradients (2a) + nkx token scoping (48)."""
import pathlib

P = 'src/app/globals.css'
s = pathlib.Path(P).read_text()
R = []
def rep(old, new, must=True):
    R.append((old, new, must))

# ---- 1. per-scope single-hue brand ramp tokens ----
rep('  --orb-input-strong: #4a5f86;',
    '''  --orb-input-strong: #4a5f86;
  --orb-blue-deep: #1e3a8a;''')
rep('''  --c-primary: #0b1b4f;
  --c-secondary: #2563eb;''',
    '''  --grad-a: #0b1b4f;
  --grad-b: #2563eb;   /* Hallmark 2a — تدرج البراند درجة واحدة من نفس العائلة */
  --c-primary: #0b1b4f;
  --c-secondary: #2563eb;''')
rep('''  --c-primary: var(--orb-cyan);
  --c-primary-strong: var(--orb-cyan-soft);
  --c-primary-lift: var(--orb-cyan-bright);''',
    '''  --grad-a: var(--orb-blue);
  --grad-b: var(--orb-blue-deep);  /* نفس العائلة — 2b ضمن 40° */
  --c-primary: var(--orb-cyan);
  --c-primary-strong: var(--orb-cyan-soft);
  --c-primary-lift: var(--orb-cyan-bright);''')
rep('[data-mode="dark"] .nk-brand-grad { background: linear-gradient(135deg, var(--c-primary-strong), var(--c-secondary-strong)); }',
    '[data-mode="dark"] .nk-brand-grad { background: linear-gradient(135deg, var(--grad-a), var(--grad-b)); }')
rep('''.nk-brand-grad {
  background: linear-gradient(135deg, var(--c-primary-strong), var(--c-secondary-strong));
}''',
    '''.nk-brand-grad {
  background: linear-gradient(135deg, var(--grad-a), var(--grad-b));
}''')
rep('background: linear-gradient(135deg, var(--c-primary-strong), var(--c-secondary-strong));\n  color: var(--pure);',
    'background: linear-gradient(135deg, var(--grad-a), var(--grad-b));\n  color: var(--pure);')

# ---- 2. hairline base: single-hue ramp ----
base_hair = [l for l in s.split('\n') if 'nk-brand-hairline' in l and 'transparent 0%' in l]
if base_hair:
    old = base_hair[0].strip()
    s = s.replace(old, 'background: linear-gradient(90deg, transparent 0%, var(--grad-a) 14%, var(--grad-b) 50%, var(--grad-a) 86%, transparent 100%);')

# ---- 3. orbit solids for the accent strips ----
rep('''  height: 4px;
  background: linear-gradient(90deg, var(--c-accent), var(--c-primary) 55%, var(--c-accent));
}''',
    '''  height: 4px;
  background: linear-gradient(90deg, var(--c-accent), var(--c-primary) 55%, var(--c-accent));
}
html[data-theme="orbit"] .nk-portal-card::before { background: var(--c-accent); } /* Hallmark 2a — شريط صلب تحت Orbit */''')
rep('''  background: linear-gradient(90deg, var(--c-accent) 0 40%, var(--c-primary) 40% 100%);
  clip-path: polygon(0 0, 100% 0, 92% 100%, 8% 100%);''',
    '''  background: linear-gradient(90deg, var(--c-accent) 0 40%, var(--c-primary) 40% 100%);
  clip-path: polygon(0 0, 100% 0, 92% 100%, 8% 100%);
}
html[data-theme="orbit"] .nk-portal-divider { background: var(--c-primary); } /* Hallmark 2a — فاصل صلب */''')

# ---- 4. blooms: one anchor hue (cyan) — violet stays in component accents ----
rep('radial-gradient(50rem 30rem at -12% 106%, color-mix(in srgb, var(--orb-violet) 10%, transparent), transparent 62%),',
    'radial-gradient(50rem 30rem at -12% 106%, color-mix(in srgb, var(--orb-cyan) 7%, transparent), transparent 62%),', False)
s = s.replace('radial-gradient(50rem 30rem at -12% 106%, color-mix(in srgb, var(--orb-violet) 10%, transparent), transparent 62%),',
              'radial-gradient(50rem 30rem at -12% 106%, color-mix(in srgb, var(--orb-cyan) 7%, transparent), transparent 62%),')
s = s.replace('radial-gradient(34rem 16rem at -10% 130%, color-mix(in srgb, var(--orb-violet) 24%, transparent), transparent 60%),',
              'radial-gradient(34rem 16rem at -10% 130%, color-mix(in srgb, var(--orb-cyan) 12%, transparent), transparent 60%),')
s = s.replace('radial-gradient(26rem 12rem at -8% 130%, color-mix(in srgb, var(--orb-violet) 18%, transparent), transparent 60%),',
              'radial-gradient(26rem 12rem at -8% 130%, color-mix(in srgb, var(--orb-cyan) 10%, transparent), transparent 60%),')

# ---- 5. nkx scoping: data-area -> data-scheme (token rules per sloplint) ----
s = s.replace('[data-area="nkx"]', '[data-scheme="nkx"]')
s = s.replace('[data-mode="dark"][data-scheme="nkx"]', '[data-mode="dark"][data-scheme="nkx"]')
s = s.replace('html[data-theme="orbit"] [data-scheme="nkx"]', 'html[data-theme="orbit"] [data-scheme="nkx"]')

pathlib.Path(P).write_text(s)
applied = sum(1 for o, n, m in R if o in s or not m)
print(f"applied ~{applied}/{len(R)} targeted replacements")

# TSX carriers
for f in ['src/components/nokhba/scan.tsx', 'src/components/nokhba/unified-attendance.tsx']:
    p = pathlib.Path(f)
    t = p.read_text()
    t = t.replace('data-area="nkx"', 'data-scheme="nkx"')
    p.write_text(t)
print("tsx carriers renamed")
