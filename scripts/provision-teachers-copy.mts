/**
 * تجهيز نسخة سنتر كاملة على قاعدة بيانات Supabase جديدة (نموذج "النسخة المباعة")
 * ---------------------------------------------------------------------------
 * بيطبّق نفس خطوات إنتاج المنصة بالترتيب، وكلها idempotent (آمنة للتكرار):
 *   1) schema sync — prisma db push على schema.postgres.prisma (additive-only)
 *   2) بذر سنتر تيتشرز — نفس seed-teachers-center.mts (سنتر + مدير + لوجو)
 *   3) تسجيل دومين النشر في TenantDomain (verified فورًا — النشر تحت سيطرتنا)
 *   4) حساب أدمن للمالك على النسخة (centerId=null = أدمن المنصة للنسخة دي)
 *
 * الاستخدام:
 *   npx tsx scripts/provision-teachers-copy.mts --url "postgresql://…" --domain "xxx.vercel.app"
 *   npx tsx scripts/provision-teachers-copy.mts --domain "xxx.vercel.app"      # يقرأ scripts/.dbpass + .dbref + .dbhost
 *   اختياري: --admin-user <username>   (افتراضي: alnokhba.admin)
 *   اختياري: --extra-domain <domain>   (دومين إضافي، يتكرر — مثلاً دومين حقيقي بعدين)
 *   اختياري: --skip-schema --skip-seed (لإعادة تشغيل خطوة الدومينات بس)
 *   اختياري (نسخ بتوحات تانية — نفس النموذج):
 *     --slug <slug>                    (افتراضي: teachers-express — slug السنتر اللي البذر بيعمله)
 *     --seed-script <path>             (افتراضي: scripts/seed-teachers-center.mts)
 *     --brand <اسم للعرض>              (افتراضي: سنتر تيتشرز)
 *   مثال iLearn: npx tsx scripts/provision-teachers-copy.mts --domain "x.vercel.app" \
 *                --slug ilearn --seed-script scripts/seed-ilearn-center.mts --brand "iLearn"
 *
 * ملاحظة: الباسورد مبيتطبعش في أي رسالة خطأ — بيتقنّع بـ ***.
 */
import { readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { randomBytes, scryptSync } from "node:crypto";
import pg from "pg";

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function resolveUrl(): string {
  const arg = argValue("--url");
  if (arg && arg.includes("://")) return arg;
  if (process.env.DATABASE_URL?.includes("://")) return process.env.DATABASE_URL;
  const passFile = "scripts/.dbpass", refFile = "scripts/.dbref", hostFile = "scripts/.dbhost";
  if (existsSync(passFile) && existsSync(refFile) && existsSync(hostFile)) {
    const pass = readFileSync(passFile, "utf8").trim();
    const ref = readFileSync(refFile, "utf8").trim();
    const host = readFileSync(hostFile, "utf8").trim();
    return `postgresql://postgres.${ref}:${pass}@${host}:5432/postgres`;
  }
  console.error("❌ مفيش connection string — مرّر --url أو حط scripts/.dbpass + .dbref + .dbhost");
  process.exit(1);
}

function mask(s: string, secret?: string): string {
  return secret ? s.split(secret).join("***") : s;
}

const sslFor = (url: string) =>
  /supabase|neon|pooler|sslmode=require/i.test(url) ? { rejectUnauthorized: false } : undefined;

const cuid = () => "c" + randomBytes(12).toString("hex");
const hashPassword = (password: string): string => {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
};

// النسخة المبيعة الافتراضية: سنتر تيتشرز — نسخة تانية بتمرر --slug/--seed-script/--brand
const SLUG = argValue("--slug")?.trim() || "teachers-express";
const SEED_SCRIPT = argValue("--seed-script")?.trim() || "scripts/seed-teachers-center.mts";
const BRAND = argValue("--brand")?.trim() || "سنتر تيتشرز";

async function main(): Promise<void> {
  const url = resolveUrl();
  const secret = decodeURIComponent(new URL(url).password || "");
  const domain = argValue("--domain")?.trim().toLowerCase();
  const extraDomains = process.argv
    .map((a, i) => (a === "--extra-domain" ? process.argv[i + 1]?.trim().toLowerCase() : undefined))
    .filter((d): d is string => !!d);
  const adminUser = argValue("--admin-user")?.trim() || "alnokhba.admin";

  if (!domain) {
    console.error("❌ ناقص --domain <دومين النشر> — مثال: --domain teachers-center-abc.vercel.app");
    process.exit(1);
  }
  const isDomainish = /^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain);
  if (!isDomainish) {
    console.error(`❌ الدومين "${domain}" شكله مش صحيح (مطلوب host زي xxx.vercel.app أو example.com)`);
    process.exit(1);
  }

  console.log("═".repeat(60));
  console.log(`🚀 تجهيز نسخة ${BRAND} على قاعدة جديدة`);
  console.log(`   الهدف: ${mask(url.replace(/\/\/([^:]+):[^@]+@/, "//$1:***@"), secret)}`);
  console.log(`   دومين النشر: ${domain}${extraDomains.length ? " + " + extraDomains.join(", ") : ""}`);
  console.log("═".repeat(60));

  // ─── 1) Schema sync (additive-only — زي vercel-build.sh بالظبط) ───
  if (!hasFlag("--skip-schema")) {
    console.log("\n[1/4] 🏗️  Schema sync (prisma db push — additive only)…");
    try {
      const out = execSync(
        "npx prisma db push --schema=prisma/schema.postgres.prisma --skip-generate",
        { env: { ...process.env, DATABASE_URL: url }, encoding: "utf8", timeout: 240_000, stdio: ["ignore", "pipe", "pipe"] },
      );
      console.log(mask(out.split("\n").filter((l) => /in sync|Done|now in sync|generated/i.test(l)).join("\n") || "تم", secret));
    } catch (e) {
      console.error("❌ فشل schema sync:\n" + mask(String(e instanceof Error ? e.message : e), secret));
      process.exit(1);
    }
  } else console.log("\n[1/4] ⏭️  schema اتخطى (--skip-schema)");

  // ─── 2) بذر السنتر (نفس سكريبت البذر الرسمي — حسب --seed-script) ───
  if (!hasFlag("--skip-seed")) {
    console.log(`\n[2/4] 🌱 بذر ${BRAND} + حساب المدير…`);
    try {
      const out = execSync(`npx tsx ${SEED_SCRIPT}`, {
        env: { ...process.env, DATABASE_URL: url },
        encoding: "utf8",
        timeout: 180_000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      // مخرجات البذر مقصودة إنها تعرض الباسورد مرة واحدة — نطبعها كما هي
      console.log(out.trim());
    } catch (e) {
      const err = e as { stdout?: string; stderr?: string; message?: string };
      console.error("❌ فشل البذر:\n" + mask(String(err.stdout || "") + String(err.stderr || err.message || ""), secret));
      process.exit(1);
    }
  } else console.log("\n[2/4] ⏭️  seed اتخطى (--skip-seed)");

  const client = new pg.Client({ connectionString: url, ssl: sslFor(url) });
  await client.connect();

  // ─── 3) دومينات النشر → TenantDomain (verified) ───
  console.log("\n[3/4] 🌐 تسجيل دومينات النشر…");
  const centerRes = await client.query<{ id: string }>(
    `SELECT "id" FROM "Center" WHERE "slug"=$1 LIMIT 1`, [SLUG],
  );
  if (!centerRes.rows.length) {
    console.error(`❌ مفيش سنتر بالـ slug "${SLUG}" — شغّل البذر الأول (شيل --skip-seed)`);
    await client.end();
    process.exit(1);
  }
  const centerId = centerRes.rows[0]!.id;
  for (const d of [domain, ...extraDomains]) {
    const res = await client.query<{ id: string }>(
      `INSERT INTO "TenantDomain" ("id","centerId","domain","verified","verificationToken","verifiedAt","createdAt")
       VALUES ($1,$2,$3,true,$4,now(),now())
       ON CONFLICT ("domain") DO UPDATE SET
         "centerId"=EXCLUDED."centerId",
         "verified"=true,
         "verifiedAt"=now()
       RETURNING "id"`,
      [cuid(), centerId, d, cuid()],
    );
    console.log(`   ✓ ${d} → verified (id=${res.rows[0]!.id})`);
  }

  // ─── 4) حساب أدمن للمالك (centerId=null = أدمن النسخة) ───
  console.log("\n[4/4] 👑 حساب أدمن المالك…");
  const existingAdmin = await client.query(`SELECT "id" FROM "User" WHERE "username"=$1 LIMIT 1`, [adminUser]);
  if (existingAdmin.rows.length) {
    console.log(`   = حساب الأدمن موجود خلاص (${adminUser}) — الباسورد ماتغيرش`);
  } else {
    const password = "Nk-" + randomBytes(6).toString("hex");
    await client.query(
      `INSERT INTO "User" ("id","centerId","username","passwordHash","name","role","isActive","updatedAt")
       VALUES ($1,NULL,$2,$3,$4,'ADMIN',true, now())`,
      [cuid(), adminUser, hashPassword(password), "مالك منصة النخبة — نسخة السنتر"],
    );
    console.log(`   + حساب الأدمن: ${adminUser} / ${password}`);
    console.log("     ⚠️ احفظ الباسورد ده — مش هيتعرض تاني.");
  }

  // ─── ملخص التحقق ───
  const tables = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'`,
  );
  const domains = await client.query<{ domain: string }>(
    `SELECT "domain" FROM "TenantDomain" WHERE "centerId"=$1 AND "verified"=true ORDER BY "domain"`, [centerId],
  );
  const users = await client.query<{ username: string; role: string }>(
    `SELECT "username","role" FROM "User" ORDER BY "role","username"`,
  );
  const siteFlags = await client
    .query<{ key: string; value: string }>(
      `SELECT key, value FROM "Setting" WHERE key LIKE 'site_%' ORDER BY key`,
    )
    .catch(() => null);
  await client.end();

  console.log("\n" + "═".repeat(60));
  console.log("✅ النسخة جاهزة — ملخص التحقق:");
  console.log(`   • جداول public: ${tables.rows[0]!.n}`);
  console.log(`   • السنتر: ${SLUG} (${centerId})`);
  console.log(`   • دومينات موثّقة: ${domains.rows.map((r) => r.domain).join(", ") || "—"}`);
  console.log(`   • حسابات: ${users.rows.map((r) => `${r.username}(${r.role})`).join(", ")}`);
  if (siteFlags) {
    console.log(`   • مفاتيح site_*: ${siteFlags.rows.map((r) => `${r.key}=${r.value}`).join(", ") || "افتراضي"}`);
  }
  console.log("\nالخطوات الجاية:");
  console.log("  1) نفس الـ DATABASE_URL ده → env في مشروع Vercel الخاص بالنسخة + NK_SINGLE_TENANT=1");
  console.log(`  2) افتح https://${domain} — المفروض موقع السنتر يظهر مباشرة على "/"`);
  console.log("  3) البانل: دخول الأدمن/المدير من نفس الدومين على /login");
}

main().catch((e) => {
  console.error("❌ فشل التجهيز:", e instanceof Error ? e.message : e);
  process.exit(1);
});
