/**
 * منطق المعفويات النقي (Master Prompt §8.5) — من غير DB ومن غير server-only
 * عشان يتقاس unit-test في أي بيئة ويُعاد استخدامه في كل نقاط الخصم.
 */

export type ExemptionLike = {
  id: string;
  scope: string; // ALL | GROUP | SUBJECT
  groupId: string | null;
  subjectId: string | null;
  kind: string; // PERCENT | FIXED
  value: number;
  startsOn: string | null; // YYYY-MM-DD شامل
  endsOn: string | null; // YYYY-MM-DD شامل
  reason: string;
  status: string; // ACTIVE | REVOKED
  createdAt?: Date | string;
};

const SCOPE_PRIORITY: Record<string, number> = { GROUP: 3, SUBJECT: 2, ALL: 1 };

/** التاريخ ضمن نافذة السريان — null = مفتوح من الجهة دي. مقارنة نصية YYYY-MM-DD آمنة. */
function withinWindow(ex: ExemptionLike, date: string | null | undefined): boolean {
  if (ex.startsOn && date && date < ex.startsOn) return false;
  if (ex.endsOn && date && date > ex.endsOn) return false;
  // إعفاء بنافذة من غير تاريخ حصة: مينفعش نتأكد إن اليوم ضمن النافذة — ما بينطبقش
  if ((ex.startsOn || ex.endsOn) && !date) return false;
  return true;
}

/**
 * أعلى إعفاء ساري للطالب في سياق حصة معينة.
 * الأولوية: GROUP > SUBJECT > ALL — والتعادل بين نفس الأولوية للأحدث createdAt.
 * ملاحظة إعفاء ALL بتطابق أي حصة، وSUBJECT تطابق المادة، وGROUP تطابق المجموعة.
 */
export function pickExemption<T extends ExemptionLike>(
  exemptions: T[],
  sel: { groupId?: string | null; subjectId?: string | null; date?: string | null },
): T | null {
  let best: T | null = null;
  let bestPriority = 0;
  for (const ex of exemptions) {
    if (ex.status !== "ACTIVE") continue;
    if (!withinWindow(ex, sel.date)) continue;
    let priority = 0;
    if (ex.scope === "GROUP" && ex.groupId && ex.groupId === sel.groupId) priority = SCOPE_PRIORITY.GROUP;
    else if (ex.scope === "SUBJECT" && ex.subjectId && ex.subjectId === sel.subjectId) priority = SCOPE_PRIORITY.SUBJECT;
    else if (ex.scope === "ALL") priority = SCOPE_PRIORITY.ALL;
    if (priority === 0) continue;
    if (priority > bestPriority) {
      best = ex;
      bestPriority = priority;
      continue;
    }
    if (priority === bestPriority && best) {
      const exT = ex.createdAt ? new Date(ex.createdAt).getTime() : 0;
      const bestT = best.createdAt ? new Date(best.createdAt).getTime() : 0;
      if (exT > bestT) best = ex;
    }
  }
  return best;
}

/** قيمة الخصم الفعلية بعد المعفى — مبتطلعش سالب أبدًا. */
export function applyExemption(price: number, ex: { kind: string; value: number } | null | undefined): number {
  if (!ex || price <= 0) return Math.max(price, 0);
  if (ex.kind === "FIXED") return Math.max(0, price - Math.max(ex.value, 0));
  if (ex.kind === "PERCENT") {
    const pct = Math.min(Math.max(ex.value, 0), 100);
    return Math.round((price * (100 - pct)) / 100);
  }
  return price; // نوع غير معروف → مفيش تأثير (آمن)
}

/** سبب قيد الخصم — بيضم سبب المعفى عشان يظهر في التاريخ والتقارير. */
export function chargeReasonWithExemption(baseReason: string, ex: ExemptionLike | null): string {
  if (!ex) return baseReason;
  const amount =
    ex.kind === "PERCENT"
      ? `${ex.value}%`
      : `${Math.floor(ex.value / 100)} ج`;
  return `${baseReason} — إعفاء (${amount}): ${ex.reason}`;
}
