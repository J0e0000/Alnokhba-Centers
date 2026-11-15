#!/usr/bin/env python3
"""postfix-toc-report.py — معالجة لاحقة إلزامية حسب skills/docx/references/toc.md:
1) إزالة <w:pgNumType/> الفارغة من قسم الغطاء (بتلخبط WPS)
2) ترقيع instrText في الفوتر: PAGE bare → PAGE \\* ROMAN (قسم المقدمة) / PAGE \\* arabic (قسم المتن)
"""
import re
import shutil
import sys
import zipfile
from pathlib import Path

docx_path = Path(sys.argv[1])
tmp = docx_path.with_suffix(".tmp.docx")

with zipfile.ZipFile(docx_path, "r") as zin:
    names = zin.namelist()
    data = {n: zin.read(n) for n in names}

doc = data["word/document.xml"].decode("utf-8")

# 1) إزالة pgNumType الفارغة
doc = doc.replace("<w:pgNumType/>", "")

# 2) خريطة footerReference r:id → ملف الفوتر لكل قسم بحسب تنسيق ترقيمه
rels = data["word/_rels/document.xml.rels"].decode("utf-8")
rid_to_target = dict(re.findall(r'Id="([^"]+)"[^>]*Target="([^"]+)"', rels))

sect_prs = re.findall(r"<w:sectPr[ >].*?</w:sectPr>", doc, flags=re.S)
footer_fmt = {}  # filename → "ROMAN" | "arabic"
for sp in sect_prs:
    fmt_m = re.search(r'<w:pgNumType[^>]*w:fmt="([^"]+)"', sp)
    if not fmt_m:
        continue
    fmt = fmt_m.group(1)
    for rid in re.findall(r'<w:footerReference[^>]*r:id="([^"]+)"', sp):
        target = rid_to_target.get(rid, "")
        fname = "word/" + target.lstrip("/") if not target.startswith("word/") else target
        if fmt == "upperRoman":
            footer_fmt[fname] = "ROMAN"
        elif fmt in ("decimal", "lowerRoman", "arabic"):
            footer_fmt[fname] = "arabic" if fmt == "decimal" else fmt

patched = []
for fname, word_fmt in footer_fmt.items():
    if fname not in data:
        continue
    xml = data[fname].decode("utf-8")
    new_xml, n = re.subn(
        r"(<w:instrText[^>]*>)\s*PAGE\s*(</w:instrText>)",
        rf"\1 PAGE \\* {word_fmt} \\* MERGEFORMAT \2",
        xml,
    )
    if n:
        data[fname] = new_xml.encode("utf-8")
        patched.append(f"{fname} → {word_fmt} ({n})")

data["word/document.xml"] = doc.encode("utf-8")

with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
    for n in names:
        zout.writestr(n, data[n])
shutil.move(str(tmp), str(docx_path))
print("pgNumType الفارغة أُزالت ✓")
print("فوترات مرقعة:", "; ".join(patched) if patched else "لا يوجد")
