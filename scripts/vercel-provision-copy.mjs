// scripts/vercel-provision-copy.mjs — إنشاء مشروع Vercel خاص بنسخة سنتر (نموذج النسخة المباعة)
// ---------------------------------------------------------------------------
// الاستخدام:
//   node scripts/vercel-provision-copy.mjs                     # إنشاء المشروع + env + ربط Git
//   node scripts/vercel-provision-copy.mjs --deploy            # + نشر production من main على GitHub
//   node scripts/vercel-provision-copy.mjs --project tc        # اسم مشروع مختلف (افتراضي: teacherscenter)
//
// التوكن من scripts/.vercel-token (device flow). الـ DATABASE_URL من
// scripts/.dbpass + .dbref + .dbhost أو env DATABASE_URL.
// مفيش أي سر بيتطبع في المخرجات — كل الحساس متقنّع بـ ***.
import { readFileSync, existsSync } from "node:fs";

const API = "https://api.vercel.com";
const ORG = "J0e0000";
const REPO = "Alnokhba-Centers";

function argValue(flag, def = undefined) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : def;
}
const PROJECT = argValue("--project", "teacherscenter");
const DEPLOY = process.argv.includes("--deploy");

const token = existsSync("scripts/.vercel-token") ? readFileSync("scripts/.vercel-token", "utf8").trim() : "";
if (!token) { console.error("❌ مفيش توكن — شغّل scripts/vercel_device_start.mjs ثم vercel_device_poll.mjs الأول"); process.exit(1); }

function dbUrl() {
  if (process.env.DATABASE_URL?.includes("://")) return process.env.DATABASE_URL;
  if (existsSync("scripts/.dbpass") && existsSync("scripts/.dbref") && existsSync("scripts/.dbhost")) {
    const pass = readFileSync("scripts/.dbpass", "utf8").trim();
    const ref = readFileSync("scripts/.dbref", "utf8").trim();
    const host = readFileSync("scripts/.dbhost", "utf8").trim();
    // transaction pooler (6543) — الشكل الرسمي للتشغيل على سيرفرلس (docs/PRODUCTION-DB.md §3):
    // pgbouncer=true يوقف prepared statements + connection_limit=1 لكل instance.
    // الـ DDL (db push) بيمر تلقائيًا على 5432 من vercel-build.sh — متخليش الرابط 5432 هنا
    // (session mode بيتقفل عند 15 عميل والنسخ السخنة على Vercel بتستهلكها كلها → EMAXCONNSESSION).
    return `postgresql://postgres.${ref}:${pass}@${host}:6543/postgres?sslmode=require&pgbouncer=true&connection_limit=1`;
  }
  return "";
}

async function api(path, { method = "GET", body, teamId } = {}) {
  const url = new URL(API + path);
  if (teamId) url.searchParams.set("teamId", teamId);
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
  return { status: res.status, ok: res.ok, json };
}

const mask = (s, secret) => (secret ? s.split(secret).join("***") : s);
const db = dbUrl();
const dbSecret = db ? decodeURIComponent(new URL(db).password || "") : "";

let failures = 0;

/* ─── 1) التحقق من التوكن + الفريق ─── */
console.log("[1/6] 🔑 التحقق من التوكن…");
const me = await api("/v2/user");
if (!me.ok) { console.error("❌ التوكن مش شغال:", JSON.stringify(me.json).slice(0, 200)); process.exit(1); }
console.log(`   ✓ المستخدم: ${me.json.user?.username ?? me.json.user?.uid}`);
const teams = await api("/v2/teams");
let teamId = null;
if (teams.ok && teams.json.teams?.length) {
  teamId = teams.json.teams[0].id;
  console.log(`   ✓ الفريق: ${teams.json.teams[0].name ?? teams.json.teams[0].slug} (${teamId})`);
}

/* ─── 2) إنشاء المشروع (أو استخدام الموجود) ─── */
console.log(`\n[2/6] 📦 إنشاء المشروع "${PROJECT}"…`);
let project = await api("/v2/projects", { method: "POST", teamId, body: { name: PROJECT, framework: "nextjs" } });
if (project.status === 409) {
  console.log("   = المشروع موجود خلاص — هستخدمه");
  project = await api(`/v2/projects/${encodeURIComponent(PROJECT)}`, { teamId });
} else if (!project.ok) {
  console.error("❌ فشل إنشاء المشروع:", JSON.stringify(project.json).slice(0, 300));
  process.exit(1);
} else {
  console.log(`   ✓ اتعمل المشروع (${project.json.id})`);
}
const projectId = project.json.id;
const projectName = project.json.name;
if (projectName !== PROJECT) console.log(`   ℹ️ الاسم الفعلي: ${projectName}`);

/* ─── 3) الدومين المُسند تلقائيًا ─── */
console.log("\n[3/6] 🌐 قراءة الدومين المُسند…");
await new Promise((r) => setTimeout(r, 3000)); // صغير — عشان Vercel يجهز الدومين
const doms = await api(`/v9/projects/${projectId}/domains`, { teamId });
let vercelDomain = "";
if (doms.ok) {
  const list = (doms.json.domains ?? []).map((d) => d.name).filter((n) => n.endsWith(".vercel.app"));
  vercelDomain = list.sort((a, b) => a.length - b.length)[0] ?? "";
}
console.log(`   ${vercelDomain ? "✓ الدومين: https://" + vercelDomain : "⚠️ مفيش دومين vercel.app ظهر — هيتاخد من أول deployment"}`);

/* ─── 4) متغيرات البيئة ─── */
console.log("\n[4/6] ⚙️  ضبط متغيرات البيئة…");
if (!db) {
  console.log("   ⏭️  مفيش DATABASE_URL بعد — هيتضبط لما الباسورد يوصل (مش هينشر من غيره عشان مفيش build فاشل)");
  failures++;
} else {
  const TARGETS = ["production", "preview", "development"];
  async function upsertEnv(key, value, sensitive = true) {
    const created = await api(`/v10/projects/${projectId}/env`, {
      method: "POST", teamId,
      body: { key, value, type: sensitive ? "encrypted" : "plain", target: TARGETS },
    });
    if (created.ok) return "اضاف";
    // Vercel بيرد ENV_CONFLICT بكود 400 (ومش 409 دايمًا) — الاتنين معناهم: المتغير موجود → حدّثه
    const conflict = created.status === 409
      || (created.status === 400 && JSON.stringify(created.json).includes("ENV_CONFLICT"));
    if (conflict) {
      const list = await api(`/v10/projects/${projectId}/env`, { teamId });
      const hit = (list.json.envs ?? []).find((e) => e.key === key);
      if (hit) {
        const upd = await api(`/v9/projects/${projectId}/env/${hit.id}`, { method: "PATCH", teamId, body: { value, target: TARGETS } });
        return upd.ok ? "اتحدّث" : "فشل التحديث";
      }
      return "موجود (مش لاقي الـ id)";
    }
    return "فشل: " + JSON.stringify(created.json).slice(0, 120);
  }
  console.log(`   DATABASE_URL → ${mask(db.replace(/\/\/([^:]+):[^@]+@/, "//$1:***@"), dbSecret)}`);
  console.log(`   → ${await upsertEnv("DATABASE_URL", db)}`);
  console.log(`   NK_SINGLE_TENANT → ${await upsertEnv("NK_SINGLE_TENANT", "1", false)}`);
  if (vercelDomain) console.log(`   NEXT_PUBLIC_SITE_URL → ${await upsertEnv("NEXT_PUBLIC_SITE_URL", "https://" + vercelDomain, false)}`);
}

/* ─── 5) ربط Git (auto-deploy على كل push لـ main) ─── */
console.log("\n[5/6] 🔗 ربط GitHub (auto-deploy)…");
const link = await api(`/v9/projects/${projectId}/link`, { method: "POST", teamId, body: { org: ORG, repo: REPO, type: "github" } });
if (link.ok) {
  console.log(`   ✓ اتربط: github.com/${ORG}/${REPO} → كل push لـ main بينشر تلقائيًا`);
} else {
  console.log(`   ⚠️ الربط الآلي مانفعش (${link.status}) — الشغل شغال برضه بالنشر اليدوي، أو من الداشبورد: Project → Settings → Git → Connect`);
  console.log("      التفاصيل: " + JSON.stringify(link.json).slice(0, 200));
}

/* ─── 6) نشر (اختياري) ─── */
if (DEPLOY) {
  if (!db) {
    console.log("\n[6/6] ⏭️  مفيش نشر — DATABASE_URL ناقص (مش هنضحك علينا بـ build فاشل)");
  } else {
    console.log("\n[6/6] 🚀 نشر production من main…");
    const dep = await api("/v13/deployments", {
      method: "POST", teamId,
      body: { name: projectId, target: "production", gitSource: { type: "github", org: ORG, repo: REPO, ref: "main" } },
    });
    if (dep.ok) {
      console.log(`   ✓ النشر بدأ: ${dep.json.url ?? dep.json.uid}`);
      console.log("   ⏳ البناء بياخد دقيقة-تلاتة — افتح الدومين بعد شوية");
    } else {
      console.log(`   ❌ النشر مانفعلش: ${JSON.stringify(dep.json).slice(0, 300)}`);
      failures++;
    }
  }
}

console.log("\n" + "═".repeat(56));
console.log("✅ ملخص:");
console.log(`   • المشروع: ${projectName} (${projectId})`);
console.log(`   • الدومين: ${vercelDomain ? "https://" + vercelDomain : "هيتأكد بعد أول نشر"}`);
console.log(`   • env: DATABASE_URL ${db ? "✓" : "مستني الباسورد"} · NK_SINGLE_TENANT=1 ${db ? "✓" : "(هيتضبط مع الـ URL)"}`);
if (vercelDomain) {
  console.log("\nالخطوة الجاية (نسخ الداتا):");
  console.log(`  npx tsx scripts/provision-teachers-copy.mts --domain "${vercelDomain}"`);
  if (vercelDomain !== `${PROJECT}.vercel.app`) {
    console.log(`  ℹ️ ملاحظة: ${PROJECT}.vercel.app كان محجوز عالميًا — Vercel أسند لنا ${vercelDomain}`);
  }
}
process.exit(failures && DEPLOY ? 1 : 0);
