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
    // §8: العرض القياسي بدون تصنيف «متأخر» — LATE التاريخي بيدخل في «حاضر»
    if (r.status === "PRESENT" || r.status === "LATE") c.present++;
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

export type ResourceSlotLike = OptionLike & { room?: string | null; teacherId?: string | null };

/** تعارض موارد فعلي بين كروت اليوم: (قاعة + وقت) أو (مدرس + وقت) — مش الوقت لوحده.
 *  ٣ حصص في ٣ قاعات بثلاث مدرسين في نفس الساعة مش تعارض (مراجعة 28/12 بند ٨).
 *  الخريطة بترجع لكل كارت معرّف الكروت المتعارضة معه + نوع التعارض. */
export function markResourceOverlaps<T extends ResourceSlotLike>(slots: T[]): Map<string, { ids: string[]; room: boolean; teacher: boolean }> {
  const map = new Map<string, { ids: string[]; room: boolean; teacher: boolean }>();
  for (const s of slots) map.set(s.id, { ids: [], room: false, teacher: false });
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i], b = slots[j];
      if (!rangesOverlap(a.startTime, a.endTime, b.startTime, b.endTime)) continue;
      const sameRoom = !!a.room && !!b.room && a.room === b.room;
      const sameTeacher = !!a.teacherId && !!b.teacherId && a.teacherId === b.teacherId;
      if (!sameRoom && !sameTeacher) continue;
      const ma = map.get(a.id)!, mb = map.get(b.id)!;
      ma.ids.push(b.id); mb.ids.push(a.id);
      if (sameRoom) { ma.room = true; mb.room = true; }
      if (sameTeacher) { ma.teacher = true; mb.teacher = true; }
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

// ═══════════════ نوافذ الحضور القابلة للضبط (الاستقبال الذكي §2C) ═══════════════

export type AttendanceWindows = { earlyMin: number; lateMin: number; upcomingVisible: boolean };

/** قراءة نوافذ الحضور من config القدرة بحدود أمان — افتراضيات معقولة ومفيش hardcode سلوك */
export function windowsFromConfig(config: Record<string, unknown> | undefined): AttendanceWindows {
  const c = config ?? {};
  const num = (k: string, fallback: number, min: number, max: number): number => {
    const raw = Number(c[k]);
    if (!Number.isFinite(raw)) return fallback;
    return Math.max(min, Math.min(max, Math.round(raw)));
  };
  return {
    earlyMin: num("earlyMin", 30, 0, 240),
    lateMin: num("lateMin", 45, 0, 240),
    upcomingVisible: c.upcomingVisible === false ? false : true,
  };
}

export type SlotPhase = "AVAILABLE" | "EARLY" | "GONE";

/**
 * مرحلة الحصة المجدولة بالنسبة لنافذة التسجيل:
 *  - AVAILABLE: جوه النافذة [بداية − earlyMin ، بداية + lateMin] → تتفتح وتتحضر.
 *  - EARLY: قبل النافذة — بتظهر كمعرفة قادمة فقط لو upcomingVisible.
 *  - GONE: عدّت نافذة التسجيل — مش قابلة للتفتح من الاستقبال.
 * مفيش هاردكود 30 دقيقة عالمي — النافذة من إعدادات المدير.
 */
export function slotPhase(startTime: string, endTime: string, w: AttendanceWindows, nowMin: number): SlotPhase {
  const s = hhmmToMin(startTime);
  if (Number.isNaN(s)) return "GONE";
  if (nowMin < s - w.earlyMin) return "EARLY";
  if (nowMin > s + w.lateMin) return "GONE";
  return "AVAILABLE";
}

/** مراحل عرض الحصص في الكروت — لغة موحدة للواجهة */
export type CardPhase = "RUNNING" | "OPEN" | "AVAILABLE" | "UPCOMING" | "CLOSED" | "CANCELLED";

// ═══════════════ إزالة تصنيف «متأخر» من العرض القياسي (§8) ═══════════════

/**
 * العرض القياسي: حاضر / غائب / بعذر / لم يُسجل — مفيش «متأخر».
 * سجلات LATE التاريخية بتعترض بس (تتعرض حاضر + وقت الدخول الفعلي بيبين الفرق
 * من غير تصنيف) — والقاعدة في قاعدة البيانات ما بتتشال ولا بتتكتب من فوق.
 */
export function displayStatus(status: string | null): "PRESENT" | "EXCUSED" | "ABSENT" | "UNMARKED" {
  if (status === "PRESENT" || status === "LATE") return "PRESENT";
  if (status === "EXCUSED") return "EXCUSED";
  if (status === "ABSENT") return "ABSENT";
  return "UNMARKED";
}

// ═══════════════ حالة الدفع لكل طالب في الحصة (من الليدجر — من غير أي overwrite) ═══════════════

export type PayState = "PAID" | "PARTIAL" | "UNPAID" | "EXEMPT" | "NONE";

/** تسميات عربية للحالة — النص إجباري جنب اللون (ممنوع الاعتماد على اللون بس) */
export const PAY_STATE_LABEL_AR: Record<PayState, string> = {
  PAID: "مدفوع",
  PARTIAL: "مدفوع جزئيًا",
  UNPAID: "غير مدفوع",
  EXEMPT: "معفى",
  NONE: "—",
};

/**
 * حالة الدفع من أرقام الليدجر الفعلية:
 *  - due = إجمالي ما حُمّل على الطالب لهذه الحصة (CHARGE سالب → موجب هنا)
 *  - paid = مجموع الدفعات المسجلة على الحصة دي
 *  - الحضور الموجود بتحميل صفر = معفى (إعفاء/سعر صفر) — الغياب/العذر/غير الرصد = NONE
 * المبالغ بتتعرض جوه الحصة بس وبصلاحية مالية — بره الكارت مؤشر مبسط بس.
 */
export function payStateFor(opts: { attStatus: string | null; charged: number | null; due: number; paid: number }): PayState {
  if (!opts.attStatus) return "NONE"; // لم يُسجل — مفيش تحميل متوقع
  if (opts.attStatus === "ABSENT" || opts.attStatus === "EXCUSED") return "NONE";
  if (opts.due <= 0) return "EXEMPT"; // حاضر بدون تحميل: إعفاء أو سعر صفر
  if (opts.paid >= opts.due) return "PAID";
  if (opts.paid > 0) return "PARTIAL";
  return "UNPAID";
}

// ═══════════════ سياسة الزائر (Walk-in) ═══════════════

/** مين مسموح له بالزائر — roles نص مفصول بفواصل من config القدرة */
export function walkinRoleAllowed(role: string, rolesConfig: string | undefined): boolean {
  const roles = String(rolesConfig ?? "MANAGER,RECEPTIONIST").split(",").map((r) => r.trim().toUpperCase()).filter(Boolean);
  if (roles.length === 0) return false;
  return roles.includes(role.toUpperCase());
}

/** وضع الزائر: ASK (سؤال لكل حالة) | ONCE (زائر مرة واحدة) | PERMANENT (إضافة دائمة) */
export type WalkinMode = "ASK" | "ONCE" | "PERMANENT";
export function walkinModeFrom(v: unknown): WalkinMode {
  return v === "ONCE" || v === "PERMANENT" ? v : "ASK";
}
