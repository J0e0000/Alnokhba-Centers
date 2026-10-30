import { db } from "@/lib/db";

/* ============================================================
   سجل المستأجرين (Tenant Registry) — المصدر الوحيد لتحويل Host → centerId.
   - الدومين الوحيد الموثوق = ديسكتوب المنصة (env) + الدومينات الموثّقة في TenantDomain
   - النتيجة بتتخزن في كاش داخلي (60ث) عشان مفيش query لكل طلب
   - مفيش أي أسرار هنا — أسماء وألوان ولوغو عامة فقط
   - القرار الأمني: هوست مجهول = null = الطبقات العليا تمنعه (middleware)
============================================================ */

export type TenantPublic = {
  centerId: string;
  name: string;
  slug: string;
  logo: string | null;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string | null;
  slogan: string | null;
};

/** وضع النسخة المفردة (NK_SINGLE_TENANT=1) — نشر مخصص لسنتر مشتري نسخة من الكود:
 *  مفيش هوست منصة على Vercel — كل هوست غير localhost لازم يتوثّق في TenantDomain. */
export function isSingleTenantMode(): boolean {
  return process.env.NK_SINGLE_TENANT === "1";
}

/** هوستات المنصة نفسها (مش مستأجرين) — بيئة النشر + التطوير */
export function platformHosts(): string[] {
  const envHosts = (process.env.NK_PLATFORM_HOSTS ?? "")
    .split(",")
    .map((h) => normalizeHost(h))
    .filter(Boolean);
  if (isSingleTenantMode()) {
    // نسخة سنتر: localhost بس للتطوير — مفيش vercel.app منصة
    return [...new Set(["localhost", "127.0.0.1", "[::1]", ...envHosts])].filter(Boolean);
  }
  const vercel = normalizeHost(process.env.NK_PLATFORM_VERCEL_HOST ?? "alnokhba-centers-nine.vercel.app");
  return [...new Set(["localhost", "127.0.0.1", "[::1]", vercel, ...envHosts])].filter(Boolean);
}

/** تطبيع الهوست: lowercase، شيل المنفذ والنقطة الأخيرة، شيل x-forwarded host الزوائد */
export function normalizeHost(raw: string | null | undefined): string {
  if (!raw) return "";
  let h = String(raw).trim().toLowerCase();
  h = h.split(",")[0]!.trim(); // أول عنصر في سلسلة البروكسي
  if (h.startsWith("http://")) h = h.slice(7);
  if (h.startsWith("https://")) h = h.slice(8);
  if (h.includes("/")) h = h.split("/")[0]!;
  if (h.includes(":")) h = h.split(":")[0]!; // منفذ (IPv6 المقوص لازم يبقى مقلّف قبلها — حالة نادرة بره التطوير)
  if (h.endsWith(".")) h = h.slice(0, -1);
  return h;
}

type RegistryEntry = { centerId: string; domain: string };

let cache: { at: number; list: RegistryEntry[] } | null = null;
const CACHE_MS = 60_000;

/** قايمة الدومينات الموثّقة (كاش 60ث — writes بتبوّظ الكاش) */
export async function verifiedTenantDomains(): Promise<RegistryEntry[]> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache.list;
  const list = await db.tenantDomain.findMany({
    where: { verified: true, center: { status: "ACTIVE" } },
    select: { centerId: true, domain: true },
  });
  cache = { at: now, list };
  return list;
}

/** إبطال الكاش بعد إضافة/توثيق/مسح دومين */
export function invalidateTenantCache(): void {
  cache = null;
}

/** هوست → مستأجر، أو null لو مش مستأجر موثّق (وممكن يكون هوست المنصة — استخدم isPlatformHost الأول) */
export async function resolveTenantByHost(host: string): Promise<TenantPublic | null> {
  const h = normalizeHost(host);
  if (!h) return null;
  const list = await verifiedTenantDomains();
  const hit = list.find((d) => d.domain === h);
  if (!hit) return null;
  const center = await db.center.findUnique({
    where: { id: hit.centerId },
    select: {
      id: true, name: true, slug: true, logo: true,
      primaryColor: true, secondaryColor: true, accentColor: true,
      slogan: true, status: true,
    },
  });
  if (!center || center.status !== "ACTIVE") return null;
  return {
    centerId: center.id,
    name: center.name,
    slug: center.slug,
    logo: center.logo,
    primaryColor: center.primaryColor,
    secondaryColor: center.secondaryColor,
    accentColor: center.accentColor,
    slogan: center.slogan,
  };
}

/** هل الهوست ده تابع للمنصة نفسها (مش مستأجر)؟ */
export function isPlatformHost(host: string): boolean {
  const h = normalizeHost(host);
  return platformHosts().includes(h);
}
