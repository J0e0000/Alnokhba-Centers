/**
 * بذر Teachers Center على ديف SQLite المحلي — لاختبار /center-home والـ preview محلياً.
 * تشغيل: npx tsx scripts/dev-seed-teachers-center.mts
 * آمن للتكرار (upsert) — ومحلي فقط، مالوش أي علاقة بالإنتاج.
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { TEACHERS_CENTER } from "./teachers-center-content.ts";

const db = new PrismaClient();

function hash(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

const LOCAL_DOMAIN = "teachers-center.test";

async function main(): Promise<void> {
  const { center, profile } = TEACHERS_CENTER;

  const logoPath = "scripts/teachers-center-logo.json";
  let logo: string | null = null;
  if (existsSync(logoPath)) {
    try {
      logo = (JSON.parse(readFileSync(logoPath, "utf8")) as { dataUrl: string }).dataUrl;
    } catch {
      logo = null;
    }
  }

  const data = {
    name: center.name,
    slug: center.slug,
    primaryColor: center.primaryColor,
    secondaryColor: center.secondaryColor,
    phone: center.phone,
    whatsapp: center.whatsapp,
    address: center.address,
    slogan: center.slogan,
    signature: center.signature,
    social: JSON.stringify(center.social),
    profile: JSON.stringify(profile),
    ...(logo ? { logo } : {}),
  };
  const row = await db.center.upsert({ where: { slug: center.slug }, create: data, update: data });
  console.log(`✓ سنتر: ${row.name} (${row.slug}) — id=${row.id}`);

  // دومين محلي موثّق لاختبار حاجز الهوست + /center-home عبر x-forwarded-host
  await db.tenantDomain.upsert({
    where: { domain: LOCAL_DOMAIN },
    create: {
      centerId: row.id,
      domain: LOCAL_DOMAIN,
      verified: true,
      verifiedAt: new Date(),
      verificationToken: randomBytes(16).toString("hex"),
    },
    update: { centerId: row.id, verified: true },
  });
  console.log(`✓ دومين محلي موثّق: ${LOCAL_DOMAIN}`);

  const ensureUser = async (username: string, name: string, role: string, centerId: string | null, password: string) => {
    const existing = await db.user.findUnique({ where: { username } });
    if (existing) {
      console.log(`= حساب موجود (الباسورد ماتغيرش): ${username}`);
      return;
    }
    await db.user.create({ data: { username, passwordHash: hash(password), name, role, centerId, isActive: true } });
    console.log(`+ حساب جديد: ${username} / ${password}`);
  };
  await ensureUser("tc.manager", "مدير Teachers Center", "MANAGER", row.id, "TcMgr#2026");
  await ensureUser("tc.admin", "أدمن المنصة (تجارب محلية)", "ADMIN", null, "TcAdmin#2026");

  console.log("\nاختبار الموقع محلياً:");
  console.log(`  curl -s -H "x-forwarded-host: ${LOCAL_DOMAIN}" http://localhost:3000/ | head -50`);
  console.log(`  # أو بعد build: x-forwarded-host: ${LOCAL_DOMAIN} على السيرفر الـ standalone`);
  console.log(`  # معاينة أدمن: /preview/${center.slug} (جلسة tc.admin)`);
  await db.$disconnect();
}

main().catch(async (e) => {
  console.error("فشل البذر:", e);
  await db.$disconnect().catch(() => {});
  process.exit(1);
});
