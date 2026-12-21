import "server-only";
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";

/* ============================================================
   نواة الاستردادات (spec: Refunds & Cancellation System)
   ------------------------------------------------------------
   معمارية موحّدة فوق الدفاتر الموجودة — مفيش نظام مالي مزدوج:
   - الدفتر = StudentTransaction (رصيد الطالب = مجموع مبالغ موقّعة — مش مخزّن).
   - الاسترداد = قيود جديدة مرتبطة (refTxnId) + صف Refund في سجل الحالة.
   - العكس الكامل (legacy) = payments/reverse — لسه شغال زي ما هو.
   القواعد:
   - COMPLETED عمره ما بيتكتب قبل نجاح القيود — كله في $transaction واحدة.
   - idemKey فريد على مستوى الداتابيز → التنفيذ المزدوج مستحيل (replay يرجّع الأصل).
   - الحد الأقصى للاسترداد من دفعة = قيمة الدفعة − المسترد تراكميًا (كل المصادر).
   - جزء المحفظة مش بيتحرك من الدفتر (الرصيد أصله مجموع الدفتر) — بيتسجل فقط.
============================================================ */

export type Tx = Prisma.TransactionClient;

export const REFUND_STATUSES = [
  "REQUESTED", "PENDING_APPROVAL", "APPROVED", "PROCESSING",
  "COMPLETED", "FAILED", "REJECTED", "REVERSED",
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const REFUND_POLICIES = ["SINGLE", "LECTURE_A", "LECTURE_B", "LECTURE_C", "LECTURE_D", "LECTURE_E", "REVERSAL"] as const;
export type RefundPolicy = (typeof REFUND_POLICIES)[number];

/** الحالات اللي بتحجز جزء من المبلغ القابل للاسترداد (مش مكتملة بعد بس معلقة) */
const ACTIVE_STATUSES = ["PENDING_APPROVAL", "APPROVED", "PROCESSING", "COMPLETED"];

/** مفتاح عدم التكرار الموحّد — نطاق الدفعة أو الحصة أو طلب الموافقة */
export function refundIdemKey(centerId: string, scope: string, studentId: string): string {
  return `refund:${centerId}:${scope}:${studentId}`;
}

/**
 * المتبقي القابل للاسترداد من دفعة أصلية — يجمع كل مصادر الاسترداد:
 *  1) صفوف Refund الرسمية (cash + wallet) للحالات النشطة/المكتملة.
 *  2) قيود REFUND القديمة المرتبطة (reverse route) اللي مش مغطاة بصف Refund.
 * البيانات بتنضف من التداخل عشان ما يحصلش عد مزدوج.
 */
export async function refundableRemaining(
  client: Tx | typeof db,
  centerId: string,
  origTxnId: string,
): Promise<{ original: { id: string; amount: number; studentId: string; sessionId: string | null; method: string | null } | null; refunded: number; remaining: number }> {
  const original = await client.studentTransaction.findFirst({
    where: { id: origTxnId, centerId },
    select: { id: true, amount: true, studentId: true, sessionId: true, method: true, type: true },
  });
  if (!original || original.type !== "PAYMENT") return { original: null, refunded: 0, remaining: 0 };

  const [formal, cashRefunds] = await Promise.all([
    client.refund.findMany({
      where: { centerId, origTxnId, status: { in: ACTIVE_STATUSES } },
      select: { amount: true, cashTxnId: true },
    }),
    client.studentTransaction.findMany({
      where: { centerId, refTxnId: origTxnId, type: "REFUND" },
      select: { id: true, amount: true },
    }),
  ]);

  const linkedCashTxnIds = new Set(formal.flatMap((r) => (r.cashTxnId ? [r.cashTxnId] : [])));
  const formalConsumed = formal.reduce((a, r) => a + r.amount, 0);
  const legacyConsumed = cashRefunds
    .filter((t) => !linkedCashTxnIds.has(t.id))
    .reduce((a, t) => a + Math.abs(t.amount), 0);
  const refunded = formalConsumed + legacyConsumed;
  return { original, refunded, remaining: Math.max(original.amount - refunded, 0) };
}

export type ExecuteRefundArgs = {
  centerId: string;
  studentId: string;
  origTxnId?: string | null;
  sessionId?: string | null;
  approvalId?: string | null;
  amount: number; // إجمالي (قرش موجب) = cashAmount + walletAmount
  cashAmount: number;
  walletAmount: number;
  policy?: RefundPolicy;
  reason: string;
  requestedById: string;
  requestedByName: string;
  decidedById?: string | null;
  decidedByName?: string | null;
  // مفتاح عدم التكرار الخارجي (Idempotency-Key من العميل) — لو مش موجود بيتولد من النطاق
  idemKey?: string | null;
  // عكس خصم حصة (إلغاء محاضرة): قيود ADJUSTMENT موجبة مرتبطة بكل قيد خصم أصلي
  chargeVoids?: { chargeTxnId: string; amount: number }[];
};

export type ExecuteRefundResult =
  | { ok: true; refundId: string; cashTxnId: string | null; walletTxnId: string | null; chargeVoidTxnIds: string[]; replayed: boolean; amount: number; cashAmount: number; walletAmount: number }
  | { ok: false; error: string; code: "INVALID" | "EXCEEDS" };

/**
 * تنفيذ استرداد داخل ترانزاكشن مُدارة من المستدعي — ذرّي وidempotent:
 *  1) صف Refund بحالة PROCESSING (idemKey unique → التكرار يرجّع الأصل).
 *  2) قيد نقدي REFUND سالب CASH (لو cashAmount > 0).
 *  3) قيد عكس خصم ADJUSTMENT موجب (لإلغاء محاضرة عليه خصم).
 *  4) COMPLETED + الطوابع الزمنية — بنفس الترانزاكشن، فشل أي خطوة = rollback كامل.
 */
export async function executeRefund(tx: Tx, args: ExecuteRefundArgs): Promise<ExecuteRefundResult> {
  // ── idempotency أولًا (نفس نمط /api/payments): نفس المفتاح = نفس النتيجة
  // حتى لو إعادة التحقق هترفض دلوقتي (الاسترداد الأصلي كان ناجح وقتها) ──
  const replayKey = args.idemKey?.trim();
  if (replayKey) {
    const existing = await tx.refund.findUnique({
      where: { idemKey: replayKey },
      select: { id: true, cashTxnId: true, walletTxnId: true, chargeVoidTxnId: true, amount: true, cashAmount: true, walletAmount: true },
    });
    if (existing && existing.amount >= 0) {
      return { ok: true, refundId: existing.id, cashTxnId: existing.cashTxnId, walletTxnId: existing.walletTxnId, chargeVoidTxnIds: existing.chargeVoidTxnId ? [existing.chargeVoidTxnId] : [], replayed: true, amount: existing.amount, cashAmount: existing.cashAmount, walletAmount: existing.walletAmount };
    }
  }

  const { centerId, studentId, amount, cashAmount, walletAmount } = args;
  if (amount <= 0 && !(args.chargeVoids && args.chargeVoids.length > 0)) {
    return { ok: false, error: "مبلغ الاسترداد لازم يكون أكبر من صفر.", code: "INVALID" };
  }
  if (cashAmount < 0 || walletAmount < 0 || cashAmount + walletAmount !== amount) {
    return { ok: false, error: "توزيع النقد/المحفظة مش متطابق مع الإجمالي.", code: "INVALID" };
  }
  if (args.origTxnId) {
    const check = await refundableRemaining(tx, centerId, args.origTxnId);
    if (!check.original) return { ok: false, error: "الدفعة الأصلية مش موجودة.", code: "INVALID" };
    if (check.original.studentId !== studentId) return { ok: false, error: "الدفعة الأصلية بتاعة طالب تاني.", code: "INVALID" };
    if (amount > check.remaining) return { ok: false, error: `المبلغ بيتجاوز القابل للاسترداد (المتبقي ${check.remaining} قرش).`, code: "EXCEEDS" };
  }

  const scope = args.origTxnId ?? args.sessionId ?? (args.approvalId ? `ar:${args.approvalId}` : "free");
  const idemKey = args.idemKey?.trim() || refundIdemKey(centerId, scope, studentId);

  let refundRow;
  try {
    refundRow = await tx.refund.create({
      data: {
        centerId, studentId,
        origTxnId: args.origTxnId ?? null,
        sessionId: args.sessionId ?? null,
        approvalId: args.approvalId ?? null,
        amount, cashAmount, walletAmount,
        policy: args.policy ?? "SINGLE",
        status: "PROCESSING",
        idemKey,
        reason: args.reason,
        requestedById: args.requestedById,
        requestedByName: args.requestedByName,
        decidedById: args.decidedById ?? null,
        decidedByName: args.decidedByName ?? null,
        processedAt: new Date(),
      },
      select: { id: true },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      // سباق تنفيذ مزدوج — الطلب التاني بيرجّع الأصل (idempotent replay)
      const existing = await tx.refund.findUnique({
        where: { idemKey },
        select: { id: true, cashTxnId: true, walletTxnId: true, chargeVoidTxnId: true, amount: true, cashAmount: true, walletAmount: true },
      });
      if (existing) {
        return { ok: true, refundId: existing.id, cashTxnId: existing.cashTxnId, walletTxnId: existing.walletTxnId, chargeVoidTxnIds: existing.chargeVoidTxnId ? [existing.chargeVoidTxnId] : [], replayed: true, amount: existing.amount, cashAmount: existing.cashAmount, walletAmount: existing.walletAmount };
      }
    }
    throw e;
  }

  let cashTxnId: string | null = null;
  if (cashAmount > 0) {
    const cashTxn = await tx.studentTransaction.create({
      data: {
        centerId, studentId,
        sessionId: args.sessionId ?? null,
        type: "REFUND",
        amount: -cashAmount,
        method: "CASH",
        reason: args.reason,
        refTxnId: args.origTxnId ?? null,
        createdBy: args.decidedById ?? args.requestedById,
      },
      select: { id: true },
    });
    cashTxnId = cashTxn.id;
  }

  // ── وجة المحفظة (§5): إيداع فعلي في رصيد الطالب — مش تسجيل ورقي
  // ADJUSTMENT موجب method WALLET مرتبط بالدفعة الأصلية — الرصيد بيتحدث فورًا (SUM الليدجر)
  let walletTxnId: string | null = null;
  if (walletAmount > 0) {
    const walletTxn = await tx.studentTransaction.create({
      data: {
        centerId, studentId,
        sessionId: args.sessionId ?? null,
        type: "ADJUSTMENT",
        amount: walletAmount, // موجب — المحفظة بتزيد
        method: "WALLET",
        reason: `استرداد لمحفظة الطالب — ${args.reason}`,
        refTxnId: args.origTxnId ?? null,
        createdBy: args.decidedById ?? args.requestedById,
      },
      select: { id: true },
    });
    walletTxnId = walletTxn.id;
  }

  const chargeVoidTxnIds: string[] = [];
  for (const cv of args.chargeVoids ?? []) {
    if (cv.amount <= 0) continue;
    const voidTxn = await tx.studentTransaction.create({
      data: {
        centerId, studentId,
        sessionId: args.sessionId ?? null,
        type: "ADJUSTMENT",
        amount: cv.amount, // موجب — رصيد بيرجع للطالب
        method: null,
        reason: `عكس خصم حصة ملغاة — ${args.reason}`,
        refTxnId: cv.chargeTxnId,
        createdBy: args.decidedById ?? args.requestedById,
      },
      select: { id: true },
    });
    chargeVoidTxnIds.push(voidTxn.id);
  }

  await tx.refund.update({
    where: { id: refundRow.id },
    data: {
      status: "COMPLETED",
      cashTxnId,
      walletTxnId,
      chargeVoidTxnId: chargeVoidTxnIds.length === 1 ? chargeVoidTxnIds[0] : chargeVoidTxnIds.length > 1 ? JSON.stringify(chargeVoidTxnIds) : null,
      attempt: { increment: 1 },
      completedAt: new Date(),
    },
  });

  return { ok: true, refundId: refundRow.id, cashTxnId, walletTxnId, chargeVoidTxnIds, replayed: false, amount, cashAmount, walletAmount };
}

// ============================================================
// إلغاء محاضرة — السياسات A–E (spec §2)
// Eligible = حضر واتقاضى عليه خصم (CHARGE موجود) أو دفعة ناجحة مسجلة على الحصة.
// المستبعدات: بدون خصم/بدون دفعة/حضور EXCUSED — نفس ما حددت المواصفة.
// ============================================================

export type LecturePolicy = "A" | "B" | "C" | "D" | "E";

export type LectureRow = {
  studentId: string;
  studentName: string;
  studentCode: string;
  paid: number;      // القابل للاسترداد من دفعات الحصة (قرش)
  charged: number;   // الخصم المسجل على الحصة (قرش) — بيتعكس في A–D
  cash: number;      // الجزء النقدي
  wallet: number;    // الجزء اللي بيفضل رصيد
  chargeVoid: boolean;
  chargeTxns: { id: string; amount: number }[]; // قيود الخصم الأصلية (بالقروش الموجبة)
};

export async function lectureCancellationRows(
  client: Tx | typeof db,
  centerId: string,
  sessionId: string,
): Promise<{ session: { id: string; label: string; status: string; date: string; startTime: string } | null; rows: { studentId: string; studentName: string; studentCode: string; paid: number; charged: number; chargeTxns: { id: string; amount: number }[] }[] }> {
  const sess = await client.sessionInstance.findFirst({
    where: { id: sessionId, centerId },
    include: { group: { include: { subject: { select: { name: true } }, grade: { select: { name: true } } } } },
  });
  if (!sess) return { session: null, rows: [] };
  const label = `${sess.group?.grade?.name ?? ""} ${sess.group?.subject?.name ?? ""} — ${sess.date} ${sess.startTime}`.trim();

  // الحضور المؤهل: PRESENT/LATE بمعرف طالب حقيقي
  const attendance = await client.attendance.findMany({
    where: { sessionId, centerId, studentId: { not: null }, status: { in: ["PRESENT", "LATE"] } },
    select: { studentId: true, student: { select: { id: true, name: true, code: true } } },
  });
  const studentIds = [...new Set(attendance.map((a) => a.studentId!))];
  if (studentIds.length === 0) return { session: { id: sess.id, label, status: sess.status, date: sess.date, startTime: sess.startTime }, rows: [] };

  // الخصومات المسجلة على الحصة دي (CHARGE سالب) — هي اللي بتعكس
  const charges = await client.studentTransaction.findMany({
    where: { sessionId, centerId, type: "CHARGE", studentId: { in: studentIds } },
    select: { id: true, studentId: true, amount: true },
  });
  const chargeByStudent = new Map<string, string[]>();
  const chargeSum = new Map<string, number>();
  const chargeAmountById = new Map<string, number>();
  for (const c of charges) {
    chargeByStudent.set(c.studentId, [...(chargeByStudent.get(c.studentId) ?? []), c.id]);
    chargeSum.set(c.studentId, (chargeSum.get(c.studentId) ?? 0) + Math.abs(c.amount));
    chargeAmountById.set(c.id, Math.abs(c.amount));
  }

  // الدفعات المسجلة على الحصة — القابل للاسترداد لكل دفعة (يحترم الاستردادات السابقة)
  const payments = await client.studentTransaction.findMany({
    where: { sessionId, centerId, type: "PAYMENT", studentId: { in: studentIds } },
    select: { id: true, studentId: true },
  });
  const paidByStudent = new Map<string, number>();
  for (const p of payments) {
    const r = await refundableRemaining(client, centerId, p.id);
    if (r.remaining > 0) paidByStudent.set(p.studentId, (paidByStudent.get(p.studentId) ?? 0) + r.remaining);
  }

  const rowsMap = new Map<string, { studentName: string; studentCode: string; paid: number; charged: number; chargeTxns: { id: string; amount: number }[] }>();
  for (const a of attendance) {
    const sid = a.studentId!;
    rowsMap.set(sid, { studentName: a.student.name, studentCode: a.student.code, paid: 0, charged: 0, chargeTxns: [] });
  }
  for (const sid of studentIds) {
    const row = rowsMap.get(sid)!;
    row.charged = chargeSum.get(sid) ?? 0;
    row.chargeTxns = (chargeByStudent.get(sid) ?? []).map((id) => ({ id, amount: chargeAmountById.get(id) ?? 0 }));
    row.paid = paidByStudent.get(sid) ?? 0;
  }
  const rows = [...rowsMap.entries()].map(([studentId, r]) => ({ studentId, ...r }));
  return { session: { id: sess.id, label, status: sess.status, date: sess.date, startTime: sess.startTime }, rows };
}

/** توزيع السياسة على صفوف الخطة — يرجّع cash/wallet/chargeVoid لكل طالب */
export function applyLecturePolicy(
  rows: { studentId: string; paid: number; charged: number; chargeTxns: { id: string; amount: number }[] }[],
  policy: LecturePolicy,
  opts?: { cashSharePercent?: number; overrides?: Record<string, { cash: number; wallet: number }> },
): { rows: LectureRow[]; totals: { paid: number; cash: number; wallet: number; voids: number } } {
  const out: LectureRow[] = [];
  for (const r of rows) {
    let cash = 0, wallet = 0, chargeVoid = false;
    if (policy !== "E") {
      chargeVoid = r.charged > 0 && r.chargeTxns.length > 0;
      if (policy === "A") { cash = r.paid; }
      else if (policy === "B") { wallet = r.paid; }
      else if (policy === "C") {
        const pct = Math.min(Math.max(opts?.cashSharePercent ?? 50, 0), 100);
        cash = Math.round((r.paid * pct) / 100);
        wallet = r.paid - cash;
      } else if (policy === "D") {
        const o = opts?.overrides?.[r.studentId];
        cash = Math.min(o?.cash ?? 0, r.paid);
        wallet = Math.min(o?.wallet ?? 0, Math.max(r.paid - cash, 0));
      }
    }
    out.push({ ...r, cash, wallet, chargeVoid });
  }
  const totals = {
    paid: out.reduce((a, r) => a + r.paid, 0),
    cash: out.reduce((a, r) => a + r.cash, 0),
    wallet: out.reduce((a, r) => a + r.wallet, 0),
    voids: out.reduce((a, r) => a + (r.chargeVoid ? r.charged : 0), 0),
  };
  return { rows: out, totals };
}
