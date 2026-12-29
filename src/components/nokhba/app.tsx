"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";
import { AlNokhbaMark } from "./shared";
import { api, applyCenterBranding, type SessionUser } from "./lib";
import { AdminShell, NAV_LABELS, type ViewId, type AdminViewId } from "./shell";
import { FocusShell } from "./focus-shell";
import { SuccessBarHost } from "./success-bar";
import { PrintProvider } from "./print";
import { clearPending } from "./pwa";
import { CapsProvider } from "./caps";
import { applySkinTheme } from "./skin";
import { NovaShell } from "./nova/nova-shell";
import { NovaDashboard } from "./nova/nova-dashboard";
import { CommandPalette } from "./command-palette";
import { DelightLayer } from "./extras/delight"; /* NK+ */
import { WhatsNewLayer } from "./extras/whats-new"; /* NK+ */
import type { CapabilityMap } from "@/lib/capabilities";
import type { AdminData } from "./admin";

/* ============================================================
   تحميل الشاشات عند الطلب (CODE SPLITTING) — ⚡ سرعة
   ------------------------------------------------------------
   كل شاشة بقت chunk منفصل: أول فتح للتطبيق بينزّل الباندل الخفيف بس
   (الشل + الرئيسية + زكي)، وأول ضغطة على أي شاشة بتجيب chunk بتاعها
   من الكاش/الـ CDN. وبعد ما التطبيق يهدى بنسخّل كل الشاشات في الخلفية
   (تسخين تحت) عشان أول استخدام فعلي يبقى فوري.
   الشاشة الحية (Focus Mode) بتفضل شلها ثابت عشان تفتح في لحظة.
============================================================ */
function ViewLoading() {
  return (
    <div className="min-h-[55vh] grid place-items-center">
      <div className="flex flex-col items-center gap-3">
        <AlNokhbaMark size={44} />
        <span className="w-6 h-6 rounded-full border-[3px] border-[var(--c-primary)] border-t-transparent animate-spin" />
      </div>
    </div>
  );
}

/** بوابة إجبار تغيير كلمة السر المؤقتة (brief الإنتاج ١.٢) — المستخدم اللي الأدمن عيّنله
 *  كلمة سر مؤقتة مش هيوصل لأي شاشة قبل ما يكتب كلمة سر جديدة من عنده. */
function ForcedPasswordGate({ user, onLogout, onDone }: { user: SessionUser; onLogout: () => void; onDone: (u: SessionUser) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (busy) return;
    setError("");
    if (next.length < 8) { setError("كلمة السر الجديدة لازم 8 حروف على الأقل — الأطول أقوى."); return; }
    if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) { setError("الكلمة الجديدة لازم فيها حروف وأرقام على الأقل."); return; }
    if (next !== confirmPw) { setError("الكلمتين مش متطابقتين."); return; }
    if (next === current) { setError("الكلمة الجديدة لازم تكون مختلفة عن المؤقتة."); return; }
    setBusy(true);
    try {
      const res = await api<{ ok: boolean; user: SessionUser | null }>("/api/auth", {
        method: "POST",
        body: { action: "change-password", currentPassword: current, newPassword: next },
      });
      if (res.user) { onDone(res.user); } else { window.location.reload(); }
    } catch (e) {
      setError(e instanceof Error ? e.message : "حصل خطأ — جرب تاني.");
    } finally { setBusy(false); }
  }

  const inputCls = "w-full rounded-xl border border-border bg-card px-3.5 py-3 text-sm font-bold outline-none focus:ring-2 focus:ring-[var(--c-primary)]/40";
  return (
    <div className="min-h-screen grid place-items-center bg-background px-4" dir="rtl">
      <div className="w-full max-w-sm space-y-5">
        <div className="flex flex-col items-center gap-3 text-center">
          <AlNokhbaMark size={48} />
          <h1 className="text-lg font-extrabold">حوّل كلمة السر المؤقتة</h1>
          <p className="text-xs font-bold text-muted-foreground leading-relaxed">
            أهلاً {user.name} — حسابك اتعمله كلمة سر مؤقتة من الإدارة. اكتب كلمة سر جديدة من عندك عشان تكمل، ودي آخر مرة تسمع عن الموضوع ده.
          </p>
        </div>
        <div className="space-y-2.5">
          <input dir="ltr" type="password" autoComplete="current-password" className={cn(inputCls, "text-left")}
            value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="كلمة السر المؤقتة الحالية" />
          <input dir="ltr" type="password" autoComplete="new-password" className={cn(inputCls, "text-left")}
            value={next} onChange={(e) => setNext(e.target.value)} placeholder="كلمة السر الجديدة (8+ حروف وأرقام)" />
          <input dir="ltr" type="password" autoComplete="new-password" className={cn(inputCls, "text-left")}
            value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} placeholder="أعد كتابة كلمة السر الجديدة" />
          {error && <p className="text-xs font-extrabold text-rose-600 leading-relaxed">{error}</p>}
          <button onClick={submit} disabled={busy || !current || !next || !confirmPw}
            className="w-full nk-brand-bg text-white font-extrabold rounded-xl py-3.5 text-sm shadow disabled:opacity-60">
            {busy ? "جاري الحفظ…" : "احفظ وادخل"}
          </button>
          <button onClick={onLogout}
            className="w-full text-xs font-bold text-muted-foreground hover:text-foreground py-2">تسجيل خروج</button>
        </div>
      </div>
    </div>
  );
}

const TodayView = dynamic(() => import("./today-view").then((m) => m.TodayView), { loading: () => <ViewLoading /> });
const ScanView = dynamic(() => import("./scan").then((m) => m.ScanView), { loading: () => <ViewLoading /> });
const ReceptionView = dynamic(() => import("./reception").then((m) => m.ReceptionView), { loading: () => <ViewLoading /> });
const PaymentsView = dynamic(() => import("./payments-view").then((m) => m.PaymentsView), { loading: () => <ViewLoading /> });
const StudentsView = dynamic(() => import("./students").then((m) => m.StudentsView), { loading: () => <ViewLoading /> });
const StudentProfileView = dynamic(() => import("./student-profile").then((m) => m.StudentProfileView), { loading: () => <ViewLoading /> });
const TeachersView = dynamic(() => import("./teachers").then((m) => m.TeachersView), { loading: () => <ViewLoading /> });
const ScheduleView = dynamic(() => import("./schedule").then((m) => m.ScheduleView), { loading: () => <ViewLoading /> });
const GroupsView = dynamic(() => import("./groups").then((m) => m.GroupsView), { loading: () => <ViewLoading /> });
const BooksView = dynamic(() => import("./books").then((m) => m.BooksView), { loading: () => <ViewLoading /> });
const LedgerView = dynamic(() => import("./ledger").then((m) => m.LedgerView), { loading: () => <ViewLoading /> });
const MessagesView = dynamic(() => import("./message-queue").then((m) => m.MessagesView), { loading: () => <ViewLoading /> });
const AccountingView = dynamic(() => import("./accounting").then((m) => m.AccountingView), { loading: () => <ViewLoading /> });
const ReportsView = dynamic(() => import("./reports").then((m) => m.ReportsView), { loading: () => <ViewLoading /> });
const SettingsView = dynamic(() => import("./settings").then((m) => m.SettingsView), { loading: () => <ViewLoading /> });
const SessionLiveView = dynamic(() => import("./session-live").then((m) => m.SessionLiveView), { loading: () => <ViewLoading /> });
const EmergencyView = dynamic(() => import("./emergency").then((m) => m.EmergencyView), { loading: () => <ViewLoading /> });
const ApprovalsView = dynamic(() => import("./approvals").then((m) => m.ApprovalsView), { loading: () => <ViewLoading /> });
const TeacherSchedulesView = dynamic(() => import("./teacher-schedules").then((m) => m.TeacherSchedulesView), { loading: () => <ViewLoading /> });
const TeacherRequestsView = dynamic(() => import("./teacher-requests").then((m) => m.TeacherRequestsView), { loading: () => <ViewLoading /> });
const TeacherMyScheduleView = dynamic(() => import("./teacher-my-schedule").then((m) => m.TeacherMyScheduleView), { loading: () => <ViewLoading /> });
const ExpensesView = dynamic(() => import("./expenses-view").then((m) => m.ExpensesView), { loading: () => <ViewLoading /> });
const PrivateSessionsView = dynamic(() => import("./private-sessions-view").then((m) => m.PrivateSessionsView), { loading: () => <ViewLoading /> });
const RegistrationManagerView = dynamic(() => import("./self-registration").then((m) => m.RegistrationManagerView), { loading: () => <ViewLoading /> });
const GuideView = dynamic(() => import("./guide").then((m) => m.GuideView), { loading: () => <ViewLoading /> });
// تفضيلاتي — شاشة مستقلة من قائمة حساب المستخدم (خرجت من الإعدادات — مراجعة 28/12 13:05)
const PrefsView = dynamic(() => import("./settings").then((m) => m.PersonalPrefsTab), { loading: () => <ViewLoading /> });
// سدة أمان: أي خطأ وقت تشغيل في فيو مبيهدمش التطبيق كله (كان بيكسر /app في تاب الجلسات الخاصة)
import { ViewBoundary } from "./view-boundary";

/* ═══ شاشات مدموجة (جولة تبسيط الصفحات) ═══
   الجداول: المجموعات + جدول المدرسين في شاشة واحدة (كانت teachersched منفصلة)
   المالية: الحسابات + التقارير في شاشة واحدة (كانت reports منفصلة) */

function SegBtn({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={on
        ? "rounded-lg px-4 py-2 text-xs font-extrabold nk-brand-bg text-white shadow transition active:scale-[0.97]"
        : "rounded-lg px-4 py-2 text-xs font-extrabold text-muted-foreground hover:bg-muted transition active:scale-[0.97]"}
    >
      {children}
    </button>
  );
}

function ScheduleTabsView({ user, openSession }: {
  user: SessionUser;
  openSession: (id: string, opts?: { tab?: "overview" | "attendance" | "operations" | "review"; qrFullscreen?: boolean }) => void;
}) {
  const [seg, setSeg] = useState<"groups" | "teachers">("groups");
  return (
    <div className="space-y-3">
      <div className="inline-flex rounded-xl border border-border bg-card p-1 gap-1">
        <SegBtn on={seg === "groups"} onClick={() => setSeg("groups")}>المجموعات</SegBtn>
        <SegBtn on={seg === "teachers"} onClick={() => setSeg("teachers")}>المدرسين</SegBtn>
      </div>
      {seg === "groups" ? <ScheduleView user={user} openSession={openSession} /> : <TeacherSchedulesView user={user} />}
    </div>
  );
}

function FinanceTabsView({ user }: { user: SessionUser }) {
  const [seg, setSeg] = useState<"ledger" | "reports">("ledger");
  return (
    <div className="space-y-3">
      <div className="inline-flex rounded-xl border border-border bg-card p-1 gap-1">
        <SegBtn on={seg === "ledger"} onClick={() => setSeg("ledger")}>الحسابات</SegBtn>
        <SegBtn on={seg === "reports"} onClick={() => setSeg("reports")}>التقارير</SegBtn>
      </div>
      {seg === "ledger" ? <AccountingView user={user} /> : <ReportsView user={user} />}
    </div>
  );
}

/* ═══ «حضور اليوم» — شاشة واحدة بدل ٤ تابات فوق (مراجعة 28/12 بند ٢٩) ═══
   كروت اليوم (الأساسي) · مسح QR · الجلسات الخاصة · لوحة اليوم — كلهم أقسام
   جوه شاشة واحدة، والتبديل بينهم شرائح صغيرة جوه المحتوى مش شريط تابات مستقل.
   الوظايف الأربعة كلها محفوظة، واللينكات المباشرة القديمة (#scan/#private) شغالة. */
function ReceptionTodayView({ user, openSession, goScanForSession, sessionOverride, clearSessionOverride, setView }: {
  user: SessionUser;
  openSession: (id: string, opts?: { tab?: "overview" | "attendance" | "operations" | "review"; qrFullscreen?: boolean }) => void;
  goScanForSession: (id: string) => void;
  sessionOverride: string | null;
  clearSessionOverride: () => void;
  setView: (v: ViewId) => void;
}) {
  const [seg, setSeg] = useState<"cards" | "scan" | "private" | "dashboard">("cards");
  return (
    <div className="space-y-3">
      <div className="inline-flex rounded-xl border border-border bg-card p-1 gap-1 max-w-full overflow-x-auto nk-scroll">
        <SegBtn on={seg === "cards"} onClick={() => setSeg("cards")}>كروت اليوم</SegBtn>
        <SegBtn on={seg === "scan"} onClick={() => setSeg("scan")}>مسح QR</SegBtn>
        <SegBtn on={seg === "private"} onClick={() => setSeg("private")}>الجلسات الخاصة</SegBtn>
        <SegBtn on={seg === "dashboard"} onClick={() => setSeg("dashboard")}>لوحة اليوم</SegBtn>
      </div>
      {seg === "cards" && <ReceptionView user={user} />}
      {seg === "scan" && <ScanView user={user} sessionOverride={sessionOverride} clearSessionOverride={clearSessionOverride} />}
      {seg === "private" && <PrivateSessionsView />}
      {seg === "dashboard" && <TodayView user={user} setView={setView} openSession={openSession} goScanForSession={goScanForSession} />}
    </div>
  );
}

// شاشات الأدمن كلها chunk واحد مشترك — بتتحمل بس للبورتال الإداري
const AdminCentersView = dynamic(() => import("./admin").then((m) => m.AdminCentersView), { loading: () => <ViewLoading /> });
const AdminAccountsView = dynamic(() => import("./admin").then((m) => m.AdminAccountsView), { loading: () => <ViewLoading /> });
const AdminSubscriptionsView = dynamic(() => import("./admin").then((m) => m.AdminSubscriptionsView), { loading: () => <ViewLoading /> });
const AdminStudentsView = dynamic(() => import("./admin").then((m) => m.AdminStudentsView), { loading: () => <ViewLoading /> });
const AdminBillingView = dynamic(() => import("./admin").then((m) => m.AdminBillingView), { loading: () => <ViewLoading /> });
const AdminSystemView = dynamic(() => import("./admin").then((m) => m.AdminSystemView), { loading: () => <ViewLoading /> });
const AdminMonitorView = dynamic(() => import("./admin").then((m) => m.AdminMonitorView), { loading: () => <ViewLoading /> });
const AdminTeamsView = dynamic(() => import("./admin").then((m) => m.AdminTeamsView), { loading: () => <ViewLoading /> });
const AdminBackupsView = dynamic(() => import("./admin").then((m) => m.AdminBackupsView), { loading: () => <ViewLoading /> });
const AdminRequestsView = dynamic(() => import("./admin").then((m) => m.AdminRequestsView), { loading: () => <ViewLoading /> });
const AdminAnalyticsView = dynamic(() => import("./admin").then((m) => m.AdminAnalyticsView), { loading: () => <ViewLoading /> });
const AdminEntitlementsView = dynamic(() => import("./admin").then((m) => m.AdminEntitlementsView), { loading: () => <ViewLoading /> });
// مركز SEO — chunk مستقل (مش مع admin.tsx) لأنه صفحة مستقلة /seo + view داخل البورتال
const AdminSeoView = dynamic(() => import("./seo-center").then((m) => m.AdminSeoView), { loading: () => <ViewLoading /> });

export function App() {
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);
  /* ALNOKHBA ORBIT، الثيم الوحيد: داكن دايمًا (تفعيل احتياطي بعد الترطيب،
     الأساس سكربت layout.tsx قبل أول رسم) */
  useEffect(() => {
    applySkinTheme();
  }, []);
  const [view, _setView] = useState<ViewId>("home");
  // مزامنة الشاشة مع الـ hash، الريفرش أو الـ undo (اللي بيعمل reload) ما يرميكش على الرئيسية
  // وتضيع مكانك في وسط شغل (مدفوعات/ملف طالب/مراجعة حصة)
  const setView = useCallback((v: ViewId) => {
    // المرحلة ١ (REORG-V1): تحويل `today` اتشال — بقت شاشة بتاب حقيقي جوه «الرئيسية»
    _setView(v);
    try {
      const url = v === "home" ? window.location.pathname + window.location.search : `#${v}`;
      history.replaceState(null, "", url);
    } catch { /* ignore */ }
  }, []);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  // سياق الوكيل الذكي (زكي)، الطالب/الحصة المفتوحين حاليًا عشان يفهم الضمائر («تقريره»)
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("nk-agent-context", { detail: { studentId: studentId ?? undefined, sessionId: sessionId ?? undefined } }));
  }, [studentId, sessionId]);
  // لانش الحصة: تاب البداية + هل نفتح الـ QR بحجم الشاشة فورًا (workflow أسهل للحضور المفتوح)
  const [sessionLaunch, setSessionLaunch] = useState<{ tab?: "overview" | "attendance" | "operations" | "review"; qrFullscreen?: boolean } | null>(null);
  const [sessionOverride, setSessionOverride] = useState<string | null>(null);
  const [addNewStudent, setAddNewStudent] = useState(false);
  const [adminView, setAdminView] = useState<AdminViewId>("centers");
  const [caps, setCaps] = useState<CapabilityMap | null>(null);
  // أقسام المنتج الفعلية *للحساب ده*، الشيل بيخفي الشاشات المقفولة (والسيرفر بيفرضها على الـ API)
  const [userModules, setUserModules] = useState<Record<string, { enabled: boolean }> | null>(null);
  // نسخة السنتر (NK_SINGLE_TENANT=1): أقسام المنتج لأدمن المنصة بس — الإعدادات بتخفي التاب
  const [singleTenant, setSingleTenant] = useState(false);

  useEffect(() => {
    api<{ user: SessionUser | null }>("/api/auth", { silent: true })
      .then((d) => {
        setUser(d.user);
        const u = d.user;
        if (!u) return;
        // المرحلة ١: شاشة الهبوط للموظفين = كروت اليوم (نفس سير العمل — الكاشير يفتح على الحضور)،
        // ولينك #today القديم بيفتح لوحة اليوم نفسها بالـhash (مش محتاج تحويل — شاشة بتاب حقيقي).
        // المدرس زي ما هو (لوحة يومه هي الرئيسية بتاعته).
        const h = window.location.hash.replace("#", "");
        if (!h && u.role !== "TEACHER") _setView("reception");
      })
      .catch(() => setUser(null));
  }, []);

  // ===== التسخين (PREWARM) — بعد ما الرئيسية تتهدى بننزّل باقي الشاشات في الخلفية =====
  // الـ chunks بتنزل مرة واحدة وبتتكاش (المتصفح + الـ service worker)،
  // فأول ضغطة حقيقية على أي شاشة بتكون فورية. الموبايل على الداتا بيكسب برضه:
  // التحميل بيحصل وهو المستخدم مش بيطلب حاجة (idle) مش في نص استخدام.
  useEffect(() => {
    if (!user) return;
    const warmCore = () => {
      import("./students"); import("./scan"); import("./session-live");
      import("./today-view"); import("./payments-view"); import("./schedule");
      import("./message-queue"); import("./books"); import("./settings");
    };
    const warmRest = () => {
      import("./teachers"); import("./groups"); import("./accounting");
      import("./reports"); import("./emergency"); import("./approvals");
      import("./student-profile"); import("./admin");
      import("./teacher-schedules"); import("./teacher-requests"); import("./teacher-my-schedule");
    };
    let restTimer: ReturnType<typeof setTimeout> | undefined;
    const warm = () => {
      warmCore();
      restTimer = setTimeout(warmRest, 3500);
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    let idleHandle: number | undefined;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    if (typeof w.requestIdleCallback === "function") {
      idleHandle = w.requestIdleCallback(warm, { timeout: 4000 });
    } else {
      fallbackTimer = setTimeout(warm, 2000);
    }
    return () => {
      if (idleHandle !== undefined) w.cancelIdleCallback?.(idleHandle);
      if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
      if (restTimer !== undefined) clearTimeout(restTimer);
    };
  }, [user?.id]);

  // استرجاع الشاشة من الـ hash عند الإقلاع (المفاتيح من NAV_LABELS، نفس union بالظبط)
  useEffect(() => {
    const t = setTimeout(() => {
      const h = window.location.hash.replace("#", "");
      const known = Object.keys(NAV_LABELS) as ViewId[];
      if (h && (known as string[]).includes(h)) _setView(h as ViewId);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // قدرات المركز، الواجهات بتتكيف بيها (والسيرفر بيفرضها على الـ API)
  useEffect(() => {
    if (!user?.centerId) return;
    const load = () => {
      api<{ capabilities: CapabilityMap; userModules?: Record<string, { enabled: boolean }>; singleTenant?: boolean }>("/api/center/capabilities", { silent: true })
        .then((d) => { setCaps(d.capabilities); setUserModules(d.userModules ?? null); setSingleTenant(d.singleTenant === true); })
        .catch(() => {});
    };
    load();
    window.addEventListener("nk-caps-changed", load);
    return () => window.removeEventListener("nk-caps-changed", load);
  }, [user?.centerId]);

  // تحديث بيانات المستخدم من أي مكان (إعدادات الطباعة مثلاً)
  useEffect(() => {
    const onUser = (e: Event) => {
      const u = (e as CustomEvent<SessionUser>).detail;
      if (u) setUser(u);
    };
    window.addEventListener("nk-user-updated", onUser);
    return () => window.removeEventListener("nk-user-updated", onUser);
  }, []);

  // تفضيلات المستخدم: اللغة والإعدادات بتتسحب من السيرفر، الثيم ثابت Orbit داكن

  // custom navigation events (e.g., RED scan → add student / tour → switch view)
  useEffect(() => {
    const onNav = (e: Event) => {
      const detail = (e as CustomEvent<{ view: ViewId; addNew?: boolean }>).detail;
      // حماية: إيفنت بدون تفاصيل (أو بدون view) ميفضلش يكسر التطبيق
      if (!detail?.view) return;
      setView(detail.view);
      // تنقل لشاشة تانية = خروج من ملف الطالب/الحصة المفتوحين
      setStudentId(null);
      setSessionId(null);
      if (detail.addNew) setAddNewStudent(true);
    };
    window.addEventListener("nk-navigate", onNav);
    return () => window.removeEventListener("nk-navigate", onNav);
  }, []);

  // شريط الحالة المصغّر → افتح الحصة الشغالة على طول
  useEffect(() => {
    const onOpenSession = (e: Event) => {
      const detail = (e as CustomEvent<{ id: string }>).detail;
      if (detail?.id) {
        setView("home");
        setStudentId(null);
        setSessionId(detail.id);
      }
    };
    window.addEventListener("nk-open-session", onOpenSession);
    return () => window.removeEventListener("nk-open-session", onOpenSession);
  }, []);

  // (الدخول بيحصل من /login، ده بس fallback لو اتحط session من مكان تاني)
  const onLogin = (u: SessionUser) => {
    setUser(u);
    setView("home");
    setStudentId(null);
    setSessionId(null);
    applyCenterBranding(u.center);
  };

  const onLogout = () => {
    // طابور الحضور الأوفلاين بيتفضى عند الخروج، داتا الجهاز مش بتتنقل بين الحسابات
    clearPending();
    // رجوع لشاشة دخول السنتر بتحميل نظيف (بيمسح حالة SPA بالكامل)
    window.location.href = "/login";
  };

  // مفيش جلسة على /app؟ يبقى مكانك شاشة الدخول
  useEffect(() => {
    if (user === null) window.location.replace("/login");
  }, [user]);

  if (user === undefined || user === null) {
    // null = تسجيل الخروج/غير مسجل → الـ effect فوق بينقل على /login
    return (
      <div className="min-h-screen grid place-items-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <AlNokhbaMark size={52} />
          <span className="w-7 h-7 rounded-full border-[3px] border-[var(--c-primary)] border-t-transparent animate-spin" />
        </div>
      </div>
    );
  }

  // كلمة سر مؤقتة معيّنة من الأدمن/المدير — مفيش أي شاشة قبل ما المستخدم يغيّرها (brief الإنتاج ١.٢)
  if (user.mustChangePassword) {
    return <ForcedPasswordGate user={user} onLogout={onLogout} onDone={(u) => setUser(u)} />;
  }

  if (user.role === "ADMIN") {
    return (
      <AdminPortalShell user={user} onLogout={onLogout} view={adminView} setView={setAdminView} />
    );
  }

  const openStudent = (id: string) => { setStudentId(id); };
  // opts.tab: فتح الحصة على تاب معيّن مباشرة (مثلاً الحضور للـ QR) + عرض الكود بحجم الشاشة
  type SessionLaunchOpts = { tab?: "overview" | "attendance" | "operations" | "review"; qrFullscreen?: boolean };
  const openSession = (id: string, opts?: SessionLaunchOpts) => {
    setSessionLaunch(opts ?? null);
    setSessionId(id);
  };
  const goScanForSession = (id: string) => { setSessionId(null); setSessionOverride(id); setView("scan"); };

  // Focus Mode: الحصة بتتشال من الشل العام خالص، مساحة تركيز مستقلة
  // (مفيش سايدبار ولا تنقل سفلي، بس شريط الحالة والخروج الآمن)
  if (sessionId) {
    return (
      <CapsProvider value={caps}>
        {/* PrintProvider هنا كمان، شاشة الحصة (Focus Mode) كانت بره البروفايدر
            فكل زرار طباعة جواها كان بيتنادي كدالة فاضية (مش شغالة) */}
        <PrintProvider>
          <FocusShell user={user} onExit={() => { setSessionId(null); }}>
            <SessionLiveView
              key={sessionId}
              user={user}
              sessionId={sessionId}
              initialTab={sessionLaunch?.tab}
              qrFullscreen={sessionLaunch?.qrFullscreen}
              onBack={() => { setSessionLaunch(null); setSessionId(null); }}
              onGoScan={() => goScanForSession(sessionId)}
            />
          </FocusShell>
        </PrintProvider>
      </CapsProvider>
    );
  }

  let content: React.ReactNode;
  if (studentId) {
    content = (
      <StudentProfileView
        key={studentId}
        user={user}
        studentId={studentId}
        onBack={() => setStudentId(null)}
      />
    );
  } else {
    switch (view) {
      case "home":
        content = <NovaDashboard user={user} setView={setView} openSession={openSession} goScanForSession={goScanForSession} />;
        break;
      case "today":
        content = <TodayView user={user} setView={setView} openSession={openSession} goScanForSession={goScanForSession} />;
        break;
      case "scan":
        content = (
          <ScanView
            user={user}
            sessionOverride={sessionOverride}
            clearSessionOverride={() => setSessionOverride(null)}
          />
        );
        break;
      case "reception":
        content = (
          <ReceptionTodayView
            user={user}
            openSession={openSession}
            goScanForSession={goScanForSession}
            sessionOverride={sessionOverride}
            clearSessionOverride={() => setSessionOverride(null)}
            setView={(v) => { setView(v); setStudentId(null); setSessionId(null); }}
          />
        );
        break;
      case "payments":
        content = <PaymentsView user={user} />;
        break;
      case "students":
        content = (
          <StudentsView
            user={user}
            openNew={addNewStudent}
            onOpenNewConsumed={() => setAddNewStudent(false)}
            onOpenProfile={openStudent}
          />
        );
        break;
      case "teachers":
        content = <TeachersView user={user} singleTenant={singleTenant} />;
        break;
      case "schedule":
        content = <ScheduleTabsView user={user} openSession={openSession} />;
        break;
      case "groups":
        content = <GroupsView />;
        break;
      case "books":
        content = <BooksView user={user} />;
        break;
      case "ledger":
        content = <LedgerView user={user} />;
        break;
      case "messages":
        content = <MessagesView user={user} />;
        break;
      case "accounting":
        content = <FinanceTabsView user={user} />;
        break;
      case "settings":
        content = (
          <SettingsView
            user={user}
            userModules={userModules}
            singleTenant={singleTenant}
            onBrandingChanged={(center) => setUser({ ...user, center })}
          />
        );
        break;
      case "emergency":
        content = <EmergencyView user={user} />;
        break;
      case "approvals":
        content = <ApprovalsView user={user} />;
        break;
      case "expenses":
        content = <ExpensesView user={user} />;
        break;
      // المرحلة ١: التقارير بقت شاشة مستقلة جوه «الإعدادات والتقارير» — نفس ReportsView
      // اللي كانت شريحة جوه FinanceTabsView (الشريط بيتشال في المرحلة ٢)
      case "reports":
        content = <ReportsView user={user} />;
        break;
      case "private":
        content = <PrivateSessionsView />;
        break;
      case "reglink":
        content = <RegistrationManagerView user={user} />;
        break;
      case "prefs":
        content = <PrefsView isAdmin={(user.role as string) === "ADMIN"} />;
        break;
      case "teachrequests":
        content = <TeacherRequestsView user={user} />;
        break;
      case "myschedule":
        content = <TeacherMyScheduleView user={user} />;
        break;
      case "help":
        content = <GuideView user={user} />;
        break;
      default:
        content = <NovaDashboard user={user} setView={setView} openSession={openSession} goScanForSession={goScanForSession} />;
    }
  }

  const Shell = NovaShell;

  return (
    <CapsProvider value={caps}>
      <PrintProvider>
        <Shell user={user} onLogout={onLogout} view={view} userModules={userModules} setView={(v) => { setView(v); setStudentId(null); setSessionId(null); }}>
          {/* شريط النجاح الدائم، تحت الهيدر على طول، مبيختفيش لوحده */}
          <div className="mb-3">
            <SuccessBarHost />
          </div>
          {/* حركة دخول لكل فيو، المفتاح بيعيد التشغيل مع كل تنقل */}
          <div key={`${view}-${studentId ?? ""}`} className="nk-anim-view">
            <ViewBoundary label={view}>{content}</ViewBoundary>
          </div>
        </Shell>
        {/* Ctrl+K بحث سريع */}
        <CommandPalette
          user={user}
          setView={(v) => { setView(v); setStudentId(null); setSessionId(null); }}
          onOpenStudent={(id) => setStudentId(id)}
        />
        {/* NK+ لمسات النخبة: كونفيتي + إيستر إيغ — بتختفي كلها من قفل الإعدادات */}
        <DelightLayer />
        {/* NK+ إشعارات التحديثات: كارت «وصل تحديث جديد» لكل إصدار — بيختفي من قفل الإعدادات */}
        <WhatsNewLayer />
      </PrintProvider>
    </CapsProvider>
  );
}

function AdminPortalShell({ user, onLogout, view, setView }: {
  user: SessionUser; onLogout: () => void; view: AdminViewId; setView: (v: AdminViewId) => void;
}) {
  const [data, setData] = useState<AdminData | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(() => {
    api<AdminData>("/api/admin").then(setData).catch(() => {});
  }, []);

  useEffect(() => { load(); }, [load, reloadKey]);
  // تغيير الشاشة → رجوع لأعلى: العنوان مايتقصش تحت الهيدر الثابت على الموبايل (2026-11-30)
  useEffect(() => {
    try { window.scrollTo({ top: 0 }); } catch { /* ignore */ }
  }, [view]);
  useEffect(() => { applyCenterBranding(null); }, []);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  return (
    <PrintProvider>
      <AdminShell user={user} onLogout={onLogout} view={view} setView={setView}>
        <div key={view} className="nk-anim-view">
          {view === "centers" && <AdminCentersView data={data} reload={reload} />}
          {view === "accounts" && <AdminAccountsView data={data} reload={reload} />}
          {view === "analytics" && <AdminAnalyticsView />}
          {view === "requests" && <AdminRequestsView data={data} reload={reload} />}
          {view === "subscriptions" && <AdminSubscriptionsView data={data} reload={reload} />}
          {view === "entitlements" && <AdminEntitlementsView data={data} reload={reload} />}
          {view === "students" && <AdminStudentsView data={data} />}
          {view === "billing" && <AdminBillingView data={data} />}
          {view === "teams" && <AdminTeamsView data={data} reload={reload} />}
          {view === "backups" && <AdminBackupsView data={data} />}
          {view === "system" && <AdminSystemView data={data} />}
          {view === "monitor" && <AdminMonitorView data={data} reload={reload} />}
          {view === "seo" && <AdminSeoView />}
        </div>
      </AdminShell>
    </PrintProvider>
  );
}
