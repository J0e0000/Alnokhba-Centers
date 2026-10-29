import { PrismaClient } from "@prisma/client";

/* ============================================================
   مصنع قواعد بيانات المستأجرين (DB-per-center) — مسار opt-in.
   الافتراضي: قاعدة مشتركة واحدة + عزل centerId (الوضع الحالي المُختبر).
   السنتر اللي dedicatedDb=true له → dbUrlEnv = اسم متغير بيئة بيحمل
   الـ connection string بتاعه (السر عمرك ما بيتخزن في الداتابيز ولا يرجع للعميل).

   استراتيجية الاتصال:
   - PrismaClient واحد لكل مستأجر (مش لكل طلب) — إعادة استخدام ضرورية للأداء
   - كاش LRU بسقف (MAX_CLIENTS): أقدم عميل بيتفصل (disconnect) لو اتعدى السقف
     — حماية من نفاد الاتصالات على serverless
   - connection_limit لكل مستأجر قليل افتراضيًا (5) — مجموع المستأجرين لازم
     يبقى أقل من حد الـ Postgres server (سطر pooler في Supabase ≈ 200)
   - الاتصال بيتعمل lazy — PrismaClient مبيفتحش اتصال قبل أول query
   - ممنوع استعمال هذا الملف لداتا المنصة (registry) — دي في src/lib/db.ts

   ⚠️ مسار الترحيل لسنتر موجود موثق في docs/TENANCY.md §ترحيل سنتر لقاعدة مخصصة —
   بيتم بتصدير صفوف centerId=X واستيرادها في القاعدة الجديدة قبل تفعيل dedicatedDb.
============================================================ */

const MAX_CLIENTS = 8;
const DEFAULT_LIMIT = 5;

type TenantClient = { prisma: PrismaClient; url: string; lastUsed: number };

const globalForTenantDb = globalThis as unknown as {
  __nkTenantClients?: Map<string, TenantClient>;
};

function store(): Map<string, TenantClient> {
  if (!globalForTenantDb.__nkTenantClients) globalForTenantDb.__nkTenantClients = new Map();
  return globalForTenantDb.__nkTenantClients;
}

function buildClient(url: string): PrismaClient {
  return new PrismaClient({
    datasources: { db: { url } },
    log: process.env.NK_TENANT_DB_DEBUG === "1" ? ["error", "warn"] : ["error"],
  });
}

/** فصل أقدم عميل لو الكاش عدّى السقف — حماية نفاد الاتصالات */
function evictIfNeeded() {
  const s = store();
  if (s.size <= MAX_CLIENTS) return;
  const oldest = [...s.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
  if (!oldest) return;
  const [key, entry] = oldest;
  s.delete(key);
  entry.prisma.$disconnect().catch(() => { /* الفصل عند الإخلاء مش حرج */ });
}

/** سقف اتصالات Postgres لكل مستأجر لو الـ URL مش محدده (بيتحط تلقائيًا) */
function withConnectionLimit(url: string): string {
  if (!url.startsWith("postgres") || /[?&]connection_limit=/.test(url)) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}connection_limit=${DEFAULT_LIMIT}`;
}

/**
 * عميل Prisma لقاعدة سنتر مخصصة، بالمفتاح = centerId (أو أي مفتاح ثابت للمستأجر).
 * urlEnv هو اسم متغير البيئة اللي فيه الـ connection string — لو مش موجود بيترمي
 * خطأ واضح (مفيش fallback صامت لداتا تانية).
 */
export function getTenantPrisma(centerId: string, urlEnv: string): PrismaClient {
  if (!centerId || !urlEnv) throw new Error("tenant-db: centerId و urlEnv مطلوبين");
  const raw = process.env[urlEnv];
  if (!raw) throw new Error(`tenant-db: متغير البيئة «${urlEnv}» مش متسطّب — رافض الفتح بدون قاعدة (مفيش fallback صامت)`);
  const url = withConnectionLimit(raw);
  const s = store();
  const existing = s.get(centerId);
  if (existing && existing.url === url) {
    existing.lastUsed = Date.now();
    evictIfNeeded();
    return existing.prisma;
  }
  if (existing) {
    // الرابط اتغير (لف دوران مفاتيح) — افصل القديم وابنِ جديد
    s.delete(centerId);
    existing.prisma.$disconnect().catch(() => { /* ignore */ });
  }
  const client = buildClient(url);
  s.set(centerId, { prisma: client, url, lastUsed: Date.now() });
  evictIfNeeded();
  return client;
}

/** فحص جاهزية سنتر لقاعدة مخصصة — بيستخدمه /api/admin وصفحة الحالة (من غير تسريب أسرار) */
export function tenantDbReadiness(center: { dedicatedDb: boolean; dbUrlEnv: string | null }): {
  dedicated: boolean; envName: string | null; envConfigured: boolean;
} {
  if (!center.dedicatedDb) return { dedicated: false, envName: null, envConfigured: false };
  const envName = center.dbUrlEnv ?? null;
  return { dedicated: true, envName, envConfigured: !!envName && !!process.env[envName] };
}

/** إغلاق كل اتصالات المستأجرين (للاختبار/الإطفاء النظيف) */
export async function closeAllTenantClients(): Promise<void> {
  const s = store();
  await Promise.all([...s.values()].map((e) => e.prisma.$disconnect().catch(() => undefined)));
  s.clear();
}

/** DEFAULT_LIMIT مكشوف للاختبار والوثائق */
export const TENANT_DB_DEFAULT_CONNECTION_LIMIT = DEFAULT_LIMIT;
