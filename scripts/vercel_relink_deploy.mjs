#!/usr/bin/env node
/* إعادة ربط Git لـ teacherscenter + نشر production من main + انتظار وفحص الثيم */
import fs from "node:fs";

const token = fs.readFileSync("scripts/.vercel-token", "utf8").trim();
const H = { authorization: `Bearer ${token}`, "content-type": "application/json" };
const TEAM = "team_o8Qpk9vlO97eXE6d9mQQVAlK";
const PID = "prj_AWefdV78XaUD3GgxaShtXpuLkHBZ";
const ORG = "J0e0000", REPO = "Alnokhba-Centers";
const DOMAIN = "https://teacherscenter-xi.vercel.app";

async function api(path, { method = "GET", body } = {}) {
  const url = new URL("https://api.vercel.com" + path);
  url.searchParams.set("teamId", TEAM);
  const r = await fetch(url, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, json: j };
}

/* 1) إعادة الربط */
console.log("[1/3] 🔗 ربط GitHub…");
const link = await api(`/v9/projects/${PID}/link`, { method: "POST", body: { org: ORG, repo: REPO, type: "github" } });
console.log(`   ${link.ok ? "✓ اتربط" : "⚠️ " + link.status + " " + JSON.stringify(link.json).slice(0, 150)}`);

/* 2) نشر production من main */
console.log("\n[2/3] 🚀 نشر production من main…");
const dep = await api("/v13/deployments", { method: "POST", body: { name: PID, target: "production", gitSource: { type: "github", org: ORG, repo: REPO, ref: "main" } } });
if (!dep.ok) { console.log("   ❌ " + JSON.stringify(dep.json).slice(0, 300)); process.exit(1); }
const depUid = dep.json.uid ?? dep.json.url;
console.log(`   ✓ بدأ: ${depUid}`);

/* 3) انتظار READY */
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let state = "";
for (let i = 0; i < 55; i++) {
  await sleep(15_000);
  const d = await api(`/v13/deployments/${depUid}`);
  state = d.json.readyState;
  console.log(`   [${new Date().toISOString().slice(11, 19)}] ${state}`);
  if (state === "READY") break;
  if (["ERROR", "CANCELED"].includes(state)) { console.log("   ❌ فشل النشر"); process.exit(2); }
}
if (state !== "READY") { console.log("   ⏳ لسه بيبنى — شغّل السكريبت تاني بعدين"); process.exit(3); }

/* 4) فحص الثيم على الدومين */
const page = await fetch(DOMAIN, { redirect: "follow" });
const html = await page.text();
const m = html.match(/data-color','([a-z]+)'/) ?? html.match(/data-color=&#x27;([a-z]+)&#x27;/) ?? html.match(/data-color="([a-z]+)"/);
console.log(`\n${DOMAIN}\n  HTTP ${page.status} — data-color = ${m ? m[1] : "مش لاقي"}`);
