#!/bin/bash
# Check latest GitHub deployment statuses (reported by Vercel) without printing the token
URL=$(git config --get remote.origin.url)
T=$(printf '%s' "$URL" | sed -n 's#https://[^:]*:\([^@]*\)@github.com/.*#\1#p')
if [ -z "$T" ]; then echo "no token found"; exit 1; fi
REPO="J0e0000/Alnokhba-Centers"

echo "=== Latest deployments ==="
DEPS=$(curl -s -m 20 -H "Authorization: token $T" \
  -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$REPO/deployments?per_page=4")

echo "$DEPS" | python3 -c "
import sys, json
try:
    deps = json.load(sys.stdin)
except Exception as e:
    print('parse error:', e); sys.exit(0)
if isinstance(deps, dict):
    print('API message:', deps.get('message')); sys.exit(0)
for d in deps:
    print(f\"id={d['id']} env={d['environment']} sha={d['sha'][:8]} created={d['created_at']}\")
" 

echo "=== Statuses of each ==="
for ID in $(echo "$DEPS" | python3 -c "
import sys, json
deps = json.load(sys.stdin)
print(' '.join(str(d['id']) for d in deps if isinstance(deps, list)))
" 2>/dev/null); do
  curl -s -m 20 -H "Authorization: token $T" \
    "https://api.github.com/repos/$REPO/deployments/$ID/statuses?per_page=1" | python3 -c "
import sys, json
s = json.load(sys.stdin)
if isinstance(s, list) and s:
    st = s[0]
    print(f\"deploy $ID -> state={st['state']} created={st['created_at']} desc={st.get('description','')[:90]}\")
else:
    print(f'deploy $ID -> no statuses')
"
done
