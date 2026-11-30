import {
  Phone, MessageCircle, MapPin, Clock, GraduationCap, Users, BookOpen,
  QrCode, Library, ClipboardCheck, Wallet, Sparkles, Send, Facebook,
  Building2, LogIn, ExternalLink, ShieldCheck, BadgeCheck,
} from "lucide-react";
import type { CenterSiteData, CenterProfileService, CenterProfileBranch } from "@/lib/center-site";
import { waLink, telLink, branchMapsUrl } from "@/lib/center-site";
import { isSingleTenantMode } from "@/lib/tenant";
import { TeachersEnrollIsland, SiteEnrollCta } from "./center-enroll";
import { TrustMarquee } from "./trust-marquee";

/* ============================================================
   الموقع العام للسنتر (/center-home) — «موقع مستقل» بشكل سنتر هو هو،
   بس مشغّل من نفس المنظومة (نشر واحد — دومين واحد لكل سنتر).
   - ديزاين Orbit نفسه (nk-card / nk-btn-brand / nk-badge / نفس التوكينز).
   - كل قسم بيظهر لو داتاه موجودة + العلم بتاعه site_* مفعّل.
   - Server Component — مفيش تفاعل، روابط tel/wa/anchors بس.
============================================================ */

const SERVICE_ICON: Record<CenterProfileService["icon"], typeof BookOpen> = {
  book: BookOpen,
  code: QrCode,
  library: Library,
  workshop: ClipboardCheck,
  users: Users,
  wallet: Wallet,
  clock: Clock,
  star: Sparkles,
};

function SectionHeading({ icon, title, sub }: { icon: React.ReactNode; title: string; sub?: string }) {
  return (
    <div className="text-center mb-8">
      <span className="inline-flex items-center justify-center w-11 h-11 rounded-2xl nk-brand-bg-soft border border-[color:var(--c-primary)]/15 mb-3">
        {icon}
      </span>
      <h2 className="text-2xl md:text-3xl font-extrabold nk-brand-text">{title}</h2>
      {sub ? <p className="text-muted-foreground text-sm md:text-base mt-2 font-bold">{sub}</p> : null}
    </div>
  );
}

/** كارت الفرع — لما تدوس على الموقع بيفتح الفرع على خرايط جوجل
 *  (اللينك المحفوظ mapsUrl، أو بحث الاسم + العنوان على جوجل مباشرة) */
function BranchCard({ centerName, branch, compact = false }: { centerName: string; branch: CenterProfileBranch; compact?: boolean }) {
  const mapsHref = branchMapsUrl(centerName, branch);
  const inner = (
    <>
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-xl nk-brand-bg-soft border border-[color:var(--c-primary)]/15 grid place-items-center shrink-0">
          <MapPin className="w-5 h-5 nk-brand-text" />
        </span>
        <div className="min-w-0">
          <h3 className="font-extrabold text-sm nk-brand-text">{branch.label}</h3>
          <p className="text-sm font-bold text-muted-foreground leading-relaxed mt-1">{branch.address}</p>
          {branch.note && <p className="text-xs font-bold text-amber-600 mt-2">{branch.note}</p>}
        </div>
      </div>
      {!compact && (
        <span className="mt-3 inline-flex items-center gap-1.5 text-xs font-extrabold nk-brand-text">
          <MapPin className="w-3.5 h-3.5" />
          افتح الموقع على خرايط جوجل
          <ExternalLink className="w-3 h-3" />
        </span>
      )}
    </>
  );
  if (compact) {
    return (
      <a
        href={mapsHref}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-xl border border-border bg-muted/40 px-4 py-3 hover:border-[color:var(--c-primary)]/40 hover:shadow-sm transition group"
        aria-label={`موقع ${branch.label} على خرايط جوجل`}
      >
        <p className="text-xs font-extrabold nk-brand-text mb-0.5 flex items-center justify-between gap-2">
          {branch.label}
          <MapPin className="w-3.5 h-3.5 shrink-0 opacity-70 group-hover:opacity-100" />
        </p>
        <p className="text-xs font-bold text-muted-foreground leading-relaxed">{branch.address}</p>
      </a>
    );
  }
  return (
    <a
      href={mapsHref}
      target="_blank"
      rel="noopener noreferrer"
      className="nk-card p-5 block hover:shadow-md hover:border-[color:var(--c-primary)]/40 transition group"
      aria-label={`موقع ${branch.label} على خرايط جوجل`}
    >
      {inner}
    </a>
  );
}

function PhoneChip({ label, number, wa = false }: { label: string; number: string; wa?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
      <span className="text-xs font-extrabold text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2">
        <span className="nk-num font-extrabold text-sm text-foreground" dir="ltr">{number}</span>
        {wa && number ? (
          <a
            href={waLink(number)}
            target="_blank"
            rel="noopener noreferrer"
            className="w-9 h-9 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-500 grid place-items-center hover:bg-emerald-500/20 transition"
            aria-label={`واتساب ${number}`}
          >
            <MessageCircle className="w-4 h-4" />
          </a>
        ) : (
          <a
            href={telLink(number)}
            className="w-9 h-9 rounded-lg nk-brand-bg-soft border border-[color:var(--c-primary)]/25 text-[color:var(--c-primary)] grid place-items-center hover:shadow-sm transition"
            aria-label={`اتصل ${number}`}
          >
            <Phone className="w-4 h-4" />
          </a>
        )}
      </span>
    </div>
  );
}

export function CenterLanding({ site, preview = false }: { site: CenterSiteData; preview?: boolean }) {
  const { center, profile, flags } = site;
  const year = new Date().getFullYear();

  const mainPhone = profile.phones.main[0] || center.phone || "";
  const waPhone = profile.phones.whatsapp || center.whatsapp || mainPhone;
  const facebook = profile.facebook || center.facebook || "";
  const topSubjects = [...new Set(profile.stages.flatMap((s) => s.subjects))].slice(0, 8);
  const teacherCount = profile.teachers.reduce((n, t) => n + t.names.length, 0);
  /* التسجيل من الموقع — فايدة نسخ السنترات المباعة بس (والمدير يقدر يقفلها بعلم site_enroll) */
  const enrollEnabled = isSingleTenantMode() && flags.enroll && profile.teachers.length > 0;

  const contactNumbers: Array<{ label: string; number: string; wa?: boolean }> = [
    ...profile.phones.main.map((n) => ({ label: "للتواصل والاستفسار", number: n })),
    ...profile.phones.landline.map((n) => ({ label: "أرضي", number: n })),
    ...(waPhone ? [{ label: "واتساب", number: waPhone, wa: true }] : []),
  ];
  const paymentNumbers = [
    ...profile.phones.payments.map((n) => ({ label: "فودافون كاش و انستا باي", number: n })),
    ...profile.phones.online.map((n) => ({ label: "طلبات الأونلاين", number: n })),
  ];

  /* شريط الثقة المتحرك — نفس بار الصفحات المستقلة، والعناصر من داتا السنتر
     الحقيقية بس (عدد المدرسين، المراحل، المواد، المكتبة، الفروع) من غير أي إضافات */
  const marqueeItems = [
    ...(teacherCount > 0 ? [{ icon: Users, label: `${teacherCount} مدرس متخصص` }] : []),
    ...profile.stages.map((s) => ({ icon: GraduationCap, label: s.name })),
    ...topSubjects.slice(0, 4).map((s) => ({ icon: BookOpen, label: s })),
    { icon: BadgeCheck, label: "قبول طلاب جدد طول العام" },
    ...(profile.libraryHours ? [{ icon: Library, label: profile.libraryHours }] : []),
    ...(flags.groups && profile.groups.length > 0 && waPhone
      ? [{ icon: MessageCircle, label: "جروبات واتساب لكل المراحل" }]
      : []),
    ...(flags.payments && paymentNumbers.length > 0
      ? [{ icon: Wallet, label: "فودافون كاش و انستا باي" }]
      : []),
    ...profile.branches.map((b) => ({ icon: MapPin, label: b.label })),
  ];

  return (
    <main data-scheme="light" className="min-h-screen bg-background relative overflow-hidden nk-safe-top">
      {preview && (
        <div className="relative z-50 bg-amber-400/90 text-amber-950 text-center text-xs font-extrabold px-4 py-2">
          وضع معاينة — ده شكل موقع السنتر على دومينه الخاص، مش صفحة عامة
        </div>
      )}

      {/* خلفية العلامة — نفس لغة صفحة الهبوط */}
      <div aria-hidden className="pointer-events-none absolute -top-32 -start-32 w-[30rem] h-[30rem] rounded-full opacity-[0.12] nk-brand-bg blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute top-[28%] -end-40 w-[32rem] h-[32rem] rounded-full opacity-[0.09] bg-[var(--motion-blue)] blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-48 -start-24 w-[34rem] h-[34rem] rounded-full opacity-[0.08] bg-[var(--motion-green)] blur-3xl" />

      {/* ================= NAVBAR ================= */}
      <header className="sticky top-0 z-40 border-b border-border/70 bg-white/85 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-3">
          <a href="#top" className="flex items-center gap-2.5 min-w-0" aria-label={center.name}>
            {center.logo ? (
              <img src={center.logo} alt="" className="w-10 h-10 rounded-xl object-cover border border-border" />
            ) : (
              <span className="w-10 h-10 rounded-xl nk-brand-grad grid place-items-center text-white">
                <GraduationCap className="w-5 h-5" />
              </span>
            )}
            <span className="leading-tight min-w-0">
              <span className="block font-extrabold text-[13px] sm:text-sm line-clamp-2 leading-snug nk-brand-text">{center.name}</span>
              {profile.tagline ? <span className="hidden sm:block text-xs font-bold text-muted-foreground truncate">{profile.tagline}</span> : null}
            </span>
          </a>
          <div className="flex items-center gap-2">
            {waPhone && (
              <a
                href={waLink(waPhone)}
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 rounded-xl px-4 text-sm font-extrabold flex items-center gap-1.5 whitespace-nowrap bg-emerald-500 text-white hover:shadow-md transition"
              >
                <MessageCircle className="w-4 h-4" />
                <span className="hidden sm:inline">كلمنا واتساب</span>
              </a>
            )}
            {mainPhone && (
              <a
                href={telLink(mainPhone)}
                className="h-10 rounded-xl px-4 text-sm font-bold flex items-center gap-1.5 whitespace-nowrap border border-border bg-background text-foreground hover:border-[color:var(--c-primary)]/50 hover:shadow-sm transition"
              >
                <Phone className="w-4 h-4" />
                <span className="hidden sm:inline">اتصل بينا</span>
              </a>
            )}
            <a
              href="/login"
              className="hidden md:flex h-10 rounded-xl px-4 text-sm font-bold items-center gap-1.5 whitespace-nowrap border border-border bg-card text-muted-foreground hover:text-foreground hover:shadow-sm transition"
              aria-label="دخول لوحة السنتر"
            >
              <LogIn className="w-4 h-4" />
              دخول
            </a>
          </div>
        </div>
      </header>

      <div id="top" className="relative z-10 max-w-6xl mx-auto px-4 md:px-6">
        {/* ================= HERO ================= */}
        <section className="pt-10 md:pt-14 pb-12">
          <div className="grid lg:grid-cols-5 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-3 text-center lg:text-start">
              {profile.tagline && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white/80 px-3.5 py-1.5 text-xs font-bold text-muted-foreground mb-5">
                  <Sparkles className="w-3.5 h-3.5 nk-brand-text" />
                  {profile.tagline}
                </span>
              )}
              <h1 className="text-3xl md:text-5xl font-extrabold leading-[1.25] tracking-tight">
                {center.name}
                {center.slogan && (
                  <span className="block mt-3 text-lg md:text-2xl font-bold text-muted-foreground leading-relaxed">
                    {center.slogan}
                  </span>
                )}
              </h1>
              <span className="block nk-portal-divider mx-auto lg:mx-0 mt-5" aria-hidden />
              {profile.intro && (
                <p className="text-muted-foreground mt-4 text-sm md:text-base leading-relaxed max-w-xl mx-auto lg:mx-0">
                  {profile.intro}
                </p>
              )}
              {topSubjects.length > 0 && (
                <div className="flex flex-wrap justify-center lg:justify-start gap-1.5 mt-5">
                  {topSubjects.map((s) => (
                    <span key={s} className="nk-badge n">{s}</span>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-center lg:justify-start gap-x-5 gap-y-2 mt-7 text-xs font-bold text-muted-foreground">
                {profile.libraryHours && (
                  <span className="inline-flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 nk-brand-text" /> {profile.libraryHours}</span>
                )}
                {teacherCount > 0 && (
                  <span className="inline-flex items-center gap-1.5"><Users className="w-3.5 h-3.5 nk-brand-text" /> نخبة المدرسين في كل المواد</span>
                )}
                <span className="inline-flex items-center gap-1.5"><BadgeCheck className="w-3.5 h-3.5 nk-brand-text" /> قبول طلاب جدد طول العام</span>
              </div>
            </div>

            {/* كارت المعلومات السريع */}
            <div className="lg:col-span-2">
              <div className="nk-card brand p-4 md:p-5 shadow-xl">
                <div className="flex items-center gap-2 mb-3">
                  <span className="w-9 h-9 rounded-xl nk-brand-grad grid place-items-center text-white">
                    <Building2 className="w-4.5 h-4.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-extrabold text-sm nk-brand-text">كل ما تحتاجه في مكان واحد</p>
                    <p className="text-xs font-bold text-muted-foreground">حدائق الأهرام والجيزة</p>
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  {contactNumbers.slice(0, 3).map((c) => (
                    <PhoneChip key={`${c.label}-${c.number}`} label={c.label} number={c.number} wa={c.wa} />
                  ))}
                  {profile.branches.slice(0, 2).map((b) => (
                    <BranchCard key={b.label + b.address} centerName={center.name} branch={b} compact />
                  ))}
                </div>
                <a
                  href="#branches"
                  className="mt-3 h-10 rounded-xl px-4 text-sm font-bold flex items-center justify-center gap-1.5 border border-border bg-background hover:border-[color:var(--c-primary)]/50 hover:shadow-sm transition"
                >
                  <MapPin className="w-4 h-4 nk-brand-text" />
                  العناوين الكاملة
                </a>
                {enrollEnabled && (
                  <div className="mt-2 flex flex-col items-stretch gap-1">
                    <SiteEnrollCta
                      label="اشترك معانا"
                      className="h-10 rounded-xl px-4 text-sm font-extrabold flex items-center justify-center gap-1.5 nk-btn-brand hover:shadow-lg transition"
                    />
                    <a
                      href="/portal"
                      className="text-[11px] font-bold text-muted-foreground hover:text-foreground transition flex items-center justify-center gap-1"
                    >
                      مشترك بالفعل؟ ادخل بورتال الطالب من هنا
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* ====== شريط الثقة المتحرك — نفس بار الصفحات المستقلة، full-bleed ====== */}
      <TrustMarquee items={marqueeItems} />

      <div className="relative z-10 max-w-6xl mx-auto px-4 md:px-6">
        {/* ================= المراحل ================= */}
        {profile.stages.length > 0 && (
          <section id="stages" className="py-12 md:py-16 border-t border-border/70 scroll-mt-20">
            <SectionHeading
              icon={<GraduationCap className="w-5 h-5 nk-brand-text" />}
              title="المراحل الدراسية"
              sub="دروس خصوصية شاملة لكل الصفوف — عربي، لغات، تجريبي، وبكالوريا"
            />
            <div className="grid md:grid-cols-3 gap-4">
              {profile.stages.map((s) => (
                <div key={s.name} className="nk-card p-5">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h3 className="font-extrabold text-base nk-brand-text">{s.name}</h3>
                    {s.note && <span className="nk-badge g">{s.note}</span>}
                  </div>
                  {s.subjects.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {s.subjects.map((sub) => (
                        <span key={sub} className="nk-badge m">{sub}</span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ================= المدرسين ================= */}
        {flags.teachers && profile.teachers.length > 0 && (
          <section id="teachers" className="py-12 md:py-16 border-t border-border/70 scroll-mt-20">
            <SectionHeading
              icon={<Users className="w-5 h-5 nk-brand-text" />}
              title="نخبة المدرسين"
              sub={enrollEnabled
                ? "أساتذة معتمدين في كل المواد — دوس على أي مدرس تحجز معاه وتسجّل على طول"
                : "أساتذة معتمدين في كل المواد — بمواعيدهم داخل السنتر"}
            />
            <TeachersEnrollIsland
              centerName={center.name}
              teachers={profile.teachers}
              stages={profile.stages.map((s) => s.name)}
              enrollEnabled={enrollEnabled}
            />
          </section>
        )}

        {/* ================= الخدمات ================= */}
        {flags.services && (profile.services.length > 0 || profile.libraryHours) && (
          <section id="services" className="py-12 md:py-16 border-t border-border/70 scroll-mt-20">
            <SectionHeading
              icon={<BookOpen className="w-5 h-5 nk-brand-text" />}
              title="خدمات السنتر"
              sub="كل اللي محتاجه الطالب تحت سقف واحد"
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {profile.services.map((s) => {
                const Icon = SERVICE_ICON[s.icon] ?? Sparkles;
                return (
                  <div key={s.title} className="nk-card p-5 text-center">
                    <span className="inline-flex items-center justify-center w-11 h-11 rounded-2xl nk-brand-bg-soft border border-[color:var(--c-primary)]/15 mb-3">
                      <Icon className="w-5 h-5 nk-brand-text" />
                    </span>
                    <h3 className="font-extrabold text-sm nk-brand-text">{s.title}</h3>
                    {s.desc && <p className="text-xs font-bold text-muted-foreground mt-1.5 leading-relaxed">{s.desc}</p>}
                  </div>
                );
              })}
            </div>
            {profile.libraryHours && (
              <div className="nk-card p-4 md:p-5 mt-4 flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl nk-brand-bg-soft border border-[color:var(--c-primary)]/15 grid place-items-center shrink-0">
                  <Library className="w-5 h-5 nk-brand-text" />
                </span>
                <div>
                  <p className="font-extrabold text-sm nk-brand-text">مكتبة السنتر</p>
                  <p className="text-xs font-bold text-muted-foreground mt-0.5">{profile.libraryHours}</p>
                </div>
              </div>
            )}
          </section>
        )}

        {/* ================= جروبات واتساب ================= */}
        {flags.groups && profile.groups.length > 0 && waPhone && (
          <section id="groups" className="py-12 md:py-16 border-t border-border/70 scroll-mt-20">
            <SectionHeading
              icon={<Send className="w-5 h-5 nk-brand-text" />}
              title="جروبات واتساب للمراحل"
              sub="الجداول اليومية والإعلانات بتوصلك أول بأول"
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {profile.groups.map((g) => (
                <a
                  key={g.stage}
                  href={waLink(waPhone, `السلام عليكم، عايز لينك جروب ${g.stage} بتاع ${center.name}`)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="nk-card p-4 flex items-center justify-between gap-3 hover:shadow-md hover:border-emerald-500/40 transition group"
                >
                  <span className="min-w-0">
                    <span className="block font-extrabold text-sm truncate">{g.stage}</span>
                    {g.hint && <span className="block text-xs font-bold text-muted-foreground mt-0.5 truncate">{g.hint}</span>}
                  </span>
                  <span className="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-500 grid place-items-center shrink-0 group-hover:bg-emerald-500 group-hover:text-white transition">
                    <MessageCircle className="w-5 h-5" />
                  </span>
                </a>
              ))}
            </div>
          </section>
        )}

        {/* ================= طرق الدفع ================= */}
        {flags.payments && paymentNumbers.length > 0 && (
          <section id="payments" className="py-12 md:py-16 border-t border-border/70 scroll-mt-20">
            <SectionHeading
              icon={<Wallet className="w-5 h-5 nk-brand-text" />}
              title="الدفع والطلبات الأونلاين"
              sub="حوّل على الرقم المناسب — واحتفظ بصورة التحويل"
            />
            <div className="grid sm:grid-cols-2 gap-3 max-w-2xl mx-auto">
              {paymentNumbers.map((c, i) => (
                <div key={`${c.number}-${i}`} className="nk-card p-4">
                  <p className="text-xs font-extrabold text-muted-foreground mb-2">{c.label}</p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="nk-num font-extrabold text-base" dir="ltr">{c.number}</span>
                    <a
                      href={waLink(c.number, `السلام عليكم، عايز أطلب / أأكد تحويل من ${center.name}`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-9 rounded-lg px-3 text-xs font-extrabold flex items-center gap-1.5 bg-emerald-500/12 border border-emerald-500/30 text-emerald-600 hover:bg-emerald-500 hover:text-white transition"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      تأكيد واتساب
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ================= الفروع ================= */}
        {profile.branches.length > 0 && (
          <section id="branches" className="py-12 md:py-16 border-t border-border/70 scroll-mt-20">
            <SectionHeading
              icon={<MapPin className="w-5 h-5 nk-brand-text" />}
              title="فروعنا"
              sub="دوس على الفرع يفتحلك على خرايط جوجل — وقبل ما تروح اتصل ومتأكد من مواعيد المرحلة بتاعتك"
            />
            <div className="grid md:grid-cols-2 gap-4 max-w-3xl mx-auto">
              {profile.branches.map((b) => (
                <BranchCard key={b.label + b.address} centerName={center.name} branch={b} />
              ))}
            </div>
          </section>
        )}

        {/* ================= تواصل ================= */}
        {contactNumbers.length > 0 && (
          <section id="contact" className="py-12 md:py-16 border-t border-border/70 scroll-mt-20">
            <SectionHeading
              icon={<Phone className="w-5 h-5 nk-brand-text" />}
              title="تواصل معنا"
              sub="استفسارات، مواعيد، وحجز — احنا موجودين"
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 max-w-3xl mx-auto">
              {contactNumbers.map((c, i) => (
                <PhoneChip key={`${c.label}-${c.number}-${i}`} label={c.label} number={c.number} wa={c.wa} />
              ))}
              {facebook && (
                <a
                  href={facebook.startsWith("http") ? facebook : `https://${facebook}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 hover:shadow-sm transition"
                >
                  <span className="text-xs font-extrabold text-muted-foreground">صفحتنا على فيسبوك</span>
                  <span className="flex items-center gap-1.5 text-xs font-extrabold nk-brand-text">
                    <Facebook className="w-4 h-4" />
                    تابعنا
                    <ExternalLink className="w-3 h-3" />
                  </span>
                </a>
              )}
            </div>
            <div className="flex items-center justify-center gap-2 mt-8 text-xs font-bold text-muted-foreground">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              بياناتك وتقدمك في أيد آمنة — منظومة إدارة محمية بسجل تدقيق كامل
            </div>
          </section>
        )}

        {/* ================= FOOTER ================= */}
        <footer className="border-t border-border/70 py-8 pb-10">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              {center.logo ? (
                <img src={center.logo} alt="" className="w-8 h-8 rounded-lg object-cover border border-border" />
              ) : (
                <span className="w-8 h-8 rounded-lg nk-brand-grad grid place-items-center text-white">
                  <GraduationCap className="w-4 h-4" />
                </span>
              )}
              <div className="min-w-0">
                <p className="font-extrabold text-sm truncate">{center.name}</p>
                <p className="text-xs font-bold text-muted-foreground">© {year} — كل الحقوق محفوظة</p>
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs font-bold text-muted-foreground">
              <a href="/login" className="inline-flex items-center gap-1.5 hover:text-foreground transition">
                <LogIn className="w-3.5 h-3.5" />
                لوحة إدارة السنتر
              </a>
              <span aria-hidden className="w-1 h-1 rounded-full bg-muted-foreground/40" />
              <span className="inline-flex items-center gap-1">
                مشغّل بمنصة <b className="nk-brand-text">AlNokhba Management</b>
              </span>
            </div>
          </div>
        </footer>
      </div>
    </main>
  );
}
