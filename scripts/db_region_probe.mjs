// scripts/db_region_probe.mjs — تشخيص بدون أي سر: إيه المشاريع الموجودة فعلاً على poolers Supabase
// نستخدم باسورد خاطئ عمدًا: "password authentication failed" = المشروع/اليوزر موجود ✓
// أما "Tenant or user not found" = مفيش مشروع بالـ ref ده على الـ host ده ✗
import pg from "pg";

const BOGUS = "probe-no-secret-" + Math.random().toString(36).slice(2);
const REGIONS = [
  "aws-0-eu-west-2", "aws-0-eu-central-1", "aws-0-eu-west-1", "aws-0-eu-west-3",
  "aws-0-us-east-1", "aws-0-us-east-2", "aws-0-us-west-1", "aws-0-ap-southeast-1",
  "aws-1-eu-west-2", "aws-1-eu-central-1", "aws-1-us-east-1", "aws-2-eu-central-1",
];

async function probe(host, user, label) {
  const url = `postgresql://${user}:${BOGUS}@${host}:5432/postgres`;
  const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 8000 });
  const t0 = Date.now();
  try {
    await c.connect();
    console.log(`${label} @ ${host} → CONNECTED?! (غير متوقع)`);
    await c.end();
  } catch (e) {
    const msg = String(e && e.message || e);
    const ms = Date.now() - t0;
    if (/password authentication failed/i.test(msg)) console.log(`${label} @ ${host} → ✅ موجود (باسورد غلط زي ما متوقع) [${ms}ms]`);
    else if (/tenant or user not found/i.test(msg)) console.log(`${label} @ ${host} → ❌ مش موجود على الـ pooler ده [${ms}ms]`);
    else if (/timeout|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i.test(msg)) console.log(`${label} @ ${host} → ⏳ لا يصل (${msg.split("\n")[0].slice(0, 60)}) [${ms}ms]`);
    else console.log(`${label} @ ${host} → ؟ ${msg.split("\n")[0].slice(0, 90)} [${ms}ms]`);
  } finally { try { await c.end(); } catch {} }
}

const REF_OLD = "postgres.ttydfyqwzkwivucgiegy";
const REF_NEW = "postgres.wztahwufwumachutpful";

console.log("== 1) المرجع المسجل للإنتاج (ttydf) على منطقته الموثقة ==");
await probe("aws-0-eu-west-2.pooler.supabase.com", REF_OLD, "ttydf");

console.log("\n== 2) المرجع من المالك (wztah) — نبحث عن منطقته ==");
for (const r of REGIONS) await probe(`${r}.pooler.supabase.com`, REF_NEW, "wztah");
