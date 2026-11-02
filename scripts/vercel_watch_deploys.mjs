#!/usr/bin/env node
/* فحص النشرات الحالية + هل teacherscenter متوصل بـ Git — بدون طباعة توكن */
import fs from "node:fs";

const token = fs.readFileSync("scripts/.vercel-token", "utf8").trim();
const H = { authorization: `Bearer ${token}` };

async function api(path) {
  const r = await fetch(`https://api.vercel.com${path}`, { headers: H });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

// كل الـ teams المتاحة بالتوكن
const teams = [{ id: null, name: "(personal)" }];
try {
  const t = await api("/v2/teams?limit=20");
  for (const tm of t.teams ?? []) teams.push({ id: tm.id, name: tm.name });
} catch {}

for (const team of teams) {
  const qs = team.id ? `?teamId=${team.id}&limit=100` : "?limit=100";
  let projects = [];
  try { projects = (await api(`/v9/projects${qs}`)).projects ?? []; } catch (e) { console.log(`team ${team.name}: ${e.message}`); continue; }
  const interesting = projects.filter(p => /nokhba|teacher|centers/i.test(p.name));
  if (!interesting.length) continue;
  console.log(`\n=== team: ${team.name} ===`);
  for (const p of interesting) {
    console.log(`▶ ${p.name}  (git: ${p.link?.type ?? "?"}, repo: ${p.link?.org}/${p.link?.repo ?? "?"})`);
    for (const d of (p.latestDeployments ?? []).slice(0, 2)) {
      console.log(`   ${String(d.readyState).padEnd(10)} ${new Date(d.createdAt).toISOString()}  sha:${d.meta?.githubCommitSha?.slice(0, 7) ?? "-"}  ${d.url}`);
    }
  }
}
