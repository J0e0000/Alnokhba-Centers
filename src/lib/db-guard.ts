import "server-only";
import { db } from "@/lib/db";

/* ============================================================
   حرس ترحيل الإنتاج الذاتي (Self-healing production schema guard)
   ------------------------------------------------------------
   المشكلة الحقيقية (2026-11-15): الكود الجديد بيتنشر على Vercel والمخطط
   الجديد مش بيتطبق على Postgres الإنتاجي تلقائيًا → كل استعلام SessionInstance
   بيرمي «column firstAttendanceAt does not exist» والشاشات كلها بتفشل.
   الحل: فحص idempotent عند إقلاع كل نسخة lambda — بيضيف العمود الناقص
   ويلقط ازدواج تاريخي (لو وجد) وبيبني الفهرس الفريد — من غير حذف أي بيانات:
     1) ADD COLUMN IF NOT EXISTS firstAttendanceAt  (عمود إضافي آمن)
     2) لو فيه مكرر (date, scheduleId): الأقدم يفضل مرتبط بالجدول والمكرر
        الأحدث يتفصلل (scheduleId=NULL) — السجل نفسه مبيتمسحش أبدًا
     3) CREATE UNIQUE INDEX IF NOT EXISTS (نفس اسم Prisma الافتراضي عشان
        db push مستقبلاً مايشوفش drift)
   - pg_advisory_lock بيسلسل النسخ المتوازية (كل cold start بيحاول)
   - فشل الحرس مايقفلش التطبيق — لوج صريح بأمر الإصلاح اليدوي
   - SQLite (تطوير/اختبار): بيتخطى فورًا — مخططها بيتدار بـ prisma db push
============================================================ */

const ADVISORY_LOCK_KEY = 918_273_645;
const GUARD_INDEX_NAME = "SessionInstance_date_scheduleId_key";

let ensurePromise: Promise<boolean> | null = null;

/** idempotent لكل عملية — بتتشغل مرة واحدة عند الإقلاع (postgres فقط) */
export function ensureProductionSchema(): Promise<boolean> {
  if (!process.env.DATABASE_URL?.startsWith("postgres")) return Promise.resolve(false);
  ensurePromise ??= runGuard().catch((e) => {
    ensurePromise = null; // فشل → النسخة الجاية تحاول تاني
    throw e;
  });
  return ensurePromise;
}

async function runGuard(): Promise<boolean> {
  await db.$queryRawUnsafe(`SELECT pg_advisory_lock(${ADVISORY_LOCK_KEY})`);
  try {
    // ── 1) العمود الناقص (سباق النشر: كود جديد على مخطط قديم) ──
    const colRes = await db.$queryRawUnsafe<{ exists: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_name = 'SessionInstance' AND column_name = 'firstAttendanceAt'
       ) AS "exists"`,
    );
    if (!colRes[0]?.exists) {
      await db.$queryRawUnsafe(
        `ALTER TABLE "SessionInstance" ADD COLUMN IF NOT EXISTS "firstAttendanceAt" TIMESTAMP(3)`,
      );
      console.log("[db-guard] العمود SessionInstance.firstAttendanceAt اتضاف لقاعدة الإنتاج ✅");
    }

    // ── 2) ازدواج تاريخي على (date, scheduleId)؟ الأقدم يفضل، الأحدث يتفصلل ──
    const dupRes = await db.$queryRawUnsafe<{ c: bigint }[]>(
      `SELECT count(*) AS c FROM (
         SELECT id, ROW_NUMBER() OVER (PARTITION BY date, "scheduleId" ORDER BY "createdAt" ASC, id ASC) rn
         FROM "SessionInstance" WHERE "scheduleId" IS NOT NULL
       ) t WHERE t.rn > 1`,
    );
    const dupCount = Number(dupRes[0]?.c ?? 0);
    if (dupCount > 0) {
      await db.$queryRawUnsafe(
        `WITH dups AS (
           SELECT id FROM (
             SELECT id, ROW_NUMBER() OVER (PARTITION BY date, "scheduleId" ORDER BY "createdAt" ASC, id ASC) rn
             FROM "SessionInstance" WHERE "scheduleId" IS NOT NULL
           ) t WHERE t.rn > 1
         )
         UPDATE "SessionInstance" SET "scheduleId" = NULL WHERE id IN (SELECT id FROM dups)`,
      );
      console.error(`[db-guard] اتلقى ${dupCount} حصة مكررة (نفس اليوم+الجدول) — الأقدم اتربط والمكرر اتحفظ بفصل الجدولة (scheduleId=NULL). يُراجع يدويًا.`);
    }

    // ── 3) الفهرس الفريد — منع ازدواج الحصص نهائيًا (IF NOT EXISTS آمن للتكرار) ──
    await db.$queryRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS "${GUARD_INDEX_NAME}" ON "SessionInstance" ("date", "scheduleId")`,
    );
    return true;
  } finally {
    await db.$queryRawUnsafe(`SELECT pg_advisory_unlock(${ADVISORY_LOCK_KEY})`).catch(() => {});
  }
}
