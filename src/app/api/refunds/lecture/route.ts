import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireManager, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { toEGP } from "@/lib/normalize";
import { notifyStaff } from "@/lib/staff-notify";
import {
  lectureCancellationRows, applyLecturePolicy, executeRefund, refundIdemKey,
  type LecturePolicy, type RefundPolicy,
} from "@/lib/refunds";

export const dynamic = "force-dynamic";

/**
 * GET /api/refunds/lecture?sessionId=&policy=A..E&cashSharePercent=
 * ------------------------------------------------------------
 * معاينة الإلغاء قبل التأكيد: كل طالب مستحق + المبلغ والطريقة بالضبط
 * (spec §2: «The manager must see the exact amount and method for every student
 * before confirming») — قراءة فقط، مفيش أي تنفيذ هنا.
 */
export const GET = handler(async (req: Request) => {
  const user = await requireManager();
  const url = new URL(req.url);
  const sessionId = url.searchParams.get("sessionId") ?? "";
  const policy = (url.searchParams.get("policy") ?? "A") as LecturePolicy;
  const cashSharePercent = parseFloat(url.searchParams.get("cashSharePercent") ?? "50");

  const plan = await lectureCancellationRows(db, user.centerId, sessionId);
  if (!plan.session) throw new ApiError("الحصة دي مش موجودة في سنترك.", 404);
  const { rows, totals } = applyLecturePolicy(plan.rows, policy, { cashSharePercent });

  return ok({
    session: plan.session,
    policy,
    rows: rows.map((r) => ({
      studentId: r.studentId, studentName: r.studentName, studentCode: r.studentCode,
      paid: r.paid, charged: r.charged, cash: r.cash, wallet: r.wallet, chargeVoid: r.chargeVoid,
    })),
    totals,
    // دفتر الدرج المتوقع: الجزء النقدي بيخرج فعلًا وقت التأكيد
    cashImpact: totals.cash,
    message: plan.session.status !== "OPEN"
      ? "الحصة مش مفتوحة — المعاينة للعرض بس، التنفيذ للمفتوحة بس."
      : "المعاينة جاهزة — راجع المبلغ والطريقة لكل طالب قبل التأكيد.",
  });
});

type ExecuteBody = {
  sessionId?: string;
  policy?: LecturePolicy;
  cashSharePercent?: number;
  overrides?: Record<string, { cashEgp?: number | string; walletEgp?: number | string }>;
  reason?: string;
  confirmText?: string;
};

/**
 * POST /api/refunds/lecture — إلغاء محاضرة مع تنفيذ سياسة الاسترداد (spec §2)
 * ------------------------------------------------------------
 * A: 100% نقدي    B: 100% محفظة    C: منقسم (نسبة نقدي)    D: قرار لكل طالب    E: بدون استرداد*
 * * E محمية بمفتاح قدرة مفعّل (no_refund_on_cancel) + تأكيد كتابي صريح.
 * التنفيذ: ترانزاكشن واحدة — صف Refund مستقل لكل طالب (idemKey محصور بالحصة+الطالب
  → إعادة الضغط بترجّع نفس النتيجة بدون ازدواج) + عكس خصومات الحضور + الحصة تتعلم CANCELLED.
 */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<ExecuteBody>(req);
  const sessionId = String(body.sessionId ?? "");
  const policy = (body.policy ?? "A") as LecturePolicy;
  const reason = String(body.reason ?? "").trim();
  if (!sessionId) throw new ApiError("حدد الحصة المطلوب إلغاؤها.");
  if (!["A", "B", "C", "D", "E"].includes(policy)) throw new ApiError("السياسة مش معروفة.", 400);
  if (reason.length < 3) throw new ApiError("اكتب سبب الإلغاء (3 حروف على الأقل) — التدقيق محتاجه.");

  // سياسة E — لا استرداد: مفعّلة + تأكيد كتابي صريح (ممنوع تكون صامتة أبدًا)
  if (policy === "E") {
    const cap = await db.centerCapability.findFirst({
      where: { centerId: user.centerId, key: "no_refund_on_cancel", enabled: true },
      select: { id: true, config: true },
    });
    if (!cap) throw new ApiError("سياسة «بدون استرداد» مش مفعلة للسنتر — فعّلها من إعدادات القدرات أولًا.", 400);
    if (body.confirmText !== "أؤكد الإلغاء بدون استرداد") {
      throw new ApiError("اكتب تأكيد الإلغاء بالحرف: «أؤكد الإلغاء بدون استرداد».", 400);
    }
  }

  // تحويل قرار D من جنيه لقرش + فحص الحدود قبل الدخول للترانزاكشن
  let overrides: Record<string, { cash: number; wallet: number }> | undefined;
  if (policy === "D") {
    overrides = {};
    for (const [sid, o] of Object.entries(body.overrides ?? {})) {
      const cash = toPiastresSafe(o?.cashEgp);
      const wallet = toPiastresSafe(o?.walletEgp);
      if (cash < 0 || wallet < 0) throw new ApiError("مبالغ القرار الفردية لازم تكون أرقام موجبة.");
      overrides[sid] = { cash, wallet };
    }
  }
  const cashSharePercent = Math.min(Math.max(Number(body.cashSharePercent ?? 50) || 50, 0), 100);

  const { results, label } = await db.$transaction(async (tx) => {
    const plan = await lectureCancellationRows(tx, user.centerId, sessionId);
    if (!plan.session) throw new ApiError("الحصة دي مش موجودة في سنترك.", 404);
    if (plan.session.status !== "OPEN") throw new ApiError("الحصة مش مفتوحة — الإلغاء للمفتوحة بس (409).", 409);

    const { rows } = applyLecturePolicy(plan.rows, policy, { cashSharePercent, overrides });
    const executedRows: { studentId: string; refundId: string; amount: number; cash: number; wallet: number; replayed: boolean }[] = [];

    for (const r of rows) {
      if (r.cash + r.wallet === 0 && !r.chargeVoid) continue; // مفيش أي أثر مالي للطالب ده
      const res = await executeRefund(tx, {
        centerId: user.centerId, studentId: r.studentId, sessionId,
        amount: r.cash + r.wallet, cashAmount: r.cash, walletAmount: r.wallet,
        policy: `LECTURE_${policy}` as RefundPolicy,
        reason: `إلغاء محاضرة (${plan.session.label}) — ${reason}`,
        requestedById: user.id, requestedByName: user.name,
        decidedById: user.id, decidedByName: user.name,
        idemKey: refundIdemKey(user.centerId, sessionId, r.studentId),
        chargeVoids: r.chargeVoid ? r.chargeTxns.map((c) => ({ chargeTxnId: c.id, amount: c.amount })) : [],
      });
      if (!res.ok) throw new ApiError(res.error, res.code === "EXCEEDS" ? 409 : 400);
      executedRows.push({ studentId: r.studentId, refundId: res.refundId, amount: res.amount, cash: res.cashAmount, wallet: res.walletAmount, replayed: res.replayed });
    }

    // القفل الشرطي للحصة — أي إلغاء متزامن تاني بيرجع 409 (والترانزاكشن بترجع كاملة)
    const claim = await tx.sessionInstance.updateMany({
      where: { id: sessionId, centerId: user.centerId, status: "OPEN" },
      data: { status: "CANCELLED" },
    });
    if (claim.count !== 1) throw new ApiError("الحصة اتلغت قبل لحظات — مفيش تنفيذ مزدوج (409).", 409);

    return { results: executedRows, label: plan.session.label };
  });

  const totalCash = results.reduce((a, r) => a + r.cash, 0);
  const totalWallet = results.reduce((a, r) => a + r.wallet, 0);

  await logAudit({
    user,
    action: "إلغاء محاضرة مع استردادات",
    entity: "SESSION_INSTANCE",
    entityId: sessionId,
    after: { policy, studentsAffected: results.length, cash: totalCash, wallet: totalWallet, refunds: results.map((r) => r.refundId) },
    reason: `إلغاء ${label} — ${reason}`,
  });
  await notifyStaff(user.centerId, {
    type: "SYSTEM",
    title: `إلغاء محاضرة — سياسة ${policy}`,
    body: `${user.name} لغى «${label}»: ${results.length} مستحق، ${toEGP(totalCash).toLocaleString("en-EG")} ج نقدًا + ${toEGP(totalWallet).toLocaleString("en-EG")} ج رصيد. السبب: ${reason}`,
    link: "accounting", refId: sessionId,
  }, { exceptUserId: user.id });

  return ok({
    ok: true,
    cancelled: true,
    policy,
    studentsAffected: results.length,
    totals: { cash: totalCash, wallet: totalWallet },
    refunds: results,
    message: `الحصة اتلغت — ${results.length} طالب مستحق: ${toEGP(totalCash).toLocaleString("en-EG")} ج نقدًا + ${toEGP(totalWallet).toLocaleString("en-EG")} ج رصيد.`,
  }, { status: 201 });
});

function toPiastresSafe(v: number | string | undefined): number {
  if (v === undefined || v === null || v === "") return 0;
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  if (!isFinite(n)) throw new ApiError("اكتب المبالغ أرقام صح.", 400);
  return Math.round(n * 100);
}
