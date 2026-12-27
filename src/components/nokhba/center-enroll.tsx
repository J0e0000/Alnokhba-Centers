"use client";

import { useCallback, useEffect, useState } from "react";
import { UserPlus, X, Check, Loader2, MousePointerClick, RefreshCcw, Search, Clock } from "lucide-react";
import { toast } from "sonner";
import type { CenterProfileTeacherGroup, TeacherTimeChip } from "@/lib/center-site";

/* ============================================================
   جزيرة التسجيل من الموقع (/center-home) — نسخ السنترات المباعة
   ------------------------------------------------------------
   - نفس شكل قسم «نخبة المدرسين» بالظبط، بس أسماء المدرسين بقت
     أزرار: تدوس على مدرس → فورم التسجيل يفتح ومعاه مختار.
   - الفورم بيدعم مدرس واحد أو أكتر، وبعته بيوصل الكاشير
     (الاستقبال) والمدير كإشعار لحظي + طالب جديد في الداتابيز.
   - اختيار المدرسين جوه الفورم بقى كروت مريحة مقسومة حسب المادة
     (بدل رصّة الشيبس الصغيرة) — وصفحة /enroll المستقلة بتستخدم
     نفس الفورم بالظبط من غير المودال.
   - كل الألوان من توكنز الثيم (--card/--border/--c-primary/…)
     عشان الكروت تتبع هوية السنتر (بنفسجي/أصفر/أبيض) أوتوماتيك.
============================================================ */

/** حدث فتح الفورم من أي زرار في الصفحة (زي CTA الهيرو) */
export const SITE_ENROLL_EVENT = "nk-site-enroll-open";

type EnrollResponse = {
  status: "created" | "existing";
  name?: string;
  code?: string;
  /** توكن دخول البورتال الفوري (15 دقيقة/استخدام واحد) — brief الإنتاج D */
  entryToken?: string | null;
  phoneTail?: string;
};

const INPUT_CLS =
  "w-full h-11 rounded-xl border border-input bg-background px-3.5 text-sm font-bold text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-[color:var(--c-primary)]/40 transition";
const LABEL_CLS = "text-xs font-extrabold text-muted-foreground mb-1.5 block";

/** تطبيع رقم الموبايل المصري على العميل — نفس ذكاء SmartPhoneInput باختصار */
function normalizeEgyptPhone(raw: string): string | null {
  let p = raw.replace(/\D/g, "");
  if (p.startsWith("0020")) p = p.slice(4);
  else if (p.startsWith("20")) p = p.slice(2);
  if (p.length === 10 && p.startsWith("1")) p = `0${p}`;
  return /^01[0125]\d{8}$/.test(p) ? p : null;
}

/** زرار «سجّل عندنا» — ينفع يتحط في أي مكان في الصفحة (بيفتح فورم التسجيل) */
export function SiteEnrollCta({ className = "", label = "سجّل عندنا من الموقع" }: { className?: string; label?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => window.dispatchEvent(new CustomEvent(SITE_ENROLL_EVENT))}
    >
      <UserPlus className="w-4 h-4 shrink-0" aria-hidden />
      {label}
    </button>
  );
}

/* ============================================================
   شيبس مواعيد المدرس (brief الإنتاج C) — من الجدول الحي
   أول 3 شيبس + «+N مواعيد» تتوسع بالضغط. المدرس المسجل في
   الجدول من غير مواعيد → «المواعيد هتتأكد من الاستقبال» بدل
   مكان فاضي، والاسم اللي مش مدرس حقيقي من غير سطر خلاص.
============================================================ */
const DAY_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

function TeacherScheduleBlock({ chips }: { chips: TeacherTimeChip[] | undefined }) {
  const [open, setOpen] = useState(false);
  if (!chips) return null;
  if (!chips.length) {
    return (
      <p className="text-[10px] font-bold text-muted-foreground/80 leading-snug px-1">
        المواعيد هتتأكد من الاستقبال
      </p>
    );
  }
  const shown = open ? chips : chips.slice(0, 3);
  return (
    <div className="rounded-lg border border-border/70 bg-muted/40 px-2 py-1.5" dir="rtl">
      <div className="flex flex-wrap gap-1">
        {shown.map((c, i) => (
          <span
            key={i}
            className="text-[10px] font-bold text-muted-foreground rounded-md bg-background/80 border border-border/60 px-1.5 py-0.5 whitespace-nowrap"
          >
            {DAY_AR[c.day] ?? ""} {c.start} · {c.grade || c.subject || c.group}
          </span>
        ))}
      </div>
      {chips.length > 3 && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="mt-1 text-[10px] font-extrabold nk-brand-text inline-flex items-center gap-0.5"
        >
          <Clock className="w-2.5 h-2.5" aria-hidden />
          {open ? "أقل" : `+${chips.length - 3} مواعيد`}
        </button>
      )}
    </div>
  );
}

/* ============================================================
   منتقي المدرسين — بحث سريع + فلتر بالمادة + كروت مريحة
   ------------------------------------------------------------
   - كانت رصّة شيبس صغيرة (زحمة) — دلوقتي:
     1) خانة بحث تكتب فيها اسم المدرس تلاقيه فورًا.
     2) شريط شرائح بالمادة (عربي/رياضة/…) بيصفّي القايمة لمادة واحدة.
     3) كروت مريحة بأفاتار حرف الاسم + علامة اختيار واضحة.
   - في المودال القايمة ليها سكرول داخلي مريح، وفي صفحة /enroll
     بتتعرض كاملة من غير سكرول داخلي (الصفحة نفسها بتسكرول).
============================================================ */
function TeacherPicker({
  teachers,
  picked,
  onToggle,
  onClear,
  cols = 2,
  tall = false,
  schedules,
}: {
  teachers: CenterProfileTeacherGroup[];
  picked: string[];
  onToggle: (n: string) => void;
  onClear: () => void;
  cols?: 2 | 3;
  /** page = صفحة /enroll — القايمة بتتعرض كاملة من غير سكرول داخلي */
  tall?: boolean;
  /** مواعيد المدرسين الحقيقية من الجدول (اختياري — المودال بيمشي من غيرها) */
  schedules?: Record<string, TeacherTimeChip[]>;
}) {
  const [q, setQ] = useState("");
  const [subj, setSubj] = useState("");

  const query = q.trim().toLowerCase();
  const visible = teachers
    .filter((g) => !subj || g.subject === subj)
    .map((g) => ({
      ...g,
      names: query ? g.names.filter((n) => n.toLowerCase().includes(query)) : g.names,
    }))
    .filter((g) => g.names.length > 0);

  const chipCls = (active: boolean) =>
    `shrink-0 rounded-full px-3 py-1.5 text-[11px] font-extrabold border transition active:scale-[0.97] ${
      active
        ? "border-transparent nk-brand-bg-soft ring-2 ring-[color:var(--c-primary)]/50 text-foreground"
        : "border-border bg-background text-muted-foreground hover:border-[color:var(--c-primary)]/50 hover:text-foreground"
    }`;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-extrabold text-muted-foreground">
          المدرسين <span className="nk-brand-text">({picked.length} مختار)</span> — اختار مدرس أو أكتر *
        </span>
        {picked.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="shrink-0 text-[11px] font-bold text-muted-foreground hover:text-rose-500 transition inline-flex items-center gap-1"
          >
            <RefreshCcw className="w-3 h-3" aria-hidden />
            مسح الاختيار
          </button>
        )}
      </div>

      {/* بحث باسم المدرس */}
      <div className="relative mb-2">
        <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground/60 pointer-events-none" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="دوّر باسم المدرس…"
          aria-label="بحث باسم المدرس"
          className="w-full h-10 rounded-xl border border-input bg-background ps-9 pe-3 text-sm font-bold text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-[color:var(--c-primary)]/40 transition"
        />
      </div>

      {/* فلتر المواد — شرائح أفقية */}
      {teachers.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto nk-scroll pb-1.5 mb-2" role="group" aria-label="فلترة المدرسين بالمادة">
          <button type="button" onClick={() => setSubj("")} aria-pressed={!subj} className={chipCls(!subj)}>
            الكل
          </button>
          {teachers.map((g) => (
            <button
              key={g.subject}
              type="button"
              onClick={() => setSubj(subj === g.subject ? "" : g.subject)}
              aria-pressed={subj === g.subject}
              className={chipCls(subj === g.subject)}
            >
              {g.subject} <span className="opacity-60">({g.names.length})</span>
            </button>
          ))}
        </div>
      )}

      <div
        className={`rounded-2xl border border-border bg-muted/30 p-2.5 sm:p-3 overflow-y-auto nk-scroll space-y-3.5 ${
          tall ? "" : "max-h-[50vh] sm:max-h-[26rem]"
        }`}
      >
        {visible.length === 0 ? (
          <div className="py-10 text-center">
            <Search className="w-7 h-7 mx-auto text-muted-foreground/40 mb-2.5" aria-hidden />
            <p className="text-xs font-bold text-muted-foreground leading-relaxed">
              مفيش نتائج{query ? ` على اسم «${q.trim()}»` : ""} — جرب اسم تاني{" "}
              {subj ? `أو شيل فلتر «${subj}»` : "أو غيّر المادة"}.
            </p>
            {(query || subj) && (
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setSubj("");
                }}
                className="mt-3 h-8 rounded-lg px-3 text-[11px] font-extrabold border border-border bg-background text-foreground hover:border-[color:var(--c-primary)]/50 transition inline-flex items-center gap-1.5"
              >
                <RefreshCcw className="w-3 h-3" aria-hidden />
                إلغاء البحث والفلتر
              </button>
            )}
          </div>
        ) : (
          visible.map((g) => (
            <div key={g.subject}>
              <p className="text-[11px] font-extrabold text-muted-foreground/90 mb-1.5 inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full nk-brand-bg" aria-hidden />
                {g.subject}
                <span className="opacity-60">({g.names.length})</span>
              </p>
              <div className={`grid gap-2 ${cols === 3 ? "grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3" : "grid-cols-1 min-[420px]:grid-cols-2"}`}>
                {g.names.map((n) => {
                  const active = picked.includes(n);
                  return (
                    <div key={n} className="min-w-0 space-y-1.5">
                      <button
                        type="button"
                        onClick={() => onToggle(n)}
                        aria-pressed={active}
                        title={n}
                        className={
                          active
                            ? "flex items-center gap-2 min-w-0 w-full rounded-xl border border-transparent nk-brand-bg-soft ring-2 ring-[color:var(--c-primary)]/60 px-2.5 py-2.5 text-start shadow-sm transition active:scale-[0.98]"
                            : "flex items-center gap-2 min-w-0 w-full rounded-xl border border-border bg-background px-2.5 py-2.5 text-start hover:border-[color:var(--c-primary)]/50 hover:bg-[color:var(--c-primary)]/5 hover:shadow-sm transition active:scale-[0.98]"
                        }
                      >
                      <span
                        aria-hidden
                        className={
                          active
                            ? "w-8 h-8 shrink-0 rounded-lg nk-brand-grad text-white grid place-items-center text-xs font-black"
                            : "w-8 h-8 shrink-0 rounded-lg bg-muted text-muted-foreground grid place-items-center text-xs font-black"
                        }
                      >
                        {n.trim().charAt(0)}
                      </span>
                      <span className="min-w-0 flex-1 text-[13px] font-extrabold text-foreground leading-snug">
                        <span className="block truncate">{n}</span>
                      </span>
                      <span
                        aria-hidden
                        className={
                          active
                            ? "w-5 h-5 shrink-0 rounded-full nk-brand-grad text-white grid place-items-center"
                            : "w-5 h-5 shrink-0 rounded-full border border-dashed border-border grid place-items-center text-transparent"
                        }
                      >
                        <Check className="w-3 h-3" />
                      </span>
                      </button>
                      <TeacherScheduleBlock chips={schedules?.[n]} />
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}


/* ============================================================
   Batch 2 Phase 2a — التسجيل خطوة بخطوة (النموذج المترابط)
   ------------------------------------------------------------
   كل خطوة بتعرف بس اللي تابع للخطوة اللي قبلها، والرجوع بيفضّل
   اختياراتك: المرحلة → الصف → الشعبة (لو ليها) → المواد المتاحة في
   الصف → المدرسين اللي بيدرّسوا المادة دي في الصف ده → مواعيد
   المدرس كـchips يوم/وقت → بيانات الطالب → لينك البورتال.
   كل القوايم مقيدة سيرفريًا من /api/public/enroll-options (نطاق
   المدرسين + مصفوفة الصف→مادة + الجدول الحي) — سنتر من غير سلّم
   بيرجع للفورم القديم بالظبط (LegacyEnrollForm).
============================================================ */

type EnrollOptions = {
  stages?: string[];
  grades?: { id: string; name: string }[];
  streams?: { id: string; name: string }[];
  subjects?: { subjectId: string; name: string; electiveGroup: string | null }[];
  teachers?: { id: string; name: string; section: string | null }[];
  teachersFallback?: boolean;
  groups?: {
    groupId: string; groupName: string; subjectName: string; price: number;
    seatsLeft: number | null;
    slots: { day: number; label: string; room: string | null }[];
  }[];
};

const STEP_TITLES = ["المرحلة", "الصف", "الشعبة", "المادة", "المدرس", "الموعد", "بيانات الطالب"];

function EnrollForm({
  centerName,
  teachers,
  stages,
  initialPicked = [],
  variant = "modal",
  onClose,
  schedules,
}: {
  centerName: string;
  teachers: CenterProfileTeacherGroup[];
  stages: string[];
  initialPicked?: string[];
  variant?: "modal" | "page";
  onClose?: () => void;
  schedules?: Record<string, TeacherTimeChip[]>;
}) {
  const [mode, setMode] = useState<"loading" | "steps" | "legacy">("loading");
  const [step, setStep] = useState(0);
  const [opts, setOpts] = useState<EnrollOptions>({});
  const [busyStep, setBusyStep] = useState(false);
  const [stepError, setStepError] = useState("");
  // الاختيارات — الرجوع بيفضّلها كلها
  const [stage, setStage] = useState("");
  const [gradeId, setGradeId] = useState("");
  const [gradeName, setGradeName] = useState("");
  const [streamId, setStreamId] = useState("");
  const [streamName, setStreamName] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [subjectName, setSubjectName] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [teacherName, setTeacherName] = useState("");
  const [groupId, setGroupId] = useState("");
  const [groupLabel, setGroupLabel] = useState("");
  const [groupNoTime, setGroupNoTime] = useState(false);

  async function fetchOpts(qs: string): Promise<EnrollOptions> {
    const res = await fetch(`/api/public/enroll-options${qs}`);
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(data?.error || "مشكلة في تحميل الخيارات — جرب تاني.");
    }
    return (await res.json()) as EnrollOptions;
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const first = await fetchOpts("");
        if (!alive) return;
        if ((first.stages ?? []).length > 0) {
          setOpts(first);
          setMode("steps");
          setStep(0);
        } else {
          setMode("legacy");
        }
      } catch {
        if (alive) setMode("legacy"); // API فشل → السلوك القديم زي ما هو
      }
    })();
    return () => { alive = false; };
  }, []);

  async function pickStage(name: string) {
    setBusyStep(true); setStepError("");
    try {
      setStage(name);
      const next = await fetchOpts(`?stage=${encodeURIComponent(name)}`);
      setOpts(next);
      setStep(1);
    } catch (e) { setStepError((e as Error).message); }
    setBusyStep(false);
  }
  async function pickGrade(g: { id: string; name: string }) {
    setBusyStep(true); setStepError("");
    try {
      setGradeId(g.id); setGradeName(g.name);
      setStreamId(""); setStreamName(""); setSubjectId(""); setSubjectName("");
      setTeacherId(""); setTeacherName(""); setGroupId(""); setGroupLabel(""); setGroupNoTime(false);
      const next = await fetchOpts(`?gradeId=${encodeURIComponent(g.id)}`);
      setOpts(next);
      // الصف من غير شعب أو بشعبة واحدة → الشعبة بتختار لوحدها ونكمل للمواد
      const st = next.streams ?? [];
      if (st.length <= 1) {
        setStreamId(st[0]?.id ?? "");
        setStreamName(st[0]?.name ?? "");
        setStep(3);
      } else {
        setStep(2);
      }
    } catch (e) { setStepError((e as Error).message); }
    setBusyStep(false);
  }
  async function pickStream(s: { id: string; name: string }) {
    setStreamId(s.id); setStreamName(s.name); setStep(3);
  }
  async function pickSubject(sub: { subjectId: string; name: string }) {
    setBusyStep(true); setStepError("");
    try {
      setSubjectId(sub.subjectId); setSubjectName(sub.name);
      setTeacherId(""); setTeacherName(""); setGroupId(""); setGroupLabel(""); setGroupNoTime(false);
      const next = await fetchOpts(`?gradeId=${encodeURIComponent(gradeId)}&subjectId=${encodeURIComponent(sub.subjectId)}`);
      setOpts(next);
      setStep(4);
    } catch (e) { setStepError((e as Error).message); }
    setBusyStep(false);
  }
  async function pickTeacher(t: { id: string; name: string }) {
    setBusyStep(true); setStepError("");
    try {
      setTeacherId(t.id); setTeacherName(t.name);
      setGroupId(""); setGroupLabel(""); setGroupNoTime(false);
      const next = await fetchOpts(`?gradeId=${encodeURIComponent(gradeId)}&subjectId=${encodeURIComponent(subjectId)}&teacherId=${encodeURIComponent(t.id)}`);
      setOpts(next);
      setStep(5);
    } catch (e) { setStepError((e as Error).message); }
    setBusyStep(false);
  }
  function pickGroup(g: NonNullable<EnrollOptions["groups"]>[number]) {
    setGroupId(g.groupId);
    setGroupLabel(g.slots.map((s) => s.label).join(" + "));
    setGroupNoTime(false);
    setStep(6);
  }
  function pickNoGroup() {
    setGroupId(""); setGroupLabel(""); setGroupNoTime(true); setStep(6);
  }
  function goBack() {
    setStepError("");
    // الرجوع مش بييمسح الاختيارات — غير لما ترجع لخطوة قبل اختيارها
    setStep((s) => Math.max(0, s - 1));
  }

  const crumbs = [
    stage && STEP_TITLES[0], gradeName && STEP_TITLES[1], streamName && STEP_TITLES[2],
    subjectName && STEP_TITLES[3], teacherName && STEP_TITLES[4], (groupLabel || groupNoTime) && STEP_TITLES[5],
  ].filter(Boolean) as string[];

  if (mode === "loading") {
    return (
      <div className="py-10 text-center">
        <Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" aria-hidden />
        <p className="text-xs font-bold text-muted-foreground mt-3">جهّزنا خطوات التسجيل...</p>
      </div>
    );
  }

  if (mode === "legacy") {
    return (
      <LegacyEnrollForm
        centerName={centerName} teachers={teachers} stages={stages}
        initialPicked={initialPicked} variant={variant} onClose={onClose} schedules={schedules}
      />
    );
  }

  const Chip = ({
    active, onClick, title, sub,
  }: { active?: boolean; onClick: () => void; title: string; sub?: string }) => (
    <button
      type="button"
      onClick={onClick}
      disabled={busyStep}
      className={`rounded-xl border px-4 py-3 text-start font-extrabold transition disabled:opacity-60 ${
        active
          ? "border-transparent nk-brand-bg text-white shadow"
          : "border-border bg-card hover:bg-muted/60 text-foreground"
      }`}
    >
      <span className="text-sm block">{title}</span>
      {sub && <span className={`text-[11px] font-bold mt-0.5 block ${active ? "text-white/85" : "text-muted-foreground"}`}>{sub}</span>}
    </button>
  );

  const StepHeader = ({ title, hint }: { title: string; hint?: string }) => (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <p className="text-sm font-black nk-brand-text">{title}</p>
        {hint && <p className="text-[11px] font-bold text-muted-foreground mt-0.5">{hint}</p>}
      </div>
      {crumbs.length > 0 && (
        <p className="text-[11px] font-bold text-muted-foreground">
          {crumbs.join(" › ")}
        </p>
      )}
    </div>
  );

  const BackBar = ({ show }: { show: boolean }) => (
    show ? (
      <button type="button" onClick={goBack} className="text-xs font-extrabold text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
        <RefreshCcw className="w-3.5 h-3.5" aria-hidden /> رجوع — اختياراتك محفوظة
      </button>
    ) : null
  );

  const gridCols = variant === "page" ? "grid sm:grid-cols-3 gap-2.5" : "grid grid-cols-2 gap-2.5";

  return (
    <div className={variant === "page" ? "space-y-4" : "px-5 py-5 space-y-4"}>
      {/* شريط الخطوات */}
      <div className="flex flex-wrap items-center gap-1.5">
        {STEP_TITLES.map((t, i) => (
          <span
            key={t}
            className={`text-[10.5px] font-extrabold rounded-full px-2 py-0.5 ${
              i === step ? "nk-brand-bg text-white" : i < step ? "bg-muted text-muted-foreground" : "text-muted-foreground/50"
            }`}
          >
            {i + 1}. {t}
          </span>
        ))}
      </div>

      {stepError && (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 px-3.5 py-2.5 text-xs font-bold leading-relaxed">
          {stepError}
        </p>
      )}

      {step === 0 && (
        <>
          <StepHeader title="اختار المرحلة" hint="هنوريك الصفوف بتاعتها بس" />
          <div className={gridCols}>
            {(opts.stages ?? []).map((st) => <Chip key={st} active={stage === st} title={st} onClick={() => pickStage(st)} />)}
          </div>
        </>
      )}

      {step === 1 && (
        <>
          <StepHeader title="اختار الصف" />
          <div className={gridCols}>
            {(opts.grades ?? []).map((g) => <Chip key={g.id} active={gradeId === g.id} title={g.name} onClick={() => pickGrade(g)} />)}
          </div>
          <BackBar show />
        </>
      )}

      {step === 2 && (
        <>
          <StepHeader title="اختار الشعبة / المسار" hint="لو «عام» معناها لسه مش محدد شعبة — وهتشوف المواد كلها" />
          <div className={gridCols}>
            {(opts.streams ?? []).map((st) => <Chip key={st.id} active={streamId === st.id} title={st.name} onClick={() => pickStream(st)} />)}
          </div>
          <BackBar show />
        </>
      )}

      {step === 3 && (
        <>
          <StepHeader title="اختار المادة" hint="المواد المعروضة في الصف ده بس — من المنهج المسجل" />
          <div className={gridCols}>
            {(opts.subjects ?? []).map((s) => (
              <Chip key={s.subjectId} active={subjectId === s.subjectId} title={s.name}
                sub={s.electiveGroup ? "اختياري — من مجموعة مواد" : undefined}
                onClick={() => pickSubject(s)} />
            ))}
          </div>
          <BackBar show />
        </>
      )}

      {step === 4 && (
        <>
          <StepHeader title="اختار المدرس" hint="مدرسين المادة دي في الصف ده بس — من نطاق المدرسين" />
          <div className={gridCols}>
            {(opts.teachers ?? []).map((t) => (
              <Chip key={t.id} active={teacherId === t.id} title={t.name}
                sub={t.section === "ARABIC" ? "قسم عربي" : t.section === "ENGLISH" ? "قسم إنجليزي" : t.section === "BOTH" ? "عربي وإنجليزي" : undefined}
                onClick={() => pickTeacher(t)} />
            ))}
          </div>
          {(opts.teachers ?? []).length === 0 && !busyStep && (
            <p className="text-xs font-bold text-muted-foreground">مفيش مدرسين مسجلين للمادة دي في الصف ده لسه — كلم السنتر وهنضيفك.</p>
          )}
          <BackBar show />
        </>
      )}

      {step === 5 && (
        <>
          <StepHeader title="اختار الموعد" hint="مواعيد المدرس من الجدول الحي — المقاعد المتاحة ظاهرة" />
          <div className="grid gap-2.5">
            {(opts.groups ?? []).flatMap((g) =>
              g.slots.map((slot) => (
                <button
                  key={`${g.groupId}-${slot.label}`}
                  type="button"
                  disabled={busyStep}
                  onClick={() => pickGroup({ ...g, slots: [slot] })}
                  className={`rounded-xl border px-4 py-3 text-start transition disabled:opacity-60 ${
                    groupId === g.groupId && groupLabel === slot.label
                      ? "border-transparent nk-brand-bg text-white shadow"
                      : "border-border bg-card hover:bg-muted/60"
                  }`}
                >
                  <span className="text-sm font-extrabold inline-flex items-center gap-2">
                    <Clock className="w-4 h-4" aria-hidden /> {slot.label}
                  </span>
                  <span className={`text-[11px] font-bold mt-0.5 block ${groupId === g.groupId && groupLabel === slot.label ? "text-white/85" : "text-muted-foreground"}`}>
                    {g.subjectName} — {g.groupName}
                    {slot.room ? ` · ${slot.room}` : ""}
                    {g.price ? ` · ${g.price} ج/حصة` : ""}
                    {g.seatsLeft != null ? ` · متبقي ${g.seatsLeft} مقعد` : ""}
                  </span>
                </button>
              )),
            )}
            <button
              type="button"
              onClick={pickNoGroup}
              className={`rounded-xl border px-4 py-3 text-start font-extrabold text-sm transition ${
                groupNoTime ? "border-transparent nk-brand-bg text-white shadow" : "border-border bg-card hover:bg-muted/60"
              }`}
            >
              هظبط الموعد مع الإدارة
              <span className={`text-[11px] font-bold mt-0.5 block ${groupNoTime ? "text-white/85" : "text-muted-foreground"}`}>
                سجل بياناتك والإدارة هتتكلمك وتثبت المجموعة المناسبة
              </span>
            </button>
          </div>
          {(opts.groups ?? []).length === 0 && (
            <p className="text-xs font-bold text-muted-foreground">مفيش مواعيد مسجلة للمدرس ده لسه — اختار «هظبط الموعد مع الإدارة».</p>
          )}
          <BackBar show />
        </>
      )}

      {step === 6 && (
        <>
          <StepHeader title="بيانات الطالب" hint={`التسجيل: ${[gradeName, streamName, subjectName, teacherName].filter(Boolean).join(" — ")}`} />
          <StepDataForm
            variant={variant}
            onBack={goBack}
            payload={{
              name: "", studentPhone: "", parentName: "", parentPhone: "",
              school: "", note: "",
              gradeId, streamId: streamId || undefined,
              subjectId: subjectId || undefined,
              groupId: groupId || undefined,
            }}
            groupLabel={groupLabel}
          />
        </>
      )}
    </div>
  );
}

/* فورم بيانات الطالب (الخطوة الأخيرة) — نفس قواعد الفورم القديم */
function StepDataForm({
  variant, payload, groupLabel, onBack,
}: {
  variant: "modal" | "page";
  payload: Record<string, string | undefined>;
  groupLabel: string;
  onBack: () => void;
}) {
  const [name, setName] = useState("");
  const [studentPhone, setStudentPhone] = useState("");
  const [parentName, setParentName] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const [school, setSchool] = useState("");
  const [note, setNote] = useState("");
  const [hp, setHp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<EnrollResponse | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (name.replace(/\s+/g, " ").trim().length < 5) {
      setError("اكتب اسم الطالب الكامل (3 أسماء على الأقل زي: أحمد محمد علي).");
      return;
    }
    const parent = normalizeEgyptPhone(parentPhone);
    if (!parent) {
      setError("موبايل ولي الأمر لازم يبدأ بـ 010 أو 011 أو 012 أو 015.");
      return;
    }
    if (studentPhone && !normalizeEgyptPhone(studentPhone)) {
      setError("موبايل الطالب مش صح — اكتب رقم مصري مظبوط أو سيبه فاضي.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/public/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          name: name.replace(/\s+/g, " ").trim(),
          studentPhone: studentPhone.trim(),
          parentName: parentName.trim(),
          parentPhone: parent,
          school: school.trim(),
          note: note.trim(),
          website: hp,
        }),
      });
      const data = (await res.json()) as EnrollResponse & { error?: string };
      if (!res.ok) {
        setError(data?.error || "حصلت مشكلة — جرب تاني أو كلمنا واتساب.");
        return;
      }
      setResult({ status: data.status, name: data.name, code: data.code, entryToken: data.entryToken ?? null, phoneTail: data.phoneTail });
    } catch {
      setError("الاتصال فشل — اتأكد من النت وجرب تاني، أو كلمنا واتساب.");
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="px-1 py-4 text-center">
        <div className="w-16 h-16 rounded-2xl mx-auto bg-emerald-500/12 border border-emerald-500/30 text-emerald-500 grid place-items-center mb-4">
          <Check className="w-8 h-8" aria-hidden />
        </div>
        <h4 className="font-extrabold text-lg nk-brand-text">
          {result.status === "created" ? "تم استلام طلب التسجيل" : "الطالب مسجل عندنا بالفعل"}
        </h4>
        {result.status === "created" && (
          <>
            <p className="text-sm font-bold text-muted-foreground mt-2 leading-relaxed">
              سجّلنا {result.name ?? "الطالب"}{groupLabel ? ` على موعد ${groupLabel}` : ""} — وإشعار الكاشير وصل لحظةً بطلبك.
            </p>
            {result.code && (
              <div className="mt-4 rounded-xl border border-border bg-muted/50 p-3.5">
                <p className="text-xs font-extrabold text-muted-foreground">كود الطالب — استخدمه مع الموبايل للدخول على بورتال الطالب:</p>
                <p className="nk-num text-3xl font-black nk-brand-text mt-1 tracking-widest" dir="ltr">{result.code}</p>
              </div>
            )}
            {result.entryToken && (
              <div className="mt-4 rounded-xl border border-border bg-card p-3.5 text-start">
                <p className="text-sm font-extrabold">بوابة الطالب — جاهزة دلوقتي</p>
                <div className="flex flex-wrap gap-2 mt-3">
                  <a href={`/api/portal/entry?token=${result.entryToken}`}
                    className="h-10 px-5 rounded-xl nk-btn-brand text-sm font-extrabold inline-flex items-center gap-1.5">
                    افتح بوابة الطالب
                  </a>
                </div>
                <p className="text-[10.5px] font-bold text-muted-foreground mt-2.5 leading-relaxed">
                  الزيارة دي مرة واحدة ولمدة 15 دقيقة — وبعدها الدخول بالكود + آخر 4 أرقام من موبايل ولي الأمر.
                </p>
              </div>
            )}
            <p className="text-xs font-bold text-muted-foreground mt-4 leading-relaxed">
              الكاشير هيكلمك قريب لتثبيت المجموعة والتحصيل وطباعة الكارت.
            </p>
          </>
        )}
        <button type="button" onClick={onBack}
          className="mt-4 text-xs font-extrabold text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
          <RefreshCcw className="w-3.5 h-3.5" aria-hidden /> سجّل طالب تاني بنفس الاختيارات
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3.5">
      <input type="text" name="website" value={hp} onChange={(e) => setHp(e.target.value)}
        tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
      <div>
        <label htmlFor={`${variant}-st-name`} className={LABEL_CLS}>اسم الطالب *</label>
        <input id={`${variant}-st-name`} value={name} onChange={(e) => setName(e.target.value)}
          placeholder="أحمد محمد علي" className={INPUT_CLS} autoComplete="name" required />
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${variant}-st-pp`} className={LABEL_CLS}>موبايل ولي الأمر *</label>
          <input id={`${variant}-st-pp`} value={parentPhone} onChange={(e) => setParentPhone(e.target.value)}
            placeholder="01xxxxxxxxx" inputMode="tel" dir="ltr" className={`${INPUT_CLS} text-start`} autoComplete="tel" required />
        </div>
        <div>
          <label htmlFor={`${variant}-st-sp`} className={LABEL_CLS}>موبايل الطالب (اختياري)</label>
          <input id={`${variant}-st-sp`} value={studentPhone} onChange={(e) => setStudentPhone(e.target.value)}
            placeholder="01xxxxxxxxx" inputMode="tel" dir="ltr" className={`${INPUT_CLS} text-start`} autoComplete="tel" />
        </div>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${variant}-st-pn`} className={LABEL_CLS}>اسم ولي الأمر (اختياري)</label>
          <input id={`${variant}-st-pn`} value={parentName} onChange={(e) => setParentName(e.target.value)}
            placeholder="لو فاضي هنستنتجه من الاسم" className={INPUT_CLS} autoComplete="off" />
        </div>
        <div>
          <label htmlFor={`${variant}-st-school`} className={LABEL_CLS}>المدرسة (اختياري)</label>
          <input id={`${variant}-st-school`} value={school} onChange={(e) => setSchool(e.target.value)}
            placeholder="اسم مدرسة الطالب" className={INPUT_CLS} autoComplete="off" />
        </div>
      </div>
      <div>
        <label htmlFor={`${variant}-st-note`} className={LABEL_CLS}>ملاحظات (اختياري)</label>
        <textarea id={`${variant}-st-note`} value={note} onChange={(e) => setNote(e.target.value)} rows={2}
          placeholder="حاجة عايز تقولها للسنتر؟" className={`${INPUT_CLS} h-auto py-2.5 resize-none`} />
      </div>
      {error && (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 px-3.5 py-2.5 text-xs font-bold leading-relaxed">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy}
        className="w-full h-12 rounded-xl nk-btn-brand text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed transition">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <UserPlus className="w-4 h-4" aria-hidden />}
        {busy ? "جاري الإرسال..." : "ابعت طلب التسجيل"}
      </button>
      <button type="button" onClick={onBack}
        className="w-full text-xs font-extrabold text-muted-foreground hover:text-foreground inline-flex items-center justify-center gap-1">
        <RefreshCcw className="w-3.5 h-3.5" aria-hidden /> رجوع للمواعيد — اختياراتك محفوظة
      </button>
      <p className="text-[11px] font-bold text-muted-foreground text-center leading-relaxed">
        بياناتك بتستخدم لإتمام التسجيل في السنتر بس — ووصول إشعار للموظف المسؤول فورًا.
      </p>
    </form>
  );
}

/* ============================================================
   نسخة صفحة /enroll المستقلة — نفس الفورم من غير مودال
============================================================ */

/* ============================================================
   الفورم القديم (legacy) — لسنترات من غير سلّم مبذور: قايمة مدرسين من
   محتوى الموقع + بيانات — نفس السلوك حرفيًا زي ما كان.
============================================================ */
function LegacyEnrollForm({
  centerName,
  teachers,
  stages,
  initialPicked = [],
  variant = "modal",
  onClose,
  schedules,
}: {
  centerName: string;
  teachers: CenterProfileTeacherGroup[];
  stages: string[];
  initialPicked?: string[];
  /** modal = جوه المودال (زرار تمام يقفل) — page = صفحة /enroll المستقلة */
  variant?: "modal" | "page";
  onClose?: () => void;
  /** مواعيد المدرسين من الجدول الحي — صفحة /enroll بتبعتها، المودال ممكن لأ */
  schedules?: Record<string, TeacherTimeChip[]>;
}) {
  const [picked, setPicked] = useState<string[]>(initialPicked);
  const [name, setName] = useState("");
  const [studentPhone, setStudentPhone] = useState("");
  const [parentName, setParentName] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const [stage, setStage] = useState("");
  const [school, setSchool] = useState("");
  const [note, setNote] = useState("");
  const [hp, setHp] = useState(""); // honeypot — مخفي عن البشر
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<EnrollResponse | null>(null);

  function toggleTeacher(n: string) {
    setPicked((prev) => (prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n]));
  }

  function resetAll() {
    setPicked([]);
    setName("");
    setStudentPhone("");
    setParentName("");
    setParentPhone("");
    setStage("");
    setSchool("");
    setNote("");
    setError("");
    setResult(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (picked.length === 0) {
      setError("اختار مدرس واحد على الأقل عشان نعرف تحب تسجل مع مين.");
      return;
    }
    if (name.replace(/\s+/g, " ").trim().length < 5) {
      setError("اكتب اسم الطالب الكامل (3 أسماء على الأقل زي: أحمد محمد علي).");
      return;
    }
    const parent = normalizeEgyptPhone(parentPhone);
    if (!parent) {
      setError("موبايل ولي الأمر لازم يبدأ بـ 010 أو 011 أو 012 أو 015.");
      return;
    }
    if (studentPhone && !normalizeEgyptPhone(studentPhone)) {
      setError("موبايل الطالب مش صح — اكتب رقم مصري مظبوط أو سيبه فاضي.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/public/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.replace(/\s+/g, " ").trim(),
          studentPhone: studentPhone.trim(),
          parentName: parentName.trim(),
          parentPhone: parent,
          stage,
          school: school.trim(),
          note: note.trim(),
          teachers: picked,
          website: hp,
        }),
      });
      const data = (await res.json()) as EnrollResponse & { error?: string };
      if (!res.ok) {
        setError(data?.error || "حصلت مشكلة — جرب تاني أو كلمنا واتساب.");
        return;
      }
      setResult({
        status: data.status,
        name: data.name,
        code: data.code,
        entryToken: data.entryToken ?? null,
        phoneTail: data.phoneTail,
      });
    } catch {
      setError("الاتصال فشل — اتأكد من النت وجرب تاني، أو كلمنا واتساب.");
    } finally {
      setBusy(false);
    }
  }

  /** نسخ لينك البورتال العادي (بدون أي توكن) — brief الإنتاج D */
  async function copyPortalLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/portal`);
      toast.success("اتنسخ لينك بوابة الطالب — الدخول بالكود + آخر 4 أرقام من موبايل ولي الأمر.");
    } catch {
      toast.error("النسخ مش شغال على المتصفح ده — انسخ اللينك من شريط العنوان: /portal");
    }
  }

  if (result) {
    /* ---------- شاشة النجاح ---------- */
    return (
      <div className="px-1 py-4 text-center">
        <div className="w-16 h-16 rounded-2xl mx-auto bg-emerald-500/12 border border-emerald-500/30 text-emerald-500 grid place-items-center mb-4">
          <Check className="w-8 h-8" aria-hidden />
        </div>
        <h4 className="font-extrabold text-lg nk-brand-text">
          {result.status === "created" ? "تم استلام طلب التسجيل 🎉" : "الطالب مسجل عندنا بالفعل ✅"}
        </h4>
        {result.status === "created" ? (
          <>
            <p className="text-sm font-bold text-muted-foreground mt-2 leading-relaxed">
              سجّلنا {result.name ?? "الطالب"} في السنتر ووصل إشعار الكاشير لحظةً بطلبك مع
              {" "}{picked.length > 1 ? `الـ ${picked.length} مدرسين` : "المدرس"} اللي اخترتهم.
            </p>
            {result.code && (
              <div className="mt-4 rounded-xl border border-border bg-muted/50 p-3.5">
                <p className="text-xs font-extrabold text-muted-foreground">كود الطالب — استخدمه مع الموبايل للدخول على بورتال الطالب:</p>
                <p className="nk-num text-3xl font-black nk-brand-text mt-1 tracking-widest" dir="ltr">{result.code}</p>
              </div>
            )}
            {result.entryToken ? (
              <div className="mt-4 rounded-xl border border-border bg-card p-3.5 text-start">
                <p className="text-sm font-extrabold">بوابة الطالب — جاهزة دلوقتي</p>
                <p className="text-xs font-bold text-muted-foreground mt-1 leading-relaxed">
                  شوف رصيد الطالب وجدوله ونشاطه في أي وقت. الزرار ده بيفتحها من غير أي تسجيل —
                  بيشتغل مرة واحدة ولمدة 15 دقيقة بس.
                </p>
                <div className="flex flex-wrap gap-2 mt-3">
                  <a
                    href={`/api/portal/entry?token=${result.entryToken}`}
                    className="h-10 px-5 rounded-xl nk-btn-brand text-sm font-extrabold inline-flex items-center gap-1.5"
                  >
                    افتح بوابة الطالب
                  </a>
                  <button
                    type="button"
                    onClick={copyPortalLink}
                    className="h-10 px-5 rounded-xl border border-border bg-card text-sm font-extrabold text-muted-foreground inline-flex items-center gap-1.5"
                  >
                    انسخ اللينك العادي
                  </button>
                </div>
                <p className="text-[10.5px] font-bold text-muted-foreground mt-2.5 leading-relaxed">
                  اللينك العادي بيفتح البورتال بالكود ({result.code}) + آخر 4 أرقام من موبايل ولي الأمر
                  {result.phoneTail ? ` (••••${result.phoneTail})` : ""}.
                </p>
              </div>
            ) : null}
            <p className="text-xs font-bold text-muted-foreground mt-4 leading-relaxed">
              الكاشير هيكلمك قريب لتثبيت المجموعة والمواعيد وتحصيل أول حصة — معلش الكارت بيتبعت بعد التأكيد.
            </p>
          </>
        ) : (
          <p className="text-sm font-bold text-muted-foreground mt-2 leading-relaxed">
            وصل طلب انضمامه مع المدرسين اللي اخترتهم للكاشير — وهيكلمكم على رقم ولي الأمر
            لتثبيت المجموعات والمواعيد. لو عايز تكمل حاجة تانية دلوقتي كلمنا واتساب.
          </p>
        )}
        <button
          type="button"
          onClick={variant === "modal" ? onClose : resetAll}
          className="mt-6 h-11 px-8 rounded-xl nk-btn-brand text-sm font-extrabold inline-flex items-center gap-2"
        >
          {variant === "modal" ? "تمام، شكرًا" : "سجّل طالب تاني"}
        </button>
      </div>
    );
  }

  /* ---------- الفورم ---------- */
  return (
    <form onSubmit={submit} className={variant === "page" ? "space-y-4" : "px-5 py-5 space-y-4"}>
      {/* honeypot ضد البوتات — مخفي تمامًا */}
      <input
        type="text"
        name="website"
        value={hp}
        onChange={(e) => setHp(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="hidden"
      />

      {/* المدرسين — كروت مقسومة حسب المادة */}
      <TeacherPicker
        teachers={teachers}
        picked={picked}
        onToggle={toggleTeacher}
        onClear={() => setPicked([])}
        cols={variant === "page" ? 3 : 2}
        tall={variant === "page"}
        schedules={schedules}
      />

      <div>
        <label htmlFor={variant === "page" ? "nk-ep-name" : "nk-en-name"} className={LABEL_CLS}>اسم الطالب *</label>
        <input
          id={variant === "page" ? "nk-ep-name" : "nk-en-name"}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="أحمد محمد علي"
          className={INPUT_CLS}
          autoComplete="name"
          required
        />
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={variant === "page" ? "nk-ep-pp" : "nk-en-pp"} className={LABEL_CLS}>موبايل ولي الأمر *</label>
          <input
            id={variant === "page" ? "nk-ep-pp" : "nk-en-pp"}
            value={parentPhone}
            onChange={(e) => setParentPhone(e.target.value)}
            placeholder="01xxxxxxxxx"
            inputMode="tel"
            dir="ltr"
            className={`${INPUT_CLS} text-start`}
            autoComplete="tel"
            required
          />
        </div>
        <div>
          <label htmlFor={variant === "page" ? "nk-ep-sp" : "nk-en-sp"} className={LABEL_CLS}>موبايل الطالب (اختياري)</label>
          <input
            id={variant === "page" ? "nk-ep-sp" : "nk-en-sp"}
            value={studentPhone}
            onChange={(e) => setStudentPhone(e.target.value)}
            placeholder="01xxxxxxxxx"
            inputMode="tel"
            dir="ltr"
            className={`${INPUT_CLS} text-start`}
            autoComplete="tel"
          />
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={variant === "page" ? "nk-ep-pn" : "nk-en-pn"} className={LABEL_CLS}>اسم ولي الأمر (اختياري)</label>
          <input
            id={variant === "page" ? "nk-ep-pn" : "nk-en-pn"}
            value={parentName}
            onChange={(e) => setParentName(e.target.value)}
            placeholder="لو فاضي هنستنتجه من الاسم"
            className={INPUT_CLS}
            autoComplete="off"
          />
        </div>
        <div>
          <label htmlFor={variant === "page" ? "nk-ep-stage" : "nk-en-stage"} className={LABEL_CLS}>الصف الدراسي (اختياري)</label>
          <select
            id={variant === "page" ? "nk-ep-stage" : "nk-en-stage"}
            value={stage}
            onChange={(e) => setStage(e.target.value)}
            className={INPUT_CLS}
          >
            <option value="">مش محدد</option>
            {stages.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label htmlFor={variant === "page" ? "nk-ep-school" : "nk-en-school"} className={LABEL_CLS}>المدرسة (اختياري)</label>
        <input
          id={variant === "page" ? "nk-ep-school" : "nk-en-school"}
          value={school}
          onChange={(e) => setSchool(e.target.value)}
          placeholder="اسم مدرسة الطالب"
          className={INPUT_CLS}
          autoComplete="off"
        />
      </div>

      <div>
        <label htmlFor={variant === "page" ? "nk-ep-note" : "nk-en-note"} className={LABEL_CLS}>ملاحظات (اختياري)</label>
        <textarea
          id={variant === "page" ? "nk-ep-note" : "nk-en-note"}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          placeholder="حاجة عايز تقولها للسنتر؟"
          className={`${INPUT_CLS} h-auto py-2.5 resize-none`}
        />
      </div>

      {error && (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 px-3.5 py-2.5 text-xs font-bold leading-relaxed">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="w-full h-12 rounded-xl nk-btn-brand text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed transition"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <UserPlus className="w-4 h-4" aria-hidden />}
        {busy ? "جاري الإرسال..." : "ابعت طلب التسجيل"}
      </button>
      <p className="text-[11px] font-bold text-muted-foreground text-center leading-relaxed">
        بياناتك بتستخدم لإتمام التسجيل في السنتر بس — ووصول إشعار للموظف المسؤول فورًا.
      </p>
    </form>
  );
}

/* ============================================================
   نسخة صفحة /enroll المستقلة — نفس الفورم من غير مودال
============================================================ */
export function EnrollPageIsland({
  centerName,
  teachers,
  stages,
  schedules,
}: {
  centerName: string;
  teachers: CenterProfileTeacherGroup[];
  stages: string[];
  schedules?: Record<string, TeacherTimeChip[]>;
}) {
  return (
    <EnrollForm centerName={centerName} teachers={teachers} stages={stages} variant="page" schedules={schedules} />
  );
}

export function TeachersEnrollIsland({
  centerName,
  teachers,
  stages,
  enrollEnabled,
}: {
  centerName: string;
  teachers: CenterProfileTeacherGroup[];
  stages: string[];
  enrollEnabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);

  const openDialog = useCallback((pre?: string) => {
    setPicked(pre ? [pre] : []);
    setOpen(true);
  }, []);

  /* فتح الفورم من زرار CTA في الهيرو أو أي مكان تاني */
  useEffect(() => {
    if (!enrollEnabled) return;
    const onOpen = (e: Event) => {
      const pre = (e as CustomEvent<string | undefined>).detail;
      openDialog(typeof pre === "string" && pre.trim() ? pre.trim() : undefined);
    };
    window.addEventListener(SITE_ENROLL_EVENT, onOpen);
    return () => window.removeEventListener(SITE_ENROLL_EVENT, onOpen);
  }, [enrollEnabled, openDialog]);

  /* Escape يقفل + سكرول الصفحة يتقفل والفورم مفتوح */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <>
      {/* شريط التسجيل — أول حاجة فوق كروت المدرسين */}
      {enrollEnabled && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mb-5">
          <p className="text-xs font-bold text-muted-foreground inline-flex items-center gap-1.5 text-center sm:text-start">
            <MousePointerClick className="w-4 h-4 nk-brand-text shrink-0" aria-hidden />
            دوس على أي مدرس تحجز معاه على طول — وتقدر تختار مدرس أو أكتر في الفورم
          </p>
          <SiteEnrollCta
            label="تسجيل في السنتر"
            className="h-10 shrink-0 rounded-xl px-5 text-sm font-extrabold inline-flex items-center gap-1.5 nk-btn-brand hover:shadow-lg transition"
          />
        </div>
      )}

      {/* كروت المواد — نفس الشكل، الأسماء بقت أزرار لما التسجيل مفعّل */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {teachers.map((t) => (
          <div key={t.subject} className="nk-card p-4 md:p-5">
            <h3 className="font-extrabold text-sm nk-brand-text mb-3">{t.subject}</h3>
            <div className="flex flex-wrap gap-2">
              {t.names.map((n) =>
                enrollEnabled ? (
                  <button
                    key={n}
                    type="button"
                    onClick={() => openDialog(n)}
                    className="text-[13px] font-bold rounded-xl border border-border bg-muted/50 px-3 py-2 text-foreground hover:border-[color:var(--c-primary)]/60 hover:bg-[color:var(--c-primary)]/10 hover:shadow-sm transition active:scale-[0.97]"
                    aria-label={`احجز مع المدرس ${n}`}
                  >
                    {n}
                  </button>
                ) : (
                  <span key={n} className="text-[13px] font-bold rounded-xl border border-border bg-muted/50 px-3 py-2 text-foreground">{n}</span>
                ),
              )}
            </div>
          </div>
        ))}
      </div>

      <p className="text-center text-xs font-bold text-muted-foreground mt-6">
        {enrollEnabled
          ? "بعد ما تبعت الفورم، الكاشير هيكلمك على رقم ولي الأمر لتثبيت المجموعة والمواعيد وتحصيل أول حصة."
          : "مواعيد كل مدرس بتنزل يومياً في جروبات المراحل ومكتبة السنتر — اسأل الاستقبال أو ابعتلنا واتساب"}
      </p>

      {/* ================= فورم التسجيل (مودال) ================= */}
      {open && (
        <div
          className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`تسجيل في ${centerName}`}
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label="قفل"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"
          />
          <div className="relative w-full sm:max-w-lg max-h-[92vh] overflow-y-auto nk-scroll rounded-t-3xl sm:rounded-3xl border border-border bg-card shadow-2xl">
            {/* رأس الفورم */}
            <div className="sticky top-0 z-10 bg-card/95 backdrop-blur border-b border-border px-5 py-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-extrabold text-base nk-brand-text leading-snug">تسجيل في {centerName}</h3>
                <p className="text-xs font-bold text-muted-foreground mt-0.5">املأ البيانات وابعت — الكاشير هيكمل معاك باقي الإجراءات</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-9 h-9 rounded-xl border border-border bg-background text-muted-foreground hover:text-foreground grid place-items-center shrink-0 transition"
                aria-label="قفل الفورم"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <EnrollForm
              centerName={centerName}
              teachers={teachers}
              stages={stages}
              initialPicked={picked}
              variant="modal"
              onClose={() => setOpen(false)}
            />
          </div>
        </div>
      )}
    </>
  );
}
