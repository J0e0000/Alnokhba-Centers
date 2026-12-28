import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireModule } from "@/lib/entitlements";
import { requireCenterUser, ApiError, type SessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { logAudit, AUDIT } from "@/lib/audit";
import { requireCenterExport, centerParam } from "@/lib/export-guard";
import { todayStr, cairoDateStr, cairoDayBounds } from "@/lib/normalize";

export const dynamic = "force-dynamic";

import { sessionMoney } from "@/lib/finance";

type Col = { key: string; label: string; type?: "text" | "money" | "number" | "date" };
type Row = Record<string, string | number | null>;

function csvEscape(v: unknown): string {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/* ============================================================
   تصدير Excel حقيقي (.xlsx) — exceljs
   نفس بيانات مسار الـ CSV بالظبط (نفس الفلاتر/الصفوف/الإجماليات،
   مفيش أي إعادة حساب)، بس شيت منسّق: بلوك عنوان + صف عناوين
   بلون السنتر + RTL + تثبيت صف العناوين + الفلوس أرقام بجنيه.
============================================================ */
const XLSX_ACCENT = "FF1B6B7A"; // أخضر السنتر الأساسي — تعبئة صف العناوين
const XLSX_SOFT = "FFE8F5F1";   // أخضر نخبة فاتح — صف الإجمالي

async function buildReportsXlsx(opts: {
  title: string;
  centerName: string;
  from: string;
  to: string;
  generatedAt: string; // توقيت القاهرة منسّق جاهز
  userName: string;
  columns: Col[];
  rows: Row[];
  totals: Record<string, number>;
}): Promise<ArrayBuffer> {
  const { title, centerName, from, to, generatedAt, userName, columns, rows, totals } = opts;
  const ExcelJS = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "AlNokhba Management";
  wb.created = new Date();

  const HEADER_ROW = 7; // بلوك العنوان (1-5) + سطر فاضي (6) + صف العناوين (7) — التثبيت لحد هنا
  const ws = wb.addWorksheet("التقرير", {
    views: [{ rightToLeft: true, state: "frozen", ySplit: HEADER_ROW }],
  });

  // ===== بلوك العنوان: اسم التقرير / السنتر / الفترة / التوليد / الموظف =====
  ws.getRow(1).getCell(1).value = title;
  ws.getRow(1).getCell(1).font = { bold: true, size: 16, color: { argb: XLSX_ACCENT } };
  ws.getRow(2).getCell(1).value = `السنتر: ${centerName}`;
  ws.getRow(2).getCell(1).font = { bold: true, size: 12 };
  ws.getRow(3).getCell(1).value = `الفترة: من ${from} إلى ${to}`;
  ws.getRow(3).getCell(1).font = { bold: true, size: 12 };
  ws.getRow(4).getCell(1).value = `تاريخ التوليد: ${generatedAt} (توقيت القاهرة)`;
  ws.getRow(4).getCell(1).font = { size: 11, color: { argb: "FF6B7280" } };
  ws.getRow(5).getCell(1).value = `اسم الموظف: ${userName}`;
  ws.getRow(5).getCell(1).font = { size: 11, color: { argb: "FF6B7280" } };

  // ===== صف العناوين — تعبئة بلون السنتر ونص أبيض عريض =====
  const header = ws.getRow(HEADER_ROW);
  header.height = 24;
  columns.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.label;
    cell.font = { bold: true, size: 11, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_ACCENT } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });

  // ===== عرض الأعمدة (التنسيق بيتبطّ على الخلايا نفسها تحت) =====
  columns.forEach((c, i) => {
    ws.getColumn(i + 1).width =
      c.type === "money" ? 16 : c.type === "date" ? 13 : c.type === "number" ? 11
      : Math.min(Math.max(c.label.length + 6, 14), 36);
  });

  // ===== صفوف البيانات — نفس صفوف الـ CSV بالظبط، الفلوس بقروش → جنيه =====
  let rn = HEADER_ROW + 1;
  for (const r of rows) {
    const row = ws.getRow(rn++);
    columns.forEach((c, i) => {
      const v = r[c.key];
      const cell = row.getCell(i + 1);
      if (c.type === "money") {
        cell.value = v == null || v === "" ? null : Number(v) / 100;
        cell.numFmt = "#,##0.00;[Red]-#,##0.00";
      } else if (c.type === "number") {
        cell.value = v == null || v === "" ? null : Number(v);
        cell.numFmt = "#,##0";
      } else {
        cell.value = v == null ? "" : String(v);
      }
    });
  }

  // ===== صف الإجمالي — من نفس كائن إجماليات التقرير (تحت عموده الصح) =====
  if (Object.keys(totals).length > 0) {
    const trow = ws.getRow(rn + 1); // سطر فاضي قبل الإجمالي
    trow.height = 22;
    columns.forEach((c, i) => {
      const cell = trow.getCell(i + 1);
      if (i === 0) cell.value = "الإجمالي";
      const t = totals[c.key];
      if (t !== undefined) {
        cell.value = c.type === "money" ? Number(t) / 100 : Number(t);
        if (c.type === "money") cell.numFmt = "#,##0.00;[Red]-#,##0.00";
        else if (c.type === "number") cell.numFmt = "#,##0";
      }
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_SOFT } };
    });
  }

  return (await wb.xlsx.writeBuffer()) as unknown as ArrayBuffer;
}

/** حدود أيام القاهرة بالظبط — تقارير "النهاردة" بتجيب معاملات بعد نص الليل في يومها الصح */
function cairoRange(from: string, to: string) {
  return {
    gte: cairoDayBounds(from).start,
    lte: cairoDayBounds(to).end,
  };
}
function inCairoRange(d: Date, from: string, to: string): boolean {
  const c = cairoDateStr(d);
  return c >= from && c <= to;
}

/** GET /api/reports?type=&from=&to=&groupId=&subjectId=&teacherId=&studentId=&export=csv|xlsx */
export const GET = handler(async (req: Request) => {
  const url = new URL(req.url);
  // قيمة export: "csv" أو "xlsx" — أي قيمة تانية بتفشل فشل نظيف (400)
  const exportParam = url.searchParams.get("export");
  if (exportParam && exportParam !== "csv" && exportParam !== "xlsx") {
    throw new ApiError("قيمة التصدير مش معروفة — القيم المتاحة: export=csv أو export=xlsx.", 400);
  }
  const exportFormat: "csv" | "xlsx" | null = exportParam as "csv" | "xlsx" | null;

  // فك التشابك (حدّث 26/12/2026 — brief الإنتاج F2/B3.4): التصدير (ملف CSV/Excel)
  // بقا متاح لسنتر الدفع ببياناته هو — requireCenterExport: أدمن المنصة بأي
  // نطاق (?centerId=)، المدير سنتره دايمًا، والموظف صاحب صلاحية «تصدير
  // التقارير» سنتره هو. المشاهدة على الشاشة زي ما هي (VIEW_REPORTS).
  // التصدير العابر للسنترات/الحزم العامة لسه requireExportAdmin (أدمن بس).
  let user: SessionUser;
  let centerId: string;
  if (exportFormat) {
    const grant = await requireCenterExport({ what: `reports-${exportFormat}`, centerId: centerParam(url) });
    if (!grant.centerId) throw new ApiError("حدد السنتر المطلوب تصدير تقريره — أضف ?centerId=<معرف السنتر>.", 400);
    user = grant.user;
    centerId = grant.centerId;
    await requireModule(centerId, "reports", user);
  } else {
    const cu = await requireCenterUser();
    await requireModule(cu.centerId, "reports", cu);
    if (!hasPermission(cu, "VIEW_REPORTS")) {
      throw new ApiError("التقارير محتاجة صلاحية «عرض التقارير» — كلم مدير السنتر.", 403);
    }
    user = cu;
    centerId = cu.centerId;
  }

  const type = url.searchParams.get("type") ?? "daily";
  const today = todayStr();
  const from = url.searchParams.get("from") || today.slice(0, 8) + "01";
  const to = url.searchParams.get("to") || today;
  const groupId = url.searchParams.get("groupId") || "";
  const subjectId = url.searchParams.get("subjectId") || "";
  const teacherId = url.searchParams.get("teacherId") || "";
  const studentId = url.searchParams.get("studentId") || "";

  // ملاحظة: تصدير التقارير بقى أدمن-أونلي فوق — VIEW_REPORTS للمشاهدة بس

  let title = "";
  let columns: Col[] = [];
  let rows: Row[] = [];
  let totals: Record<string, number> = {};
  let statCards: { label: string; value: number; kind: "money" | "number" }[] = [];

  // Common session filter
  const sessionWhere = {
    centerId,
    status: "CLOSED" as const,
    date: { gte: from, lte: to },
    ...(groupId ? { groupId } : {}),
    ...(subjectId ? { group: { subjectId } } : {}),
    ...(teacherId ? { group: { teacherId } } : {}),
  };

  let byTeacher: Map<string, { name: string; studentIds: Set<string>; sessionCount: number; presentTotal: number; revenue: number; teacherEarned: number; centerNet: number; openSessions: { date: string; groupName: string; subject: string; price: number; present: number }[]; closedRows: { date: string; groupName: string; subject: string; price: number; present: number; revenue: number; teacherEarned: number; centerNet: number }[] }> | null = null;

  switch (type) {
    case "daily":
    case "weekly":
    case "monthly": {
      title = type === "daily" ? "التقرير اليومي" : type === "weekly" ? "التقرير الأسبوعي" : "التقرير الشهري";
      const hasSessionOnlyFilter = !!(groupId || subjectId || teacherId);
      const [sessions, payments, expenses, payouts, privateSessions] = await Promise.all([
        db.sessionInstance.findMany({ where: sessionWhere, select: { date: true, totalRevenue: true, teacherShare: true, centerShare: true, presentCount: true } }),
        db.studentTransaction.findMany({ where: { centerId, type: "PAYMENT", createdAt: cairoRange(from, to) }, select: { amount: true, createdAt: true } }),
        db.expense.findMany({ where: { centerId, deletedAt: null, date: { gte: from, lte: to } }, select: { amount: true, date: true, category: true } }),
        db.teacherSettlement.findMany({ where: { centerId, type: "PAID", date: { gte: from, lte: to } }, select: { amount: true, date: true } }),
        // الجلسات الخاصة — تشغيل بره الحضور الفردي: العدد والحضور الكلي فقط (بدون أي PII)
        db.privateSession.findMany({ where: { centerId, status: { in: ["ACTIVE", "CLOSED"] }, date: { gte: from, lte: to } }, select: { date: true, attendanceCount: true } }),
      ]);
      // تسمية الفلوس (مراجعة 28/12 13:05): المصروفات بتتفصّل ٣ أنواع — صرف مرتبات
      // (تسديدات المدرسين الفعلية + بنود مرتبات مسجلة) · تشغيل · أخرى — ومجموعهم
      // هو اللي بيدخل معادلة صافي السنتر بنفس القيمة القديمة بالحرف
      type DayRec = { revenue: number; teacher: number; center: number; collected: number; expenses: number; payouts: number; expSalaries: number; expOps: number; expOther: number; present: number; privateCount: number; privatePresent: number };
      const blankDay = (): DayRec => ({ revenue: 0, teacher: 0, center: 0, collected: 0, expenses: 0, payouts: 0, expSalaries: 0, expOps: 0, expOther: 0, present: 0, privateCount: 0, privatePresent: 0 });
      const byDate = new Map<string, DayRec>();
      for (const s of sessions) {
        const d = byDate.get(s.date) ?? blankDay();
        d.revenue += s.totalRevenue ?? 0; d.teacher += s.teacherShare ?? 0; d.center += s.centerShare ?? 0; d.present += s.presentCount ?? 0;
        byDate.set(s.date, d);
      }
      for (const ps of privateSessions) {
        const d = byDate.get(ps.date) ?? blankDay();
        d.privateCount += 1; d.privatePresent += ps.attendanceCount ?? 0;
        byDate.set(ps.date, d);
      }
      if (!hasSessionOnlyFilter) {
        for (const p of payments) {
          if (!inCairoRange(p.createdAt, from, to)) continue;
          const d = cairoDateStr(p.createdAt);
          const e = byDate.get(d) ?? blankDay();
          e.collected += p.amount; byDate.set(d, e);
        }
      }
      for (const e of expenses) {
        const d = byDate.get(e.date) ?? blankDay();
        d.expenses += e.amount;
        if (e.category === "SALARIES") d.expSalaries += e.amount;
        else if (e.category === "OTHER") d.expOther += e.amount;
        else d.expOps += e.amount;
        byDate.set(e.date, d);
      }
      for (const p of payouts) {
        const d = byDate.get(p.date) ?? blankDay();
        d.payouts += Math.abs(p.amount); byDate.set(p.date, d);
      }
      columns = [
        { key: "date", label: "اليوم", type: "date" },
        { key: "present", label: "الحضور", type: "number" },
        { key: "privateCount", label: "جلسات خاصة", type: "number" },
        { key: "privatePresent", label: "حضور الخاصة", type: "number" },
        { key: "revenue", label: "الإيراد", type: "money" },
        { key: "collected", label: "المحصّل", type: "money" },
        // تسمية الفلوس (13:05): صرف المدرسين بيبان تحت «صرف مرتبات» بدل بند منفصل
        { key: "salaries", label: "صرف مرتبات", type: "money" },
        { key: "ops", label: "مصروفات تشغيل", type: "money" },
        { key: "otherExp", label: "أخرى", type: "money" },
        { key: "expenses", label: "إجمالي المصروفات", type: "money" },
        { key: "net", label: "صافي السنتر", type: "money" },
      ];
      rows = [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([date, d]) => {
        // بنود المالك 28/12 (الجزء التاني بند ١-٥): تعريف واحد للإيراد —
        // الإيراد = Σ attendance.charged للحصص المقفولة، والمتحصّل عمود منفصل جنبه —
        // مفيش max() بينهم (سطر effectiveRevenue القديم اتشال من هنا).
        // المعادلة الموحدة زي ما هي: صافي السنتر = الإيراد − المصروفات − صرف المدرسين،
        // و«إجمالي المصروفات» هنا = صرف مرتبات + تشغيل + أخرى = نفس المجموع اللي بيدخل المعادلة.
        const revenueShown = d.revenue;
        const salariesShown = d.payouts + d.expSalaries;
        const expensesTotal = salariesShown + d.expOps + d.expOther;
        const net = revenueShown - expensesTotal;
        return {
          date, present: d.present, privateCount: d.privateCount, privatePresent: d.privatePresent,
          revenue: revenueShown, teacher: hasSessionOnlyFilter ? d.teacher : d.payouts,
          center: Math.max(0, revenueShown - (hasSessionOnlyFilter ? d.teacher : d.payouts)),
          collected: d.collected,
          salaries: salariesShown, ops: d.expOps, otherExp: d.expOther,
          expenses: expensesTotal, payouts: d.payouts, net,
        };
      });
      totals = rows.reduce<Record<string, number>>((acc, r) => ({
        present: (acc.present ?? 0) + Number(r.present), privateCount: (acc.privateCount ?? 0) + Number(r.privateCount),
        privatePresent: (acc.privatePresent ?? 0) + Number(r.privatePresent), revenue: (acc.revenue ?? 0) + Number(r.revenue),
        teacher: (acc.teacher ?? 0) + Number(r.teacher), center: (acc.center ?? 0) + Number(r.center),
        collected: (acc.collected ?? 0) + Number(r.collected),
        salaries: (acc.salaries ?? 0) + Number(r.salaries), ops: (acc.ops ?? 0) + Number(r.ops),
        otherExp: (acc.otherExp ?? 0) + Number(r.otherExp),
        expenses: (acc.expenses ?? 0) + Number(r.expenses),
        payouts: (acc.payouts ?? 0) + Number(r.payouts), net: (acc.net ?? 0) + Number(r.net),
      }), {} as Record<string, number>);
      statCards = [
        { label: "إجمالي الإيراد", value: totals.revenue ?? 0, kind: "money" },
        { label: "المحصّل", value: totals.collected ?? 0, kind: "money" },
        { label: "إجمالي المصروفات (مرتبات + تشغيل + أخرى)", value: totals.expenses ?? 0, kind: "money" },
        { label: "صافي السنتر", value: totals.net ?? 0, kind: "money" },
      ];
      break;
    }

    case "revenue-subject":
    case "revenue-group": {
      const bySubject = type === "revenue-subject";
      title = bySubject ? "الإيراد حسب المادة" : "الإيراد حسب المجموعة";
      const sessions = await db.sessionInstance.findMany({
        where: sessionWhere,
        include: { group: { include: { subject: true, grade: true } } },
      });
      const map = new Map<string, { label: string; extra: string; revenue: number; teacher: number; center: number; count: number; present: number }>();
      for (const s of sessions) {
        if (!s.group) continue; // حصص الحضور المفتوح مش جزء من تقارير المجموعات/المواد
        const key = bySubject ? s.group.subject.id : s.group.id;
        const label = bySubject ? s.group.subject.name : `${s.group.subject.name} — ${s.group.grade.name} ${s.group.name}`;
        const e = map.get(key) ?? { label, extra: bySubject ? "" : s.group.grade.name, revenue: 0, teacher: 0, center: 0, count: 0, present: 0 };
        e.revenue += s.totalRevenue ?? 0; e.teacher += s.teacherShare ?? 0; e.center += s.centerShare ?? 0;
        e.count += 1; e.present += s.presentCount ?? 0;
        map.set(key, e);
      }
      columns = [
        { key: "label", label: bySubject ? "المادة" : "المجموعة" },
        ...(bySubject ? [] : [{ key: "extra", label: "المرحلة" } as Col]),
        { key: "count", label: "عدد الحصص", type: "number" },
        { key: "present", label: "الحضور", type: "number" },
        { key: "revenue", label: "الإيراد", type: "money" },
        { key: "teacher", label: "نصيب المدرسين", type: "money" },
        { key: "center", label: "نصيب السنتر", type: "money" },
      ];
      rows = [...map.values()].sort((a, b) => b.revenue - a.revenue).map((e) => ({ ...e }));
      totals = { revenue: 0, teacher: 0, center: 0 };
      for (const r of rows) { totals.revenue += Number(r.revenue); totals.teacher += Number(r.teacher); totals.center += Number(r.center); }
      statCards = [
        { label: "إجمالي الإيراد", value: totals.revenue ?? 0, kind: "money" },
        { label: "نصيب السنتر", value: totals.center ?? 0, kind: "money" },
      ];
      break;
    }

    case "revenue-teacher": {
      title = "الإيراد حسب المدرس";
      const sessions = await db.sessionInstance.findMany({
        where: { ...sessionWhere, group: { ...(sessionWhere as { group?: object }).group, teacherId: teacherId || undefined } },
        include: { group: { include: { teacher: true, subject: true } } },
      });
      const map = new Map<string, { label: string; revenue: number; teacher: number; center: number; count: number; present: number }>();
      for (const s of sessions) {
        if (!s.group) continue; // الحضور المفتوح مالوش مدرس — مش جزء من تقرير المدرسين
        const t = s.group.teacher?.name ?? "بدون مدرس";
        const e = map.get(t) ?? { label: t, revenue: 0, teacher: 0, center: 0, count: 0, present: 0 };
        e.revenue += s.totalRevenue ?? 0; e.teacher += s.teacherShare ?? 0; e.center += s.centerShare ?? 0;
        e.count += 1; e.present += s.presentCount ?? 0;
        map.set(t, e);
      }
      columns = [
        { key: "label", label: "المدرس" },
        { key: "count", label: "عدد الحصص", type: "number" },
        { key: "present", label: "الحضور", type: "number" },
        { key: "revenue", label: "إيراد الحصص", type: "money" },
        { key: "teacher", label: "نصيب المدرس", type: "money" },
        { key: "center", label: "نصيب السنتر", type: "money" },
      ];
      rows = [...map.values()].sort((a, b) => b.revenue - a.revenue);
      totals = rows.reduce<Record<string, number>>((acc, r) => ({ revenue: (acc.revenue ?? 0) + Number(r.revenue), teacher: (acc.teacher ?? 0) + Number(r.teacher), center: (acc.center ?? 0) + Number(r.center) }), {} as Record<string, number>);
      statCards = [{ label: "إجمالي الإيراد", value: totals.revenue ?? 0, kind: "money" }, { label: "مستحقات المدرسين", value: totals.teacher ?? 0, kind: "money" }];
      break;
    }

    case "teacher-income": {
      title = "دخل المدرسين";
      // بنود المالك 28/12 (الجزء التاني بند ٦): مدرس ← حصص ← عدد طلاب ← إيراد الحصة —
      // كل رقم من sessionMoney، الحصص الملغية مش داخلة، والمفتوحة سطر «مفتوحة» بدون إجماليات
      const teacherSessions = await db.sessionInstance.findMany({
        where: { ...sessionWhere, status: { in: ["OPEN", "CLOSED"] } },
        include: {
          group: { include: { teacher: true, subject: true, _count: { select: { students: { where: { status: "ACTIVE" } } } } } },
          attendance: { select: { studentId: true, status: true } },
        },
        orderBy: [{ date: "desc" }, { startTime: "asc" }],
      });
      byTeacher = new Map<string, {
        name: string; studentIds: Set<string>; sessionCount: number; presentTotal: number;
        revenue: number; teacherEarned: number; centerNet: number;
        openSessions: { date: string; groupName: string; subject: string; price: number; present: number }[];
        closedRows: { date: string; groupName: string; subject: string; price: number; present: number; revenue: number; teacherEarned: number; centerNet: number }[];
      }>();
      for (const s of teacherSessions) {
        if (!s.group?.teacher) continue;
        const t = s.group.teacher.name;
        const e = byTeacher.get(t) ?? {
          name: t, studentIds: new Set<string>(), sessionCount: 0, presentTotal: 0,
          revenue: 0, teacherEarned: 0, centerNet: 0, openSessions: [], closedRows: [],
        };
        for (const att of s.attendance) if (att.studentId) e.studentIds.add(att.studentId);
        if (s.status === "CLOSED") {
          const money = await sessionMoney(s.id);
          e.sessionCount += 1;
          e.presentTotal += money.presentCount;
          e.revenue += money.revenue;
          e.teacherEarned += Math.min(money.teacherEarned, money.revenue);
          e.centerNet += money.revenue - Math.min(money.teacherEarned, money.revenue);
          e.closedRows.push({
            date: s.date, groupName: s.group.name, subject: s.group.subject.name,
            price: s.price, present: money.presentCount, revenue: money.revenue,
            teacherEarned: Math.min(money.teacherEarned, money.revenue),
            centerNet: money.revenue - Math.min(money.teacherEarned, money.revenue),
          });
        } else {
          const present = s.attendance.filter((a) => a.status === "PRESENT" || a.status === "LATE").length;
          e.openSessions.push({ date: s.date, groupName: s.group.name, subject: s.group.subject.name, price: s.price, present });
        }
        byTeacher.set(t, e);
      }
      const teachersList = [...byTeacher.values()].sort((a, b) => b.revenue - a.revenue);
      columns = [
        { key: "label", label: "المدرس" },
        { key: "students", label: "عدد الطلاب", type: "number" },
        { key: "count", label: "عدد الحصص المقفولة", type: "number" },
        { key: "present", label: "إجمالي الحضور", type: "number" },
        { key: "revenue", label: "إيراد الحصص", type: "money" },
        { key: "teacherEarned", label: "أجر المدرس", type: "money" },
        { key: "centerNet", label: "صافي السنتر", type: "money" },
        { key: "openNote", label: "مفتوحة" },
      ];
      rows = teachersList.map((e) => ({
        label: e.name,
        students: e.studentIds.size,
        count: e.sessionCount,
        present: e.presentTotal,
        revenue: e.revenue,
        teacherEarned: e.teacherEarned,
        centerNet: e.centerNet,
        openNote: e.openSessions.length > 0
          ? `${e.openSessions.length} مفتوحة — الأرقام مش نهائية`
          : "",
      }));
      totals = rows.reduce<Record<string, number>>((acc, r) => ({
        students: (acc.students ?? 0) + Number(r.students), count: (acc.count ?? 0) + Number(r.count),
        present: (acc.present ?? 0) + Number(r.present), revenue: (acc.revenue ?? 0) + Number(r.revenue),
        teacherEarned: (acc.teacherEarned ?? 0) + Number(r.teacherEarned), centerNet: (acc.centerNet ?? 0) + Number(r.centerNet),
      }), {} as Record<string, number>);
      statCards = [
        { label: "عدد المدرسين", value: rows.length, kind: "number" },
        { label: "إجمالي الحصص المقفولة", value: totals.count ?? 0, kind: "number" },
        { label: "إجمالي الإيراد", value: totals.revenue ?? 0, kind: "money" },
        { label: "أجر المدرسين", value: totals.teacherEarned ?? 0, kind: "money" },
      ];
      // تفصيل الحصص لكل مدرس — بيقراها الواجهة من teacherIncomeDetail
      break;
    }

    case "student-balances":
    case "student-credits": {
      const owing = type === "student-balances";
      title = owing ? "مستحقات الطلاب (اللي عليهم)" : "أرصدة الطلاب (اللي لهم)";
      const students = await db.student.findMany({
        where: { centerId, status: { in: ["ACTIVE", "PAUSED"] }, ...(studentId ? { id: studentId } : {}) },
        include: { grade: true, registrations: { where: { status: "ACTIVE" }, include: { group: { include: { subject: true } } } } },
      });
      const balances = await db.studentTransaction.groupBy({ by: ["studentId"], _sum: { amount: true }, where: { centerId } });
      const bmap = new Map(balances.map((b) => [b.studentId, b._sum.amount ?? 0]));
      rows = students
        .map((s) => ({ id: s.id, name: s.name, code: s.code, phone: s.phone, grade: s.grade?.name ?? "", subjects: s.registrations.map((r) => r.group.subject.name).join("، "), balance: bmap.get(s.id) ?? 0 }))
        .filter((s) => (owing ? s.balance < 0 : s.balance > 0))
        .sort((a, b) => Math.abs(a.balance) - Math.abs(b.balance)) as Row[];
      columns = [
        { key: "code", label: "الكود" },
        { key: "name", label: "الطالب" },
        { key: "grade", label: "المرحلة" },
        { key: "subjects", label: "المواد" },
        { key: "phone", label: "الموبايل" },
        { key: "balance", label: owing ? "اللي عليه" : "اللي له", type: "money" },
      ];
      totals = { balance: rows.reduce((a, r) => a + Math.abs(Number(r.balance)), 0) };
      statCards = [
        { label: owing ? "إجمالي المستحق على الطلاب" : "إجمالي أرصدة الطلاب", value: totals.balance ?? 0, kind: "money" },
        { label: "عدد الطلاب", value: rows.length, kind: "number" },
      ];
      break;
    }

    case "teacher-settlements": {
      title = "مستحقات المدرسين";
      const teachers = await db.teacher.findMany({ where: { centerId, ...(teacherId ? { id: teacherId } : {}) } });
      const all = await db.teacherSettlement.findMany({
        where: { centerId, date: { gte: from, lte: to } },
        orderBy: { date: "desc" },
      });
      rows = teachers.map((t) => {
        const mine = all.filter((x) => x.teacherId === t.id);
        const earned = mine.filter((x) => x.type === "EARNED").reduce((a, x) => a + x.amount, 0);
        const paid = Math.abs(mine.filter((x) => x.type === "PAID").reduce((a, x) => a + x.amount, 0));
        return { name: t.name, earned, paid, payable: earned - paid, sessions: mine.filter((x) => x.type === "EARNED").length };
      }).filter((r) => r.earned > 0 || r.paid > 0) as Row[];
      columns = [
        { key: "name", label: "المدرس" },
        { key: "sessions", label: "عدد الحصص", type: "number" },
        { key: "earned", label: "المستحق", type: "money" },
        { key: "paid", label: "المصروف له", type: "money" },
        { key: "payable", label: "الباقي له", type: "money" },
      ];
      totals = rows.reduce<Record<string, number>>((acc, r) => ({ earned: (acc.earned ?? 0) + Number(r.earned), paid: (acc.paid ?? 0) + Number(r.paid), payable: (acc.payable ?? 0) + Number(r.payable) }), {} as Record<string, number>);
      statCards = [
        { label: "إجمالي المستحق", value: totals.earned ?? 0, kind: "money" },
        { label: "المصروف", value: totals.paid ?? 0, kind: "money" },
        { label: "الباقي", value: totals.payable ?? 0, kind: "money" },
      ];
      break;
    }

    case "session-revenue": {
      title = "إيراد الحصص";
      const sessions = await db.sessionInstance.findMany({
        where: sessionWhere,
        include: { group: { include: { subject: true, grade: true, teacher: true } } },
        orderBy: [{ date: "desc" }, { startTime: "desc" }],
        take: 300,
      });
      const payAgg = await db.studentTransaction.groupBy({ by: ["sessionId"], _sum: { amount: true }, where: { centerId, type: "PAYMENT", sessionId: { not: null } } });
      const pmap = new Map(payAgg.map((p) => [p.sessionId, p._sum.amount ?? 0]));
      rows = sessions.map((s) => ({
        date: s.date, subject: s.group?.subject.name ?? s.name ?? "حصة", group: s.group ? `${s.group.grade.name} ${s.group.name}` : "حضور مفتوح",
        teacher: s.group?.teacher?.name ?? "—", present: s.presentCount ?? 0,
        revenue: s.totalRevenue ?? 0, teacherShare: s.teacherShare ?? 0, centerShare: s.centerShare ?? 0,
        collected: pmap.get(s.id) ?? 0, outstanding: (s.totalRevenue ?? 0) - (pmap.get(s.id) ?? 0),
      }));
      columns = [
        { key: "date", label: "اليوم", type: "date" },
        { key: "subject", label: "المادة" },
        { key: "group", label: "المجموعة" },
        { key: "teacher", label: "المدرس" },
        { key: "present", label: "الحضور", type: "number" },
        { key: "revenue", label: "الإيراد", type: "money" },
        { key: "collected", label: "المحصّل", type: "money" },
        { key: "outstanding", label: "المتأخر", type: "money" },
        { key: "teacherShare", label: "نصيب المدرس", type: "money" },
        { key: "centerShare", label: "نصيب السنتر", type: "money" },
      ];
      totals = rows.reduce<Record<string, number>>((acc, r) => ({
        revenue: (acc.revenue ?? 0) + Number(r.revenue), collected: (acc.collected ?? 0) + Number(r.collected),
        outstanding: (acc.outstanding ?? 0) + Number(r.outstanding), teacherShare: (acc.teacherShare ?? 0) + Number(r.teacherShare),
        centerShare: (acc.centerShare ?? 0) + Number(r.centerShare), present: (acc.present ?? 0) + Number(r.present),
      }), {} as Record<string, number>);
      statCards = [
        { label: "إجمالي الإيراد", value: totals.revenue ?? 0, kind: "money" },
        { label: "المحصّل", value: totals.collected ?? 0, kind: "money" },
        { label: "المتأخر", value: totals.outstanding ?? 0, kind: "money" },
      ];
      break;
    }

    case "expenses": {
      title = "المصروفات";
      const expenses = await db.expense.findMany({
        where: { centerId, deletedAt: null, date: { gte: from, lte: to } },
        orderBy: { date: "desc" },
      });
      const CAT: Record<string, string> = { RENT: "إيجار", ELECTRICITY: "كهرباء", SALARIES: "مرتبات", MAINTENANCE: "صيانة", SUPPLIES: "مستلزمات", OTHER: "أخرى" };
      rows = expenses.map((e) => ({ date: e.date, category: CAT[e.category] ?? e.category, note: e.note ?? "", amount: e.amount }));
      columns = [
        { key: "date", label: "اليوم", type: "date" },
        { key: "category", label: "البند" },
        { key: "note", label: "ملاحظة" },
        { key: "amount", label: "المبلغ", type: "money" },
      ];
      totals = { amount: rows.reduce((a, r) => a + Number(r.amount), 0) };
      statCards = [{ label: "إجمالي المصروفات", value: totals.amount ?? 0, kind: "money" }, { label: "عدد العمليات", value: rows.length, kind: "number" }];
      break;
    }

    case "cash-movement": {
      title = "حركة الصندوق";
      const [payments, refunds, expenses, payouts] = await Promise.all([
        db.studentTransaction.findMany({ where: { centerId, type: "PAYMENT", createdAt: cairoRange(from, to) } }),
        db.studentTransaction.findMany({ where: { centerId, type: "REFUND", createdAt: cairoRange(from, to) } }),
        db.expense.findMany({ where: { centerId, deletedAt: null, date: { gte: from, lte: to } } }),
        db.teacherSettlement.findMany({ where: { centerId, type: "PAID", date: { gte: from, lte: to } } }),
      ]);
      const events: { date: string; kind: string; note: string; amount: number }[] = [];
      for (const p of payments) if (inCairoRange(p.createdAt, from, to)) events.push({ date: cairoDateStr(p.createdAt), kind: "تحصيل", note: p.reason ?? "دفع طالب", amount: p.amount });
      for (const r of refunds) if (inCairoRange(r.createdAt, from, to)) events.push({ date: cairoDateStr(r.createdAt), kind: "استرداد", note: r.reason ?? "استرداد", amount: r.amount });
      for (const e of expenses) events.push({ date: e.date, kind: "مصروف", note: e.note ?? "", amount: -e.amount });
      for (const p of payouts) events.push({ date: p.date, kind: "صرف مدرس", note: p.note ?? "", amount: p.amount });
      events.sort((a, b) => (a.date < b.date ? 1 : -1));
      rows = events as Row[];
      columns = [
        { key: "date", label: "اليوم", type: "date" },
        { key: "kind", label: "النوع" },
        { key: "note", label: "تفاصيل" },
        { key: "amount", label: "المبلغ (+ داخل / − خارج)", type: "money" },
      ];
      totals = { amount: events.reduce((a, e) => a + e.amount, 0) };
      statCards = [
        { label: "دخل الصندوق", value: events.filter((e) => e.amount > 0).reduce((a, e) => a + e.amount, 0), kind: "money" },
        { label: "خرج من الصندوق", value: Math.abs(events.filter((e) => e.amount < 0).reduce((a, e) => a + e.amount, 0)), kind: "money" },
        { label: "الصافي", value: totals.amount ?? 0, kind: "money" },
      ];
      break;
    }

    case "payment-history": {
      title = "سجل الدفع";
      const txns = (
        await db.studentTransaction.findMany({
          where: {
            centerId, type: { in: ["PAYMENT", "REFUND"] },
            createdAt: cairoRange(from, to),
            ...(studentId ? { studentId } : {}),
          },
          orderBy: { createdAt: "desc" },
          take: 500,
          include: { student: { select: { name: true, code: true } } },
        })
      ).filter((t) => inCairoRange(t.createdAt, from, to));
      // sessionId is a plain scalar — resolve session subjects in a second query
      const sessionIds = [...new Set(txns.map((t) => t.sessionId).filter(Boolean))] as string[];
      const sessionMap = new Map<string, string>();
      if (sessionIds.length) {
        const sessions = await db.sessionInstance.findMany({
          where: { id: { in: sessionIds }, centerId },
          include: { group: { include: { subject: { select: { name: true } } } } },
        });
        for (const s of sessions) sessionMap.set(s.id, s.group?.subject.name ?? s.name ?? "حصة");
      }
      const METHOD: Record<string, string> = { CASH: "كاش", VODAFONE: "فودافون كاش", INSTAPAY: "انستاباي" };
      rows = txns.map((t) => ({
        date: cairoDateStr(t.createdAt),
        student: t.student?.name ?? "", code: t.student?.code ?? "",
        type: t.type === "PAYMENT" ? "دفع" : "استرداد",
        method: METHOD[t.method ?? "CASH"] ?? t.method ?? "",
        subject: (t.sessionId ? sessionMap.get(t.sessionId) : undefined) ?? "—",
        amount: t.amount, note: t.reason ?? "",
      }));
      columns = [
        { key: "date", label: "اليوم", type: "date" },
        { key: "student", label: "الطالب" },
        { key: "code", label: "الكود" },
        { key: "type", label: "النوع" },
        { key: "method", label: "طريقة الدفع" },
        { key: "subject", label: "الحصة" },
        { key: "amount", label: "المبلغ", type: "money" },
        { key: "note", label: "ملاحظة" },
      ];
      totals = {
        amount: rows.filter((r) => r.type === "دفع").reduce((a, r) => a + Number(r.amount), 0),
        refunds: Math.abs(rows.filter((r) => r.type === "استرداد").reduce((a, r) => a + Number(r.amount), 0)),
      };
      statCards = [
        { label: "إجمالي المحصّل", value: totals.amount ?? 0, kind: "money" },
        { label: "استردادات", value: totals.refunds ?? 0, kind: "money" },
        { label: "عدد العمليات", value: rows.length, kind: "number" },
      ];
      break;
    }

    case "net-result": {
      title = "الصافي (أرباح السنتر)";
      const hasSessionOnlyFilter = !!(groupId || subjectId || teacherId);
      const [sessions, payments, expenses, paidSettlements] = await Promise.all([
        db.sessionInstance.findMany({ where: sessionWhere, select: { totalRevenue: true, teacherShare: true, centerShare: true } }),
        db.studentTransaction.findMany({ where: { centerId, type: "PAYMENT", createdAt: cairoRange(from, to) }, select: { amount: true, createdAt: true } }),
        db.expense.aggregate({ _sum: { amount: true }, where: { centerId, deletedAt: null, date: { gte: from, lte: to } } }),
        db.teacherSettlement.findMany({ where: { centerId, type: "PAID", date: { gte: from, lte: to } }, select: { amount: true } }),
      ]);
      const sessionRevenue = sessions.reduce((a, s) => a + (s.totalRevenue ?? 0), 0);
      const collected = hasSessionOnlyFilter ? 0 : payments.filter((p) => inCairoRange(p.createdAt, from, to)).reduce((a, p) => a + p.amount, 0);
      const revenue = !hasSessionOnlyFilter && collected > sessionRevenue ? collected : sessionRevenue;
      const teacherPaid = paidSettlements.reduce((a, p) => a + Math.abs(p.amount), 0);
      // المعادلة الموحدة (مراجعة 28/12 بند ١): صافي السنتر = الإيراد − المصروفات − صرف المدرسين الفعلي
      // مع فلتر حصص (مجموعة/مادة/مدرس) الصرف مش منسوب للفلتر فبنرجع لمستحق الحصص المعروضة
      const teacher = hasSessionOnlyFilter ? sessions.reduce((a, s) => a + (s.teacherShare ?? 0), 0) : teacherPaid;
      const center = hasSessionOnlyFilter
        ? (revenue === sessionRevenue ? sessions.reduce((a, s) => a + (s.centerShare ?? 0), 0) : Math.max(0, revenue - teacher))
        : Math.max(0, revenue - teacherPaid);
      const exp = expenses._sum.amount ?? 0;
      const net = center - exp;
      rows = [
        { item: "إجمالي الإيراد", value: revenue },
        { item: hasSessionOnlyFilter ? "نصيب المدرسين (مستحق)" : "نصيب المدرسين (المصروف فعلاً)", value: -teacher },
        { item: "نصيب السنتر", value: center },
        { item: "المصروفات التشغيلية", value: -exp },
        { item: "صافي السنتر", value: net },
      ];
      columns = [{ key: "item", label: "البند" }, { key: "value", label: "القيمة", type: "money" }];
      statCards = [
        { label: "الإيراد", value: revenue, kind: "money" },
        { label: "نصيب السنتر", value: center, kind: "money" },
        { label: "المصروفات", value: exp, kind: "money" },
        { label: "الصافي", value: net, kind: "money" },
      ];
      break;
    }

    case "center-revenue":
    default: {
      title = "إيراد السنتر";
      const sessions = await db.sessionInstance.findMany({ where: sessionWhere, orderBy: { date: "asc" } });
      const byMonth = new Map<string, { revenue: number; teacher: number; center: number; count: number }>();
      for (const s of sessions) {
        const m = s.date.slice(0, 7);
        const e = byMonth.get(m) ?? { revenue: 0, teacher: 0, center: 0, count: 0 };
        e.revenue += s.totalRevenue ?? 0; e.teacher += s.teacherShare ?? 0; e.center += s.centerShare ?? 0; e.count += 1;
        byMonth.set(m, e);
      }
      columns = [
        { key: "label", label: "الشهر" },
        { key: "count", label: "عدد الحصص", type: "number" },
        { key: "revenue", label: "الإيراد", type: "money" },
        { key: "teacher", label: "نصيب المدرسين", type: "money" },
        { key: "center", label: "نصيب السنتر", type: "money" },
      ];
      const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
      rows = [...byMonth.entries()].map(([m, e]) => ({ label: `${MONTHS[parseInt(m.slice(5, 7), 10) - 1]} ${m.slice(0, 4)}`, ...e })).reverse();
      totals = rows.reduce<Record<string, number>>((acc, r) => ({ revenue: (acc.revenue ?? 0) + Number(r.revenue), teacher: (acc.teacher ?? 0) + Number(r.teacher), center: (acc.center ?? 0) + Number(r.center) }), {} as Record<string, number>);
      statCards = [
        { label: "إجمالي الإيراد", value: totals.revenue ?? 0, kind: "money" },
        { label: "نصيب السنتر", value: totals.center ?? 0, kind: "money" },
        { label: "عدد الحصص", value: sessions.length, kind: "number" },
      ];
      break;
    }
  }

  if (exportFormat === "csv") {
    // CSV with BOM so Excel reads Arabic correctly
    const head = columns.map((c) => csvEscape(c.label)).join(",");
    const body = rows.map((r) => columns.map((c) => csvEscape(c.type === "money" ? (Number(r[c.key]) / 100).toFixed(2) : r[c.key])).join(",")).join("\n");
    const totalsLine = columns.filter((c) => totals[c.key] !== undefined).map((c) => csvEscape(c.label === c.label ? `إجمالي ${c.label}` : c.label)).join(",");
    const totalsVals = columns.filter((c) => totals[c.key] !== undefined).map((c) => (totals[c.key] / 100).toFixed(2)).join(",");
    const csv = `\uFEFF${head}\n${body}\n${totalsLine}\n${totalsVals}`;
    await logAudit({
      user: { ...user, centerId },
      action: AUDIT.REPORTS_EXPORTED,
      entity: "REPORT",
      entityId: type,
      reason: `تصدير تقرير ${type} (${from} → ${to}) — ${rows.length} صف`,
    }).catch(() => {});
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="nokhba-${type}-${from}-to-${to}.csv"`,
      },
    });
  }

  if (exportFormat === "xlsx") {
    // Excel حقيقي (.xlsx) — نفس بيانات الـ CSV بالظبط، بس شيت منسّق RTL بلوك عنوان
    const center = await db.center.findUnique({ where: { id: centerId }, select: { name: true } });
    const generatedAt = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).format(new Date());
    const buffer = await buildReportsXlsx({
      title, centerName: center?.name ?? "—", from, to, generatedAt, userName: user.name,
      columns, rows, totals,
    });
    await logAudit({
      user: { ...user, centerId },
      action: AUDIT.REPORTS_EXPORTED_XLSX,
      entity: "REPORT",
      entityId: type,
      reason: `تصدير تقرير ${type} Excel (${from} → ${to}) — ${rows.length} صف`,
    }).catch(() => {});
    const fileName = `نوكهبا-تقرير-${type}-${from}-إلى-${to}.xlsx`;
    return new Response(buffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="nokhba-${type}-${from}-to-${to}.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "no-store",
      },
    });
  }

  return ok({
    type, title, from, to, columns, rows, totals, statCards,
    generatedAt: new Date().toISOString(), centerName: user.center!.name,
    // بنود المالك 28/12 (الجزء التاني بند ٦): تفصيل الحصص لكل مدرس (دخل المدرسين)
    ...(type === "teacher-income" ? {
      sessionDetail: [...(byTeacher ?? new Map()).values()].map((e) => ({
        teacher: e.name, closed: e.closedRows, open: e.openSessions,
      })),
    } : {}),
  });
});
