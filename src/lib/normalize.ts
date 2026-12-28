// Arabic-Indic digit normalization, phone/code validation, money helpers.
// Shared by server APIs (and mirrored client-side for input UX).

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";

/** Normalize Arabic-Indic / Persian digits to English digits. ٥٨٣٢١ → 58321 */
export function normalizeDigits(input: string): string {
  if (!input) return "";
  let out = "";
  for (const ch of input) {
    const ai = ARABIC_INDIC.indexOf(ch);
    if (ai >= 0) { out += String(ai); continue; }
    const pi = PERSIAN.indexOf(ch);
    if (pi >= 0) { out += String(pi); continue; }
    out += ch;
  }
  return out;
}

/** Strip spaces, dashes, parentheses and Arabic tatweel/RTL marks from a raw string */
export function cleanRaw(input: string): string {
  return normalizeDigits(String(input ?? ""))
    .replace(/[\s\-()ـ\u200f\u200e\u202a-\u202e]/g, "");
}

/**
 * استخراج توكن QR الطالب من أي صيغة مسح (طلب المالك: «مسح كود الطالب من برة
 * يودّي على بورتاله»):
 * - لينك كامل من كاميرا موبايل خارجية (زي https://host/portal?qr=<توكن>)
 *   → بيتسحب التوكن من ?qr= أو من آخر قطعة في الـ path لو hex طويل.
 * - توكن خام (hex طويل ≥16) زي الكروت المطبوعة القديمة → يرجع زي ما هو.
 * - كود 5 أرقام → يرجع منضّف عادي.
 * مفيش تغيير حالة حروف — مطابقة الداتابيز exact. أي حاجة تانية تترجع منضفة
 * عادي والسيرفر هو اللي بيرفضها برسالته الواضحة.
 */
export function extractStudentQrToken(raw: string): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const urlMatch = s.match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    try {
      const u = new URL(urlMatch[0]);
      const qr = u.searchParams.get("qr") ?? "";
      if (/^[0-9a-f]{16,}$/i.test(qr)) return qr;
      const last = u.pathname.split("/").filter(Boolean).pop() ?? "";
      if (/^[0-9a-f]{16,}$/i.test(last)) return last;
    } catch { /* لينك تالف → التنظيف العادي */ }
  }
  return cleanRaw(s);
}

export type PhoneCheck =
  | { ok: true; normalized: string }
  | { ok: false; error: string };

/**
 * تسجيل الأرقام الذكي (طلب المالك: «يحط قبله +2 بس ميحذفش حاجة»):
 * بياخد أي صيغة يتكتبها أو يتلصقها — أرقام عربية، مسافات، شرط، +20، 0020، 20 —
 * ويرجّع الرقم الوطني (01xxxxxxxxx) من غير ما يضيّع أي رقم حقيقي.
 * الحماية من تكرار كود الدولة هي الحاجة الوحيدة اللي بتتشال — والباقي كله بيفضل.
 * بيشتغل على أرقام ناقصة كمان (أثناء الكتابة) — مش بيقصّ حاجة غير في الآخر.
 * ذكي كمان: 1xxxxxxxxx (10 أرقام ناسي الصفر) بيتكمّل لوحده لـ 01xxxxxxxxx —
 * عشان اللي بيكتب من غير الصفر (لأن +2 ظاهرة أصلًا) يشوف الرقم الصح فورًا.
 */
export function smartPhoneDigits(raw: string): string {
  // أرقام عربية/فارسية → إنجليزي + شيل المسافات والشرط والأقواس وعلامات RTL
  let n = cleanRaw(raw).replace(/[^\d+]/g, "");
  // أكواد الدول المكررة → الرقم الوطني (مش هنمسح أرقام حقيقية، بس بتاع كود الدولة)
  if (n.startsWith("+20")) n = "0" + n.slice(3);
  else if (n.startsWith("0020")) n = "0" + n.slice(4);
  else if (n.startsWith("+2") && n.length > 2) n = "0" + n.slice(2);
  else if (n.startsWith("20") && n.length >= 12) n = "0" + n.slice(2);
  n = n.replace(/\D/g, "");
  // ناسي الصفر الأول؟ (1xxxxxxxxx = 10 أرقام) — موبايلات مصر من غير الصفر دايمًا 10 أرقام بالظبط
  // بنكمّله فورًا عشان الحقل يعرض الرقم الوطني الصحيح أثناء الكتابة مش بعد الحفظ
  if (n.length === 10 && n.startsWith("1")) n = "0" + n;
  return n;
}

/** عرض دولي صحيح: 01012345678 → +20 1012345678 (كود مصر +20 والصفر المحلي متشال — مراجعة 28/12 بند ٢)
 *  بيتحمل الأرقام القديمة المخزنة ناقصة الصفر (1xxxxxxxxx) وبيعرضها صح كمان */
export function formatPhoneIntl(national: string | null | undefined): string {
  let n = String(national ?? "").replace(/\D/g, "");
  if (!n) return "";
  if (n.length === 10 && n.startsWith("1")) n = "0" + n;
  return n.startsWith("0") ? `+20 ${n.slice(1)}` : `+20 ${n}`;
}

/**
 * Egyptian mobile validation with clear Egyptian-Arabic errors.
 * Accepts: 010/011/012/015 + 8 digits (11 total), with optional +20 / 0020 prefix.
 * ذكي كمان: بيقبل 1xxxxxxxxx (10 أرقام من غير الصفر) ويكمّله لوحده،
 * وأي صيغة دولية (+20 / 0020 / 20) بتنطبّع لوحدها قبل الفحص.
 */
export function validateEgyptianPhone(raw: string, isParent = false): PhoneCheck {
  const who = isParent ? "رقم موبايل ولي الأمر" : "رقم موبايل الطالب";
  if (!raw || !raw.trim()) return { ok: false, error: `${who} مطلوب.` };
  const n = smartPhoneDigits(raw); // بيكمل الصفر الناقص لوحده (1xxxxxxxxx → 010xxxxxxxxx)
  if (!/^\d+$/.test(n)) {
    return { ok: false, error: `${who} فيه حروف غريبة — اكتب أرقام بس من فضلك.` };
  }
  if (n.length < 11) {
    return { ok: false, error: `${who} ناقص — المفروض 11 رقم، اللي كتبته ${n.length} رقم بس.` };
  }
  if (n.length > 11) {
    return { ok: false, error: `${who} زيادة — المفروض 11 رقم، اللي كتبته ${n.length} رقم.` };
  }
  if (!/^01[0125]\d{8}$/.test(n)) {
    return { ok: false, error: `${who} مش صح — لازم يبدأ بـ 010 أو 011 أو 012 أو 015.` };
  }
  return { ok: true, normalized: n };
}

/** Optional phone: empty is fine, invalid is rejected with explanation */
export function validateOptionalPhone(raw: string | null | undefined, label: string): PhoneCheck {
  if (!raw || !String(raw).trim()) return { ok: true, normalized: "" };
  const check = validateEgyptianPhone(String(raw));
  if (!check.ok) {
    return {
      ok: false,
      error: check.error.replace("رقم موبايل الطالب", label).replace("رقم موبايل ولي الأمر", label),
    };
  }
  return check;
}

export type CodeCheck =
  | { ok: true; normalized: string }
  | { ok: false; error: string };

/** 5-digit student code validation with Egyptian-Arabic errors */
export function validateStudentCode(raw: string): CodeCheck {
  const n = cleanRaw(raw);
  if (!n) return { ok: false, error: "كود الطالب مطلوب — 5 أرقام." };
  if (!/^\d+$/.test(n)) return { ok: false, error: "كود الطالب لازم يكون أرقام بس." };
  if (n.length !== 5) {
    return { ok: false, error: `كود الطالب لازم يكون 5 أرقام بالظبط — اللي كتبته ${n.length} رقم.` };
  }
  return { ok: true, normalized: n };
}

// ============================= MONEY =============================
// All storage is integer piastres. EGP floats only exist at the API boundary.

export function toPiastres(egp: number | string): number {
  const n = typeof egp === "string" ? parseFloat(normalizeDigits(egp).replace(/,/g, "")) : egp;
  if (!isFinite(n)) throw new Error("المبلغ اللي كتبته مش رقم صحيح.");
  const p = Math.round(n * 100);
  if (Math.abs(p) > 2_000_000_000) throw new Error("المبلغ ده كبير بشكل غير منطقي — راجعه تاني.");
  return p;
}

export function toEGP(piastres: number | null | undefined): number {
  return Math.round((piastres ?? 0)) / 100;
}

export function formatEGP(piastres: number | null | undefined): string {
  const egp = toEGP(piastres);
  const s = egp % 1 === 0 ? egp.toLocaleString("en-EG") : egp.toLocaleString("en-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${s} جنيه`;
}

// ============================= DATES =============================

const DAY_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MONTH_NAMES = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

export function dayNameAR(dow: number): string { return DAY_NAMES[((dow % 7) + 7) % 7]; }
export function monthNameAR(month1to12: number): string { return MONTH_NAMES[month1to12 - 1] ?? ""; }

/** YYYY-MM-DD in Africa/Cairo local time (DST-safe via Intl) */
export function todayStr(now = new Date()): string {
  // en-CA gives YYYY-MM-DD; timeZone handles Cairo DST (UTC+2/+3) correctly
  return cairoDateStr(now);
}

/** YYYY-MM-DD of ANY Date in Africa/Cairo local time — use for grouping/filtering
 *  ledger timestamps so early-morning (00:00–03:00) transactions land on the
 *  correct Cairo day instead of the UTC "yesterday". */
export function cairoDateStr(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** HH:MM الحالي بتوقيت القاهرة (DST-safe) — للمقارنة بأوقات الحصص على السيرفر */
export function nowHM(now = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
}

/** UTC offset of Africa/Cairo at the given instant, in minutes (+120 or +180). */
function cairoOffsetMinutes(d: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo", hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(d).reduce<Record<string, string>>((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  const asUTC = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return Math.round((asUTC - d.getTime()) / 60000);
}

/** حدود يوم كامل بتوقيت القاهرة كساعات UTC دقيقة (بيتعامل مع DST).
 *  startOf("2026-08-31") = لحظة نص ليل 31 أغسطس بتوقيت القاهرة. */
export function cairoDayBounds(date: string): { start: Date; end: Date } {
  const noonUTC = new Date(`${date}T12:00:00.000Z`);
  const offset = cairoOffsetMinutes(noonUTC);
  let start = new Date(new Date(`${date}T00:00:00.000Z`).getTime() - offset * 60000);
  // DST safety: لو الحدود طلعت غلط بساعة (تغيير التوقيت في نص الليل) صحّحها
  if (cairoDateStr(start) !== date) start = new Date(start.getTime() + 3600 * 1000);
  const end = new Date(start.getTime() + 24 * 3600 * 1000 - 1);
  return { start, end };
}

export function formatTime12(t: string): string {
  // "17:00" → "5:00 م"
  const [hStr, m] = (t ?? "").split(":");
  let h = parseInt(hStr, 10);
  if (isNaN(h)) return t;
  const suffix = h >= 12 ? "م" : "ص";
  h = h % 12 || 12;
  return `${h}:${m ?? "00"} ${suffix}`;
}

/** نطاق وقت مضغوط: «8:00-10:00 ص» لو نفس الفترة، أو «11:00 ص-1:00 م» لو مختلفة.
    بيقلل التبعثر البصري في الشبكات والقايم، وبيمنع كسر الـ bidi وسط السلسلة. */
export function formatTimeRange12(a: string, b: string): string {
  const ta = formatTime12(a);
  const tb = formatTime12(b);
  if (!/[صم]$/.test(ta) || !/[صم]$/.test(tb)) return `${a}-${b}`;
  const sa = ta.slice(-1), sb = tb.slice(-1);
  if (sa === sb) return `${ta.slice(0, -2)}-${tb.slice(0, -2)} ${sb}`;
  return `${ta.slice(0, -2)} ${sa}-${tb.slice(0, -2)} ${sb}`;
}

export function formatDateAR(dateStr: string): string {
  // "2026-08-25" → "25 أغسطس 2026"
  const [y, m, d] = (dateStr ?? "").split("-").map(Number);
  if (!y || !m || !d) return dateStr ?? "";
  return `${d} ${monthNameAR(m)} ${y}`;
}

/** صيغة يوم/شهر/سنة موحّدة بأرقام لاتينية: "2026-12-27" → "27/12/2026" */
export function formatDateDMY(dateStr: string): string {
  const s = (dateStr ?? "").slice(0, 10);
  const [y, m, d] = s.split("-").map(Number);
  if (!y || !m || !d) return dateStr ?? "";
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
}

/* ================= صيغ موحّدة للمنصة كلها (مراجعة 28/12 بند ٢٢) =================
   التاريخ: «28 ديسمبر 2026» بأرقام لاتينية · الوقت: «7:35 م» 12 ساعة بمسافة
   الأرقام: لاتينية بفاصلة آلاف · العملة: «ج» في الكروت و«جنيه» في التقارير
   كل الشاشات بتستخدم دول بدل toLocaleString("ar-EG") اللي بيطلع أرقام عربية
   أو صيغ 24 ساعة أو ISO — مصدر واحد للشكل في كل حتة. */

/** لحظة ISO → «7:35 م» بتوقيت القاهرة (12 ساعة، مسافة قبل ص/م، أرقام لاتينية) */
export function formatTimeISO12(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit", hour12: true,
  }).formatToParts(d).reduce<Record<string, string>>((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  const suffix = parts.dayPeriod?.toLowerCase().startsWith("p") ? "م" : "ص";
  const h = parts.hour?.replace(/^0/, "") ?? "";
  return `${h}:${parts.minute ?? "00"} ${suffix}`;
}

/** لحظة ISO → «28 ديسمبر 2026 · 7:35 م» — الصيغة الموحدة للتواريخ مع وقت */
export function formatDateTimeAR(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (isNaN(d.getTime())) return "";
  const date = cairoDateStr(d);
  return `${formatDateAR(date)} · ${formatTimeISO12(d)}`;
}

/** لحظة ISO → «28 ديسمبر 2026» بتوقيت القاهرة — الصيغة الموحدة للتاريخ لوحده */
export function formatDateOf(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (isNaN(d.getTime())) return "";
  return formatDateAR(cairoDateStr(d));
}
