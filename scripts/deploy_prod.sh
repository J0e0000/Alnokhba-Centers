#!/bin/sh
# scripts/deploy_prod.sh — نشر إنتاجي CLI من نسخة بدون .git (الطريق الموثّق الوحيد الشغال)
# يستعمل scripts/.vercel-token (chmod 600) — ممنوع طباعة التوكن.
set -e
cd /home/z/my-project
TOKEN_FILE=scripts/.vercel-token
[ -s "$TOKEN_FILE" ] || { echo "لا يوجد توكن — شغّل scripts/vercel_device_start.mjs ثم authorize ثم scripts/vercel_device_poll_now.sh"; exit 1; }
TOKEN=$(cat "$TOKEN_FILE")

rm -rf /tmp/deploycopy && mkdir -p /tmp/deploycopy
rsync -a --delete \
  --exclude '.git' --exclude '.vercel' --exclude 'node_modules' \
  --exclude 'db/custom.db*' --exclude 'scratch' --exclude 'benchmark' \
  --exclude 'scripts/showcase' --exclude 'scripts/backup' --exclude '.env' \
  ./ /tmp/deploycopy/

cd /tmp/deploycopy
npx vercel deploy --prod --yes --token="$TOKEN" 2>&1 | grep -vE 'token|Token' | tail -15
