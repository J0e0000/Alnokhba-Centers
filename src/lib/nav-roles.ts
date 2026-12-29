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
  // المدير: كل الشاشات — بالاسم الصريح بعد دمج الاستقبال (الحضور/الجلسات/لوحة اليوم
  // مش تابات فوق بعد كده، بس لينكاتها المباشرة لسه شغالة)
  MANAGER: [
    "reception", "scan", "private", "home",
    "students", "messages", "payments", "ledger", "accounting", "expenses", "books",
    "groups", "schedule", "myschedule", "teachers", "teachrequests",
    "settings", "approvals", "emergency", "reglink", "prefs", "help",
  ],
  RECEPTIONIST: ["reception", "scan", "private", "home", "students", "messages", "payments", "books", "expenses", "schedule", "teachers", "teachrequests", "prefs"],
  // المدرس: home + رسايله + الجداول + جدولي (السيرفر بيفرض ملكية كل حاجة)
  TEACHER: ["home", "messages", "schedule", "myschedule", "prefs"],
};

/** لينكات قديمة/عميقة في مولّدات الإشعارات — بنطبعّها للشاشة الحقيقية قبل التحقق
 *  (نفس خريطة VIEW_REDIRECT في shell.tsx — «حصص اليوم» بقت جزء من استقبال الحضور) */
const LINK_REDIRECT: Record<string, string> = {
  today: "reception",
};

/** هل اللينك بيفتح شاشة موجودة فعلًا للدور ده؟
 *  الأدمن المنصة مش في القايمة — له ناف خاص (طلبات الانضمام، السناتر...) فبنقبل لينكه زي ما هو. */
export function staffLinkAllowed(role: string, link: string): boolean {
  if (role === "ADMIN") return true;
  const allowed = STAFF_ROLE_ALLOWED[role as StaffRoleLite];
  if (!allowed) return false;
  const normalized = LINK_REDIRECT[link] ?? link;
  return allowed.includes(normalized);
}

/** تطبيع اللينك قبل الحفظ (today → reception) عشان الضغطة تفتح الشاشة الصح */
export function staffLinkNormalized(link: string): string {
  return LINK_REDIRECT[link] ?? link;
}
