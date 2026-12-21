#!/bin/sh
# scripts/deploy_prod.sh — نشر إنتاجي CLI من نسخة بدون .git (الطريق الموثّق الوحيد الشغال)
# يستعمل scripts/.vercel-token (chmod 600) — ممنوع طباعة التوكن.
set -e
cd /home/z/my-project
# التوكن: إما scripts/.vercel-token أو نستخرجه من scripts/.vercel_tokens.json
if [ ! -s scripts/.vercel-token ] && [ -s scripts/.vercel_tokens.json ]; then
  node -e "const j=JSON.parse(require('fs').readFileSync('scripts/.vercel_tokens.json','utf8'));const t=j.access_token||j.accessToken;if(t)require('fs').writeFileSync('scripts/.vercel-token',t,{mode:0o600})"
fi
TOKEN_FILE=scripts/.vercel-token
[ -s "$TOKEN_FILE" ] || { echo "لا يوجد توكن — شغّل scripts/vercel_device_start.mjs ثم authorize ثم scripts/vercel_device_poll_now.sh"; exit 1; }
TOKEN=$(cat "$TOKEN_FILE")

rm -rf /tmp/deploycopy && mkdir -p /tmp/deploycopy
rsync -a --delete \
  --exclude '.git' --exclude '.vercel' --exclude 'node_modules' \
  --exclude 'db/custom.db*' --exclude 'scratch' --exclude 'benchmark' --exclude 'scripts/.vercel-token' --exclude 'scripts/.vercel_tokens.json' --exclude 'qa' --exclude 'dev.log' --exclude 'server.log' \
  --exclude 'scripts/showcase' --exclude 'scripts/backup' --exclude '.env' \
  ./ /tmp/deploycopy/

cd /tmp/deploycopy
npx vercel link --yes --project alnokhba-centers --scope youssefs-projects-d899e385 --token="$TOKEN" >/dev/null 2>&1 || true
npx vercel deploy --prod --yes --token="$TOKEN" 2>&1 | grep -vE 'token|Token' | tail -8
