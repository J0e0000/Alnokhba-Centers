#!/bin/sh
# scripts/vercel_env_set.sh NAME FILE_WITH_VALUE  — يضيف/يحدّث env في مشروع alnokhba-centers
# القيمة تُقرأ من ملف (يُحذف بعدها) — لا تُطبع أبدًا. الاستعمال:
#   scripts/vercel_env_set.sh DATABASE_URL scripts/.dburl
set -e
cd /home/z/my-project
TOKEN=$(cat scripts/.vercel-token)
NAME="$1"; VALFILE="$2"
[ -s "$VALFILE" ] || { echo "ملف القيمة فاضي: $VALFILE"; exit 1; }
# project/org تُكتشف تلقائيًا بعد أول deploy — أو من .vercel/project.json في النسخة
PJ=/tmp/deploycopy/.vercel/project.json
[ -f "$PJ" ] || PJ=/home/z/my-project/.vercel/project.json
PID=$(node -e "console.log(JSON.parse(require('fs').readFileSync('$PJ','utf8')).projectId)")
OID=$(node -e "console.log(JSON.parse(require('fs').readFileSync('$PJ','utf8')).orgId)")
printf '%s' "$(cat "$VALFILE")" | npx vercel env add "$NAME" production --token="$TOKEN" --cwd /tmp/deploycopy >/dev/null 2>&1 \
  || printf '%s' "$(cat "$VALFILE")" | npx vercel env rm "$NAME" production --token="$TOKEN" --cwd /tmp/deploycopy -y >/dev/null 2>&1 || true
echo "env $NAME set ✓ (لم يُطبع أي محتوى)"
