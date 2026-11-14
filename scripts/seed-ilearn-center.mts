/**
 * بذر iLearn (آي ليرن) على قاعدة النسخة المباعة (Neon Postgres) — SQL خام عبر pg
 * (نفس نمط seed-teachers-center.mts بالظبط — Prisma client هنا SQLite فقط).
 * ------------------------------------------------------------
 * الاستخدام:
 *   npx tsx scripts/seed-ilearn-center.mts --url "postgresql://…"
 *   npx tsx scripts/seed-ilearn-center.mts            # يجرب env ثم .env.vercel ثم .env
 * ------------------------------------------------------------
 * آمن للتكرار: upsert للسنتر على slug + إنشاء حساب المدير لو مش موجود (ON CONFLICT DO NOTHING).
 * مفيش أي حذف أو استبدال لبيانات موجودة — ومفيش دومين بيتسجل هنا (قرار منصة من الأدمن).
 * الإضافة على نمط تيتشرز: uiTheme="yellow" (عائلة الدهبي/الفحمي بتاعة لوجو iLearn).
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { randomBytes, scryptSync } from "node:crypto";
import { Client } from "pg";
import { ILEARN_CENTER } from "./ilearn-content.ts";

function resolveUrl(arg?: string): string {
  if (arg && arg.includes("://")) return arg;
  const candidates = [
    process.env.DATABASE_URL,
    arg,
    path.join(process.cwd(), ".env.vercel"),
    path.join(process.cwd(), ".env.local"),
    path.join(process.cwd(), ".env"),
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (c.includes("://")) return c;
    try {
      const txt = readFileSync(c, "utf8");
      const m = txt.match(/^DATABASE_URL\s*=\s*["']?(.+?)["']?\s*$/m);
      if (m) return m[1];
    } catch { /* مفيش ملف */ }
  }
  console.error("❌ مش لاقي DATABASE_URL — مرّر --url أو env أو ملف .env.vercel");
  process.exit(1);
}

function sslFor(url: string) {
  if (/sslmode=require|supabase|neon|pooler/i.test(url)) return { rejectUnauthorized: false };
  return undefined;
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

const cuid = () => "c" + randomBytes(12).toString("hex");

async function main(): Promise<void> {
  const urlArg = process.argv[process.argv.indexOf("--url") + 1];
  const url = resolveUrl(urlArg && urlArg.startsWith("--") ? undefined : urlArg);
  const masked = url.replace(/\/\/([^:]+):[^@]+@/, "//$1:***@");
  console.log(`🔌 الهدف: ${masked}`);

  const { center, profile } = ILEARN_CENTER;

  let logo: string | null = null;
  const logoPath = "scripts/ilearn-logo.json";
  if (existsSync(logoPath)) {
    try {
      logo = (JSON.parse(readFileSync(logoPath, "utf8")) as { dataUrl: string }).dataUrl;
    } catch {
      logo = null;
    }
  }

  const client = new Client({ connectionString: url, ssl: sslFor(url) });
  await client.connect();

  // ─── السنتر (upsert على slug) ───
  const res = await client.query<{ id: string }>(
    `INSERT INTO "Center"
       ("id","name","slug","primaryColor","secondaryColor","phone","whatsapp","address",
        "social","slogan","signature","status","profile","uiTheme","logo","createdAt","updatedAt")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'ACTIVE',$12,'yellow',$13, now(), now())
     ON CONFLICT ("slug") DO UPDATE SET
       "name"=EXCLUDED."name",
       "primaryColor"=EXCLUDED."primaryColor",
       "secondaryColor"=EXCLUDED."secondaryColor",
       "phone"=EXCLUDED."phone",
       "whatsapp"=EXCLUDED."whatsapp",
       "address"=EXCLUDED."address",
       "social"=EXCLUDED."social",
       "slogan"=EXCLUDED."slogan",
       "signature"=EXCLUDED."signature",
       "profile"=EXCLUDED."profile",
       "uiTheme"='yellow',
       "logo"=COALESCE(EXCLUDED."logo", "Center"."logo"),
       "updatedAt"=now()
     RETURNING "id"`,
    [
      cuid(), center.name, center.slug, center.primaryColor, center.secondaryColor,
      center.phone, center.whatsapp, center.address,
      JSON.stringify(center.social), center.slogan, center.signature,
      JSON.stringify(profile), logo,
    ],
  );
  const centerId = res.rows[0]!.id;
  console.log(`✓ السنتر: ${center.name} (${center.slug}) — id=${centerId}${logo ? " + اللوجو الرسمي" : " (مفيش ملف لوجو)"} + ثيم yellow`);

  // ─── حساب المدير (لو مش موجود — مبنسخش باسورد حد موجود) ───
  const username = "il.manager";
  const existing = await client.query('SELECT "id" FROM "User" WHERE "username"=$1 LIMIT 1', [username]);
  if (existing.rows.length) {
    console.log(`= حساب المدير موجود خلاص (${username}) — الباسورد ماتغيرش`);
  } else {
    const password = "Il-" + randomBytes(6).toString("hex");
    await client.query(
      `INSERT INTO "User" ("id","centerId","username","passwordHash","name","role","updatedAt")
       VALUES ($1,$2,$3,$4,$5,'MANAGER', now())`,
      [cuid(), centerId, username, hashPassword(password), "مدير iLearn"],
    );
    console.log(`+ حساب المدير: ${username} / ${password}`);
    console.log("  ⚠️ احفظ الباسورد ده — مش هيتعرض تاني، والمدير يغيّره من الشاشة بعد أول دخولة.");
  }

  await client.end();
  console.log("\nالخطوة الجاية: تسجيل الدومين من أدمن المنصة");
  console.log(`  POST /api/admin/tenant-domains { "centerId": "${centerId}", "domain": "<دومين السنتر>" }`);
  console.log("  (سكربت provision-ilearn بيعمل الخطوة دي تلقائيًا على دومين vercel.app)");
}

main().catch(async (e) => {
  console.error("فشل البذر:", e);
  process.exit(1);
});
