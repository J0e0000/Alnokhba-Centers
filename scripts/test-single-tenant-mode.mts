/**
 * اختبار سريع لوضع النسخة المفردة (NK_SINGLE_TENANT) — منطق platformHosts فقط.
 * شغّل: npx tsx scripts/test-single-tenant-mode.mts
 */
import { platformHosts, isSingleTenantMode } from "../src/lib/tenant.ts";

let failures = 0;
function check(label: string, cond: boolean) {
  if (cond) console.log(`✓ ${label}`);
  else { console.error(`✗ ${label}`); failures++; }
}

// ─── الوضع الافتراضي (منصة multi-tenant) ───
delete process.env.NK_SINGLE_TENANT;
delete process.env.NK_PLATFORM_HOSTS;
delete process.env.NK_PLATFORM_VERCEL_HOST;
check("افتراضي: مش single-tenant", !isSingleTenantMode());
check("افتراضي: هوست المنصة الافتراضي موجود", platformHosts().includes("alnokhba-centers-nine.vercel.app"));
check("افتراضي: localhost موجود", platformHosts().includes("localhost"));

// ─── وضع النسخة المفردة ───
process.env.NK_SINGLE_TENANT = "1";
check("single-tenant: الوضع مفعّل", isSingleTenantMode());
check("single-tenant: مفيش هوست vercel منصة", !platformHosts().includes("alnokhba-centers-nine.vercel.app"));
check("single-tenant: localhost لسه موجود (تطوير)", platformHosts().includes("localhost"));
check("single-tenant: مفيش wildcard لـ vercel.app", !platformHosts().some((h) => h.includes("vercel.app")));

// ─── env الهوست يفضل محترم في وضع النسخة (لو احتاج المالك يضيف هوست) ───
process.env.NK_PLATFORM_HOSTS = "platform.example.com";
check("single-tenant: NK_PLATFORM_HOSTS لسه بيشتغل", platformHosts().includes("platform.example.com"));

process.exit(failures ? 1 : 0);
