"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Home, CalendarDays, Users, LogOut, LogIn, UserRound, Smartphone,
  Clock, MapPin, GraduationCap, BadgeCheck, Loader2, RefreshCw, Send,
  KeyRound, MessageSquareText, DoorClosed, Users2, CheckCheck, Hourglass, XCircle,
  Wallet, ClipboardCheck, CheckCircle2, CircleMinus, Banknote, TrendingUp, UserPlus, Bell,
} from "lucide-react";
import { StaffNotifsPanel, PushNotifyCard } from "../notifications-center";
import { cn } from "@/lib/utils";
import { normalizeDigits, formatTime12, formatDateAR } from "@/lib/normalize";
import { applyCenterBranding } from "../lib";
import { AlNokhbaMark, BrandLockup } from "../shared";
import { Tour } from "../tour";
import { loadTourLocal, saveTourLocal, tourScopeKey } from "@/lib/tour-state";
import { HelpButton } from "../help";
import { TEACHER_TOUR } from "../help-content";

// ============================= API =============================

async function tapi<T = Record<string, unknown>>(
  path: string,
  opts: { method?: string; body?: unknown; silent?: boolean } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? "GET",
      headers: opts.body ? { "Content-Type": "application/json" } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
    });
  } catch {
    // الشبكة وقعت (نت مقطوع/سيرفر بيحمّل)، دي غلطة مؤقتة، مش خروج، بنوسمها status=0
    const err = new Error("مفيش اتصال بالسيرفر دلوقتي، جرب تاني.") as Error & { status?: number };
    err.status = 0;
    if (!opts.silent) toast.error(err.message);
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { error?: string }).error ?? "حصلت مشكلة مؤقتة، جرب مرة تانية.";
    if (!opts.silent) toast.error(msg);
    throw new Error(msg);
  }
  return data as T;
}

// ============================= Types =============================

type CenterInfo = {
  id: string; name: string; logo: string | null; slug: string;
  primaryColor: string; secondaryColor: string; accentColor: string | null;
  phone: string | null; whatsapp: string | null; slogan: string | null;
  /** النسخ المباعة: لوجو النخبة جنب لوجو السنتر بخط فاصل */
  coBrand?: boolean;
};

type TodaySession = {
  id: string;
  subject: string; groupName: string; gradeName: string;
  startTime: string; endTime: string; room: string | null;
  status: string;
  attendanceCount: number;
};

type NextLesson = {
  date: string; dayName: string; startTime: string; endTime: string;
  subject: string; groupName: string; room: string | null;
};

type HomeData = {
  teacher: { id: string; name: string; center: CenterInfo } | null;
  today: string;
  todaySessions: TodaySession[];
  todayScheduled: { subject: string; groupName: string; gradeName: string; startTime: string; endTime: string; room: string | null }[];
  nextLesson: NextLesson | null;
  stats: { groups: number; students: number };
  /** ميزات بورتال المدرس المفعّلة من مدير المركز — التابات بتظهر حسبها */
  capabilities?: { money: boolean; attendance: boolean };
};

type ScheduleData = {
  teacher: { name: string; center: CenterInfo } | null;
  today: string;
  week: {
    dow: number; dayName: string; isToday: boolean;
    lessons: {
      subject: string; groupName: string; gradeName: string;
      room: string | null; startTime: string; endTime: string; isPast: boolean; isNow: boolean;
      students: number;
    }[];
  }[];
  subjects: string[];
  empty: boolean;
};

type TabId = "home" | "schedule" | "message" | "money" | "attendance" | "notifs";

// ============================= Helpers =============================

// ============================= App =============================

export function TeacherPortalApp() {
  const [boot, setBoot] = useState<"loading" | "login" | "app" | "offline">("loading");
  const [home, setHome] = useState<HomeData | null>(null);
  const [tab, setTab] = useState<TabId>("home");
  const [refreshing, setRefreshing] = useState(false);

  // ===== الجولة التعليمية (أول دخول + استكمال + إعادة من زرار المساعدة) =====
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStart, setTourStart] = useState(0);
  const teacherId = home?.teacher?.id ?? "x";
  const tourScope = tourScopeKey("teacher", teacherId);
  useEffect(() => {
    const onStart = () => {
      const local = loadTourLocal(tourScope);
      setTourStart(local?.done ? 0 : Math.max(0, local?.step ?? 0));
      setTourOpen(true);
    };
    window.addEventListener("nk-start-tour", onStart);
    return () => window.removeEventListener("nk-start-tour", onStart);
  }, [tourScope]);
  const finishTour = () => {
    setTourOpen(false);
    saveTourLocal(tourScope, { done: true, v: 1 });
  };
  const skipTour = () => {
    setTourOpen(false);
    const step = loadTourLocal(tourScope)?.step ?? 0;
    saveTourLocal(tourScope, { step, snooze: true });
  };

  const refreshHome = useCallback(async () => {
    try {
      const d = await tapi<HomeData>("/api/teacher-portal", { silent: true });
      setHome(d);
      setBoot(d.teacher ? "app" : "login");
      if (d.teacher) applyCenterBranding(d.teacher.center ?? null); // هوية السنتر، كانت ناقصة خالص في بورتال المدرس
      // أول دخول للمدرس ده → افتح الجولة (أوكمّلها لو واقفة) بعد ما الشاشة تهدى
      if (d.teacher) {
        try {
          const scope = tourScopeKey("teacher", d.teacher.id);
          const local = loadTourLocal(scope);
          if (!local?.done && !local?.snooze) {
            const step = Math.max(0, local?.step ?? 0);
            setTimeout(() => { setTourStart(step); setTourOpen(true); }, 800);
          }
        } catch { /* ignore */ }
      }
    } catch (e) {
      // انقطاع نت لحظي ≠ تسجيل خروج، نعرض شاشة أوفلاين بدل شاشة الدخول
      setBoot((e as Error & { status?: number })?.status === 0 ? "offline" : "login");
    }
  }, []);

  useEffect(() => { void refreshHome(); }, [refreshHome]);

  if (boot === "loading") {
    return (
      <main data-scheme="light" className="min-h-screen grid place-items-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <BrandLockup kind="ar-horizontal" size={40} />
          <span className="w-7 h-7 rounded-full border-[3px] border-[var(--c-primary)] border-t-transparent animate-spin" />
        </div>
      </main>
    );
  }

  if (boot === "offline") {
    return (
      <main data-scheme="light" className="min-h-screen grid place-items-center bg-background p-6">
        <div className="nk-card rounded-3xl p-8 max-w-sm w-full text-center space-y-4">
          <BrandLockup kind="ar-horizontal" size={40} />
          <h1 className="text-lg font-extrabold nk-brand-text">النت واقع مؤقتًا</h1>
          <p className="text-sm text-muted-foreground font-semibold leading-relaxed">
            مش قدرنا نوصل للسيرفر دلوقتي، بياناتك محفوظة ولسه مسجّل داخل.
            اتصلك رجع؟ دوس «جرب تاني».
          </p>
          <button
            onClick={() => { if (typeof window !== "undefined") window.location.reload(); }}
            className="nk-btn-brand w-full h-12 rounded-xl font-extrabold flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-5 h-5" /> جرب تاني
          </button>
        </div>
      </main>
    );
  }

  if (boot === "login" || !home?.teacher) {
    return <TeacherLogin onSuccess={() => { setBoot("loading"); void refreshHome(); }} />;
  }

  const t = home.teacher;

  async function logout() {
    try { await tapi("/api/teacher-portal", { method: "POST", body: { action: "logout" }, silent: true }); } catch { /* ignore */ }
    window.location.href = "/teacher";
  }

  async function doRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    try { await refreshHome(); toast.success("تم التحديث."); } finally { setRefreshing(false); }
  }

  return (
    <div data-scheme="light" className="min-h-screen flex flex-col bg-background nk-safe-top">
      {/* ===== header ===== */}
      <header className="nk-glass-bar sticky top-0 z-40">
        <div className="mx-auto max-w-lg px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex items-center gap-1.5 shrink-0">
              {t.center.logo ? (

                <img src={t.center.logo} alt={t.center.name} className="w-9 h-9 rounded-xl object-cover border border-border bg-card" />
              ) : (
                <span className="w-9 h-9 rounded-xl bg-card border border-border grid place-items-center shrink-0 overflow-hidden" aria-hidden>
                  { }
                  <img src="/brand/alnokhba-mgmt-icon-tile.svg" alt="" className="w-full h-full object-contain p-[6%]" draggable={false} />
                </span>
              )}
              {/* النسخ المباعة: لوجو النخبة جنب لوجو السنتر وبينهم خط فاصل */}
              {t.center.coBrand && (
                <>
                  <span className="w-px h-6 bg-border" aria-hidden />
                  <img src="/brand/alnokhba-mgmt-icon-tile.svg" alt="AlNokhba" className="w-8 h-8 rounded-lg object-contain bg-card border border-border p-[5%]" draggable={false} />
                </>
              )}
            </span>
            <div className="min-w-0 leading-tight">
              <h1 className="font-extrabold text-sm truncate">{t.center.name}</h1>
              <p className="text-[10px] text-muted-foreground font-bold">بورتال المدرس</p>
            </div>
          </div>
          <button
            onClick={logout}
            aria-label="تسجيل الخروج"
            className="rounded-xl h-9 w-9 border border-border bg-card grid place-items-center text-muted-foreground"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* ===== content ===== */}
      <main className="flex-1 w-full mx-auto max-w-lg px-4 py-4 pb-28">
        <div key={tab} className="nk-anim-view">
          {tab === "home" && <TeacherHome data={home} onRefresh={doRefresh} refreshing={refreshing} />}
          {tab === "schedule" && <TeacherSchedule />}
          {tab === "message" && <TeacherMessages teacherName={t.name} />}
          {tab === "money" && <TeacherMoney teacherName={t.name} />}
          {tab === "attendance" && <TeacherAttendance teacherName={t.name} />}
          {/* بند ١١ (الجزء التاني): المدرس يشوف إشعاراته — بدل ما كانت بتتكتب ومحدش شايفها
              ب-٤ (٦): السحب من كوكي المدرس (/api/teacher-portal/notifications) — الراوت القديم
              كان بيرجع 401 لأنه بيعتمد على جلسة staff، والفشل صامت فالتاب كان فاضي دايمًا.
              لينك schedule بيفتح تاب «جدولي» جوه البورتال نفسه */}
          {tab === "notifs" && (
            <div className="space-y-2.5">
              {/* برومبت V2 بند ٤: المدرس يفعّل إشعارات النظام من بورتاله — الاشتراك بيرتبط بحسابه المربوط */}
              <PushNotifyCard compact />
              <StaffNotifsPanel
                compact
                endpoint="/api/teacher-portal/notifications"
                onNavigate={(link) => {
                  // أ-٥: قرار الرسالة بيفتح تاب «رسالة» في البورتال نفسه — لينك schedule بيفتح «جدولي»
                  if (link.startsWith("messages")) return setTab("message");
                  if (link === "schedule") return setTab("schedule");
                  return undefined;
                }}
              />
            </div>
          )}
        </div>
      </main>

      {/* ===== bottom nav — التابات الأساسية + الميزات المفعّلة من المدير ===== */}
      {(() => {
        const tabs: { id: TabId; label: string; icon: React.ReactNode }[] = [
          { id: "home", label: "الرئيسية", icon: <Home className="w-5 h-5" /> },
          { id: "schedule", label: "جدولي", icon: <CalendarDays className="w-5 h-5" /> },
          { id: "message", label: "رسالة", icon: <MessageSquareText className="w-5 h-5" /> },
          { id: "notifs", label: "تنبيهاتي", icon: <Bell className="w-5 h-5" /> },
        ];
        if (home.capabilities?.attendance) tabs.push({ id: "attendance", label: "الحضور", icon: <ClipboardCheck className="w-5 h-5" /> });
        if (home.capabilities?.money) tabs.push({ id: "money", label: "فلوسي", icon: <Wallet className="w-5 h-5" /> });
        const gridCols = tabs.length <= 3 ? "grid-cols-3" : tabs.length === 4 ? "grid-cols-4" : "grid-cols-5";
        return (
          <nav className="fixed bottom-0 inset-x-0 z-40 nk-portal-nav border-t" style={{ paddingBottom: "max(env(safe-area-inset-bottom), 4px)" }} aria-label="تنقل المدرس">
            <div className={cn("mx-auto max-w-lg grid h-16", gridCols)}>
              {tabs.map((n) => (
                <button
                  key={n.id}
                  onClick={() => setTab(n.id)}
                  className={cn(
                    "relative flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition",
                    tab === n.id ? "nk-brand-text" : "text-muted-foreground",
                  )}
                >
                  <span key={tab === n.id ? `${n.id}-on` : `${n.id}-off`} className={cn("grid place-items-center", tab === n.id && "nk-anim-tab")}>
                    {n.icon}
                  </span>
                  <span>{n.label}</span>
                </button>
              ))}
            </div>
          </nav>
        );
      })()}

      {/* الجولة — كانت متسطبة مبرمجياً ومش بتترندر أبداً (باج اتصلح) */}
      <Tour
        steps={TEACHER_TOUR}
        open={tourOpen}
        initialStep={tourStart}
        onStepChange={(i) => saveTourLocal(tourScope, { step: i })}
        onClose={skipTour}
        onFinish={finishTour}
        onNavigate={(v) => setTab(v as TabId)}
      />
    </div>
  );
}

// ============================= Login =============================

function TeacherLogin({ onSuccess }: { onSuccess: () => void }) {
  const [code, setCode] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const c = normalizeDigits(code).replace(/\D/g, "");
    const p = normalizeDigits(phone).replace(/\D/g, "");
    if (c.length !== 4) {
      toast.error("اكتب كود المدرس، 4 أرقام (من إدارة السنتر).");
      return;
    }
    if (p.length < 10) {
      toast.error("اكتب رقم الموبايل المتسجّل عند السنتر.");
      return;
    }
    setBusy(true);
    try {
      await tapi("/api/teacher-portal", { method: "POST", body: { action: "login", code: c, phone: p } });
      onSuccess();
    } catch {
      /* toast shown */
    } finally {
      setBusy(false);
    }
  }

  return (
    <main data-scheme="light" className="min-h-screen flex flex-col items-center justify-center p-4 relative overflow-hidden nk-safe-top">
      <div aria-hidden className="pointer-events-none absolute -top-24 -start-24 w-96 h-96 rounded-full opacity-[0.16] nk-brand-bg blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-32 -end-24 w-[28rem] h-[28rem] rounded-full opacity-[0.12] nk-brand-bg blur-3xl" />

      <div className="w-full max-w-sm z-10">
        <div className="flex flex-col items-center gap-3 mb-6 text-center">
          <BrandLockup kind="ar-stacked" size={52} />
          <div>
            <h1 className="text-2xl font-extrabold mt-1">بورتال المدرس</h1>
            <p className="text-sm text-muted-foreground mt-1">موبايلك + كودك، وبيتفتح على طول</p>
          </div>
        </div>

        <form onSubmit={submit} className="nk-glass rounded-3xl p-6 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="tphone" className="text-sm font-bold flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-muted-foreground" /> رقم الموبايل
            </label>
            <input
              id="tphone"
              dir="ltr"
              inputMode="numeric"
              className="flex h-12 w-full rounded-xl border border-input bg-card px-4 text-start font-semibold nk-num focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="01xxxxxxxxx"
              value={phone}
              autoComplete="off"
              onChange={(e) => setPhone(normalizeDigits(e.target.value).replace(/\D/g, "").slice(0, 13))}
              disabled={busy}
              autoFocus
            />
            <p className="text-[10px] font-bold text-muted-foreground">رقم الموبايل المتسجّل عند السنتر.</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="tcode" className="text-sm font-bold flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-muted-foreground" /> كود المدرس
            </label>
            <input
              id="tcode"
              dir="ltr"
              inputMode="numeric"
              maxLength={4}
              className="flex h-12 w-full rounded-xl border border-input bg-card px-4 text-center text-lg font-extrabold tracking-[0.3em] nk-num focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="0000"
              value={code}
              autoComplete="off"
              onChange={(e) => setCode(normalizeDigits(e.target.value).replace(/\D/g, "").slice(0, 4))}
              disabled={busy}
            />
            <p className="text-[10px] font-bold text-muted-foreground">4 أرقام، الإدارة بتديهولك.</p>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="nk-btn-brand w-full h-12 rounded-xl font-extrabold text-base flex items-center justify-center gap-2 shadow-lg transition active:scale-[0.99] disabled:opacity-60"
          >
            {busy ? <span className="w-5 h-5 rounded-full border-[3px] border-white/60 border-t-white animate-spin" /> : <LogIn className="w-5 h-5" />}
            {busy ? "جاري الدخول..." : "دخول"}
          </button>
        </form>

        <p className="text-center text-[11px] text-muted-foreground mt-5 flex items-center justify-center gap-1.5">
          <GraduationCap className="w-3.5 h-3.5" /> جوا بتشوف جدولك وعدد طلابك وتبعت رسالة للإدارة
        </p>
      </div>
    </main>
  );
}

// ============================= Home =============================

function TeacherHome({ data, onRefresh, refreshing }: { data: HomeData; onRefresh: () => void; refreshing: boolean }) {
  const t = data.teacher!;
  // الاسم كامل بعد شيل بادئة «أ.» أو «أ/» — الأول كنا بناخد أول كلمة فكان بيطلع «أهلاً يا أ/» لو الاسم مبدوء ببادئة
  const greetName = t.name.replace(/^(أ[./]|أستاذ[./]?)\s*/, "").trim() || t.name.trim() || "المدرس";
  const st = data.stats;
  const nl = data.nextLesson;

  return (
    <div className="space-y-4 nk-anim-stagger">
      {/* greeting */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-2xl font-extrabold">أهلاً يا <span className="nk-brand-text">{greetName}</span></h2>
          <p className="text-sm text-muted-foreground font-bold mt-0.5">بورتال المدرس، {t.center.name}</p>
          {/* بنود المالك 28/12 (بند ١٠): واتساب السنتر — بيختفي لو مفيش رقم */}
          {t.center.whatsapp && (
            <a
              href={`https://wa.me/${(() => { let p = String(t.center.whatsapp).replace(/\D/g, ""); if (p.startsWith("0")) p = "20" + p.slice(1); return p; })()}?text=${encodeURIComponent(`مساعدة من مدرس — ${t.name}`)}`}
              target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-1 mt-1 text-[11px] font-bold text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              واتساب السنتر: <span dir="ltr">{t.center.whatsapp}</span>
            </a>
          )}
        </div>
        <button
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="تحديث"
          className="shrink-0 w-10 h-10 rounded-xl grid place-items-center border border-border bg-white/80 text-muted-foreground hover:text-foreground transition active:scale-90 disabled:opacity-60"
        >
          <RefreshCw className={cn("w-4.5 h-4.5", refreshing && "animate-spin")} />
        </button>
      </div>

      {/* stats، عدد المجموعات والطلاب */}
      <section className="grid grid-cols-2 gap-3">
        <div className="nk-card rounded-2xl p-4">
          <div className="flex items-center gap-2 text-muted-foreground mb-1">
            <GraduationCap className="w-4 h-4" />
            <span className="text-[11px] font-extrabold">مجموعاتي</span>
          </div>
          <p className="nk-num font-extrabold text-xl">{st.groups}</p>
        </div>
        <div className="nk-card rounded-2xl p-4">
          <div className="flex items-center gap-2 text-muted-foreground mb-1">
            <Users className="w-4 h-4" />
            <span className="text-[11px] font-extrabold">طلابي</span>
          </div>
          <p className="nk-num font-extrabold text-xl">{st.students}</p>
        </div>
      </section>

      {/* §9 إسناد طالب لمجموعة — المدرس يجهز العضوية قبل الحصة */}
      <AssignStudentCard />

      {/* الجلسات الخاصة — تسجيل عدد الحضور الكلي فقط (مفيش أسماء ولا طلاب فرديين) */}
      <PrivateSessionCard />

      {/* أقرب حصة */}
      {nl && (
        <section className="nk-card nk-anim-lift rounded-2xl p-4">
          <h3 className="text-xs font-extrabold text-muted-foreground mb-2">أقرب حصة</h3>
          <div className="flex items-center justify-between gap-2">
            <span className="font-extrabold text-lg">{nl.subject}، {nl.groupName}</span>
            <span className="text-[11px] font-extrabold rounded-full px-2.5 py-1 bg-muted text-muted-foreground">
              {nl.dayName}
            </span>
          </div>
          <p className="text-sm text-muted-foreground font-bold mt-1 flex items-center gap-1.5 flex-wrap">
            <Clock className="w-3.5 h-3.5" />
            {formatDateAR(nl.date)} · {formatTime12(nl.startTime)}، {formatTime12(nl.endTime)}
            {nl.room && (
              <>
                <MapPin className="w-3.5 h-3.5 ms-1" />
                {nl.room}
              </>
            )}
          </p>
        </section>
      )}

      {/* حصص النهاردة */}
      <section className="space-y-2">
        <h3 className="text-xs font-extrabold text-muted-foreground px-1">حصص النهاردة</h3>
        {data.todaySessions.length === 0 && data.todayScheduled.length === 0 ? (
          <div className="nk-card rounded-2xl p-6 text-center">
            <p className="text-sm font-bold text-muted-foreground">مفيش حصص النهاردة، استمتع بيومك 🌤️</p>
          </div>
        ) : (
          <>
            {data.todaySessions.map((s) => (
              <div key={s.id} className="nk-card rounded-2xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold">{s.subject}، {s.groupName}</span>
                  {s.status === "OPEN" ? (
                    <span className="text-[11px] font-extrabold rounded-full px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200">
                      شغالة دلوقتي
                    </span>
                  ) : s.status === "CLOSED" ? (
                    <span className="text-[11px] font-extrabold rounded-full px-2.5 py-1 bg-muted text-muted-foreground flex items-center gap-1">
                      <BadgeCheck className="w-3.5 h-3.5" /> خلصت
                    </span>
                  ) : (
                    <span className="text-[11px] font-extrabold rounded-full px-2.5 py-1 bg-rose-50 text-rose-700 border border-rose-200">
                      ملغاة
                    </span>
                  )}
                </div>
                <p className="text-sm text-muted-foreground font-bold mt-1 flex items-center gap-1.5 flex-wrap">
                  <Clock className="w-3.5 h-3.5" />
                  {formatTime12(s.startTime)}، {formatTime12(s.endTime)}
                  {s.room && (
                    <>
                      <MapPin className="w-3.5 h-3.5 ms-1" />
                      {s.room}
                    </>
                  )}
                  {s.gradeName && <span className="text-[10px] bg-muted rounded-full px-2 py-0.5">{s.gradeName}</span>}
                </p>
                {s.status === "CLOSED" && (
                  <p className="text-xs font-bold text-emerald-700 mt-1.5">
                    حضر {s.attendanceCount} طالب
                  </p>
                )}
              </div>
            ))}
            {data.todayScheduled.map((s, i) => (
              <div key={`sch-${i}`} className="nk-card rounded-2xl p-4 border-dashed">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold">{s.subject}، {s.groupName}</span>
                  <span className="text-[11px] font-extrabold rounded-full px-2.5 py-1 bg-amber-50 text-amber-700 border border-amber-200">
                    مجدولة
                  </span>
                </div>
                <p className="text-sm text-muted-foreground font-bold mt-1 flex items-center gap-1.5 flex-wrap">
                  <Clock className="w-3.5 h-3.5" />
                  {formatTime12(s.startTime)}، {formatTime12(s.endTime)}
                  {s.room && (
                    <>
                      <MapPin className="w-3.5 h-3.5 ms-1" />
                      {s.room}
                    </>
                  )}
                  {s.gradeName && <span className="text-[10px] bg-muted rounded-full px-2 py-0.5">{s.gradeName}</span>}
                </p>
              </div>
            ))}
          </>
        )}
      </section>
    </div>
  );
}

// ============================= Schedule =============================

function TeacherSchedule() {
  const [data, setData] = useState<ScheduleData | null>(null);

  useEffect(() => {
    tapi<ScheduleData>("/api/teacher-portal/schedule", { silent: true }).then(setData).catch(() => {});
  }, []);

  if (!data || !data.teacher) return <LoadingBlock />;
  if (data.empty) {
    return (
      <div className="nk-card rounded-2xl p-8 text-center">
        <CalendarDays className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
        <p className="font-extrabold">مفيش جدول لسه</p>
        <p className="text-sm text-muted-foreground font-bold mt-1">لما الإدارة تضيف مجموعاتك في الجدول هتشوفها هنا.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-lg font-extrabold">جدولي الأسبوعي</h2>
        <span className="text-[11px] font-bold text-muted-foreground">{data.subjects.length} مواد</span>
      </div>
      {data.week.map((d) => (
        <div key={d.dow} className={cn("rounded-2xl border p-4", d.isToday ? "nk-portal-card bg-card" : "nk-card")}>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-extrabold">{d.dayName}</h3>
            {d.isToday && (
              <span className="text-[10px] font-extrabold rounded-full px-2.5 py-0.5 nk-brand-bg text-white">النهاردة</span>
            )}
          </div>
          {d.lessons.length === 0 ? (
            <p className="text-xs font-bold text-muted-foreground py-1">مفيش حصص</p>
          ) : (
            <div className="space-y-2">
              {d.lessons.map((l, i) => (
                <div key={i} className={cn(
                  "flex items-center gap-3 rounded-xl bg-muted/40 px-3 py-2.5",
                  l.isPast && "opacity-50",
                )}>
                  <span className="text-[11px] font-extrabold text-muted-foreground nk-num shrink-0 text-center leading-tight">
                    {formatTime12(l.startTime).replace(" ", "")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-sm font-extrabold truncate", l.isNow && "nk-brand-text")}>
                      {l.subject}، {l.groupName}
                    </span>
                    <span className="block text-[10px] font-bold text-muted-foreground">
                      {l.gradeName}{l.room ? ` · ${l.room}` : ""} · {formatTime12(l.startTime)}، {formatTime12(l.endTime)}
                    </span>
                  </span>
                  <span className="text-[10px] font-extrabold rounded-full px-2 py-0.5 bg-muted text-muted-foreground shrink-0 nk-num">
                    {l.students} طالب
                  </span>
                  {l.isNow && (
                    <span className="text-[10px] font-extrabold rounded-full px-2 py-0.5 nk-brand-bg text-white shrink-0">شغالة</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ============================= رسايل — لأولياء الأمور (بموافقة الإدارة) + للإدارة =============================

const TM_STATUS: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
  PENDING: { label: "بانتظار موافقة الإدارة", cls: "bg-amber-50 border-amber-200 text-amber-700", icon: <Hourglass className="w-3 h-3" /> },
  APPROVING: { label: "جاري الاعتماد", cls: "bg-muted text-muted-foreground", icon: <Loader2 className="w-3 h-3 animate-spin" /> },
  APPROVED: { label: "معتمدة — بتنرسل", cls: "bg-sky-50 border-sky-200 text-sky-700", icon: <Send className="w-3 h-3" /> },
  DELIVERED: { label: "اتسلمت", cls: "bg-emerald-50 border-emerald-200 text-emerald-700", icon: <CheckCheck className="w-3 h-3" /> },
  PARTIAL: { label: "اتسلمت لجزء من المستلمين", cls: "bg-emerald-50 border-emerald-200 text-emerald-700", icon: <CheckCheck className="w-3 h-3" /> },
  FAILED: { label: "فشل الإرسال", cls: "bg-rose-50 border-rose-200 text-rose-700", icon: <XCircle className="w-3 h-3" /> },
  REJECTED: { label: "مرفوضة", cls: "bg-rose-50 border-rose-200 text-rose-700", icon: <XCircle className="w-3 h-3" /> },
};

type MyGroup = { id: string; name: string; subject: string; gradeName: string; students: { id: string; name: string; code: string }[] };
type MyMessage = {
  id: string; number: string; status: string; text: string;
  recipientCount: number; deliveredCount: number; requestedAt: string;
  reviewNote: string | null; target: string;
};

function TeacherMessages({ teacherName }: { teacherName: string }) {
  const [section, setSection] = useState<"parents" | "staff">("parents");
  return (
    <div className="space-y-3 nk-anim-view">
      <div>
        <h2 className="text-lg font-extrabold px-1">رسايل</h2>
        <p className="text-[11px] font-bold text-muted-foreground px-1 mt-0.5">
          رسايل لأولياء الأمور بتعدي من موافقة الإدارة الأول، ورسايل الإدارة بتوصلها فورًا.
        </p>
      </div>
      <div className="flex gap-2 p-1.5 rounded-2xl border border-border bg-card w-fit max-w-full overflow-x-auto">
        {([
          { id: "parents", label: "لأولياء الأمور", icon: <Users2 className="w-4 h-4" /> },
          { id: "staff", label: "للإدارة", icon: <MessageSquareText className="w-4 h-4" /> },
        ] as const).map((c) => (
          <button
            key={c.id}
            onClick={() => setSection(c.id)}
            className={cn(
              "rounded-xl px-4 py-2.5 text-xs font-extrabold whitespace-nowrap transition active:scale-[0.98]",
              section === c.id ? "nk-brand-bg text-white shadow" : "text-muted-foreground hover:bg-muted",
            )}
          >
            <span className="me-1 inline-flex">{c.icon}</span>{c.label}
          </button>
        ))}
      </div>
      {section === "parents" ? <ParentsMessages teacherName={teacherName} /> : <StaffMessage teacherName={teacherName} />}
    </div>
  );
}

/** رسالة لأولياء الأمور — بتتعمل PENDING والمدير هو اللي بيعتمد/يرفض */
function ParentsMessages({ teacherName }: { teacherName: string }) {
  const [groups, setGroups] = useState<MyGroup[] | null>(null);
  const [targetType, setTargetType] = useState<"group" | "student">("group");
  const [groupId, setGroupId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<MyMessage[] | null>(null);

  const loadMine = useCallback(async () => {
    try {
      const r = await tapi<{ messages: MyMessage[] }>("/api/teacher-portal/message-students", { silent: true });
      setMessages(r.messages);
    } catch { /* silent */ }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const r = await tapi<{ groups: MyGroup[] }>("/api/teacher-portal/students", { silent: true });
        setGroups(r.groups);
        if (r.groups[0]) setGroupId(r.groups[0].id);
      } catch { /* silent */ }
      void loadMine();
    })();
  }, [loadMine]);

  const selected = groups?.find((g) => g.id === groupId);

  async function send() {
    const t = text.trim();
    if (t.length < 3) { toast.error("اكتب نص الرسالة الأول (3 حروف على الأقل)."); return; }
    if (!groupId) { toast.error("اختار المجموعة الأول."); return; }
    if (targetType === "student" && !studentId) { toast.error("اختار الطالب."); return; }
    setBusy(true);
    try {
      const r = await tapi<{ message: { number: string } }>("/api/teacher-portal/message-students", {
        method: "POST",
        body: { targetType, groupId, studentId: targetType === "student" ? studentId : undefined, text: t },
      });
      toast.success(`الرسالة ${r.message.number} بعتت للموافقة — الإدارة هتراجعها قبل الإرسال.`);
      setText("");
      setStudentId("");
      void loadMine();
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      <section className="nk-card rounded-2xl p-4 space-y-3">
        <div className="flex gap-2 p-1 rounded-xl border border-border bg-muted/50 w-fit">
          {([
            { id: "group", label: "المجموعة كلها" },
            { id: "student", label: "طالب واحد" },
          ] as const).map((c) => (
            <button key={c.id} onClick={() => setTargetType(c.id)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-[11px] font-extrabold transition",
                targetType === c.id ? "nk-brand-bg text-white" : "text-muted-foreground hover:bg-muted",
              )}>
              {c.label}
            </button>
          ))}
        </div>

        {groups === null ? (
          <LoadingBlock />
        ) : groups.length === 0 ? (
          <p className="text-xs font-bold text-muted-foreground">مفيش مجموعات مخصصة ليك — كلّم الإدارة.</p>
        ) : (
          <>
            <label className="block space-y-1">
              <span className="text-[11px] font-extrabold text-muted-foreground">المجموعة</span>
              <select value={groupId} onChange={(e) => { setGroupId(e.target.value); setStudentId(""); }}
                className="w-full h-11 rounded-xl border border-border bg-card px-3 text-sm font-semibold">
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}{g.subject ? ` — ${g.subject}` : ""} ({g.students.length} طالب)</option>
                ))}
              </select>
            </label>
            {targetType === "student" && (
              <label className="block space-y-1">
                <span className="text-[11px] font-extrabold text-muted-foreground">الطالب</span>
                <select value={studentId} onChange={(e) => setStudentId(e.target.value)}
                  className="w-full h-11 rounded-xl border border-border bg-card px-3 text-sm font-semibold">
                  <option value="">اختار الطالب...</option>
                  {(selected?.students ?? []).map((st) => (
                    <option key={st.id} value={st.id}>{st.name} (كود {st.code})</option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        <textarea
          className="w-full min-h-[120px] rounded-xl border border-border bg-card px-3.5 py-3 text-sm font-semibold resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="اكتب رسالتك لأولياء الأمور... (مثال: الحصة بتاعة بكرة معداة ساعة)"
          value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} disabled={busy}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold text-muted-foreground nk-num">{text.length}/1000</span>
          <button onClick={send} disabled={busy || text.trim().length < 3 || !groupId}
            className="nk-btn-brand h-11 rounded-xl font-extrabold px-6 flex items-center justify-center gap-2 shadow active:scale-[0.99] disabled:opacity-50">
            {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <Send className="w-4.5 h-4.5" />}
            {busy ? "جاري الإرسال..." : "إرسال للموافقة"}
          </button>
        </div>
        <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
          الرسالة بتفضل في طابور الموافقات — الإدارة (المدير) بس هو اللي بيقدر يبعتها، ومفيش رقم موبايل بيظهر ليك.
        </p>
      </section>

      {messages !== null && messages.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-extrabold text-muted-foreground px-1">رسايلي وحالتها</h3>
          {messages.map((m) => {
            const st = TM_STATUS[m.status] ?? TM_STATUS.PENDING;
            return (
              <div key={m.id} className="nk-card rounded-2xl p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-bold text-muted-foreground nk-num">{m.number}</span>
                  <span className={cn("text-[10px] font-extrabold rounded-full border px-2.5 py-1 inline-flex items-center gap-1", st.cls)}>
                    {st.icon}{st.label}
                  </span>
                  <span className="ms-auto text-[10px] font-bold text-muted-foreground">{m.target}</span>
                </div>
                <p className="text-xs font-semibold whitespace-pre-wrap">{m.text}</p>
                {m.status === "REJECTED" && m.reviewNote && (
                  <p className="text-[11px] font-bold text-rose-600">سبب الرفض: {m.reviewNote}</p>
                )}
                {m.recipientCount > 0 && m.status !== "REJECTED" && (
                  <p className="text-[10px] font-bold text-muted-foreground">
                    {m.recipientCount} مستلم{m.deliveredCount > 0 ? ` — اترسل لـ ${m.deliveredCount}` : ""}
                  </p>
                )}
              </div>
            );
          })}
        </section>
      )}
      <p className="text-[10px] font-bold text-muted-foreground text-center px-4 leading-relaxed">
        من {teacherName} — قناة الرسايل للطلاب من الإدارة بس، الطالب مش بيبعت رسايل للمدرسين.
      </p>
    </div>
  );
}

/** رسالة للإدارة — زي ما كانت: بتوصل المدير والاستقبال فورًا */
function StaffMessage({ teacherName }: { teacherName: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentCount, setSentCount] = useState(0);

  async function send() {
    const t = text.trim();
    if (t.length < 3) {
      toast.error("اكتب الرسالة الأول (3 حروف على الأقل).");
      return;
    }
    setBusy(true);
    try {
      await tapi("/api/teacher-portal/message", { method: "POST", body: { text: t } });
      toast.success("وصلت الرسالة للإدارة ✅");
      setText("");
      setSentCount((n) => n + 1);
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      <section className="nk-card rounded-2xl p-4 space-y-3">
        <textarea
          className="w-full min-h-[140px] rounded-xl border border-border bg-card px-3.5 py-3 text-sm font-semibold resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="اكتب رسالتك للإدارة هنا... (مثال: محتاج تأجيل حصة المجموعة A)"
          value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} disabled={busy}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold text-muted-foreground nk-num">{text.length}/1000</span>
          <button
            onClick={send}
            disabled={busy || text.trim().length < 3}
            className="nk-btn-brand h-11 rounded-xl font-extrabold px-6 flex items-center justify-center gap-2 shadow active:scale-[0.99] disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <Send className="w-4.5 h-4.5" />}
            {busy ? "جاري الإرسال..." : "إرسال الرسالة"}
          </button>
        </div>
      </section>
      {sentCount > 0 && (
        <p className="text-[11px] font-bold text-emerald-700 text-center">
          بعت {sentCount} رسالة النهاردة، الإدارة هترد عليك لو في رد.
        </p>
      )}
      <p className="text-[10px] font-bold text-muted-foreground text-center px-4 leading-relaxed">
        من {teacherName} — الرسالة بتوصل للمدير والاستقبال فورًا مع إشعار.
      </p>
    </div>
  );
}

// ============================= الجلسة الخاصة — تسجيل عدد الحضور الكلي =============================

type ActivePrivate = {
  id: string; date: string; startTime: string; endTime: string | null;
  room: string | null; attendanceCount: number | null; countUpdatedAt: string | null;
};

// §9: إسناد طالب لمجموعة من مجموعاتي — بالكود، بضغطة واحدة، والتحقق سيرفري
function AssignStudentCard() {
  const [groups, setGroups] = useState<{ id: string; name: string; subject: string }[] | null>(null);
  const [groupId, setGroupId] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await tapi<{ groups: { id: string; name: string; subject: string }[] }>("/api/teacher-portal/students", { silent: true });
      setGroups(d.groups);
      if (d.groups.length > 0) setGroupId((g) => g || d.groups[0].id);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function assign(action: "add-group" | "remove-group") {
    if (!groupId || !code.trim()) return;
    setBusy(true);
    try {
      const r = await tapi<{ ok: boolean; group: string; student: string }>("/api/teacher-portal/students", {
        method: "POST",
        body: { action, groupId, studentCode: code.trim() },
      });
      toast.success(action === "add-group"
        ? `${r.student} اتسجل في مجموعة ${r.group} — هيظهر في كشف الحضور تلقائيًا ✅`
        : `${r.student} اتشال من مجموعة ${r.group}`);
      setCode("");
    } catch { /* toast في tapi */ } finally { setBusy(false); }
  }

  return (
    <section className="nk-card rounded-2xl p-4 space-y-2.5">
      <div className="flex items-center gap-2">
        <UserPlus className="w-4 h-4 text-muted-foreground" />
        <h3 className="text-xs font-extrabold text-muted-foreground">إسناد طالب لمجموعة من مجموعاتك — بالكود</h3>
      </div>
      {groups === null ? (
        <LoadingBlock />
      ) : groups.length === 0 ? (
        <p className="text-xs font-bold text-muted-foreground">مفيش مجموعات ليك — كلّم الإدارة الأول.</p>
      ) : (
        <>
          <select value={groupId} onChange={(e) => setGroupId(e.target.value)}
            className="w-full h-11 rounded-xl border border-border bg-card px-3 text-sm font-semibold">
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}{g.subject ? ` — ${g.subject}` : ""}</option>)}
          </select>
          <input dir="ltr" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)}
            placeholder="كود الطالب (5 أرقام) — مثال: 20015" maxLength={5}
            className="w-full h-11 rounded-xl border border-border bg-card px-3 text-sm font-bold" />
          <div className="flex gap-2">
            <button onClick={() => void assign("add-group")} disabled={busy || code.trim().length < 5}
              className="flex-1 nk-btn-brand h-10 rounded-xl font-extrabold text-xs disabled:opacity-50 active:scale-[0.99] transition">
              {busy ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : "إضافة للمجموعة"}
            </button>
            <button onClick={() => void assign("remove-group")} disabled={busy || code.trim().length < 5}
              className="rounded-xl border-2 border-border px-4 h-10 font-extrabold text-xs hover:bg-muted disabled:opacity-50">
              شيل
            </button>
          </div>
          <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
            الطالب المسجل مقدمًا = حضوره بيتعرف تلقائيًا لما يمسح كارته، ومجموعته بتظهر في جدوله وحصصه.
          </p>
        </>
      )}
    </section>
  );
}

function PrivateSessionCard() {  const [sessions, setSessions] = useState<ActivePrivate[] | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await tapi<{ sessions: ActivePrivate[] }>("/api/teacher-portal/private-session", { silent: true });
      setSessions(r.sessions);
      setCounts(Object.fromEntries(r.sessions.map((s) => [s.id, s.attendanceCount === null ? "" : String(s.attendanceCount)])));
    } catch { setSessions([]); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (sessions === null || sessions.length === 0) return null;

  async function saveCount(s: ActivePrivate) {
    const raw = (counts[s.id] ?? "").trim();
    const n = Number(normalizeDigits(raw));
    if (!raw || !Number.isFinite(n) || n < 0 || n > 500) {
      toast.error("اكتب عدد الحضور — رقم من 0 لـ 500.");
      return;
    }
    setBusy(s.id);
    try {
      await tapi("/api/teacher-portal/private-session", { method: "PATCH", body: { sessionId: s.id, attendanceCount: n } });
      toast.success("عدد الحضور اتسجل ✅");
      void load();
    } catch { /* toast shown */ } finally { setBusy(null); }
  }

  return (
    <section className="space-y-2">
      {sessions.map((s) => (
        <div key={s.id} className="nk-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-extrabold rounded-full px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1">
              <DoorClosed className="w-3 h-3" /> جلسة خاصة شغالة
            </span>
            {s.room && <span className="text-[11px] font-bold text-muted-foreground">قاعة {s.room}</span>}
            <span className="text-[11px] font-bold text-muted-foreground ms-auto">{formatDateAR(s.date)} · {formatTime12(s.startTime)}</span>
          </div>
          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
            سجّل عدد الحضور الكلي بس — ممنوع تسجيل أسماء أو طلاب فرديين في الجلسات الخاصة.
          </p>
          <div className="flex items-center gap-2">
            <input
              inputMode="numeric" placeholder="عدد الحضور" value={counts[s.id] ?? ""}
              onChange={(e) => setCounts((c) => ({ ...c, [s.id]: e.target.value }))}
              className="flex-1 h-11 rounded-xl border border-border bg-card px-3 text-sm font-extrabold text-center nk-num"
            />
            <button onClick={() => saveCount(s)} disabled={busy === s.id}
              className="nk-btn-brand h-11 rounded-xl font-extrabold px-5 flex items-center justify-center gap-2 shadow active:scale-[0.99] disabled:opacity-50">
              {busy === s.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCheck className="w-4 h-4" />} تسجيل
            </button>
          </div>
          {s.attendanceCount !== null && (
            <p className="text-[10px] font-bold text-emerald-700 nk-num">مسجل حاليًا: {s.attendanceCount} حاضر</p>
          )}
        </div>
      ))}
    </section>
  );
}

// ============================= Loading =============================
// ============================= Loading =============================

function LoadingBlock() {
  return (
    <div className="space-y-3" aria-busy="true">
      <div className="nk-anim-shimmer h-24 rounded-2xl" />
      <div className="nk-anim-shimmer h-16 rounded-2xl" />
      <div className="nk-anim-shimmer h-16 rounded-2xl" />
    </div>
  );
}

// ============================= فلوسي (ميزة المدير) =============================
// قراءة فقط — رصيد ومستحقات وآخر حركات التسوية بتاعة المدرس نفسه. السيرفر هو اللي
// بيحسب كل حاجة من الليدجر، والميزة بتتقفل/بتتفتح من إعدادات المركز.

type MoneyData = {
  teacher: { name: string } | null;
  stats: { balance: number; totalEarned: number; totalPaid: number; thisMonthEarned: number };
  settlements: { id: string; type: string; amount: number; date: string; note: string | null; sessionDate: string | null; sessionTime: string | null }[];
  groups: { id: string; name: string; subject: string; price: number; teacherPercent: number }[];
};

function egp(pi: number): string {
  return `${(pi / 100).toLocaleString("en-EG", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج`;
}

function TeacherMoney({ teacherName }: { teacherName: string }) {
  const [data, setData] = useState<MoneyData | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    tapi<MoneyData>("/api/teacher-portal/money", { silent: true })
      .then(setData)
      .catch(() => setErr(true));
  }, []);

  if (err) {
    return (
      <div className="nk-card rounded-2xl p-6 text-center text-sm font-bold text-muted-foreground">
        مش قدرنا نجيب مستحقاتك دلوقتي — اسحب لتحديث أو جرب بعدين.
      </div>
    );
  }
  if (!data) return <LoadingBlock />;

  const stats = [
    { label: "الرصيد الحالي", value: data.stats.balance, accent: data.stats.balance >= 0 },
    { label: "مستحقات الشهر", value: data.stats.thisMonthEarned, accent: true },
    { label: "إجمالي المستحق", value: data.stats.totalEarned, accent: true },
    { label: "المصروف لك", value: data.stats.totalPaid, accent: false },
  ];

  return (
    <div className="space-y-3">
      <h2 className="font-extrabold text-lg">فلوسي — {teacherName}</h2>

      <div className="grid grid-cols-2 gap-2">
        {stats.map((s) => (
          <div key={s.label} className={cn("nk-card rounded-2xl p-3.5", s.accent ? "text-emerald-700" : "text-muted-foreground")}>
            <p className="text-[11px] font-bold text-muted-foreground">{s.label}</p>
            <p className={cn("text-xl font-black nk-num mt-0.5", s.accent && "text-emerald-700")}>{egp(s.value)}</p>
          </div>
        ))}
      </div>

      <div className="nk-card rounded-2xl p-4">
        <h3 className="font-extrabold text-sm flex items-center gap-1.5"><TrendingUp className="w-4 h-4 nk-brand-text" /> نسبتك في المجموعات</h3>
        <div className="mt-2 space-y-1.5">
          {data.groups.length === 0 && <p className="text-xs font-bold text-muted-foreground">مفيش مجموعات ليك لسه.</p>}
          {data.groups.map((g) => (
            <div key={g.id} className="flex items-center justify-between gap-2 text-xs font-bold">
              <span className="truncate">{g.subject} — مجموعة {g.name}</span>
              <span className="text-muted-foreground shrink-0 nk-num">{egp(g.price)} × {g.teacherPercent}% = <b className="text-foreground nk-num">{egp(Math.round((g.price * g.teacherPercent) / 100))}</b> للحصة</span>
            </div>
          ))}
        </div>
        <p className="text-[10px] font-bold text-muted-foreground mt-2 leading-relaxed">
          الحسابات من سجل السنتر — لو في اختلاف كلّم الاستقبال أو المدير.
        </p>
      </div>

      <div className="nk-card rounded-2xl p-4">
        <h3 className="font-extrabold text-sm">آخر الحركات</h3>
        <ul className="mt-2 divide-y">
          {data.settlements.length === 0 && <li className="py-2 text-xs font-bold text-muted-foreground">مفيش حركات لسه.</li>}
          {data.settlements.slice(0, 30).map((s) => (
            <li key={s.id} className="py-2 flex items-center justify-between gap-2 text-xs font-bold">
              <span className="min-w-0">
                <span className={cn(s.type === "EARNED" ? "text-emerald-700" : "text-rose-700")}>{s.type === "EARNED" ? "مستحق" : "تسوية"}</span>
                {" · "}{s.sessionDate ?? s.date}
                {s.sessionTime && <span className="text-muted-foreground nk-num"> {s.sessionTime}</span>}
                {s.note && <span className="block text-[10px] text-muted-foreground truncate">{s.note}</span>}
              </span>
              <b className={cn("nk-num shrink-0", s.type === "EARNED" ? "text-emerald-700" : "text-rose-700")}>{egp(s.amount)}</b>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ============================= الحضور (ميزة المدير) =============================
// المدرس بيحضّر طلاب مجموعاته من بورتفاله — الحصة بتتفتح لوحدها لو لسه مقفولة،
// ومفيش أي تحميل/تحصيل فلوس من هنا (الفلوس للاستقبال).

type AttPick = {
  today: string;
  sessions: { id: string; startTime: string; endTime: string; status: string; subject: string; groupName: string; room: string | null }[];
  slots: { id: string; startTime: string; endTime: string; subject: string; groupName: string; room: string | null }[];
};

type AttRoster = {
  session: { id: string; date: string; startTime: string; endTime: string; status: string; subject: string; groupName: string; room: string | null };
  roster: { studentId: string; name: string; code: string; attId: string | null; status: string | null; checkInAt: string | null }[];
};

const MARKS: { id: string; label: string; icon: React.ReactNode; cls: string }[] = [
  { id: "PRESENT", label: "حاضر", icon: <CheckCircle2 className="w-3.5 h-3.5" />, cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  { id: "LATE", label: "متأخر", icon: <Hourglass className="w-3.5 h-3.5" />, cls: "bg-amber-50 text-amber-700 border-amber-200" },
  { id: "EXCUSED", label: "بعذر", icon: <CircleMinus className="w-3.5 h-3.5" />, cls: "bg-sky-50 text-sky-700 border-sky-200" },
  { id: "ABSENT", label: "غائب", icon: <XCircle className="w-3.5 h-3.5" />, cls: "bg-rose-50 text-rose-700 border-rose-200" },
];

function TeacherAttendance({ teacherName }: { teacherName: string }) {
  const [pick, setPick] = useState<AttPick | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [roster, setRoster] = useState<AttRoster | null>(null);
  const [busyStu, setBusyStu] = useState<string | null>(null);
  const [err, setErr] = useState(false);

  const loadPick = useCallback(async () => {
    try {
      const d = await tapi<AttPick>("/api/teacher-portal/attendance", { silent: true });
      setPick(d);
      setErr(false);
      // حصة واحدة بس؟ افتحها على طول
      if (d.sessions.length === 1) setSessionId(d.sessions[0].id);
      else if (d.sessions.length === 0 && d.slots.length === 1) setSessionId(`slot:${d.slots[0].id}`);
      else setSessionId(null);
    } catch { setErr(true); }
  }, []);

  useEffect(() => { void loadPick(); }, [loadPick]);

  // roster: sessionId عادي أو slot:ID (خانة لسه مفتوحتش — العرض بيجيب كشف المجموعة من الحصة لو موجودة)
  useEffect(() => {
    if (!sessionId) { setRoster(null); return; }
    const sid = sessionId.startsWith("slot:") ? sessionId.slice(5) : sessionId;
    tapi<AttRoster>(`/api/teacher-portal/attendance?sessionId=${sid}`, { silent: true })
      .then(setRoster)
      .catch(() => setRoster(null));
  }, [sessionId]);

  async function mark(studentId: string, status: string) {
    if (!sessionId || busyStu) return;
    setBusyStu(studentId);
    try {
      const body = sessionId.startsWith("slot:")
        ? { slotId: sessionId.slice(5), studentId, status }
        : { sessionId, studentId, status };
      await tapi("/api/teacher-portal/attendance", { method: "POST", body });
      const sid = sessionId.startsWith("slot:") ? sessionId.slice(5) : sessionId;
      const r = await tapi<AttRoster>(`/api/teacher-portal/attendance?sessionId=${sid}`, { silent: true });
      setRoster(r);
      if (sessionId.startsWith("slot:")) {
        setSessionId(r.session.id); // الحصة اتفتحت — كمّل بالـsession الحقيقي
        void loadPick();
      }
    } catch { /* توست */ } finally { setBusyStu(null); }
  }

  if (err) {
    return (
      <div className="space-y-3">
        <h2 className="font-extrabold text-lg">تحضير النهاردة</h2>
        <div className="nk-card rounded-2xl p-6 text-center text-sm font-bold text-muted-foreground">
          مش قدرنا نجيب حصصك دلوقتي — <button onClick={() => void loadPick()} className="nk-brand-text underline">جرب تاني</button>.
        </div>
      </div>
    );
  }
  if (!pick) return <LoadingBlock />;

  const counts = roster
    ? MARKS.map((m) => ({ ...m, n: roster.roster.filter((r) => r.status === m.id).length }))
    : [];

  return (
    <div className="space-y-3">
      <h2 className="font-extrabold text-lg">تحضير النهاردة — {teacherName}</h2>

      {!sessionId && (
        <div className="space-y-2">
          {pick.sessions.length === 0 && pick.slots.length === 0 && (
            <div className="nk-card rounded-2xl p-6 text-center text-sm font-bold text-muted-foreground">
              مفيش حصص ليك النهاردة — استنى حصتك الجاية أو راجع «جدولي».
            </div>
          )}
          {pick.sessions.length + pick.slots.length > 1 && (
            <>
              <p className="text-xs font-bold text-muted-foreground">اختار الحصة:</p>
              {[...pick.sessions.map((s) => ({ ...s, slotId: null as string | null })),
                ...pick.slots.map((s) => ({ ...s, id: "", slotId: s.id, status: "SCHEDULED" }))].map((s, i) => (
                <button key={`${s.id || s.slotId}-${i}`} onClick={() => setSessionId(s.id || `slot:${s.slotId}`)}
                  className="nk-card rounded-2xl p-3.5 w-full text-start hover:bg-muted/40 transition">
                  <div className="flex items-center justify-between gap-2">
                    <b className="text-sm">{s.subject} — مجموعة {s.groupName}</b>
                    <span className="text-xs font-extrabold text-muted-foreground nk-num" dir="ltr">{formatTime12(s.startTime)}</span>
                  </div>
                  {s.room && <p className="text-[11px] font-bold text-muted-foreground mt-0.5">{s.room}</p>}
                </button>
              ))}
            </>
          )}
        </div>
      )}

      {sessionId && roster && (
        <>
          <div className="nk-card rounded-2xl p-3.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <b className="text-sm">{roster.session.subject} — مجموعة {roster.session.groupName}</b>
              <p className="text-[11px] font-bold text-muted-foreground nk-num" dir="ltr">
                {formatTime12(roster.session.startTime)}{roster.session.room ? ` · ${roster.session.room}` : ""}
              </p>
            </div>
            <button onClick={() => { setSessionId(null); setRoster(null); }} className="text-xs font-extrabold text-muted-foreground hover:text-foreground shrink-0">
              تغيير الحصة
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {counts.map((c) => (
              <span key={c.id} className={cn("rounded-full border px-2.5 py-1 text-[11px] font-extrabold flex items-center gap-1", c.cls)}>
                {c.icon} {c.label} <b className="nk-num">{c.n}</b>
              </span>
            ))}
          </div>

          {roster.roster.length === 0 && (
            <div className="nk-card rounded-2xl p-6 text-center text-sm font-bold text-muted-foreground">مفيش طلاب مسجلين في المجموعة دي.</div>
          )}

          <ul className="space-y-2">
            {roster.roster.map((r) => (
              <li key={r.studentId} className="nk-card rounded-2xl p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <b className="text-sm truncate block">{r.name}</b>
                    <p className="text-[10px] font-bold text-muted-foreground nk-num" dir="ltr">
                      {r.code}{r.checkInAt ? ` · دخول ${formatTime12(r.checkInAt.slice(11, 16))}` : ""}
                    </p>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    {MARKS.map((m) => (
                      <button
                        key={m.id}
                        disabled={busyStu === r.studentId}
                        onClick={() => void mark(r.studentId, m.id)}
                        aria-label={`${m.label} — ${r.name}`}
                        className={cn(
                          "rounded-lg border px-2 py-1.5 text-[10px] font-extrabold transition disabled:opacity-50 active:scale-95",
                          r.status === m.id ? m.cls : "bg-card border-border text-muted-foreground hover:bg-muted",
                        )}
                      >
                        {busyStu === r.studentId ? <Loader2 className="w-3 h-3 animate-spin" /> : m.icon}
                        <span className="sr-only">{m.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-[10px] font-bold text-muted-foreground leading-relaxed px-1">
            التسجيل هنا تحضير بس — من غير أي تحميل أو فلوس. الغايب = مش محضر، وممكن تراجع أي حالة في أي وقت.
          </p>
        </>
      )}
    </div>
  );
}
