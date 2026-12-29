"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  MessageSquareText, Loader2, Plus, Send, SkipForward, XCircle, Megaphone, MessageCircle,
  RotateCcw, Copy, Check, StopCircle, Users, AlertTriangle, RefreshCw, CheckCheck,
  Pencil, ShieldCheck, Timer, FileText, Inbox, ChevronDown,
} from "lucide-react";
import { api, type SessionUser, formatDateOf, formatTimeISO12 } from "./lib";
import { PageHeader, EmptyState, Loading } from "./shared";
import { openWhatsAppHandoff } from "./wa";
import { AnnouncementsView } from "./announcements";
import { TeacherMessagesSection } from "./teacher-messages";
import { ParentMessagesLog } from "./parent-messages-log";
import { cn } from "@/lib/utils";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

/* ============================================================
   تاب «الرسائل»، كل تحكم السنتر في اللي الطالب يشوفه + الواتساب:
   - إعلانات البورتال (مدير + استقبال): بتنزل للطالب فورًا بنفس شكلها
   - طابور رسائل واتساب لولياء الأمور
============================================================ */

type MessagesSection = "portal" | "whatsapp" | "parents" | "teachers";

export function MessagesView({ user }: { user: SessionUser }) {
  const [section, setSection] = useState<MessagesSection>(() => {
    // ب-٣: الضغط على إشعار «messages:teachers» بيحط القسم في sessionStorage —
    // نقراه كقيمة ابتدائية (لو من ضمن الأقسام) ونمسحه، عشان الفتح العادي من غير إشعار يرجع للافتراضي
    try {
      const saved = sessionStorage.getItem("nk-msg-section") as MessagesSection | null;
      if (saved === "portal" || saved === "whatsapp" || saved === "parents" || saved === "teachers") return saved;
    } catch { /* private mode */ }
    return "portal";
  });

  // امسح مفتاح القسم بعد أول قراءة — الاستخدام مرة واحدة لكل إشعار
  useEffect(() => {
    try { sessionStorage.removeItem("nk-msg-section"); } catch { /* private mode */ }
  }, []);

  // أ-٢: الضغط على إشعار وانت واقف على شاشة الرسايل — الحدث بيغيّر القسم فورًا
  // ويستهلك المفتاح عشان ما يفضلش يفتح نفس القسم في الفتحات العادية اللي بعدها
  useEffect(() => {
    const onSection = (e: Event) => {
      const s = (e as CustomEvent<{ section?: string }>).detail?.section;
      if (s === "portal" || s === "whatsapp" || s === "parents" || s === "teachers") {
        setSection(s);
        try { sessionStorage.removeItem("nk-msg-section"); } catch { /* private mode */ }
      }
    };
    window.addEventListener("nk-msg-section-changed", onSection);
    return () => window.removeEventListener("nk-msg-section-changed", onSection);
  }, []);

  // المدرس: إعلانات مجموعاته هو بس، طابور واتساب أولياء الأمور مش من صلاحياته
  const isTeacher = user.role === "TEACHER";

  // أ-٤: عدّاد طابور رسايل المدرسين — للمدير بس، بيتحدث مع البولينج وحدث nk-staff-notifs
  const [pendingTeacher, setPendingTeacher] = useState(0);
  const autoOpenedRef = useRef(false);

  const loadPending = useCallback(async () => {
    if (user.role !== "MANAGER") return;
    try {
      const d = await api<{ pendingCount: number }>("/api/teacher-messages", { silent: true });
      setPendingTeacher(d.pendingCount);
      // أول تحميل بس: لو فيه رسايل مستنية والشاشة لسه على الافتراضي — افتح قسم رسائل المدرسين
      if (!autoOpenedRef.current) {
        autoOpenedRef.current = true;
        if (d.pendingCount > 0) setSection((s) => (s === "portal" ? "teachers" : s));
      }
    } catch { /* silent */ }
  }, [user.role]);

  useEffect(() => { void loadPending(); }, [loadPending]);
  // تحديث الرقم عند أي حدث إشعارات أو رجوع للتاب — من غير ما نقلب الشاشة على تاب تاني
  // (نفس نمط staff-bell وapprovals) — المرحلة ٣ + مراجعة اللايف: عدّاد 15 ثانية زي الجرس بالظبط
  // عشان رسالة جديدة من مدرس تبان في العدّاد والطابور من غير أي ضغطة
  useEffect(() => {
    const t = setInterval(() => void loadPending(), 15_000);
    return () => clearInterval(t);
  }, [loadPending]);
  useEffect(() => {
    const onEvt = () => void loadPending();
    window.addEventListener("nk-staff-notifs", onEvt);
    window.addEventListener("focus", onEvt);
    return () => {
      window.removeEventListener("nk-staff-notifs", onEvt);
      window.removeEventListener("focus", onEvt);
    };
  }, [loadPending]);

  const chips: { id: MessagesSection; label: string; icon: React.ReactNode }[] = isTeacher
    ? [{ id: "portal", label: "إعلانات البورتال", icon: <Megaphone className="w-4 h-4" aria-hidden="true" /> }]
    : [
        { id: "portal", label: "إعلانات البورتال", icon: <Megaphone className="w-4 h-4" aria-hidden="true" /> },
        { id: "whatsapp", label: "رسائل واتساب", icon: <MessageCircle className="w-4 h-4" aria-hidden="true" /> },
        // رسائل المدرسين لأولياء الأمور — طابور موافقة المدير (المواصفة: مفيش إرسال مباشر من المدرس)
        // أ-٤: العدد مستني على التاب نفسه — مؤشر بصري إن فيه طابور محتاج قرار
        // المرحلة ٣: الترتيب النهائي — رسايل المدرسين قبل فحص رسايل الأهل
        ...(user.role === "MANAGER"
          ? [{ id: "teachers" as MessagesSection, label: pendingTeacher > 0 ? `رسائل المدرسين (${pendingTeacher})` : "رسائل المدرسين", icon: <Inbox className="w-4 h-4" aria-hidden="true" /> }]
          : []),
        // فحص رسايل الأهل — سجل كل رسالة جهزها النظام بنصها وحالتها (بند ٥)
        { id: "parents", label: "فحص رسايل الأهل", icon: <CheckCheck className="w-4 h-4" aria-hidden="true" /> },
      ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="الرسائل"
        subtitle={isTeacher ? "انشر إعلان لمجموعاتك، بيوصّل لطلاب مجموعتك في البورتال فورًا" : "إعلانات بورتال الطالب + رسائل الواتساب، كله من تاب واحدة"}
      />

      {/* قسمين، شيبس */}
      <div className="flex flex-wrap gap-2 p-1.5 rounded-2xl border border-border bg-card max-w-full">
        {chips.map((c) => (
          <button
            key={c.id}
            onClick={() => setSection(c.id)}
            className={cn(
              "rounded-xl px-4 py-2.5 text-sm font-extrabold whitespace-nowrap transition active:scale-[0.98]",
              section === c.id ? "nk-brand-bg text-white shadow" : "text-muted-foreground hover:bg-muted",
            )}
          >
            <span className="me-1 inline-flex">{c.icon}</span>
            {c.label}
          </button>
        ))}
      </div>

      {section === "portal"
        ? <AnnouncementsView user={user} embedded />
        : section === "teachers"
          ? <TeacherMessagesSection user={user} />
          : section === "parents"
            ? <ParentMessagesLog />
            : <MessageQueueView user={user} embedded />}
    </div>
  );
}

/* ============================================================
   طابور الرسائل، تسليم واتساب يدوي واحد-واحد:
   - رسالة لرسالة، كل تسليم بضغطة صريحة من الموظف
   - «تم فتح واتساب» ≠ «تم الإرسال»، التأكيد بيتم من الموظف
   - التقدّم محفوظ في السيرفر، refresh بيكمل من حيث توقفت
   - استراحة أمان بعد 100 تسليم في الجلسة الواحدة
============================================================ */

type QueueItem = {
  id: string;
  recipientName: string;
  recipientPhone: string;
  status: "QUEUED" | "SENDING" | "SENT" | "FAILED" | "SKIPPED" | "CANCELLED";
  attempts: number;
  handoffCount: number;
  lastError: string | null;
  messageText: string;
  templateKey?: string;
  createdAt: string;
};

type QueueSafety = {
  opensLastHour: number;
  sentToday: number;
  dailyCap: number;
  cooldownRemaining: number;
  dailyCapped: boolean;
  lastOpenAt: string | null;
};

type QueueData = {
  batch: { batchId: string; batchLabel: string } | null;
  stats: {
    total: number; queued: number; sending: number; sent: number;
    failed: number; skipped: number; cancelled: number;
  } | null;
  safety?: QueueSafety | null;
  current: {
    id: string; recipientName: string; recipientPhone: string;
    templateKey: string; messageText: string; status: string;
    handoffCount: number; waUrl: string;
  } | null;
  lastSent: { id: string; recipientName: string; recipientPhone: string } | null;
  items: QueueItem[];
};

type OpenResult = {
  ok: boolean;
  status?: string;
  blocked?: boolean;
  reason?: "pacing" | "daily";
  waitSeconds?: number;
  waUrl?: string;
  safety?: QueueSafety;
};

const STATUS_LABEL: Record<QueueItem["status"], string> = {
  QUEUED: "في الانتظار",
  SENDING: "تم فتح واتساب",
  SENT: "تم الإرسال ✓",
  FAILED: "فشل",
  SKIPPED: "متخطاة",
  CANCELLED: "ملغاة",
};

const STATUS_STYLE: Record<QueueItem["status"], string> = {
  QUEUED: "bg-muted text-muted-foreground",
  SENDING: "bg-amber-100 text-amber-800 dark:text-amber-200",
  SENT: "bg-emerald-100 text-emerald-800",
  FAILED: "bg-rose-100 text-rose-700 dark:text-rose-300",
  SKIPPED: "bg-muted text-muted-foreground",
  CANCELLED: "bg-rose-50 text-rose-500 dark:bg-rose-950/40",
};

const HANDOFF_BREAK = 100; // استراحة أمان بعد 100 تسليم

/** ثواني → د:ثص للعرض */
function mmss(total: number): string {
  const m = Math.floor(total / 60), s = total % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")} د` : `${s}ث`;
}

export function MessageQueueView({ user, embedded }: { user: SessionUser; embedded?: boolean }) {
  const [data, setData] = useState<QueueData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [handoffs, setHandoffs] = useState(0); // تسليمات هذه الجلسة
  const [paused, setPaused] = useState(false); // استراحة الـ 100
  const [createOpen, setCreateOpen] = useState(false);
  // مراجعة 28/12 13:05: فلتر واحد للقايمة — الكل / محتاجة تدخل (فشلت) / انتظار / اتبعتت / متخطاة
  const [listFilter, setListFilter] = useState<"all" | "need" | "queued" | "sent" | "skipped">("all");
  const [editTarget, setEditTarget] = useState<{ id: string; name: string; text: string } | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null); // حماية الرقم — عداد التبريد
  const [nowTick, setNowTick] = useState(Date.now());
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<QueueData>("/api/queue", { silent: true });
      setData(d);
      // لو السيرفر شايف تبريد لسه (tab تاني مثلًا) — نبنّيه محليًا
      if ((d.safety?.cooldownRemaining ?? 0) > 0) {
        setCooldownUntil((prev) => prev ?? Date.now() + (d.safety?.cooldownRemaining ?? 0) * 1000);
      }
    } catch { /* silent */ } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    load();
    return () => { if (reloadTimer.current) clearTimeout(reloadTimer.current); };
  }, [load]);

  // تاكت العدّاد — شغال بس لما في تبريد شغال
  useEffect(() => {
    if (cooldownUntil == null) return;
    const t = setInterval(() => {
      setNowTick(Date.now());
      setCooldownUntil((u) => (u != null && Date.now() >= u ? null : u));
    }, 1000);
    return () => clearInterval(t);
  }, [cooldownUntil]);

  async function act(action: string, itemId?: string, error?: string, extra?: Record<string, unknown>) {
    if (busy) return null;
    setBusy(true);
    try {
      const r = await api<Record<string, unknown>>("/api/queue", { method: "PATCH", body: { action, itemId, error, ...extra } });
      await load();
      return r;
    } catch { /* toast */ return null; } finally { setBusy(false); }
  }

  /** فتح واتساب للرسالة الحالية — السيرفر بيأجل لو الحماية شايفة تسارع */
  async function openCurrent() {
    if (!data?.current || busy) return;
    const item = data.current;
    setBusy(true);
    try {
      const r = await api<OpenResult>("/api/queue", { method: "PATCH", body: { action: "open", itemId: item.id } });
      if (r.blocked) {
        const secs = Math.max(1, r.waitSeconds ?? 30);
        setCooldownUntil(Date.now() + secs * 1000);
        if (r.reason === "daily") {
          toast.warning("وصلت الحد اليومي الآمن للرقم — الفتح متقفل لحد بكرة عشان واتساب مايحظرش الرقم.", { duration: 8000 });
        } else {
          toast.info(`استراحة حماية للرقم: ${mmss(secs)} وبعدها تكمل طبيعي.`, { duration: 6000 });
        }
        return;
      }
      const didOpen = openWhatsAppHandoff(item.waUrl);
      if (didOpen) {
        toast.success(`فتحنا محادثة واتساب مع ${item.recipientName}، راجع الرسالة وابعتها.`, { duration: 4000 });
        const next = handoffs + 1;
        setHandoffs(next);
        if (next >= HANDOFF_BREAK) setPaused(true);
      } else {
        await navigator.clipboard.writeText(item.messageText).catch(() => {});
        toast.error("المتصفح قفل النافذة، الرسالة اتمنسخت، الصقها بنفسك.", { duration: 6000 });
      }
      await load();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  /** الضغطة الواحدة (قرار المالك 26/12): فتح واتساب + تسجيل الإرسال في نفس النبضة.
   *  حماية الرقم نفسها (تبريد + سقف يومي) — والتراجع من شريط «الرقم غلط؟». */
  async function quickSend() {
    if (!data?.current || busy) return;
    const item = data.current;
    setBusy(true);
    try {
      const r = await api<OpenResult>("/api/queue", { method: "PATCH", body: { action: "quick-send", itemId: item.id } });
      if (r.blocked) {
        const secs = Math.max(1, r.waitSeconds ?? 30);
        setCooldownUntil(Date.now() + secs * 1000);
        if (r.reason === "daily") {
          toast.warning("وصلت الحد اليومي الآمن للرقم — الفتح متقفل لحد بكرة عشان واتساب مايحظرش الرقم.", { duration: 8000 });
        } else {
          toast.info(`استراحة حماية للرقم: ${mmss(secs)} وبعدها تكمل طبيعي.`, { duration: 6000 });
        }
        return;
      }
      const didOpen = openWhatsAppHandoff(r.waUrl ?? item.waUrl);
      if (didOpen) {
        toast.success(`واتساب اتفتح لـ${item.recipientName} واتسجلت كمرسلة — الرقم غلط؟ رجّعها من الشريط.`, { duration: 4000 });
        const next = handoffs + 1;
        setHandoffs(next);
        if (next >= HANDOFF_BREAK) setPaused(true);
      } else {
        await navigator.clipboard.writeText(item.messageText).catch(() => {});
        toast.error("المتصفح قفل النافذة — اتسجلت كمرسلة والنص اتنسخ، الصقها أو تراجع من الشريط.", { duration: 7000 });
      }
      await load();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  /** تراجع عن آخر رسالة اتبعتت — بترجع أول القايمة تاني */
  async function undoLastSent() {
    if (!data?.lastSent || busy) return;
    const id = data.lastSent.id;
    const okRes = await act("retry-item", id);
    if (okRes !== null) toast.info(`رجّعنا رسالة ${data.lastSent.recipientName} للقايمة — عدّل الرقم أو ابعتها تاني.`);
  }

  async function copyCurrent() {
    if (!data?.current) return;
    await navigator.clipboard.writeText(data.current.messageText).catch(() => {});
    toast.success("اتنسخت الرسالة، الصقها في واتساب.");
  }

  const stats = data?.stats;
  const safety = data?.safety;
  const cooldownLeft = cooldownUntil != null ? Math.max(0, Math.ceil((cooldownUntil - nowTick) / 1000)) : 0;
  const openBlocked = cooldownLeft > 0 || (safety?.dailyCapped ?? false);
  const progress = stats && stats.total > 0
    ? Math.round(((stats.sent + stats.sending + stats.skipped + stats.failed + stats.cancelled) / stats.total) * 100)
    : 0;
  // القايمة بالتصنيف المختار — الرسايل الفاشلة بتظهر في «محتاجة تدخل» مش مبعترة في القايمة
  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    if (listFilter === "all") return items;
    if (listFilter === "need") return items.filter((i) => i.status === "FAILED");
    if (listFilter === "queued") return items.filter((i) => i.status === "QUEUED" || i.status === "SENDING");
    if (listFilter === "sent") return items.filter((i) => i.status === "SENT");
    return items.filter((i) => i.status === "SKIPPED" || i.status === "CANCELLED");
  }, [data, listFilter]);

  return (
    <div className="space-y-5">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-extrabold text-base">رسايل واتساب لولياء الأمور</h2>
          <div className="flex items-center gap-2">
            <button onClick={load} disabled={loading}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground px-2.5 py-2 rounded-lg disabled:opacity-50">
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} /> تحديث
            </button>
            <button onClick={() => setCreateOpen(true)}
              className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center gap-2 shadow disabled:opacity-60">
              <Plus className="w-4 h-4" /> رسالة جديدة
            </button>
          </div>
        </div>
      ) : (
        <PageHeader
          title="رسايل واتساب لولياء الأمور"
          subtitle="إرسال بضغطة واحدة، والتقدّم محفوظ حتى لو قفلت الصفحة"
          action={
            <div className="flex items-center gap-2">
              <button onClick={load} disabled={loading}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground px-2.5 py-2 rounded-lg disabled:opacity-50">
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} /> تحديث
              </button>
              <button onClick={() => setCreateOpen(true)}
                className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center gap-2 shadow disabled:opacity-60">
                <Plus className="w-4 h-4" /> رسالة جديدة
              </button>
            </div>
          }
        />
      )}

      {loading && !data ? (
        <Loading label="جاري تحميل الطابور..." />
      ) : !data?.batch ? (
        <EmptyState
          icon={<MessageSquareText className="w-10 h-10" />}
          title="مفيش رسايل لسه"
          hint="دوس «رسالة جديدة»: تنبيه رصيد، رسالة لمجموعة، أو حملة عامة — والنظام يجهزها واحدة واحدة تفتحها في واتساب بنفسك."
          action={
            <button onClick={() => setCreateOpen(true)}
              className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center gap-2 shadow">
              <Plus className="w-4 h-4" /> رسالة جديدة
            </button>
          }
        />
      ) : (
        <>
          {/* ===== بطاقة الدفعة + التقدّم ===== */}
          <section className="nk-glass rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-extrabold text-base">{data.batch.batchLabel}</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  ضغطة واحدة بتفتح المحادثة وتسجّل الإرسال — لو الرقم طلع غلط، رجّعها من الشريط وكمّل
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(stats?.queued ?? 0) + (stats?.failed ?? 0) > 0 && (
                  <button
                    onClick={async () => {
                      const r = await act("rebuild-texts");
                      if (r && r.updated != null) toast.success(`اتحدّث ${r.updated} رسالة من قالب السنتر الحالي.`);
                    }}
                    disabled={busy}
                    title="بيعيد بناء نصوص الرسايل اللي لسه مش بعتها من قالب السنتر الحالي (بعد ما تعدّله من الإعدادات)"
                    className="inline-flex items-center gap-1.5 text-xs font-bold border border-border rounded-lg px-3 py-2 hover:bg-muted/60 disabled:opacity-50">
                    <FileText className="w-3.5 h-3.5" /> تحديث نصوص الانتظار
                  </button>
                )}
                {stats && stats.failed > 0 && (
                  <button onClick={() => act("retry-failed")} disabled={busy}
                    className="inline-flex items-center gap-1.5 text-xs font-bold bg-amber-100 text-amber-800 rounded-lg px-3 py-2 hover:bg-amber-200 disabled:opacity-50 dark:text-amber-200">
                    <RotateCcw className="w-3.5 h-3.5" /> إعادة إرسال الفاشل ({stats.failed})
                  </button>
                )}
                {(stats?.queued ?? 0) + (stats?.sending ?? 0) > 0 && (
                  <button onClick={() => { if (confirm("هتلغي كل الرسايل اللي لسه متبعتتش في الطابور، متأكد؟")) act("stop"); }} disabled={busy}
                    className="inline-flex items-center gap-1.5 text-xs font-bold bg-rose-50 text-rose-600 rounded-lg px-3 py-2 hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/40 dark:text-rose-400">
                    <StopCircle className="w-3.5 h-3.5" /> إيقاف الطابور
                  </button>
                )}
              </div>
            </div>

            {stats && (
              <>
                {/* سطر فلتر واحد بالعدادات (مراجعة 28/12 13:05) — بدل ٦ كروت أرقام + شريط تقدّم */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {([
                    ["all", `الكل ${stats.total}`],
                    ["need", `محتاجة تدخل ${stats.failed > 0 ? `· ${stats.failed}` : ""}`],
                    ["queued", `في الانتظار ${stats.queued}`],
                    ["sent", `اتبعتت ${stats.sent}`],
                    ["skipped", `متخطاة ${stats.skipped}`],
                  ] as const).map(([k, label]) => (
                    <button
                      key={k}
                      onClick={() => setListFilter(k)}
                      className={cn(
                        "rounded-full border px-3 py-1.5 text-xs font-bold transition",
                        listFilter === k
                          ? k === "need" ? "bg-amber-600 text-white border-transparent" : "nk-brand-bg text-white border-transparent"
                          : k === "need" && stats.failed > 0 ? "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800" : "bg-card border-border text-muted-foreground",
                      )}
                      aria-pressed={listFilter === k}
                    >
                      {label}
                    </button>
                  ))}
                  <span className="ms-auto text-[11px] font-bold text-muted-foreground">تقدّم {progress}%</span>
                </div>
              </>
            )}
          </section>

          {/* ===== حماية الرقم من حظر واتساب ===== */}
          {safety && (
            <div className="rounded-2xl border border-emerald-200/70 bg-emerald-50/50 p-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-bold dark:bg-emerald-950/20 dark:border-emerald-800/50">
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="w-4 h-4" /> حماية الرقم
              </span>
              <span className="text-muted-foreground">تم اليوم: <span className="text-foreground">{safety.sentToday}/{safety.dailyCap}</span></span>
              <span className="text-muted-foreground">فتح آخر ساعة: <span className="text-foreground">{safety.opensLastHour}</span></span>
              {cooldownLeft > 0 && (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                  <Timer className="w-3.5 h-3.5 animate-pulse" /> استراحة: {mmss(cooldownLeft)}
                </span>
              )}
              {safety.dailyCapped && (
                <span className="text-rose-600 dark:text-rose-400">الحد اليومي اتقفل — استكمل بكرة عشان الرقم يفضل آمن</span>
              )}
            </div>
          )}

          {/* ===== استراحة الأمان بعد 100 ===== */}
          {paused && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-center justify-between gap-3 dark:bg-amber-950/40 dark:border-amber-800/60">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                <p className="text-sm font-bold text-amber-800 dark:text-amber-200">
                  فتحت {HANDOFF_BREAK} محادثة في الجلسة دي، استراحة أمان عشان متتحظرش من واتساب.
                </p>
              </div>
              <button onClick={() => setPaused(false)}
                className="shrink-0 bg-amber-700 text-white text-xs font-extrabold rounded-lg px-3 py-2 hover:bg-amber-800">
                استكمال
              </button>
            </div>
          )}

          {/* ===== الرسالة الحالية ===== */}
          {data.current && data.current.status === "QUEUED" && !paused ? (
            <section className="rounded-2xl border-2 border-dashed border-[var(--c-primary)]/40 bg-card/80 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-[var(--c-primary)]">الرسالة الحالية</span>
                <span className="text-xs text-muted-foreground">
                  فاضل {stats?.queued ?? 0} في الانتظار
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <p className="font-extrabold">{data.current.recipientName}</p>
                <p dir="ltr" className="text-sm text-muted-foreground font-semibold">{data.current.recipientPhone}</p>
              </div>
              <div className="rounded-xl bg-muted/60 p-3 text-sm leading-relaxed max-h-40 overflow-y-auto" aria-label="نص الرسالة">
                {data.current.messageText}
              </div>
              <div className="flex flex-wrap gap-2">
                <button onClick={quickSend} disabled={busy || openBlocked}
                  className="bg-[var(--whatsapp)] text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center gap-2 shadow hover:brightness-95 disabled:opacity-60">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" />
                    : openBlocked ? <Timer className="w-4 h-4" />
                    : <Send className="w-4 h-4" />}
                  {openBlocked
                    ? cooldownLeft > 0 ? `استراحة حماية — ${mmss(cooldownLeft)}` : "الحد اليومي اتقفل — بكرة"
                    : "فتح وإرسال — ضغطة واحدة"}
                </button>
                <button
                  onClick={() => setEditTarget({ id: data.current!.id, name: data.current!.recipientName, text: data.current!.messageText })}
                  className="inline-flex items-center gap-1.5 text-sm font-bold border border-border rounded-xl px-3.5 py-2.5 hover:bg-muted/60">
                  <Pencil className="w-4 h-4" /> تعديل النص
                </button>
                <button onClick={copyCurrent}
                  className="inline-flex items-center gap-1.5 text-sm font-bold border border-border rounded-xl px-3.5 py-2.5 hover:bg-muted/60">
                  <Copy className="w-4 h-4" /> نسخ الرسالة
                </button>
                <button onClick={() => act("skip", data.current!.id)} disabled={busy}
                  className="inline-flex items-center gap-1.5 text-sm font-bold border border-border rounded-xl px-3.5 py-2.5 hover:bg-muted/60 disabled:opacity-60">
                  <SkipForward className="w-4 h-4" /> تخطي
                </button>
                <button onClick={() => act("fail", data.current!.id, "تعليم يدوي: مفيش رد/رقم غلط")} disabled={busy}
                  className="inline-flex items-center gap-1.5 text-sm font-bold text-rose-600 border border-rose-200 rounded-xl px-3.5 py-2.5 hover:bg-rose-50 disabled:opacity-60 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-400">
                  <XCircle className="w-4 h-4" /> الرقم ده فشل
                </button>
              </div>
              {data?.lastSent && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs font-bold">
                  <span className="text-muted-foreground">
                    آخر رسالة اتبعتت لـ<span className="font-extrabold text-foreground">{data.lastSent.recipientName}</span>
                    <span dir="ltr" className="text-muted-foreground"> ({data.lastSent.recipientPhone})</span>
                  </span>
                  <button onClick={undoLastSent} disabled={busy}
                    className="text-amber-700 border border-amber-300 rounded-lg px-2.5 py-1 hover:bg-amber-50 disabled:opacity-50 dark:text-amber-400 dark:border-amber-800 dark:hover:bg-amber-950/40">
                    الرقم غلط؟ رجّعها للقايمة
                  </button>
                </div>
              )}
            </section>
          ) : (stats?.queued ?? 0) === 0 && (stats?.sending ?? 0) > 0 ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 text-sm font-bold text-amber-800 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-200">
              خلصت التسليمات، فاضل تأكيد {stats!.sending} رسالة «تم فتح واتساب» من القائمة تحت (دوس ✓ لو بعتها فعلًا).
            </div>
          ) : (stats?.queued ?? 0) === 0 && (stats?.sending ?? 0) === 0 && (stats?.total ?? 0) > 0 ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 text-sm font-bold text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300">
              الدفعة خلصت تمامًا، مفيش رسايل في الانتظار. تعمل دفعة جديدة؟
            </div>
          ) : null}

          {/* ===== قائمة الرسايل ===== */}
          <section className="nk-glass rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <h3 className="font-extrabold text-sm">الرسايل ({data.items.length})</h3>
              <span className="text-[11px] text-muted-foreground font-bold">أول 200 رسالة</span>
            </div>
            <div className="max-h-[26rem] overflow-y-auto divide-y divide-border">
              {filteredItems.length === 0 ? (
                <p className="text-center text-xs font-bold text-muted-foreground py-6">مفيش رسايل في التصنيف ده.</p>
              ) : filteredItems.map((it) => (
                <QueueRow
                  key={it.id}
                  item={it}
                  busy={busy}
                  act={act}
                  onEdit={(it) => setEditTarget({ id: it.id, name: it.recipientName, text: it.messageText })}
                />
              ))}
            </div>
          </section>
        </>
      )}

      <CreateBatchDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={load} user={user} />
      <EditTextDialog
        target={editTarget}
        onClose={() => setEditTarget(null)}
        onSaved={async () => { setEditTarget(null); await load(); }}
      />
    </div>
  );
}

/** مودال تعديل نص رسالة قبل الإرسال — متاح للانتظار والفاشل بس (السيرفر بيمنع الباقي) */
function EditTextDialog({ target, onClose, onSaved }: {
  target: { id: string; name: string; text: string } | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (target) setText(target.text); }, [target]);

  async function save() {
    if (!target || busy) return;
    const t = text.trim();
    if (t.length < 2) { toast.error("اكتب نص الرسالة (حرفين على الأقل)."); return; }
    if (t.length > 2000) { toast.error("النص طويل — الحد 2000 حرف."); return; }
    setBusy(true);
    try {
      await api("/api/queue", { method: "PATCH", body: { action: "edit-text", itemId: target.id, text: t } });
      toast.success("اتعدّل نص الرسالة — هيتستخدم في فتح واتساب الجاي.");
      await onSaved();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Pencil className="w-5 h-5" /> تعديل الرسالة — {target?.name}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={7}
            maxLength={2000}
            dir="auto"
            aria-label="نص الرسالة"
            className="flex w-full rounded-xl border border-input bg-card px-3 py-2.5 text-sm leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-h-32"
          />
          <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground">
            <span>التعديل متاح قبل الإرسال بس — الرسايل المرسلة بتفضل زي ما اتبعتت.</span>
            <span>{text.length}/2000</span>
          </div>
          <button onClick={save} disabled={busy || text.trim().length < 2}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 text-sm w-full inline-flex items-center justify-center gap-2 shadow disabled:opacity-60">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            حفظ التعديل
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function QueueRow({ item, busy, act, onEdit }: {
  item: QueueItem;
  busy: boolean;
  act: (action: string, itemId?: string, error?: string) => Promise<Record<string, unknown> | null>;
  onEdit: (item: QueueItem) => void;
}) {
  // مراجعة 28/12 13:05: كل رسالة سطر واحد — الطالب · النوع · الحالة · الوقت —
  // والتفاصيل (النص الكامل والأزرار) تفتح بالضغط
  const [open, setOpen] = useState(false);
  const typeLabel = item.templateKey === "low_balance" ? "رصيد" : item.templateKey === "payment_confirm" ? "دفعات" : "عام";
  return (
    <div>
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30 text-start"
        aria-expanded={open}
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-bold text-sm truncate">{item.recipientName}</span>
            <span className="text-[10px] font-extrabold rounded-full bg-muted px-2 py-0.5 text-muted-foreground">{typeLabel}</span>
            <span className={`text-[10px] font-extrabold rounded-full px-2 py-0.5 ${STATUS_STYLE[item.status]}`}>
              {STATUS_LABEL[item.status]}
            </span>
          </span>
          <span className="block text-[11px] text-muted-foreground mt-0.5 truncate">
            <span dir="ltr">{item.recipientPhone}</span> · {formatDateOf(item.createdAt)} · {formatTimeISO12(item.createdAt)}
            {item.lastError && <span className="text-rose-600 dark:text-rose-400"> · {item.lastError}</span>}
          </span>
        </span>
        <ChevronDown className={cn("w-4 h-4 shrink-0 text-muted-foreground transition", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="px-4 pb-3 space-y-2">
          <div className="rounded-xl bg-muted/60 p-3 text-sm leading-relaxed max-h-40 overflow-y-auto" aria-label="نص الرسالة">
            {item.messageText}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(item.status === "QUEUED" || item.status === "FAILED") && (
              <button disabled={busy}
                onClick={() => onEdit(item)}
                className="inline-flex items-center gap-1 text-xs font-bold border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted disabled:opacity-50">
                <Pencil className="w-3.5 h-3.5" /> تعديل النص
              </button>
            )}
            {item.status === "SENDING" && (
              <>
                <button disabled={busy}
                  onClick={() => act("confirm-sent", item.id)}
                  className="inline-flex items-center gap-1 text-xs font-extrabold bg-emerald-100 text-emerald-700 rounded-lg px-2.5 py-1.5 hover:bg-emerald-200 disabled:opacity-50 dark:text-emerald-300">
                  <CheckCheck className="w-3.5 h-3.5" /> تم الإرسال
                </button>
                <button disabled={busy}
                  onClick={() => act("fail", item.id, "أكدها الموظف: فشل التسليم")}
                  className="inline-flex items-center gap-1 text-xs font-extrabold bg-rose-50 text-rose-600 rounded-lg px-2.5 py-1.5 hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/40 dark:text-rose-400">
                  <XCircle className="w-3.5 h-3.5" /> فشل
                </button>
              </>
            )}
            {item.status !== "SENDING" && item.status !== "SENT" && (
              <button disabled={busy}
                onClick={() => act("retry-item", item.id)}
                className="inline-flex items-center gap-1 text-xs font-bold border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted disabled:opacity-50">
                <RotateCcw className="w-3.5 h-3.5" /> رجوع للانتظار
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

type GroupInfo = { id: string; name: string; subject: string; grade: string };

function CreateBatchDialog({ open, onClose, onCreated, user }: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  user: SessionUser;
}) {
  const [source, setSource] = useState<"low_balance" | "group" | "all">("low_balance");
  const [groupId, setGroupId] = useState("");
  const [groups, setGroups] = useState<GroupInfo[]>([]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api<{ groups: GroupInfo[] }>("/api/academics", { silent: true })
      .then((d) => setGroups(d.groups ?? []))
      .catch(() => {});
  }, [open]);

  async function create() {
    if (busy) return;
    if (source === "group" && !groupId) {
      toast.error("اختار المجموعة الأول.");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ created: number; deduped: number; invalidCount: number; batchLabel: string }>("/api/queue", {
        method: "POST",
        body: { source, groupId: groupId || undefined, customTitle: title.trim() || undefined },
      });
      const parts = [`اتعمل طابور بـ ${res.created} رسالة`];
      if (res.deduped > 0) parts.push(`${res.deduped} اتجاوزوا (اتبعتوا قبل كده الشهر ده)`);
      if (res.invalidCount > 0) parts.push(`${res.invalidCount} رقم مش صحيح اتفلتر`);
      toast.success(parts.join("، "), { duration: 6000 });
      onCreated();
      onClose();
      setTitle("");
      setGroupId("");
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="w-5 h-5" /> دفعة رسائل جديدة
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-sm font-bold">المرسل إليهم</label>
            <Select value={source} onValueChange={(v) => setSource(v as typeof source)}>
              <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="low_balance">اللي عليهم فلوس (رصيد سالب)</SelectItem>
                <SelectItem value="group">مجموعة محددة</SelectItem>
                <SelectItem value="all">كل الطلاب المسجلين</SelectItem>
              </SelectContent>
            </Select>
            {source === "low_balance" && (
              <p className="text-[11px] text-muted-foreground font-semibold">
                لازم تكون مفعّلة «تنبيهات الرصيد» من الإعدادات، والرسالة بتتلخص شهريًا لكل طالب
              </p>
            )}
          </div>

          {source === "group" && (
            <div className="space-y-1.5">
              <label className="text-sm font-bold">المجموعة</label>
              <Select value={groupId || undefined} onValueChange={setGroupId}>
                <SelectTrigger className="h-11"><SelectValue placeholder="اختار المجموعة" /></SelectTrigger>
                <SelectContent>
                  {groups.map((g) => (
                    <SelectItem key={g.id} value={g.id}>{g.grade}، {g.subject} ({g.name})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="batch-title" className="text-sm font-bold">اسم الدفعة (اختياري)</label>
            <input id="batch-title" value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="مثلاً: تنبيه تغيير مواعيد الحصص"
              className="flex h-11 w-full rounded-xl border border-input bg-card px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </div>

          <div className="rounded-xl bg-muted/50 p-3 text-[11px] leading-relaxed text-muted-foreground font-semibold">
            التسليم يدوي: النظام هيجهّز الرسايل واحدة واحدة، وانت اللي بتفتح كل محادثة واتساب بنفسك وتابعها.
            مفيش إرسال أوتوماتيك، ودي الصراحة الكاملة.
          </div>

          <button onClick={create} disabled={busy}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 text-sm w-full inline-flex items-center justify-center gap-2 shadow disabled:opacity-60">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            إنشاء الطابور
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
