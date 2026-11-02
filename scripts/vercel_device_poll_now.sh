#!/bin/bash
# استكمال Vercel device flow — stateless/resumable: بيقرأ device_code من ملف سري
# بيكتب التوكنز في scripts/.vercel_tokens.json (chmod 600) ومن بيطبعهم أبدًا
DEV=/home/z/my-project/scripts/.vercel_device.json
OUT=/home/z/my-project/scripts/.vercel_tokens.json
[ -f "$DEV" ] || { echo "NO-DEVICE-FILE"; exit 1; }
DEVICE_CODE=$(python3 -c "import json;print(json.load(open('$DEV'))['device_code'])")
INTERVAL=$(python3 -c "import json;print(json.load(open('$DEV')).get('interval',5))")
for i in $(seq 1 110); do
  R=$(curl -s -m 20 -w "\n%{http_code}" -X POST "https://api.vercel.com/login/oauth/token" \
    -H "Content-Type: application/x-www-form-urlencoded" \
    -d "grant_type=urn:ietf:params:oauth:grant-type:device_code&device_code=$DEVICE_CODE&client_id=cl_HYyOPBNtFMfHhaUn9L4QPfTZz6TP47bp")
  CODE=$(echo "$R" | tail -1)
  BODY=$(echo "$R" | head -n -1)
  ERR=$(echo "$BODY" | python3 -c "import sys,json
try: print(json.load(sys.stdin).get('error',''))
except: print('')" 2>/dev/null)
  if [ "$CODE" = "200" ] && [ -z "$ERR" ]; then
    echo "$BODY" > "$OUT"; chmod 600 "$OUT"
    python3 -c "
import json
d = json.load(open('$OUT'))
at, rt = d.get('access_token',''), d.get('refresh_token','')
mask = lambda s: (s[:6] + '…' + s[-4:] + f' len={len(s)}') if s else 'MISSING'
print('TOKEN-SAVED access=' + mask(at) + ' refresh=' + mask(rt))
"
    exit 0
  fi
  case "$ERR" in
    authorization_pending) ;;
    slow_down) INTERVAL=$((INTERVAL+5)) ;;
    expired_token|access_denied) echo "FLOW-ENDED: $ERR"; exit 1 ;;
    *) echo "UNEXPECTED err=$ERR http=$CODE"; [ $i -gt 8 ] && exit 1 ;;
  esac
  sleep "$INTERVAL"
done
echo "POLL-TIMEOUT"
exit 1
