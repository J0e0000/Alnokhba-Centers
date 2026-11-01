/**
 * reset-user-password.mts — إعادة تعيين كلمة سر حساب موجود (وقت ما تحب) + تغيير الاسم المعروض اختياري.
 *
 * الاستخدام:
 *   npx tsx scripts/reset-user-password.mts --user "tc.manager"
 *   npx tsx scripts/reset-user-password.mts --user "tc.manager" --password "MyPass123" --name "مدير سنتر تيتشرز"
 *
 * - يقرأ بيانات الاتصال من scripts/.dbpass + .dbref + .dbhost أو --url "postgresql://…"
 * - لو مكتبتش --password هيتولد واحدة قوية (Nk- + 12 hex) وتتعرض مرة واحدة
 * - نفس صيغة الهاش الرسمية scrypt:salt:hash (64 bytes) — زي src/lib/auth.ts بالظبط
 * - كلمة السر مبتتطبعش في أي رسالة خطأ (mask بـ ***)
 */
import { readFileSync, existsSync } from "node:fs";
import { randomBytes, scryptSync } from "node:crypto";
import pg from "pg";

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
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
    return `postgresql://postgres.${ref}:${encodeURIComponent(pass)}@${host}:5432/postgres`;
  }
  console.error("❌ مفيش بيانات اتصال — اكتب --url أو حط scripts/.dbpass + .dbref + .dbhost");
  process.exit(1);
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

const SECRET_RE = /(Nk-[0-9a-f]{12})/g;
function mask(s: string, secret: string): string {
  return secret ? s.replace(SECRET_RE, "Nk-***").split(secret).join("***") : s;
}

/** اتصال مع fallback: لو session pooler (5432) مليان → transaction pooler (6543) */
async function connect(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  try {
    await client.connect();
    return client;
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    if (msg.includes("EMAXCONN") && url.includes(":5432")) {
      const alt = url.replace(":5432", ":6543");
      console.log("↩️  session pooler مليان — بحوّل لـ transaction pooler (6543)…");
      const c2 = new pg.Client({ connectionString: alt, ssl: { rejectUnauthorized: false } });
      await c2.connect();
      return c2;
    }
    throw e;
  }
}

async function main() {
  const username = argValue("--user")?.trim().toLowerCase();
  const newPassword = argValue("--password");
  const newName = argValue("--name")?.trim();
  if (!username) {
    console.error("❌ ناقص --user <اسم المستخدم>");
    process.exit(1);
  }

  const url = resolveUrl();
  const client = await connect(url);

  const found = await client.query<{ id: string; username: string; name: string; role: string }>(
    `SELECT "id","username","name","role" FROM "User" WHERE "username"=$1 LIMIT 1`,
    [username],
  );
  if (!found.rows.length) {
    console.error(`❌ مفيش حساب باسم "${username}" — اتأكد من الاسم.`);
    await client.end();
    process.exit(1);
  }
  const u = found.rows[0]!;

  const password = newPassword && newPassword.length >= 6 ? newPassword : "Nk-" + randomBytes(6).toString("hex");
  if (newPassword && newPassword.length < 6) {
    console.error("⚠️ كلمة السر المكتوبة أقل من 6 حروف — اتولّدت واحدة قوية بدلها.");
  }

  await client.query(
    `UPDATE "User" SET "passwordHash"=$1${newName ? `, "name"=$3` : ""}, "updatedAt"=now() WHERE "id"=$2`,
    newName ? [hashPassword(password), u.id, newName] : [hashPassword(password), u.id],
  );

  const roleLabel: Record<string, string> = { ADMIN: "أدمن", MANAGER: "مدير سنتر", RECEPTIONIST: "استقبال", TEACHER: "مدرس" };
  console.log("═".repeat(56));
  console.log(`🔑 اتعيدت كلمة سر الحساب بنجاح`);
  console.log(`   الحساب : ${u.username} (${roleLabel[u.role] ?? u.role})`);
  if (newName) console.log(`   الاسم  : ${newName}`);
  console.log(`   كلمة السر الجديدة: ${password}`);
  console.log(`   ⚠️ احفظها دلوقتي — مش هتتعرض تاني.`);
  console.log("═".repeat(56));

  await client.end();
}

main().catch((e) => {
  const msg = String(e instanceof Error ? e.message : e);
  console.error("❌ فشل:", mask(msg, argValue("--password") ?? ""));
  process.exit(1);
});
