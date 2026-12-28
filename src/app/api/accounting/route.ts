import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireModule } from "@/lib/entitlements";
import { requireManager, requireCenterUser, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { logAudit, AUDIT } from "@/lib/audit";
import { toPiastres, todayStr, cairoDayBounds } from "@/lib/normalize";
import { recordUndo } from "@/lib/undo";
import { expectedCash } from "@/lib/finance";

export const dynamic = "force-dynamic";

/** GET /api/accounting?section=expenses|cash|settlements|journal — بيانات مالية حساسة */
export const GET = handler(async (req: Request) => {
  const url = new URL(req.url);
  const section = url.searchParams.get("section") ?? "all";
  // §5 قسم الصندوق (فتح/قفل اليوم) متاح للموظف المصرّح له بصلاحية CLOSE_CASH_DAY
  // — المدير عندها أصلًا. باقي الأقسام (مصروفات/تسويات/دفتر) للمدير بس.
  let user: Awaited<ReturnType<typeof requireManager>>;
  if (section === "cash") {
    user = await requireCenterUser();
    if (!hasPermission(user, "CLOSE_CASH_DAY")) throw new ApiError("مش عندك صلاحية إدارة الصندوق.", 403);
  } else {
    user = await requireManager();
  }
  await requireModule(user.centerId, "finance", user);
  const today = todayStr();

  let expensesData: Record<string, unknown> | undefined;
  if (section === "expenses" || section === "all") {
    // الحذف ناعم — المحذوف مش بيتحسب ولا بيتعرض (السجل التعريفي في AuditLog)
    const expenses = await db.expense.findMany({
      where: { centerId: user.centerId, deletedAt: null },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 100,
    });
    const monthStart = today.slice(0, 8) + "01";
    const monthTotal = await db.expense.aggregate({ _sum: { amount: true }, where: { centerId: user.centerId, deletedAt: null, date: { gte: monthStart, lte: today } } });
    if (section === "expenses") {
      return ok({ expenses, monthTotal: monthTotal._sum.amount ?? 0 });
    }
    expensesData = { expenses, monthTotal: monthTotal._sum.amount ?? 0 };
  }

  let cashData: Record<string, unknown> | undefined;
  if (section === "cash" || section === "all") {
    const cash = await expectedCash(user.centerId, today);
    // حركة اليوم بتوقيت القاهرة — نفس حدود expectedCash بالظبط (كانت UTC → حركات نص الليل بتتسيب)
    const bounds = cairoDayBounds(today);
    const movements = await db.studentTransaction.findMany({
      where: { centerId: user.centerId, createdAt: { gte: bounds.start, lte: bounds.end }, type: { in: ["PAYMENT", "REFUND"] } },
      orderBy: { createdAt: "desc" }, take: 40,
      include: { student: { select: { name: true, code: true } } },
    });
    if (section === "cash") {
      return ok({ ...cash, movements });
    }
    cashData = { ...cash, movements };
  }

  let settlementsData: Record<string, unknown> | undefined;
  if (section === "settlements" || section === "all") {
    const teachers = await db.teacher.findMany({ where: { centerId: user.centerId }, orderBy: { name: "asc" } });
    // مراجعة 28/12 بند ٨: مستحقات المدرسين بمبالغ حقيقية — المستحق والمصروف والفارق لكل مدرس
    const grouped = await db.teacherSettlement.groupBy({
      by: ["teacherId", "type"],
      _sum: { amount: true },
      where: { centerId: user.centerId },
    });
    const recent = await db.teacherSettlement.findMany({
      where: { centerId: user.centerId },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 80,
    });
    const settlements = teachers.map((t) => {
      const earned = grouped.find((x) => x.teacherId === t.id && x.type === "EARNED")?._sum.amount ?? 0;
      // PAID مخزن بالسالب — المصروف الفعلي = القيمة المطلقة
      const paid = Math.abs(grouped.find((x) => x.teacherId === t.id && x.type === "PAID")?._sum.amount ?? 0);
      const payable = grouped
        .filter((x) => x.teacherId === t.id)
        .reduce((a, g) => a + (g._sum.amount ?? 0), 0);
      return {
        teacherId: t.id, name: t.name, phone: t.phone,
        earned, paid, payable,
      };
    });
    if (section === "settlements") {
      return ok({ settlements, recent });
    }
    settlementsData = { settlements, recent };
  }

  let journalData: Record<string, unknown> | undefined;
  if (section === "journal" || section === "all") {
    const journal = await db.centerTransaction.findMany({
      where: { centerId: user.centerId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    if (section === "journal") return ok({ journal });
    journalData = { journal };
  }

  return ok({ ...(expensesData ?? {}), ...(cashData ?? {}), ...(settlementsData ?? {}), ...(journalData ?? {}) });
});

type ActionBody = {
  action?: "add-expense" | "open-day" | "close-day" | "pay-teacher";
  method?: string; // طريقة صرف المستحقات (نقدًا/تحويل/محفظة) — بتتسجل في بيان الصرف
  // expense
  category?: string; amount?: number; date?: string; note?: string;
  // cash
  openingCash?: number; countedCash?: number;
  // spec §9: سبب فرق الصندوق وقت القفل
  reason?: string;
  // teacher payout
  teacherId?: string;
};

/** POST /api/accounting — manager actions (open/close-day متاحة للموظف المصرّح له — spec §5) */
export const POST = handler(async (req: Request) => {
  const body = await readJson<ActionBody>(req);
  const today = todayStr();
  // §5 open-day/close-day بالصلاحية مش بالدور — المدير عنده CLOSE_CASH_DAY أصلًا،
  // والموظف بياخدها لما المدير يفعّلها له (إعدادات الصلاحيات)
  let user: Awaited<ReturnType<typeof requireManager>>;
  if (body.action === "open-day" || body.action === "close-day") {
    user = await requireCenterUser();
    if (!hasPermission(user, "CLOSE_CASH_DAY")) throw new ApiError("فتح/قفل الصندوق محتاج صلاحية «فتح وقفل الصندوق» — مش عندك.", 403);
  } else {
    user = await requireManager();
  }
  await requireModule(user.centerId, "finance", user);

  if (body.action === "add-expense") {
    const amount = toPiastres(Number(body.amount ?? 0));
    if (amount <= 0) throw new ApiError("قيمة المصروف لازم تكون أكبر من صفر.");
    if (amount > toPiastres(500000)) throw new ApiError("المبلغ ده كبير بشكل غير منطقي — راجعه تاني.");
    const categories = ["RENT", "ELECTRICITY", "SALARIES", "MAINTENANCE", "SUPPLIES", "OTHER"];
    const category = categories.includes(body.category ?? "") ? body.category! : "OTHER";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date ?? "") ? body.date! : today;

    const expense = await db.expense.create({
      data: { centerId: user.centerId, category, amount, date, note: body.note?.trim() || null, createdBy: user.id },
    });
    await db.centerTransaction.create({
      data: { centerId: user.centerId, type: "EXPENSE", amount: -amount, date, note: body.note?.trim() || category, refType: "EXPENSE", refId: expense.id, createdBy: user.id },
    });
    await logAudit({ user, action: AUDIT.EXPENSE_ADDED, entity: "EXPENSE", entityId: expense.id, after: { category, amount, date } });
    // قابل للتراجع (spec §13) — عكس واضح: حذف المصروف وقيده من دفتر السنتر
    await recordUndo({
      user, entity: "EXPENSE", entityId: expense.id, action: "CREATE",
      label: `إضافة مصروف ${category} — ${(amount / 100).toLocaleString("en-EG")} ج`,
      forward: { id: expense.id, centerId: user.centerId, category, amount, date, note: body.note?.trim() || null, createdBy: user.id },
      inverse: { id: expense.id },
    });
    return ok({ expense: { id: expense.id } }, { status: 201 });
  }

  if (body.action === "open-day") {
    const opening = toPiastres(Number(body.openingCash ?? 0));
    if (opening < 0) throw new ApiError("رصيد الصندوق الافتتاحي مينفعش يكون بالسالب.");
    const existing = await db.cashDay.findUnique({ where: { centerId_date: { centerId: user.centerId, date: today } } });
    if (existing?.status === "CLOSED") throw new ApiError("اليوم ده مقفول خلاص — مينفعش تفتحه تاني.");
    const cashDay = await db.cashDay.upsert({
      where: { centerId_date: { centerId: user.centerId, date: today } },
      create: { centerId: user.centerId, date: today, openingCash: opening, openedBy: user.id },
      update: { openingCash: opening },
    });
    await logAudit({ user, action: AUDIT.CASH_OPENED, entity: "CASH_DAY", entityId: cashDay.id, after: { openingCash: opening } });
    return ok({ cashDay: { id: cashDay.id } });
  }

  if (body.action === "close-day") {
    const counted = toPiastres(Number(body.countedCash ?? 0));
    if (counted < 0) throw new ApiError("المبلغ المعدود في الصندوق مينفعش يكون بالسالب.");
    const existing = await db.cashDay.findUnique({ where: { centerId_date: { centerId: user.centerId, date: today } } });
    if (!existing) throw new ApiError("افتح الصندوق الأول بتحديد الرصيد الافتتاحي.");
    if (existing.status === "CLOSED") throw new ApiError("اليوم ده مقفول خلاص.");
    const exp = await expectedCash(user.centerId, today);
    const difference = counted - exp.expected;
    // spec §9: الفرق بين المعدود والمتوقع لازم له سبب — القفل من غير سبب بيرفض
    const discrepancyReason = String(body.reason ?? "").trim();
    if (difference !== 0 && !discrepancyReason) {
      throw new ApiError(`فيه فرق في الصندوق (${(difference / 100).toFixed(2)} ج) — اكتب سبب الفرق قبل القفل.`);
    }
    await db.cashDay.update({
      where: { id: existing.id },
      data: { countedCash: counted, status: "CLOSED", closedBy: user.id, closedAt: new Date() },
    });
    await logAudit({
      user, action: AUDIT.CASH_CLOSED, entity: "CASH_DAY", entityId: existing.id,
      after: { countedCash: counted, expected: exp.expected, difference, ...(discrepancyReason ? { discrepancyReason } : {}) },
    });
    return ok({ counted, expected: exp.expected, difference });
  }

  if (body.action === "pay-teacher") {
    const teacher = await db.teacher.findFirst({ where: { id: String(body.teacherId ?? ""), centerId: user.centerId } });
    if (!teacher) throw new ApiError("المدرس ده مش موجود.", 404);
    const amount = toPiastres(Number(body.amount ?? 0));
    if (amount <= 0) throw new ApiError("مبلغ الصرف لازم يكون أكبر من صفر.");

    const grouped = await db.teacherSettlement.aggregate({
      _sum: { amount: true }, where: { centerId: user.centerId, teacherId: teacher.id },
    });
    const payable = grouped._sum.amount ?? 0;
    if (amount > payable + toPiastres(1)) {
      throw new ApiError(`المبلغ أكبر من مستحقات المدرس (${(payable / 100).toLocaleString("en-EG")} جنيه).`);
    }

    const settlement = await db.teacherSettlement.create({
      data: { centerId: user.centerId, teacherId: teacher.id, type: "PAID", amount: -amount, date: today, note: body.note?.trim() || (body.method ? `صرف مستحقات — ${body.method}` : "صرف مستحقات"), createdBy: user.id },
    });
    await db.centerTransaction.create({
      data: { centerId: user.centerId, type: "TEACHER_PAYOUT", amount: -amount, date: today, note: `صرف لمدرس: ${teacher.name}`, refType: "TEACHER", refId: teacher.id, createdBy: user.id },
    });
    await logAudit({ user, action: AUDIT.TEACHER_PAID, entity: "TEACHER_SETTLEMENT", entityId: settlement.id, after: { teacher: teacher.name, amount } });
    return ok({ settlement: { id: settlement.id }, remaining: payable - amount });
  }

  throw new ApiError("العملية دي مش معروفة.");
});
