#!/bin/bash
# مراقبة نشر nine بعد push — بنعرف النشر الجديد لو:
# 1) /api/agent/status رجّع commit مختلف عن f2fdabc
# 2) أو الـ CSS فيه nk-mq (البار)
BASE="https://alnokhba-centers-nine.vercel.app"
JAR=/tmp/nine_jar.txt
for i in $(seq 1 12); do
  rm -f "$JAR"
  code=$(curl -s -m 20 -c "$JAR" -o /dev/null -w "%{http_code}" -X POST "$BASE/api/auth" -H "Content-Type: application/json" -d '{"username":"manager","password":"nokhba123"}')
  commit=$(curl -s -m 20 -b "$JAR" "$BASE/api/agent/status" | python3 -c "import sys,json
try: print(json.load(sys.stdin).get('commit','?'))
except: print('parse-err')" 2>/dev/null)
  # افحص أول CSS ملف في الصفحة الرئيسية
  cssf=$(curl -s -m 20 "$BASE/" | grep -o '/_next/static/chunks/[a-z0-9-]*\.css' | head -1)
  mq=0
  if [ -n "$cssf" ]; then mq=$(curl -s -m 20 "$BASE$cssf" | grep -c -o "nk-mq"); fi
  echo "[$i] auth=$code commit=$commit css=$cssf nk-mq-in-css=$mq"
  if [ "$commit" != "f2fdabc" ] && [ "$commit" != "parse-err" ] && [ "$commit" != "?" ]; then echo "DEPLOY-LANDED"; break; fi
  if [ "$mq" != "0" ] && [ -n "$mq" ]; then echo "DEPLOY-LANDED (css)"; break; fi
  sleep 28
done
