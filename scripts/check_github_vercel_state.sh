#!/usr/bin/env bash
# فحص حالة ربط Vercel↔GitHub من جهة GitHub فقط — بدون طباعة أي قيم توكن
set -euo pipefail
cd /home/z/my-project

GH_TOKEN=$(git remote get-url origin | sed -E 's|https://[^:]+:([^@]+)@.*|\1|')
AUTH="Authorization: Bearer $GH_TOKEN"
REPO="J0e0000/Alnokhba-Centers"

echo "--- المستخدم المصادق:"
curl -s -H "$AUTH" https://api.github.com/user | python3 -c "import json,sys; d=json.load(sys.stdin); print(d.get('login') or d.get('message'))"

echo "--- تطبيقات GitHub App المثبتة على الحساب:"
curl -s -H "$AUTH" https://api.github.com/user/installations | python3 -c "
import json,sys
d=json.load(sys.stdin)
if 'installations' in d: print([a['app_slug'] for a in d['installations']])
else: print('استجابة:', d.get('message'))"

echo "--- آخر deployments على الريبو (بوت vercel يظهر هنا لو الربط شغال):"
curl -s -H "$AUTH" "https://api.github.com/repos/$REPO/deployments?per_page=3" | python3 -c "
import json,sys
d=json.load(sys.stdin)
if isinstance(d,list):
    if d: print([(x['creator']['login'], x['environment'], x['created_at']) for x in d])
    else: print('لا يوجد deployments إطلاقًا')
else: print('استجابة:', d.get('message'))"

echo "--- حالة commit statuses على آخر كومِيت (vercel/bot يضع statuses):"
curl -s -H "$AUTH" "https://api.github.com/repos/$REPO/commits/main/status" | python3 -c "
import json,sys
d=json.load(sys.stdin)
sts=[(s['context'], s['state']) for s in d.get('statuses',[])]
print(d.get('state'), sts[:5] if sts else '— لا statuses (مفيش CI ولا Vercel بيتكلم مع الريبو)')"
