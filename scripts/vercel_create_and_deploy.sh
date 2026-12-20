#!/bin/sh
# scripts/vercel_create_and_deploy.sh — إنشاء مشروع alnokhba-centers + ربط GitHub + env + نشر من main
# كل الأسرار من ملفات — لا شيء يُطبع.
set -e
cd /home/z/my-project
TOKEN=$(cat scripts/.vercel-token)
H="Authorization: Bearer $TOKEN"
T="team_o8Qpk9vlO97eXE6d9mQQVAlK"
API="https://api.vercel.com"

echo "== 1) create project (if not exists)"
P=$(curl -s -H "$H" "$API/v9/projects?teamId=$T&search=alnokhba-centers" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);const p=(j.projects||[]).find(x=>x.name==='alnokhba-centers');console.log(p?p.id:'')})")
if [ -z "$P" ]; then
  P=$(curl -s -X POST -H "$H" -H "Content-Type: application/json" "$API/v9/projects?teamId=$T" \
    -d '{"name":"alnokhba-centers","framework":"nextjs"}' | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);if(j.error){console.error('CREATE-FAIL',j.error.code);process.exit(1)}console.log(j.id)})")
  echo "   created: $P"
else
  echo "   exists: $P"
fi
echo "$P" > scratch/vercel_project_id

echo "== 2) link GitHub repo"
curl -s -X POST -H "$H" -H "Content-Type: application/json" "$API/v10/projects/$P/link?teamId=$T&force=1" \
  -d '{"type":"github","org":"J0e0000","repo":"Alnokhba-Centers"}' \
  | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);if(j.error){console.error('LINK-FAIL',j.error.code,j.error.message&&j.error.message.slice(0,100));process.exit(1)}console.log('   linked ✓ ('+(j.link&&j.link.type)+')')})"

echo "== 3) env: DATABASE_URL (+ NOKHBA_PV_SECRET) — upsert, values never printed"
DBURL=$(node -e "const fs=require('fs');const p=fs.readFileSync('scripts/.dbpass','utf8').trim();const r=fs.readFileSync('scripts/.dbref','utf8').trim();const h=fs.readFileSync('scripts/.dbhost','utf8').trim();process.stdout.write('postgresql://postgres.'+r+':'+encodeURIComponent(p)+'@'+h+':5432/postgres')")
PVSECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
for KV in "DATABASE_URL:$DBURL" "NOKHBA_PV_SECRET:$PVSECRET"; do
  K=${KV%%:*}; V=${KV#*:}
  node -e "const fs=require('fs');fs.writeFileSync('scratch/envval.json',JSON.stringify({key:'$K',value:process.argv[1],type:'encrypted',target:['production','preview','development']}),{mode:0o600})" "$V"
  # حاول الإضافة؛ لو موجود امسح وأعد
  R=$(curl -s -X POST -H "$H" -H "Content-Type: application/json" "$API/v9/projects/$P/env?teamId=$T" --data @scratch/envval.json \
    | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log(j.error?j.error.code:'OK')})")
  if [ "$R" != "OK" ]; then
    curl -s -X DELETE -H "$H" "$API/v9/projects/$P/env/$K?teamId=$T" > /dev/null
    curl -s -X POST -H "$H" -H "Content-Type: application/json" "$API/v9/projects/$P/env?teamId=$T" --data @scratch/envval.json \
      | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log(j.error?'ENV-RETRY-FAIL '+j.error.code:'   env $K set ✓ (retry)')})"
  else
    echo "   env $K set ✓"
  fi
  rm -f scratch/envval.json
done

echo "== 4) deploy from main (production)"
D=$(curl -s -X POST -H "$H" -H "Content-Type: application/json" "$API/v13/deployments?teamId=$T&skipAutoDetectionConfirmation=1" \
  -d "{\"name\":\"alnokhba-centers\",\"project\":\"$P\",\"target\":\"production\",\"gitSource\":{\"type\":\"github\",\"org\":\"J0e0000\",\"repo\":\"Alnokhba-Centers\",\"ref\":\"main\"}}" \
  | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);if(j.error){console.error('DEPLOY-FAIL',j.error.code,(j.error.message||'').slice(0,150));process.exit(1)}console.log(j.uid)})")
echo "   deployment: $D"
echo "$D" > scratch/vercel_deploy_id
