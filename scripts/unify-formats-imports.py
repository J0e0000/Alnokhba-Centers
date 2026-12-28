#!/usr/bin/env python3
"""بند ٢٢ — إضافة الاستيرادات الناقصة للملفات اللي استخدمت المساعدات الجديدة"""
import re, pathlib

ROOT = pathlib.Path("/home/z/my-project/src")
HELPERS = {"formatTimeISO12", "formatDateTimeAR", "formatDateOf"}
CLIENT_LIB = "./lib"   # الملفات جوه src/components
SERVER_LIB = "@/lib/normalize"

changed = []
for p in list(ROOT.rglob("*.tsx")) + list(ROOT.rglob("*.ts")):
    if "node_modules" in str(p): continue
    text = p.read_text()
    used = {h for h in HELPERS if re.search(rf'\b{h}\(', text)}
    if not used: continue
    missing = {h for h in used if not re.search(rf'import[^;]*\b{h}\b', text) and not re.search(rf'export\s*\{{[^}}]*\b{h}\b', text)}
    if not missing: continue
    is_client = "/components/" in str(p)
    lib = CLIENT_LIB if is_client else SERVER_LIB
    # لو فيه سطر استيراد من "./lib" أو "@/lib/normalize" موجود أصلًا نمدّده
    import_rx = re.compile(r'import\s*\{([^}]+)\}\s*from\s*"' + re.escape(lib) + '";')
    m = import_rx.search(text)
    if m and (lib == "./lib" or "/lib/normalize" in m.group(0)):
        names = m.group(1)
        add = ", ".join(sorted(missing))
        if add not in names:
            text = import_rx.sub(lambda mm: 'import {' + mm.group(1).rstrip().rstrip(',') + ', ' + add + ' } from "' + lib + '";', text, count=1)
    else:
        add = ", ".join(sorted(missing))
        # نحط الاستيراد بعد أول سطر استيراد
        first_import = re.search(r'^import .*?;\s*$', text, re.M)
        stmt = f'import {{ {add} }} from "{lib}";'
        if first_import:
            text = text[:first_import.end()] + "\n" + stmt + text[first_import.end():]
        else:
            text = stmt + "\n" + text
    p.write_text(text)
    changed.append((str(p), sorted(missing)))

for k, miss in changed: print("IMPORTS:", k, "→", miss)
print("total:", len(changed))
