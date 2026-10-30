/**
 * اختبارات وضع النسخة المفردة (NK_SINGLE_TENANT=1) — نموذج "النسخة المباعة":
 * نشر كامل مخصص لسنتر واحد، مفيش هوست منصة — حتى *.vercel.app بيتعامل كمستأجر
 * لازم يتسجل في TenantDomain، وغير المسجل بيتحجب (fail-closed).
 * ------------------------------------------------------------
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/single-tenant-copy.mts
 */
import { PrismaClient } from "@prisma/client";
import { startTestServer, type TestServer } from "./harness.mts";

let db: PrismaClient;
let srv: TestServer;
let passed = 0, failed = 0;
const failures: string[] = [];
let baseUrl = "";
let centerId = "";

const COPY_HOST = "teachers-copy.vercel.app";
const PLATFORM_HOST = "alnokhba-centers-nine.vercel.app";
const STRANGER_HOST = "stranger.vercel.app";

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

async function call(path: string, host: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { "content-type": "application/json", "x-forwarded-host": host, ...(init.headers as Record<string, string> ?? {}) },
    signal: AbortSignal.timeout(15000),
  });
}

async function main(): Promise<void> {
  console.log("\n=== وضع النسخة المفردة (NK_SINGLE_TENANT=1) — نموذج النسخة المباعة ===");
  process.env.NK_SINGLE_TENANT = "1"; // لازم قبل startTestServer (بيرث env)
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  // بذر سنتر "المشتري" + دومينه الموثّق
  const stamp = Date.now().toString(36);
  const center = await db.center.create({
    data: {
      name: `سنتر النسخة ${stamp}`,
      slug: `copy-${stamp}`,
      primaryColor: "#F59E0B",
      secondaryColor: "#1F2937",
      status: "ACTIVE",
    },
  });
  centerId = center.id;
  await db.tenantDomain.create({
    data: { centerId, domain: COPY_HOST, verified: true, verifiedAt: new Date() },
  });

  // 1) الدومين الموثّق: "/" بتخدم موقع السنتر نفسه
  const root = await call("/", COPY_HOST);
  check("الدومين الموثّق: / بترد 200", root.status === 200, `status=${root.status}`);
  const rootText = await root.text().catch(() => "");
  check("الدومين الموثّق: / بتعرض موقع السنتر (اسمه ظهر)", rootText.includes(`سنتر النسخة ${stamp}`), "الاسم ماظهرش في الصفحة");
  check("الدومين الموثّق: مفيش تسريب صفحة المنصة", !rootText.includes("طبقة إدارة واحدة"), "hero المنصة ظهر");
  check("الدومين الموثّق: فوتر النسخة بيعرّف بالمنصة (powered-by مقصود)", rootText.includes("مشغّل بمنصة"));
  check("دومين موثّق: هيدر المستأجر مضبوط", root.headers.get("x-nk-tenant-host") === COPY_HOST);

  // 2) /center-home مباشرة على الدومين الموثّق
  const home = await call("/center-home", COPY_HOST);
  check("الدومين الموثّق: /center-home بتشتغل", home.status === 200, `status=${home.status}`);

  // 3) هوست المنصة نفسه بيتحجب في وضع النسخة (مفيش إعفاء vercel.app)
  const platform = await call("/", PLATFORM_HOST);
  check("هوست المنصة القديم: متحجب (404) في وضع النسخة", platform.status === 404, `status=${platform.status}`);
  check("هوست المنصة القديم: مفيش محتوى موقع السنتر", !(await platform.text().then((t) => t.includes(`سنتر النسخة ${stamp}`)).catch(() => false)));

  // 4) هوست غريب بيتحجب زي أي وضع
  const stranger = await call("/", STRANGER_HOST);
  check("هوست غريب: 404 (fail-closed)", stranger.status === 404, `status=${stranger.status}`);
  check("هوست غريب: هيدر الحجب موجود", stranger.headers.get("x-nk-blocked-host") === "1");

  // 5) مسارات التحقق المفتوحة لسه شغالة على أي هوست
  const registry = await call("/api/tenant-registry", STRANGER_HOST);
  check("registry: مفتوح حتى على هوست مجهول", registry.status === 200, `status=${registry.status}`);
  const regJson = (await registry.json().catch(() => null)) as { hosts?: string[] } | null;
  check("registry: الدومين الموثّق ظاهر فيه", !!regJson?.hosts?.includes(COPY_HOST), JSON.stringify(regJson?.hosts ?? []).slice(0, 120));

  // 6) بانل المدير/الأدمن بيوصله من الدومين الموثّق (صفحة الدخول بتتفتح)
  const login = await call("/login", COPY_HOST);
  check("الدومين الموثّق: صفحة الدخول متاحة", login.status === 200, `status=${login.status}`);

  console.log(`\nالنتيجة: ${passed} نجح / ${failed} فشل`);
  if (failures.length) {
    console.error("إخفاقات:\n" + failures.map((f) => `  - ${f}`).join("\n"));
  }
}

main()
  .catch((e) => { failed++; console.error("❌ انهيار الاختبار:", e); process.exitCode = 1; })
  .finally(async () => {
    try { await db?.$disconnect(); } catch {}
    try { await srv?.stop(); } catch {}
    process.exitCode = failed ? 1 : 0;
  });
