#!/bin/sh
# db:push الآمن (brief الإنتاج F4) — ممنوع فقد بيانات:
# - postgres + NODE_ENV=production → رفض صريح (السكيما بتتزامن في نشر Vercel
#   عبر scripts/vercel-build.sh — additive-only بلا --accept-data-loss).
# - postgres محلي/تجريبي → db push عادي على سكيما الـpostgres.
# - غير كده (sqlite محلي) → db push الافتراضي.
set -e
case "$DATABASE_URL" in
  postgres*)
    if [ "$NODE_ENV" = "production" ]; then
      echo "✗ مرفوض: db push يدوي على Postgres إنتاجي — النشر هو اللي بيزامن السكيما (scripts/vercel-build.sh)." >&2
      echo "  للمزامنة اليدوية الطارئة: docs/PRODUCTION-DB.md (SESSION pooler، بدون فقد بيانات)." >&2
      exit 1
    fi
    exec npx prisma db push --schema=prisma/schema.postgres.prisma --skip-generate
    ;;
  *)
    exec npx prisma db push
    ;;
esac
