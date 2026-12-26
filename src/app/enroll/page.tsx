import type { Metadata } from "next";
import { headers } from "next/headers";
import { cache } from "react";
import { notFound } from "next/navigation";
import { GraduationCap, LogIn, MessageCircle, Phone, UserPlus } from "lucide-react";
import { normalizeHost, isSingleTenantMode } from "@/lib/tenant";
import { loadCenterSiteByHost, loadTeacherTimes, waLink, telLink } from "@/lib/center-site";
import { EnrollPageIsland } from "@/components/nokhba/center-enroll";

/* ============================================================
   لينك التسجيل المباشر — /enroll على دومين السنتر
   ------------------------------------------------------------
   - لينك مخصص يتبعت في جروبات أولياء الأمور أو يتفتح من QR
     مطبوع على كشك السنتر — بيفتح فورم التسجيل بالمدرسين فورًا
     من غير ما الزائر يلفّ على الصفحة الرئيسية.
   - شغالة على دومينات السنترات الموثقة بس (وبس لو مفتاح
     «الحجز والتسجيل أونلاين» مفعّل من الإعدادات) — على المنصة
     الأساسية أو لو المدير قافل الميزة الصفحة 404.
   - نفس فورم التسجيل اللي في الصفحة الرئيسية بالظبط — وبنفس
     ثيم السنتر (بييجي من root layout أوتوماتيك).
============================================================ */

export const dynamic = "force-dynamic";

const loadSite = cache(async () => {
  const h = await headers();
  const host = normalizeHost(h.get("x-nk-tenant-host") ?? h.get("x-forwarded-host") ?? h.get("host"));
  return { host, site: await loadCenterSiteByHost(host) };
});

export async function generateMetadata(): Promise<Metadata> {
  const { site } = await loadSite();
  if (!site) return { title: "غير متاح", robots: { index: false, follow: false } };
  return {
    title: { absolute: `سجّل معانا أونلاين — ${site.center.name}` },
    description: "املأ الفورم في دقيقة واختار المدرسين — الكاشير هيكلمك لتثبيت المجموعة والمواعيد.",
    robots: { index: false, follow: true },
  };
}

export default async function EnrollPage() {
  const { site } = await loadSite();
  if (!site) notFound();
  const { center, profile } = site;
  const enrollEnabled = isSingleTenantMode() && site.flags.enroll && profile.teachers.length > 0;
  // الميزة مقفولة من الإعدادات (أو مش نسخة سنتر) → اللينك ميت — 404
  if (!enrollEnabled) notFound();

  const mainPhone = profile.phones.main[0] || center.phone || "";
  const waPhone = profile.phones.whatsapp || center.whatsapp || mainPhone;
  const teacherCount = profile.teachers.reduce((n, t) => n + t.names.length, 0);
  const subjectCount = profile.teachers.length;
  // مواعيد المدرسين من الجدول الحي (كاش 60ث) — شيبس تحت كل كارت مدرس (brief الإنتاج C)
  const schedules = await loadTeacherTimes(center.id, profile.teachers.flatMap((g) => g.names));

  return (
    <main data-scheme="light" className="min-h-screen bg-background relative overflow-hidden nk-safe-top">
      {/* خلفية العلامة — نفس لغة موقع السنتر */}
      <div aria-hidden className="pointer-events-none absolute -top-32 -start-32 w-[30rem] h-[30rem] rounded-full opacity-[0.12] nk-brand-bg blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-48 -end-40 w-[32rem] h-[32rem] rounded-full opacity-[0.08] bg-[var(--motion-blue)] blur-3xl" />

      {/* شريط علوي بسيط — هوية السنتر + تواصل سريع */}
      <header className="relative z-10 border-b border-border/70 bg-white/85 backdrop-blur-md">
        <div className="max-w-3xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-3">
          <a href="/" className="flex items-center gap-2.5 min-w-0" aria-label={center.name}>
            {center.logo ? (
              <img src={center.logo} alt="" className="w-10 h-10 rounded-xl object-cover border border-border" />
            ) : (
              <span className="w-10 h-10 rounded-xl nk-brand-grad grid place-items-center text-white">
                <GraduationCap className="w-5 h-5" />
              </span>
            )}
            <span className="leading-tight min-w-0">
              <span className="block font-extrabold text-sm truncate nk-brand-text">{center.name}</span>
              <span className="block text-[11px] font-bold text-muted-foreground">التسجيل أونلاين</span>
            </span>
          </a>
          <div className="flex items-center gap-2">
            {waPhone && (
              <a
                href={waLink(waPhone)}
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 rounded-lg px-3 text-xs font-extrabold inline-flex items-center gap-1.5 bg-emerald-500 text-white hover:shadow-md transition"
                aria-label="كلمنا واتساب"
              >
                <MessageCircle className="w-4 h-4" />
                <span className="hidden sm:inline">واتساب</span>
              </a>
            )}
            {mainPhone && (
              <a
                href={telLink(mainPhone)}
                className="h-9 rounded-lg px-3 text-xs font-bold inline-flex items-center gap-1.5 border border-border bg-background text-foreground hover:border-[color:var(--c-primary)]/50 transition"
                aria-label="اتصل بينا"
              >
                <Phone className="w-4 h-4" />
                <span className="hidden sm:inline">اتصل</span>
              </a>
            )}
          </div>
        </div>
      </header>

      <div className="relative z-10 max-w-3xl mx-auto px-4 md:px-6 py-8 md:py-10">
        {/* ترويسة الصفحة */}
        <div className="text-center mb-7">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white/80 px-3.5 py-1.5 text-xs font-bold text-muted-foreground mb-4">
            <UserPlus className="w-3.5 h-3.5 nk-brand-text" aria-hidden />
            التسجيل أونلاين في دقيقة
          </span>
          <h1 className="text-2xl md:text-4xl font-extrabold leading-[1.3] tracking-tight">
            سجّل معانا في {center.name}
          </h1>
          <p className="text-muted-foreground mt-3 text-sm md:text-base font-bold leading-relaxed max-w-xl mx-auto">
            اختار المدرسين اللي عايز تسجل معاهم من الـ {teacherCount} مدرس في {subjectCount} مادة،
            املأ بياناتك وابعت — الكاشير هيكلمك على طول لتثبيت المجموعة والمواعيد.
          </p>
        </div>

        {/* الفورم */}
        <div className="nk-card brand p-4 md:p-6 shadow-xl">
          <EnrollPageIsland
            centerName={center.name}
            teachers={profile.teachers}
            stages={profile.stages.map((s) => s.name)}
            schedules={schedules}
          />
        </div>

        {/* روابط مساعدة */}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-x-6 gap-y-2 mt-7 text-xs font-bold text-muted-foreground">
          <a href="/portal" className="inline-flex items-center gap-1.5 hover:text-foreground transition">
            <LogIn className="w-3.5 h-3.5" aria-hidden />
            مشترك بالفعل؟ ادخل بورتال الطالب من هنا
          </a>
          <a href="/" className="inline-flex items-center gap-1.5 hover:text-foreground transition">
            <GraduationCap className="w-3.5 h-3.5" aria-hidden />
            الرجوع لموقع السنتر
          </a>
        </div>
      </div>
    </main>
  );
}
