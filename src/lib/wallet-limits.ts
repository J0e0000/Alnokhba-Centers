import "server-only";
import { db } from "@/lib/db";

/* ============================================================
   بند ٨ من برومبت الإصلاح — حد السالب المسموح لرصيد الطالب
   ------------------------------------------------------------
   - مخزن في CenterCapability بمفتاح مخصص (config JSON) — بدون أي migration
     (نفس بنية المفاتيح الموجودة، والقيمة بتتعدل من الإعدادات ← المالية).
   - الافتراضي ٥٠٠ ج.م حسب بند ٨ — وقابل للتعديل من المدير.
   - الرصيد مينزلش تحت سالب الحد: أي خصم أو سحب زيادة بيتوقف برسالة
     «وصل لحد السالب المسموح» — والحد بيتطبق على الخصم التلقائي (بند ٧) كمان.
   - صفر يعني ممنوع النزول تحت الصفر خالص (أدق صرامة).
============================================================ */

export const NEGATIVE_LIMIT_KEY = "finance_negative_limit";
export const NEGATIVE_LIMIT_DEFAULT_PI = 500_00; // ٥٠٠ ج بالقروش

/** يقرأ حد السالب المسموح للسنتر (قروش) — فشل القراءة عمره ما بيكسر العملية المالية */
export async function getNegativeLimitPi(centerId: string): Promise<number> {
  try {
    const row = await db.centerCapability.findUnique({
      where: { centerId_key: { centerId, key: NEGATIVE_LIMIT_KEY } },
    });
    if (!row || row.enabled === false) return NEGATIVE_LIMIT_DEFAULT_PI;
    const cfg: { limitPi?: unknown } = row.config ? JSON.parse(row.config) : {};
    const v = Number(cfg.limitPi);
    return Number.isFinite(v) && v >= 0 ? Math.floor(v) : NEGATIVE_LIMIT_DEFAULT_PI;
  } catch {
    return NEGATIVE_LIMIT_DEFAULT_PI;
  }
}

/** رسالة الرفض الموحدة — نفس النص حرفياً في كل المسارات (خصم تلقائي / سحب / تسوية) */
export function negativeLimitMessage(limitPi: number): string {
  return `وصل لحد السالب المسموح (${Math.round(limitPi / 100)} ج.م) — أي خصم أو سحب زيادة متوقف. لازم سداد الأول.`;
}
