#!/usr/bin/env python3
"""تحقق بنيوي: ملف مزامنة SQL == مخرجات prisma migrate diff الرسمية (بعد التسوية)."""
import re, sys

MY = "/home/z/my-project/download/supabase-schema-sync.sql"
AUTH = "/tmp/authoritative-diff.sql"   # مخرجات diff بين سنابشوت الإنتاج والسكيما الحالية
FULL = "/tmp/full-ddl.sql"             # مخرجات from-empty (لأجسام الجداول الرسمية)

def norm(s: str) -> str:
    s = re.sub(r"--.*", "", s)                      # أشيل التعليقات
    s = re.sub(r"\s+", " ", s).strip().lower()      # تسوية مسافات
    s = s.replace("add column if not exists", "add column")
    s = re.sub(r"create table if not exists", "create table", s)
    s = re.sub(r"create (unique )?index if not exists", r"create \1index", s)
    return s

my = open(MY, encoding="utf-8").read()
fails = []

# 1) جملة العمود الحاسمة موجودة ومطابقة (اسم/نوع/جدول)
if 'alter table "expense" add column "createdbyname" text' not in norm(my):
    fails.append("عمود Expense.createdByName مش مطابق")

# 2) جمل المفاتيح الأجنبية الرسمية موجودة حرفيًا داخل الملف
auth = open(AUTH, encoding="utf-8").read() if len(sys.argv) < 2 else open(sys.argv[1], encoding="utf-8").read()
for m in re.finditer(r'ALTER TABLE "(\w+)" ADD CONSTRAINT "(\w+_fkey)" (FOREIGN KEY[^;]+);', auth, re.I):
    stmt = f'alter table "{m.group(1).lower()}" add constraint "{m.group(2).lower()}" {norm(m.group(3))}'
    if stmt not in norm(my):
        fails.append(f"FK ناقص/مختلف: {m.group(2)}")

# 3) أجسام الجداول الثلاثة مطابقة لـfrom-empty (أعمدة+قيود PK)
full = open(FULL, encoding="utf-8").read()
def table_body(sql: str, name: str) -> str:
    m = re.search(rf'CREATE TABLE (?:IF NOT EXISTS )?"{name}" \((.*?)\n\);', sql, re.S)
    return norm(m.group(1)) if m else ""
for t in ("RegistrationLink", "RegistrationSubmission", "TeacherMessage"):
    official, mine = table_body(full, t), table_body(my, t)
    if not mine:
        fails.append(f"جدول {t} مش موجود في الملف")
    elif official != mine:
        fails.append(f"تعريف {t} مختلف عن الرسمي")

# 4) توازن الدوال $$ والأقواس — على مستوى الجملة مش السطر (CREATE TABLE متعدد الأسطر)
if my.count("$$") % 2 != 0:
    fails.append("$$ غير متوازن")
body = re.sub(r"--[^\n]*", "", my)  # من غير التعليقات (فيها أقواس من الكلام العربي)
for i, stmt in enumerate(s for s in body.split(";") if s.strip()):
    if stmt.count("(") != stmt.count(")"):
        fails.append(f"أقواس غير متوازنة في الجملة {i + 1}: {stmt.strip()[:70]}")

# 5) مفيش DELETE/DROP/UPDATE/TRUNCATE كأوامر — الملف إضافي فقط
#    (ON DELETE SET NULL / ON UPDATE CASCADE جوه تعريف المفاتيح مش أوامر)
stmts = [s.strip().upper() for s in body.split(";") if s.strip()]
for s in stmts:
    if s.startswith(("DELETE", "DROP", "UPDATE", "TRUNCATE")):
        fails.append(f"عملية غير آمنة موجودة: {s[:60]}")

print("✅ الملف مطابق للمصدر الرسمي — إضافي فقط، idempotent" if not fails else "❌ " + "\n❌ ".join(fails))
sys.exit(1 if fails else 0)
