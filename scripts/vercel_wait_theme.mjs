#!/usr/bin/env node
/* انتظار نشر sha معيّن لـ teacherscenter ثم فحص الثيم الفعلي على الدومين */
import fs from "node:fs";

const token = fs.readFileSync("scripts/.vercel-token", "utf8").trim();
const H = { authorization: `Bearer ${token}` };
const SHA = process.argv[2] ?? "82bbbfa";
const DOMAIN = process.argv[3] ?? "https://teacherscenter-xi.vercel.app";
const TEAM = "team_o8Qpk9vlO97eXE6d9mQQVAlK";

async function api(path) {
  const r = await fetch(`https://api.vercel.com${path}`, { headers: H });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

async function latest() {
  const p = await api(`/v9/projects/teacherscenter?teamId=${TEAM}`);
  return (p.latestDeployments ?? []).map(d => ({ sha: d.meta?.githubCommitSha, state: d.readyState, url: d.url, at: d.createdAt }));
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let target = null;
for (let i = 0; i < 40; i++) {
  const all = await latest();
  target = all.find(d => d.sha?.startsWith(SHA));
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${target ? `sha ${SHA}: ${target.state}` : "لسه مفيش نشر جديد"} (آخر شا: ${all[0]?.sha?.slice(0, 7) ?? "-"} — ${all[0]?.state ?? "-"})`);
  if (target && target.state === "READY") break;
  if (target && ["ERROR", "CANCELED"].includes(target.state)) { console.log("❌ النشر فشل"); process.exit(4); }
  await sleep(20_000);
}

if (!target || target.state !== "READY") { console.log("انتهى الانتظار"); process.exit(3); }

// فحص الثيم على الدومين الحقيقي
const page = await fetch(DOMAIN, { redirect: "follow" });
const html = await page.text();
const m = html.match(/data-color','([a-z]+)'/) ?? html.match(/data-color=&#x27;([a-z]+)&#x27;/) ?? html.match(/data-color="([a-z]+)"/);
console.log(`\n${DOMAIN}\n  HTTP ${page.status} — data-color = ${m ? m[1] : "مش لاقي"}`);
