// ============================================================
// أدوار الموظفين والشاشات المسموحة لكل دور — مصدر واحد مشترك
// (بنود المالك 28/12 الجزء التاني بند ١١-٦: «كل إشعار لازم يوصّل لمكان موجود» —
//  السيرفر بيتحقق قبل الكتابة إن لينك الإشعار بيفتح شاشة موجودة فعلًا للدور اللي هيستلمه)
//
// الملف ده pure من غير JSX ولا "use client" ولا "server-only" — بيتستورد من:
//  - shell.tsx (الواجهة: tabsForRole بيبني الناف منه)
//  - staff-notify.ts (السيرفر: التحقق من اللينك قبل الكتابة)
// القايمة هنا هي نفس ROLE_ALLOWED اللي كانت في shell.tsx بالحرف — اتنقلت مش اتغيرت.
// ============================================================

export type StaffRoleLite = "MANAGER" | "RECEPTIONIST" | "TEACHER";

export const STAFF_ROLE_ALLOWED: Record<StaffRoleLite, readonly string[]> = {
  // المدير: كل الشاشات — المرحلة ١ (REORG-V1): `today` رجعت شاشة بتاب حقيقي
  // و`reports` بقت تاب مستقل جوه «الإعدادات والتقارير» (للمدير بس — قرار صلاحيات مش تنظيم واجهة)
  MANAGER: [
    "home", "reception", "today", "scan", "private",
    "students", "messages", "payments", "ledger", "accounting", "expenses", "books",
    // ب-١: «جدولي» (myschedule) تاب خاص بالمدرس — اتشال من ناف المدير
    "groups", "schedule", "teachers", "teachrequests",
    "settings", "reports", "approvals", "emergency", "reglink", "prefs", "help",
  ],
  // الاستقبال: «التقارير» مش في القائمة تاريخيًا وفضل كده — فتحها له قرار صلاحيات مش تنظيم واجهة
  RECEPTIONIST: ["home", "reception", "today", "scan", "private", "students", "messages", "payments", "books", "expenses", "schedule", "teachers", "teachrequests", "prefs"],
  // المدرس: home + رسايله + الجداول + جدولي (السيرفر بيفرض ملكية كل حاجة)
  TEACHER: ["home", "messages", "schedule", "myschedule", "prefs"],
};

/** لينكات قديمة/عميقة في مولّدات الإشعارات — بنطبعّها للشاشة الحقيقية قبل التحقق
 *  (نفس خريطة VIEW_REDIRECT في shell.tsx — المرحلة ١: تحويل `today` اتشال
 *  لأنها بقت شاشة بتاب حقيقي جوه «الرئيسية»، فاللينك بيفتح الشاشة نفسها) */
const LINK_REDIRECT: Record<string, string> = {};

/** هل اللينك بيفتح شاشة موجودة فعلًا للدور ده؟
 *  الأدمن المنصة مش في القايمة — له ناف خاص (طلبات الانضمام، السناتر...) فبنقبل لينكه زي ما هو.
 *  ب-٣: اللينك ممكن يحمل قسم: "messages:teachers" — التحقق على الجزء الأول بس (الشاشة)،
 *  والقسم بيتحفظ مع اللينك عشان الشاشة تفتح على التاب الصح.
 *  بند ٩ (برومبت الإصلاح): لينك حصة بالتحديد "today:<sessionId>" مسموح لكل الأدوار —
 *  الضغطة على الإشعار بتفح الحصة نفسها مباشرة (مش شاشة عامة)، والسيرفر بيفرض ملكية/صلاحيات كل عملية جوّه الحصة.
 */
export function staffLinkAllowed(role: string, link: string): boolean {
  if (role === "ADMIN") return true;
  const [view, sub] = link.split(":");
  if (view === "today" && sub) return true; // بند ٩: فتح حصة بالتحديد من الإشعار
  const allowed = STAFF_ROLE_ALLOWED[role as StaffRoleLite];
  if (!allowed) return false;
  const normalized = LINK_REDIRECT[view] ?? view;
  return allowed.includes(normalized);
}

/** تطبيع اللينك قبل الحفظ (today → reception) — ب-٣: التطبيع على الجزء الأول بس،
 *  واللينك بيتحفظ كامل بالقسم ("messages:teachers") عشان الضغطة تفتح الشاشة على التاب الصح */
export function staffLinkNormalized(link: string): string {
  const [view, ...rest] = link.split(":");
  const normalized = LINK_REDIRECT[view] ?? view;
  return rest.length > 0 ? `${normalized}:${rest.join(":")}` : normalized;
}
