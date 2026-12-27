/* ============================================================
   المنهج المصري الكاني 2026/2027 — مصدر الحقيقة الوحيد لبذر «سنتر إكسبريس»
   (Batch 2 — 27/12/2026 §3: ممنوع اختراع مادة أو شعبة أو مسار بره الملف ده)
   ------------------------------------------------------------
   - مادة واحدة لكل مادة (key ثابت) — «الرياضيات» سجل واحد تستخدمه 12 صف.
   - مصفوفة الصف→مادة بتكتب SubjectGrade: streamId=undefined تعني «كل شعب الصف».
   - علامات النجاح المدونة (ثالثة ثانوي: عربي 80، باقي المواد 60) بس هي الأرقام
     المذكورة — ممنوع ملء أي رقم مش مكتوب هنا (المواعيد الأسبوعية مش متوفرة).
   - الأنشطة واللغات-فقط مسحوقة بـ isOffered=false: موجودة في السنتر ومخفية عن
     ولي الأمر، والمدير يقدر يفعّل أي واحدة من إعدادات المواد.
============================================================ */

export type CurriculumStage = { code: string; name: string; order: number };
export type CurriculumGrade = { code: string; name: string; stageCode: string; order: number };
export type CurriculumStream = { key: string; name: string; system: "GENERAL" | "BACCALAUREATE" | null; isActive: boolean };
export type CurriculumSubject = { key: string; name: string; isOffered: boolean; counted: boolean };
export type CurriculumRow = {
  grade: string; // كود الصف: 11..16 · 21..23 · 31..33
  subject: string; // مفتاح المادة
  stream?: string; // مفتاح الشعبة — undefined = كل شعب الصف
  marks?: number; // مجموع الدرجات لما المنهج ينص عليه
  isOffered?: boolean; // false = مسحوق ومخفي
  electiveGroup?: string; // «اختار واحدة من المجموعة دي»
};

/** المراحل التلاتة — رياض الأطفال بره النطاق عمدًا (قرار البريف §3.1) */
export const CURRICULUM_STAGES: CurriculumStage[] = [
  { code: "1", name: "ابتدائي", order: 1 },
  { code: "2", name: "إعدادي", order: 2 },
  { code: "3", name: "ثانوي", order: 3 },
];

/** 12 صف — الترتيب 1..12 هو رُتبة السلم اللي بيقراها كود الطالب وفلاتر «أعلى/أقل» */
export const CURRICULUM_GRADES: CurriculumGrade[] = [
  { code: "11", name: "الصف الأول الابتدائي", stageCode: "1", order: 1 },
  { code: "12", name: "الصف الثاني الابتدائي", stageCode: "1", order: 2 },
  { code: "13", name: "الصف الثالث الابتدائي", stageCode: "1", order: 3 },
  { code: "14", name: "الصف الرابع الابتدائي", stageCode: "1", order: 4 },
  { code: "15", name: "الصف الخامس الابتدائي", stageCode: "1", order: 5 },
  { code: "16", name: "الصف السادس الابتدائي", stageCode: "1", order: 6 },
  { code: "21", name: "الصف الأول الإعدادي", stageCode: "2", order: 7 },
  { code: "22", name: "الصف الثاني الإعدادي", stageCode: "2", order: 8 },
  { code: "23", name: "الصف الثالث الإعدادي", stageCode: "2", order: 9 },
  { code: "31", name: "الصف الأول الثانوي", stageCode: "3", order: 10 },
  { code: "32", name: "الصف الثاني الثانوي", stageCode: "3", order: 11 },
  { code: "33", name: "الصف الثالث الثانوي", stageCode: "3", order: 12 },
];

/** الشعب لكل صف — مفتاح الصف هنا كود بريفي مختصر (p1=11 … s3=33) */
const GRADE_CODE_BY_SHORT: Record<string, string> = {
  p1: "11", p2: "12", p3: "13", p4: "14", p5: "15", p6: "16",
  pr1: "21", pr2: "22", pr3: "23",
  s1: "31", s2: "32", s3: "33",
};

const GENERAL_ONLY = (key: string): CurriculumStream[] => [{ key, name: "عام", system: null, isActive: true }];

/** §3.1 — بالظبط: أولى ثانوي سنة مشتركة، تانية ثانوي 7 شعب، تالتة ثانوي مسارات البكالوريا معطلة السنة دي */
export const CURRICULUM_STREAMS: { grade: string; streams: CurriculumStream[] }[] = [
  { grade: "11", streams: GENERAL_ONLY("general") },
  { grade: "12", streams: GENERAL_ONLY("general") },
  { grade: "13", streams: GENERAL_ONLY("general") },
  { grade: "14", streams: GENERAL_ONLY("general") },
  { grade: "15", streams: GENERAL_ONLY("general") },
  { grade: "16", streams: GENERAL_ONLY("general") },
  { grade: "21", streams: GENERAL_ONLY("general") },
  { grade: "22", streams: GENERAL_ONLY("general") },
  { grade: "23", streams: GENERAL_ONLY("general") },
  { grade: "31", streams: GENERAL_ONLY("general") },
  {
    grade: "32",
    streams: [
      { key: "general", name: "عام", system: null, isActive: true },
      { key: "sci", name: "علمي", system: "GENERAL", isActive: true },
      { key: "lit", name: "أدبي", system: "GENERAL", isActive: true },
      { key: "bac_med", name: "مسار الطب وعلوم الحياة", system: "BACCALAUREATE", isActive: true },
      { key: "bac_eng", name: "مسار الهندسة وعلوم الحاسب", system: "BACCALAUREATE", isActive: true },
      { key: "bac_bus", name: "مسار الأعمال", system: "BACCALAUREATE", isActive: true },
      { key: "bac_arts", name: "مسار الآداب والفنون", system: "BACCALAUREATE", isActive: true },
    ],
  },
  {
    grade: "33",
    streams: [
      { key: "general", name: "عام", system: null, isActive: true },
      { key: "sci_bio", name: "علمي علوم", system: "GENERAL", isActive: true },
      { key: "sci_math", name: "علمي رياضة", system: "GENERAL", isActive: true },
      { key: "lit", name: "أدبي", system: "GENERAL", isActive: true },
      // المسارات الأربعة معطلة السنة دي (مفيش طلاب بكالوريا في تالتة ثانوي 2026/2027)
      // — موجودة عشان 2027/2028 تلاقيها جاهزة وعمُر ما ما تظهر في أي قايمة السنة دي
      { key: "bac_med", name: "مسار الطب وعلوم الحياة", system: "BACCALAUREATE", isActive: false },
      { key: "bac_eng", name: "مسار الهندسة وعلوم الحاسب", system: "BACCALAUREATE", isActive: false },
      { key: "bac_bus", name: "مسار الأعمال", system: "BACCALAUREATE", isActive: false },
      { key: "bac_arts", name: "مسار الآداب والفنون", system: "BACCALAUREATE", isActive: false },
    ],
  },
];

/** §3.2 — 37 مادة بالأسماء الحرفية. مفيش حاجة تانية. */
export const CURRICULUM_SUBJECTS: CurriculumSubject[] = [
  { key: "arabic", name: "اللغة العربية", isOffered: true, counted: true },
  { key: "english", name: "اللغة الإنجليزية", isOffered: true, counted: true },
  { key: "math", name: "الرياضيات", isOffered: true, counted: true },
  { key: "science", name: "العلوم", isOffered: true, counted: true },
  { key: "integrated_science", name: "العلوم المتكاملة", isOffered: true, counted: true },
  { key: "social_studies", name: "الدراسات الاجتماعية", isOffered: true, counted: true },
  { key: "religion", name: "التربية الدينية", isOffered: true, counted: true },
  { key: "ict", name: "تكنولوجيا المعلومات والاتصالات", isOffered: true, counted: true },
  { key: "physics", name: "الفيزياء", isOffered: true, counted: true },
  { key: "chemistry", name: "الكيمياء", isOffered: true, counted: true },
  { key: "biology", name: "الأحياء", isOffered: true, counted: true },
  { key: "history", name: "التاريخ", isOffered: true, counted: true },
  { key: "geography", name: "الجغرافيا", isOffered: true, counted: true },
  { key: "philosophy_logic", name: "الفلسفة والمنطق", isOffered: true, counted: true },
  { key: "psychology_sociology", name: "علم النفس والاجتماع", isOffered: true, counted: true },
  { key: "statistics", name: "الإحصاء", isOffered: true, counted: true },
  { key: "programming_ai", name: "البرمجة والذكاء الاصطناعي", isOffered: true, counted: true },
  { key: "accounting", name: "المحاسبة", isOffered: true, counted: true },
  { key: "business_admin", name: "إدارة الأعمال", isOffered: true, counted: true },
  { key: "economics", name: "الاقتصاد", isOffered: true, counted: true },
  { key: "art", name: "التربية الفنية", isOffered: false, counted: false },
  { key: "music", name: "التربية الموسيقية", isOffered: false, counted: false },
  { key: "pe", name: "التربية الرياضية", isOffered: false, counted: false },
  { key: "tokatso", name: "أنشطة التوكاتسو", isOffered: false, counted: false },
  { key: "media_education", name: "الإعلام التربوي", isOffered: false, counted: false },
  { key: "theatre", name: "التربية المسرحية", isOffered: false, counted: false },
  { key: "library_research", name: "المكتبات ومهارات البحث", isOffered: false, counted: false },
  { key: "entrepreneurship_agri", name: "مهارات الزراعة وريادة الأعمال", isOffered: false, counted: false },
  { key: "entrepreneurship_industry", name: "مهارات الصناعة وريادة الأعمال", isOffered: false, counted: false },
  { key: "entrepreneurship_family", name: "مهارات إدارة الأسرة وريادة الأعمال", isOffered: false, counted: false },
  { key: "elective_activity", name: "نشاط اختياري", isOffered: false, counted: false },
  { key: "vocational_activity", name: "نشاط تربوي ومهني", isOffered: false, counted: false },
  { key: "connect_plus", name: "Connect Plus", isOffered: false, counted: false },
  { key: "second_language", name: "اللغة الأجنبية الثانية", isOffered: false, counted: false },
  { key: "advanced_level", name: "المستوى الرفيع", isOffered: false, counted: false },
  { key: "financial_literacy", name: "الثقافة المالية", isOffered: false, counted: false },
  { key: "national_education", name: "التربية الوطنية", isOffered: false, counted: false },
];

/** مختصرات الصفوف في مصفوفة §3.3 → أكوادها */
const g = (short: string) => GRADE_CODE_BY_SHORT[short];

/** مساعد صغير: صف من غير شعبة = لكل شعب الصف */
const row = (
  grade: string, subject: string,
  extra: Omit<CurriculumRow, "grade" | "subject"> = {},
): CurriculumRow => ({ grade: g(grade), subject, ...extra });

/** §3.3 — مصفوفة الصف→مادة. streamId=undefined يطبق على كل شعب الصف. */
export const CURRICULUM_MATRIX: CurriculumRow[] = [
  // ===== ابتدائي 1..3: العربية · الإنجليزية · الرياضيات · الدين — مخفي: التوكاتسو · Connect Plus
  ...(["p1", "p2", "p3"] as const).flatMap((gr) => [
    row(gr, "arabic"), row(gr, "english"), row(gr, "math"), row(gr, "religion"),
    row(gr, "tokatso", { isOffered: false }), row(gr, "connect_plus", { isOffered: false }),
  ]),
  // ===== ابتدائي 4..6: + العلوم · الدراسات · تكنولوجيا — مخفي: الأنشطة الأساسية + Connect Plus
  ...(["p4", "p5", "p6"] as const).flatMap((gr) => [
    row(gr, "arabic"), row(gr, "english"), row(gr, "math"), row(gr, "science"),
    row(gr, "social_studies"), row(gr, "religion"), row(gr, "ict"),
    row(gr, "art", { isOffered: false }), row(gr, "music", { isOffered: false }),
    row(gr, "pe", { isOffered: false }), row(gr, "entrepreneurship_agri", { isOffered: false }),
    row(gr, "entrepreneurship_industry", { isOffered: false }), row(gr, "entrepreneurship_family", { isOffered: false }),
    row(gr, "media_education", { isOffered: false }), row(gr, "theatre", { isOffered: false }),
    row(gr, "library_research", { isOffered: false }), row(gr, "connect_plus", { isOffered: false }),
  ]),
  // ===== إعدادي 1..3: نفس ابتدائي 4..6 — مخفي + نشاط اختياري · لغة ثانية · مستوى رفيع
  ...(["pr1", "pr2", "pr3"] as const).flatMap((gr) => [
    row(gr, "arabic"), row(gr, "english"), row(gr, "math"), row(gr, "science"),
    row(gr, "social_studies"), row(gr, "religion"), row(gr, "ict"),
    row(gr, "art", { isOffered: false }), row(gr, "music", { isOffered: false }),
    row(gr, "pe", { isOffered: false }), row(gr, "elective_activity", { isOffered: false }),
    row(gr, "second_language", { isOffered: false }), row(gr, "advanced_level", { isOffered: false }),
  ]),
  // ===== أولى ثانوي (سنة مشتركة — «عام» بس): العربية · الإنجليزية · الرياضيات · العلوم المتكاملة · التاريخ · الفلسفة والمنطق · الدين
  row("s1", "arabic"), row("s1", "english"), row("s1", "math"), row("s1", "integrated_science"),
  row("s1", "history"), row("s1", "philosophy_logic"), row("s1", "religion"),
  row("s1", "programming_ai", { isOffered: false }), row("s1", "second_language", { isOffered: false }),
  row("s1", "pe", { isOffered: false }), row("s1", "vocational_activity", { isOffered: false }),

  // ===== تانية ثانوي — المشترك بين الشعب والمسارات كلها (streamId=undefined)
  row("s2", "arabic"), row("s2", "english"), row("s2", "history"),
  // المشترك بين شعبتي علمي/أدبي (بس — الرياضيات في البكالوريا elective بس)
  row("s2", "math", { stream: "sci" }), row("s2", "math", { stream: "lit" }),
  // شعبة علمي: + الكيمياء · الفيزياء
  row("s2", "chemistry", { stream: "sci" }), row("s2", "physics", { stream: "sci" }),
  // شعبة أدبي: + الجغرافيا · علم النفس والاجتماع
  row("s2", "geography", { stream: "lit" }), row("s2", "psychology_sociology", { stream: "lit" }),
  // بكالوريا مسار الطب: (الرياضيات أو الفيزياء — اختار واحدة)
  row("s2", "math", { stream: "bac_med", electiveGroup: "bac_s2_med" }),
  row("s2", "physics", { stream: "bac_med", electiveGroup: "bac_s2_med" }),
  // بكالوريا مسار الهندسة: (الكيمياء أو البرمجة والذكاء الاصطناعي — اختار واحدة)
  row("s2", "chemistry", { stream: "bac_eng", electiveGroup: "bac_s2_eng" }),
  row("s2", "programming_ai", { stream: "bac_eng", electiveGroup: "bac_s2_eng" }),
  // بكالوريا مسار الأعمال: (المحاسبة أو إدارة الأعمال — اختار واحدة)
  row("s2", "accounting", { stream: "bac_bus", electiveGroup: "bac_s2_bus" }),
  row("s2", "business_admin", { stream: "bac_bus", electiveGroup: "bac_s2_bus" }),
  // بكالوريا مسار الآداب: (علم النفس أو اللغة الأجنبية الثانية — اختار واحدة)
  row("s2", "psychology_sociology", { stream: "bac_arts", electiveGroup: "bac_s2_arts" }),
  row("s2", "second_language", { stream: "bac_arts", electiveGroup: "bac_s2_arts" }),
  // مخفي في تانية ثانوي كله
  row("s2", "religion", { isOffered: false }), row("s2", "second_language", { isOffered: false }),
  row("s2", "pe", { isOffered: false }), row("s2", "national_education", { isOffered: false }),
  row("s2", "vocational_activity", { isOffered: false }), row("s2", "financial_literacy", { isOffered: false }),

  // ===== تالتة ثانوي — المشترك: العربية (80) · الإنجليزية (60)
  row("s3", "arabic", { marks: 80 }), row("s3", "english", { marks: 60 }),
  // علمي علوم: الأحياء · الكيمياء · الفيزياء (60 لكل مادة)
  row("s3", "biology", { stream: "sci_bio", marks: 60 }),
  row("s3", "chemistry", { stream: "sci_bio", marks: 60 }),
  row("s3", "physics", { stream: "sci_bio", marks: 60 }),
  // علمي رياضة: الرياضيات · الكيمياء · الفيزياء
  row("s3", "math", { stream: "sci_math", marks: 60 }),
  row("s3", "chemistry", { stream: "sci_math", marks: 60 }),
  row("s3", "physics", { stream: "sci_math", marks: 60 }),
  // أدبي: التاريخ · الجغرافيا · الإحصاء
  row("s3", "history", { stream: "lit", marks: 60 }),
  row("s3", "geography", { stream: "lit", marks: 60 }),
  row("s3", "statistics", { stream: "lit", marks: 60 }),
  // بكالوريا تالتة — مخفي السنة دي (المسارات معطلة) بس مسحوقة وجاهزة
  row("s3", "biology", { stream: "bac_med", isOffered: false }),
  row("s3", "chemistry", { stream: "bac_med", isOffered: false }),
  row("s3", "math", { stream: "bac_eng", isOffered: false }),
  row("s3", "physics", { stream: "bac_eng", isOffered: false }),
  row("s3", "economics", { stream: "bac_bus", isOffered: false }),
  row("s3", "math", { stream: "bac_bus", isOffered: false }),
  row("s3", "geography", { stream: "bac_arts", isOffered: false }),
  row("s3", "statistics", { stream: "bac_arts", isOffered: false }),
  // مخفي في تالتة ثانوي كله
  row("s3", "religion", { isOffered: false }), row("s3", "second_language", { isOffered: false }),
  row("s3", "national_education", { isOffered: false }), row("s3", "pe", { isOffered: false }),
  row("s3", "vocational_activity", { isOffered: false }),
];

/** أعداد جافة للتحقق — brief §3.5 */
export const CURRICULUM_COUNTS = {
  stages: CURRICULUM_STAGES.length,
  grades: CURRICULUM_GRADES.length,
  streamsS2: CURRICULUM_STREAMS.find((s) => s.grade === "32")?.streams.length ?? 0,
  streamsS3: CURRICULUM_STREAMS.find((s) => s.grade === "33")?.streams.length ?? 0,
  subjects: CURRICULUM_SUBJECTS.length,
  matrixRows: CURRICULUM_MATRIX.length,
};
