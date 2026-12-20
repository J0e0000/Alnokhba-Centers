import "server-only";
import { PrismaClient } from "@prisma/client";

/* ============================================================
   حرس ترحيل الإنتاج الذاتي (Self-healing production schema guard)
   ------------------------------------------------------------
   المشكلة الحقيقية (2026-11-15/16): بناء 6e252a7 نشر الكود الجديد لكن
   db push وقت البناء فشل صامت (تصميم vercel-build.sh — البناء بيكمّل
   والنشر الجاي بيعيد المحاولة) → كل استعلامات SessionInstance بيرمي
   «column firstAttendanceAt does not exist» وجميع شاشات الحصص واقفة.
   الدرس الوريث (v1): الحرس الأول كان بياخد pg_advisory_lock (قفل جلسة)
   عبر transaction pooler — كل استعلام على backend مختلف → القفل بيتسرب
   ويتعلق للأبد والمحاولة الجاية بتستنى 20ث وتفشل قبل ما توصل للـALTER.
   التصميم v2 (المطابق للنهج الموثق في vercel-build.sh / docs/PRODUCTION-DB.md):
     1) DDL عبر session pooler (5432 مشتق من 6543 لو الرابط pooler) —
        DDL عبر transaction pooler بيميل للتعليق (عطل مزمن موثق).
     2) كل حاجة جوه $transaction واحدة: pg_advisory_xact_lock بيتحرر
        تلقائيًا مع commit — مفيش تسريب قفل حتى لو العملية اتحطمت.
     3) عميل قصير العمر بيتقفل فورًا ($disconnect) — مفيش pool عالق.
     4) idempotent بالكامل: ADD COLUMN IF NOT EXISTS + CREATE UNIQUE
        INDEX IF NOT EXISTS + لقاط ازدواج تاريخي من غير حذف أي سجل.
   - فشل الحرس مايقفلش التطبيق — لوج صريح بأمر الإصلاح اليدوي.
   - SQLite (تطوير/اختبار): بيتخطى فورًا — مخططها بيتدار بـ prisma db push.
============================================================ */

const ADVISORY_LOCK_KEY = 918_273_645;
const GUARD_INDEX_NAME = "SessionInstance_date_scheduleId_key";

let ensurePromise: Promise<boolean> | null = null;

/** idempotent لكل عملية — بتتشغل مرة واحدة عند الإقلاع (postgres فقط) */
export function ensureProductionSchema(): Promise<boolean> {
  if (!process.env.DATABASE_URL?.startsWith("postgres")) return Promise.resolve(false);
  ensurePromise ??= runGuard().catch((e) => {
    ensurePromise = null; // فشل → الإقلاع الجاي (عملية جديدة) يحاول تاني
    throw e;
  });
  return ensurePromise;
}

/** رابط الـDDL: لو transaction pooler (6543) → نشتق session pooler (5432)
 *  (نفس المستخدم/الباسورد على Supabase — البورت بس بيتغير) عشان الـDDL
 *  ميستناش على pgbouncer transaction mode. غير كده: الرابط زي ما هو. */
function ddlUrl(): string {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.startsWith("postgres")) return "";
  return /:6543\//.test(url) ? url.replace(/:6543\//, ":5432/") : url;
}

/** اتصال DDL قصير العمر: pool واحد، timeouts قصيرة عشان فشل سريع بدل تعليق */
function makeDdlClient(url: string): PrismaClient {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return new PrismaClient({ log: ["error"], datasourceUrl: url });
  }
  u.searchParams.set("connection_limit", "1");
  u.searchParams.set("pool_timeout", "10");
  u.searchParams.set("connect_timeout", "10");
  return new PrismaClient({ log: ["error"], datasourceUrl: u.toString() });
}

async function runGuard(): Promise<boolean> {
  const url = ddlUrl();
  if (!url) return false;
  const client = makeDdlClient(url);
  try {
    await client.$transaction(
      async (tx) => {
        // قفل معاملة واحدة — بيتحرر تلقائيًا مع commit/rollback (مفيش تسريب جلسة).
        // درس إنتاجي (2026-11-16): Prisma مش بيعرف يفك ترميز رجوع void —
        // `SELECT pg_advisory_xact_lock(k)` بيرمي «Failed to deserialize column
        // of type 'void'» وبيرجّع المعاملة كلها → نقارن بـIS NULL لرجوع boolean.
        await tx.$queryRawUnsafe(
          `SELECT (pg_advisory_xact_lock(${ADVISORY_LOCK_KEY}) IS NULL) AS locked`,
        );

        // ── 1) العمود الناقص (سباق النشر: كود جديد على مخطط قديم) ──
        // جمل الـDDL/التحديث عبر $executeRawUnsafe (المضبوط للغير استعلامية)
        const colRes = await tx.$queryRawUnsafe<{ exists: boolean }[]>(
          `SELECT EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_name = 'SessionInstance' AND column_name = 'firstAttendanceAt'
           ) AS "exists"`,
        );
        if (!colRes[0]?.exists) {
          await tx.$executeRawUnsafe(
            `ALTER TABLE "SessionInstance" ADD COLUMN IF NOT EXISTS "firstAttendanceAt" TIMESTAMP(3)`,
          );
          console.log("[db-guard] العمود SessionInstance.firstAttendanceAt اتضاف لقاعدة الإنتاج ✅");
        }

        // ── 1-ب) عمود موجة الإدارة (عطل 2026-12-20): Expense.createdByName
        // مش موجودة في قاعدة الإنتاج → كل شاشات الحسابات/المصروفات بترمي
        // «column does not exist». نفس النمط: فحص information_schema + إضافة
        // idempotent (العمود nullable — الصفوف القديمة تفضل null والواجهة بتتعامل معها).
        const expRes = await tx.$queryRawUnsafe<{ exists: boolean }[]>(
          `SELECT EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_name = 'Expense' AND column_name = 'createdByName'
           ) AS "exists"`,
        );
        if (!expRes[0]?.exists) {
          await tx.$executeRawUnsafe(
            `ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "createdByName" TEXT`,
          );
          console.log("[db-guard] العمود Expense.createdByName اتضاف لقاعدة الإنتاج ✅");
        }

        // ── 2) ازدواج تاريخي على (date, scheduleId)؟ الأقدم يفضل، الأحدث يتفصلل ──
        const dupRes = await tx.$queryRawUnsafe<{ c: bigint }[]>(
          `SELECT count(*) AS c FROM (
             SELECT id, ROW_NUMBER() OVER (PARTITION BY date, "scheduleId" ORDER BY "createdAt" ASC, id ASC) rn
             FROM "SessionInstance" WHERE "scheduleId" IS NOT NULL
           ) t WHERE t.rn > 1`,
        );
        const dupCount = Number(dupRes[0]?.c ?? 0);
        if (dupCount > 0) {
          await tx.$executeRawUnsafe(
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
        await tx.$executeRawUnsafe(
          `CREATE UNIQUE INDEX IF NOT EXISTS "${GUARD_INDEX_NAME}" ON "SessionInstance" ("date", "scheduleId")`,
        );
      },
      { timeout: 15_000, maxWait: 8_000 },
    );
    return true;
  } finally {
    await client.$disconnect().catch(() => {});
  }
}
