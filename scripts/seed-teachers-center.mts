/**
 * بذر سنتر تيتشرز بالمنهج المصري الكامل (brief الإنتاج ٢.٤) — سكريبت واحد idempotent.
 * ---------------------------------------------------------------
 * القواعد:
 * - بيتنفذ مرة واحدة للسنتر الجديد، والتشغيل التاني بيرفض برسالة واضحة و exit code 1
 *   (الحماية نفسها في الـ API: center-seed-curriculum بيرفض لو السنتر عليه صفوف/مواد).
 * - محدود بـ centerId السنتر المستهدف بالـ slug — مش بيلمس أي سنتر تاني.
 * - ممنوع أي بيانات وهمية: منهج بس (مراحل + 12 صف + شعب + مواد + مصفوفة) —
 *   صفر طلاب، صفر مدرسين، صفر مجموعات، صفر مدفوعات، صفر إعلانات.
 *
 * التشغيل (الأسرار من متغيرات البيئة — ممنوع كتابتها في أي ملف):
 *   NK_ADMIN_USER=... NK_ADMIN_PASS=... npx tsx scripts/seed-teachers-center.mts
 * خيارات:
 *   --slug=teachers-center   معرف السنتر المستهدف (افتراضي: teachers-center)
 *   --dry                    فحص مبدئي بدون كتابة
 *   --base=https://...       عنوان المنصة (افتراضي: الإنتاج)
 */
const BASE = (process.argv.find((a) => a.startsWith("--base="))?.split("=")[1] ?? "https://alnokhba-centers-nine.vercel.app").replace(/\/$/, "");
const SLUG = process.argv.find((a) => a.startsWith("--slug="))?.split("=")[1] ?? "teachers-center";
const DRY = process.argv.includes("--dry");
const USERNAME = process.env.NK_ADMIN_USER ?? "";
const PASSWORD = process.env.NK_ADMIN_PASS ?? "";

if (!USERNAME || !PASSWORD) {
  console.error("مطلوب NK_ADMIN_USER و NK_ADMIN_PASS من متغيرات البيئة — ممنوع أي سر في الملف.");
  process.exit(2);
}

function cookieOf(res: Response): string {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}
async function api(path: string, opts: RequestInit = {}, cookie = "") {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { "Content-Type": "application/json", Origin: BASE, ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
    signal: AbortSignal.timeout(60000),
  });
  let json: Record<string, unknown> | null = null;
  try { json = JSON.parse(await res.text()); } catch { /* html error */ }
  return { status: res.status, json, cookie: cookieOf(res) };
}

async function main() {
  // 1) دخول الأدمن
  const login = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: USERNAME, password: PASSWORD }) });
  if (login.status !== 200) {
    console.error(`فشل دخول الأدمن (${login.status}) — راجع NK_ADMIN_USER/NK_ADMIN_PASS.`);
    process.exit(2);
  }
  const cookie = login.cookie;

  // 2) تحديد السنتر بالـ slug
  const adm = await api("/api/admin", {}, cookie);
  if (adm.status !== 200) {
    console.error(`فشل قراءة لوحة الأدمن (${adm.status}).`);
    process.exit(2);
  }
  const centers = (adm.json?.centers as { id: string; name: string; slug: string }[] | undefined) ?? [];
  const center = centers.find((c) => c.slug === SLUG);
  if (!center) {
    console.error(`مفيش سنتر بالمعرف «${SLUG}» — السنترات الموجودة: ${centers.map((c) => c.slug).join(", ") || "(ولا واحد)"}.`);
    console.error("أنشئ سنتر تيتشرز من لوحة الأدمن (إضافة سنتر) أو عدّل --slug.");
    process.exit(1);
  }
  console.log(`السنتر: ${center.name} (${center.id})`);

  // 3) الفحص المبدئي ثم التنفيذ — الـ API نفسه بيرفض لو السنتر عليه بيانات دراسية
  const dry = await api("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "center-seed-curriculum", centerId: center.id, dryRun: true }),
  }, cookie);
  if (dry.status !== 200) {
    const msg = (dry.json as { error?: string } | null)?.error ?? "فشل الفحص المبدئي";
    console.error(`مرفوض: ${msg}`);
    process.exit(1);
  }
  const created = (dry.json as { created: Record<string, number> }).created;
  console.log(`الفحص المبدئي: هيتضاف ${created.stages} مراحل و${created.grades} صف و${created.streams} شعبة و${created.subjects} مادة و${created.subjectGrades} ربط صف-مادة.`);
  if (DRY) { console.log("وضع --dry: مفيش كتابة حصلت. خلص."); process.exit(0); }

  const run = await api("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "center-seed-curriculum", centerId: center.id }),
  }, cookie);
  if (run.status !== 200) {
    const msg = (run.json as { error?: string } | null)?.error ?? "فشل البذر";
    console.error(`مرفوض: ${msg}`);
    process.exit(1);
  }
  const done = (run.json as { created: Record<string, number> }).created;
  console.log(`تم البذر: ${done.stages} مراحل، ${done.grades} صف، ${done.streams} شعبة، ${done.subjects} مادة، ${done.subjectGrades} ربط صف-مادة.`);
  console.log("الهيكل الدراسي جاهز — بدون أي طلاب أو مدرسين. شغّل السكريبت تاني لو عايز تتأكد: هيرفض بدون تكرار.");
}

main().catch((e) => { console.error("خطأ غير متوقع:", e instanceof Error ? e.message : e); process.exit(2); });
