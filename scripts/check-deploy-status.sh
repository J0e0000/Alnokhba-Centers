#!/bin/bash
# فحص حالة النشر لآخر commit على GitHub (بدون طباعة أي أسرار)
set -u
TOKEN=$(git -C /home/z/my-project config --get remote.origin.url | sed -n 's#https://[^:]*:\([^@]*\)@.*#\1#p')
API=https://api.github.com/repos/J0e0000/Alnokhba-Centers
AUTH="Authorization: token $TOKEN"
echo "=== latest commit on origin/main ==="
curl -s -H "$AUTH" "$API/commits/main" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['sha'][:9], '|', d['commit']['message'][:60])"
SHA=$(curl -s -H "$AUTH" "$API/commits/main" | python3 -c "import json,sys; print(json.load(sys.stdin)['sha'])")
echo "=== combined status ==="
curl -s -H "$AUTH" "$API/commits/$SHA/status" | python3 -c "
import json,sys; d=json.load(sys.stdin)
print('state:', d['state'])
for s in d.get('statuses', []): print('-', s['context'], '|', s['state'], '|', s.get('target_url','')[:80])"
echo "=== check runs ==="
curl -s -H "$AUTH" "$API/commits/$SHA/check-runs" -H "Accept: application/vnd.github+json" | python3 -c "
import json,sys; d=json.load(sys.stdin)
print('total:', d.get('total_count'))
for c in d.get('check_runs', []): print('-', c['name'], '|', c['status'], '->', c.get('conclusion'), '|', (c.get('details_url') or '')[:80])"
echo "=== deployments (Vercel) ==="
curl -s -H "$AUTH" "$API/deployments?sha=$SHA&per_page=5" | python3 -c "
import json,sys
ds=json.load(sys.stdin)
if isinstance(ds, list):
    print('count:', len(ds))
    for x in ds:
        print('-', x.get('id'), '|', x.get('environment'), '| created:', x.get('created_at'), '| by', x.get('creator',{}).get('login'))
else:
    print(ds)
"
for D in $(curl -s -H "$AUTH" "$API/deployments?sha=$SHA&per_page=3" | python3 -c "import json,sys; [print(x['id']) for x in json.load(sys.stdin)]" 2>/dev/null); do
  echo "--- deployment $D status ---"
  curl -s -H "$AUTH" "$API/deployments/$D/statuses" | python3 -c "
import json,sys; ds=json.load(sys.stdin)
for s in ds: print('-', s['state'], '|', s.get('description','')[:60], '|', s.get('environment'), '|', s['created_at'])"
done
