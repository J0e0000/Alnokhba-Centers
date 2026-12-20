#!/bin/sh
# scripts/vercel_env_upsert.sh KEY VALUE_FILE  — upsert env على مشروع alnokhba-centers (REST) — لا طباعة قيم
set -e
cd /home/z/my-project
TOKEN=$(cat scripts/.vercel-token); H="Authorization: Bearer $TOKEN"
T="team_o8Qpk9vlO97eXE6d9mQQVAlK"; P=$(cat scratch/vercel_project_id)
K="$1"; VF="$2"
[ -s "$VF" ] || { echo "missing value file: $VF"; exit 1; }
node -e "const fs=require('fs');fs.writeFileSync('scratch/envval.json',JSON.stringify({key:process.argv[1],value:fs.readFileSync(process.argv[2],'utf8').trim(),type:'encrypted',target:['production','preview','development']}),{mode:0o600})" "$K" "$VF"
R=$(curl -s -X POST -H "$H" -H "Content-Type: application/json" "https://api.vercel.com/v9/projects/$P/env?teamId=$T" --data @scratch/envval.json | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log(j.error?j.error.code:'OK')})")
if [ "$R" != "OK" ]; then
  curl -s -X DELETE -H "$H" "https://api.vercel.com/v9/projects/$P/env/$K?teamId=$T" > /dev/null
  R=$(curl -s -X POST -H "$H" -H "Content-Type: application/json" "https://api.vercel.com/v9/projects/$P/env?teamId=$T" --data @scratch/envval.json | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log(j.error?j.error.code:'OK')})")
fi
rm -f scratch/envval.json
[ "$R" = "OK" ] && echo "env $K ✓" || { echo "env $K FAILED: $R"; exit 1; }
