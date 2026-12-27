import { handler, ok, fail } from "@/lib/api";
import { requireCenterUser } from "@/lib/auth";
import { requireModule } from "@/lib/entitlements";
import { db } from "@/lib/db";
import { cairoDayBounds, todayStr, cairoDateStr } from "@/lib/normalize";
import { normalizeDigits } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/* ============================================================
   GET /api/ledger — الدفتر المالي (brief الإنتاج B3.1 + B3.2 + B3.4)
   ------------------------------------------------------------
   قراءة فقط — بيقري نفس الجدول اللي المحفظة بتكتب فيه
   (StudentTransaction — append-only) فأي مسار كتابة بيظهر هنا
   فورًا من غير أي job إضافي. التصحيحات بتحصل من مسارات الدفع/
   الاسترداد الموجودة بس — مفيش أي تعديل من الشاشة دي.
   - فلاتر: from/to (تواريخ قاهرة) + type + method + studentId + بحث + صفحة
   - weekly: ملخص الأسبوع ده/الماضي (السبت أول أسبوع) — تحصيل بالممولات +
     رسوم (charges) + استردادات + الصافي وفرق الأسبوعين.
   - consistency: حالة آخر ReconciliationRun (فحص اتساق ليلي موجود بالفعل
     عبر /api/reconciliation) — شارة تحذير صغيرة في هيدر الدفتر.
   الوصول: جلسة سنتر + موديول finance (المدير/المحاسب) — والتصدير
   نفسه بيمر بالحارس الجديد requireCenterExport في مسار التقارير.
============================================================ */

const PAGE_SIZE = 200;
const TXN_TYPES = ["CHARGE", "PAYMENT", "REFUND", "ADJUSTMENT"] as const;
const METHODS = ["CASH", "VODAFONE", "INSTAPAY", "WALLET", "SETTLEMENT"] as const;

function dayStart(dateStr: string): Date {
  return cairoDayBounds(dateStr).start;
}
function dayEnd(dateStr: string): Date {
  return cairoDayBounds(dateStr).end;
}

/** حدود الأسبوع القاهري (السبت أول أسبوع) بإزاحة أسابيع — brief B3.4 */
export function cairoWeekBounds(offsetWeeks = 0): { start: Date; end: Date } {
  const today = todayStr();
  const [y, m, d] = today.split("-").map(Number);
  const dow = new Date(y, m - 1, d).getDay(); // 0=الأحد .. 6=السبت
  const back = (dow + 1) % 7 + offsetWeeks * 7; // أيام من السبت
  const startDay = new Date(y, m - 1, d - back);
  const endDay = new Date(y, m - 1, d - back + 7);
  return {
    start: dayStart(`${startDay.getFullYear()}-${String(startDay.getMonth() + 1).padStart(2, "0")}-${String(startDay.getDate()).padStart(2, "0")}`),
    end: dayEnd(`${endDay.getFullYear()}-${String(endDay.getMonth() + 1).padStart(2, "0")}-${String(endDay.getDate()).padStart(2, "0")}`),
  };
}

function weekTotals(centerId: string, from: Date, to: Date) {
  return db.studentTransaction.groupBy({
    by: ["type", "method"],
    where: { centerId, createdAt: { gte: from, lt: to } },
    _sum: { amount: true },
    _count: { _all: true },
  });
}

export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  await requireModule(user.centerId, "finance");
  const url = new URL(req.url);

  // ===== تصدير Excel (brief B3.4) — سنتر الدفع ببياناته هو عبر requireCenterExport =====
  if (url.searchParams.get("export") === "xlsx") {
    const { requireCenterExport } = await import("@/lib/export-guard");
    await requireCenterExport({ what: "ledger-xlsx", centerId: url.searchParams.get("centerId") });
    const ExcelJS = (await import("exceljs")).default;

    const today = todayStr();
    const fromStr = url.searchParams.get("from") || today;
    const toStr = url.searchParams.get("to") || today;
    const all = await db.studentTransaction.findMany({
      where: { centerId: user.centerId, createdAt: { gte: dayStart(fromStr), lte: dayEnd(toStr) } },
      orderBy: [{ createdAt: "desc" }],
      take: 5000,
      select: {
        id: true, createdAt: true, type: true, amount: true, method: true, reason: true, createdBy: true,
        student: { select: { name: true, code: true, parentPhone: true, grade: { select: { name: true } } } },
        receipt: { select: { number: true } },
      },
    });
    const staffIds = [...new Set(all.map((r) => r.createdBy))];
    const staffMap = new Map(
      staffIds.length ? (await db.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]) : [],
    );

    const [wThis, wLast] = await Promise.all([weekTotals(user.centerId, cairoWeekBounds(0).start, cairoWeekBounds(0).end), weekTotals(user.centerId, cairoWeekBounds(1).start, cairoWeekBounds(1).end)]);
    const sumWeek = (g: Awaited<ReturnType<typeof weekTotals>>) => {
      let charges = 0, collected = 0, refunds = 0;
      for (const r of g) {
        const s = r._sum.amount ?? 0;
        if (r.type === "CHARGE") charges += s;
        if (r.type === "PAYMENT") collected += s;
        if (r.type === "REFUND") refunds += Math.abs(s);
      }
      return { charges, collected, refunds, net: collected - refunds };
    };

    const wb = new ExcelJS.Workbook();
    wb.creator = "AlNokhba Management";
    const ws = wb.addWorksheet("الدفتر", { views: [{ rightToLeft: true, state: "frozen", ySplit: 5 }] });
    ws.getRow(1).getCell(1).value = `الدفتر المالي — ${user.center?.name ?? ""}`;
    ws.getRow(1).getCell(1).font = { bold: true, size: 16 };
    ws.getRow(2).getCell(1).value = `الفترة: من ${fromStr} إلى ${toStr} (توقيت القاهرة)`;
    ws.getRow(3).getCell(1).value = `تاريخ التوليد: ${new Date().toISOString().slice(0, 16).replace("T", " ")} · الموظف: ${user.name}`;
    const head = ["التاريخ والوقت", "الطالب", "الكود", "موبايل ولي الأمر", "الصف", "النوع", "الممولة", "وارد (ج)", "منصرف (ج)", "الموظف", "الإيصال", "البيان"];
    head.forEach((h, i) => {
      const c = ws.getRow(5).getCell(i + 1);
      c.value = h;
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F3A" } };
      c.alignment = { horizontal: "center" };
    });
    ws.columns.forEach((col) => (col.width = 16));
    ws.getColumn(2).width = 26;
    ws.getColumn(4).width = 18;
    ws.getColumn(12).width = 32;
    all.forEach((r) => {
      const when = new Date(r.createdAt.getTime() + 2 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
      ws.addRow([
        when, r.student.name, r.student.code, r.student.parentPhone ?? "", r.student.grade?.name ?? "",
        r.type, r.method ?? "",
        r.amount > 0 ? r.amount / 100 : null, r.amount < 0 ? Math.abs(r.amount) / 100 : null,
        staffMap.get(r.createdBy) ?? "—", r.receipt?.number ?? "", r.reason ?? "",
      ]);
    });
    const sum = wb.addWorksheet("ملخص الأسبوع");
    sum.views = [{ rightToLeft: true }];
    sum.addRow(["البند", "الأسبوع الحالي (ج)", "الأسبوع الماضي (ج)"]);
    sum.getRow(1).font = { bold: true };
    const tThis = sumWeek(wThis), tLast = sumWeek(wLast);
    [
      ["رسوم (charges)", tThis.charges / 100, tLast.charges / 100],
      ["تحصيل", tThis.collected / 100, tLast.collected / 100],
      ["استردادات", tThis.refunds / 100, tLast.refunds / 100],
      ["الصافي", tThis.net / 100, tLast.net / 100],
    ].forEach((r) => sum.addRow(r));

    const buf = (await wb.xlsx.writeBuffer()) as unknown as ArrayBuffer;
    return new Response(buf, {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="ledger-${fromStr}_${toStr}.xlsx"`,
      },
    });
  }

  const today = todayStr();
  const fromStr = url.searchParams.get("from") || today;
  const toStr = url.searchParams.get("to") || today;
  const type = url.searchParams.get("type") ?? "";
  const method = url.searchParams.get("method") ?? "";
  const studentId = url.searchParams.get("studentId") ?? "";
  const q = normalizeDigits(url.searchParams.get("q") ?? "").trim();
  const page = Math.max(1, Math.min(50, Number(url.searchParams.get("page") ?? 1) || 1));

  const where: import("@prisma/client").Prisma.StudentTransactionWhereInput = {
    centerId: user.centerId,
    createdAt: { gte: dayStart(fromStr), lte: dayEnd(toStr) },
  };
  if (type && (TXN_TYPES as readonly string[]).includes(type)) where.type = type;
  if (method && (METHODS as readonly string[]).includes(method)) where.method = method;
  if (studentId) where.studentId = studentId;
  if (q) {
    where.student = {
      OR: [
        { name: { contains: q } },
        { code: { contains: q } },
        { phone: { contains: q } },
        { parentPhone: { contains: q } },
      ],
    };
  }

  const [rows, total, thisWeek, lastWeek, lastRun] = await Promise.all([
    db.studentTransaction.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true, createdAt: true, type: true, amount: true, method: true, reason: true,
        refTxnId: true, createdBy: true,
        student: { select: { id: true, name: true, code: true, grade: { select: { name: true } } } },
        receipt: { select: { number: true } },
        refTxn: { select: { id: true, reason: true } },
      },
    }),
    db.studentTransaction.count({ where }),
    weekTotals(user.centerId, cairoWeekBounds(0).start, cairoWeekBounds(0).end),
    weekTotals(user.centerId, cairoWeekBounds(1).start, cairoWeekBounds(1).end),
    db.reconciliationRun.findFirst({
      where: { centerId: user.centerId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, status: true, issues: true, critical: true, studentsChecked: true },
    }),
  ]);

  // أسماء الموظفين المسجلين للصفوف الظاهرة فقط (خريطة صغيرة)
  const staffIds = [...new Set(rows.map((r) => r.createdBy))];
  const staff = staffIds.length
    ? await db.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })
    : [];
  const staffName = new Map(staff.map((s) => [s.id, s.name]));

  function summarize(group: Awaited<ReturnType<typeof weekTotals>>) {
    let charges = 0, collected = 0, refunds = 0;
    const byMethod: Record<string, number> = {};
    for (const g of group) {
      const sum = g._sum.amount ?? 0;
      if (g.type === "CHARGE") charges += sum;
      if (g.type === "PAYMENT") { collected += sum; if (g.method) byMethod[g.method] = (byMethod[g.method] ?? 0) + sum; }
      if (g.type === "REFUND") refunds += Math.abs(sum);
    }
    return { charges, collected, refunds, net: collected - refunds, byMethod, count: group.reduce((s, g) => s + g._count._all, 0) };
  }

  return ok({
    page,
    pageSize: PAGE_SIZE,
    total,
    rows: rows.map((r) => ({
      id: r.id,
      at: r.createdAt,
      type: r.type,
      method: r.method,
      amount: r.amount,
      inAmount: r.amount > 0 ? r.amount : null,
      outAmount: r.amount < 0 ? Math.abs(r.amount) : null,
      reason: r.reason,
      refTxnId: r.refTxnId,
      refReason: r.refTxn?.reason ?? null,
      student: r.student,
      staffName: staffName.get(r.createdBy) ?? "—",
      receiptNumber: r.receipt?.number ?? null,
    })),
    weekly: {
      thisWeek: summarize(thisWeek),
      lastWeek: summarize(lastWeek),
      weekStart: cairoDateStr(cairoWeekBounds(0).start),
    },
    consistency: lastRun
      ? { at: lastRun.createdAt, status: lastRun.status, issues: lastRun.issues, critical: lastRun.critical, studentsChecked: lastRun.studentsChecked }
      : null,
  });
});

/** حالة الطالب الواحد بكشف حساب مصغّر — بتستخدمها شارة الرصيد في الصف */
export async function POST(req: Request) {
  return fail("استخدم GET للدفتر — التصحيحات من مسارات الدفع والاسترداد بس.", 405);
}
