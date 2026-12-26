#!/bin/sh
# بوابة تطابق السكيمتين (brief الإنتاج F4) — schema.prisma هي مصدر الحقيقة،
# وschema.postgres.prisma مولّدة منها. أي تعديل يدوي على المولّدة أو نسيان
# إعادة التوليد بعد تعديل الأساس = drift صامت = انفصام إنتاج.
# الاستخدام: npm run check:schema — فشل = ابدأ التغيير واعمل commit.
set -e
cd "$(dirname "$0")/.."
TMP="$(mktemp)"
cp prisma/schema.postgres.prisma "$TMP"
python3 scripts/build_postgres_schema.py
if ! diff -q prisma/schema.postgres.prisma "$TMP" >/dev/null 2>&1; then
  echo "✗ prisma/schema.postgres.prisma مش متزامنة مع prisma/schema.prisma." >&2
  echo "  شغّل: python3 scripts/build_postgres_schema.py واعمل commit بالنتيجة قبل النشر." >&2
  rm -f "$TMP"
  exit 1
fi
rm -f "$TMP"
echo "✓ السكيمتين متطابقتين (المولّدة مطابقة لإعادة التوليد)."
