#!/bin/bash
# مراقبة نشر حرس v2 (1992683) ثم إثبات الإصلاح على الإنتاج:
# 1) استفتاء agent/status لحد ما commit يتغير للـsha الجديد
# 2) تسجيل دخول المدير + فحص /api/reception/sessions — المفروض JSON سليم مش خطأ العمود
set -u
BASE="https://alnokhba-centers-nine.vercel.app"
TARGET="1992683"
JAR=/tmp/nine_v2.txt
for i in $(seq 1 24); do
  st=$(curl -s -m 20 "$BASE/api/agent/status" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).commit??'NO-FIELD')}catch(e){console.log('parse-error')}})")
  echo "[$i] deployed_commit=$st ($(TZ=Africa/Cairo date +%H:%M:%S))"
  if [ "$st" = "$TARGET" ]; then
    echo "DEPLOY-LANDED — بفحص شاشة الحصص:"
    rm -f "$JAR"
    curl -s -m 25 -c "$JAR" -o /dev/null -X POST "$BASE/api/auth" -H "Content-Type: application/json" -d '{"username":"manager","password":"nokhba123"}'
    resp=$(curl -s -m 40 -b "$JAR" "$BASE/api/reception/sessions?date=$(TZ=Africa/Cairo date +%F)")
    echo "$resp" | head -c 300; echo
    if echo "$resp" | grep -q "firstAttendanceAt"; then
      echo "RESULT=STILL-BROKEN"
    elif echo "$resp" | grep -q '"cards"'; then
      echo "RESULT=FIXED"
    else
      echo "RESULT=UNKNOWN"
    fi
    exit 0
  fi
  sleep 25
done
echo "RESULT=DEPLOY-NOT-SEEN"
