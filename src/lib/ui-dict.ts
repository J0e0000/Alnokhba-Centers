/* ============================================================
   ui-dict.ts — قاموس واجهة الإنجليزي المركزي (2026-12-03)
   مطلوب operator 3/12 (PART 1-1): مبدّل اللغة يبدل شاشات التطبيق فعليًا.
   الأسلوب: الطبقة المشتركة (PageHeader/SectionCard/Stat) بتسأل هنا بالعنوان
   العربي نفسه — اللي مش موجود يفضل زي ما هو (فشل صامت آمن).
   نصوص المستخدم المكتوبة (أسماء طلاب/سنترات) ما بتترجمش أبدًا.
============================================================ */

/** عناوين الصفحات (PageHeader title) */
export const EN_PAGE_TITLES: Record<string, string> = {
  "الإعدادات": "Settings",
  "الحضور": "Attendance",
  "الطلاب": "Students",
  "المجموعات": "Groups",
  "الحسابات": "Accounts",
  "المدرسين": "Teachers",
  "السناتر": "Centers",
  "الفوترة": "Billing",
  "الاشتراكات": "Subscriptions",
  "النظام": "System",
  "المراقبة": "Monitoring",
  "تحليلات المنصة": "Platform Analytics",
  "النسخ الاحتياطية والاستعادة": "Backups & Restore",
  "زكي، العقل الذكي": "Zaki, the AI Brain",
  "الأقسام والميزات": "Modules & Features",
  "الفرق": "Teams",
};

/** أوصاف الصفحات (PageHeader subtitle) */
export const EN_PAGE_SUBTITLES: Record<string, string> = {
  "هوية السنتر والقوالب والموظفين والسجل": "Center identity, templates, staff & audit log",
  "لوحة واحدة لكل طرق التسجيل، كود · سكان · اسم": "One panel for every check-in method: code · scan · name",
  "نسخ تلقائية كل جمعة 10 مساءً بتوقيت القاهرة + نسخة يومية خفيفة، والتنزيل اليدوي هو الضمان الحقيقي": "Automatic backups every Friday 10 PM Cairo time + a light daily copy — manual download is the real safety net",
  "وصّل زكي بأي موديل ذكي متوافق مع OpenAI، أو خلّيه بالمخ المدمج": "Connect Zaki to any OpenAI-compatible model, or keep the built-in brain",
  "فواتير اشتراكات السنترات": "Center subscription invoices",
  "فهم البيزنس: نمو السناتر، الإيراد، التجديدات، والاشتراكات المستحقة، مش مجرد عدّادات": "Business insight: center growth, revenue, renewals & due subscriptions — not just counters",
  "فرق العمل، للتنظيم والمتابعة. عضوية الفريق مش بتدي أي صلاحيات إضافية.": "Work teams for organization and tracking — team membership grants no extra permissions.",
  "عدد الطلاب النشطين في كل سنتر (أساس الفوترة)": "Active students per center (billing basis)",
  "خطط الاشتراك وإعدادات المنصة": "Subscription plans & platform settings",
  "تسعير شرائح AlNokhba Management، 600 ج أساسي (أول 100 طالب) + شرائح تنازلية، والفوترة على كل الطلاب المسجلين غير الأرشيف": "AlNokhba Management tiered pricing — EGP 600 base (first 100 students) + descending tiers, billed on all non-archived enrolled students",
  "تحكم المنصة الكامل: ميزات كل خطة تجارياً، وقفل أقسام سنتر معين، والسيرفر هو اللي بيفرض كل قرار": "Full platform control: per-plan commercial features and per-center module locks — the server enforces every decision",
  "المجموعات والمواد والمراحل والمدرسين": "Groups, subjects, grades & teachers",
  "الصندوق والمصروفات ومستحقات المدرسين": "Cash box, expenses & teacher dues",
  "آخر العمليات على المنصة، بتتحدث تلقائياً": "Latest platform activity, auto-refreshing",
};

/** عناوين الكروت والأقسام (SectionCard title) */
export const EN_SECTION_TITLES: Record<string, string> = {
  "آخر الدفعات": "Latest Payments",
  "آخر العمليات": "Recent Activity",
  "آخر المبيعات": "Recent Sales",
  "آخر مبيعات الكودات": "Recent Code Sales",
  "إعلان جديد": "New Announcement",
  "اشتراكك": "Your Subscription",
  "الإعفاءات والخصومات": "Exemptions & Discounts",
  "الإعلانات المنشورة": "Published Announcements",
  "الحسابات والمدفوعات": "Accounts & Payments",
  "الطلاب حسب السنتر": "Students by Center",
  "القاعات": "Rooms",
  "المخزون": "Inventory",
  "المواد والمجموعات": "Subjects & Groups",
  "بيانات الطالب": "Student Details",
  "بيانات الهوية": "Identity Details",
  "تفضيلاتي الشخصية": "My Preferences",
  "تقرير مبيعات الكتب": "Book Sales Report",
  "تنبيهات الواتساب، تفعيل من المدير": "WhatsApp Alerts — enabled by the manager",
  "ثيم الألوان": "Color Theme",
  "حركة الفلوس النهاردة": "Today's Cash Movement",
  "حزمة النخبة+ ✨": "Nokhba+ Pack ✨",
  "حصة النهاردة": "Today's Session",
  "حصص النهاردة": "Today's Sessions",
  "حضور الطلاب، ميزات المركز": "Student Attendance — Center Features",
  "حضور الموظفين والمدرسين": "Staff & Teacher Attendance",
  "خطط الاشتراك": "Subscription Plans",
  "دفتر اليومية (للتصدير المحاسبي)": "Journal (for accounting export)",
  "سجل الحضور": "Attendance Log",
  "سجل الفواتير": "Invoice Log",
  "سجل المزامنات والاستردادات": "Sync & Restore Log",
  "سجل المصروفات": "Expense Log",
  "سجل النسخ والاستعادة (آخر 30 عملية)": "Backup & Restore Log (last 30 operations)",
  "طلباتي": "My Requests",
  "طلباتي المستنية قرار المدير": "My Requests Awaiting Manager Decision",
  "كشف الحساب (الليدجر)": "Account Statement (Ledger)",
  "لقطات قاعدة البيانات (للاستعادة)": "Database Snapshots (for restore)",
  "ماتريكس السنترات × الأقسام": "Centers × Modules Matrix",
  "مصنفات Excel (ملف لكل سنتر)": "Excel Workbooks (one file per center)",
  "معاينة حية": "Live Preview",
  "معلومات المنصة": "Platform Info",
  "مفيش طلبات مستنية": "No Pending Requests",
  "ملخص الحصة": "Session Summary",
  "موديل زكي اللغوي (اختياري)": "Zaki LLM Model (optional)",
  "ميزات الخطط (قوالب تجارية)": "Plan Features (commercial templates)",
  "نشاط مباشر": "Live Activity",
  "واتساب": "WhatsApp",
  "① حزمة الطوارئ (أوفلاين، HTML)": "① Emergency Pack (offline HTML)",
  "② استيراد ملف الاسترداد (SYNC BACK)": "② Import Restore File (SYNC BACK)",
};

/** بطاقات الإحصاء (Stat label) */
export const EN_STAT_LABELS: Record<string, string> = {
  "أنواع الأكواد": "Code Types",
  "إجمالي السناتر": "Total Centers",
  "إجمالي الطلاب": "Total Students",
  "إجمالي الطلاب (غير مؤرشف)": "Total Students (non-archived)",
  "إجمالي الطلاب النشطين": "Active Students Total",
  "إيراد 12 شهر": "12-Month Revenue",
  "اشتراكات تنتهي قريب": "Subscriptions Ending Soon",
  "اشتراكات قريبة": "Upcoming Subscriptions",
  "بعذر": "Excused",
  "حاضر": "Present",
  "حصص حضرها": "Sessions Attended",
  "سناتر شغالة": "Active Centers",
  "سنترات شغالة": "Active Centers",
  "طاقم العمل": "Staff",
  "طلاب على المنصة": "Students on Platform",
  "طلاب فعالين": "Active Students",
  "عدد السنترات": "Centers Count",
  "عدد العمليات": "Operations Count",
  "عدد الفرق": "Teams Count",
  "عدد الفواتير": "Invoices Count",
  "عدد الكتب": "Books Count",
  "غائب": "Absent",
  "لم يُسجل": "Not Recorded",
  "مستحقات معلّقة": "Pending Dues",
  "مسجلين": "Enrolled",
  "موقوفة": "Suspended",
  "نسخ اتباعت": "Backups Downloaded",
};

/** البحث الشامل: بيترجّع الإنجليزي لو موجود، وإلا النص زي ما هو */
export function enOr(key: string, dict: Record<string, string>): string {
  return dict[key] ?? key;
}
