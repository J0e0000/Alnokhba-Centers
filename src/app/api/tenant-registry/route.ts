import { ok, handler, fail } from "@/lib/api";
import { verifiedTenantDomains } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/**
 * GET /api/tenant-registry?host=<host> — إجابة بنعم/لا عن هوست واحد فقط.
 * ------------------------------------------------------------
 * تغيير أمني (26 ديسمبر 2026 — brief الإنتاج F1): الراوت القديم كان عام
 * وبرجّع *كل* الهوستات الموثّقة في المنصة — تسريب معلومات مستأجرين.
 * - مطلوب هيدر داخلي x-nk-internal: 1 — بس الـmiddleware هو اللي بيناديه
 *   (الهيدر لوحده مش سر، فالفايدة الحقيقية إن الرد بقى إجابة منطقية
 *   عن هوست واحد، مش قايمة — توقيع مشترك مطلوب لو حاب تضيف طبقة ثانية).
 * - ?host=<host> → { verified: boolean } — مفيش أي قايمة بترجع خلاص.
 * - من غير ?host= أو من غير الهيدر الداخلي → 404 (مش 401 — مفيش حاجة
 *   نأكد وجودها لأي حد بره).
 * الكاش: استجابة صغيرة (boolean) — no-store عشان تعديل دومين يوصل فورًا
 * (الكاش الحقيقي 60ث موجود في الـmiddleware نفسه لكل isolate).
 */
export const GET = handler(async (req: Request) => {
  if (req.headers.get("x-nk-internal") !== "1") {
    return fail("Not found.", 404);
  }
  const url = new URL(req.url);
  const host = (url.searchParams.get("host") ?? "").trim().toLowerCase();
  if (!host) {
    return fail("Not found.", 404);
  }
  const domains = await verifiedTenantDomains();
  const verified = domains.some((d) => (d.domain ?? "").trim().toLowerCase() === host);
  return ok({ verified });
});
