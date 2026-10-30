// scripts/vercel-usage-report.mjs — تقرير استخدام/أداء لمشروع على Vercel (بمفتاح رسمي فقط)
// ---------------------------------------------------------------------------
// الاستخدام:
//   node scripts/vercel-usage-report.mjs                # أيوت-فايند مشروع فيه "alnokhba"
//   node scripts/vercel-usage-report.mjs --project X    # مشروع محدد بالاسم
// التوكن من scripts/.vercel-token. مفيش أسرار في المخرجات.
import { readFileSync, existsSync } from "node:fs";

const API = "https://api.vercel.com";
function argValue(flag, def) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : def;
}

const token = existsSync("scripts/.vercel-token") ? readFileSync("scripts/.vercel-token", "utf8").trim() : "";
if (!token) { console.error("❌ مفيش توكن — device flow الأول"); process.exit(1); }

async function api(path, teamId) {
  const url = new URL(API + path);
  if (teamId) url.searchParams.set("teamId", teamId);
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
  try { return { status: res.status, ok: res.ok, json: await res.json() }; }
  catch { return { status: res.status, ok: res.ok, json: {} }; }
}

const me = await api("/v2/user");
if (!me.ok) { console.error("❌ التوكن مش شغال"); process.exit(1); }
let teamId = null;
const teams = await api("/v2/teams");
if (teams.ok && teams.json.teams?.length) teamId = teams.json.teams[0].id;

const want = argValue("--project", null);
const projects = await api("/v9/projects?limit=40", teamId);
if (!projects.ok) { console.error("❌ مش قادر أجيب المشاريع:", projects.status); process.exit(1); }
const plist = projects.json.projects ?? [];
const proj = want ? plist.find((p) => p.name === want) : plist.find((p) => /alnokhba/i.test(p.name)) ?? plist[0];
if (!proj) { console.error("❌ مفيش مشروع مطابق"); process.exit(1); }
console.log(`📊 تقرير المشروع: ${proj.name} (${proj.id})`);
console.log(`   أُنشئ: ${new Date(proj.createdAt).toISOString().slice(0, 10)} · آخر نشاط: ${proj.latestDeployments ? "متاح" : "—"}`);

/* ─── النشرات: التكرار + مدة البناء ─── */
const deps = await api(`/v13/deployments?projectId=${proj.id}&limit=100&state=READY,ERROR,CANCELED`, teamId);
if (deps.ok) {
  const list = deps.json.deployments ?? [];
  const now = Date.now();
  const days = list.length ? (now - Math.min(...list.map((d) => d.createdAt))) / 86_400_000 : 0;
  const buildMins = list
    .filter((d) => d.buildingAt && d.ready)
    .map((d) => (d.ready - d.buildingAt) / 60_000);
  const prodCount = list.filter((d) => d.target === "production").length;
  const errCount = list.filter((d) => d.state === "ERROR").length;
  const avg = buildMins.length ? buildMins.reduce((a, b) => a + b, 0) / buildMins.length : 0;
  const total = buildMins.reduce((a, b) => a + b, 0);
  console.log("\n── النشر (آخر 100) ──");
  console.log(`   عدد: ${list.length} خلال ${days.toFixed(1)} يوم = ${(list.length / Math.max(days, 0.5)).toFixed(1)} نشر/يوم`);
  console.log(`   إنتاج: ${prodCount} · فاشل: ${errCount} · متوسط البناء: ${avg.toFixed(1)} دقيقة`);
  console.log(`   إجمالي دقائق البناء: ${Math.round(total)} دقيقة (الحد الشهري على الخطة بيتحسب منها)`);
  // توزيع يومي — أكتر يوم نشر
  const byDay = {};
  for (const d of list) {
    const k = new Date(d.createdAt).toISOString().slice(0, 10);
    byDay[k] = (byDay[k] ?? 0) + 1;
  }
  const top = Object.entries(byDay).sort((a, b) => b[1] - a[1]).slice(0, 3);
  console.log(`   أكتر أيام النشر: ${top.map(([k, v]) => `${k}: ${v}`).join(" · ")}`);
}

/* ─── إعدادات الدوال + الدومينات ─── */
const cfg = await api(`/v13/deployments?projectId=${proj.id}&limit=1&target=production`, teamId);
if (cfg.ok && cfg.json.deployments?.[0]) {
  const d = cfg.json.deployments[0];
  const fnMem = d.projectSettings?.functionMemory ?? null;
  console.log("\n── الإعدادات ──");
  console.log(`   ذاكرة الدوال: ${fnMem ? fnMem + " MB" : "(افتراضي الخطة)"} · Region: ${d.regions?.join(", ") ?? "dc1 (واشنطن الافتراضي)"}`);
  console.log(`   Node: ${d.nodeVersion ?? "?"} · Framework: ${d.framework ?? "nextjs"}`);
}
const doms = await api(`/v9/projects/${proj.id}/domains`, teamId);
if (doms.ok) {
  console.log("   الدومينات: " + ((doms.json.domains ?? []).map((d) => d.name + (d.verified ? "" : " (غير موثّق)")).join(", ") || "—"));
}

/* ─── توصيات محسوبة ─── */
console.log("\n── توصيات محسوبة من الأرقام ──");
if (deps.ok) {
  const list = deps.json.deployments ?? [];
  const days = list.length ? (Date.now() - Math.min(...list.map((d) => d.createdAt))) / 86_400_000 : 1;
  const perDay = list.length / Math.max(days, 0.5);
  const buildMins = list.filter((d) => d.buildingAt && d.ready).map((d) => (d.ready - d.buildingAt) / 60_000);
  const avg = buildMins.length ? buildMins.reduce((a, b) => a + b, 0) / buildMins.length : 0;
  if (perDay > 5) console.log(`   ⚠️ ${perDay.toFixed(1)} نشر/يوم — جمّع التعديلات في commits يومية: توفير متوقع ~${Math.round((perDay - 3) * avg * 30)} دقيقة بناء/شهر`);
  if (errCount) console.log(`   ⚠️ ${errCount} نشر فاشل — كل فشل بيدفع دقايق بناء ببلاش؛ شغّل build محليًا قبل push للـ main`);
  const fnMem = cfg.json?.deployments?.[0]?.projectSettings?.functionMemory;
  if (fnMem && fnMem > 1024) console.log(`   💡 ذاكرة الدوال ${fnMem}MB — جرب 1024MB للراوتس العادية (سعر/إلزام أقل) وسيب العالي للـ AI بس`);
}
console.log("   💡 (الأرقام المالية الدقيقة من: Dashboard → Settings → Usage — الـ API العام مش بيفتحها بدون scope الفواتير)");
