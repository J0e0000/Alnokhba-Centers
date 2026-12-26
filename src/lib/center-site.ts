import "server-only";
import { unstable_cache } from "next/cache";
import { db } from "@/lib/db";
import { verifiedTenantDomains, normalizeHost } from "@/lib/tenant";

/* ============================================================
   موقع السنتر العام (/center-home) — طبقة المحتوى فوق الهوية
   ------------------------------------------------------------
   - المحتوى (مراحل/مدرسين/خدمات/فروع/دفع/مواعيد) قادم من Center.profile (JSON)
     وبيتعالج هنا بتطبيع صارم (whitelist) — أي قيمة غريبة بتتساقط بأمان.
   - إظهار/إخفاء الأقسام = مفاتيح site_* في CenterCapability (نفس بنية
     قدرات المركز: كاش 30ث + API مدير + audit) — ده «التحكم في التحديثات».
   - مفيش أي داتا سرية هنا: كل اللي بيرجع نفس ما بيظهر للعامة أصلًا.
============================================================ */

const PROFILE_MAX_CHARS = 80_000;

export type CenterProfileBranch = { label: string; address: string; note?: string; mapsUrl?: string };
export type CenterProfileStage = { name: string; note?: string; subjects: string[] };
export type CenterProfileTeacherGroup = { subject: string; names: string[] };
export type CenterProfileService = { icon: "book" | "code" | "library" | "workshop" | "users" | "wallet" | "clock" | "star"; title: string; desc?: string };
export type CenterProfileGroup = { stage: string; hint?: string };
/** مواعيد العمل المهيكلة (للـ JSON-LD) — أيام بصيغة Mo/Tu/We/Th/Fr/Sa/Su */
export type CenterProfileOpeningHours = { days: string[]; opens: string; closes: string };

export type CenterProfile = {
  tagline: string;
  intro: string;
  branches: CenterProfileBranch[];
  phones: { main: string[]; whatsapp: string; landline: string[]; payments: string[]; online: string[] };
  libraryHours: string;
  facebook: string;
  stages: CenterProfileStage[];
  teachers: CenterProfileTeacherGroup[];
  services: CenterProfileService[];
  groups: CenterProfileGroup[];
  openingHours?: CenterProfileOpeningHours[];
};

export type CenterSiteFlags = {
  teachers: boolean;
  groups: boolean;
  payments: boolean;
  services: boolean;
  /** التسجيل من الموقع (نسخ السنترات المباعة) — زرار/كروت المدرسين بقت قابلة للضغط */
  enroll: boolean;
};

export type CenterSiteData = {
  center: {
    id: string;
    name: string;
    slug: string;
    logo: string | null;
    slogan: string | null;
    phone: string | null;
    whatsapp: string | null;
    address: string | null;
    facebook: string | null;
  };
  profile: CenterProfile;
  flags: CenterSiteFlags;
};

/* ---------------- التطبيع الصارم (whitelist) ---------------- */

function str(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, max);
}
function strArr(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const s = str(item, maxLen);
    if (s) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}
function phoneArr(v: unknown, maxItems: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const s = str(item, 20).replace(/[^\d+]/g, "");
    if (s.length >= 6 && s.length <= 16) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}
/** رابط https آمن — للينكات الاختيارية زي خرائط جوجل (أي حاجة تانية بتتساقط) */
function httpsUrl(v: unknown, max = 300): string | undefined {
  const s = str(v, max);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}
/** لينك خرائط جوجل للفرع: الرابط المحفوظ أولًا، وإلا بحث بالاسم + العنوان —
 *  بيفتح موقع السنتر على خرايط جوجل بدون أي إعداد مسبق */
export function branchMapsUrl(centerName: string, b: CenterProfileBranch): string {
  if (b.mapsUrl) return b.mapsUrl;
  const q = encodeURIComponent([centerName, b.address].filter(Boolean).join(" "));
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

const SERVICE_ICONS = ["book", "code", "library", "workshop", "users", "wallet", "clock", "star"] as const;

/** تطبيع محتوى الموقع من JSON خام — صفر ثقة في الشكل الوارد */
export function normalizeCenterProfile(raw: unknown): CenterProfile {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const phones = (p.phones && typeof p.phones === "object" ? p.phones : {}) as Record<string, unknown>;

  const branches: CenterProfileBranch[] = [];
  if (Array.isArray(p.branches)) {
    for (const b of p.branches.slice(0, 6)) {
      const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
      const label = str(o.label, 80);
      const address = str(o.address, 240);
      if (!label && !address) continue;
      branches.push({ label: label || "السنتر", address, note: str(o.note, 160) || undefined, mapsUrl: httpsUrl(o.mapsUrl) });
    }
  }

  const stages: CenterProfileStage[] = [];
  if (Array.isArray(p.stages)) {
    for (const s of p.stages.slice(0, 6)) {
      const o = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
      const name = str(o.name, 60);
      if (!name) continue;
      stages.push({ name, note: str(o.note, 120) || undefined, subjects: strArr(o.subjects, 20, 40) });
    }
  }

  const teachers: CenterProfileTeacherGroup[] = [];
  if (Array.isArray(p.teachers)) {
    for (const t of p.teachers.slice(0, 20)) {
      const o = (t && typeof t === "object" ? t : {}) as Record<string, unknown>;
      const subject = str(o.subject, 60);
      const names = strArr(o.names, 12, 60);
      if (!subject || !names.length) continue;
      teachers.push({ subject, names });
    }
  }

  const services: CenterProfileService[] = [];
  if (Array.isArray(p.services)) {
    for (const s of p.services.slice(0, 8)) {
      const o = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
      const title = str(o.title, 60);
      if (!title) continue;
      const icon = SERVICE_ICONS.includes(o.icon as never) ? (o.icon as CenterProfileService["icon"]) : "star";
      services.push({ icon, title, desc: str(o.desc, 200) || undefined });
    }
  }

  const groups: CenterProfileGroup[] = [];
  if (Array.isArray(p.groups)) {
    for (const g of p.groups.slice(0, 8)) {
      const o = (g && typeof g === "object" ? g : {}) as Record<string, unknown>;
      const stage = str(o.stage, 60);
      if (!stage) continue;
      groups.push({ stage, hint: str(o.hint, 120) || undefined });
    }
  }

  /* مواعيد العمل المهيكلة — اختيارية، لأقسام الـ JSON-LD (محركات البحث) */
  const JSONLD_DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
  const openingHours: CenterProfileOpeningHours[] = [];
  if (Array.isArray(p.openingHours)) {
    for (const o of p.openingHours.slice(0, 2)) {
      const rec = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
      const days = [...new Set(strArr(rec.days, 7, 2).filter((d) => JSONLD_DAYS.includes(d)))];
      const opens = str(rec.opens, 5);
      const closes = str(rec.closes, 5);
      if (!days.length || !HHMM.test(opens) || !HHMM.test(closes)) continue;
      openingHours.push({ days, opens, closes });
    }
  }

  return {
    tagline: str(p.tagline, 120),
    intro: str(p.intro, 600),
    branches,
    phones: {
      main: phoneArr(phones.main, 4),
      whatsapp: phoneArr(phones.whatsapp, 1)[0] ?? "",
      landline: phoneArr(phones.landline, 2),
      payments: phoneArr(phones.payments, 4),
      online: phoneArr(phones.online, 4),
    },
    libraryHours: str(p.libraryHours, 160),
    facebook: str(p.facebook, 200),
    stages,
    teachers,
    services,
    groups,
    openingHours: openingHours.length ? openingHours : undefined,
  };
}

export function parseProfileJson(raw: string | null): CenterProfile {
  if (!raw || raw.length > PROFILE_MAX_CHARS) return normalizeCenterProfile(null);
  try {
    return normalizeCenterProfile(JSON.parse(raw));
  } catch {
    return normalizeCenterProfile(null);
  }
}

/* ---------------- الأعلام (site_* capabilities) ---------------- */

const SITE_CAPABILITY_KEYS = ["site_teachers", "site_groups", "site_payments", "site_services", "site_enroll"] as const;

/**
 * تحويل قدرات المركز لأعلام أقسام الموقع.
 * قراءة مباشرة من الداتابيز (بدون كاش 30ث بتاع قدرات الحضور) — تعديل الأدمن/المدير
 * لازم يبان لحظياً على الموقع العام، والاستعلام واحد مفهرس رخيص على صفحة عامة.
 * المفاتيح الناقصة = افتراضي شغال (defaultEnabled في الكتالوج).
 */
export async function centerSiteFlags(centerId: string): Promise<CenterSiteFlags> {
  const rows = await db.centerCapability.findMany({
    where: { centerId, key: { in: [...SITE_CAPABILITY_KEYS] } },
    select: { key: true, enabled: true },
  });
  const enabled = new Map(rows.map((r) => [r.key, r.enabled]));
  return {
    teachers: enabled.get("site_teachers") ?? true,
    groups: enabled.get("site_groups") ?? true,
    payments: enabled.get("site_payments") ?? true,
    services: enabled.get("site_services") ?? true,
    enroll: enabled.get("site_enroll") ?? true,
  };
}

/* ---------------- التحميل ---------------- */

const CENTER_SITE_SELECT = {
  id: true, name: true, slug: true, logo: true, slogan: true,
  phone: true, whatsapp: true, address: true, social: true, profile: true, status: true,
} as const;

function siteFromCenter(row: {
  id: string; name: string; slug: string; logo: string | null; slogan: string | null;
  phone: string | null; whatsapp: string | null; address: string | null; social: string | null;
  profile: string | null;
}, flags: CenterSiteFlags): CenterSiteData {
  let facebook: string | null = null;
  if (row.social) {
    try {
      const s = JSON.parse(row.social) as { facebook?: unknown };
      if (typeof s.facebook === "string" && s.facebook.trim()) facebook = s.facebook.trim().slice(0, 200);
    } catch { /* social تالف → تجاهل */ }
  }
  return {
    center: {
      id: row.id, name: row.name, slug: row.slug, logo: row.logo,
      slogan: row.slogan, phone: row.phone, whatsapp: row.whatsapp,
      address: row.address, facebook,
    },
    profile: parseProfileJson(row.profile),
    flags,
  };
}

/** تحميل موقع سنتر بالـ slug — للأدمن (معاينة) والإدارة */
export async function loadCenterSiteBySlug(slug: string): Promise<CenterSiteData | null> {
  const row = await db.center.findUnique({ where: { slug }, select: CENTER_SITE_SELECT });
  if (!row || row.status !== "ACTIVE") return null;
  return siteFromCenter(row, await centerSiteFlags(row.id));
}

/** تحميل موقع سنتر من الهوست — دومين موثّق فقط (نفس سجل الـ registry) */
export async function loadCenterSiteByHost(host: string): Promise<CenterSiteData | null> {
  const h = normalizeHost(host);
  if (!h) return null;
  const list = await verifiedTenantDomains();
  const hit = list.find((d) => d.domain === h);
  if (!hit) return null;
  const row = await db.center.findUnique({ where: { id: hit.centerId }, select: CENTER_SITE_SELECT });
  if (!row || row.status !== "ACTIVE") return null;
  return siteFromCenter(row, await centerSiteFlags(row.id));
}

/* ---------------- أدوات الروابط ---------------- */

/** رقم مصري → رابط واتساب دولي (011… → 2011…) */
export function waLink(phone: string, text?: string): string {
  let digits = phone.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `20${digits.slice(1)}`;
  if (!digits.startsWith("20") && digits.length === 10) digits = `20${digits}`;
  const q = text ? `?text=${encodeURIComponent(text)}` : "";
  return `https://wa.me/${digits}${q}`;
}

/** رقم → رابط اتصال */
export function telLink(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/* ---------------- الـ JSON-LD (LocalBusiness لمحركات البحث) ---------------- */

const JSONLD_DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/**
 * بيانات منظمة Schema.org للموقع العام — بتظهر للـ Google ككيان محلي حقيقي
 * (اسم + تليفون + فرعين بعناوينهم + مواعيد + فيسبوك). بتبني من الداتا المتطابعة
 * بعد الـ whitelist بس — مفيش أي قيمة غير موثقة بتوصل هنا.
 */
export function centerSiteJsonLd(site: CenterSiteData, host: string | null): Record<string, unknown> | null {
  if (!host) return null;
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": ["EducationalOrganization", "LocalBusiness"],
    name: site.center.name,
    url: `https://${host}/`,
  };
  const desc = site.profile.intro || site.center.slogan;
  if (desc) data.description = desc;
  if (site.profile.tagline) data.alternateName = site.profile.tagline;
  const phone = site.profile.phones.main[0] || site.center.phone;
  if (phone) data.telephone = phone;
  if (site.profile.branches.length) {
    data.location = site.profile.branches.map((b) => ({
      "@type": "Place",
      name: b.label,
      address: { "@type": "PostalAddress", streetAddress: b.address, addressCountry: "EG" },
      // لينك الخريطة (المحفوظ أو بحث الاسم+العنوان) — بيأكد للجوجل مكان السنتر
      hasMap: branchMapsUrl(site.center.name, b),
    }));
  }
  if (site.profile.openingHours?.length) {
    data.openingHoursSpecification = site.profile.openingHours.map((o) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: o.days.filter((d) => JSONLD_DAYS.includes(d)),
      opens: o.opens,
      closes: o.closes,
    }));
  }
  const sameAs = [...new Set([site.profile.facebook, site.center.facebook].filter((x): x is string => !!x))];
  if (sameAs.length) data.sameAs = sameAs;
  return data;
}

/* ---------------- مواعيد المدرسين لمنتقي التسجيل (/enroll — brief الإنتاج C) ---------------- */

export type TeacherTimeChip = {
  day: number; // 0=الأحد .. 6=السبت (نفس dayOfWeek في الجدول)
  start: string; // "17:00"
  end: string; // "18:30"
  grade: string;
  subject: string;
  group: string;
};

/**
 * مواعيد المدرسين الفعلية من الجدول الحي (ScheduleSlot × المجموعات النشطة
 * لكل مدرس) — بتظهر شيبس تحت كارت كل مدرس في منتقي التسجيل العام.
 * - كاش 60 ثانية (unstable_cache لكل سنتر+قايمة أسماء) — تعديل موعد في
 *   الجدول بيوصل للصفحة العامة خلال دقيقة.
 * - حمولة عامة ومقصورة على المعروض: اليوم/الوقت/الصف/المادة/اسم المجموعة —
 *   صفر تليفونات وصفر أسعار وصفر وصلات واتساب وصفر عدادات طلاب.
 * - المدرس اللي مالوش مواعيد → مفتاحه بمصفوفة فاضية (الواجهة بتعرض
 *   «المواعيد هتتأكد من الاستقبال»)، والاسم اللي مش مدرس حقيقي → مش موجود
 *   أصلًا في الرد.
 */
export async function loadTeacherTimes(
  centerId: string,
  teacherNames: string[],
): Promise<Record<string, TeacherTimeChip[]>> {
  const names = [...new Set(teacherNames.map((n) => String(n).trim()).filter(Boolean))].slice(0, 20);
  if (!names.length) return {};

  const readFresh = async (): Promise<Record<string, TeacherTimeChip[]>> => {
      const teachers = await db.teacher.findMany({
        where: { centerId, isActive: true, name: { in: names } },
        select: { id: true, name: true },
      });
      if (!teachers.length) return {};

      const groups = await db.group.findMany({
        where: { centerId, isActive: true, teacherId: { in: teachers.map((t) => t.id) } },
        select: {
          id: true,
          name: true,
          teacherId: true,
          subject: { select: { name: true } },
          grade: { select: { name: true } },
        },
      });
      if (!groups.length) return {};

      const byGroup = new Map(groups.map((g) => [g.id, g]));
      const slots = await db.scheduleSlot.findMany({
        where: { centerId, isActive: true, groupId: { in: groups.map((g) => g.id) } },
        orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
        select: { groupId: true, dayOfWeek: true, startTime: true, endTime: true },
      });

      const out: Record<string, TeacherTimeChip[]> = {};
      // كل مدرس حقيقي بيبدأ بمصفوفة فاضية — عشان الواجهة تعرض
      // «المواعيد هتتأكد من الاستقبال» للمدرس المسجل من غير مواعيد،
      // والاسم اللي مش مدرس حقيقي بيفضل غايب من الرد خالص.
      for (const t of teachers) out[t.name] = [];
      for (const s of slots) {
        const g = byGroup.get(s.groupId);
        const t = teachers.find((x) => x.id === g?.teacherId);
        if (!g || !t) continue;
        (out[t.name] ??= []).push({
          day: s.dayOfWeek,
          start: s.startTime,
          end: s.endTime,
          grade: g.grade?.name ?? "",
          subject: g.subject?.name ?? "",
          group: g.name,
        });
      }
      for (const list of Object.values(out)) {
        list.sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
        if (list.length > 12) list.length = 12; // سقف الحمولة — المدرس دايمًا له مواعيد قليلة أصلًا
      }
      return out;
  };

  // كاش 60 ثانية جوه Next (route handler/server component) — وخارج Next
  // (سكريبتات التشخيص/الاختبارات) unstable_cache مش متاح فبيرجع للقراءة المباشرة.
  try {
    const cached = unstable_cache(readFresh, ["teacher-times-v1", centerId, names.join("|")], { revalidate: 60 });
    return await cached();
  } catch (e) {
    if (String(e).includes("incrementalCache missing")) return readFresh();
    throw e;
  }
}
