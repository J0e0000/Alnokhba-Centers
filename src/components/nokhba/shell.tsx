"use client";

import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import {
  LayoutDashboard, ScanLine, CreditCard, Users, CalendarDays, Layers,
  Calculator, BarChart3, Settings, LogOut, MoreHorizontal, ChevronLeft,
  Building2, BadgeCheck, Receipt, MonitorCog, Activity, GraduationCap, Menu, BookOpen, MessageSquareText, BookText,
  ShieldAlert, UserCog, DatabaseBackup, LifeBuoy, Sparkles, ClipboardCheck, UserPlus,
  CalendarClock, Grid3x3, Presentation, Wallet, CalendarRange, Inbox, CalendarCheck2, BookOpenCheck,
  ConciergeBell, SearchCheck, Moon, Sun, DoorOpen, Link2, SlidersHorizontal,  } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, applyCenterBranding, prefetchApi, userCan, type SessionUser } from "./lib";
import { AlNokhbaMark } from "./shared";
import { BrandLockup, useNkMode } from "./shared";
import { t, useLang } from "@/lib/lang";
import { Tour } from "./tour";
import { loadTourLocal, pushTourProgress, saveTourLocal, startServerToursFetch, tourScopeKey } from "@/lib/tour-state";
import { HelpButton } from "./help";
import { CENTER_TOUR, RECEPTION_TOUR, ADMIN_TOUR } from "./help-content";
import { StaffNotificationsBell } from "./staff-bell";
import { AgentDock } from "./agent";
import { UndoRedoButtons } from "./undo-buttons";
import {
  Sheet, SheetContent, SheetTrigger, SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";

// PERF: تسخين كاش القوائم عند التحويم على التاب، التبديل بيكون لحظي بدل انتظار الشبكة
const VIEW_PREFETCH: Record<string, string> = {
  home: "/api/dashboard",
  today: "/api/today",
  reception: "/api/reception/sessions",
  schedule: "/api/schedule",
  students: "/api/students?pageSize=24",
  payments: "/api/payments",
  groups: "/api/groups",
  books: "/api/books",
  messages: "/api/announcements",
  approvals: "/api/approvals",
  teachers: "/api/teachers",
  accounting: "/api/accounting",
  teachrequests: "/api/teacher-requests?status=PENDING",
  myschedule: "/api/teacher-requests",
};

/* ============================================================
   Tabs Workflow، تبسيط الواجهة:
   - «المالية» تاب واحد فيه كل الفلوس (تحصيل/خزنة/كتب/تقارير)
   - «المدرسين» تاب جديد: حصته الجاية + عدد الطلاب + رسالة + مستحقاته
   - «القاعات والتشغيل» اتبلعت: القاعات جوه الجداول، والطوارئ جوه «اليوم»
============================================================ */

export type ViewId =
  | "home" | "today" | "scan" | "reception" | "payments" | "students" | "schedule"
  | "groups" | "books" | "messages" | "accounting" | "settings"
  | "ledger"
  | "emergency" | "approvals" | "teachers"
  | "teachrequests" | "myschedule"
  | "expenses" | "private" | "reglink"
  | "prefs"
  | "help";

/* ============================================================
   HUBS — بنية التنقل المدموجة (جولة تبسيط القايمة 2026-12):
   ٦ أيقونات في الريل بدل ٢٧ صف، وكل أيقونة بتفتح شاشة رئيسية
   بشرائط تابات داخلية (نفس نمط الشاشات المدموجة FinanceTabsView
   و ScheduleTabsView اللي جوه app.tsx):
   - «استقبال الحضور» هي الرئيسية: فيها الاستقبال + المسح + الجلسات
     الخاصة + لوحة اليوم (الرئيسية القديمة كمكوّن، مش كتاب مستقل)
   - «المالية» تاب واحد وجوه ٤ تابات: الدفع/الحسابات/المصروفات/الأكواد
   - «حصص اليوم» اتبلعت في استقبال الحضور — أي لينك قديم #today
     بيتحوّل لوحده (VIEW_REDIRECT تحت)
============================================================ */

export type HubId = "home" | "reception" | "people" | "finance" | "classes" | "teachers" | "settings";

export type StaffRole = "MANAGER" | "RECEPTIONIST" | "TEACHER";

export type HubDef = {
  id: HubId;
  label: string;
  en: string;
  /** ليفل قصير للناف السفلي في الموبايل، الاسم الطويل كان بيلفّ لسطرين ويطلع بره الشريط */
  short: string;
  enShort: string;
  icon: ReactNode;
  /** الأدوار اللي التاب ده ليها أصلًا — لو مش موجود: متاح للجميع والفلترة النهائية بالـsubs */
  roles?: StaffRole[];
  /** الشاشات جوه التاب — أول واحد هو اللي بيفتح بضغطة على الأيقونة */
  subs: ViewId[];
};

export const HUBS: HubDef[] = [
  /* جولة «حضور اليوم» (مراجعة 28/12 بند ٢٩): تبويب واحد بس — كل اللي كان في
     الأربعة (كروت اليوم · الحضور · الجلسات الخاصة · لوحة اليوم) أقسام جوه
     شاشة واحدة ReceptionTodayView، ولينكات scan/private/home القديمة شغالة
     زي ما هي (deep links) بس مش تابات فوق */
  {
    id: "reception", label: "حضور اليوم", en: "Today's attendance", short: "الحضور", enShort: "Attendance",
    icon: <ConciergeBell className="w-5 h-5" />, roles: ["MANAGER", "RECEPTIONIST"],
    subs: ["reception"],
  },
  { id: "people", label: "الطلاب والتواصل", en: "People", short: "الطلاب", enShort: "People", icon: <Users className="w-5 h-5" />, subs: ["students", "messages"] },
  { id: "finance", label: "المالية", en: "Finance", short: "المالية", enShort: "Finance", icon: <Wallet className="w-5 h-5" />, subs: ["payments", "ledger", "accounting", "expenses", "books"] },
  { id: "classes", label: "مجموعات وجداول", en: "Groups & schedules", short: "المجموعات", enShort: "Groups", icon: <Layers className="w-5 h-5" />, subs: ["groups", "schedule", "myschedule"] },
  { id: "teachers", label: "المدرسين", en: "Teachers", short: "المدرسين", enShort: "Teachers", icon: <Presentation className="w-5 h-5" />, subs: ["teachers", "teachrequests"] },
  { id: "settings", label: "الإعدادات وإدارة المركز", en: "Settings & management", short: "الإعدادات", enShort: "Settings", icon: <Settings className="w-5 h-5" />, subs: ["settings", "approvals", "emergency", "reglink"] },
  // المدرس: الرئيسية بتاعته لوحدها (مش له استقبال حضور) — التاب ده للمدرس بس
  { id: "home", label: "الرئيسية", en: "Home", short: "الرئيسية", enShort: "Home", icon: <LayoutDashboard className="w-5 h-5" />, roles: ["TEACHER"], subs: ["home"] },
];

export const NAV_ICONS: Record<ViewId, ReactNode> = {
  home: <LayoutDashboard className="w-5 h-5" />,
  today: <CalendarClock className="w-5 h-5" />,
  scan: <ScanLine className="w-5 h-5" />,
  reception: <ConciergeBell className="w-5 h-5" />,
  payments: <CreditCard className="w-5 h-5" />,
  students: <Users className="w-5 h-5" />,
  schedule: <CalendarDays className="w-5 h-5" />,
  groups: <Layers className="w-5 h-5" />,
  books: <BookOpen className="w-5 h-5" />,
  ledger: <BookText className="w-5 h-5" />,
  messages: <MessageSquareText className="w-5 h-5" />,
  accounting: <Calculator className="w-5 h-5" />,
  settings: <Settings className="w-5 h-5" />,
  emergency: <ShieldAlert className="w-5 h-5" />,
  approvals: <ClipboardCheck className="w-5 h-5" />,
  teachers: <Presentation className="w-5 h-5" />,
  teachrequests: <Inbox className="w-5 h-5" />,
  myschedule: <CalendarCheck2 className="w-5 h-5" />,
  expenses: <Receipt className="w-5 h-5" />,
  private: <DoorOpen className="w-5 h-5" />,
  reglink: <Link2 className="w-5 h-5" />,
  prefs: <SlidersHorizontal className="w-5 h-5" />,
  help: <BookOpenCheck className="w-5 h-5" />,
};

/* الإنجليزي — تقييم وقت الرسم عبر navLabel()/navShort() (اللغة بتتغير من غير reload) */
const EN_NAV: Record<ViewId, string> = {
  home: "Home", today: "Today", scan: "Attendance", reception: "Today's attendance",
  payments: "Collections", students: "Students", schedule: "Schedule", groups: "Groups",
  books: "Books & codes", messages: "Messages", accounting: "Accounts", settings: "Settings",
  ledger: "Ledger",
  emergency: "Emergency", approvals: "Approvals", teachers: "Teachers",
  teachrequests: "Teacher requests", myschedule: "My schedule",
  expenses: "Expenses", private: "Private sessions", reglink: "Self registration",
  prefs: "My preferences",
  help: "Guide & FAQ",
};

export function navLabel(v: ViewId | string): string {
  return t(NAV_LABELS[v as ViewId] ?? (v as string), EN_NAV[v as ViewId] ?? NAV_LABELS[v as ViewId] ?? (v as string));
}

/* ليفل قصير إنجليزي لناف الموبايل */
const EN_SHORT: Partial<Record<string, string>> = {
  centers: "Centers", analytics: "Analytics", requests: "Requests", subscriptions: "Subs",
  entitlements: "Sections", students: "Students", billing: "Billing", teams: "Teams",
  backups: "Backups", system: "System", monitor: "Monitor",
};

export function navShort(v: ViewId | string): string {
  const ar = ADMIN_SHORT_LABELS[v as AdminViewId] ?? NAV_LABELS[v as ViewId] ?? (v as string);
  const en = EN_SHORT[v as string] ?? EN_NAV[v as ViewId] ?? ar;
  return t(ar, en);
}

export const NAV_LABELS: Record<ViewId, string> = {
  home: "الرئيسية",
  today: "حصص اليوم",
  scan: "الحضور",
  reception: "حضور اليوم",
  payments: "تحصيل",
  students: "الطلاب",
  schedule: "الجداول",
  groups: "المجموعات",
  books: "الأكواد والكتب",
  ledger: "الدفتر المالي",
  messages: "الرسائل",
  accounting: "الحسابات",
  settings: "الإعدادات",
  emergency: "الطوارئ",
  approvals: "الموافقات",
  teachers: "المدرسين",
  teachrequests: "طلبات المدرسين",
  myschedule: "جدولي",
  expenses: "المصروفات",
  private: "الجلسات الخاصة",
  reglink: "التسجيل الذاتي",
  prefs: "تفضيلاتي",
  help: "الدليل والأسئلة",
};

/** ليفل قصير لناف الأدمن في الموبايل، نفس الحكاية */
const ADMIN_SHORT_LABELS: Partial<Record<AdminViewId, string>> = {
  centers: "السناتر",
  accounts: "الحسابات",
  analytics: "التحليلات",
  requests: "الطلبات",
  subscriptions: "الاشتراكات",
  entitlements: "الأقسام",
  students: "الطلاب",
  billing: "الفوترة",
  teams: "الفرق",
  backups: "النسخ",
  system: "النظام",
  monitor: "المراقبة",
  seo: "SEO",
};

/** الوظائف المسموحة لكل دور، نفس قواعد النظام القديم بالظبط
 *  الاستقبال: «التقارير» مش في القائمة تاريخيًا، بس كانت متاحة بالرابط المباشر
 *  للي عنده VIEW_REPORTS (الافتراضي)، دلوقتي الناف بيعكس الصلاحية الفعلية بدل ما يحجبها جامد
 *  (المدير بياخد كل شاشات الـHUBS — الطوارئ والموافقات بقوا جوه تاب الإعدادات وإدارة المركز) */
const ROLE_ALLOWED: Record<StaffRole, ViewId[]> = {
  // المدير: كل الشاشات — بالاسم الصريح بعد دمج الاستقبال (الحضور/الجلسات/لوحة اليوم
  // مش تابات فوق بعد كده، بس لينكاتها المباشرة لسه شغالة)
  MANAGER: [
    "reception", "scan", "private", "home",
    "students", "messages", "payments", "ledger", "accounting", "expenses", "books",
    "groups", "schedule", "myschedule", "teachers", "teachrequests",
    "settings", "approvals", "emergency", "reglink", "prefs", "help",
  ],
  RECEPTIONIST: ["reception", "scan", "private", "home", "students", "messages", "payments", "books", "expenses", "schedule", "teachers", "teachrequests", "prefs"],
  // المدرس: home + رسايله + الجداول + جدولي (السيرفر بيفرض ملكية كل حاجة)
  TEACHER: ["home", "messages", "schedule", "myschedule", "prefs"],
};

/** مُصدّرة كمان لواجهة Nova، نفس قواعد الأدوار بالظبط بدون تكرار المنطق */
export function tabsForRole(role: StaffRole): HubDef[] {
  const allowed = ROLE_ALLOWED[role] ?? ROLE_ALLOWED.RECEPTIONIST;
  return HUBS
    .filter((h) => !h.roles || h.roles.includes(role))
    .map((h) => ({ ...h, subs: h.subs.filter((s) => allowed.includes(s)) }))
    .filter((h) => h.subs.length > 0);
}

export function hubOfView(view: ViewId, role: StaffRole): HubDef | null {
  return tabsForRole(role).find((h) => h.subs.includes(view)) ?? null;
}

/** لينكات قديمة/عميقة بعد الدمج — «حصص اليوم» بقت جزء من استقبال الحضور */
export const VIEW_REDIRECT: Partial<Record<ViewId, ViewId>> = {
  today: "reception",
};

/** ليفل التاب للعرض: لو التاب فيه شاشة واحدة بس بعد فلترة الدور، اسم الشاشة نفسه أوضح */
export function hubTitle(hub: HubDef): string {
  return hub.subs.length === 1 ? navLabel(hub.subs[0]) : t(hub.label, hub.en);
}

/** ليفل التاب القصير لناف الموبايل، بنفس منطق hubTitle */
export function hubShort(hub: HubDef): string {
  return hub.subs.length === 1 ? navShort(hub.subs[0]) : t(hub.short, hub.enShort);
}

/** خريطة الشاشة ← قسم المنتج المسؤول عنها، عشان إخفاء الأقسام المقفولة للحساب */
export const VIEW_TO_MODULE: Partial<Record<ViewId, import("@/lib/modules").ModuleKey>> = {
  scan: "attendance",
  payments: "finance",
  accounting: "finance",
  students: "students",
  groups: "students",
  schedule: "sessions",
  books: "books",
  ledger: "finance",
  messages: "communications",
  settings: "settings",
};

/** خريطة الشاشة ← الصلاحية الدقيقة المطلوبة عشان تتعرض في الناف أصلًا.
 *  السيرفر بيفحص دايمًا، ده بس عشان الناف ميوعدش بلينك هيترفض منه.
 *  المدير عنده كل الصلاحيات فمايتأثرش، والاستقبال الافتراضي فيه VIEW_REPORTS أصلاً.
 *  التقارير ادمجت جوه شاشة الحسابات — نفس صلاحية VIEW_REPORTS بتفحص على مستوى التاب. */
export const VIEW_TO_PERM: Partial<Record<ViewId, string>> = {
  // عرض فقط — الفحص الفعلي على السيرفر دايمًا
  expenses: "VIEW_REPORTS", // إضافة المصروف بصلاحية ADD_EXPENSE — العرض للجميع بصلاحية التقارير
  private: "START_SESSION", // فتح/قفل الجلسات الخاصة — العرض للمدرس مش موجود أصلًا في الناف
};
// ============================= Admin shell =============================

export type AdminViewId = "centers" | "accounts" | "subscriptions" | "analytics" | "students" | "billing" | "system" | "monitor" | "teams" | "backups" | "requests" | "entitlements" | "seo";

export const ADMIN_NAV: { id: AdminViewId; label: string; icon: ReactNode }[] = [
  { id: "centers", label: "السناتر", icon: <Building2 className="w-5 h-5" /> },
  { id: "accounts", label: "الحسابات", icon: <Users className="w-5 h-5" /> },
  { id: "analytics", label: "تحليلات المنصة", icon: <Activity className="w-5 h-5" /> },
  { id: "requests", label: "طلبات الانضمام", icon: <UserPlus className="w-5 h-5" /> },
  { id: "subscriptions", label: "الاشتراكات", icon: <BadgeCheck className="w-5 h-5" /> },
  { id: "entitlements", label: "الأقسام والميزات", icon: <Grid3x3 className="w-5 h-5" /> },
  { id: "students", label: "الطلاب", icon: <GraduationCap className="w-5 h-5" /> },
  { id: "billing", label: "الفوترة", icon: <Receipt className="w-5 h-5" /> },
  { id: "teams", label: "الفرق", icon: <UserCog className="w-5 h-5" /> },
  { id: "backups", label: "النسخ الاحتياطية", icon: <DatabaseBackup className="w-5 h-5" /> },
  { id: "system", label: "النظام", icon: <MonitorCog className="w-5 h-5" /> },
  { id: "monitor", label: "المراقبة", icon: <Activity className="w-5 h-5" /> },
  { id: "seo", label: "مركز SEO", icon: <SearchCheck className="w-5 h-5" /> },
];

export function AdminShell({
  user, onLogout, children, view, setView,
}: {
  user: SessionUser;
  onLogout: () => void;
  children: ReactNode;
  view: AdminViewId;
  setView: (v: AdminViewId) => void;
}) {
  useEffect(() => {
    applyCenterBranding(null); // platform identity = AlNokhba navy/gold الرسمي
  }, []);

  // ===== الجولة التعليمية للأدمن — إكمال واستكمال (محلي + سيرفر) =====
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStart, setTourStart] = useState(0);
  const tourScope = tourScopeKey("admin", user.id);
  // المظهر: فاتح/داكن — خيار المظهر الوحيد (2026-11-30) — الزر السريع في الهيدر يوصل لكل شاشة
  const { mode, toggle } = useNkMode();
  useLang();
  useEffect(() => {
    const t = setTimeout(() => {
      const automated = typeof navigator !== "undefined" && (navigator as Navigator & { webdriver?: boolean }).webdriver === true;
      if (automated) return;
      const local = loadTourLocal(tourScope);
      if (local?.done || local?.snooze) return;
      void startServerToursFetch(user.id).then((tours) => {
        const server = tours?.[tourScope];
        if (server?.done) { saveTourLocal(tourScope, { done: true }); return; }
        const step = Math.max(local?.step ?? 0, server?.step ?? 0);
        setTourStart(step);
        setTourOpen(true);
      });
    }, 700);
    return () => clearTimeout(t);
  }, [tourScope, user.id]);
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
    pushTourProgress(user.id, tourScope, { done: true, v: 1 });
  };
  const skipTour = () => {
    setTourOpen(false);
    const step = loadTourLocal(tourScope)?.step ?? 0;
    saveTourLocal(tourScope, { step, snooze: true });
  };
  // الجولة شغّالة = كارت التحديثات التلقائي يتأجل بعد ما تخلص (واحدة ورا التانية — 2026-11-30)
  useEffect(() => {
    try { window.dispatchEvent(new CustomEvent("nk-tour-state", { detail: { active: tourOpen } })); } catch { /* ignore */ }
  }, [tourOpen]);

  async function logout() {
    try { await api("/api/auth", { method: "DELETE" }); } catch { /* ignore */ }
    onLogout();
  }

  // إشعار «طلب انضمام» → افتح تاب طلبات الانضمام على طول
  useEffect(() => {
    const onNavAdmin = (e: Event) => {
      const detail = (e as CustomEvent<{ view: AdminViewId }>).detail;
      if (detail?.view) setView(detail.view);
    };
    window.addEventListener("nk-navigate-admin", onNavAdmin);
    return () => window.removeEventListener("nk-navigate-admin", onNavAdmin);
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="nk-glass-bar sticky top-0 z-40 print:hidden nk-safe-top">
        <div className="mx-auto max-w-7xl px-3 md:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrandLockup kind="ar-horizontal" size={34} />
            <div className="leading-tight hidden sm:block">
              <p className="text-[10px] md:text-[11px] text-muted-foreground font-bold">Admin Portal</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden md:flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs font-bold">
              <span className="w-7 h-7 rounded-full nk-brand-grad text-white grid place-items-center text-[11px]">أد</span>
              {user.name}
            </span>
            <Button variant="outline" size="icon" onClick={toggle} aria-label={mode === "dark" ? t("الوضع الفاتح", "Light mode") : t("الوضع الداكن", "Dark mode")} aria-pressed={mode === "dark"} className="rounded-xl h-10 w-10 bg-card">
              {mode === "dark" ? <Sun className="w-4.5 h-4.5" /> : <Moon className="w-4.5 h-4.5" />}
            </Button>
            <StaffNotificationsBell variant="admin" />
            <Button variant="outline" size="icon" onClick={logout} aria-label={t("تسجيل الخروج", "Sign out")} className="rounded-xl h-10 w-10 bg-card">
              <LogOut className="w-4.5 h-4.5" />
            </Button>
          </div>
        </div>
        <div className="nk-brand-hairline" aria-hidden />
      </header>

      <div className="mx-auto max-w-7xl w-full flex-1 flex gap-6 px-3 md:px-6 py-4 md:py-6">
        <aside className="hidden lg:flex flex-col gap-1.5 w-56 shrink-0 sticky top-24 self-start print:hidden">
          {ADMIN_NAV.map((n) => (
            <button
              key={n.id}
              data-tour={`nav-${n.id}`}
              onClick={() => setView(n.id)}
              className={cn(
                "flex items-center gap-3 rounded-xl px-4 py-3 text-[15px] font-bold transition w-full",
                view === n.id ? "nk-brand-grad text-white shadow-md" : "text-foreground/80 hover:bg-muted"
              )}
            >
              {n.icon}
              <span>{n.label}</span>
              {view === n.id ? (
                <span className="ms-auto w-2.5 h-3.5 nk-portal-mark" aria-hidden />
              ) : (
                <ChevronLeft className="w-4 h-4 ms-auto text-muted-foreground/50" />
              )}
            </button>
          ))}
        </aside>

        <main className="flex-1 min-w-0 pb-40 lg:pb-6">
          {/* mobile admin tabs */}
          <div className="lg:hidden flex gap-2 overflow-x-auto nk-scroll pb-3 -mx-1 px-1 mb-2">
            {ADMIN_NAV.map((n) => (
              <button
                key={n.id}
                onClick={() => setView(n.id)}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-bold whitespace-nowrap transition",
                  view === n.id ? "nk-brand-grad text-white border-transparent" : "bg-card border-border text-muted-foreground"
                )}
              >
                <span className="scale-90">{n.icon}</span>
                {n.label}
              </button>
            ))}
          </div>
          {children}
        </main>
      </div>

      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 nk-bottom-nav print:hidden" style={{ paddingBottom: "max(env(safe-area-inset-bottom), 4px)" }} aria-label={t("التنقل", "Navigation")}>
        <div className="grid grid-cols-5 h-16">
          {ADMIN_NAV.slice(0, 4).map((n) => (
            <button key={n.id} onClick={() => setView(n.id)}
              className={cn("flex flex-col items-center justify-center gap-1 text-[10px] font-bold min-w-0 px-0.5", view === n.id ? "nk-brand-text" : "text-muted-foreground")}>
              {n.icon}
              <span className="whitespace-nowrap overflow-hidden text-ellipsis max-w-full leading-none">{ADMIN_SHORT_LABELS[n.id] ?? n.label}</span>
            </button>
          ))}
          <Sheet>
            <SheetTrigger className="flex flex-col items-center justify-center gap-1 text-[10px] font-bold text-muted-foreground">
              <Menu className="w-5 h-5" />
              <span>{t("المزيد", "More")}</span>
            </SheetTrigger>
            <SheetContent side="bottom" className="rounded-t-3xl px-4 pb-8 pt-3">
              <SheetTitle className="text-start mb-2">القايمة</SheetTitle>
              <div className="grid gap-2">
                {ADMIN_NAV.slice(4).map((n) => (
                  <button key={n.id} data-tour={`nav-${n.id}`} onClick={() => setView(n.id)}
                    className="flex items-center gap-3 rounded-xl px-4 py-3 text-[15px] font-bold bg-muted/60">
                    {n.icon}
                    {navLabel(n.id)}
                  </button>
                ))}
                <button onClick={logout} className="flex items-center gap-3 rounded-xl px-4 py-3 text-[15px] font-bold text-rose-600 bg-rose-50">
                  <LogOut className="w-5 h-5" /> {t("تسجيل خروج", "Sign out")}
                </button>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </nav>

      {/* الجولة + المساعدة */}
      <Tour steps={ADMIN_TOUR} open={tourOpen} initialStep={tourStart} onStepChange={(i) => { saveTourLocal(tourScope, { step: i }); pushTourProgress(user.id, tourScope, { step: i }); }} onClose={skipTour} onFinish={finishTour} onNavigate={(v) => setView(v as AdminViewId)} />
      <HelpButton view={`admin-${view}`} viewLabel={`Admin · ${navShort(view)}`} role="ADMIN" />
    </div>
  );
}
