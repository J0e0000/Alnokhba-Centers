import { NextRequest, NextResponse } from "next/server";

/* ============================================================
   حاجز الدومينات (Host Gate) — أول طبقة دفاع للـ multi-tenancy:
   - هوست المنصة (env + localhost) → مرّ عادي
   - دومين سنتر موثّق → مرّ + اعلِم السيرفر بمركزه عبر x-nk-tenant-center
   - هوست مجهول → مسموح له *فقط* بمسار التحقق (إثبات ملكية) وصفحة الحجب،
     وأي حاجة تانية rewrite لصفحة الحجب (404 فعليًا) — مفيش وصول لداتا
   - الـ registry بيتجاب مرة لكل isolate (كاش 60ث) مش لكل طلب
   - فشل الـ registry: هوست المنصة يعدي (fail-open محسوب)، الهوست المجهول يتحجب
     (fail-closed — أمان أولًا)
============================================================ */

const PLATFORM_HOSTS = (process.env.NK_PLATFORM_HOSTS ?? "")
  .split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
const VERCEL_HOST = (process.env.NK_PLATFORM_VERCEL_HOST ?? "alnokhba-centers-nine.vercel.app").toLowerCase();
// وضع النسخة المفردة (NK_SINGLE_TENANT=1) — نشر مخصص لسنتر مشتري نسخة من الكود:
// مفيش "هوست منصة" على Vercel خلاص — كل هوست غير localhost لازم يتوثّق في
// TenantDomain (fail-closed زي أي دومين مجهول) عشان "/" تتبدل بموقع السنتر.
const SINGLE_TENANT = process.env.NK_SINGLE_TENANT === "1";

/** المسارات اللي بتشتغل على أي هوست (حتى المجهول) — إثبات الملكية + الصفحة نفسها */
const OPEN_PATHS = ["/api/tenant/verify", "/api/tenant-registry", "/blocked-host"];

type CacheEntry = { at: number; hosts: Set<string> };
let registryCache: CacheEntry | null = null;
const REGISTRY_TTL_MS = 60_000;

function normalizeHost(raw: string | null | undefined): string {
  if (!raw) return "";
  let h = String(raw).trim().toLowerCase().split(",")[0]!.trim();
  if (h.includes("/")) h = h.split("/")[0]!;
  if (h.includes(":")) h = h.split(":")[0]!;
  if (h.endsWith(".")) h = h.slice(0, -1);
  return h;
}

function isPlatformHost(host: string): boolean {
  return (
    host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "0.0.0.0"
    || (!SINGLE_TENANT && (
        host === VERCEL_HOST
        // دومينات المنصة + روابط preview بتاعة Vercel (بتتحل جوا Vercel نفسه — مش ممكن تُختطف خارجيًا)
        || host.endsWith(".vercel.app")
      ))
    || PLATFORM_HOSTS.includes(host)
    || process.env.NK_ALLOW_ANY_HOST === "1" // escape hatch موثق: self-host/تجارب محلية فقط — ممنوع في الإنتاج
  );
}

/** استعلام سجل الدومينات الموثّقة — كاش لكل isolate مش لكل طلب */
async function verifiedHosts(origin: string): Promise<Set<string> | null> {
  const now = Date.now();
  if (registryCache && now - registryCache.at < REGISTRY_TTL_MS) return registryCache.hosts;
  try {
    const res = await fetch(`${origin}/api/tenant-registry`, {
      headers: { "x-nk-internal": "1" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { hosts?: string[] };
    const hosts = new Set((json.hosts ?? []).map((h) => normalizeHost(h)).filter(Boolean));
    registryCache = { at: now, hosts };
    return hosts;
  } catch {
    return null; // فشل — المتصل يقرر fail-open لأصحاب المنصة / fail-closed للغرباء
  }
}

export async function middleware(req: NextRequest) {
  const host = normalizeHost(req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  const { pathname } = req.nextUrl;

  // ===== حاجز CSRF (فحص Origin) — طبقة مستقلة عن كوكي SameSite =====
  // أي طلب غير آمن (POST/PUT/PATCH/DELETE) وOrigin بتاعه مخالف للهوست → 403.
  // هجمات CSRF المتصفح (form/fetch من موقع تاني) بتبعت Origin دايمًا؛ غيابه
  // (curl/cron/سيرفر-للسيرفر) بيعدي عادي — الفحص «لو موجود لازم يطابق» مش
  // «لازم موجود»، فمفيش كسر لأي عميل شرعي. الفايدة: تغطية المتصفحات اللي
  // بتتجاهل CHIPS/SameSite=None partitioned + حجب form-post العابر للمواقع.
  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
    const originHeader = req.headers.get("origin");
    if (originHeader) {
      let originHost = "";
      try {
        originHost = new URL(originHeader).host.toLowerCase();
      } catch {
        originHost = "__invalid__"; // Origin: null أو مشكّل (iframe مساند/شاذ) → ارفض
      }
      const rawHost = ((req.headers.get("x-forwarded-host") ?? "").split(",")[0] ?? "").trim().toLowerCase()
        || (req.headers.get("host") ?? "").toLowerCase();
      if (originHost === "__invalid__" || (originHost !== rawHost && originHost !== host)) {
        return new NextResponse(
          JSON.stringify({ error: "Cross-origin request rejected." }),
          { status: 403, headers: { "content-type": "application/json" } },
        );
      }
    }
  }

  // مسارات مفتوحة على أي هوست (التحقق/الحجب) — مفيش فيها داتا مستأجرين
  if (OPEN_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next();
  }

  if (isPlatformHost(host)) return NextResponse.next();

  const hosts = await verifiedHosts(req.nextUrl.origin);
  if (hosts?.has(host)) {
    // دومين سنتر موثّق — الصفحة الرئيسية "/" تتبدل بموقع السنتر (/center-home)،
    // والقرار النهائي للداتا بيفضل من الجلسة على السيرفر.
    if (pathname === "/") {
      const home = req.nextUrl.clone();
      home.pathname = "/center-home";
      home.search = "";
      // الهوست بيتمرر صراحةً في request headers — الـ x-forwarded-host الأصلي
      // مش مضمون يعدّي على الطلب المعاد توجيهه داخلياً (بيطلع 404 خطأ).
      const reqHeaders = new Headers(req.headers);
      reqHeaders.set("x-nk-tenant-host", host);
      const homeRes = NextResponse.rewrite(home, { request: { headers: reqHeaders } });
      homeRes.headers.set("x-nk-tenant-host", host);
      return homeRes;
    }
    const res = NextResponse.next();
    res.headers.set("x-nk-tenant-host", host);
    return res;
  }

  // هوست مجهول أو الـ registry فاشل → حجب كامل (404 حقيقية + صفحة ودّية)
  const url = req.nextUrl.clone();
  url.pathname = "/blocked-host";
  url.search = "";
  return NextResponse.rewrite(url, {
    status: 404,
    headers: { "x-nk-blocked-host": "1", "x-robots-tag": "noindex, nofollow" },
  });
}

export const config = {
  // كل حاجة ما عدا الأصول الثابتة — الملفات العامة بتتخدم على أي هوست بدون داعي للفحص
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon-192.png|icon-512.png|apple-touch-icon.png|robots.txt|sitemap.xml|manifest.json|sw.js).*)",
  ],
};
