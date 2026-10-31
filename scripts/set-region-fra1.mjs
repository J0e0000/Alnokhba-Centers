// Set Serverless Function Region → fra1 (Frankfurt) for the Teachers copy project.
// Main platform lives on another Vercel account — its region is changed from its own dashboard.
import { readFileSync } from "node:fs";

const token = readFileSync("scripts/.vercel-token", "utf8").trim();
const PROJECT = process.argv[2] || "teacherscenter";

async function api(path, { method = "GET", body } = {}) {
  const url = new URL(`https://api.vercel.com${path}`);
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, ok: res.ok, json };
}

const me = await api("/v2/user");
if (!me.ok) { console.error("❌ Token فاشل:", me.status, JSON.stringify(me.json).slice(0, 200)); process.exit(1); }
console.log("✓ User:", me.json.user?.username ?? me.json.user?.email);

const teams = await api("/v2/teams?limit=1");
const teamId = teams.json?.teams?.[0]?.id ?? null;
if (teamId) console.log("✓ Team:", teams.json.teams[0].name ?? teams.json.teams[0].slug, `(${teamId})`);
const qs = teamId ? `?teamId=${teamId}` : "";

const proj = await api(`/v9/projects/${encodeURIComponent(PROJECT)}${qs}`);
if (!proj.ok) { console.error("❌ المشروع مش موجود:", proj.status); process.exit(1); }
console.log("✓ Project:", proj.json.name, proj.json.id);
console.log("  Region الحالية:", proj.json.serverlessFunctionRegion ?? "(default iad1)");

const patch = await api(`/v9/projects/${proj.json.id}${qs}`, {
  method: "PATCH",
  body: { serverlessFunctionRegion: "fra1" },
});
if (!patch.ok) { console.error("❌ فشل تغيير الـ Region:", patch.status, JSON.stringify(patch.json).slice(0, 300)); process.exit(1); }
console.log("✓ Region الجديدة:", patch.json.serverlessFunctionRegion, "(fra1 = Frankfurt)");
