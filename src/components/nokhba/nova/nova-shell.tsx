"use client";

/* =====================================================================
   ALNOKHBA ORBIT SHELL، هيكل التنقل لهوية «مركز القيادة المداري»
   ─ ديسكتوب: ريل جانبي مقسّم (تشغيل/أشخاص/مالية/تواصل/نظام) + شريط علوي مسطح
   ─ موبايل: هيدر مضغوط + ناف سفلي 5 عناصر + «المزيد» sheet
   ─ نفس عقد الشل القديم بالظبط (props + data-tour + الجولة + المساعدة
     + جرس الإشعارات + تراجع/إعادة + زكي + بانر الدعم)، Orbit هو الثيم
     الوحيد في السيستم (Nova والكلاسيكي اتشالوا نهائيًا)
     (بنستورد tabsForRole و VIEW_TO_MODULE و VIEW_TO_PERM من shell.tsx).
   ===================================================================== */

import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  LogOut, MoreHorizontal, Search, LifeBuoy, X, UserPlus, Moon, Sun,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, applyCenterBranding, prefetchApi, userCan, type SessionUser } from "../lib";
import { useNkMode } from "../shared";
import { QuickRegisterDialog } from "../quick-register";
import { Tour } from "../tour";
import { HelpButton } from "../help";
import { CENTER_TOUR, RECEPTION_TOUR } from "../help-content";
import { OnboardingQuest } from "../onboarding";
import { loadTourLocal, pushTourProgress, saveTourLocal, startServerToursFetch, tourScopeKey } from "@/lib/tour-state";
import { StaffNotificationsBell } from "../staff-bell";
// زكي بيتحمّل عند الطلب (chunk منفصل) — وبيتركّب بعد ما الشل يهدى (idle)
// عشان مبانديش يحمّل الـ chunk بتاعه في نص تحميل الرئيسية. زكي بيسمع
// إيفنتات السياق live (nk-agent-context) فالتركيب المتأخر مش بيضيّع حاجة.
const AgentDock = dynamic(() => import("../agent").then((m) => m.AgentDock), { loading: () => null });
import { UndoRedoButtons } from "../undo-buttons";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import {
  NAV_ICONS, VIEW_TO_MODULE, VIEW_TO_PERM,
  tabsForRole, navLabel, navTabLabel, navTabShort,
  type ViewId,
} from "../shell";
import { t, useLang } from "@/lib/lang";

/* نفس خريطة التسخين، التبديل لحظي */
const VIEW_PREFETCH: Record<string, string> = {
  home: "/api/dashboard",
  today: "/api/today",
  schedule: "/api/schedule",
  students: "/api/students?pageSize=24",
  payments: "/api/payments",
  groups: "/api/groups",
  books: "/api/books",
  messages: "/api/announcements",
  approvals: "/api/approvals",
  teachers: "/api/teachers",
  accounting: "/api/accounting",
};

export function NovaShell({
  user,
  onLogout,
  children,
  view,
  setView,
  userModules,
}: {
  user: SessionUser;
  onLogout: () => void;
  children: ReactNode;
  view: ViewId;
  setView: (v: ViewId) => void;
  userModules?: Record<string, { enabled: boolean }> | null;
}) {
  const role = user.role === "MANAGER" ? "MANAGER" : user.role === "TEACHER" ? "TEACHER" : "RECEPTIONIST";
  const center = user.center!;
  const { mode, toggle } = useNkMode();

  // تركيب زكي بعد ما الشل يهدى (idle) — الـ chunk بتاعه بينزل وقت الفراغ مش مع أول رسم
  // زكي مقفول للحساب/النسخة (ai_agent = false) → مبيتركّبش أصلًا — ولا chunk ولا واجهة.
  // (userModules = null لسه بتحمل → منستناش، بتركيب عادي بعد الـ idle)
  const zakiModuleOn = userModules?.ai_agent?.enabled !== false;
  const [agentMounted, setAgentMounted] = useState(false);
  useEffect(() => {
    if (!zakiModuleOn) return;
    const mount = () => setAgentMounted(true);
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    let idleHandle: number | undefined;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    if (typeof w.requestIdleCallback === "function") {
      idleHandle = w.requestIdleCallback(mount, { timeout: 3000 });
    } else {
      fallbackTimer = setTimeout(mount, 1500);
    }
    return () => {
      if (idleHandle !== undefined) w.cancelIdleCallback?.(idleHandle);
      if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
    };
  }, [zakiModuleOn]);

  useLang();
  /* التابات الجديدة (IA موحدة من shell.tsx) + فلترة صلاحيات دقيقة + أقسام الحساب */
  const roleTabs = useMemo(() => tabsForRole(role), [role]);
  const groups = useMemo(() => {
    return roleTabs
      .map((tab) => ({
        id: tab.id,
        icon: tab.icon,
        views: tab.subs.filter((v) => {
          const perm = VIEW_TO_PERM[v];
          if (perm && !userCan(user, perm)) return false;
          const mod = VIEW_TO_MODULE[v];
          return !mod || userModules?.[mod]?.enabled !== false;
        }),
      }))
      .filter((g) => g.views.length > 0);
  }, [roleTabs, userModules, user]);

  const flatViews = useMemo(() => groups.flatMap((g) => g.views), [groups]);

  // §6 طوي القايمة الجانبية بضغطة على اللوجو (فوق يمين) — الصفحات تتوسع، وضغطة تانية ترجّعها
  // الحالة متحفظة لكل جهاز في localStorage، والقارئة في effect عشان الـhydration مايتلخبطش.
  const [navCollapsed, setNavCollapsed] = useState(false);
  useEffect(() => {
    try { setNavCollapsed(localStorage.getItem("nk-nav-collapsed") === "1"); } catch { /* متصفح بلا تخزين */ }
  }, []);
  function toggleNav() {
    setNavCollapsed((v) => {
      const next = !v;
      try { localStorage.setItem("nk-nav-collapsed", next ? "1" : "0"); } catch { /* تجاهل */ }
      return next;
    });
  }

  const [moreOpen, setMoreOpen] = useState(false);
  const go = useCallback((v: ViewId) => {
    void prefetchApi(VIEW_PREFETCH[v]);
    setView(v);
    setMoreOpen(false);
  }, [setView]);

  useEffect(() => {
    applyCenterBranding(center);
  }, [center]);

  /* شارة الثيم الفعّالة — بتتقري من <html data-color> بعد أول رسم (orbit = الافتراضي) */
  const [skinChip, setSkinChip] = useState("ORBIT");
  useEffect(() => {
    const read = () => {
      const t = document.documentElement.getAttribute("data-color");
      setSkinChip(t === "classic" ? "كلاسيكي" : t === "yellow" ? "أصفر" : t === "white" ? "أبيض" : t === "emerald" ? "زمردي" : "المداري");
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color"] });
    return () => mo.disconnect();
  }, []);

  /* ===== الحصص الشغالة، نفس منطق المصغّر في الكلاسيك ===== */
  const [activeLessons, setActiveLessons] = useState<{ id: string; label: string }[]>([]);
  const loadActive = useCallback(() => {
    api<{ sessions: { id: string; status: string; subject: string; grade: string; groupName: string }[] }>("/api/sessions", { silent: true })
      .then((d) => {
        setActiveLessons(
          d.sessions
            .filter((s) => s.status === "OPEN")
            .map((s) => ({ id: s.id, label: `${s.subject}، ${s.grade} ${s.groupName}` })),
        );
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadActive();
    const t = setInterval(loadActive, 25000);
    const onFocus = () => loadActive();
    window.addEventListener("focus", onFocus);
    window.addEventListener("nk-sessions-changed", loadActive);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("nk-sessions-changed", loadActive);
    };
  }, [loadActive]);

  const openActiveLesson = useCallback(() => {
    if (activeLessons.length === 1) {
      window.dispatchEvent(new CustomEvent("nk-open-session", { detail: { id: activeLessons[0].id } }));
    } else {
      go("today");
    }
  }, [activeLessons, go]);

  async function logout() {
    try { await api("/api/auth", { method: "DELETE" }); } catch { /* ignore */ }
    toast.success(t("تم تسجيل الخروج، سلام!", "Logged out — see you soon!"));
    onLogout();
  }

  /* ===== الجولة التعليمية — إكمال واستكمال لكل مستخدم (محلي + سيرفر) ===== */
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStart, setTourStart] = useState(0);
  const tourScope = tourScopeKey("center", user.id);
  /* قرار الجولة (فتحت/ما فتحتش) — كارت التحديثات بيستناه بدل مهلة ثابتة */
  const dispatchTourDecided = (active: boolean) => {
    try { window.dispatchEvent(new CustomEvent("nk-tour-state", { detail: { active, decided: true } })); } catch { /* ignore */ }
  };
  useEffect(() => {
    const tourTimer = setTimeout(() => {
      const automated = typeof navigator !== "undefined" && (navigator as Navigator & { webdriver?: boolean }).webdriver === true;
      if (automated) { dispatchTourDecided(false); return; }
      const local = loadTourLocal(tourScope);
      if (local?.done || local?.snooze) { dispatchTourDecided(false); return; } // خلّصها أو مخطيها على الجهاز ده — مفيش فتح تلقائي
      // الجهاز مش شايفها خلصت → اسأل السيرفر (خلصها من جهاز تاني؟)
      void startServerToursFetch(user.id).then((tours) => {
        const server = tours?.[tourScope];
        if (server?.done) { saveTourLocal(tourScope, { done: true }); dispatchTourDecided(false); return; }
        // استكمال: في خطوة محفوظة → افتح من عندها، وإلا من الأول
        const step = Math.max(local?.step ?? 0, server?.step ?? 0);
        setTourStart(step);
        setTourOpen(true);
        dispatchTourDecided(true);
        if (step > 0) toast.info(t("مكملين جولتك من حيث وقفت — تقدر تخطيها في أي وقت", "Resuming your tour where you left off — skip anytime"));
      }).catch(() => dispatchTourDecided(false));
    }, 700);
    return () => clearTimeout(tourTimer);
  }, [tourScope, user.id]);
  useEffect(() => {
    const onStart = () => {
      // إعادة التشغيل من زرار المساعدة: لو خلصها قبل كده → من الأول (مراجعة)،
      // لو مخطيها/واقفة → استكمال من آخر خطوة محفوظة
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
    pushTourProgress(user.id, tourScope, { done: true, v: 1 });
  };
  const skipTour = () => {
    // التخطي = ميتفتحش تلقائي على الجهاز ده تاني (snooze محلي)،
    // لكن آخر خطوة بتفضل محفوظة — «شغّل الجولة» من المساعدة بيكمل من عندها
    setTourOpen(false);
    const step = loadTourLocal(tourScope)?.step ?? 0;
    saveTourLocal(tourScope, { step, snooze: true });
  };
  // حالة الجولة الحية — كارت «وصل تحديث جديد» بيتأجل لحد ما الجولة تخلص (واحدة ورا التانية)
  // المونت المبدئي مش قرار — decided بتجي من مسارات القرار أو من تغيّر فعلي في حالة الجولة
  const tourOpenPrev = useRef<boolean | null>(null);
  useEffect(() => {
    const first = tourOpenPrev.current === null;
    const changed = !first && tourOpenPrev.current !== tourOpen;
    tourOpenPrev.current = tourOpen;
    if (first) return;
    if (changed || tourOpen) {
      try { window.dispatchEvent(new CustomEvent("nk-tour-state", { detail: { active: tourOpen, decided: true } })); } catch { /* ignore */ }
    }
  }, [tourOpen]);

  /* ===== بانر الدعم الفني ===== */
  const support = user.support ?? null;
  const [, setSupportTick] = useState(0);
  useEffect(() => {
    if (!support) return;
    const t = setInterval(() => setSupportTick((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, [support]);
  const supportMinutesLeft = support
    ? Math.max(0, Math.ceil((new Date(support.expiresAt).getTime() - Date.now()) / 60000))
    : null;

  async function exitSupport() {
    try {
      await api("/api/auth", { method: "POST", body: { action: "support-exit" } });
      toast.success("رجعت لحسابك، انتهت جلسة الدعم.");
    } catch { /* toast */ }
    window.location.reload();
  }

  const currentLabel = navLabel(view);

  /* ===== التسجيل السريع من أي شاشة — ضغطة تفتح الدايلوج وضغطة حفظ =====
     زرار دايم في الهيدر (مدير/استقبال بس — المدرس مبيعيش طلاب).
     بعد الحفظ: توست بالكود + إيفنت تحديث عام عشان أي شاشة مفتوحة تعيد جلب داتاها. */
  const [quickRegOpen, setQuickRegOpen] = useState(false);
  const canRegister = role !== "TEACHER";
  const onQuickCreated = useCallback((st: { id: string; code: string; name: string }) => {
    setQuickRegOpen(false);
    toast.success(`اتسجل ${st.name} — كوده ${st.code}، جاهز يحضر.`);
    window.dispatchEvent(new CustomEvent("nk-data-changed"));
    window.dispatchEvent(new CustomEvent("nk-sessions-changed"));
  }, []);

  /* الشريط السفلي: أول 4 تابات من نفس بنية السايدبار + «المزيد» بالباقي مقسّم */
  const mobileTabs = useMemo(() => groups.slice(0, 4), [groups]);
  const moreTabs = useMemo(() => groups.slice(4), [groups]);

  const initials = useMemo(() => user.name.split(" ").slice(0, 2).map((w) => w[0]).join(""), [user.name]);

  const roleLabel = role === "MANAGER" ? t("بورتال المدير", "Manager Portal") : role === "TEACHER" ? t("بورتال المدرس", "Teacher Portal") : t("شاشة الاستقبال", "Reception Screen");

  const NavItem = ({ v, compact }: { v: ViewId; compact?: boolean }) => (
    <button
      className="nv-nav-item"
      data-active={view === v}
      data-tour={`nav-${v}`}
      onClick={() => go(v)}
      onPointerEnter={() => void prefetchApi(VIEW_PREFETCH[v])}
      aria-current={view === v ? "page" : undefined}
    >
      <span className="shrink-0 [&>svg]:w-[18px] [&>svg]:h-[18px]">{NAV_ICONS[v]}</span>
      <span className="truncate">{navLabel(v)}</span>
      {!compact && <span className="nv-nav-mark" aria-hidden />}
    </button>
  );

  return (
    <div className="min-h-screen flex flex-col bg-background">
      {/* ===== بانر الدعم الفني ===== */}
      {support && (
        <div className="sticky top-0 z-[50] w-full bg-sky-700 text-white print:hidden" role="alert">
          <div className="mx-auto max-w-7xl px-3 md:px-6 h-auto py-2 flex items-center gap-2 flex-wrap">
            <span className="flex items-center gap-1.5 font-extrabold text-xs shrink-0">
              <LifeBuoy className="w-4 h-4" /> دخول دعم فني
            </span>
            <span className="text-xs font-bold opacity-90 truncate">
              بتتصرف باسم: <b>{support.targetName}</b>، بواسطة {support.byAdminName}
              {support.reason && <span className="opacity-80">، السبب: {support.reason}</span>}
            </span>
            {supportMinutesLeft !== null && (
              <span className={cn("text-[11px] font-extrabold rounded-full px-2 py-0.5 shrink-0",
                supportMinutesLeft <= 5 ? "bg-rose-500/90" : "bg-white/20")}>
                {supportMinutesLeft} دقيقة متفاضلة
              </span>
            )}
            <button
              onClick={exitSupport}
              className="ms-auto shrink-0 rounded-lg bg-card text-sky-700 font-extrabold text-xs px-3.5 py-1.5 hover:bg-sky-50 active:scale-[0.98] transition"
            >
              خروج من الدعم
            </button>
          </div>
        </div>
      )}

      {/* ===== الشريط العلوي ===== */}
      <header className="nk-glass-bar sticky top-0 z-40 print:hidden nk-safe-top">
        <div className="w-full px-3 md:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0" data-nk-secret>
            {/* §6 اللوجو = مفتاح طوي/فتح القايمة الجانبية — ضغطة تقفل وتوسّع الصفحات، وضغطة تانية ترجّع */}
            <button
              type="button"
              onClick={toggleNav}
              aria-expanded={!navCollapsed}
              aria-label={t(navCollapsed ? "فتح القايمة الجانبية" : "طوي القايمة الجانبية", navCollapsed ? "Expand sidebar" : "Collapse sidebar")}
              title={t("اضغط على اللوجو لطوي/فتح القايمة الجانبية", "Click the logo to collapse/expand the sidebar")}
              className="shrink-0 rounded-lg transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {center.logo ? (
                <img src={center.logo} alt={center.name} className="w-9 h-9 rounded-lg object-cover border border-border bg-card shrink-0" />
              ) : (
                <span className="w-9 h-9 rounded-lg bg-card border border-border grid place-items-center shrink-0 overflow-hidden" aria-hidden>
                  <img src="/brand/alnokhba-mgmt-icon-tile.svg" alt="" className="w-full h-full object-contain p-[7%]" draggable={false} />
                </span>
              )}
            </button>
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5">
                {/* موبايل: الاسم كامل بيلف مش بيتقطع — من sm: سطرين بحد أقصى (طلب 3/12) */}
                <h1 className="font-extrabold text-[12.5px] md:text-[15px] line-clamp-none sm:line-clamp-2 leading-snug nk-brand-text">{center.name}</h1>
                <span className="nv-chip hidden sm:inline-flex" title="ثيم الألوان الحالي">{skinChip}</span>
              </div>
              <p className="text-[9.5px] md:text-[10.5px] text-muted-foreground font-bold tracking-wide truncate min-w-0">
                {roleLabel}<span className="hidden sm:inline"> · AlNokhba Management</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {/* تسجيل سريع — الأهم أولاً: ضغطة تفتح، ضغطة حفظ، من أي شاشة */}
            {canRegister && (
              <button
                type="button"
                onClick={() => setQuickRegOpen(true)}
                data-tour="quick-register"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl h-9 px-3 md:px-3.5 text-[12.5px] font-extrabold text-white transition active:scale-[0.97] shadow-sm"
                style={{ background: "var(--nv-navy)" }}
                aria-label={t("تسجيل طالب جديد", "Register new student")}
                title={t("تسجيل طالب جديد — ضغطتين", "Register new student — two clicks")}
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">{t("طالب جديد", "New student")}</span>
              </button>
            )}
            {/* بحث سريع، نفس اختصار Ctrl+K */}
            <button
              type="button"
              onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }))}
              className="nv-icon-btn nv-hide-mobile"
              aria-label={t("بحث سريع (Ctrl+K)", "Quick search (Ctrl+K)")}
              title={t("بحث سريع، Ctrl+K", "Quick search, Ctrl+K")}
            >
              <Search className="w-4 h-4" />
            </button>
            <UndoRedoButtons />
            <StaffNotificationsBell variant="center" />
            {/* مبدّل الوضع الداكن/الفاتح — لكل جهاز، نفس مبدّل بورتال الأدمن */}
            <button
              type="button"
              onClick={toggle}
              className="nv-icon-btn"
              aria-label={mode === "dark" ? t("الوضع الفاتح", "Light mode") : t("الوضع الداكن", "Dark mode")}
              aria-pressed={mode === "dark"}
              title={mode === "dark" ? t("الوضع الفاتح", "Light mode") : t("الوضع الداكن", "Dark mode")}
            >
              {mode === "dark" ? <Sun className="w-4.5 h-4.5" /> : <Moon className="w-4.5 h-4.5" />}
            </button>
            <span className="hidden md:flex items-center gap-2 rounded-full border bg-card px-2.5 py-1 text-xs font-bold">
              <span className="w-6 h-6 rounded-full nk-brand-grad text-white grid place-items-center text-[10px]">{initials}</span>
              <span className="max-w-[9rem] truncate">{user.name}</span>
            </span>
            <button onClick={logout} className="nv-icon-btn" aria-label={t("تسجيل الخروج", "Log out")} title={t("تسجيل الخروج", "Log out")}>
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* ===== الجسم: ريل جانبي + محتوى ===== */}
      <div className="flex w-full flex-1">
        <aside
          className={navCollapsed
            ? "hidden lg:flex flex-col w-0 min-w-0 shrink-0 border-e-0 bg-card/60 sticky top-14 self-start h-[calc(100vh-3.5rem)] overflow-hidden opacity-0 pointer-events-none transition-[width,opacity] duration-200 print:hidden"
            : "hidden lg:flex flex-col w-60 shrink-0 border-e border-border bg-card/60 sticky top-14 self-start h-[calc(100vh-3.5rem)] overflow-y-auto nk-scroll transition-[width,opacity] duration-200 print:hidden"}
          aria-label="التنقل الرئيسي"
          aria-hidden={navCollapsed}
        >
          <nav className="flex flex-col gap-3 p-3 flex-1">
            {groups.map((g) => (
              <div key={g.id} className="grid gap-0.5">
                <span className="nv-nav-group px-2 pb-0.5">{navTabLabel(g.id)}</span>
                {g.views.map((v) => <NavItem key={v} v={v} />)}
              </div>
            ))}
          </nav>

          {/* الحصص الشغالة + كارت المستخدم */}
          <div className="p-3 grid gap-2 border-t border-border mt-auto">
            {activeLessons.length > 0 && (
              <button
                onClick={openActiveLesson}
                className="flex items-center gap-2 rounded-xl border px-3 py-2.5 text-start transition hover:shadow-sm"
                style={{
                  background: "var(--nv-sage-surface)",
                  borderColor: "color-mix(in srgb, var(--nv-sage) 50%, transparent)",
                }}
              >
                <span className="relative flex w-2.5 h-2.5 shrink-0">
                  <span className="absolute inline-flex w-full h-full rounded-full animate-ping" style={{ background: "var(--nv-sage)" }} />
                  <span className="relative inline-flex w-full h-full rounded-full" style={{ background: "var(--nv-sage-deep)" }} />
                </span>
                <span className="text-xs font-extrabold truncate" style={{ color: "var(--nv-sage-deep)" }}>
                  {activeLessons.length === 1
                    ? (activeLessons[0].label.length > 24 ? "حصة شغالة دلوقتي" : `${activeLessons[0].label}، شغالة`)
                    : `${activeLessons.length} حصص شغالة`}
                </span>
              </button>
            )}
            <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card p-2.5">
              <span className="w-9 h-9 rounded-lg nk-brand-grad text-white grid place-items-center text-xs font-black shrink-0">{initials}</span>
              <span className="min-w-0 flex-1 leading-tight">
                <b className="block text-xs font-extrabold truncate">{user.name}</b>
                <small className="block text-[10px] font-bold text-muted-foreground">{roleLabel}</small>
              </span>
              <button onClick={logout} className="nv-icon-btn !w-8 !h-8" aria-label="تسجيل الخروج">
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0 px-3 md:px-6 py-4 md:py-6 pb-36 lg:pb-8">
        {/* قائمة «ابدأ من هنا»: تقدم حقيقي من داتا السنتر — كانت مبرمجة ومش مربوطة (اتفعّلت) */}
        {view === "home" ? <OnboardingQuest user={user} setView={(v) => go(v as ViewId)} zakiEnabled={zakiModuleOn} /> : null}
          <div className="mx-auto max-w-[1200px] w-full">
            {children}
          </div>
        </main>
      </div>

      {/* ===== الحصص الشغالة على الموبايل ===== */}
      {activeLessons.length > 0 && (
        <button
          onClick={openActiveLesson}
          className="lg:hidden fixed z-30 mx-auto w-fit rounded-full text-white px-4 py-2 shadow-lg flex items-center gap-2 active:scale-[0.97] transition"
          style={{
            bottom: "calc(4.6rem + max(env(safe-area-inset-bottom), 4px))",
            insetInline: 0,
            background: "var(--nv-navy)",
          }}
        >
          <span className="w-2.5 h-2.5 rounded-full animate-pulse shrink-0" style={{ background: "var(--nv-sage)" }} />
          <span className="text-xs font-extrabold">
            {activeLessons.length === 1
              ? `${activeLessons[0].label.split("، ")[0]}، الحصة شغالة`
              : `${activeLessons.length} حصص شغالة`}
          </span>
        </button>
      )}

      {/* ===== زكي (بيتركّب بعد ما الشل يهدى — ومبيتركّبش لو القسم مقفول) ===== */}
      {agentMounted && zakiModuleOn ? <AgentDock user={user} view={view} /> : null}

      {/* ===== ناف الموبايل ===== */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 nv-mobile-nav print:hidden"
        style={{ paddingBottom: "max(env(safe-area-inset-bottom), 4px)" }}
        aria-label="التنقل الرئيسي"
      >
        <div className="grid grid-cols-5">
          {mobileTabs.map((g) => (
            <button
              key={g.id}
              className="nv-mobile-item"
              data-active={g.views.includes(view)}
              data-tour={`nav-${g.views[0]}`}
              onClick={() => go(g.views[0])}
              aria-current={g.views.includes(view) ? "page" : undefined}
            >
              <span className="grid place-items-center shrink-0 [&>svg]:w-5 [&>svg]:h-5">{g.icon}</span>
              <span className="leading-none whitespace-nowrap">{navTabShort(g.id)}</span>
              <span className="nv-mob-dot" aria-hidden />
            </button>
          ))}
          <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
            <SheetTrigger
              className={cn(
                "nv-mobile-item",
                moreTabs.some((g) => g.views.includes(view)) && "text-foreground font-extrabold",
              )}
            >
              <MoreHorizontal className="w-5 h-5 shrink-0" />
              <span className="leading-none">{t("المزيد", "More")}</span>
              <span className="nv-mob-dot" aria-hidden />
            </SheetTrigger>
            <SheetContent side="bottom" className="rounded-t-3xl px-4 pb-8 pt-3">
              <div className="flex items-center justify-between mb-2">
                <SheetTitle className="text-start">{t("كل الشاشات", "All screens")}</SheetTitle>
                <button onClick={() => setMoreOpen(false)} className="nv-icon-btn !w-8 !h-8" aria-label={t("إغلاق", "Close")}>
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid gap-2 max-h-[60vh] overflow-y-auto nk-scroll">
                {moreTabs.map((g) => (
                  <div key={g.id} className="grid gap-0.5">
                    <span className="nv-nav-group px-2 pb-0.5">{navTabLabel(g.id)}</span>
                    {g.views.map((v) => <NavItem key={v} v={v} compact />)}
                  </div>
                ))}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </nav>

      {/* ===== التسجيل السريع (دايلوج خفيف — بدون انتقال شاشة) ===== */}
      {quickRegOpen && (
        <QuickRegisterDialog
          onClose={() => setQuickRegOpen(false)}
          onCreated={onQuickCreated}
        />
      )}

      {/* ===== الجولة + المساعدة ===== */}
      <Tour
        steps={role === "MANAGER" ? CENTER_TOUR : RECEPTION_TOUR}
        open={tourOpen}
        initialStep={tourStart}
        onStepChange={(i) => { saveTourLocal(tourScope, { step: i }); pushTourProgress(user.id, tourScope, { step: i }); }}
        onClose={skipTour}
        onFinish={finishTour}
        onNavigate={(v) => go(v as ViewId)}
      />
      <HelpButton view={view} viewLabel={currentLabel} role={role} />
    </div>
  );
}
