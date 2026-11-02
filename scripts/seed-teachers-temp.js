/* بيانات مؤقتة للفحص البصري المحلي بس — سنتر تجريبي بهوية «سنتر تيتشرز»
   (نفس شكل نسخة الإنتاج) + دومينه في سجل المستأجرين. محلي فقط، يتجاهل بعد الفحص.
   الأرقام والعناوين من تحليل صفحة فيسبوك الحقيقية. */
const { PrismaClient } = require("@prisma/client");

const db = new PrismaClient();

const PROFILE = {
  tagline: "سنتر تيتشرز — مصنع الأوائل في حدائق الأهرام",
  intro:
    "مركز تعليمي لجميع المراحل — نخبة من المدرسين بألقابهم اللي الطلاب عارفاها، ومتابعة أول بأول لولي الأمر.",
  branches: [
    {
      label: "فرع البوابة الثانية",
      address: "حدائق الأهرام - البوابة الثانية - 18 ط - شارع العوضي - بجوار ماركت بيم - فرع النادي",
    },
  ],
  phones: {
    main: ["01109173019", "01109173018"],
    whatsapp: "01109173019",
    landline: [],
    payments: ["01109173019"],
    online: [],
  },
  libraryHours: "المكتبة متاحة يوميًا على مدار اليوم الدراسي",
  facebook: "https://www.facebook.com/profile.php?id=100090856842136",
  stages: [
    { name: "الصف الأول الثانوي", subjects: ["عربي", "إنجليزي", "رياضة", "فيزياء", "كيمياء"] },
    { name: "الصف الثاني الثانوي", subjects: ["عربي", "إنجليزي", "رياضة", "فيزياء", "كيمياء", "أحياء"] },
    { name: "الصف الثالث الثانوي", subjects: ["عربي", "إنجليزي", "فيزياء", "كيمياء", "أحياء", "فلسفة وعلم نفس"] },
    { name: "المرحلة الإعدادية", subjects: ["عربي", "رياضة", "ساينس", "دراسات"] },
  ],
  teachers: [
    { stage: "الثانوية العامة", subject: "اللغة الإنجليزية", names: ["محمد الورداني — The Giant"] },
    { stage: "الثانوية العامة", subject: "الكيمياء", names: ["محمد كامل — العلم الكامل"] },
    { stage: "الثانوية العامة", subject: "الرياضيات", names: ["محمد متولي — ساحر الرياضيات", "دعاء عثمان"] },
    { stage: "الثانوية العامة", subject: "اللغة العربية", names: ["محمد حسن — العبقري في العربي", "هويدا محمد"] },
    { stage: "الثانوية العامة", subject: "الفلسفة وعلم النفس", names: ["عمر الفاروق"] },
    { stage: "الثانوية العامة", subject: "التاريخ", names: ["عصام العزمي"] },
    { stage: "الإعدادية", subject: "الدراسات", names: ["مروة صلاح"] },
    { stage: "الإعدادية", subject: "الساينس", names: ["إسلام عادل", "ماجد عبد الغني", "نجلاء عرفان"] },
  ],
  services: [
    { icon: "library", title: "مكتبة السنتر", desc: "مذكرات وملزمات وبيع كتب" },
    { icon: "users", title: "مجموعات صغيرة", desc: "متابعة لطالب بأول بأول" },
  ],
  groups: [
    { stage: "جروب أولى ثانوي", hint: "الجداول والإعلانات اليومية" },
    { stage: "جروب تانية ثانوي", hint: "الجداول والإعلانات اليومية" },
    { stage: "جروب تالتة ثانوي", hint: "الجداول والإعلانات اليومية" },
  ],
};

(async () => {
  const existing = await db.center.findUnique({ where: { slug: "teachers-temp" } });
  if (existing) {
    await db.tenantDomain.deleteMany({ where: { centerId: existing.id } });
    await db.center.delete({ where: { id: existing.id } });
  }
  const center = await db.center.create({
    data: {
      name: "سنتر تيتشرز — Teachers Centers",
      slug: "teachers-temp",
      slogan: "مش مجرد سنتر.. ده مصنع الأوائل",
      phone: "01109173019",
      whatsapp: "01109173019",
      address: "حدائق الأهرام - البوابة الثانية - 18 ط - شارع العوضي",
      social: JSON.stringify({ facebook: PROFILE.facebook }),
      profile: JSON.stringify(PROFILE),
      status: "ACTIVE",
    },
  });
  await db.tenantDomain.create({
    data: { centerId: center.id, domain: "teacherscenter-xi.vercel.app", verified: true, verifiedAt: new Date() },
  });
  console.log("SEEDED:", center.id, center.name);
  await db.$disconnect();
})().catch((e) => {
  console.error("SEED-FAIL:", String(e.message).slice(0, 300));
  process.exit(1);
});
