import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { invalidateTenantCache, normalizeHost } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/**
 * إثبات ملكية الدومين (Domain Verification) — المسار الوحيد المفتوح على هوست مجهول.
 * الفلو: إدارة المنصة بتضيف الدومين → بتسلّم صاحب السنتر توكن فريد →
 * صاحب السنتر بيوجّه الدومين للتطبيق (CNAME) وبعدين بيفتح
 * `https://<دومينه>/api/tenant/verify?token=<توكنه>` — الطلب بيوصلك بالهوست
 * اللي جاي منه فعلًا، فالتوكن + الهوست مع بعض = إثبات تحكم حقيقي بالدومين.
 * بعد النجاح الدومين بيتوثّق ومزامنة الكاش بتحصل خلال ≤60ث.
 */
export const GET = handler(async (req: Request) => {
  const url = new URL(req.url);
  const token = (url.searchParams.get("token") ?? "").trim();
  const host = normalizeHost(req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  if (!token || !host) {
    return NextResponse.json({ ok: false, error: "تأكد إنك فاتح الرابط من دومين السنتر نفسه ومعاك التوكن" }, { status: 400 });
  }
  const row = await db.tenantDomain.findUnique({ where: { verificationToken: token }, include: { center: { select: { name: true, status: true } } } });
  if (!row) {
    return NextResponse.json({ ok: false, error: "التوكن مش معروف — اطلب توكن جديد من إدارة المنصة" }, { status: 404 });
  }
  if (row.domain !== host) {
    return NextResponse.json(
      { ok: false, error: `التوكن ده مسجّل للدومين «${row.domain}» — انت فاتح من «${host}». وجّه DNS الأول وبعدين جرّب تاني.` },
      { status: 400 },
    );
  }
  const updated = await db.tenantDomain.update({
    where: { id: row.id },
    data: { verified: true, verifiedAt: new Date() },
  });
  invalidateTenantCache();
  return ok({
    verified: true,
    domain: updated.domain,
    center: row.center.name,
    note: "الدومين اتحقق واتوثّق — هيشتغل خلال دقيقة كأقصى تقدير (انتشار الكاش).",
  });
});
