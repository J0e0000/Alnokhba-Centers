import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { handler } from "@/lib/api";
import { createPortalSession } from "@/lib/portal-auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/portal/entry?token=<توكن الدخول الفوري>
 * ------------------------------------------------------------
 * brief الإنتاج (D): بعد التسجيل من الموقع، شاشة النجاح بتعرض زر
 * «افتح بوابة الطالب» بلينك قصير العمر (15 دقيقة، استخدام واحد، مربوط
 * بالطالب). هنا بنقفل الاستخدام ذريًا (updateMany على usedAt: null) —
 * أول من يفوز بالتحديث يكسب، وأي محاولة تانية بترجع للدخول العادي
 * برسالة واضحة. بنجح بنفس نمط جلسة البورتال (createPortalSession —
 * كوكي httpOnly مستقل عن جلسات الموظفين).
 * التوكن opaque (24 بايت hex) — مفيش فيه أي PII ولا كود طالب.
 */
export const GET = handler(async (req: Request) => {
  const url = new URL(req.url);
  const origin = url.origin;
  const token = (url.searchParams.get("token") ?? "").trim();

  const back = NextResponse.redirect(`${origin}/portal?entry=failed`, 303);
  if (!token || token.length > 80) return back;

  // القفل الذري: توكن مستخدم من قبل أو منتهي = صفر صفوف متحدثة → دخول عادي
  const won = await db.portalEntryToken.updateMany({
    where: { token, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (won.count !== 1) return back;

  const row = await db.portalEntryToken.findUnique({
    where: { token },
    select: { studentId: true },
  });
  if (!row) return back;

  await createPortalSession(row.studentId);
  return NextResponse.redirect(`${origin}/portal`, 303);
});
