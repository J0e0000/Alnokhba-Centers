#!/usr/bin/env python3
"""معالجة ما بعد التوليد: تبديل حقل PAGE في كل فوتر حسب تنسيق مقطعه (روماني/عربي)
+ إزالة <w:pgNumType/> الفارغة من مقطع الغلاف — وفق مرجع toc.md (توافق WPS)."""
import re, sys, zipfile, shutil, os

path = sys.argv[1]
tmp = path + ".tmp"
shutil.copy(path, tmp)

with zipfile.ZipFile(tmp, "r") as z:
    names = z.namelist()
    doc = z.read("word/document.xml").decode("utf-8")
    rels = z.read("word/_rels/document.xml.rels").decode("utf-8")
    files = {n: z.read(n) for n in names}

# 1) إزالة pgNumType الفارغة (الغلاف)
doc = re.sub(r"<w:pgNumType/>", "", doc)

# 2) خريطة rel id → ملف الفوتر
rel_map = dict(re.findall(r'<Relationship[^>]*Id="([^"]+)"[^>]*Target="(footer\d+\.xml)"', rels))

# 3) لكل مقطع: تنسيق الأرقام + معرفات الفوتر المرجعية
sect_fmt_footer = []  # (fmt, footer_file)
for sect in re.findall(r"<w:sectPr[^>]*>.*?</w:sectPr>", doc, re.S):
    m_fmt = re.search(r'<w:pgNumType[^>]*w:fmt="([^"]+)"', sect)
    fmt = m_fmt.group(1) if m_fmt else None
    for rid in re.findall(r'<w:footerReference[^>]*r:id="([^"]+)"', sect):
        f = rel_map.get(rid)
        if f:
            sect_fmt_footer.append((fmt, "word/" + f))

# 4) ترقيع كل فوتر: حقل PAGE بدون مبدّل تنسيق → أضف المبدّل المناسب
patched = []
for fmt, fname in sect_fmt_footer:
    if fname not in files:
        continue
    xml = files[fname].decode("utf-8")
    switch = "ROMAN" if fmt == "upperRoman" else "arabic"
    new_xml, n = re.subn(
        r"(<w:instrText[^>]*>)\s*PAGE\s*(</w:instrText>)",
        rf"\1 PAGE \\* {switch} \\* MERGEFORMAT \2",
        xml,
    )
    if n:
        files[fname] = new_xml.encode("utf-8")
        patched.append((fname, switch, n))

with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
    for n, data in files.items():
        z.writestr(n, data)
os.remove(tmp)
print("patched footers:", patched or "none")
print("pgNumType-empty removed OK")
