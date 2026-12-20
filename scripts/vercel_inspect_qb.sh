#!/bin/sh
# scripts/vercel_inspect_qb.sh — فحص مشروع alnokhba-qb: الربط، الدومينات، env names، آخر deploys
TOKEN=$(cat scripts/.vercel-token)
H="Authorization: Bearer $TOKEN"
P="prj_n57xBTPm2x6kgtI1586Mgmtlf23H"
T="team_o8Qpk9vlO97eXE6d9mQQVAlK"
echo "== project:"
curl -s -H "$H" "https://api.vercel.com/v9/projects/$P?teamId=$T" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const p=JSON.parse(d);console.log('name:',p.name);console.log('framework:',p.framework);console.log('gitRepo:',p.link&&p.link.type,p.link&&p.link.org+'/'+p.link.repo);console.log('alias:',JSON.stringify(p.alias||[]));console.log('latestReady:',(p.latestDeployments||[])[0]?(p.latestDeployments[0].readyState+'/'+(p.latestDeployments[0].target||'?')+'/'+(p.latestDeployments[0].url||'')):'none')})"
echo "== env names (values masked):"
curl -s -H "$H" "https://api.vercel.com/v9/projects/$P/env?teamId=$T" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);(j.envs||[]).forEach(e=>console.log((e.key||e.name)+' target='+JSON.stringify(e.target)+' type='+(e.type||'?')+' sensitive='+(!!e.sensitive)))})"
echo "== last 4 deployments:"
curl -s -H "$H" "https://api.vercel.com/v6/deployments?projectId=$P&teamId=$T&limit=4" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);(j.deployments||[]).forEach(x=>console.log((x.uid||'').slice(0,8),x.readyState,x.target||'?',x.url,'sha='+((x.meta&&x.meta.githubCommitSha)||'').slice(0,7),'cmd='+(x.meta&&x.meta.githubCommitMessage||'').slice(0,40)))})"
