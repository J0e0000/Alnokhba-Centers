/**
 * منطق شاشة الاستقبال النقي — من غير قاعدة بيانات (قابل للاختبار الوحدة).
 * ------------------------------------------------------------
 * التحويلات الزمنية (HH:MM)، تداخل الحصص، إحصائيات الكارت، وتصنيف نتيجة
 * البحث الواحد (UNIQUE / MULTIPLE / NONE_TODAY) — قواعد حتمية قابلة للشرح.
 * القواعد المالية/الصلاحيات في مسارات الـAPI — هنا منطق العرض والحسم بس.
 */

export const RECEPTION_STATUSES = ["PRESENT", "LATE", "EXCUSED", "ABSENT"] as const;
export type ReceptionStatus = (typeof RECEPTION_STATUSES)[number];

export const STATUS_LABEL_AR: Record<string, string> = {
  PRESENT: "حاضر",
  LATE: "متأخر",
  EXCUSED: "بعذر",
  ABSENT: "غائب",
  UNMARKED: "لم يُسجل",
};

/** "14:30" → 870 دقيقة من منتصف الليل. خارج المدى أو تنسيق غلط = NaN */
export function hhmmToMin(t: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t ?? "").trim());
  if (!m) return NaN;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return NaN;
  return h * 60 + min;
}

/** هل مجالان زمنيان [a1,a2) و[b1,b2) متداخلان؟ (نفس اليوم، HH:MM) */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const a1 = hhmmToMin(aStart), a2 = hhmmToMin(aEnd), b1 = hhmmToMin(bStart), b2 = hhmmToMin(bEnd);
  if ([a1, a2, b1, b2].some(Number.isNaN)) return false;
  return a1 < b2 && b1 < a2;
}

/** الحصة جارية دلوقتي؟ (هامش 15 دقيقة بعد النهاية زي شاشة المسح) */
export function isLiveNow(startTime: string, endTime: string, nowMin: number): boolean {
  const s = hhmmToMin(startTime), e = hhmmToMin(endTime);
  if (Number.isNaN(s) || Number.isNaN(e) || !Number.isFinite(nowMin)) return false;
  return nowMin >= s && nowMin <= e + 15;
}

export type StatInput = { status: string | null } | null;

/**
 * إحصائيات كارت الحصة — القاعدة الذهبية: «لم يُسجل» ≠ غائب.
 * الغياب يُحسب فقط من صفوف ABSENT المسجلة صراحةً، والمتبقي بلا رصد يبقى unmarked.
 */
export function buildCardStats(totalRoster: number, rows: { status: string }[]): {
  total: number; present: number; late: number; excused: number; absent: number; unmarked: number;
} {
  const c = { total: totalRoster, present: 0, late: 0, excused: 0, absent: 0, unmarked: 0 };
  for (const r of rows) {
    if (r.status === "PRESENT") c.present++;
    else if (r.status === "LATE") c.late++;
    else if (r.status === "EXCUSED") c.excused++;
    else if (r.status === "ABSENT") c.absent++;
  }
  // أي صف حضور مسجل = رصد (حتى حالة غير معروفة) — والباقي «لم يُسجل»،
  // ومفيش تحويل تلقائي لغياب أبدًا.
  c.unmarked = Math.max(0, c.total - rows.length);
  return c;
}

export type OptionLike = {
  id: string;
  startTime: string;
  endTime: string;
};

/** تعليم كل خيار بالخيارات المتداخلة معه زمنيًا (حالتا المدرسين المختلفين المتزامنين) */
export function markOverlaps<T extends OptionLike>(options: T[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const a of options) map.set(a.id, []);
  for (let i = 0; i < options.length; i++) {
    for (let j = i + 1; j < options.length; j++) {
      const a = options[i], b = options[j];
      if (rangesOverlap(a.startTime, a.endTime, b.startTime, b.endTime)) {
        map.get(a.id)!.push(b.id);
        map.get(b.id)!.push(a.id);
      }
    }
  }
  return map;
}

export type ClassificationKind = "UNIQUE" | "MULTIPLE" | "NONE_TODAY" | "DONE_TODAY";

/**
 * تصنيف خيارات حضور الطالب — قواعد حتمية:
 *  - كل الخيارات حضرها → DONE_TODAY (الواجهة تعرض «متسجل من قبل» بدون ازدواج).
 *  - خيار واحد صالح → UNIQUE (تسجيل مباشر بدون أسئلة).
 *  - أكتر من خيار → MULTIPLE (الموظف يختار — ولو اختار أكتر من واحد يتسجلوا كلهم صراحةً).
 *  - ولا خيار → NONE_TODAY.
 */
export function classifyOptions(options: { id: string; alreadyAttended: boolean }[]): ClassificationKind {
  const fresh = options.filter((o) => !o.alreadyAttended);
  if (options.length === 0) return "NONE_TODAY";
  if (fresh.length === 0) return "DONE_TODAY";
  return fresh.length === 1 ? "UNIQUE" : "MULTIPLE";
}
