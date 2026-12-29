import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireModule } from "@/lib/entitlements";
import { requireCenterUser, requireManager, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { toPiastres, toEGP } from "@/lib/normalize";
import { hasPermission } from "@/lib/permissions";
import { studentBalance } from "@/lib/finance";
import { executeRefund, refundableRemaining, refundIdemKey } from "@/lib/refunds";
import { notifyStaff } from "@/lib/staff-notify";
import { randomUUID } from "node:crypto";

export const dynamic = "force-dynamic";

/**
 * GET /api/refunds — ملخص الاستردادات + التواريخ (spec §5 Financial Dashboard)
 * ------------------------------------------------------------
 * ?summary=1        → تجميعات بالحالة (totals / cash / wallet / partial / pending / failed)
 * ?studentId=…      → تاريخ استرداد طالب
 * ?sessionId=…      → تاريخ استرداد محاضرة (إلغاء جماعي)
 * ?format=csv       → تصدير CSV (مدير)
 * فحص المدير سيرفر — مش إخفاء زرار.
 */
export const GET = handler(async (req: Request) => {
  const user = await requireManager();
  const url = new URL(req.url);
  const studentId = url.searchParams.get("studentId");
  const sessionId = url.searchParams.get("sessionId");
  const format = url.searchParams.get("format");

  const where: Record<string, unknown> = { centerId: user.centerId };
  if (studentId) where.studentId = studentId;
  if (sessionId) where.sessionId = sessionId;

  const [rows, byStatus] = await Promise.all([
    db.refund.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 }),
    db.refund.groupBy({
      by: ["status"],
      _sum: { amount: true, cashAmount: true, walletAmount: true },
      _count: { _all: true },
      where: { centerId: user.centerId },
    }),
  ]);

  // استردادات جزئية: SINGLE مرتبطة بدفعة ومبلغها أقل من الدفعة الأصلية
  const origIds = [...new Set(rows.filter((r) => r.origTxnId).map((r) => r.origTxnId!))];
  const origs = origIds.length
    ? await db.studentTransaction.findMany({ where: { id: { in: origIds } }, select: { id: true, amount: true } })
    : [];
  const origAmount = new Map(origs.map((o) => [o.id, o.amount]));
  const partialCount = rows.filter(
    (r) => r.status === "COMPLETED" && r.origTxnId && r.policy === "SINGLE" && origAmount.has(r.origTxnId) && r.amount < origAmount.get(r.origTxnId)!,
  ).length;

  const totals = Object.fromEntries(
    byStatus.map((a) => [
      a.status,
      { count: a._count._all, amount: a._sum.amount ?? 0, cash: a._sum.cashAmount ?? 0, wallet: a._sum.walletAmount ?? 0 },
    ]),
  );

  const studentIds = [...new Set(rows.map((r) => r.studentId))];
  const students = studentIds.length
    ? await db.student.findMany({ where: { id: { in: studentIds } }, select: { id: true, name: true, code: true } })
    : [];
  const studentMap = new Map(students.map((s) => [s.id, s]));

  // تصدير CSV — تقرير مالي (مدير)
  if (format === "csv") {
    const header = "RF_ID,DATE,STUDENT_CODE,STUDENT,AMOUNT_EGP,CASH_EGP,WALLET_EGP,POLICY,STATUS,BY";
    const lines = rows.map((r) =>
      [
        r.id, r.createdAt.toISOString().slice(0, 10), studentMap.get(r.studentId)?.code ?? "",
        `"${(studentMap.get(r.studentId)?.name ?? "").replace(/"/g, "'")}"`,
        (r.amount / 100).toFixed(2), (r.cashAmount / 100).toFixed(2), (r.walletAmount / 100).toFixed(2),
        r.policy, r.status, `"${r.decidedByName ?? r.requestedByName}"`,
      ].join(","),
    );
    return new Response("\uFEFF" + [header, ...lines].join("\n"), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="refunds-${new Date().toISOString().slice(0, 10)}.csv"` },
    });
  }

  return ok({
    totals: {
      ...totals,
      PARTIAL_COUNT: partialCount,
    },
    refunds: rows.map((r) => ({
      id: r.id, amount: r.amount, cashAmount: r.cashAmount, walletAmount: r.walletAmount,
      policy: r.policy, status: r.status, origTxnId: r.origTxnId, sessionId: r.sessionId,
      approvalId: r.approvalId, reason: r.reason,
      requestedByName: r.requestedByName, decidedByName: r.decidedByName,
      completedAt: r.completedAt, reversedAt: r.reversedAt, reversalId: r.reversalId,
      createdAt: r.createdAt,
      student: studentMap.get(r.studentId) ? { id: r.studentId, name: studentMap.get(r.studentId)!.name, code: studentMap.get(r.studentId)!.code } : null,
      partial: r.origTxnId && origAmount.has(r.origTxnId) ? r.amount < origAmount.get(r.origTxnId)! : false,
    })),
  });
});

type CreateBody = {
  studentId?: string;
  origTxnId?: string;
  cashEgp?: number | string;
  walletEgp?: number | string;
  reason?: string;
};

/**
 * POST /api/refunds — استرداد مباشر (كامل/جزئي/منقسم) من المدير أو مصرّح بـREFUND_PAYMENT
 * ------------------------------------------------------------
 * - cashEgp  = اللي بيخرج من الدرج فعلًا → قيد REFUND سالب CASH.
 * - walletEgp = الجزء اللي بيفضل رصيد للطالب (record-only — مفيش حركة دفتر).
 * - الحماية: المبلغ التراكمي على نفس الدفعة ≤ قيمة الدفعة (executeRefund يفحص داخل الترانزاكشن).
 * - الحماية (free-form بدون دفعة أصلية): الاسترداد النقدي ≤ رصيد الطالب الحالي.
 * - Idempotency-Key هيدر → نفس الطلب معاد = نفس النتيجة بدون تسجيل مزدوج.
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  await requireModule(user.centerId, "finance", user);
  if (!hasPermission(user, "REFUND_PAYMENT")) {
    throw new ApiError("الاسترداد المباشر محتاج صلاحية «استرداد الدفعات» — أو قدّم طلب موافقة من ملف الطالب.", 403);
  }
  const body = await readJson<CreateBody>(req);
  const studentId = String(body.studentId ?? "");
  const origTxnId = body.origTxnId ? String(body.origTxnId) : null;
  const reason = String(body.reason ?? "").trim();
  if (!studentId) throw new ApiError("اختار الطالب الأول.");
  if (reason.length < 3) throw new ApiError("اكتب سبب الاسترداد (3 حروف على الأقل) — التدقيق محتاجه.");

  const student = await db.student.findFirst({ where: { id: studentId, centerId: user.centerId }, select: { id: true, name: true, code: true } });
  if (!student) throw new ApiError("الطالب ده مش موجود في سنترك.", 404);

  const parseEgp = (v: number | string | undefined): number => {
    if (v === undefined || v === null || v === "") return 0;
    const n = typeof v === "string" ? parseFloat(v) : Number(v);
    if (!isFinite(n) || n < 0) throw new ApiError("المبالغ لازم أرقام موجبة.");
    return toPiastres(n);
  };
  const cashAmount = parseEgp(body.cashEgp);
  const walletAmount = parseEgp(body.walletEgp);
  const amount = cashAmount + walletAmount;
  if (amount <= 0) throw new ApiError("اكتب مبلغ الاسترداد (نقدًا أو محفظة).");
  if (amount > 10_000_000) throw new ApiError("المبلغ ده كبير بشكل غير منطقي — راجعه تاني.");

  // حماية free-form: استرداد نقدي بدون دفعة أصلية ≤ رصيد الطالب الحالي
  const before = await studentBalance(studentId);
  if (!origTxnId && cashAmount > Math.max(before, 0)) {
    throw new ApiError(`الرصيد الحالي (${toEGP(Math.max(before, 0)).toLocaleString("en-EG")} ج) مش كفاية لاسترداد نقدي بالمبلغ ده — الاسترداد النقدي بيخصم من الرصيد.`, 400);
  }

  const clientKey = (req.headers.get("idempotency-key") || "").trim().slice(0, 120) || null;
  const idemKey = clientKey ?? `refund:${user.centerId}:free:${studentId}:${randomUUID()}`;

  const result = await db.$transaction(async (tx) => {
    return executeRefund(tx, {
      centerId: user.centerId, studentId,
      origTxnId, amount, cashAmount, walletAmount,
      policy: "SINGLE",
      reason,
      requestedById: user.id, requestedByName: user.name,
      decidedById: user.id, decidedByName: user.name,
      idemKey,
    });
  });
  if (!result.ok) throw new ApiError(result.error, result.code === "EXCEEDS" ? 409 : 400);

  const after = before - result.cashAmount;

  await logAudit({
    user,
    action: AUDIT.REFUND_ISSUED,
    entity: "REFUND",
    entityId: result.refundId,
    before: origTxnId ? { origTxn: origTxnId } : { balanceBefore: before },
    after: { amount: result.amount, cash: result.cashAmount, wallet: result.walletAmount, student: student.name, balanceAfter: after, replayed: result.replayed },
    reason,
  });

  // إشعار الطالب (best-effort)
  try {
    await db.studentNotification.create({
      data: {
        centerId: user.centerId, studentId,
        type: "REFUND", title: "استرداد فلوس",
        body: `اتعمل لك استرداد بمبلغ ${toEGP(result.amount).toLocaleString("en-EG")} ج — ${result.walletAmount > 0 && result.cashAmount === 0 ? "اتضاف لرصيدك" : `${toEGP(result.cashAmount).toLocaleString("en-EG")} ج نقدًا`}.`,
      },
    });
  } catch { /* best-effort */ }

  return ok({
    refund: { id: result.refundId, amount: result.amount, cashAmount: result.cashAmount, walletAmount: result.walletAmount, replayed: result.replayed, status: "COMPLETED" },
    before, after, balance: after,
    message: result.replayed
      ? "الاسترداد ده اتسجل قبل كده بنفس المفتاح — مفيش تنفيذ مزدوج ✅"
      : `تم الاسترداد: ${toEGP(result.cashAmount).toLocaleString("en-EG")} ج نقدًا${result.walletAmount > 0 ? ` + ${toEGP(result.walletAmount).toLocaleString("en-EG")} ج رصيد` : ""}`,
  }, { status: 201 });
});

type ReverseBody = { id?: string; reason?: string };

/**
 * PATCH /api/refunds — عكس استرداد مكتمل (REVERSED — spec §3)
 * ------------------------------------------------------------
 * الاسترداد العكسي = قيود مضادة (النقد بيرجع للدرج كـPAYMENT، رصيد المحفظة بيتخصم)
 * + صف REVERSAL مربوط بالأصل — الأصل بيتعلّم REVERSED وعمره ما بيمسح.
 */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  await requireModule(user.centerId, "finance", user);
  const body = await readJson<ReverseBody>(req);
  const id = String(body.id ?? "");
  const reason = String(body.reason ?? "").trim();
  if (!id) throw new ApiError("حدد الاسترداد المطلوب عكسه.");
  if (reason.length < 3) throw new ApiError("اكتب سبب العكس (3 حروف على الأقل).");

  const original = await db.refund.findFirst({ where: { id, centerId: user.centerId } });
  if (!original) throw new ApiError("الاسترداد مش موجود في سنترك.", 404);
  if (original.status === "REVERSED" || original.reversalId) throw new ApiError("الاسترداد ده متعكس قبل كده (409).", 409);
  if (original.status !== "COMPLETED") throw new ApiError("العكس متاح للاستردادات المكتملة بس.", 400);

  const before = await studentBalance(original.studentId);

  const reversalId = await db.$transaction(async (tx) => {
    // claim شرطي — ضد عكسين متزامنين (الترانزاكشن بيرجع لو فشل بعدها)
    const claim = await tx.refund.updateMany({
      where: { id, status: "COMPLETED", reversalId: null },
      data: { status: "REVERSED", reversedAt: new Date(), decidedById: user.id, decidedByName: user.name },
    });
    if (claim.count !== 1) throw new ApiError("الاسترداد ده اتغير قبل لحظات — حدّث الصفحة (409).", 409);

    let cashPayTxnId: string | null = null;
    if (original.cashAmount > 0) {
      const pay = await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: original.studentId,
          sessionId: original.sessionId,
          type: "PAYMENT", amount: original.cashAmount, method: "CASH",
          reason: `رجوع استرداد — ${reason}`,
          refTxnId: original.cashTxnId,
          createdBy: user.id,
        },
        select: { id: true },
      });
      cashPayTxnId = pay.id;
    }
    if (original.walletAmount > 0) {
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: original.studentId,
          sessionId: original.sessionId,
          type: "ADJUSTMENT", amount: -original.walletAmount, method: null,
          reason: `خصم رصيد استرداد مرجَع — ${reason}`,
          refTxnId: null,
          createdBy: user.id,
        },
      });
    }

    const rev = await tx.refund.create({
      data: {
        centerId: user.centerId, studentId: original.studentId,
        origTxnId: original.origTxnId, sessionId: original.sessionId,
        amount: original.amount, cashAmount: original.cashAmount, walletAmount: original.walletAmount,
        policy: "REVERSAL", status: "COMPLETED",
        cashTxnId: cashPayTxnId,
        idemKey: `refund:rev:${original.id}`,
        reason: `عكس الاسترداد ${original.id}: ${reason}`,
        requestedById: user.id, requestedByName: user.name,
        decidedById: user.id, decidedByName: user.name,
        processedAt: new Date(), completedAt: new Date(),
      },
      select: { id: true },
    });
    await tx.refund.update({ where: { id: original.id }, data: { reversalId: rev.id } });
    return rev.id;
  });

  const after = before + original.cashAmount - original.walletAmount;

  await logAudit({
    user, action: "عكس استرداد", entity: "REFUND", entityId: id,
    before: { status: "COMPLETED", amount: original.amount },
    after: { status: "REVERSED", reversalId, reason },
    reason,
  });
  await notifyStaff(user.centerId, {
    type: "SYSTEM",
    title: "عكس استرداد",
    body: `${user.name} عكس استرداد بمبلغ ${toEGP(original.amount).toLocaleString("en-EG")} ج — السبب: ${reason}`,
    link: "accounting", refId: id,
  }, { exceptUserId: user.id });

  return ok({ ok: true, status: "REVERSED", reversalId, balance: after, message: "تم عكس الاسترداد — القيود المضادة اتسجلت والأصل محفوظ." });
});
