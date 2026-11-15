# postprocess_docx.py — تعديلات توافق WPS/Word بعد التوليد
# 1) إزالة <w:pgNumType/> الفارغة من قسم الغلاف
# 2) حقن مفتاح التنسيق في حقول أرقام الصفحات:
#    أول footer مرجعي في ترتيب الأقسام → ROMAN، والثاني → arabic
import re, sys, shutil, zipfile, os

path = sys.argv[1]
tmp = path + ".tmp"

with zipfile.ZipFile(path, "r") as zin:
    names = zin.namelist()
    data = {n: zin.read(n) for n in names}

doc = data["word/document.xml"].decode("utf-8")
doc = doc.replace("<w:pgNumType/>", "")

# ترتيب footerReference الافتراضية حسب ظهورها في الأقسام
refs = re.findall(r'<w:footerReference w:type="default" r:id="(rId\d+)"', doc)
rels = data["word/_rels/document.xml.rels"].decode("utf-8")
rid2target = dict(re.findall(r'Id="(rId\d+)"[^>]*Target="([^"]+)"', rels))

seen = []
for rid in refs:
    t = rid2target.get(rid, "")
    t = t if t.startswith("footer") else os.path.basename(t)
    if t and t not in seen:
        seen.append(t)

fmt_map = {}
if len(seen) >= 1:
    fmt_map["word/" + seen[0]] = r"PAGE \* ROMAN \* MERGEFORMAT"
if len(seen) >= 2:
    fmt_map["word/" + seen[1]] = r"PAGE \* arabic \* MERGEFORMAT"

for fname, switch in fmt_map.items():
    if fname not in data:
        print(f"WARN missing {fname}")
        continue
    xml = data[fname].decode("utf-8")
    new_xml, n = re.subn(
        r'(<w:instrText[^>]*>)\s*PAGE\s*(</w:instrText>)',
        lambda m: m.group(1) + " " + switch + " " + m.group(2),
        xml,
    )
    data[fname] = new_xml.encode("utf-8")
    print(f"{fname}: patched {n} PAGE field(s) -> {switch}")

data["word/document.xml"] = doc.encode("utf-8")

with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
    for n in names:
        zout.writestr(n, data[n])
shutil.move(tmp, path)
print("OK postprocess", path)
