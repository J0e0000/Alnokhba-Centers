"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, CheckCheck, ClipboardCheck, UserPlus, Scale, Loader2, UserCheck, Send, ChevronDown, GraduationCap, Inbox, CalendarCheck2, LayoutList, MessageSquareText } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, formatDateTimeAR } from "./lib";
import { t } from "@/lib/lang";
import { NotificationsCenter } from "./notifications-center";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";

/* ============================================================
   جرس إشعارات الموظفين (مدير/أدمن/استقبال)
   ------------------------------------------------------------
   - بولينج كل 15 ثانية + فورًا مع حدث nk-staff-notifs
     (طلب موافقة جديد بيوصله في ثانية من إنشائه).
   - البادج بيبان عدد غير المقروء.
   - الضغط على الإشعار بيوصل للشاشة المطلوبة.
============================================================ */

type StaffNotif = {
  id: string;
  type: "APPROVAL_REQUEST" | "APPROVAL_DECIDED" | "SIGNUP_REQUEST" | "SYSTEM" | string;
  title: string;
  body: string;
  link: string | null;
  refId: string | null;
  read: boolean;
  createdAt: string;
};

const TYPE_ICON: Record<string, React.ReactNode> = {
  APPROVAL_REQUEST: <ClipboardCheck className="w-4 h-4" />,
  APPROVAL_DECIDED: <Scale className="w-4 h-4" />,
  SIGNUP_REQUEST: <UserPlus className="w-4 h-4" />,
  ATTENDANCE: <UserCheck className="w-4 h-4" />,
  PUBLISH: <Send className="w-4 h-4" />,
  ENROLLMENT: <GraduationCap className="w-4 h-4" />,
  TEACHER_REQUEST: <Inbox className="w-4 h-4" />,
  TEACHER_REQUEST_DECIDED: <CalendarCheck2 className="w-4 h-4" />,
  TEACHER_MESSAGE: <MessageSquareText className="w-4 h-4" />,
  SYSTEM: <Bell className="w-4 h-4" />,
};

export function StaffNotificationsBell({ variant = "center" }: { variant?: "center" | "admin" }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<StaffNotif[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [primed, setPrimed] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // بند ١١: مركز التنبيهات — الشاشة الكاملة بتتفتح من الجرس
  const [centerOpen, setCenterOpen] = useState(false);
  const [viewerRole, setViewerRole] = useState<string>("");

  const load = useCallback(async () => {
    try {
      const d = await api<{ unread: number; notifications: StaffNotif[]; viewerRole?: string }>("/api/notifications/staff", { silent: true });
      setItems(d.notifications);
      setUnread(d.unread);
      if (d.viewerRole) setViewerRole(d.viewerRole);
      setPrimed(true);
    } catch { /* silent */ }
  }, []);

  // بولينج سريع: 15 ثانية + فورًا مع أي حدث جديد
  useEffect(() => {
    const first = setTimeout(() => void load(), 0); // أول تحميل، مؤجلة عشان مفيش setState متزامن جوه الإيفكت
    const t = setInterval(load, 15_000);
    const onFocus = () => void load();
    const onEvt = () => void load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("nk-staff-notifs", onEvt);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("nk-staff-notifs", onEvt);
    };
  }, [load]);

  async function markAll() {
    try {
      await api("/api/notifications/staff", { method: "POST", body: { action: "readAll" }, silent: true });
      setItems((list) => list.map((n) => ({ ...n, read: true })));
      setUnread(0);
    } catch { /* silent */ }
  }

  async function markOne(id: string) {
    try {
      await api("/api/notifications/staff", { method: "POST", body: { action: "read", id }, silent: true });
      setItems((list) => list.map((n) => (n.id === id ? { ...n, read: true } : n)));
      setUnread((u) => Math.max(0, u - 1));
    } catch { /* silent */ }
  }

  async function onPick(n: StaffNotif) {
    if (!n.read) void markOne(n.id);
    setOpen(false);
    if (!n.link) return;
    // بند ٩ (برومبت الإصلاح): لينك حصة "today:<sessionId>" → فتح الحصة نفسها على طول
    // (نفس فعالية «افتح الحصة الشغالة» — مش مجرد نقل لشاشة حصص اليوم)
    const [view, sub] = n.link.split(":");
    if (view === "today" && sub) {
      window.dispatchEvent(new CustomEvent("nk-open-session", { detail: { id: sub } }));
      return;
    }
    if (sub) {
      try { sessionStorage.setItem("nk-msg-section", sub); } catch { /* private mode */ }
    } else if (view === "messages") {
      // أ-٣: لينكات قديمة من غير قسم — ترحيل وقت الضغط من الجرس كمان مش من المركز بس
      // (مراجعة اللايف 29/12 15:05 بند ١): للمدير بس، لو فيه رسالة مدرس مستنية نفتح على رسائل المدرسين،
      // والنداء فشل أو مفيش مستني → القسم الافتراضي زي النهاردة
      if (viewerRole === "MANAGER") {
        try {
          const d = await api<{ pendingCount: number }>("/api/teacher-messages", { silent: true });
          if (d.pendingCount > 0) {
            try { sessionStorage.setItem("nk-msg-section", "teachers"); } catch { /* private mode */ }
            window.dispatchEvent(new CustomEvent("nk-msg-section-changed", { detail: { section: "teachers" } }));
          }
        } catch { /* فشل النداء → القسم الافتراضي */ }
      }
    }
    // center: "approvals" | "payments"، admin: "requests" | "centers" ...
    if (variant === "admin") {
      window.dispatchEvent(new CustomEvent("nk-navigate-admin", { detail: { view } }));
    } else {
      window.dispatchEvent(new CustomEvent("nk-navigate", { detail: { view } }));
    }
  }

  /** التفاصيل، فتح/قفل نص الإشعار كامل في مكانه من غير ما تغادر البوب أوفر */
  function toggleDetails(id: string) {
    setExpandedId((cur) => (cur === id ? null : id));
    const n = items.find((x) => x.id === id);
    if (n && !n.read) void markOne(n.id);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          aria-label={unread > 0 ? t("الإشعارات", `Notifications, ${unread} unread`) : t("الإشعارات", "Notifications")}
          className="relative rounded-xl h-10 w-10 border-border bg-card"
          data-tour="staff-bell"
        >
          <Bell className="w-4.5 h-4.5" />
          {unread > 0 && (
            <span className="absolute -top-1 -end-1 min-w-[18px] h-[18px] rounded-full bg-rose-600 text-white text-[10px] font-extrabold grid place-items-center px-1 nk-anim-tab">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[22rem] p-0 rounded-2xl border-border shadow-xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/40 rounded-t-2xl">
          <h3 className="text-sm font-extrabold flex items-center gap-1.5">
            <Bell className="w-4 h-4 text-muted-foreground" /> الإشعارات
            {unread > 0 && <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">({unread} جديد)</span>}
          </h3>
          <div className="flex items-center gap-2">
            {unread > 0 && (
              <button onClick={markAll} className="text-[11px] font-extrabold nk-brand-text hover:underline flex items-center gap-1">
                <CheckCheck className="w-3.5 h-3.5" /> قراءة الكل
              </button>
            )}
            {/* بند ١١: زرار الشاشة الكاملة — فلاتر + رسايل الأهل + إعلانات الطلاب */}
            <button
              onClick={() => { setOpen(false); setCenterOpen(true); }}
              title="مركز التنبيهات — فلاتر ورسايل الأهل وإعلانات الطلاب"
              className="rounded-lg border border-border bg-card px-2 py-1 text-[11px] font-extrabold hover:bg-muted flex items-center gap-1"
            >
              <LayoutList className="w-3.5 h-3.5" /> المركز
            </button>
          </div>
        </div>
        <div className="max-h-96 overflow-y-auto nk-scroll">
          {!primed ? (
            <div className="py-10 grid place-items-center text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-10 text-center text-xs font-bold text-muted-foreground">
              مفيش إشعارات لسه، طلبات الموافقة وطلبات الانضمام هتظهر هنا فورًا.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((n) => {
                const expanded = expandedId === n.id;
                return (
                  <li key={n.id} className={cn(!n.read && "bg-sky-50/60 dark:bg-sky-950/60")}>
                    <div className="flex items-start gap-3 px-4 py-3">
                      <button
                        onClick={() => onPick(n)}
                        className={cn(
                          "w-8 h-8 rounded-xl grid place-items-center shrink-0 transition",
                          !n.read ? "nk-brand-grad text-white" : "bg-muted text-muted-foreground",
                        )}
                        aria-label={n.title}
                      >
                        {TYPE_ICON[n.type] ?? TYPE_ICON.SYSTEM}
                      </button>
                      <div className="flex-1 min-w-0">
                        <button onClick={() => onPick(n)} className="w-full text-start">
                          <span className="block text-[13px] font-extrabold">{n.title}</span>
                          <span className={cn(
                            "block text-[11px] text-muted-foreground font-semibold leading-relaxed",
                            !expanded && "line-clamp-2",
                          )}>{n.body}</span>
                        </button>
                        {expanded && n.link && (
                          <button
                            onClick={() => onPick(n)}
                            className="mt-1.5 text-[11px] font-extrabold nk-brand-text hover:underline flex items-center gap-1"
                          >
                            فتح الشاشة المرتبطة ←
                          </button>
                        )}
                        <span className="block text-[10px] text-muted-foreground/80 font-bold mt-0.5">
                          {formatDateTimeAR(n.createdAt)}
                        </span>
                      </div>
                      <div className="flex flex-col items-center gap-1 shrink-0">
                        <button
                          onClick={() => toggleDetails(n.id)}
                          className="w-6 h-6 rounded-lg grid place-items-center text-muted-foreground hover:bg-muted transition"
                          aria-label={expanded ? "اقفل التفاصيل" : "التفاصيل"}
                          title={expanded ? "اقفل التفاصيل" : "شوف التفاصيل كلها"}
                        >
                          <ChevronDown className={cn("w-4 h-4 transition-transform", expanded && "rotate-180")} />
                        </button>
                        {!n.read && <span className="w-2 h-2 rounded-full bg-rose-500" aria-hidden />}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverContent>
      <NotificationsCenter open={centerOpen} onClose={() => setCenterOpen(false)} user={{ role: viewerRole }} />
    </Popover>
  );
}
