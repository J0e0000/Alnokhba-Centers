import { handler, ok } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { requireModule } from "@/lib/entitlements";
import { db } from "@/lib/db";
import { studentBalance } from "@/lib/finance";
import { cairoDayBounds } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/* ============================================================
   GET /api/ledger/statement?studentId=&from=&to= — كشف حساب طالب
   (brief الإنتاج B3.3)
   ------------------------------------------------------------
   - الرصيد الافتتاحي = الرصيد الحالي − مجموع حركات الفترة
     (لأن الرصيد الحالي = مجموع *كل* الحركات من اليوم الأول —
     append-only ledger، فالحساب مضبوط رياضيًا ومتسق مع ملف الطالب).
   - كل سطر برصيده الجاري تصاعديًا + إجماليات الفترة + رصيد الإقفال،
     ورصيد الإقفال لازم يساوي رصيد الطالب في ملفه (اختبار K بيفحصه).
   - قراءة فقط — للطباعة (A4 عبر محرك الطباعة المركزي) والتحميل PDF
     من حوار طباعة المتصفح.
============================================================ */

export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  await requireModule(user.centerId, "finance");
  const url = new URL(req.url);
  const studentId = url.searchParams.get("studentId") ?? "";
  if (!studentId) throw new ApiError("حدد الطالب الأول (?studentId=).", 400);

  const student = await db.student.findFirst({
    where: { id: studentId, centerId: user.centerId },
    select: {
      id: true, name: true, code: true, parentPhone: true,
      grade: { select: { name: true } },
      registrations: {
        select: { group: { select: { name: true, subject: { select: { name: true } } } } },
        where: { status: "ACTIVE" },
      },
    },
  });
  if (!student) throw new ApiError("الطالب مش موجود في سنترك.", 404);

  const today = new Date();
  const fromStr = url.searchParams.get("from") || "";
  const toStr = url.searchParams.get("to") || "";
  const from = fromStr ? cairoDayBounds(fromStr).start : new Date(0);
  const to = toStr ? cairoDayBounds(toStr).end : today;

  const [txns, balance] = await Promise.all([
    db.studentTransaction.findMany({
      where: { centerId: user.centerId, studentId, createdAt: { gte: from, lte: to } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true, createdAt: true, type: true, amount: true, method: true, reason: true,
        receipt: { select: { number: true } },
        createdBy: true,
      },
    }),
    studentBalance(studentId),
  ]);

  const periodSum = txns.reduce((s, t) => s + t.amount, 0);
  const opening = balance - periodSum;

  // أسماء الموظفين للصفوف الظاهرة
  const staffIds = [...new Set(txns.map((t) => t.createdBy))];
  const staff = staffIds.length
    ? await db.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })
    : [];
  const staffName = new Map(staff.map((s) => [s.id, s.name]));

  let running = opening;
  const lines = txns.map((t) => {
    running += t.amount;
    return {
      id: t.id,
      at: t.createdAt,
      type: t.type,
      method: t.method,
      reason: t.reason,
      amount: t.amount,
      balanceAfter: running,
      staffName: staffName.get(t.createdBy) ?? "—",
      receiptNumber: t.receipt?.number ?? null,
    };
  });

  const totals = {
    charged: txns.filter((t) => t.amount > 0 && t.type === "CHARGE").reduce((s, t) => s + t.amount, 0),
    paid: txns.filter((t) => t.type === "PAYMENT").reduce((s, t) => s + t.amount, 0),
    refunded: Math.abs(txns.filter((t) => t.type === "REFUND").reduce((s, t) => s + t.amount, 0)),
  };

  return ok({
    student: {
      id: student.id, name: student.name, code: student.code,
      grade: student.grade?.name ?? null, parentPhone: student.parentPhone,
      groups: student.registrations.map((r) => r.group.name),
      subjects: student.registrations.map((r) => r.group.subject?.name).filter(Boolean),
    },
    period: { from: fromStr || null, to: toStr || null },
    opening,
    closing: balance,
    lines,
    totals,
    centerName: user.center?.name ?? null,
  });
});
