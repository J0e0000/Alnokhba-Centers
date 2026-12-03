import type { Metadata } from "next";

/* ============================================================
   SEO المركزي — مصدر الحقيقة الوحيد للهوية والروابط والبيانات
   الوصفية (metadata) في الموقع كله. أي صفحة عايزة title/description/
   canonical/OG بتستدعي pageMetadata() بدل ما تكتب JSON يدوي.
   ─────────────────────────────────────────────────────────────
   القواعد:
   - اسم الموقع الرسمي: AlNokhba Management (هوية المنصة الموحدة — بالترجمة الرسمية من البراند شيت).
   - الدومين الكانوني من NEXT_PUBLIC_SITE_URL، والافتراضي دومين
     الإنتاج الفعلي على Vercel.
   - ممنوع اختراع صفحات/منتجات غير موجودة — الموقع العام الوحيد
     حاليًا هو صفحة الهبوط «/».
============================================================ */

/* اسم الموقع الرسمي. النسخ المباعة (single-tenant) بتتجاوز الاسم عبر
   NK_BRAND_NAME على Vercel — المنصة الأساسية من غير المتغير ده بتفضل هويتها. */
export const SITE_NAME = process.env.NK_BRAND_NAME || "AlNokhba Management";

/** الوصف الرسمي للمنصة — مطابق لمحتوى صفحة الهبوط فعليًا (132→124 حرف — داخل مدى الـSERP) */
export const SITE_DESCRIPTION =
  "منصة إدارة السنترات التعليمية: حضور بالـ QR، حسابات ودفعات، اشتراكات، مستحقات مدرسين، بورتال طالب ومدرس، ووضع طوارئ أوفلاين.";

export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ||
  "https://alnokhba-centers-nine.vercel.app"
).replace(/\/+$/, "");

/* ============================================================
   التواصل الرسمي — مصدر واحد لأزرار واتساب في صفحة الهبوط.
   الرقم بالصيغة المحلية المصرية (01XXXXXXXXX) — تحويل wa.me بيتم
   بـtoWaNumber() من lib/wa-number (نفس المسار المُختبر في الرسائل).
   الرقم مؤكد من المالك 2026-11-30 عبر قناة alnokhba_management.
============================================================ */
export const CONTACT_WHATSAPP = "01288311778";

/* ============================================================
   WHATSAPP_NUMBER — الثابت الوحيد للرقم الدولي في لينكات wa.me
   (طلب الـspec 3/12: الرقم يتعرّف مرة واحدة وبنيت كل اللينكات منه،
   ممنوع هارد-كود الرقم في أي حتة تانية). القيمة مؤقتة لحد تأكيد
   المالك للرقم النهائي — Instinct هتبعته.
============================================================ */
export const WHATSAPP_NUMBER = "201288311778";

/** لينك واتساب جاهز من الثابت الوحيد — كل أزرار المعاينة بتستخدم ده */
export const waLink = (text?: string) =>
  `https://wa.me/${WHATSAPP_NUMBER}${text ? `?text=${encodeURIComponent(text)}` : ""}`;

/** رسالة طلب الديمو الجاهزة — بتفتح واتساب مكتوبة مسبقًا */
export const CONTACT_DEMO_MESSAGE =
  "السلام عليكم، عايز أطلب ديمو لمنظومة النخبة لإدارة سنتري التعليمي. ممكن نحدد موعد للتجربة؟";

/** رسالة الاستفسار العام الجاهزة */
export const CONTACT_GENERAL_MESSAGE =
  "السلام عليكم، عندي استفسار عن منظومة النخبة لإدارة السنترات التعليمية.";

/** الصفحات العامة القابلة للفهرسة — حافظ عليها متزامنة مع sitemap و robots و llms.txt */
export const PUBLIC_PATHS = ["/"] as const;

/** صفحات خاصة/بتوكينات — noindex + Disallow في robots (مش بديل عن المصادقة) */
export const PRIVATE_PATHS = [
  "/login",
  "/app",
  "/portal",
  "/teacher",
  "/academia",
  "/staff-screen",
  "/s/",
  "/a/",
  "/c/",
  "/prototypes",
  "/zaki-preview",
  "/ux-lab",
  "/seo", // مركز تحكم SEO — أدمن المنصة فقط، noindex ومستثنى من الـsitemap
] as const;

/* ------------------------------------------------------------
   بُناء الـ metadata لصفحة واحدة — title/description/canonical/OG/Twitter
   path مثال: "/" أو "/login" (بس للـ canonical — الصفحات الخاصة noindex)
------------------------------------------------------------ */
export function pageMetadata(opts: {
  title?: string;
  description?: string;
  path?: string;
  noindex?: boolean;
  ogImageAlt?: string;
}): Metadata {
  const title = opts.title ? `${opts.title} | ${SITE_NAME}` : `${SITE_NAME} — منصة إدارة السنترات التعليمية`;
  const description = opts.description ?? SITE_DESCRIPTION;
  const path = opts.path ?? "/";
  const canonical = `${SITE_URL}${path === "/" ? "" : path}`;
  const ogImage = { url: "/og.jpg?v=2", width: 1200, height: 630, alt: opts.ogImageAlt ?? `${SITE_NAME} — منصة إدارة السنترات التعليمية` };

  return {
    title: { absolute: title }, // absolute — يمنع تطبيق template الـ layout مرتين
    description,
    alternates: opts.noindex ? undefined : { canonical },
    robots: opts.noindex
      ? { index: false, follow: false, nocache: true }
      : { index: true, follow: true },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "ar_EG",
      url: canonical,
      title,
      description,
      images: [ogImage],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: ["/og.jpg?v=2"],
    },
  };
}

/* ------------------------------------------------------------
   ميتاداتا الصفحات الخاصة (تتطلب دخول / صفحات توكنات مؤقتة):
   noindex + nofollow — عشان مفيش صفحة خاصة تتخزن في محركات البحث،
   مع title واضح للتاب في المتصفح. المصادقة نفسها في الـ API (robots مش حماية).
------------------------------------------------------------ */
export function privateLayoutMetadata(title: string): Metadata {
  return {
    title: { absolute: `${title} | ${SITE_NAME}` },
    robots: { index: false, follow: false, nocache: true },
  };
}

/* ------------------------------------------------------------
   JSON-LD — بيانات منظمة مطابقة لما ظاهر فعلًا على صفحة الهبوط
   (ممنوع الـ schema المفبرك: مفيش SearchAction لمفيش بحث عام،
   ومفيش FAQPage لمفيش أسئلة شائعة ظاهرة)
------------------------------------------------------------ */
export function organizationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    logo: {
      "@type": "ImageObject",
      url: `${SITE_URL}/logo.png?v=2`,
      width: 320,
      height: 320,
    },
    description: SITE_DESCRIPTION,
  };
}

export function websiteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    inLanguage: "ar",
    publisher: { "@type": "Organization", name: SITE_NAME, url: `${SITE_URL}/` },
  };
}

/** المنتج الوحيد الموثق في صفحة الهبوط: نظام تشغيل السنترات (تطبيق ويب) */
export function softwareApplicationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE_NAME,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    url: `${SITE_URL}/`,
    description: SITE_DESCRIPTION,
    inLanguage: "ar",
    featureList: [
      "حضور الطلاب بالـ QR",
      "حسابات ودفعات وإيصالات",
      "اشتراكات وتجديد",
      "مستحقات المدرسين",
      "بورتال طالب وبورتال مدرس",
      "وضع طوارئ أوفلاين",
    ],
  };
}

/* ------------------------------------------------------------
   أسئلة شائعة — مصدر واحد لنصّين: القسم الظاهر في صفحة الهبوط
   والـFAQPage JSON-LD. القاعدة: أي سؤال هنا لازم يكون ظاهر فعلًا
   في الصفحة (Google policy)، وممنوع أسعار أو أرقام مش موجودة
   في المنتج فعلًا — كل الإجابات من مميزات موثقة في landing.tsx.
------------------------------------------------------------ */
export const FAQ_ITEMS: { q: string; a: string }[] = [
  {
    q: "إزاي بيتسجل حضور الطلاب في النظام؟",
    a: "الموظف يمسح كارت QR الخاص بالطالب بكاميرا الجهاز، الحضور يتسجل فورًا والتحميل المالي بيتحسب لحظة بلحظة. في كمان تسجيل يدوي من شاشة الاستقبال للحالات الاستثنائية.",
  },
  {
    q: "هل النظام بيدعم الدفعات والإيصالات؟",
    a: "نعم، الدفعات بتتسجل بالقروش مع إيصالات مرقّمة، والمتبقي بيتحسب أوتوماتيك: يتحط في محفظة الطالب أو يرجع كاش بقرار صريح. وكمان اشتراكات بالحصص مع تجديد بضغطة.",
  },
  {
    q: "مستحقات المدرسين بتتحسب إزاي؟",
    a: "نصيب المدرس بيتولد من الحصص الفعلية اللي اتسجلت فعلًا حسب نسبته في كل مجموعة، مع تقارير شفافة للمستحق والمصروف.",
  },
  {
    q: "هل في بورتال للطالب والمدرس؟",
    a: "أيوه، بورتال للطالب وبورتال للمدرس بحسابات منفصلة، وكل صلاحية بتتفحص على السيرفر — الإخفاء في الواجهة مش هو الحماية.",
  },
  {
    q: "لو النت قطع في السنتر إيه اللي يحصل؟",
    a: "في وضع طوارئ أوفلاين: بتنزّل حزمة تشغّل السنتر لحد 7 أيام من غير نت، ولما النت يرجع البيانات بتتزامن.",
  },
  {
    q: "بيانات كل سنتر معزولة عن التاني؟",
    a: "كل سنتر بيشتغل على بياناته المنفصلة تمامًا، مع جلسات دخول محمية، وسجل تدقيق لكل عملية حساسة، ونسخ احتياطية.",
  },
];

/** FAQPage JSON-LD — من نفس FAQ_ITEMS اللي ظاهرة في صفحة الهبوط حرفيًا */
export function faqJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_ITEMS.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };
}
