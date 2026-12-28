import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireManager } from "@/lib/auth";
import { expectedCash } from "@/lib/finance";
import { cairoDayBounds, todayStr } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/**
 * GET /api/accounting/day-income — شاشة «دخل اليوم» (بنود المالك 28/12، الجزء التاني بند ٨).
 * كل الأرقام من مصادرها الواحدة: expectedCash() للصندوق، attendance.charged للإيراد،
 * StudentTransaction للحركة والمصروفات، teacherSettlement لأجر المدرسين.
 * مفيش أي حساب في الواجهة — الشاشة بتعرض الأرقام زي ما السيرفر بعتها.
 */
export const GET = handler(async () => {
  const user = await requireManager();
  const date = todayStr();
  const bounds = cairoDayBounds(date);

  const cash = await expectedCash(user.centerId, date);

  // حركة الفلوس النهاردة: تحصيلات الطلاب (PAYMENT) + المصروفات (Expense) + صرف مدرسين
  const [payments, expenses, payouts, sessions, attendance] = await Promise.all([
    db.studentTransaction.findMany({
      where: { centerId: user.centerId, type: "PAYMENT", createdAt: { gte: bounds.start, lte: bounds.end } },
      select: { amount: true, createdAt: true, method: true, sessionId: true, student: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
      take: 300,
    }),
    db.expense.findMany({
      where: { centerId: user.centerId, deletedAt: null, date },
      select: { category: true, amount: true, note: true, createdBy: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: 200,
    }),
    db.teacherSettlement.findMany({
      where: { centerId: user.centerId, date, type: "PAID" },
      select: { amount: true, teacher: { select: { name: true } } },
    }),
    db.sessionInstance.findMany({
      where: { centerId: user.centerId, date, status: "CLOSED", studentSource: { not: "OPEN" } },
      select: { id: true, presentCount: true, totalRevenue: true, group: { select: { subject: { select: { name: true } }, teacher: { select: { name: true } } } } },
    }),
    db.attendance.findMany({
      where: { session: { centerId: user.centerId, date, status: { not: "CANCELLED" } }, status: { in: ["PRESENT", "LATE"] } },
      select: { studentId: true, sessionId: true },
    }),
  ]);

  const EXP_AR: Record<string, string> = {
    RENT: "إيجار", ELECTRICITY: "كهربا", WATER: "مياه", CLEANING: "نظافة",
    SALARIES: "صرف مرتبات", MAINTENANCE: "صيانة", SUPPLIES: "مستلزمات", OTHER: "أخرى",
  };

  const fmtTime = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  const subjectOf = (sessionId: string | null) => {
    if (!sessionId) return "تحصيل";
    const s = sessions.find((x) => x.id === sessionId);
    return s?.group?.subject.name ?? "تحصيل";
  };

  const moves: { at: string; subject: string; teacher: string; amount: number; kind: string }[] = [];
  for (const p of payments) {
    moves.push({
      at: fmtTime(p.createdAt), subject: subjectOf(p.sessionId),
      teacher: p.student?.name ?? "—", amount: p.amount, kind: "تحصيل",
    });
  }
  for (const e of expenses) {
    moves.push({
      at: fmtTime(e.createdAt), subject: e.note?.trim() || (EXP_AR[e.category] ?? e.category),
      teacher: "الإدارة", amount: -e.amount, kind: "مصروف",
    });
  }
  for (const p of payouts) {
    moves.push({
      at: "—", subject: "صرف مستحقات", teacher: p.teacher.name,
      amount: p.amount, kind: "صرف مرتبات",
    });
  }

  const presentStudentIds = new Set(attendance.map((a) => a.studentId));
  const revenue = sessions.reduce((s, x) => s + (x.totalRevenue ?? 0), 0);
  const collected = payments.reduce((s, p) => s + (p.amount > 0 ? p.amount : 0), 0);
  const expensesByCat = new Map<string, number>();
  for (const e of expenses) {
    const cat = EXP_AR[e.category] ?? e.category;
    expensesByCat.set(cat, (expensesByCat.get(cat) ?? 0) + e.amount);
  }
  const expensesTotal = [...expensesByCat.values()].reduce((s, v) => s + v, 0);
  const teacherDueToday = sessions.reduce((s, x) => s + 0, 0); // المستحق بيقرا من settlements EARNED
  const earnedToday = await db.teacherSettlement.findMany({
    where: { centerId: user.centerId, date, type: "EARNED" },
    select: { amount: true },
  });
  const teacherPaidToday = payouts.reduce((s, p) => s + Math.abs(p.amount), 0);
  const netAfterExpenses = collected - expensesTotal;
  const netAfterExpensesAndTeacher = netAfterExpenses - teacherPaidToday;

  return ok({
    date,
    moves,
    presentStudents: presentStudentIds.size,
    closedSessions: sessions.length,
    revenue,
    collected,
    expenses: [...expensesByCat.entries()].map(([category, amount]) => ({ category, amount })),
    expensesTotal,
    teacherDueToday: earnedToday.reduce((s, e) => s + Math.abs(e.amount), 0),
    teacherPaidToday,
    netAfterExpenses,
    netAfterExpensesAndTeacher,
    cash: { opening: cash.opening, cashIn: cash.cashIn, cashOut: cash.cashOut, expected: cash.expected, status: cash.cashDay?.status ?? "OPEN", countedCash: cash.cashDay?.countedCash ?? null },
  });
});
