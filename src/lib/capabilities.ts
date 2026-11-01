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
  // أقسام الموقع العام (/center-home) — تحكم المنصة/المدير في إيه اللي يبان للسنتر
  | "site_teachers"
  | "site_groups"
  | "site_payments"
  | "site_services"
  | "site_enroll";

export type CapabilityGroup = "students" | "staff" | "site";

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
    map[key] = { enabled: CAPABILITY_CATALOG[key].defaultEnabled, config: {} };
  }
  return map;
}

/** القيم الافتراضية للـ config لكل قدرة */
export function defaultCapabilityConfig(key: CapabilityKey): Record<string, unknown> {
  if (key === "fingerprint") return { maxUsers: 3 };
  if (key === "staff_qr_checkin") return { slotSeconds: 10 };
  if (key === "teacher_auto_attendance") return { requireCenterPresence: false };
  return {};
}
