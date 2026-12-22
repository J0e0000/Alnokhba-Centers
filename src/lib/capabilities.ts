/* ============================================================
   ميزات المركز القابلة للتشغيل/الإيقاف (Center Capabilities)
   ------------------------------------------------------------
   - القدرة = ميزة بتتفعّل/تتعطل على مستوى المركز (مش على مستوى الحساب).
   - الصلاحيات الحسابية (Account permissions — lib/permissions.ts) منفصلة تمامًا.
   - الفحص النهائي: صلاحية الحساب + قدرة المركز + السياق + الملكية.
   - الملف ده مشترك (client + server) — ممنوع server-only هنا.
   - معمارية قابلة للامتداد: قدرة جديدة = مفتاح جديد في الكتالوج من غير
     تغيير في نواة الحضور (الأحداث الموحدة بتقبل أي method).
============================================================ */

export type CapabilityKey =
  | "name_attendance"        // التحضير بالاسم / التحضير المعكوس (يدوي)
  | "static_qr"              // مسح كارت الطالب (QR الثابت) + كود الطالب
  | "dynamic_qr"             // QR الحصة المتنقل (slot QR قصير العمر)
  | "student_self_scan"      // الطالب يمسح كود الحصة بنفسه من البورتال
  | "staff_qr_checkin"       // حضور الموظفين بمسح QR شاشة المركز
  | "fingerprint"            // حضور ببصمة (عتاد خارجي — اختياري)
  | "late_checkin"           // السماح بتسجيل حضور "متأخر"
  | "teacher_auto_attendance" // حضور المدرس تلقائي عند بدء الحصة
  | "trusted_devices"        // ربط جهاز موثوق بطالب (Master Prompt §10) — افتراضي مقفول
  | "rec_auto_detect"        // الاستقبال: التعرف التلقائي على حصص الجدول (نوافذ الحضور)
  | "rec_auto_open"          // الاستقبال: الفتح التلقائي للحصة بأول حضور
  | "rec_auto_group"         // الاستقبال: المطابقة التلقائية للمجموعة/الحصة
  | "rec_smart_suggest"      // الاستقبال: الاقتراحات الذكية أثناء الكتابة
  | "rec_quick_register"     // الاستقبال: تسجيل طالب جديد سريع
  | "rec_multi_group"        // الاستقبال: حضور أكثر من حصة في نفس العملية
  | "rec_walkin"             // الاستقبال: حضور الزائر (طالب غير مسجل في المجموعة) — افتراضي مقفول
  | "rec_quick_pay"          // الاستقبال: تسجيل دفعة سريعة من شاشة الاستقبال
  | "rec_instant_pay"        // الاستقبال: لوحة التحصيل الفوري بعد الحضور + اختصارات المبالغ
  | "rec_batch"              // الاستقبال: التحضير الجماعي من تفاصيل الحصة
  | "rec_shortcuts"          // الاستقبال: اختصارات الكيبورد
  | "rec_auto_classify"      // الاستقبال: التصنيف التلقائي (لحاقن المرحلة من المجموعة)
  // أقسام الموقع العام (/center-home) — تحكم المنصة/المدير في إيه اللي يبان للسنتر
  | "site_teachers"
  | "site_groups"
  | "site_payments"
  | "site_services"
  | "site_enroll"
  // أكواد الطلاب الهرمية (بادئة الصف + رقم تسلسلي)
  | "hierarchical_codes"
  // بورتال المدرس — ميزات يتحكم فيها المدير
  | "teacher_money_view"
  | "teacher_attendance";

export type CapabilityGroup = "students" | "staff" | "site" | "reception" | "teacher_portal";

export type CapabilityMeta = {
  label: string;
  desc: string; // شرح قصير جوه علامة "!"
  group: CapabilityGroup;
  defaultEnabled: boolean;
  /** أي طرق حضور موحدة بترتبط بالقدرة دي (للعرض في الإعدادات) */
  methods?: string[];
};

export const CAPABILITY_CATALOG: Record<CapabilityKey, CapabilityMeta> = {
  name_attendance: {
    label: "التحضير بالاسم",
    desc: "تسجيل حضور الطلاب يدويًا من الشاشة (تحديد فردي أو تحضير معكوس للغايبين).",
    group: "students",
    defaultEnabled: true,
    methods: ["NAME"],
  },
  static_qr: {
    label: "QR ثابت (كارت الطالب)",
    desc: "مسح كارت الطالب أو كتابة كوده — الكود ثابت مدى الحياة.",
    group: "students",
    defaultEnabled: true,
    methods: ["STATIC_QR"],
  },
  dynamic_qr: {
    label: "QR متغير (QR الحصة) — حضور ذاتي",
    desc: "كود يتغير تلقائيًا كل 10 ثواني — الطالب يمسحه من موبايله يسجّل حضوره بنفسه. مطفي افتراضيًا — فعّلها من هنا بس لو شغال بيها، والوضع العادي (الكود/الكارت/الاسم) مش بيتأثر خالص.",
    group: "students",
    defaultEnabled: false,
    methods: ["DYNAMIC_QR"],
  },
  student_self_scan: {
    label: "المسح الذاتي للطالب",
    desc: "الطالب يسجّل حضوره بنفسه بمسح كود الحصة من بورتال الطالب — بدون استقبال.",
    group: "students",
    defaultEnabled: true,
    methods: ["DYNAMIC_QR"],
  },
  staff_qr_checkin: {
    label: "حضور الموظفين بـ QR",
    desc: "شاشة ثابتة في المركز تعرض كود متغير — الموظف يمسحه من موبايله يسجّل حضوره.",
    group: "staff",
    defaultEnabled: true,
    methods: ["DYNAMIC_QR"],
  },
  fingerprint: {
    label: "حضور بالبصمة",
    desc: "يتطلب جهاز بصمة متوافق مع النظام — تكامل خارجي اختياري (حتى 3 بصمات افتراضيًا).",
    group: "staff",
    defaultEnabled: false,
    methods: ["FINGERPRINT"],
  },
  late_checkin: {
    label: "حضور متأخر",
    desc: "السماح بتسجيل الطالب بحالة «متأخر» — لما تقفلها الحضور بيبقى حاضر أو بعذر بس.",
    group: "students",
    defaultEnabled: true,
    methods: [],
  },
  teacher_auto_attendance: {
    label: "حضور المدرس تلقائي",
    desc: "لما الحصة تفتح، المدرس يتسجل حاضر تلقائيًا بتوقيت البدء — من غير خطوة إضافية.",
    group: "staff",
    defaultEnabled: true,
    methods: ["SESSION_START"],
  },
  trusted_devices: {
    label: "الأجهزة الموثوقة (قفل جهاز الطالب)",
    desc: "طالب واحد = جهاز واحد موثوق. أول حضور ناجح بيربط موبايل الطالب بحسابه — ومحاولات التسجيل من جهاز تاني بتترفض وتتنبه للإدارة. الاسترجاع من إعدادات الحضور.",
    group: "students",
    defaultEnabled: false,
    methods: ["DYNAMIC_QR", "STATIC_QR"],
  },
  // ==================== الاستقبال الذكي (شاشة استقبال الحضور) ====================
  // افتراضيات آمنة: كل حاجة ON عشان تطابق السلوك الحالي — الزائر بس OFF (ميزة جديدة).
  rec_auto_detect: {
    label: "الاستقبال: التعرف التلقائي على الحصص",
    desc: "حصص الجدول بتظهر لوحدها في شاشة الاستقبال لما تقرب وقتها (نوافذ الحضور القابلة للضبط تحت) — من غير ما حد يفتحها يدويًا.",
    group: "reception",
    defaultEnabled: true,
  },
  rec_auto_open: {
    label: "الاستقبال: الفتح التلقائي بأول حضور",
    desc: "أول طالب يتسجل في حصة مجدولة → الحصة بتفتح لوحدها وبيتسجل وقت أول حضور فعلًا. لو قفلتها لازم حد يفتح الحصة من الكارت الأول.",
    group: "reception",
    defaultEnabled: true,
  },
  rec_auto_group: {
    label: "الاستقبال: المطابقة التلقائية للمجموعة",
    desc: "البحث بيحدد الحصة المناسبة لوحدها لو مفيش لبس — من غير سؤال. لو قفلتها الشاشة هتعرض الخيارات وانت تختار دايمًا.",
    group: "reception",
    defaultEnabled: true,
  },
  rec_smart_suggest: {
    label: "الاستقبال: الاقتراحات الذكية",
    desc: "أنت بتكتب، القايمة بتقترح الطلاب المطابقين (اسم/كود/موبايل) مع الكود والمرحلة — تختار بضغطة بدل ما تكتب كل حاجة.",
    group: "reception",
    defaultEnabled: true,
  },
  rec_quick_register: {
    label: "الاستقبال: تسجيل طالب جديد سريع",
    desc: "تسجيل طالب مش موجود + مجموعته + حضوره من شاشة الاستقبال في عملية واحدة — من غير التنقل لشاشة الطلاب.",
    group: "reception",
    defaultEnabled: true,
  },
  rec_multi_group: {
    label: "الاستقبال: حضور أكثر من حصة",
    desc: "السماح بتسجيل حضور الطالب في أكتر من حصة في نفس العملية (اختيار صريح دايمًا — النظام عمريه ما بيتسجل لوحده).",
    group: "reception",
    defaultEnabled: true,
  },
  rec_walkin: {
    label: "الاستقبال: حضور الزائر (Walk-in)",
    desc: "تسجيل حضور طالب مش مسجل في المجموعة — كزائر مرة واحدة أو بإضافته للمجموعة. الزائر بيدفع حسب سياسة المركز (مش معفى تلقائيًا). إعداداته (الأدوار/الموافقة/الحساب) تحت المفتاح.",
    group: "reception",
    defaultEnabled: false,
  },
  rec_quick_pay: {
    label: "الاستقبال: دفعة سريعة",
    desc: "تسجيل دفعة (كاملة أو جزئية) من شاشة الاستقبال وتفاصيل الحصة — بيتسجل في الصندوق والليدجر بنفس نظام المدفوعات بالظبط.",
    group: "reception",
    defaultEnabled: true,
  },
  rec_instant_pay: {
    label: "الاستقبال: التحصيل الفوري بعد الحضور",
    desc: "بمجرد تسجيل حضور الطالب، لوحة تحصيل صغيرة تظهر في نفس مكان النتيجة فورًا: المبلغ المستحق + إدخال جاهز + اختصارات المبالغ + كاش/محفظة/مختلط، والمتبقي والزيادة بيتحسبوا لحظيًا. تخطيها مبيأثرش على الحضور.",
    group: "reception",
    defaultEnabled: true,
  },
  rec_batch: {
    label: "الاستقبال: التحضير الجماعي",
    desc: "تحضير مجموعة طلاب محددين دفعة واحدة من تفاصيل الحصة (بتحديد صريح — مش للكل بالغلط).",
    group: "reception",
    defaultEnabled: true,
  },
  rec_shortcuts: {
    label: "الاستقبال: اختصارات الكيبورد",
    desc: "اختصارات سريعة: «/» للبحث، «C» للكاميرا، «R» للتحديث، «?» لعرض الاختصارات — الأعمال المالية عمرها ما بتكون على اختصار.",
    group: "reception",
    defaultEnabled: true,
  },
  rec_auto_classify: {
    label: "الاستقبال: التصنيف التلقائي للطالب",
    desc: "مرحلة الطالب الجديد بتتلحّق لوحدها من المجموعة اللي بتسجل فيه — من غير سؤال إضافي للاستقبال.",
    group: "reception",
    defaultEnabled: true,
  },
  site_teachers: {
    label: "الموقع: قايمة المدرسين",
    desc: "قسم المدرسين والمواد في الموقع العام بتاع السنتر (صفحة الدومين).",
    group: "site",
    defaultEnabled: true,
  },
  site_groups: {
    label: "الموقع: جروبات واتساب",
    desc: "قسم جروبات المراحل وزرار طلب اللينك على واتساب في الموقع العام.",
    group: "site",
    defaultEnabled: true,
  },
  site_payments: {
    label: "الموقع: طرق الدفع",
    desc: "قسم فودافون كاش / انستاباي / أونلاين في الموقع العام.",
    group: "site",
    defaultEnabled: true,
  },
  site_services: {
    label: "الموقع: الخدمات والمكتبة",
    desc: "قسم الخدمات (كتب، أكواد، مكتبة، ورش) ومواعيدها في الموقع العام.",
    group: "site",
    defaultEnabled: true,
  },
  site_enroll: {
    label: "الموقع: الحجز والتسجيل أونلاين",
    desc: "الزائر يدوس على أي مدرس في موقع السنتر ويحجز — فورم بيانات سريع، الطالب بيتسجل في النظام فورًا، والاستقبال (الكاشير) والمدير بيوصله إشعار لحظي. لو الطالب مسجل بالفعل مبيتكررش — الطلب بيوصل برضه لتثبيت مجموعاته.",
    group: "site",
    defaultEnabled: true,
  },
  hierarchical_codes: {
    label: "أكواد الطلاب الهرمية (بادئة الصف)",
    desc: "كود الطالب = بادئة صفه + رقم تسلسلي (مثال: الأول الإعدادي بادئة 15 → 150001، 150002…). العدّاد بيبدأ من بعد آخر كود موجود فمش هيكرر أي كود قديم، والرقم بيتوسّع تلقائيًا فوق 9999 من غير تغيير البادئة. فعّلها بعد ما تضبط البادئات من تاب «المراحل» — الصفوف من غير بادئة بتفضل على النظام العادي.",
    group: "students",
    defaultEnabled: false,
  },
  teacher_money_view: {
    label: "بورتال المدرس: فلوسي",
    desc: "المدرس يشوف مستحقاته بنفسه من بورتفاله: الرصيد الحالي، مستحقات الشهر، نسبته وسعر الحصة لكل مجموعة، وآخر الحركات. قراءة فقط — مفيش أي تعديل مالي من البورتال.",
    group: "teacher_portal",
    defaultEnabled: true,
  },
  teacher_attendance: {
    label: "بورتال المدرس: تسجيل الحضور",
    desc: "المدرس يحضّر طلاب حصص النهاردة بنفسه من بورتفاله (حاضر/غائب/بعذر + تراجع). الحصة بتتفتح لوحدها لو لسه مقفولة، ومفيش أي تحميل أو تحصيل فلوس من هنا — الفلوس للاستقبال. مطفي افتراضيًا — فعّلها لو عايز المدرس يشارك في التحضير.",
    group: "teacher_portal",
    defaultEnabled: false,
  },
};

export const CAPABILITY_KEYS = Object.keys(CAPABILITY_CATALOG) as CapabilityKey[];

export function isCapabilityKey(k: string): k is CapabilityKey {
  return k in CAPABILITY_CATALOG;
}

/** شكل القدرة زي ما الـ API بيرجّعه للعميل */
export type CapabilityState = { enabled: boolean; config: Record<string, unknown> };
export type CapabilityMap = Record<CapabilityKey, CapabilityState>;

/** الخريطة الافتراضية (قبل أي تخصيص) — من الكتالوج: QR الحصة المتغير مطفي افتراضيًا (طلب المالك) والباقي زي ما هو */
export function defaultCapabilityMap(): CapabilityMap {
  const map = {} as CapabilityMap;
  for (const key of CAPABILITY_KEYS) {
    // الـconfig الافتراضي من أول قراءة — قبل ما الصفوف تتبذر في القاعدة
    map[key] = { enabled: CAPABILITY_CATALOG[key].defaultEnabled, config: defaultCapabilityConfig(key) };
  }
  return map;
}

/** القيم الافتراضية للـ config لكل قدرة */
export function defaultCapabilityConfig(key: CapabilityKey): Record<string, unknown> {
  if (key === "fingerprint") return { maxUsers: 3 };
  if (key === "staff_qr_checkin") return { slotSeconds: 10 };
  if (key === "teacher_auto_attendance") return { requireCenterPresence: false };
  // نوافذ الحضور القابلة للضبط — كل سنتر بيظبطها من الإعدادات (ممنوع hardcode عالمي):
  // earlyMin = قبل بداية الحصة بقد إيه التسجيل مسموح، lateMin = بعد البداية بقد إيه لسه ينفع،
  // upcomingVisible = هل الحصص اللي بره النافذة بتظهر (كمعلومة) ولا مخفية خالص.
  if (key === "rec_auto_detect") return { earlyMin: 30, lateMin: 45, upcomingVisible: true };
  // التحصيل الفوري: shortcuts = قيم الاختصارات بالجنيه بترتيب ظهورها (الأدمن يضيف/يعدل/يحذف/يرتب)،
  // shortcutsEnabled = إظهار أزرار الاختصارات جوه لوحة التحصيل أو إخفاؤها.
  if (key === "rec_instant_pay") return { shortcutsEnabled: true, shortcuts: [65, 100, 50, 200] };
  // سياسة الزائر: roles = مين مسموح له، approval = محتاج مدير،
  // mode = ASK (سؤال لكل حالة) | ONCE (زائر مرة واحدة) | PERMANENT (إضافة دائمة للمجموعة)،
  // charge = الزائر بيتحمل سعر الحصة حسب سياسة المركز (مش معفى تلقائي أبدًا).
  if (key === "rec_walkin") return { roles: "MANAGER,RECEPTIONIST", approval: false, mode: "ASK", charge: true };
  return {};
}
