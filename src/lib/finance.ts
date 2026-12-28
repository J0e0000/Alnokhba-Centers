import "server-only";
import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { cairoDayBounds } from "@/lib/normalize";
import { pickExemption, type ExemptionLike } from "@/lib/finance-exemption";

/**
 * Student balance from the ledger (never stored).
 * balance > 0 → student has credit (الطالب ليه رصيد)
 * balance < 0 → student owes (الطالب عليه)
 */
export async function studentBalance(studentId: string): Promise<number> {
  const agg = await db.studentTransaction.aggregate({
    _sum: { amount: true },
    where: { studentId },
  });
  return agg._sum.amount ?? 0;
}

export async function manyBalances(centerId: string, studentIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (studentIds.length === 0) return map;
  // PERF: centerId مطلوب عشان يستخدم الفهرس المركب (centerId, studentId)
  // من غيره الـ groupBy بيعمل scan على جدول الحركات كله.
  const grouped = await db.studentTransaction.groupBy({
    by: ["studentId"],
    _sum: { amount: true },
    where: { centerId, studentId: { in: studentIds } },
  });
  for (const g of grouped) map.set(g.studentId, g._sum.amount ?? 0);
  return map;
}

/** Effective session price for a student (override → group price → session snapshot) */
export function effectivePrice(
  priceOverride: number | null | undefined,
  groupPrice: number | null | undefined,
  sessionPrice: number | null | undefined
): number {
  return priceOverride ?? groupPrice ?? sessionPrice ?? 0;
}

/* ============================================================
   بنود المالك 28/12 — الجزء التاني بند ١: رقم الفلوس من مصدر واحد
   ------------------------------------------------------------
   كل شاشة وتقرير ورسالة بتاخد الأرقام من الدوال دي بس —
   ممنوع أي حساب مبلغ في الواجهة، ومفيش نسخ تانية للحسابات.
   money-trace (scripts/money-trace.ts) بيطبع المسارات الخمسة لأي فرق.
============================================================ */

export type StudentMoney = {
  charged: number; // مجموع التحميلات (attendance.charged عبر قيود CHARGE السالبة) — بالقروش
  paid: number; // مجموع المدفوع (PAYMENT + ADJUSTMENT الإيجابي)
  balance: number; // رصيد الليدجر = SUM(amount)
  priceToday: number; // سعر اليوم الفعلي للطالب (snapshot التسجيل ثم السعر)
  priceSource: "REGISTRATION" | "GROUP" | "NONE";
};

/** رقم الفلوس الواحد للطالب — من الليدجر + تسجيلاته */
export async function studentMoney(studentId: string): Promise<StudentMoney> {
  const [agg, regs, student] = await Promise.all([
    db.studentTransaction.aggregate({
      _sum: { amount: true },
      where: { studentId },
    }),
    db.studentGroup.findMany({
      where: { studentId, status: "ACTIVE" },
      select: { priceOverride: true, group: { select: { sessionPrice: true } } },
    }),
    db.student.findUnique({ where: { id: studentId }, select: { id: true } }),
  ]);
  if (!student) throw new Error("الطالب مش موجود.");
  // التحميل = قيود CHARGE السالبة (القيمة المطلقة)؛ المدفوع = الإيجابي (دفع/تسوية)
  const txnRows = await db.studentTransaction.findMany({
    where: { studentId, type: { in: ["CHARGE", "PAYMENT", "ADJUSTMENT", "REFUND"] } },
    select: { type: true, amount: true },
  });
  let charged = 0;
  let paid = 0;
  for (const t of txnRows) {
    if (t.type === "CHARGE") charged += Math.abs(t.amount);
    else if (t.amount > 0) paid += t.amount;
  }
  // سعر الطالب: أول تسجيل له سعر متثبت (override) وإلا سعر مجموعته — snapshot التسجيل هو المرجع
  const regPrice = regs.map((r) => r.priceOverride).filter((v): v is number => v != null);
  const groupPrice = regs.map((r) => r.group.sessionPrice).filter((v): v is number => v != null);
  const priceToday = regPrice[0] ?? groupPrice[0] ?? 0;
  return {
    charged,
    paid,
    balance: agg._sum.amount ?? 0,
    priceToday,
    priceSource: regPrice.length > 0 ? "REGISTRATION" : groupPrice.length > 0 ? "GROUP" : "NONE",
  };
}

export type SessionMoney = {
  presentCount: number;
  revenue: number; // Σ attendance.charged — التعريف الواحد للإيراد (بند ١-٥)
  collected: number; // المتحصّل فعلاً — عمود منفصل جنبه، مفيش max() بينهم
  outstanding: number; // revenue − collected (ممكن يكون سالب لو اتحصّل زيادة)
  teacherEarned: number;
  centerNet: number;
  // أسماء توافق للكود القديم — نفس الأرقام بالظبط (بند ١: مفيش حساب تاني)
  totalRevenue: number; // = revenue
  teacherShare: number; // = teacherEarned
  centerShare: number; // = centerNet
};

/** رقم الفلوس الواحد للحصة — sessionEconomics القديمة اتحولت لهنا (اسم واحد مفيش نسختين) */
export async function sessionMoney(sessionId: string): Promise<SessionEconomics> {
  const session = await db.sessionInstance.findUnique({
    where: { id: sessionId },
    include: {
      attendance: { where: { status: { in: ["PRESENT", "LATE"] } } },
      group: { select: { sessionPrice: true, teacherPercent: true, teacherRatePerSession: true } },
    },
  });
  if (!session) throw new Error("الحصة دي مش موجودة.");

  let revenue = 0;
  let presentCount = 0;
  for (const att of session.attendance) {
    presentCount += 1;
    revenue += att.charged ?? 0;
  }
  const collectedAgg = await db.studentTransaction.aggregate({
    _sum: { amount: true },
    where: { sessionId, type: "PAYMENT" },
  });
  const collected = collectedAgg._sum.amount ?? 0;

  // الأجر: مبلغ ثابت لو متحدد (بند ٥)، وإلا النسبة للسجلات القديمة — القص على الإيراد
  // بيتم وقت القفل مع سطر اليومية، هنا الرقم المحتسب زي ما هو
  const rate = session.group?.teacherRatePerSession ?? null;
  let teacherEarned: number;
  if (rate != null) teacherEarned = presentCount * rate;
  else {
    const pct = session.group?.teacherPercent ?? 50;
    teacherEarned = Math.round((revenue * pct) / 100);
  }
  return {
    presentCount,
    revenue,
    collected,
    outstanding: revenue - collected,
    teacherEarned,
    centerNet: revenue - teacherEarned,
    // أسماء توافق للكود القديم — نفس الأرقام بالظبط (بند ١: مفيش حساب تاني)
    totalRevenue: revenue,
    teacherShare: teacherEarned,
    centerShare: revenue - teacherEarned,
  };
}

/** توافق أسماء قديم — كل المستدعين القديمين بيمشوا على sessionMoney */
export const sessionEconomics = sessionMoney;

/** Amount due for one session given current balance */
export function amountDueToday(price: number, balance: number): number {
  // balance >= 0 (credit): pay price - credit (min 0)
  // balance < 0 (owes): pay price + debt
  return Math.max(price - Math.max(balance, 0) + Math.abs(Math.min(balance, 0)), 0);
}

// SessionEconomics القديمة اتحولت لـSessionMoney (بند ١ من الجزء التاني — اسم واحد مفيش نسختين).
// المواضع اللي كانت بتقرا totalRevenue/teacherShare من النوع القديم بتتظبط على revenue/teacherEarned.

/** Expected cash in drawer for a center+date: opening + cash in − cash out */
export async function expectedCash(centerId: string, date: string): Promise<{
  opening: number;
  cashIn: number;
  cashOut: number;
  expensesTotal: number;
  teacherPayouts: number;
  refunds: number;
  expected: number;
  cashDay: { id: string; status: string; countedCash: number | null; openingCash: number; closedAt: Date | null } | null;
}> {
  const cashDay = await db.cashDay.findUnique({
    where: { centerId_date: { centerId, date } },
  });

  const [payAgg, refundAgg, expAgg, payoutAgg] = await Promise.all([
    db.studentTransaction.aggregate({
      _sum: { amount: true },
      where: { centerId, type: "PAYMENT", method: "CASH", createdAt: { gte: startOf(date), lt: endOf(date) } },
    }),
    db.studentTransaction.aggregate({
      _sum: { amount: true },
      where: { centerId, type: "REFUND", method: "CASH", createdAt: { gte: startOf(date), lt: endOf(date) } },
    }),
    db.expense.aggregate({
      _sum: { amount: true },
      where: { centerId, date, deletedAt: null }, // الحذف الناعم — المحذوف مش فلوس خارجة
    }),
    db.teacherSettlement.aggregate({
      _sum: { amount: true },
      where: { centerId, type: "PAID", date },
    }),
  ]);

  const opening = cashDay?.openingCash ?? 0;
  const cashIn = payAgg._sum.amount ?? 0;
  const refunds = Math.abs(refundAgg._sum.amount ?? 0);
  const expensesTotal = expAgg._sum.amount ?? 0;
  const teacherPayouts = Math.abs(payoutAgg._sum.amount ?? 0);
  const cashOut = refunds + expensesTotal + teacherPayouts;

  return {
    opening,
    cashIn,
    cashOut,
    expensesTotal,
    teacherPayouts,
    refunds,
    expected: opening + cashIn - cashOut,
    cashDay: cashDay
      ? {
          id: cashDay.id,
          status: cashDay.status,
          countedCash: cashDay.countedCash,
          openingCash: cashDay.openingCash,
          closedAt: cashDay.closedAt,
        }
      : null,
  };
}

// حدود يوم كامل بتوقيت القاهرة — عشان فلوس نص الليل (00:00–03:00) تحسب في يومها
function startOf(date: string): Date { return cairoDayBounds(date).start; }
function endOf(date: string): Date { return cairoDayBounds(date).end; }

// Prisma type re-export for route convenience
export type Tx = Prisma.TransactionClient;

// ============================= GROUP CAPACITY (spec §8) =============================

/**
 * فحص سعة المجموعة (عدد المقاعد) — إجباري على كل مسار إضافة عضوية:
 * تسجيل طالب جديد / إضافة مجموعة من ملف الطالب / تسجيل حضور بترقيم فوري.
 * - capacity = null → بدون حد (المجموعات القديمة مش بتتأثر — migration آمنة).
 * - الفحص بيتعمل جوه نفس الـ transaction بتاعة الإنشاء (no TOCTOU).
 * - excludeStudentId: عند تعديل عضويات طالب موجود — العضوية الحالية بتاعته مش بتتحسب ضداه.
 * الرجوع: قايمة المجموعات المكتملة (فاضية = كله تمام).
 */
export async function groupsAtCapacity(
  client: Tx | typeof db,
  args: { centerId: string; groupIds: string[]; excludeStudentId?: string | null },
): Promise<{ groupId: string; name: string; capacity: number; enrolled: number }[]> {
  if (args.groupIds.length === 0) return [];
  const groups = await client.group.findMany({
    where: { id: { in: args.groupIds }, centerId: args.centerId },
    select: { id: true, name: true, capacity: true },
  });
  const capped = groups.filter((g) => typeof g.capacity === "number" && g.capacity >= 0);
  if (capped.length === 0) return [];
  const full: { groupId: string; name: string; capacity: number; enrolled: number }[] = [];
  for (const g of capped) {
    const enrolled = await client.studentGroup.count({
      where: {
        groupId: g.id,
        status: "ACTIVE",
        ...(args.excludeStudentId ? { studentId: { not: args.excludeStudentId } } : {}),
      },
    });
    if (enrolled >= (g.capacity as number)) full.push({ groupId: g.id, name: g.name, capacity: g.capacity as number, enrolled });
  }
  return full;
}

// ============================= EXEMPTIONS (Master Prompt §8.5) =============================

/**
 * أعلى إعفاء ساري لطالب في سياق حصة معينة — يتصل بأي client (db أو tx جوه $transaction).
 * الرجوع مرتب createdAt desc فـ pickExemption يفصل التعادل صح.
 */
export async function activeExemptionFor(
  client: Tx | typeof db,
  args: { centerId: string; studentId: string; groupId?: string | null; subjectId?: string | null; date?: string | null },
): Promise<ExemptionLike | null> {
  const rows = await client.exemption.findMany({
    where: { centerId: args.centerId, studentId: args.studentId, status: "ACTIVE" },
    orderBy: { createdAt: "desc" },
    take: 25, // كفاية عمليًا — الاختيار بيتعمل في الذاكرة بالأولوية
  });
  return pickExemption(rows, { groupId: args.groupId, subjectId: args.subjectId, date: args.date });
}
