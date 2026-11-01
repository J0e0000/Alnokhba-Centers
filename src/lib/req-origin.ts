/**
 * أصل اللينك المطلق من هيدرز الطلب — لتوليد روابط QR تفتح بكاميرا موبايل خارجية.
 * على Vercel هيدرز x-forwarded-host/x-forwarded-proto بييجوا جاهزين؛
 * محليًا بيرجع للـ host مع http. من غير هوست → "" (المستدعي يرجع للتوكن الخام).
 */
export function requestOrigin(req: Request): string {
  const host = (req.headers.get("x-forwarded-host") ?? "").split(",")[0]?.trim()
    || req.headers.get("host") || "";
  if (!host) return "";
  const proto = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim()
    || (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}`;
}

/** لينك بورتال الطالب الكامل — التوكن opaque بدون أي PII، والسكانر الداخلي بيفهمه */
export function studentPortalQrUrl(req: Request, qrToken: string): string {
  const origin = requestOrigin(req);
  return origin ? `${origin}/portal?qr=${qrToken}` : qrToken;
}
