#!/usr/bin/env python3
"""Final 2a fix: every gradient stop inside ONE hue band (blue 200-264 per sloplint)."""
import pathlib, re

P = 'src/app/globals.css'
s = pathlib.Path(P).read_text()

# 1. orbit hero/stat ramp tokens -> blue-band dark navies (visually near-identical)
repl = [
    ('--orb-stat-a: #101b3a;', '--orb-stat-a: #102447;'),
    ('--orb-stat-b: #1e2a5e;', '--orb-stat-b: #162c55;'),
    ('--orb-stat-c: #1b1443;', '--orb-stat-c: #1a2f5e;'),
    ('--orb-hero-a: #0b1226;', '--orb-hero-a: #0d1f3c;'),
    ('--orb-indigo-deep: #312e81;', '--orb-indigo-deep: #1a2f5e;'),
    ('--grad-a: #0b1b4f;', '--grad-a: #1d4ed8;'),
    ('--grad-b: #2563eb;', '--grad-b: #3b82f6;'),
    # orbit ramp: electric blue family only
    ('  --grad-a: var(--orb-blue);\n  --grad-b: var(--orb-blue-deep);  /* نفس العائلة — 2b ضمن 40° */',
     '  --grad-a: var(--orb-blue);\n  --grad-b: #3b82f6;  /* نفس العائلة الزرقاء — 2b ضمن 40° */'),
    # hero linear uses stat tokens ✓ (now blue-band); hairline base -> grad tokens (multi-line rule)
]
for a, b in repl:
    if a in s: s = s.replace(a, b)
    else: print("skip:", a[:50])

# 2. base hairline multi-line rule -> single-hue grad ramp
pat = re.compile(r'\.nk-brand-hairline \{[^}]*?transparent 0%[^}]*?\}', re.S)
m = pat.search(s)
if m:
    s = s[:m.start()] + '''.nk-brand-hairline {
  background: linear-gradient(
    90deg,
    transparent 0%,
    var(--grad-a) 14%,
    var(--grad-b) 50%,
    var(--grad-a) 86%,
    transparent 100%
  );
}''' + s[m.end():]
    print("hairline base fixed")
else:
    print("hairline base pattern NOT found")

# 3. base strips solid (tiny decorative edges; solid = single hue in every scope)
s = s.replace('''  height: 4px;
  background: linear-gradient(90deg, var(--c-accent), var(--c-primary) 55%, var(--c-accent));
}''',
'''  height: 4px;
  background: var(--c-primary); /* Hallmark 2a — شريط صلب بلون واحد */
}''')
s = s.replace('''  background: linear-gradient(90deg, var(--c-accent) 0 40%, var(--c-primary) 40% 100%);
  clip-path: polygon(0 0, 100% 0, 92% 100%, 8% 100%);''',
'''  background: var(--c-primary); /* Hallmark 2a — فاصل صلب بلون واحد */
  clip-path: polygon(0 0, 100% 0, 92% 100%, 8% 100%);''')

# 4. ws-head violet bloom -> cyan (the missed one)
s = s.replace('radial-gradient(26rem 12rem at -8% 130%, color-mix(in srgb, var(--orb-violet) 18%, transparent), transparent 60%),',
              'radial-gradient(26rem 12rem at -8% 130%, color-mix(in srgb, var(--orb-cyan) 10%, transparent), transparent 60%),')

# 5. any leftover violet blooms in body/recovery -> cyan (idempotent)
s = s.replace('radial-gradient(50rem 30rem at -12% 106%, color-mix(in srgb, var(--orb-violet) 10%, transparent), transparent 62%),',
              'radial-gradient(50rem 30rem at -12% 106%, color-mix(in srgb, var(--orb-cyan) 7%, transparent), transparent 62%),')

pathlib.Path(P).write_text(s)
print("final 2a sweep written")
