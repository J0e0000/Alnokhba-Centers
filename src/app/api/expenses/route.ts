import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { logAudit, AUDIT } from "@/lib/audit";
import { todayStr, normalizeDigits, toPiastres } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/* ============================================================
   المصروفات — إضافة/تعديل/حذف + تقارير يومية وشهرية
   ------------------------------------------------------------
   - الإضافة: صلاحية ADD_EXPENSE (الكاشير عندها افتراضيًا) — مبلغ
     بالجنيه من العميل وبيتحول قروش (نفس قاعدة المالية كلها).
   - التعديل والحذف: صلاحية EDIT_EXPENSE (المدير افتراضيًا — بتتمنح
     للموظف من إدارة الصلاحيات لو احتاج) + مسار تدقيق مزدوج: حقول
     updatedBy/deletedBy على الصف نفسه + before/after في AuditLog.
   - الحذف ناعم (deletedAt) — السجل التاريخي والتقارير القديمة تعيش.
   - العزل: كل الاستعلامات بcenterId من الجلسة — مفيش معرّف سنتر من العميل.
============================================================ */

const CATEGORIES = ["RENT", "ELECTRICITY", "WATER", "CLEANING", "SALARIES", "MAINTENANCE", "SUPPLIES", "OTHER"] as const;
type Category = (typeof CATEGORIES)[number];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** تحويل آمن للجنيه → قروش (toPiastres بيرمي على المدخل البايظ — بنحوّل الخطأ لـ422) */
function safePiastres(raw: string): number | null {
  try {
    const p = toPiastres(normalizeDigits(raw));
    return Number.isFinite(p) ? p : null;
  } catch {
    return null;
  }
}

/** GET /api/expenses?date=YYYY-MM-DD (تقرير يومي) أو ?from=&to= — قايمة + إجماليات يوم/شهر */
export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  // القراءة للمدير أو أي موظف بصلاحية تقارير (الكاشير يشوف مصروفات السنتر عشان يومه)
  if (!hasPermission(user, "VIEW_REPORTS")) throw new ApiError("مفيش صلاحية عرض التقارير.", 403);

  const url = new URL(req.url);
  const dateParam = url.searchParams.get("date") || todayStr();
  if (!DATE_RE.test(dateParam)) throw new ApiError("التاريخ مش مظبوط.", 422);

  const from = url.searchParams.get("from") || dateParam;
  const to = url.searchParams.get("to") || dateParam;
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw new ApiError("نطاق التاريخ مش مظبوط.", 422);

  const monthStart = dateParam.slice(0, 8) + "01";

  const [expenses, dayTotal, monthTotal, byCategory] = await Promise.all([
    db.expense.findMany({
      where: { centerId: user.centerId, deletedAt: null, date: { gte: from, lte: to } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
    db.expense.aggregate({
      where: { centerId: user.centerId, deletedAt: null, date: dateParam },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    db.expense.aggregate({
      where: { centerId: user.centerId, deletedAt: null, date: { gte: monthStart, lte: dateParam } },
      _sum: { amount: true },
    }),
    db.expense.groupBy({
      by: ["category"],
      where: { centerId: user.centerId, deletedAt: null, date: { gte: monthStart, lte: dateParam } },
      _sum: { amount: true },
      _count: { _all: true },
    }),
  ]);

  return ok({
    date: dateParam,
    from,
    to,
    expenses: expenses.map((e) => ({
      id: e.id,
      category: e.category,
      amount: e.amount,
      date: e.date,
      note: e.note,
      createdByName: e.createdByName ?? e.createdBy,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      updatedByName: e.updatedByName,
      deletedAt: e.deletedAt,
    })),
    dayTotal: dayTotal._sum.amount ?? 0,
    dayCount: dayTotal._count._all,
    monthTotal: monthTotal._sum.amount ?? 0,
    monthByCategory: byCategory.map((c) => ({ category: c.category, amount: c._sum.amount ?? 0, count: c._count._all })),
  });
});

type AddBody = { amount?: number | string; note?: string; category?: string; date?: string };

/** POST — إضافة مصروف (الكاشير) */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (user.role === "TEACHER") throw new ApiError("المصروفات من إدارة السنتر.", 403);
  if (!hasPermission(user, "ADD_EXPENSE")) throw new ApiError("مفيش صلاحية إضافة مصروفات — كلّم المدير.", 403);

  const body = await readJson<AddBody>(req);
  const amount = safePiastres(String(body.amount ?? ""));
  if (amount === null || amount <= 0) throw new ApiError("اكتب مبلغ صحيح أكبر من صفر.", 422);
  const category = String(body.category ?? "OTHER") as Category;
  if (!CATEGORIES.includes(category)) throw new ApiError("نوع المصروف مش من الأنواع المعروفة.", 422);
  const date = String(body.date ?? todayStr());
  if (!DATE_RE.test(date)) throw new ApiError("التاريخ مش مظبوط (YYYY-MM-DD).", 422);
  if (date > todayStr()) throw new ApiError("مينفعش مصروف بتاريخ في المستقبل.", 422);
  const note = String(body.note ?? "").trim().slice(0, 300) || null;

  const expense = await db.expense.create({
    data: { centerId: user.centerId, category, amount, date, note, createdBy: user.id, createdByName: user.name },
    select: { id: true },
  });
  await logAudit({
    user, action: AUDIT.EXPENSE_ADDED, entity: "EXPENSE", entityId: expense.id,
    after: { category, amount, date, note },
  });
  return ok({ ok: true, id: expense.id }, { status: 201 });
});

type EditBody = AddBody & { id?: string; action?: "edit" | "delete" };

/** PATCH — تعديل (before/after مُدقّق) أو حذف ناعم — بصلاحية EDIT_EXPENSE */
export const PATCH = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (user.role === "TEACHER") throw new ApiError("المصروفات من إدارة السنتر.", 403);
  if (!hasPermission(user, "EDIT_EXPENSE")) throw new ApiError("تعديل وحذف المصروفات بصلاحية خاصة — كلّم المدير.", 403);

  const body = await readJson<EditBody>(req);
  const expense = await db.expense.findFirst({
    where: { id: String(body.id ?? ""), centerId: user.centerId },
  });
  if (!expense) throw new ApiError("المصروف ده مش موجود.", 404);
  if (expense.deletedAt) throw new ApiError("المصروف ده متحذف خلاص.", 409);

  // ============================ الحذف الناعم ============================
  if (body.action === "delete") {
    await db.expense.update({
      where: { id: expense.id },
      data: {
        deletedAt: new Date(),
        deletedById: user.id,
        deletedByName: user.name,
        updatedById: user.id,
        updatedByName: user.name,
      },
    });
    await logAudit({
      user, action: AUDIT.EXPENSE_DELETED, entity: "EXPENSE", entityId: expense.id,
      before: { category: expense.category, amount: expense.amount, date: expense.date, note: expense.note },
    });
    return ok({ ok: true, deleted: true });
  }

  // ============================ التعديل ============================
  const data: { category?: string; amount?: number; date?: string; note?: string | null; updatedById: string; updatedByName: string } = {
    updatedById: user.id,
    updatedByName: user.name,
  };

  if (body.category !== undefined) {
    const category = String(body.category) as Category;
    if (!CATEGORIES.includes(category)) throw new ApiError("نوع المصروف مش من الأنواع المعروفة.", 422);
    data.category = category;
  }
  if (body.amount !== undefined) {
    const amount = safePiastres(String(body.amount));
    if (amount === null || amount <= 0) throw new ApiError("اكتب مبلغ صحيح أكبر من صفر.", 422);
    data.amount = amount;
  }
  if (body.date !== undefined) {
    const date = String(body.date);
    if (!DATE_RE.test(date)) throw new ApiError("التاريخ مش مظبوط (YYYY-MM-DD).", 422);
    if (date > todayStr()) throw new ApiError("مينفعش مصروف بتاريخ في المستقبل.", 422);
    data.date = date;
  }
  if (body.note !== undefined) data.note = String(body.note ?? "").trim().slice(0, 300) || null;
  if (Object.keys(data).length === 2) throw new ApiError("مفيش تعديل مطلوب.", 400);

  await db.expense.update({ where: { id: expense.id }, data });
  await logAudit({
    user, action: AUDIT.EXPENSE_EDITED, entity: "EXPENSE", entityId: expense.id,
    before: { category: expense.category, amount: expense.amount, date: expense.date, note: expense.note },
    after: { ...data, updatedByName: user.name },
  });
  return ok({ ok: true });
});
