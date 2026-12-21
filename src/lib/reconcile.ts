import "server-only";
import { db } from "@/lib/db";
import { expectedCash } from "@/lib/finance";
import { notifyManagers } from "@/lib/staff-notify";
import { toEGP } from "@/lib/normalize";

/* ============================================================
   التسوية المالية اليومية (spec: Wallet Performance & Daily Reconciliation)
   ------------------------------------------------------------
   قراءة فقط — عمره ما يعدّل رصيد أو قيد (spec: never silently change balances).
   الفحوصات:
   1. RECEIPT_CHAIN  — سلسلة الإيصالات: before + amount = after لكل إيصال (CRITICAL لو اتكسرت).
   2. DOUBLE_REFUND  — قيد REFUND مرتبط بنفس الدفعة الأصلية مرتين (CRITICAL).
   3. OVER_REFUND    — مجموع استردادات دفعة > قيمة الدفعة (CRITICAL).
   4. SESSION_AGG    — إجمالي إقفال الحصة ≠ مجموع خصومات الحضور (WARN).
   5. CASH_MISMATCH  — عهدة اليوم المقفولة: المعدود ≠ المحسوب (WARN — تفاوت الدرج).
   6. STUCK_REFUND   — استرداد عالق PROCESSING > 15 دقيقة (WARN).
   7. الرصيد السالب = دَين — مش مشكلة (بالتصميم: الرصيد مجموع مبالغ موقّعة).
   كل اختلاف بيفتح ReconciliationIssue + إشعار فوري للمديرين + تقرير Run.
============================================================ */

export type ReconcileSummary = {
  runId: string;
  status: "OK" | "ISSUES" | "FAILED";
  issues: number;
  critical: number;
  studentsChecked: number;
  sessionsChecked: number;
  cashDaysChecked: number;
  refundsChecked: number;
  durationMs: number;
};

const ACTIVE_REFUND_STATUSES = ["PENDING_APPROVAL", "APPROVED", "PROCESSING", "COMPLETED"];

export async function runReconciliation(centerId: string, trigger: "CRON" | "MANUAL"): Promise<ReconcileSummary> {
  const startedAt = Date.now();
  type IssueInput = {
    kind: string; severity: "INFO" | "WARN" | "CRITICAL"; entity: string;
    entityId?: string; label: string; expected?: number; actual?: number; details?: string;
  };
  const issues: IssueInput[] = [];
  let studentsChecked = 0, sessionsChecked = 0, cashDaysChecked = 0, refundsChecked = 0;

  try {
    // ── 1) سلسلة الإيصالات: قبل + قيمة = بعد (أي كسر = تلاعب/خلل — CRITICAL) ──
    const receipts = await db.receipt.findMany({
      where: { centerId },
      select: { id: true, number: true, amount: true, balanceBefore: true, balanceAfter: true },
      orderBy: { seq: "desc" },
      take: 5000,
    });
    for (const r of receipts) {
      if (r.balanceBefore + r.amount !== r.balanceAfter) {
        issues.push({
          kind: "RECEIPT_CHAIN", severity: "CRITICAL", entity: "TRANSACTION", entityId: r.id,
          label: `سلسلة الإيصالات متكسرة في ${r.number}: ${r.balanceBefore} + ${r.amount} ≠ ${r.balanceAfter}`,
          expected: r.balanceBefore + r.amount, actual: r.balanceAfter,
        });
      }
    }

    // ── 2) الاسترداد النقدي المرتبط بدفعة واحدة أكبر من الدفعة نفسها ──
    // (الاسترداد الجزئي المتكرر قانوني — المجموع هو المحكم، مش العدد)
    const linkedRefunds = await db.studentTransaction.findMany({
      where: { centerId, type: "REFUND", refTxnId: { not: null } },
      select: { id: true, refTxnId: true, amount: true },
      take: 5000,
    });
    const cashByOrig = new Map<string, number>();
    for (const t of linkedRefunds) {
      const k = t.refTxnId!;
      cashByOrig.set(k, (cashByOrig.get(k) ?? 0) + Math.abs(t.amount));
    }
    const linkedOrigIds = [...cashByOrig.keys()];
    const linkedOrigs = linkedOrigIds.length
      ? await db.studentTransaction.findMany({ where: { id: { in: linkedOrigIds } }, select: { id: true, amount: true } })
      : [];
    for (const o of linkedOrigs) {
      const cashOut = cashByOrig.get(o.id) ?? 0;
      if (cashOut > o.amount) {
        issues.push({
          kind: "DOUBLE_REFUND", severity: "CRITICAL", entity: "TRANSACTION", entityId: o.id,
          label: `مجموع الاسترداد النقدي المرتبط بالدفعة (${cashOut} قرش) أكبر من قيمتها (${o.amount} قرش) — استرداد مزدوج محتمل`,
          expected: o.amount, actual: cashOut,
        });
      }
    }

    // ── 3) الاسترداد أكتر من الدفعة (صفوف Refund الرسمية) ──
    const refundRows = await db.refund.findMany({
      where: { centerId, status: { in: ACTIVE_REFUND_STATUSES }, origTxnId: { not: null } },
      select: { id: true, origTxnId: true, amount: true },
    });
    refundsChecked = refundRows.length;
    if (refundRows.length) {
      const origIds = [...new Set(refundRows.map((r) => r.origTxnId!))];
      const origs = await db.studentTransaction.findMany({ where: { id: { in: origIds } }, select: { id: true, amount: true } });
      const origAmount = new Map(origs.map((o) => [o.id, o.amount]));
      const sumByOrig = new Map<string, number>();
      for (const r of refundRows) sumByOrig.set(r.origTxnId!, (sumByOrig.get(r.origTxnId!) ?? 0) + r.amount);
      for (const [origId, sum] of sumByOrig) {
        const orig = origAmount.get(origId);
        if (orig !== undefined && sum > orig) {
          issues.push({
            kind: "OVER_REFUND", severity: "CRITICAL", entity: "TRANSACTION", entityId: origId,
            label: `مجموع الاستردادات (${sum} قرش) أكبر من الدفعة الأصلية (${orig} قرش)`,
            expected: orig, actual: sum,
          });
        }
      }
    }

    // ── 4) إجمالي إقفال الحصص مقابل خصومات الحضور (آخر 60 يوم) ──
    const sinceSessions = new Date(Date.now() - 60 * 86400_000);
    const closedSessions = await db.sessionInstance.findMany({
      where: { centerId, status: "CLOSED", createdAt: { gte: sinceSessions } },
      select: { id: true, date: true, startTime: true, presentCount: true, totalRevenue: true, attendance: { select: { charged: true } } },
      take: 300,
      orderBy: { createdAt: "desc" },
    });
    for (const s of closedSessions) {
      sessionsChecked += 1;
      const chargedSum = s.attendance.reduce((a, att) => a + (att.charged ?? 0), 0);
      if ((s.totalRevenue ?? 0) !== chargedSum) {
        issues.push({
          kind: "SESSION_AGG", severity: "WARN", entity: "SESSION", entityId: s.id,
          label: `حصة ${s.date} ${s.startTime}: إجمالي الإقفال (${s.totalRevenue ?? 0}) ≠ مجموع خصومات الحضور (${chargedSum})`,
          expected: s.totalRevenue ?? 0, actual: chargedSum,
        });
      }
    }

    // ── 5) عهد اليوم المقفولة: المعدود ≠ المحسوب (آخر 30 يوم) ──
    const sinceDays = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" })
      .format(new Date(Date.now() - 30 * 86400_000));
    const closedDays = await db.cashDay.findMany({
      where: { centerId, status: "CLOSED", date: { gte: sinceDays } },
      select: { date: true, countedCash: true },
      orderBy: { date: "desc" },
      take: 60,
    });
    for (const d of closedDays) {
      cashDaysChecked += 1;
      const exp = await expectedCash(centerId, d.date);
      const counted = d.countedCash ?? 0;
      if (counted !== exp.expected) {
        issues.push({
          kind: "CASH_MISMATCH", severity: "WARN", entity: "CASH_DAY", entityId: d.date,
          label: `عهدة ${d.date}: المعدود ${toEGP(counted).toLocaleString("en-EG")} ج ≠ المحسوب ${toEGP(exp.expected).toLocaleString("en-EG")} ج (فرق درج ${toEGP(counted - exp.expected).toLocaleString("en-EG")} ج)`,
          expected: exp.expected, actual: counted,
        });
      }
    }

    // ── 6) استردادات عالقة PROCESSING > 15 دقيقة ──
    const stuck = await db.refund.findMany({
      where: { centerId, status: "PROCESSING", createdAt: { lt: new Date(Date.now() - 15 * 60_000) } },
      select: { id: true, createdAt: true },
      take: 50,
    });
    for (const s of stuck) {
      issues.push({
        kind: "STUCK_REFUND", severity: "WARN", entity: "REFUND", entityId: s.id,
        label: `استرداد عالق بحالة PROCESSING من ${s.createdAt.toISOString().slice(0, 16)} — محتاج مراجعة يدوية`,
      });
    }

    studentsChecked = await db.student.count({ where: { centerId, status: "ACTIVE" } });

    const critical = issues.filter((i) => i.severity === "CRITICAL").length;
    const run = await db.reconciliationRun.create({
      data: {
        centerId, trigger,
        status: issues.length ? "ISSUES" : "OK",
        studentsChecked, sessionsChecked, cashDaysChecked, refundsChecked,
        issues: issues.length, critical,
        durationMs: Date.now() - startedAt,
        issuesList: {
          create: issues.slice(0, 100).map((i) => ({
            centerId, kind: i.kind, severity: i.severity, entity: i.entity,
            entityId: i.entityId ?? null, label: i.label,
            expected: i.expected ?? null, actual: i.actual ?? null, details: i.details ?? null,
          })),
        },
      },
      select: { id: true },
    });

    if (issues.length) {
      await notifyManagers(centerId, {
        type: "SYSTEM",
        title: `🧮 تسوية مالية: ${issues.length} ملاحظة${critical ? ` (${critical} حرجة)` : ""}`,
        body: `تسوية ${trigger === "CRON" ? "اليومية" : "اليدوية"} لقيت: ${issues.slice(0, 3).map((i) => i.label).join(" · ")}. التقرير الكامل في الحسابات — مفيش أي تعديل تلقائي على الأرصدة.`,
        link: "accounting", refId: run.id,
      });
    }

    return {
      runId: run.id,
      status: issues.length ? "ISSUES" : "OK",
      issues: issues.length, critical,
      studentsChecked, sessionsChecked, cashDaysChecked, refundsChecked,
      durationMs: Date.now() - startedAt,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const run = await db.reconciliationRun.create({
      data: {
        centerId, trigger, status: "FAILED",
        issues: 0, critical: 0,
        studentsChecked, sessionsChecked, cashDaysChecked, refundsChecked,
        durationMs: Date.now() - startedAt,
        issuesList: { create: [{ centerId, kind: "RECONCILE_FAILED", severity: "CRITICAL", entity: "TRANSACTION", label: `التسوية نفسها فشلت: ${msg.slice(0, 200)}` }] },
      },
      select: { id: true },
    }).catch(() => null);
    return {
      runId: run?.id ?? "none", status: "FAILED",
      issues: 0, critical: 0,
      studentsChecked, sessionsChecked, cashDaysChecked, refundsChecked,
      durationMs: Date.now() - startedAt,
    };
  }
}
