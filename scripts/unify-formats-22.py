#!/usr/bin/env python3
"""بند ٢٢ — توحيد صيغ الأرقام والتواريخ: استبدال toLocaleString("ar-EG") بالمساعدات الموحدة"""
import re, pathlib

ROOT = pathlib.Path("/home/z/my-project/src")

# الأنماط: (regex, replacement with \1 capture)
PATTERNS = [
    # (A) toLocaleTimeString("ar-EG", { hour..., minute... }) → formatTimeISO12(EXPR)
    (re.compile(r'new Date\(([^;]+?)\)\.toLocaleTimeString\("ar-EG",\s*\{\s*hour:\s*"2-digit",\s*minute:\s*"2-digit"(?:,\s*second:\s*"2-digit")?\s*\}\)'),
     r'formatTimeISO12(\1)'),
    # (B) dateStyle/timeStyle → formatDateTimeAR(EXPR)
    (re.compile(r'new Date\(([^;]+?)\)\.toLocaleString\("ar-EG",\s*\{\s*dateStyle:\s*"short",\s*timeStyle:\s*"short"\s*\}\)'),
     r'formatDateTimeAR(\1)'),
    # (C/D) day/month(/year) + hour/minute → formatDateTimeAR(EXPR)
    (re.compile(r'new Date\(([^;]+?)\)\.toLocaleString\("ar-EG",\s*\{\s*day:\s*"numeric",\s*month:\s*"(?:long|numeric)"(?:,\s*year:\s*"numeric")?,\s*hour:\s*"2-digit",\s*minute:\s*"2-digit"\s*\}\)'),
     r'formatDateTimeAR(\1)'),
    # (E1) toLocaleDateString("ar-EG") → formatDateOf(EXPR)
    (re.compile(r'new Date\(([^;]+?)\)\.toLocaleDateString\("ar-EG"(?:,\s*\{[^}]*\})?\)'),
     r'formatDateOf(\1)'),
    # (E2) bare toLocaleString("ar-EG") → formatDateOf(EXPR)
    (re.compile(r'new Date\(([^;]+?)\)\.toLocaleString\("ar-EG"\)'),
     r'formatDateOf(\1)'),
    # (F) money ar-EG → en-EG (أرقام لاتينية بفاصلة)
    (re.compile(r'\.toLocaleString\("ar-EG"'),
     r'.toLocaleString("en-EG"'),
]

changed = {}
for p in ROOT.rglob("*.ts*"):
    if "node_modules" in str(p): continue
    text = p.read_text()
    orig = text
    for rx, rep in PATTERNS:
        text = rx.sub(rep, text)
    if text != orig:
        p.write_text(text)
        changed[str(p)] = sum(1 for rx, rep in PATTERNS if rx.search(orig) and rx.sub(rep, orig) != orig)

for k in sorted(changed): print("CHANGED:", k)
print("total files:", len(changed))
