/**
 * scripts/test-ilearn-seed-local-pg.mjs — اختبار بذر iLearn كاملًا على Postgres حقيقي محلي
 * (embedded-postgres — من غير root ومن غير أي سر سحابي).
 * ------------------------------------------------------------
 * الخطوات: إقلاع سيرفر على 127.0.0.1:5433 → db push لسكيما postgres → تشغيل سكربت البذر
 * مرتين (إثبات أنه آمن للتكرار) → قراءة الناتج والتحقق من الفروع الـ4 + المدير + اللوجو + الثيم.
 * ملاحظة: كل ده على قاعدة test رمادية — مفيش أي تعديل على أي قاعدة حقيقية.
 */
import EmbeddedPostgres from "embedded-postgres";
import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { Client } from "pg";

const PORT = 5433;
const PGDATA = "/tmp/ilearn-pg-test";
const URL = `postgresql://postgres:localtest@127.0.0.1:${PORT}/ilearn_test`;
const masked = URL.replace(/:localtest@/, ":***@");

// نضيف البداية من كل مرة سابقة
rmSync(PGDATA, { recursive: true, force: true });

const pg = new EmbeddedPostgres({
  databaseDir: PGDATA,
  user: "postgres",
  password: "localtest",
  port: PORT,
  persistent: false,
});

async function main() {
  console.log(`🚀 إقلاع Postgres محلي (${masked}) …`);
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("ilearn_test");
  console.log("✓ السيرفر شغال وقاعدة ilearn_test اتعملت");

  // 1) سكيما postgres من prisma — نفس اللي هيتعمل على Supabase حرفيًا
  console.log("\n── 1) prisma db push (schema.postgres) ──");
  execSync(
    `npx prisma db push --schema prisma/schema.postgres.prisma --skip-generate`,
    { env: { ...process.env, DATABASE_URL: URL }, stdio: ["pipe", "pipe", "inherit"] },
  );
  console.log("✓ السكيما اتدفعت");

  // 2) البذر مرتين — التانية لازم تكون upsert آمنة (مفيش سنتر أو مدير مكرر)
  for (let i = 1; i <= 2; i++) {
    console.log(`\n── 2) تشغيل البذر (المرة ${i}) ──`);
    const out = execSync(`npx tsx scripts/seed-ilearn-center.mts --url "${URL}"`, {
      encoding: "utf8",
    });
    console.log(out.trim().split("\n").slice(0, 4).join("\n"));
  }

  // 3) قراءة وتحقق
  const c = new Client({ connectionString: URL });
  await c.connect();
  const centers = await c.query(
    `SELECT id,name,slug,"uiTheme",("logo" IS NOT NULL) AS has_logo,
            profile::jsonb->'branches' AS branches
       FROM "Center"`,
  );
  const users = await c.query(
    `SELECT username,role FROM "User" ORDER BY username`,
  );
  const tables = await c.query(
    `SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'`,
  );

  const row = centers.rows[0];
  const branchLabels = (row.branches || []).map((b) => b.label);
  const checks = [
    ["عدد السنترات = 1 (مفيش تكرار)", centers.rows.length === 1],
    ["الاسم iLearn و slug=ilearn", row.name === "iLearn" && row.slug === "ilearn"],
    ["الثيم yellow", row.uiTheme === "yellow"],
    ["اللوجو محفوظ dataUrl", row.has_logo === true],
    ["الفروع الـ4 موجودة", branchLabels.length === 4],
    ["أسماء الفروع صح", ["الفرع الرئيسي — حلوان","فرع حدائق حلوان","فرع 15 مايو","فرع المعادي"]
      .every((l) => branchLabels.includes(l))],
    ["حساب المدير واحد بس بعد مرتين", users.rows.filter((u) => u.username === "il.manager").length === 1],
    ["المدير دوره MANAGER", users.rows.some((u) => u.username === "il.manager" && u.role === "MANAGER")],
    ["جداول السكيما اتدفعت (>40 جدول)", tables.rows[0].n > 40],
  ];

  console.log("\n── 3) نتائج التحقق ──");
  let pass = 0;
  for (const [label, ok] of checks) {
    console.log(`${ok ? "✅" : "❌"} ${label}`);
    if (ok) pass++;
  }
  console.log(`\nالمجموع: ${pass}/${checks.length}`);
  console.log("فروع السنتر:", branchLabels.join(" · "));
  console.log("مستخدمين:", users.rows.map((u) => `${u.username}(${u.role})`).join(", "));
  console.log("عدد الجداول:", tables.rows[0].n);

  await c.end();
  await pg.stop();
  console.log("\n🧹 السيرفر اتقفل و الداتا الرمادية في /tmp (مش جزء من المشروع)");
  process.exit(pass === checks.length ? 0 : 1);
}

main().catch(async (e) => {
  console.error("فشل الاختبار:", e?.message ?? e);
  try { await pg.stop(); } catch {}
  process.exit(1);
});
