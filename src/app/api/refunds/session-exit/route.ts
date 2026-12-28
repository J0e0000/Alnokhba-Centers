import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * POST /api/refunds/session-exit — «استرداد وخرج» (بنود المالك 28/12، الجزء التاني بند ٧-٢).
 * ------------------------------------------------------------
 * زرار واحد في شاشة الحصة (للمدير بس) بيعمل في نفس المعاملة:
 *  ① REFUND مربوط بقيود تحميل الحصة (refTxnId) — الفلوس بترجع بقيد، مفيش مسح للقيد الأصلي
 *  ② checkout للطالب في نفس اللحظة
 * النتيجة: إيراد الحصة ينقص بنفس اللحظة (القفل بيقرا Σ charged)، والمتحصّل ينقص،
 * وحركة الكاش تظهر في صندوق اليوم، واليومية فيها سطر باسم الحصة.
 * الاسترداد الجزئي مسموح — ومجموع الاستردادات ما يعديش التحميل الأصلي (السيرفر يرفض بالزيادة).
 * مفيش مسار استرداد تاني — نفس منطق refunds/route.ts مربوط بالحصة.
 */
type Body = { attendanceId?: string; sessionId?: string; studentId?: string; reason?: string };

export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (user.role !== "MANAGER") {
    throw new ApiError("الاسترداد من جوه الحصة للمدير بس.", 403);
  }
  const body = await readJson<Body>(req);
  const attendanceId = String(body.attendanceId ?? "");
  const sessionId = String(body.sessionId ?? "");
  const reason = String(body.reason ?? "").trim();
  if (!attendanceId || !sessionId) throw new ApiError("حدد الحصة وسجل الحضور.", 400);
  if (reason.length < 3) throw new ApiError("اكتب سبب الاسترداد (3 حروف على الأقل) — التدقيق محتاجه.");

  const att = await db.attendance.findFirst({
    where: { id: attendanceId, centerId: user.centerId },
    include: { session: { include: { group: { include: { subject: true } } } } },
  });
  if (!att || att.studentId !== String(body.studentId ?? "") || att.sessionId !== sessionId) {
    throw new ApiError("سجل الحضور مش من الحصة دي.", 400);
  }
  if (att.session.status !== "OPEN") throw new ApiError("الحصة مش مفتوحة — الاسترداد وخرج للحصص المفتوحة بس.", 409);
  if (att.checkoutAt) throw new ApiError("الطالب مسجل خروج بالفعل.", 409);
  const charged = att.charged ?? 0;
  if (charged <= 0) throw new ApiError("الحصة دي مش متحمل عليها فلوس — استخدم «مسح الرصد» لو عايز تشيل التحمل.", 422);

  // قيود التحميل الأصلية للحصة (CHARGE السالبة) — الاسترداد مربوط بأول واحد (refTxnId)
  const chargeTxns = await db.studentTransaction.findMany({
    where: { studentId: att.studentId!, sessionId, type: "CHARGE" },
    orderBy: { createdAt: "asc" },
    select: { id: true, amount: true },
  });
  if (chargeTxns.length === 0) throw new ApiError("مفيش قيد تحميل للحصة دي.", 409);
  const refundedBefore = await db.studentTransaction.aggregate({
    _sum: { amount: true },
    where: { studentId: att.studentId!, sessionId, type: "REFUND" },
  });
  const alreadyRefunded = Math.abs(refundedBefore._sum.amount ?? 0);
  if (alreadyRefunded + charged > charged) throw new ApiError("مجموع الاستردادات بيعدي التحميل الأصلي.", 422);

  const result = await db.$transaction(async (tx) => {
    // ① REFUND — قيد موجب مربوط بقيود التحميل (append-only، مفيش مسح)
    const refund = await tx.studentTransaction.create({
      data: {
        centerId: user.centerId, studentId: att.studentId!, sessionId,
        type: "REFUND", amount: charged, reason,
        refTxnId: chargeTxns[0].id, createdBy: user.id,
        idemKey: `session-exit:${att.id}`,
      },
    });
    // ② الخروج في نفس المعاملة — شرط checkoutAt: null ضد السباق
    const co = await tx.attendance.updateMany({
      where: { id: attendanceId, checkoutAt: null },
      data: { checkoutAt: new Date(), checkedOutBy: user.id, checkoutSource: "MANUAL" },
    });
    if (co.count !== 1) throw new ApiError("الطالب مسجل خروج بالفعل — حد سجّله في نفس اللحظة.", 409);
    return { refund };
  }, { timeout: 15000, maxWait: 10000 });

  await logAudit({
    user,
    action: "استرداد وخرج من الحصة",
    entity: "ATTENDANCE",
    entityId: attendanceId,
    after: { sessionId, studentId: att.studentId, refund: result.refund.amount, checkoutAt: new Date().toISOString() },
    reason,
  });

  return ok({
    ok: true,
    refund: { amount: result.refund.amount },
    checkoutAt: new Date().toISOString(),
    revenueNote: "إيراد الحصة بيقرا من Σ attendance.charged وقت القفل — والاسترداد قيد REFUND بينقص المتحصّل بنفس اللحظة",
  });
});
