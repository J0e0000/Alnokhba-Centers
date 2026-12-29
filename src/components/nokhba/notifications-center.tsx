"use client";

/* ============================================================
   مركز التنبيهات (بند ١١ — الجزء التاني، المالك ٢٨/١٢ ١٨:١٠)
   ------------------------------------------------------------
   شاشة واحدة ب٣ تبويبات:
   · إشعاراتي (StaffNotification) — للكل: فلاتر النوع/المقروء/التاريخ/بحث + تحميل المزيد
   · رسايل الأهل (NotificationAttempt) — بحالتها الحقيقية: PENDING محضرة ومستنية
     إرسال يدوي · OPENED · SENT · FAILED بسبب واضح + زرار واتساب لكل سطر.
     ممنوع أي نص يقول «اتبعتت» من غير تأكيد — الحالة هنا هي الحقيقة.
   · إعلانات الطلاب (StudentNotification مجمّعة) — للمدير بس.
   الباج = عدد غير المقروء من نفس الليستة المفلترة، وبيتحدث لحظيًا بعد أي تعليم.
   التعليم: مقروء فردي + الكل + إرجاع كغير مقروء.
============================================================ */

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Bell, BellOff, BellRing, CheckCheck, ChevronDown, ClipboardCheck, UserPlus, Scale, UserCheck, Send,
  GraduationCap, Inbox, CalendarCheck2, CalendarClock, Loader2, Search, MessageCircle, RotateCcw,
  Users, Megaphone, X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, formatDateOf, formatTimeISO12 } from "./lib";
import { toWaNumber } from "@/lib/wa-number";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";

/* ─────────────────────────── أنواع ─────────────────────────── */

type StaffNotif = {
  id: string; type: string; title: string; body: string;
  link: string | null; refId: string | null; read: boolean; createdAt: string;
};

type ParentAttempt = {
  id: string; template: string; status: "PENDING" | "OPENED" | "SENT" | "FAILED";
  recipient: string; createdAt: string; error: string | null; body: string;
  student: { name: string; code: string } | null;
};

type StudentAgg = { type: string; title: string; count: number; unread: number; lastAt: string | null };

const STAFF_TYPE_LABEL: Record<string, string> = {
  APPROVAL_REQUEST: "طلب موافقة",
  APPROVAL_DECIDED: "قرار موافقة",
  SIGNUP_REQUEST: "طلب انضمام",
  ATTENDANCE: "حضور",
  PUBLISH: "نشر",
  ENROLLMENT: "تسجيل",
  TEACHER_REQUEST: "طلب مدرس",
  TEACHER_REQUEST_DECIDED: "قرار طلب مدرس",
  SCHEDULE_CHANGE: "تغيير حصة",
  TEACHER_MESSAGE: "رسالة مدرس",
  SYSTEM: "النظام",
};

const STAFF_TYPES = Object.keys(STAFF_TYPE_LABEL);

const STUDENT_TYPE_LABEL: Record<string, string> = {
  ANNOUNCEMENT: "إعلان",
  SCHEDULE_CHANGE: "تغيير جدول",
  TIME_CHANGE: "تغيير ميعاد",
  LOCATION_CHANGE: "تغيير مكان",
  PAYMENT: "دفعة",
  REFUND: "استرداد",
  ADJUSTMENT: "تسوية",
  ATTENDANCE: "حضور",
  WALLET: "محفظة",
  QUIZ: "كويز",
};

const STUDENT_TYPES = Object.keys(STUDENT_TYPE_LABEL);

const PARENT_STATUS_META: Record<ParentAttempt["status"], { label: string; cls: string }> = {
  PENDING: { label: "محضرة — مستنية إرسال يدوي", cls: "bg-muted text-muted-foreground border-border" },
  OPENED: { label: "اتفتح واتساب", cls: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300" },
  SENT: { label: "اتبعتت ✓ (مؤكدة يدوي)", cls: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" },
  FAILED: { label: "فشلت", cls: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:border-rose-900 dark:text-rose-300" },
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
  SCHEDULE_CHANGE: <CalendarClock className="w-4 h-4" />,
  TEACHER_MESSAGE: <MessageCircle className="w-4 h-4" />,
  SYSTEM: <Bell className="w-4 h-4" />,
};

/** فتح واتساب برسالة جاهزة — نفس قاعدة تسليم wa.me اليدوي (مفيش إرسال آلي) */
function waLink(phone: string, body: string): string {
  const p = toWaNumber(phone) ?? "";
  return p ? `https://wa.me/${p}?text=${encodeURIComponent(body)}` : "";
}

function notifyBellRefresh() {
  window.dispatchEvent(new CustomEvent("nk-staff-notifs"));
}

/* ─────────────── برومبت V2: إشعارات النظام (Push) للموظف ─────────────── */

type PushPerm = "granted" | "default" | "denied" | "unsupported" | "ios-browser";

function pushIsIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  // آيفون؟ (الآيباد بيتنكر إنه ماك، بنكشفه باللمس — نفس منطق البورتال)
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function pushIsStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches
    || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

function pushPermission(): PushPerm {
  if (typeof Notification === "undefined" || !("serviceWorker" in navigator)) {
    if (pushIsIOS() && !pushIsStandalone()) return "ios-browser";
    return "unsupported";
  }
  const p = Notification.permission;
  return p === "granted" ? "granted" : p === "denied" ? "denied" : "default";
}

/** مفتاح الـVAPID العام من base64url → Uint8Array (نفس منطق بورتال الطالب) */
function pushKeyToUint8(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

/**
 * برومبت V2 بند ٤: زرار «فعّل الإشعارات» للموظف — بحالات واضحة:
 * مفعّل / مش مفعّل / مرفوض من المتصفح (مع خطوات فتح إعدادات الموقع) / مش مدعوم.
 * الصلاحية بتتطلب من ضغطة مستخدم — مفيش طلب أوتوماتيك. نفس منطق البورتال بالظبط
 * بس على /api/notifications/push (جلسة موظف أو بورتال مدرس).
 */
export function PushNotifyCard({ compact = false }: { compact?: boolean }) {
  const [perm, setPerm] = useState<PushPerm>("default");
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const p = pushPermission();
      if (!alive) return;
      setPerm(p);
      if (p === "granted") {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = reg ? await reg.pushManager.getSubscription() : null;
          if (alive) setSubscribed(!!sub);
        } catch { /* ignore */ }
      }
      if (alive) setReady(true);
    })();
    return () => { alive = false; };
  }, []);

  /** تفعيل — الصلاحية بتتطلب هنا من الضغطة نفسها (user gesture) */
  async function enable() {
    if (busy) return;
    const p = pushPermission();
    if (p === "ios-browser") {
      toast.info("على الآيفون: زرار المشاركة ← «إضافة إلى الشاشة الرئيسية» ← افتح التطبيق من الأيقونة وفعّل التنبيهات من هنا.", { duration: 9000 });
      return;
    }
    if (p === "unsupported") { toast.info("المتصفح ده مش بيدعم الإشعارات، النظام شغال عادي من غيرها."); return; }
    setBusy(true);
    try {
      const asked = p === "default" ? await Notification.requestPermission() : Notification.permission;
      if (asked !== "granted") {
        setPerm("denied");
        toast.info("تمام — النظام شغال عادي، والإشعارات جوه التطبيق زي ما هي.");
        return;
      }
      setPerm("granted");
      const keys = await api<{ publicKey: string | null; linked?: boolean }>("/api/notifications/push", { silent: true });
      if (!keys.publicKey) throw new Error("no key");
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: pushKeyToUint8(keys.publicKey) as unknown as BufferSource,
      });
      await api("/api/notifications/push", { method: "POST", body: { subscription: sub.toJSON() }, silent: true });
      setSubscribed(true);
      toast.success("تم تفعيل الإشعارات — هتوصلك حتى لو الموقع مقفول.");
    } catch {
      toast.error("حصلت مشكلة في تفعيل الإشعارات، جرب تاني.");
    } finally {
      setBusy(false);
    }
  }

  /** إيقاف — إلغاء الاشتراك المحلي + المسح من السيرفر (best-effort) */
  async function disable() {
    if (busy) return;
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      const endpoint = sub?.endpoint;
      if (sub) await sub.unsubscribe();
      if (endpoint) {
        await api(`/api/notifications/push?endpoint=${encodeURIComponent(endpoint)}`, { method: "DELETE", silent: true });
      }
      setSubscribed(false);
      toast.info("الإشعارات اتقفلت على الجهاز ده.");
    } catch { /* best-effort */ }
    finally { setBusy(false); }
  }

  if (!ready) return null;

  const line: Record<PushPerm, string> = {
    granted: "الإشعارات مفعّلة على الجهاز ده — توصلك حتى لو الموقع مقفول.",
    default: "فعّل الإشعارات عشان توصلك كإشعار نظام فوري (ويندوز/موبايل) حتى لو الموقع مقفول.",
    denied: "الإشعارات مرفوضة من المتصفح — افتح إعدادات الموقع (أيقونة القفل جنب عنوان الموقع) وفعّل «الإشعارات»، وبعدها حدّث الصفحة.",
    unsupported: "المتصفح ده مش بيدعم إشعارات النظام — النظام شغال عادي والإشعارات جوه التطبيق.",
    "ios-browser": "على الآيفون: زرار المشاركة ← «إضافة إلى الشاشة الرئيسية» ← افتح التطبيق من الأيقونة وفعّل التنبيهات من هنا.",
  };

  return (
    <div className={cn(
      "rounded-xl border border-border bg-card px-3 py-2.5 flex items-center gap-2.5",
      compact && "px-2.5 py-2",
    )}>
      <span className={cn(
        "w-8 h-8 rounded-xl grid place-items-center shrink-0",
        perm === "granted" && subscribed ? "nk-brand-grad text-white" : "bg-muted text-muted-foreground",
      )}>
        {perm === "denied" ? <BellOff className="w-4 h-4" /> : <BellRing className="w-4 h-4" />}
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-[12px] font-extrabold leading-snug">
          {perm === "granted" && subscribed ? "إشعارات النظام مفعّلة" : "إشعارات النظام (Push)"}
        </p>
        <p className="text-[10.5px] font-bold text-muted-foreground leading-relaxed">{line[perm]}</p>
      </div>
      {perm === "granted" && subscribed && (
        <button onClick={disable} disabled={busy} className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-extrabold text-muted-foreground hover:bg-muted disabled:opacity-60 flex items-center gap-1">
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} إيقاف
        </button>
      )}
      {(perm === "granted" && !subscribed) || perm === "default" ? (
        <button onClick={enable} disabled={busy} className="shrink-0 rounded-lg nk-brand-bg text-white px-3 py-1.5 text-[11px] font-extrabold disabled:opacity-60 flex items-center gap-1">
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} فعّل الإشعارات
        </button>
      ) : null}
      {perm === "denied" && (
        <button onClick={() => window.location.reload()} className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-muted">
          حدّث الصفحة
        </button>
      )}
    </div>
  );
}

/* ─────────────────────────── الفلاتر ─────────────────────────── */

type Filters = { type: string; read: string; from: string; to: string; q: string };

const EMPTY_FILTERS: Filters = { type: "", read: "all", from: "", to: "", q: "" };

function FilterBar({ f, setF, typeMode }: { f: Filters; setF: (f: Filters) => void; typeMode: "select" | "staff" | "text" }) {
  const inputCls = "h-9 rounded-lg border border-input bg-card px-2.5 text-xs font-bold";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="relative min-w-[150px] flex-1">
        <Search className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
        <input
          value={f.q}
          onChange={(e) => setF({ ...f, q: e.target.value })}
          placeholder="بحث في النص…"
          className={cn(inputCls, "w-full pr-8")}
          aria-label="بحث نصي"
        />
      </div>
      {typeMode === "staff" ? (
        <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={inputCls} aria-label="فلتر النوع">
          <option value="">كل الأنواع</option>
          {STAFF_TYPES.map((tp) => <option key={tp} value={tp}>{STAFF_TYPE_LABEL[tp]}</option>)}
        </select>
      ) : typeMode === "select" ? (
        <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={inputCls} aria-label="فلتر النوع">
          <option value="">كل الأنواع</option>
          {STUDENT_TYPES.map((tp) => <option key={tp} value={tp}>{STUDENT_TYPE_LABEL[tp]}</option>)}
        </select>
      ) : (
        <input value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} placeholder="نوع الرسالة (مثل: حضور)" className={inputCls} aria-label="فلتر النوع" />
      )}
      <select value={f.read} onChange={(e) => setF({ ...f, read: e.target.value })} className={inputCls} aria-label="فلتر المقروء">
        <option value="all">الكل</option>
        <option value="unread">غير مقروء</option>
        <option value="read">مقروء</option>
      </select>
      <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inputCls} aria-label="من تاريخ" />
      <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inputCls} aria-label="لتاريخ" />
      {(f.q || f.type || f.read !== "all" || f.from || f.to) && (
        <button onClick={() => setF({ ...EMPTY_FILTERS })} className="rounded-lg border border-border px-2 py-1.5 text-[11px] font-extrabold hover:bg-muted flex items-center gap-1">
          <X className="w-3 h-3" /> مسح الفلاتر
        </button>
      )}
    </div>
  );
}

function LoadMore({ loaded, total, busy, onClick }: { loaded: number; total: number; busy: boolean; onClick: () => void }) {
  if (loaded >= total) {
    return total > 0 ? <p className="text-center text-[11px] font-bold text-muted-foreground py-2">خلصنا — {total} سطر</p> : null;
  }
  return (
    <button onClick={onClick} disabled={busy} className="w-full rounded-xl border border-border py-2.5 text-xs font-extrabold hover:bg-muted flex items-center justify-center gap-1.5 disabled:opacity-60">
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronDown className="w-3.5 h-3.5" />}
      تحميل المزيد ({loaded} من {total})
    </button>
  );
}

/* ─────────────────────────── تبويب إشعاراتي ─────────────────────────── */

export function StaffNotifsPanel({ compact = false, endpoint, onNavigate, userRole }: {
  compact?: boolean;
  /** ب-٤: مصدر البيانات — بورتال المدرس بيسحب من /api/teacher-portal/notifications (كوكي مدرس) */
  endpoint?: string;
  /** ب-٤: التعامل مع الضغط على لينك الإشعار — البورتال بيفتح تابه الداخلي بدل nk-navigate */
  onNavigate?: (link: string) => void;
  /** أ-٣: دور اللي بيشوف اللوحة — من مركز التنبيهات؛ بيتساقط على viewerRole من الراوت */
  userRole?: string;
}) {
  const notifEndpoint = endpoint ?? "/api/notifications/staff";
  const [items, setItems] = useState<StaffNotif[]>([]);
  const [total, setTotal] = useState(0);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [viewerRole, setViewerRole] = useState(userRole ?? "");
  const [f, setF] = useState<Filters>({ ...EMPTY_FILTERS });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const pageSize = compact ? 15 : 25;

  const load = useCallback(async (page: number, append: boolean, fl: Filters) => {
    const ps = new URLSearchParams({ tab: "staff", page: String(page), pageSize: String(pageSize) });
    if (fl.q) ps.set("q", fl.q);
    if (fl.type) ps.set("type", fl.type);
    if (fl.read !== "all") ps.set("read", fl.read);
    if (fl.from) ps.set("from", fl.from);
    if (fl.to) ps.set("to", fl.to);
    try {
      const d = await api<{ total: number; unread: number; notifications: StaffNotif[]; viewerRole?: string }>(`${notifEndpoint}?${ps}`, { silent: true });
      setItems((cur) => (append ? [...cur, ...d.notifications] : d.notifications));
      setTotal(d.total);
      setUnread(d.unread);
      if (d.viewerRole) setViewerRole(d.viewerRole);
    } catch { /* silent */ }
  }, [pageSize, notifEndpoint]);

  // التحميل الأول + إعادة التحميل مع أي تغيير فلتر (من معالج الحدث مش من الإيفكت مباشرة)
  useEffect(() => {
    setLoading(true);
    load(1, false, f).finally(() => setLoading(false));
  }, [f, load]);

  async function mark(id: string, action: "read" | "unread") {
    try {
      await api(notifEndpoint, { method: "POST", body: { action, id }, silent: true });
      setItems((list) => list.map((n) => (n.id === id ? { ...n, read: action === "read" } : n)));
      setUnread((u) => Math.max(0, Math.min(total, u + (action === "read" ? -1 : 1))));
      notifyBellRefresh();
    } catch { /* silent */ }
  }

  async function markAll() {
    try {
      await api(notifEndpoint, { method: "POST", body: { action: "readAll" }, silent: true });
      setItems((list) => list.map((n) => ({ ...n, read: true })));
      setUnread(0);
      notifyBellRefresh();
    } catch { /* silent */ }
  }

  async function onPick(n: StaffNotif) {
    if (!n.read) void mark(n.id, "read");
    if (!n.link) return;
    // ب-٤: البورتال بيفتح تابه الداخلي بنفسه — شاشة /app مش موجودة في سياق /teacher
    if (onNavigate) { onNavigate(n.link); return; }
    if (typeof window === "undefined") return;
    // أ-٢: نفس منطق الجرس بالحرف — اللينك ممكن يحمل قسم "messages:teachers"؛
    // القسم يتخزن ويتبعت فورًا للشاشة لو مفتوحة، والـview هو الجزء الأول بس
    const [view, sub] = n.link.split(":");
    if (!sub && view === "messages") {
      // أ-٣: لينكات قديمة من غير قسم — للمدير بس: لو فيه رسالة مدرس مستنية نفتح على رسائل المدرسين،
      // والنداء فشل أو مفيش مستني → القسم الافتراضي (إعلانات البورتال) زي النهاردة
      if ((userRole || viewerRole) === "MANAGER") {
        try {
          const d = await api<{ pendingCount: number }>("/api/teacher-messages", { silent: true });
          if (d.pendingCount > 0) {
            try { sessionStorage.setItem("nk-msg-section", "teachers"); } catch { /* private mode */ }
            window.dispatchEvent(new CustomEvent("nk-msg-section-changed", { detail: { section: "teachers" } }));
          }
        } catch { /* فشل النداء → القسم الافتراضي */ }
      }
    } else if (sub) {
      try { sessionStorage.setItem("nk-msg-section", sub); } catch { /* private mode */ }
      window.dispatchEvent(new CustomEvent("nk-msg-section-changed", { detail: { section: sub } }));
    }
    const admin = new URLSearchParams(window.location.search).get("view") === undefined && window.location.pathname.includes("/admin");
    window.dispatchEvent(new CustomEvent(admin ? "nk-navigate-admin" : "nk-navigate", { detail: { view } }));
  }

  return (
    <div className="space-y-2.5">
      <FilterBar f={f} setF={setF} typeMode="staff" />
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-extrabold text-muted-foreground">
          {total} إشعار · <span className={unread > 0 ? "text-rose-600 dark:text-rose-400" : ""}>{unread} غير مقروء</span>
        </p>
        {unread > 0 && (
          <button onClick={markAll} className="text-[11px] font-extrabold nk-brand-text hover:underline flex items-center gap-1">
            <CheckCheck className="w-3.5 h-3.5" /> قراءة الكل
          </button>
        )}
      </div>

      {loading && items.length === 0 ? (
        <div className="py-10 grid place-items-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>
      ) : items.length === 0 ? (
        <p className="py-10 text-center text-xs font-bold text-muted-foreground">مفيش إشعارات بالفلاتر دي.</p>
      ) : (
        <ul className={cn("divide-y divide-border rounded-xl border border-border overflow-hidden", compact && "max-h-[60vh] overflow-y-auto nk-scroll")}>
          {items.map((n) => {
            const expanded = expandedId === n.id;
            return (
              <li key={n.id} className={cn(!n.read && "bg-sky-50/60 dark:bg-sky-950/60")}>
                <div className="flex items-start gap-3 px-3 py-2.5">
                  <span className={cn(
                    "w-8 h-8 rounded-xl grid place-items-center shrink-0",
                    !n.read ? "nk-brand-grad text-white" : "bg-muted text-muted-foreground",
                  )}>
                    {TYPE_ICON[n.type] ?? TYPE_ICON.SYSTEM}
                  </span>
                  <div className="flex-1 min-w-0">
                    <button onClick={() => { setExpandedId(expanded ? null : n.id); if (!n.read) void mark(n.id, "read"); }} className="w-full text-start">
                      <span className="block text-[13px] font-extrabold">{n.title}</span>
                      <span className={cn("block text-[11px] text-muted-foreground font-semibold leading-relaxed", !expanded && "line-clamp-2")}>{n.body}</span>
                    </button>
                    <span className="flex items-center gap-2 mt-0.5">
                      <span className="block text-[10px] text-muted-foreground/80 font-bold">{STAFF_TYPE_LABEL[n.type] ?? n.type} · {formatDateOf(n.createdAt)} {formatTimeISO12(n.createdAt)}</span>
                      {n.link && expanded && (
                        <button onClick={() => onPick(n)} className="text-[11px] font-extrabold nk-brand-text hover:underline">فتح الشاشة ←</button>
                      )}
                    </span>
                  </div>
                  <div className="flex flex-col items-center gap-1 shrink-0">
                    <button
                      onClick={() => mark(n.id, n.read ? "unread" : "read")}
                      title={n.read ? "إرجاع كغير مقروء" : "تعليم مقروء"}
                      className="w-7 h-7 rounded-lg grid place-items-center text-muted-foreground hover:bg-muted transition"
                    >
                      {n.read ? <RotateCcw className="w-3.5 h-3.5" /> : <CheckCheck className="w-3.5 h-3.5" />}
                    </button>
                    {!n.read && <span className="w-2 h-2 rounded-full bg-rose-500" aria-hidden />}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <LoadMore loaded={items.length} total={total} busy={busy} onClick={() => { setBusy(true); load(items.length / pageSize + 1, true, f).finally(() => setBusy(false)); }} />
    </div>
  );
}

/* ─────────────────────────── تبويب رسايل الأهل ─────────────────────────── */

function ParentMessagesPanel() {
  const [items, setItems] = useState<ParentAttempt[]>([]);
  const [total, setTotal] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<Filters>({ ...EMPTY_FILTERS });
  const [openId, setOpenId] = useState<string | null>(null);
  const pageSize = 25;

  const load = useCallback(async (page: number, append: boolean, fl: Filters) => {
    const ps = new URLSearchParams({ tab: "parents", page: String(page), pageSize: String(pageSize) });
    if (fl.q) ps.set("q", fl.q);
    if (fl.type) ps.set("type", fl.type);
    if (fl.read !== "all") ps.set("read", fl.read);
    if (fl.from) ps.set("from", fl.from);
    if (fl.to) ps.set("to", fl.to);
    try {
      const d = await api<{ total: number; pendingCount: number; attempts: ParentAttempt[] }>(`/api/notifications/staff?${ps}`, { silent: true });
      setItems((cur) => (append ? [...cur, ...d.attempts] : d.attempts));
      setTotal(d.total);
      setPendingCount(d.pendingCount);
    } catch { /* silent */ }
  }, []);

  useEffect(() => {
    setLoading(true);
    load(1, false, f).finally(() => setLoading(false));
  }, [f, load]);

  const statusChips: { id: string; label: string }[] = [
    { id: "", label: "الكل" },
    { id: "PENDING", label: "محضرة" },
    { id: "OPENED", label: "اتفتح واتساب" },
    { id: "SENT", label: "اتبعتت" },
    { id: "FAILED", label: "فشلت" },
  ];

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(
          "rounded-full border px-3 py-1 text-[11px] font-extrabold",
          pendingCount > 0 ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300" : "bg-muted text-muted-foreground border-border",
        )}>
          مستنية إرسال: {pendingCount}
        </span>
        <span className="text-[10.5px] font-bold text-muted-foreground">التسليم يدوي عبر واتساب — الحالة هنا هي الحقيقة، ومفيش حاجة بتبعت لوحدها.</span>
      </div>
      <FilterBar f={f} setF={setF} typeMode="text" />
      <div className="flex gap-1.5 flex-wrap">
        {statusChips.map((c) => (
          <button
            key={c.id || "all"}
            onClick={() => setF({ ...f, read: c.id === "PENDING" ? "unread" : c.id ? "read" : "all", type: f.type })}
            className={cn(
              "rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition",
              (c.id === "" && f.read === "all") || (c.id === "PENDING" && f.read === "unread") || (c.id && c.id !== "PENDING" && f.read === "read")
                ? "nk-brand-bg text-white" : "border border-border hover:bg-muted",
            )}
          >
            {c.label}
          </button>
        ))}
      </div>

      {loading && items.length === 0 ? (
        <div className="py-10 grid place-items-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>
      ) : items.length === 0 ? (
        <p className="py-10 text-center text-xs font-bold text-muted-foreground">مفيش رسايل بالفلاتر دي.</p>
      ) : (
        <div className="space-y-1.5">
          {items.map((a) => {
            const meta = PARENT_STATUS_META[a.status] ?? PARENT_STATUS_META.PENDING;
            const open = openId === a.id;
            const wa = waLink(a.recipient, a.body);
            return (
              <div key={a.id} className="rounded-xl border border-border bg-card">
                <button onClick={() => setOpenId(open ? null : a.id)} className="w-full flex items-center gap-2.5 px-3 py-2.5 text-start hover:bg-muted/40 transition" aria-expanded={open}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold truncate">
                      {a.student?.name ?? "طالب محذوف"} <span className="text-[11px] font-bold text-muted-foreground">{a.student?.code ? `· ${a.student.code}` : ""}</span>
                    </span>
                    <span className="block text-[11px] font-bold text-muted-foreground truncate">
                      {a.template} · {formatDateOf(a.createdAt)} · {formatTimeISO12(a.createdAt)}
                    </span>
                  </span>
                  <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-extrabold whitespace-nowrap", meta.cls)}>{meta.label}</span>
                  <ChevronDown className={cn("w-4 h-4 shrink-0 text-muted-foreground transition", open && "rotate-180")} aria-hidden />
                </button>
                {open && (
                  <div className="px-3 pb-3 space-y-2">
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-[var(--ok-wash-mint)] dark:bg-emerald-950/30 p-3">
                      <p className="text-[10.5px] font-extrabold text-muted-foreground m-0 mb-1">النص اللي جهّزه النظام (تمام زي ما وصل):</p>
                      <p className="text-[13px] font-semibold leading-relaxed whitespace-pre-wrap m-0">{a.body}</p>
                    </div>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <p className="text-[11px] font-bold text-muted-foreground m-0">
                        المستلم: <span dir="ltr">{a.recipient || "—"}</span>
                        {a.error ? ` · ${a.error}` : ""}
                      </p>
                      {wa ? (
                        <a
                          href={wa}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setOpenId(null)}
                          className="rounded-xl bg-[var(--whatsapp)] text-white font-extrabold px-3 py-2 text-xs flex items-center gap-1.5 active:scale-[0.97] transition"
                        >
                          <MessageCircle className="w-3.5 h-3.5" /> افتح واتساب
                        </a>
                      ) : (
                        <span className="text-[11px] font-extrabold text-rose-600">مفيش رقم واتساب صحيح للمستلم</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <LoadMore loaded={items.length} total={total} busy={busy} onClick={() => { setBusy(true); load(items.length / pageSize + 1, true, f).finally(() => setBusy(false)); }} />
    </div>
  );
}

/* ─────────────────────────── تبويب إعلانات الطلاب (مجمّعة) ─────────────────────────── */

function StudentAnnouncementsPanel() {
  const [rows, setRows] = useState<StudentAgg[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<Filters>({ ...EMPTY_FILTERS });
  const pageSize = 25;
  const [page, setPage] = useState(1);

  const load = useCallback(async (p: number, fl: Filters) => {
    const ps = new URLSearchParams({ tab: "students", page: String(p), pageSize: String(pageSize) });
    if (fl.q) ps.set("q", fl.q);
    if (fl.type) ps.set("type", fl.type);
    if (fl.from) ps.set("from", fl.from);
    if (fl.to) ps.set("to", fl.to);
    try {
      const d = await api<{ total: number; groups: StudentAgg[] }>(`/api/notifications/staff?${ps}`, { silent: true });
      setRows((cur) => (p === 1 ? d.groups : [...cur, ...d.groups]));
      setTotal(d.total);
    } catch { /* silent */ }
  }, []);

  useEffect(() => {
    setLoading(true);
    setPage(1);
    load(1, f).finally(() => setLoading(false));
  }, [f, load]);

  return (
    <div className="space-y-2.5">
      <p className="text-[10.5px] font-bold text-muted-foreground">كل رسالة وصلت لطلاب السنتر مجمّعة بالنوع والعنوان — «غير مقروء» يعني لسه مفتحش أصلًا في بورتال الطالب.</p>
      <FilterBar f={f} setF={setF} typeMode="select" />
      {loading && rows.length === 0 ? (
        <div className="py-10 grid place-items-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin" /></div>
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-xs font-bold text-muted-foreground">مفيش إعلانات/رسايل طلاب بالفلاتر دي.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border overflow-hidden">
          {rows.map((g, i) => (
            <li key={`${g.type}|${g.title}|${i}`} className="flex items-start gap-3 px-3 py-2.5">
              <span className="w-8 h-8 rounded-xl grid place-items-center shrink-0 bg-muted text-muted-foreground">
                {g.type === "ANNOUNCEMENT" ? <Megaphone className="w-4 h-4" /> : <Users className="w-4 h-4" />}
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-extrabold truncate">{g.title}</p>
                <p className="text-[11px] font-bold text-muted-foreground">
                  {STUDENT_TYPE_LABEL[g.type] ?? g.type} · {g.count} طالب استلموه
                  {g.unread > 0 ? ` · ${g.unread} غير مقروء` : " · الكل فتحوه"}
                  {g.lastAt ? ` · آخر واحدة ${formatDateOf(g.lastAt)}` : ""}
                </p>
              </div>
              {g.unread > 0 && <span className="shrink-0 rounded-full bg-rose-600 text-white text-[10px] font-extrabold px-2 py-0.5">{g.unread}</span>}
            </li>
          ))}
        </ul>
      )}
      <LoadMore loaded={page * pageSize} total={total} busy={busy} onClick={() => { const np = page + 1; setPage(np); setBusy(true); load(np, f).finally(() => setBusy(false)); }} />
    </div>
  );
}

/* ─────────────────────────── الشاشة الكاملة ─────────────────────────── */

export function NotificationsCenter({ open, onClose, user }: {
  open: boolean;
  onClose: () => void;
  user: { role: string };
}) {
  const [tab, setTab] = useState<"staff" | "parents" | "students">("staff");
  const isManager = user.role === "MANAGER";

  useEffect(() => {
    if (open) setTab("staff");
  }, [open]);

  const tabs = useMemo(() => {
    const out: { id: typeof tab; label: string }[] = [{ id: "staff", label: "إشعاراتي" }];
    out.push({ id: "parents", label: "رسايل الأهل" });
    if (isManager) out.push({ id: "students", label: "إعلانات الطلاب" });
    return out;
  }, [isManager]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto nk-scroll">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Bell className="w-4.5 h-4.5" /> مركز التنبيهات
          </DialogTitle>
          <DialogDescription className="text-[11px]">
            كل التنبيهات في مكان واحد — بحالتها الفعلية وفلاتر توصل للي انت بتدور عليه.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-1.5 flex-wrap pb-1">
          {tabs.map((tb) => (
            <button
              key={tb.id}
              onClick={() => setTab(tb.id)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-extrabold transition",
                tab === tb.id ? "nk-brand-bg text-white" : "border border-border hover:bg-muted",
              )}
              aria-pressed={tab === tb.id}
            >
              {tb.label}
            </button>
          ))}
        </div>
        {tab === "staff" && (
          <div className="space-y-2.5">
            {/* برومبت V2 بند ٤: زرار التفعيل ظاهر وواضح فوق «إشعاراتي» */}
            <PushNotifyCard />
            <StaffNotifsPanel userRole={user.role} />
          </div>
        )}
        {tab === "parents" && <ParentMessagesPanel />}
        {tab === "students" && <StudentAnnouncementsPanel />}
      </DialogContent>
    </Dialog>
  );
}
