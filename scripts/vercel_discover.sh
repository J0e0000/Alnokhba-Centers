#!/bin/sh
# scripts/vercel_discover.sh — استكشاف حساب Vercel بالتوكِن المحفوظ (مخرجات من غير أي سر)
TOKEN=$(cat scripts/.vercel-token)
H="Authorization: Bearer $TOKEN"
echo "== user:"; curl -s -H "$H" "https://api.vercel.com/v2/user" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const u=JSON.parse(d).user;console.log(u.username, u.email?'(email set)':'')}catch(e){console.log('parse-fail',d.slice(0,120))}})"
echo "== teams:"; curl -s -H "$H" "https://api.vercel.com/v2/teams?limit=20" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const t=JSON.parse(d);(t.teams||[]).forEach(x=>console.log(x.id, x.slug||x.name))}catch(e){console.log('parse-fail')}})"
echo "== projects (per team + personal):"
for T in "" "team_w8PxkM7uGzBh1Dh5rbqAoHki" "team_o8Qpk9vlO97eXE6d9mQQVAlK"; do
  Q=""; [ -n "$T" ] && Q="?teamId=$T"
  curl -s -H "$H" "https://api.vercel.com/v9/projects$Q" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);(j.projects||[]).forEach(p=>console.log((p.id||'')+' '+(p.name||'')+' latest='+(p.latestDeployments&&p.latestDeployments[0]?(p.latestDeployments[0].state||p.latestDeployments[0].readyState):'?')))}catch(e){}})"
done
