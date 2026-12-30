"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Keyboard, ScanLine, ListChecks, Loader2, Zap, CameraOff, CheckCircle2,
  AlertTriangle, XCircle, Clock3, Undo2, Search, Pin, PinOff, LayoutGrid,
  Wallet, UserPlus, ArrowLeftRight, Banknote, HandCoins, Navigation, X, ArrowDown,
  ChevronDown, ChevronUp, Users, Wifi, WifiOff, RefreshCw, LockOpen, Lock,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, fmt, normalizeDigits, formatTime12, ATTENDANCE_LABEL, userCan, type SessionUser, formatTimeISO12 } from "./lib";
import { useCaps } from "./caps";
import { QrCameraScanner } from "./qr-scanner";
import { feedback, unlockAudio, useWakeLock } from "./feedback";
import { FeedbackControls } from "./feedback-controls";
import { useOnlineStatus, queueScan, readPending } from "./pwa";
import { QuickRegisterDialog } from "./quick-register";
import { InstantPayCard, type InstantPayResult, type InstantPayTarget } from "./instant-pay";

/* ============================================================
   طابور الاستقبال، لوحة الحضور الموحدة (نسخة الريسيبشن السريعة)
   ------------------------------------------------------------
   الفكرة: الموظف اللي واقف على الكونتينر يسجل طالب ورا طالب
   في أي مجموعة، من غير خروج ودخول:
   1) «تسجيل فوري»: الكود يتحل → الحضور يتسجل لوحده (من غير زرار)
      وبيظهر إيصال بيرفرف ويختفي، والفوكس يرجع للخانة فورًا.
   2) «مساحة الكشوف»: كل الحصص المفتوحة كشوفها جنبه، ديسكتوب
      أعمدة جنب بعض، وموبايل كاروسيل بيتمرر باللمس بين المجموعات.
   3) «سجل الطابور»: كل تسجيل (كود/اسم/سكان) في سجل واحد بزر
      تراجع لكل سطر، الغلطة بتصلح من مكان واحد.
   الحالات المحتاجة قرار (مش مسجل بالمجموعة / مفيش حصة مفتوحة)
   بتظهر كارت تفاعلي زي ما هي، والتوجيه التلقائي زي ما هو.
============================================================ */

type PanelSess = {
  id: string; startTime: string; endTime: string; status: string; date: string;
  subject: string; groupName: string; grade: string; teacher: string | null;
  groupId: string; price: number; room: string | null; attendanceCount: number;
};

type UARes = {
  status: "GREEN" | "ORANGE" | "RED";
  message?: string;
  hint?: string | null;
  route?: "UNIQUE" | "MULTIPLE" | "HINT";
  candidates?: CandidateInfo[];
  student?: {
    id: string; name: string; code: string; phone: string | null; parentName: string | null;
    parentPhone: string | null; grade: string | null; status: string;
    subjects: string[]; groups: { id: string; name: string; subject: string }[];
  };
  session?: PanelSess | null;
  registered?: boolean;
  // مطابقة المرحلة: مش مسجل في المجموعة بس مرحلته هي دي — حضور مباشر والتسجيل تلقائي
  gradeMatch?: boolean;
  price?: number;
  balance?: number;
  amountDue?: number | null;
  alreadyAttended?: boolean;
  attendanceStatus?: string | null;
  sessionClosed?: boolean;
  autoHint?: { kind: string; message: string; sessions: { subject: string; groupName: string; grade: string; status: string; startTime: string }[]; openable?: boolean } | null;
  // حصص الطالب النهارده اللي اتفتحت لوحدها وقت المسح (حصته مجدولة النهارده ومتفتحتش)
  autoOpened?: { subject: string; groupName: string; grade: string; startTime: string }[];
  // بند ١ (برومبت الإصلاح): الطالب مؤرشف — بياناته ترجع عشان زرار «رجّعه من الأرشيف» يشتغل
  archived?: { id: string; name: string; code: string; externalCode?: string | null } | null;
  canRegister?: boolean;
};

/** مرشح حصة، لما أكتر من حصة مؤهلة تكون شغالة والنظام ميخمّش */
type CandidateInfo = {
  sessionId: string; subject: string; groupName: string; grade: string;
  teacher: string | null; startTime: string; room: string | null;
  price: number; live: boolean; registered: boolean; alreadyAttended: boolean;
};

/** صف في طابور الدفع، طالب اتسجل حضوره وعليه مستحق على الحصة دي */
type PayItem = {
  studentId: string; sessionId: string;
  studentName: string; studentCode: string;
  sessionLabel: string; subject: string;
  due: number; // piastres
  wallet: number; // المحفظة المتاحة (موجب بس)
  balance: number; // الرصيد الكامل (سالب = دين سابق)
};

type RosterRow = {
  studentId: string; name: string; code: string;
  status: "PRESENT" | "LATE" | "EXCUSED" | null;
  attId: string | null; charged: number | null;
  // بند ١: الطالب مؤرشف — يظهر بشارة «مؤرشف» وزراراته مقفولة في الكشف
  archived?: boolean;
  // خروج الطالب (check-out): ISO من السيرفر — null = لسه جوه
  checkoutAt: string | null;
  checkedOutByName: string | null; // مين سجّل الخروج (للعرض)
};

/** إيصال الطابور، كل تسجيل بيركب هنا (حتى المسجل بالسكان) بزر تراجع */
type Receipt = {
  id: number;
  kind: "OK" | "LATE" | "DUP" | "WARN" | "ERR" | "PENDING" | "INFO";
  name: string; code?: string;
  line: string; warnLine?: string;
  at: string;
  attId?: string | null;
  studentId?: string;
  sessionId?: string;
  undoable: boolean;
  undoing?: boolean;
  /** مفتاح idempotency للعمليات غير المؤكدة، نفس المفتاح في إعادة المحاولة */
  idemKey?: string;
  payload?: Record<string, unknown>;
};

const CAMERA_IDLE_MS = 45_000;
/** مدة بقاء الإيصال الفوري، النجاح يختفي بسرعة (اليوم بيفضل في سجل الطابور)،
 *  والغلط/غير المؤكد بيفضل أطول، والخطأ الصريح والأوضاع المحتاجة قرار
 *  مابيختفوا لوحدهم خلاص (الأخطاء المهمة تفضل ظاهرة لحد ما تتصلح/تتقفل يدويًا). */
const FLASH_MS: Record<Receipt["kind"], number> = {
  OK: 2600, DUP: 2600, LATE: 4500, WARN: 4500, INFO: 4500, ERR: 0, PENDING: 0,
};
const INSTANT_KEY = "nk-ua-instant";
/** عدد الحصص اللي بتظهر دايمًا في شريط الشغل، الباقي مطوي في الموبايل
 *  (عشان خانة الكود تفضل بارزة فوق) ومكشوفة كلها على الديسكتوب. */
const STRIP_VISIBLE = 2;

const KIND_CLS: Record<Receipt["kind"], string> = {
  OK: "border-[var(--nk-ok-border)] bg-[var(--nk-ok-bg)] text-[var(--nk-ok-strong)]",
  LATE: "border-[var(--nk-warn-border)] bg-[var(--nk-warn-bg)] text-[var(--nk-warn-strong)]",
  DUP: "border-[var(--nk-warn-border)] bg-[var(--nk-warn-bg)] text-[var(--nk-warn-strong)]",
  WARN: "border-[var(--nk-warn-border)] bg-[var(--nk-warn-bg)] text-[var(--nk-warn-strong)]",
  ERR: "border-[var(--nk-danger-border)] bg-[var(--nk-danger-bg)] text-[var(--nk-danger-strong)]",
  PENDING: "border-[var(--nkx-pending-line)] bg-[var(--nkx-pending-bg)] text-[var(--nkx-pending)]",
  INFO: "border-border bg-muted/60 text-foreground",
};
const KIND_TEXT: Record<Receipt["kind"], string> = {
  OK: "text-[var(--nk-ok-strong)]",
  LATE: "text-[var(--nk-warn-strong)]",
  DUP: "text-[var(--nk-warn-strong)]",
  WARN: "text-[var(--nk-warn-strong)]",
  ERR: "text-[var(--nk-danger-strong)]",
  PENDING: "text-[var(--nkx-pending)]",
  INFO: "text-muted-foreground",
};

function ReceiptIcon({ kind, className }: { kind: Receipt["kind"]; className?: string }) {
  const I = kind === "ERR" ? XCircle
    : kind === "PENDING" ? Loader2
    : kind === "LATE" ? Clock3
    : kind === "WARN" || kind === "INFO" ? AlertTriangle
    : CheckCircle2;
  return <I className={cn(className, kind === "PENDING" && "animate-spin")} />;
}

export function UnifiedAttendancePanel({ user }: { user: SessionUser }) {
  const caps = useCaps();
  const [mode, setMode] = useState<"code" | "scan" | "name">("code");
  const [sessions, setSessions] = useState<PanelSess[]>([]);
  const [res, setRes] = useState<UARes | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [flash, setFlash] = useState<Receipt | null>(null);
  const [query, setQuery] = useState("");
  const [nameMatches, setNameMatches] = useState<{ id: string; code: string; name: string; phone: string | null; grade: string | null }[]>([]);
  const [showSuggest, setShowSuggest] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [rosters, setRosters] = useState<Record<string, RosterRow[]>>({});
  const [rosterLoading, setRosterLoading] = useState<Record<string, boolean>>({});
  const [marking, setMarking] = useState<Record<string, boolean>>({});
  const [instant, setInstant] = useState(true);
  const [unpinned, setUnpinned] = useState<Set<string>>(new Set());
  // وميض نجاح المسح، رنجة هادية حوالين إطار الكاميرا لحظة تسجيل صحيح
  const [scanPulse, setScanPulse] = useState(0);
  // شريط الحصص، باقي الحصص (فوق اتنين) مطوية في الموبايل عشان الخانة تفضل بارزة فوق
  const [stripAll, setStripAll] = useState(false);
  // ===== طابور الدفع، طلاب الحصص المفتوحة اللي عليهم مستحقات =====
  const [payItems, setPayItems] = useState<PayItem[]>([]);
  const [payOpen, setPayOpen] = useState<string | null>(null); // studentId اللي panel الدفع بتاعته مفتوح
  // ===== تصحيح: نقل حضور لحصة تانية + طالب جديد سريع =====
  const [moveTarget, setMoveTarget] = useState<{ sess: PanelSess; row: RosterRow } | null>(null);
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  // ===== بند ٤: قفل الحصة من اللوحة الموحدة — نفس الفعل اللي في لوحة اليوم (نفس الـAPI، 409 = تأكيد) =====
  const [closingSessId, setClosingSessId] = useState<string | null>(null);
  const [closeConfirm, setCloseConfirm] = useState<{ sess: PanelSess; pending: number } | null>(null);
  // ===== التحصيل الفوري، لوحة التحصيل بتظهر في نفس مكان النتيجة لحظة نجاح الحضور =====
  const [instantPay, setInstantPay] = useState<InstantPayTarget | null>(null);
  const lastActivityRef = useRef(Date.now());
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const receiptIdRef = useRef(0);
  const payQueueRef = useRef<HTMLDivElement>(null); // للقفز لطابور الدفع من الشيب بتاع الملخص

  const online = useOnlineStatus();
  const nameCap = caps.name_attendance.enabled; // كتابة كود + ضغطة اسم = NAME
  const qrCap = caps.static_qr.enabled;         // سكان كارت الطالب = STATIC_QR
  const lateCap = caps.late_checkin.enabled;
  const canRegisterStudents = user.role === "MANAGER" || !!user.canAddStudents; // نفس منطق سيرفر scan/mark
  const isManager = user.role === "MANAGER"; // التراجع عن الخروج للمدير بس (زي undo سيرفر checkout)
  // بند ٤: قفل الحصة من اللوحة الموحدة — نفس صلاحية فحص السيرفر (END_SESSION)
  const canEndSession = userCan(user, "END_SESSION");

  // ===== «تسجيل فوري»، محفوظ لكل جهاز (افتراضي: شغال) =====
  useEffect(() => {
    try {
      const v = localStorage.getItem(INSTANT_KEY);
      if (v !== null) setInstant(v === "1");
    } catch { /* ignore */ }
  }, []);
  const toggleInstant = useCallback(() => {
    setInstant((v) => {
      try { localStorage.setItem(INSTANT_KEY, v ? "0" : "1"); } catch { /* ignore */ }
      return !v;
    });
  }, []);

  // ===== تحميل حصص النهاردة (لشريط الشغل + وضع الاسم) =====
  const loadSessions = useCallback(async () => {
    try {
      const d = await api<{ sessions: PanelSess[] }>(`/api/sessions?date=${ymdCairo()}`);
      setSessions(d.sessions.filter((s) => s.status !== "CANCELLED"));
    } catch { /* شاشة بتفضل فاضية بدون كراش */ }
  }, []);
  useEffect(() => { loadSessions(); }, [loadSessions]);
  useEffect(() => {
    const reload = () => loadSessions();
    window.addEventListener("nk-sessions-changed", reload);
    window.addEventListener("focus", reload);
    return () => { window.removeEventListener("nk-sessions-changed", reload); window.removeEventListener("focus", reload); };
  }, [loadSessions]);

  const openSessions = useMemo(() => sessions.filter((s) => s.status === "OPEN"), [sessions]);

  // ===== مؤقت سكون الكاميرا =====
  const touchActivity = useCallback(() => { lastActivityRef.current = Date.now(); }, []);
  useEffect(() => {
    if (!camOn) return;
    const iv = setInterval(() => {
      if (Date.now() - lastActivityRef.current > CAMERA_IDLE_MS) {
        setCamOn(false);
        toast.info("الكاميرا اتقفلت تلقائيًا لتوفير البطارية.", { duration: 5000 });
      }
    }, 5000);
    return () => clearInterval(iv);
  }, [camOn]);
  useEffect(() => {
    const on = () => { lastActivityRef.current = Date.now(); };
    window.addEventListener("pointerdown", on);
    window.addEventListener("keydown", on);
    return () => { window.removeEventListener("pointerdown", on); window.removeEventListener("keydown", on); };
  }, []);
  useWakeLock(camOn);

  // ===== فتح audio context عند أول لمسة =====
  useEffect(() => {
    const on = () => unlockAudio();
    window.addEventListener("pointerdown", on, { once: true });
    window.addEventListener("keydown", on, { once: true });
    return () => { window.removeEventListener("pointerdown", on); window.removeEventListener("keydown", on); };
  }, []);

  // ===== البحث الموحد (بند ٥) — خانة واحدة تفهم الاسم أو الكود أو التليفون (+) =====
  // الكود الكامل (٥ أرقام) مابيدورش اقتراحات خلاص — بيتقدم للمسح على طول = قفل على الطالب ده
  useEffect(() => {
    const raw = query.trim();
    if (!raw || /^\d{5}$/.test(raw)) { setNameMatches([]); setShowSuggest(false); return; }
    const t = setTimeout(async () => {
      try {
        const d = await api<{ students: { id: string; code: string; name: string; phone: string | null; grade: string | null }[] }>(`/api/lookup?q=${encodeURIComponent(raw)}`);
        // الأدق الأول من السيرفر (اسم يبدأ → اسم فيه → تليفون يبدأ → تليفون فيه)
        setNameMatches(d.students.slice(0, 8));
        setShowSuggest(true);
      } catch { /* ignore */ }
    }, 200);
    return () => clearTimeout(t);
  }, [query]);

  // ===== auto-submit: كود 5 أرقام بيتقدم لوحده =====
  const busyRef = useRef(false);
  useEffect(() => { busyRef.current = busy; }, [busy]);
  const resolveRef = useRef<(q: string) => Promise<void>>(async () => {});
  useEffect(() => {
    const raw = query.trim();
    if (/^\d{5}$/.test(raw) && !busyRef.current) {
      const t = setTimeout(() => resolveRef.current(raw), 150);
      return () => clearTimeout(t);
    }
  }, [query]);

  // ===== الإيصالات، قلب سجل الطابور =====
  const pushReceipt = useCallback((rc: Omit<Receipt, "id" | "at">) => {
    const id = ++receiptIdRef.current;
    const full: Receipt = { ...rc, id, at: formatTimeISO12(new Date()) };
    setReceipts((rs) => [full, ...rs].slice(0, 30));
    setFlash(full);
  }, []);
  // الإيصال الكبير بيختفي لوحده (مدة حسب الحالة)، السجل بيفضل فيه كل حاجة
  useEffect(() => {
    if (!flash) return;
    const ms = FLASH_MS[flash.kind];
    if (!ms) return; // غير المؤكد مابيختفيش لوحده، محتاج قرار
    const t = setTimeout(() => setFlash((f) => (f && f.id === flash.id ? null : f)), ms);
    return () => clearTimeout(t);
  }, [flash]);

  // وميض إطار السكان، بيتنضف لوحده بعد نفس مدة الأنيميشن
  useEffect(() => {
    if (!scanPulse) return;
    const t = setTimeout(() => setScanPulse(0), 700);
    return () => clearTimeout(t);
  }, [scanPulse]);

  // ===== تراجع من سجل الطابور، يصلح الغلطة حتى من غير كشف مفتوح =====
  const undoReceipt = useCallback(async (rc: Receipt) => {
    if (!rc.attId || rc.undoing) return;
    setReceipts((rs) => rs.map((x) => (x.id === rc.id ? { ...x, undoing: true } : x)));
    try {
      await api(`/api/attendance/mark?attendanceId=${rc.attId}`, { method: "DELETE" });
      setReceipts((rs) => rs.filter((x) => x.id !== rc.id));
      setFlash((f) => (f && f.id === rc.id ? null : f));
      // لو كشف الحصة ده محمل، قلب الصف تاني لحظيًا
      if (rc.sessionId) {
        setRosters((rs) => {
          if (!rs[rc.sessionId!]) return rs;
          return { ...rs, [rc.sessionId!]: (rs[rc.sessionId!] ?? []).map((r) => (r.studentId === rc.studentId ? { ...r, status: null, attId: null, charged: null, checkoutAt: null, checkedOutByName: null } : r)) };
        });
      }
      feedback("orange");
      loadSessions();
    } catch (e) {
      setReceipts((rs) => rs.map((x) => (x.id === rc.id ? { ...x, undoing: false } : x)));
      toast.error(e instanceof Error ? e.message : "التراجع ماعملش، جرب تاني.");
    }
  }, [loadSessions]);

  // ===== طابور الدفع، طلاب مستحقين من الحصص المفتوحة (C Wallet first-class) =====
  const loadPayQueue = useCallback(async () => {
    try {
      const d = await api<{ pending: PayItem[] }>("/api/payments/pending");
      setPayItems(d.pending ?? []);
    } catch { /* طابور الدفع مش حرج، الشاشة تفضل شغالة */ }
  }, []);
  useEffect(() => { loadPayQueue(); }, [loadPayQueue]);
  // polling 30s، جهاز تاني سجّل/حصّل → الطابور يتحدث لوحده
  useEffect(() => {
    const iv = setInterval(() => { loadPayQueue(); }, 30_000);
    return () => clearInterval(iv);
  }, [loadPayQueue]);

  // ===== تسجيل حضور (قلب التسجيل للطرق التلاتة) =====
  // OPTIMISTIC: الضغطة بتقلّب الصف في الكشف في نفس اللحظة، الطلب بيمشي للسيرفر في الخلفية
  // ولو فشل الصف بيرجع زي ما كان + رسالة غلط. كل تسجيل بيركب إيصال في سجل الطابور.
  const doMark = useCallback(async (opts: {
    studentId: string; sessionId: string; status?: "PRESENT" | "LATE";
    display: string; sessLabel: string; method?: "MANUAL" | "QR_SCAN";
    rosterSessionId?: string; code?: string;
    walletAmount?: number; // C Wallet: خصم صريح اختياري جوه نفس ترانزاكشن الحضور
    retryIdemKey?: string; // إعادة محاولة عملية غير مؤكدة، نفس المفتاح
  }) => {
    const mKey = `${opts.rosterSessionId ?? opts.sessionId}:${opts.studentId}`;
    if (marking[mKey]) return;
    setMarking((m) => ({ ...m, [mKey]: true }));
    const nextStatus = (opts.status ?? "PRESENT") as RosterRow["status"];

    // ===== أوفلاين: الحضور بيتقاطع في طابور الأوفلاين (idemKey ثابت) ويتزامن لما النت يرجع =====
    // الدفع بيفضل online-only (سياسة النظام، الخصم المالي authoritative بس مع السيرفر).
    if (!online) {
      const code = opts.code ?? opts.studentId.slice(-5);
      queueScan({
        idemKey: `ua-off-${opts.sessionId.slice(-8)}-${code}-${Date.now()}`,
        sessionId: opts.sessionId, query: code, label: code,
        deviceTime: new Date().toISOString(),
      });
      pushReceipt({
        kind: "PENDING", name: opts.display, code: opts.code,
        line: `أوفلاين، اتحفظ في طابور المزامنة ويتسجل أول ما النت يرجع`,
        studentId: opts.studentId, sessionId: opts.sessionId, undoable: false,
      });
      feedback("orange");
      setMarking((m) => { const n = { ...m }; delete n[mKey]; return n; });
      return;
    }
    // مفتاح idempotency ثابت للمحاولة كلها (الطلب + إعاداته)، مش بيتغير
    const idemKey = opts.retryIdemKey
      ?? `ua-${opts.studentId.slice(-8)}-${opts.sessionId.slice(-8)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const payload: Record<string, unknown> = {
      studentId: opts.studentId, sessionId: opts.sessionId,
      status: opts.status ?? "PRESENT", method: opts.method ?? "MANUAL", idemKey,
    };
    if (opts.walletAmount && opts.walletAmount > 0) payload.walletAmount = opts.walletAmount;
    // لحظة الضغطة: قلب الصف فورًا (قبل أي شبكة)
    const prevRow = opts.rosterSessionId
      ? (rosters[opts.rosterSessionId] ?? []).find((r) => r.studentId === opts.studentId)
      : undefined;
    if (opts.rosterSessionId && prevRow && !prevRow.status) {
      setRosters((rs) => ({
        ...rs,
        [opts.rosterSessionId!]: (rs[opts.rosterSessionId!] ?? []).map((r) =>
          r.studentId === opts.studentId ? { ...r, status: nextStatus, checkoutAt: null, checkedOutByName: null } : r,
        ),
      }));
    }

    // fetch واحد مع timeout، يفرّق بين رفض صريح (4xx) ونتيجة غير مؤكدة (شبكة/timeout):
    // الانقطاع مش دليل رفض، السجل ممكن يكون اتكتب، فإعادة المحاولة بنفس المفتاح آمنة.
    const attempt = async (): Promise<
      { ok: true; m: { alreadyAttended: boolean; charged: number | null; balance: number; amountDue: number; attendanceId?: string; walletDeducted?: number; overLimit?: boolean; overLimitPi?: number } } |
      { ok: false; kind: "ERR" | "PENDING"; msg: string }
    > => {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 12_000);
      try {
        const res = await fetch("/api/attendance/mark", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: ac.signal,
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, kind: "ERR", msg: String(j?.error ?? `السيرفر رفض التسجيل (${res.status}).`) };
        return { ok: true, m: j };
      } catch {
        return { ok: false, kind: "PENDING", msg: "النتيجة غير مؤكدة، الشبكة انقطعت وقت التأكيد." };
      } finally {
        clearTimeout(t);
      }
    };

    let r = await attempt();
    // إعادة تأكيد تلقائية ×2 بنفس المفتاح (1.5s ثم 4s)، للحالات غير المؤكدة بس
    if (!r.ok && r.kind === "PENDING") {
      for (const wait of [1500, 4000]) {
        await new Promise((res) => setTimeout(res, wait));
        r = await attempt();
        if (r.ok || r.kind === "ERR") break;
      }
    }
    if (r.ok) {
      const m = r.m;
      const note = m.alreadyAttended
        ? "متسجل من قبل"
        : `${opts.status === "LATE" ? "متأخر" : "حاضر"} · ${opts.sessLabel}${m.charged ? ` · اتحسب ${fmt(m.charged)} ج` : ""}${m.walletDeducted ? ` · محفظة ${fmt(m.walletDeducted)} ج` : ""}`;
      // بند ٢ (٣٠ ديسمبر): المستحق فوق الحد المسموح — تنبيه أحمر مش رفض، والحضور محفوظ عادي
      const warn = m.overLimit
        ? `مسجل حضور — عليه مستحق فوق الحد المسموح ${fmt(m.overLimitPi ?? 0)} ج`
        : (m.amountDue ?? 0) > 0 ? `عليه مستحقات ${fmt(m.amountDue)} ج، الرصيد ${fmt(m.balance)} ج` : undefined;
      pushReceipt({
        kind: m.alreadyAttended ? "DUP" : opts.status === "LATE" ? "LATE" : "OK",
        name: opts.display, code: opts.code, line: note,
        warnLine: warn,
        attId: m.alreadyAttended ? null : (m.attendanceId ?? null),
        studentId: opts.studentId, sessionId: opts.sessionId,
        undoable: !m.alreadyAttended,
      });
      if (!m.alreadyAttended) { feedback("green"); if (camOn) setScanPulse(Date.now()); } else feedback("orange");
      // ===== التحصيل الفوري: حضور جديد فيه متبقٍ بعد الخصم التلقائي من المحفظة (بند ٧) →
      // لوحة التحصيل تظهر فورًا في نفس مكان النتيجة — على المتبقي فقط (المستحق = charged − المخصوم).
      // (المستحق والرصيد من ردّ السيرفر — مش من الواجهة). تخطيها/قفلها مش بيلغي الحضور.
      const dueAfterWallet = (m.charged ?? 0) - (m.walletDeducted ?? 0);
      if (!m.alreadyAttended && dueAfterWallet > 0 && caps.rec_instant_pay.enabled) {
        setInstantPay({
          studentId: opts.studentId, studentName: opts.display, studentCode: opts.code ?? "",
          sessionId: opts.sessionId, sessionLabel: opts.sessLabel,
          duePi: dueAfterWallet,
          // رصيد الطالب بعد الحضور والخصم التلقائي (الرد السيرفر هو المصدر)
          balancePi: m.balance ?? 0,
          // المحفظة المتاحة للحصة = الرصيد الموجب بعد الخصم التلقائي
          walletPi: Math.max(m.balance ?? 0, 0),
        });
      }
      // تحديث الكارت لو هو نفس الطالب، التسجيل نجح فهو بقى «متسجل» في الحالتين
      setRes((cur) => cur?.student?.id === opts.studentId && cur.session?.id === opts.sessionId
        ? { ...cur, alreadyAttended: true, attendanceStatus: opts.status ?? "PRESENT", balance: m.balance, amountDue: m.amountDue }
        : cur);
      // تثبيت الكشف بالبيانات الحقيقية من الرد (المبلغ المتحسب بالظبط)
      if (opts.rosterSessionId) {
        setRosters((rs) => {
          const rows = rs[opts.rosterSessionId!];
          if (!rows) return rs;
          return { ...rs, [opts.rosterSessionId!]: rows.map((r2) => r2.studentId === opts.studentId ? { ...r2, status: nextStatus, charged: m.charged, checkoutAt: null, checkedOutByName: null } : r2) };
        });
      }
      loadSessions(); // العدادات تتحدث
      loadPayQueue(); // الطالب بقى في طابور الدفع لو عليه مستحقات
    } else if (r.kind === "ERR") {
      // رفض صريح نهائي، رجوع فوري
      if (opts.rosterSessionId && prevRow) {
        setRosters((rs) => ({
          ...rs,
          [opts.rosterSessionId!]: (rs[opts.rosterSessionId!] ?? []).map((r2) =>
            r2.studentId === opts.studentId ? { ...r2, status: prevRow.status, attId: prevRow.attId, charged: prevRow.charged, checkoutAt: prevRow.checkoutAt, checkedOutByName: prevRow.checkedOutByName } : r2,
          ),
        }));
      }
      pushReceipt({ kind: "ERR", name: opts.display, code: opts.code, line: r.msg, undoable: false });
      feedback("red");
      toast.error(r.msg);
    } else {
      // غير مؤكد بعد 3 محاولات، إيصال نطّاق بيتستنى فيه المزامنة (زرار «اتأكد» بنفس المفتاح)
      pushReceipt({
        kind: "PENDING", name: opts.display, code: opts.code,
        line: r.msg, undoable: false, idemKey, payload,
      });
      feedback("orange");
      toast.warning("الشبكة ضعيفة، التسجيل في وضع «غير مؤكد». دوس «اتأكد» في سجل الطابور أو استنى.", { duration: 8000 });
    }
    setMarking((m) => { const n = { ...m }; delete n[mKey]; return n; });
  }, [marking, online, loadSessions, loadPayQueue, rosters, pushReceipt, camOn, caps]);

  // ===== تأكيد عملية غير مؤكدة يدويًا، نفس الـ idemKey: السيرفر بيرجّع نفس النتيجة من غير ازدواج =====
  const confirmPending = useCallback(async (rc: Receipt) => {
    if (!rc.idemKey || !rc.payload || rc.undoing) return;
    setReceipts((rs) => rs.map((x) => (x.id === rc.id ? { ...x, undoing: true } : x)));
    try {
      const res = await fetch("/api/attendance/mark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...rc.payload, idemKey: rc.idemKey }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReceipts((rs) => rs.filter((x) => x.id !== rc.id));
        pushReceipt({ kind: "ERR", name: rc.name, code: rc.code, line: String(j?.error ?? "التسجيل ماعملش فعلًا، أعد المحاولة."), undoable: false });
        feedback("red");
        return;
      }
      setReceipts((rs) => rs.filter((x) => x.id !== rc.id));
      const m = j as { alreadyAttended?: boolean; charged?: number | null; amountDue?: number; attendanceId?: string; overLimit?: boolean; overLimitPi?: number };
      pushReceipt({
        kind: m.alreadyAttended ? "DUP" : "OK", name: rc.name, code: rc.code,
        line: m.alreadyAttended ? "تأكيد من السيرفر: متسجل من قبل" : "تأكيد من السيرفر ✓",
        warnLine: m.overLimit
          ? `مسجل حضور — عليه مستحق فوق الحد المسموح ${fmt(m.overLimitPi ?? 0)} ج`
          : (m.amountDue ?? 0) > 0 ? `مستحقات ${fmt(m.amountDue!)} ج` : undefined,
        attId: m.alreadyAttended ? null : (m.attendanceId ?? null),
        studentId: rc.studentId, sessionId: rc.sessionId, undoable: !m.alreadyAttended,
      });
      feedback(m.alreadyAttended ? "orange" : "green");
      loadSessions();
      loadPayQueue();
    } catch {
      setReceipts((rs) => rs.map((x) => (x.id === rc.id ? { ...x, undoing: false } : x)));
      toast.error("لسه مفيش نت، جرب تاني.");
    }
  }, [pushReceipt, loadSessions]);

  // ===== حذف رصد من كشف مفتوح (⟲) =====
  const deleteMark = useCallback(async (s: PanelSess, r: RosterRow) => {
    const snapshot = r;
    // OPTIMISTIC: العلامة تختفي فورًا، لو فشل السيرفر بترجع زي ما كانت
    setRosters((rs) => ({ ...rs, [s.id]: (rs[s.id] ?? []).map((x) => (x.studentId === r.studentId ? { ...x, status: null, attId: null, charged: null, checkoutAt: null, checkedOutByName: null } : x)) }));
    try {
      await api(`/api/attendance/mark?attendanceId=${r.attId}`, { method: "DELETE" });
      loadSessions();
    } catch (e) {
      setRosters((rs) => ({ ...rs, [s.id]: (rs[s.id] ?? []).map((x) => (x.studentId === snapshot.studentId ? { ...x, status: snapshot.status, attId: snapshot.attId, charged: snapshot.charged, checkoutAt: snapshot.checkoutAt, checkedOutByName: snapshot.checkedOutByName } : x)) }));
      toast.error(e instanceof Error ? e.message : "مش كده.");
    }
  }, [loadSessions]);

  // ===== خروج الطالب من الحصة (check-out) — OPTIMISTIC زي باقي العمليات:
  // شارة «خرج HH:MM» تظهر لحظيًا بوقت الجهاز، والسيرفر هو الفيصل (الوقت الرسمي من ردّه)،
  // ولو رفض (مسجل خروج بالفعل/حصة مقفولة) الصف بيرجع زي ما كان + رسالة غلط. =====
  const doCheckout = useCallback(async (s: PanelSess, r: RosterRow) => {
    const mKey = `${s.id}:${r.studentId}`;
    if (!r.attId || marking[mKey]) return;
    setMarking((m) => ({ ...m, [mKey]: true }));
    const snapshot = r;
    const optimisticAt = new Date().toISOString();
    setRosters((rs) => ({
      ...rs,
      [s.id]: (rs[s.id] ?? []).map((x) => (x.studentId === r.studentId ? { ...x, checkoutAt: optimisticAt, checkedOutByName: user.name } : x)),
    }));
    try {
      const d = await api<{ checkoutAt: string; checkedOutByName?: string | null }>("/api/attendance/checkout", {
        method: "POST",
        body: { sessionId: s.id, attendanceId: r.attId, action: "check-out" },
      });
      // تثبيت بالوقت الرسمي من السيرفر (JSON بيبعت ISO)
      const officialAt = fmtClock(d.checkoutAt) ? d.checkoutAt : optimisticAt;
      setRosters((rs) => ({
        ...rs,
        [s.id]: (rs[s.id] ?? []).map((x) => (x.studentId === r.studentId ? { ...x, checkoutAt: officialAt, checkedOutByName: d.checkedOutByName ?? user.name } : x)),
      }));
      pushReceipt({
        kind: "OK", name: r.name, code: r.code,
        line: `خرج ${fmtClock(officialAt)} · ${s.subject} ${s.groupName}`,
        studentId: r.studentId, sessionId: s.id, undoable: false,
      });
      feedback("success");
    } catch (e) {
      setRosters((rs) => ({
        ...rs,
        [s.id]: (rs[s.id] ?? []).map((x) => (x.studentId === snapshot.studentId ? { ...x, checkoutAt: snapshot.checkoutAt, checkedOutByName: snapshot.checkedOutByName } : x)),
      }));
      toast.error(e instanceof Error ? e.message : "الخروج ماتسجلش، جرب تاني.");
      feedback("red");
    } finally {
      setMarking((m) => { const n = { ...m }; delete n[mKey]; return n; });
    }
  }, [marking, user.name, pushReceipt]);

  // ===== تراجع عن الخروج (للمدير بس) — بيصفّي وقت الخروج ومين سجّله من نفس سجل الحضور =====
  const undoCheckout = useCallback(async (s: PanelSess, r: RosterRow) => {
    const mKey = `${s.id}:${r.studentId}`;
    if (!r.attId || marking[mKey]) return;
    setMarking((m) => ({ ...m, [mKey]: true }));
    const snapshot = r;
    try {
      await api("/api/attendance/checkout", { method: "POST", body: { sessionId: s.id, attendanceId: r.attId, action: "undo" } });
      setRosters((rs) => ({
        ...rs,
        [s.id]: (rs[s.id] ?? []).map((x) => (x.studentId === r.studentId ? { ...x, checkoutAt: null, checkedOutByName: null } : x)),
      }));
      pushReceipt({
        kind: "INFO", name: r.name, code: r.code,
        line: `اترجع تسجيل الخروج · ${s.subject} ${s.groupName}`,
        studentId: r.studentId, sessionId: s.id, undoable: false,
      });
      feedback("success");
    } catch (e) {
      setRosters((rs) => ({
        ...rs,
        [s.id]: (rs[s.id] ?? []).map((x) => (x.studentId === snapshot.studentId ? { ...x, checkoutAt: snapshot.checkoutAt, checkedOutByName: snapshot.checkedOutByName } : x)),
      }));
      toast.error(e instanceof Error ? e.message : "التراجع ماعملش، جرب تاني.");
      feedback("red");
    } finally {
      setMarking((m) => { const n = { ...m }; delete n[mKey]; return n; });
    }
  }, [marking, pushReceipt]);
  // ===== كشف الحصة (تحميل كسول + كاش في الميموري) =====
  const loadRoster = useCallback(async (sid: string) => {
    if (rosters[sid] || rosterLoading[sid]) return;
    setRosterLoading((s) => ({ ...s, [sid]: true }));
    try {
      const d = await api<{ attendance: { id: string; studentId: string | null; name: string; code: string; status: string | null; charged: number | null; checkoutAt: string | null; checkedOutByName: string | null; studentStatus?: string | null }[]; absent: { studentId: string; name: string; code: string }[] }>(`/api/sessions/${sid}`);
      const rows: RosterRow[] = [
        ...d.attendance
          .filter((a) => a.studentId)
          .map((a) => ({ studentId: a.studentId!, name: a.name, code: a.code, status: (a.status as RosterRow["status"]) ?? "PRESENT", attId: a.id, charged: a.charged, archived: a.studentStatus === "ARCHIVED", checkoutAt: a.checkoutAt ?? null, checkedOutByName: a.checkedOutByName ?? null })),
        ...d.absent.map((a) => ({ studentId: a.studentId, name: a.name, code: a.code, status: null, attId: null, charged: null, archived: false, checkoutAt: null, checkedOutByName: null })),
      ];
      setRosters((rs) => ({ ...rs, [sid]: rows }));
    } catch { /* ignore */ }
    finally { setRosterLoading((s) => ({ ...s, [sid]: false })); }
  }, [rosters, rosterLoading]);

  // ===== مساحة الكشوف: أول ما تفتح وضع الاسم، كل الكشوف تتحمل لوحدها =====
  useEffect(() => {
    if (mode !== "name" || !nameCap) return;
    openSessions.forEach((s) => loadRoster(s.id));
  }, [mode, nameCap, openSessions, loadRoster]);

  const togglePin = useCallback((sid: string) => {
    setUnpinned((prev) => {
      const n = new Set(prev);
      if (n.has(sid)) n.delete(sid); else n.add(sid);
      return n;
    });
  }, []);
  const openAllRosters = useCallback(() => {
    setUnpinned(new Set());
    openSessions.forEach((s) => loadRoster(s.id));
  }, [openSessions, loadRoster]);

  // ===== التوجيه + التسجيل الفوري، قلب اللوحة =====
  // قواعد حتمية: مرشح واحد (أو جارية واحدة) → تسجيل فوري. أكتر من واحد → قايمة مرشحين
  // للموظف يختار (مفيش تخمين). كل حالة تانية → كارت تفاعلي.
  const handleResolved = useCallback(async (r: UARes) => {
    // شفافية الفتح التلقائي: حصته كانت مجدولة النهارده ومتفتحتش → اتفتحت لوحدها، الموظف لازم يعرف
    if (r.autoOpened && r.autoOpened.length > 0) {
      toast.info(`حصته النهاردة اتفتحت تلقائي: ${r.autoOpened.map((s) => `${s.subject} · ${s.groupName} ${formatTime12(s.startTime)}`).join(" ، ")}`, { duration: 6000 });
    }
    // أكتر من حصة مؤهلة بالتوازي → قايمة مرشحين، مفيش تسجيل تلقائي هنا مهما كان الوضع
    if (r.student && r.candidates && r.candidates.length > 1) {
      feedback("attention"); // نغمة انتباه مميزة، محتاج قرار من الموظف
      setRes(r);
      return;
    }
    const openSess = r.session && r.session.status === "OPEN" ? r.session : null;
    if (r.student && openSess && (r.registered || r.gradeMatch) && !r.alreadyAttended) {
      if (instant) {
        setRes(null);
        await doMark({
          studentId: r.student.id, sessionId: openSess.id, status: "PRESENT",
          display: r.student.name, sessLabel: `${openSess.subject} · ${openSess.grade} ${openSess.groupName}`,
          code: r.student.code,
        });
        return;
      }
      feedback("green"); setRes(r); return;
    }
    if (r.student && openSess && r.alreadyAttended) {
      if (instant) {
        setRes(null);
        pushReceipt({
          kind: "DUP", name: r.student.name, code: r.student.code,
          line: `متسجل من قبل · ${openSess.subject} · ${openSess.grade} ${openSess.groupName}`,
          undoable: false,
        });
        feedback("orange");
        return;
      }
      feedback("orange"); setRes(r); return;
    }
    feedback(r.status === "GREEN" ? (r.alreadyAttended ? "orange" : "green") : r.status === "ORANGE" ? "orange" : "red");
    setRes(r);
  }, [instant, doMark, pushReceipt]);

  // اختيار حصة من قايمة المرشحين (MULTIPLE)، الضغطة بتسجل فورًا في دي
  const pickCandidate = useCallback(async (r: UARes, c: CandidateInfo) => {
    if (!r.student) return;
    setRes(null);
    await doMark({
      studentId: r.student.id, sessionId: c.sessionId, status: "PRESENT",
      display: r.student.name, sessLabel: `${c.subject} · ${c.grade} ${c.groupName}`,
      code: r.student.code,
    });
  }, [doMark]);

  // ===== نقل حضور لحصة تانية (تصحيح مصرح به)، فرق السعر بيتحسب على السيرفر =====
  const doMove = useCallback(async (target: { sess: PanelSess; row: RosterRow }, toSessionId: string, reason: string, registerGroup: boolean) => {
    if (!target.row.attId) return;
    try {
      const d = await api<{ priceDelta: number; message: string }>("/api/attendance/move", {
        method: "POST",
        body: { attendanceId: target.row.attId, toSessionId, reason: reason || undefined, registerGroup },
      });
      // الصف يخرج من كشف الحصة القديمة فورًا، والوجهة هتتحدث لما يتفتح كشفها
      setRosters((rs) => ({
        ...rs,
        [target.sess.id]: (rs[target.sess.id] ?? []).filter((x) => x.studentId !== target.row.studentId),
      }));
      pushReceipt({
        kind: "INFO", name: target.row.name, code: target.row.code,
        line: `اتنقل لـ ${(sessions.find((s) => s.id === toSessionId)?.subject ?? "حصة تانية")}${d.priceDelta ? ` · فرق سعر ${d.priceDelta > 0 ? "+" : ""}${fmt(Math.abs(d.priceDelta))} ج` : ""}`,
        warnLine: d.priceDelta > 0 ? d.message : undefined,
        studentId: target.row.studentId, sessionId: toSessionId, undoable: false,
      });
      feedback("success");
      loadSessions();
      loadPayQueue();
      toast.success(d.message);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "النقل ماعملش.");
    } finally {
      setMoveTarget(null);
    }
  }, [sessions, pushReceipt, loadSessions, loadPayQueue]);

  const resolve = useCallback(async (raw: string, restoreArchived = false) => {
    if (!raw.trim()) return;
    setBusy(true);
    setShowSuggest(false);
    try {
      if (!online) {
        toast.error("أنت أوفلاين، استخدم «وضع الحصة المحددة» تحت لطابور الأوفلاين.");
        feedback("red");
        return;
      }
      const r = await api<UARes>("/api/attendance/scan", {
        method: "POST",
        // بند ١: زرار «رجّعه من الأرشيف» بيرجّع الطالب ويسجل حضوره في نفس النداء (نفس الكود مرة تانية بشرط الاسترجاع)
        body: { query: raw, autoRoute: true, ...(restoreArchived ? { restoreArchived: true } : {}) },
      });
      setQuery("");
      inputRef.current?.focus();
      await handleResolved(r);
      // بند ١: الطالب رجع نشط — كاش الكشوف بينضف عشان شارة «مؤرشف» تختفي من أول تحميل
      if (restoreArchived && r.student) setRosters({});
    } catch (e) {
      feedback("red");
      toast.error(e instanceof Error ? e.message : "المسح مش معروف، جرب تاني.");
    } finally { setBusy(false); }
  }, [online, handleResolved]);
  useEffect(() => { resolveRef.current = resolve; }, [resolve]);

  // الإيصال/الكارت يظهر مرئي فورًا، بيتتمركز في الشاشة
  useEffect(() => {
    if (res || flash) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [res, flash]);

  // ===== سكان الكاميرا =====
  const onScan = useCallback(async (q: string) => {
    if (!qrCap) return;
    if (!online) { toast.error("أنت أوفلاين، استخدم «وضع الحصة المحددة» تحت."); return; }
    setBusy(true);
    try {
      const r = await api<UARes>("/api/attendance/scan", { method: "POST", body: { query: q, autoRoute: true } });
      await handleResolved(r);
    } catch (e) {
      feedback("red");
      toast.error(e instanceof Error ? e.message : "المسح مش معروف، جرب تاني.");
    } finally { setBusy(false); }
  }, [qrCap, online, handleResolved]);

  const markFromRoster = useCallback((s: PanelSess, r: RosterRow, status: "PRESENT" | "LATE") => {
    doMark({ studentId: r.studentId, sessionId: s.id, status, display: r.name, sessLabel: `${s.subject} ${s.groupName}`, rosterSessionId: s.id, code: r.code });
  }, [doMark]);

  // ===== بند ٤: قفل الحصة من اللوحة الموحدة — نفس الفعل بالحرف (نفس النداء، نفس 409 تأكيد الطلاب المش متسجلين،
  // ونفس الإيصال) — مش زرار جديد بمنطق تاني. الصلاحية END_SESSION زي فحص السيرفر بالظبط. =====
  const doCloseSession = useCallback(async (s: PanelSess, confirm = false) => {
    if (closingSessId) return;
    setClosingSessId(s.id);
    try {
      const res = await api<{ economics?: { presentCount?: number; totalRevenue?: number } }>(`/api/sessions/${s.id}`, {
        method: "POST", body: confirm ? { action: "close", confirm: true } : { action: "close" }, silent: true,
      });
      const e = res?.economics;
      toast.success(`الحصة اتقفلت${e ? ` — حاضر ${e.presentCount ?? 0} · إيراد ${((e.totalRevenue ?? 0) / 100).toLocaleString("en-EG")} ج` : ""}.`);
      setCloseConfirm(null);
      // الكشف اتقفل — الكاش بينضف والحصص تتحدّث
      setRosters((rs) => { const n = { ...rs }; delete n[s.id]; return n; });
      loadSessions();
    } catch (err) {
      const e = err as Error & { data?: { pendingCount?: number } };
      if (e.data?.pendingCount != null) {
        setCloseConfirm({ sess: s, pending: e.data.pendingCount });
      } else if (e.message) {
        toast.error(e.message);
      }
    } finally {
      setClosingSessId(null);
    }
  }, [closingSessId, loadSessions]);

  const modeBtns: { k: typeof mode; label: string; icon: typeof Keyboard; ok: boolean; offMsg: string }[] = [
    { k: "code", label: "كتابة كود", icon: Keyboard, ok: nameCap, offMsg: "كتابة الكود مقفولة في المركز، كلّم المدير يفعّل «حضور بالاسم»." },
    { k: "scan", label: "سكان", icon: ScanLine, ok: qrCap, offMsg: "سكان كروت الطلاب مقفول في المركز، كلّم المدير." },
    { k: "name", label: "ضغطة اسم", icon: ListChecks, ok: nameCap, offMsg: "الحضور بالاسم مقفول في المركز، كلّم المدير." },
  ];

  return (
    <div className="nkx nk2-card !p-0 overflow-hidden" data-scheme="nkx" data-testid="unified-attendance">
      {/* ===== راس اللوحة: العنوان + التسجيل الفوري + الصوت/الاهتزاز/المستوى ===== */}
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3 flex-wrap">
        <div className="min-w-0">
          <h2 className="font-extrabold text-[15px] flex items-center gap-2 nk2-sec-title m-0">
            <span className="w-8 h-8 rounded-xl nk-brand-grad text-white grid place-items-center shrink-0">
              <Zap className="w-4 h-4" />
            </span>
            لوحة الحضور الموحدة
          </h2>
          <p className="text-[11.5px] font-bold text-muted-foreground mt-1 mb-0 hidden sm:block">
            اكتب الكود أو امسح، والنظام يوصل الطالب لمجموعته لوحده، حتى لو أكتر من حصة شغالة.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <SyncBadge />
          <button type="button" data-testid="ua-instant-toggle" onClick={toggleInstant}
            title={instant ? "التسجيل الفوري شغال، الكود بيتسجل لوحده. دوس تقفله لو حابب تراجع كل حالة قبل التسجيل."
              : "التسجيل الفوري مقفول، كل كود هيظهرلك كارت تأكيد. دوس تشغّله لتسجيل لحظي من غير ضغطة."}
            className={cn("h-9 rounded-xl px-2.5 border inline-flex items-center gap-1.5 text-[11.5px] font-extrabold transition shrink-0 active:scale-95",
              instant ? "nk-brand-grad text-white border-transparent shadow" : "bg-background border-border text-muted-foreground hover:text-foreground")}>
            <Zap className="w-4 h-4" />
            <span className="hidden sm:inline">تسجيل فوري</span>
          </button>
          <FeedbackControls />
        </div>
      </div>

      {/* ===== شريط الحصص الشغالة لايف، باقي الحصص مطوية في الموبايل (زرار العرض) ===== */}
      {openSessions.length > 0 && (
        <div className="px-4 pb-3" data-testid="live-strip">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {openSessions.slice(0, STRIP_VISIBLE).map((s) => (
              <LiveSessionCard key={s.id} s={s} />
            ))}
          </div>
          {openSessions.length > STRIP_VISIBLE && (
            <>
              <div className={cn("nk-strip-extra nk-collapse", stripAll && "open")}>
                <div className="nk-collapse-inner">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2.5">
                    {openSessions.slice(STRIP_VISIBLE).map((s) => (
                      <LiveSessionCard key={s.id} s={s} />
                    ))}
                  </div>
                </div>
              </div>
              <button type="button" data-testid="ua-strip-toggle" onClick={() => setStripAll((v) => !v)}
                className="lg:hidden mt-2 rounded-full border border-border bg-background px-3 py-1.5 text-[11px] font-extrabold text-muted-foreground hover:text-foreground transition active:scale-95 inline-flex items-center gap-1.5">
                {stripAll ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {stripAll ? "اخفي باقي الحصص" : `عرض باقي الحصص (${openSessions.length - STRIP_VISIBLE} كمان)`}
              </button>
            </>
          )}
        </div>
      )}

      {/* ===== التابات الثلاثة ===== */}
      <div className="px-4 pb-4">
        <div className="flex bg-muted rounded-[13px] p-1 gap-0.5 mb-3.5" role="tablist" aria-label="طرق تسجيل الحضور">
          {modeBtns.map((b) => (
            <button key={b.k} role="tab" aria-selected={mode === b.k} data-testid={`ua-mode-${b.k}`}
              onClick={() => { setMode(b.k); setRes(null); setQuery(""); setCamOn(b.k === "scan"); if (!b.ok) toast.info(b.offMsg); }}
              className={cn(
                "flex-1 rounded-[10px] py-2.5 px-1 font-extrabold text-[12.5px] min-h-[44px] inline-flex items-center justify-center gap-1.5 transition",
                mode === b.k ? "nk-seg-active shadow-sm" : "text-muted-foreground hover:text-foreground",
                !b.ok && "opacity-60",
              )}>
              <b.icon className="w-4 h-4 shrink-0" />
              {b.label}
            </button>
          ))}
        </div>

        {/* ملخص سريع: مستحقين دفع + قرارات معلقة، وصول بضغطة من غير سكرول */}
        {(payItems.length > 0 || (res?.candidates && res.candidates.length > 1)) && (
          <div className="flex items-center gap-1.5 flex-wrap mb-3">
            {payItems.length > 0 && (
              <button type="button" data-testid="ua-pay-jump"
                onClick={() => payQueueRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })}
                className="rounded-full px-3 py-1.5 text-[11px] font-extrabold border border-[var(--nk-warn-border)] bg-[var(--nk-warn-bg)] text-[var(--nk-warn-strong)] transition active:scale-95 inline-flex items-center gap-1.5">
                <HandCoins className="w-3.5 h-3.5" />
                مستحقين دفع: {payItems.length} · {fmt(payItems.reduce((s, it) => s + it.due, 0))} ج
                <ArrowDown className="w-3 h-3" />
              </button>
            )}
            {res?.candidates && res.candidates.length > 1 && (
              <span className="rounded-full px-3 py-1.5 text-[11px] font-extrabold border border-[var(--nkx-pending-line)] bg-[var(--nkx-pending-bg)] text-[var(--nkx-pending)] inline-flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                محتاج تختار حصة، والقرار معلق
              </span>
            )}
          </div>
        )}

        {/* ---------- وضع كتابة الكود ---------- */}
        {mode === "code" && (
          <div>
            {!nameCap ? (
              <CapOff msg="كتابة الكود محتاجة تفعيل «حضور بالاسم» من إعدادات المركز." />
            ) : !online ? (
              <CapOff warn msg="أنت أوفلاين، الحضور الموحد محتاج نت. استخدم «وضع الحصة المحددة» تحت (طابور الأوفلاين)." />
            ) : (
              <>
                <div className="relative">
                  <input
                    ref={inputRef}
                    dir="auto"
                    inputMode="text"
                    autoComplete="off"
                    placeholder="كود ٥ أرقام · اسم · تليفون +"
                    data-testid="ua-code-input"
                    className={cn(
                      "w-full rounded-2xl border-2 border-border bg-card py-3.5 px-3 text-center text-[22px] font-extrabold outline-none nk-num min-w-0 focus:border-[color:var(--c-primary)] focus-visible:ring-4 focus-visible:ring-[color-mix(in_srgb,var(--c-primary)_12%,transparent)] placeholder:text-muted-foreground/40 placeholder:text-[14px] placeholder:tracking-normal placeholder:font-bold",
                      /^\d+$/.test(query.trim()) ? "tracking-[5px]" : "tracking-normal",
                    )}
                    value={query}
                    onChange={(e) => setQuery(normalizeDigits(e.target.value))}
                    onKeyDown={(e) => { if (e.key === "Enter") resolve(query); }}
                    aria-label="بحث الحضور: كود ٥ أرقام أو اسم أو رقم تليفون"
                  />
                  {busy && <Loader2 className="w-5 h-5 animate-spin absolute end-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />}
                  {/* بند ٥: الاقتراحات كبانل أنيق بينزل من فوق — مبيغطيش الشاشة (max-h + سكرول داخلي) */}
                  {showSuggest && nameMatches.length > 0 && (
                    <div className="absolute z-30 top-[calc(100%+6px)] inset-x-0 bg-background border border-border rounded-2xl shadow-xl overflow-hidden max-h-[280px] overflow-y-auto nk-scroll" data-testid="ua-suggest">
                      <p className="text-[10.5px] font-extrabold text-muted-foreground bg-muted/60 px-3.5 py-2 m-0 border-b border-border sticky top-0">
                        نتايج البحث — الأدق الأول ({nameMatches.length})
                      </p>
                      {nameMatches.map((m) => (
                        <button key={m.id} type="button" onClick={() => { setQuery(m.code); setShowSuggest(false); resolve(m.code); }}
                          className="w-full px-3.5 py-3 text-start hover:bg-muted/60 border-b last:border-0 flex items-center gap-2.5 transition">
                          <span className="w-9 h-9 rounded-lg nk-brand-bg-soft nk-brand-text grid place-items-center font-extrabold text-sm shrink-0">{m.name.trim()[0]}</span>
                          <div className="flex-1 min-w-0">
                            <p className="font-extrabold text-sm truncate">{m.name}</p>
                            <p className="text-[11px] text-muted-foreground font-semibold truncate">
                              {m.grade ?? "—"}{m.phone ? <> · <span dir="ltr">{m.phone}</span></> : null}
                            </p>
                          </div>
                          <span className="nk-num text-xs font-bold nk-brand-text shrink-0" dir="ltr">{m.code}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <p className="text-[11.5px] font-bold text-muted-foreground mt-2.5 mb-0">
                  {instant
                    ? "اكتب الكود وخلاص، بيتسجل لحظيًا في مجموعته. المتأخر أو حالة خاصة؟ الكارت هيظهرلك."
                    : "اكتب كود الطالب واضغط Enter، لو حصته شغالة هيتسجل فورًا، ولو لأ هنقولك حالته."}
                </p>
                {canRegisterStudents && (
                  <button type="button" data-testid="ua-quick-add" onClick={() => setShowQuickAdd(true)}
                    className="mt-2 rounded-xl border border-dashed border-border nk-brand-text bg-background px-3 py-2 text-[11.5px] font-extrabold hover:bg-muted/60 transition inline-flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5" /> طالب جديد واقف قدامك؟ سجّله هنا
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {/* ---------- وضع السكان ---------- */}
        {mode === "scan" && (
          <div>
            {!qrCap ? (
              <CapOff msg="سكان الكاميرا محتاج تفعيل «كروت الطلاب QR» من إعدادات المركز." />
            ) : !online ? (
              <CapOff warn msg="أنت أوفلاين، الحضور الموحد محتاج نت. استخدم «وضع الحصة المحددة» تحت." />
            ) : camOn ? (
              <>
                <div className={cn("overflow-hidden rounded-2xl border-2 border-dashed border-[color-mix(in_srgb,var(--c-primary)_40%,var(--card))]", scanPulse && "nk-scan-pulse")}>
                  <QrCameraScanner active={camOn} onScan={onScan} />
                </div>
                <button type="button" onClick={() => setCamOn(false)}
                  className="mt-2.5 w-full rounded-xl border-2 border-border bg-background text-muted-foreground font-extrabold py-2.5 text-xs inline-flex items-center justify-center gap-1.5 hover:text-foreground transition">
                  <CameraOff className="w-4 h-4" /> اقفل الكاميرا
                </button>
              </>
            ) : (
              <button type="button" onClick={() => { touchActivity(); setCamOn(true); }} data-testid="ua-open-cam"
                className="w-full rounded-2xl border-2 border-dashed border-[color-mix(in_srgb,var(--c-primary)_40%,var(--card))] bg-[color-mix(in_srgb,var(--c-primary)_8%,var(--card))] nk-brand-text rounded-2xl py-6 font-extrabold text-[15px] flex flex-col items-center gap-1.5 justify-center min-h-[110px] transition active:scale-[0.99]">
                <ScanLine className="w-8 h-8" />
                شغّل الكاميرا وامسح كارت الطالب
                <span className="text-[11px] font-bold text-muted-foreground">
                  {instant ? "المسح بيتسجل لحظيًا في مجموعته" : "النظام هيسجله في مجموعته لوحده"}
                </span>
              </button>
            )}
          </div>
        )}

        {/* ---------- وضع الضغطة بالاسم، مساحة كشوف متعددة ---------- */}
        {mode === "name" && (
          <div>
            {!nameCap ? (
              <CapOff msg="الحضور بالاسم محتاج تفعيل «حضور بالاسم» من إعدادات المركز." />
            ) : openSessions.length === 0 ? (
              <CapOff warn msg="مفيش حصة مفتوحة دلوقتي، افتح الحصة من «حصص النهاردة» تحت، وافتح الكشوف هنا فورًا." />
            ) : (
              <div className="grid gap-3">
                {/* شريط التثبيت، كل مجموعة شيب بعداد لايف، ودوس = تثبيت/إزالة من المساحة */}
                <div className="flex items-center gap-1.5 flex-wrap" data-testid="ua-chips">
                  {openSessions.map((s) => {
                    const active = !unpinned.has(s.id);
                    const rows = rosters[s.id];
                    const presentN = rows ? rows.filter((r) => r.status !== null).length : s.attendanceCount;
                    return (
                      <button key={s.id} type="button" data-testid={`ua-chip-${s.id}`} onClick={() => togglePin(s.id)}
                        title={active ? "شيل الكشف ده من المساحة" : "ثبّت الكشف ده في المساحة"}
                        className={cn("rounded-full px-3 py-1.5 text-[11.5px] font-extrabold border inline-flex items-center gap-1.5 transition max-w-[250px] shrink-0",
                          active ? "nk-brand-bg text-white border-transparent shadow" : "bg-background border-border text-muted-foreground hover:bg-muted/50")}>
                        {active ? <Pin className="w-3 h-3 shrink-0" /> : <PinOff className="w-3 h-3 opacity-50 shrink-0" />}
                        <span className="truncate">{s.subject} · {s.groupName}</span>
                        <span className={cn("nk-num text-[10px] rounded-full px-1.5 py-px shrink-0", active ? "bg-white/20" : "bg-muted")}>
                          {presentN}{rows ? `/${rows.length}` : ""}
                        </span>
                      </button>
                    );
                  })}
                  <button type="button" data-testid="ua-open-all" onClick={openAllRosters}
                    className="rounded-full border border-dashed border-border nk-brand-text bg-background px-3 py-1.5 text-[11.5px] font-extrabold hover:bg-muted/60 transition inline-flex items-center gap-1.5 shrink-0">
                    <LayoutGrid className="w-3.5 h-3.5" /> افتح كل الكشوف
                  </button>
                </div>

                <p className="text-[11px] font-bold text-muted-foreground lg:hidden m-0">
                  اسحب شمال/يمين بين المجموعات، الكل شغال في نفس الوقت.
                </p>

                {/* المساحة: ديسكتوب أعمدة جنب بعض · موبايل كاروسيل بيتمرر باللمس */}
                <div data-testid="ua-workspace"
                  className="nk-snap-x flex gap-3 overflow-x-auto pb-1 -mx-4 px-4 lg:pb-0 lg:mx-0 lg:px-0 lg:grid lg:grid-cols-2 lg:overflow-visible xl:grid-cols-3 2xl:grid-cols-4">
                  {openSessions.filter((s) => !unpinned.has(s.id)).map((s) => (
                    <RosterCard key={s.id} s={s} rows={rosters[s.id]} loading={!!rosterLoading[s.id]}
                      marking={marking} lateCap={lateCap} onMark={markFromRoster} onDelete={deleteMark}
                      onMove={(sess, row) => setMoveTarget({ sess, row })}
                      onCheckout={doCheckout} onUndoCheckout={undoCheckout} canUndoCheckout={isManager}
                      // بند ٤: زرار قفل الحصة في اللوحة الموحدة — للي معاه END_SESSION زي لوحة اليوم
                      canEnd={canEndSession}
                      ending={closingSessId === s.id}
                      onEndSession={(sess) => void doCloseSession(sess)} />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ===== الإيصال الفوري، موبايل: تحت الخانة · ديسكتوب: زاوية ثابتة مش بتحرك أي حاجة ===== */}
        <div ref={resultRef}>
          {/* ===== لوحة التحصيل الفوري — نفس مكان النتيجة، مش modal ولا صفحة تانية.
               الحضور متسجل خلاص، والدفع اختياري: اكتب/اختار اختصار → كاش أو محفظة أو اتنين، أو تخطى. ===== */}
          {instantPay && (
            <InstantPayCard
              target={instantPay}
              onDone={(r: InstantPayResult) => {
                pushReceipt({
                  kind: r.remaining > 0 ? "OK" : "OK",
                  name: instantPay.studentName, code: instantPay.studentCode,
                  line: `حصّل ${fmt(r.cash + r.walletUsed)} ج${r.walletUsed > 0 ? ` (محفظة ${fmt(r.walletUsed)} ج)` : " كاش"} · ${instantPay.sessionLabel}`,
                  warnLine: r.remaining > 0 ? `المتبقي ${fmt(r.remaining)} ج في طابور المستحقات` : r.surplus > 0 ? (r.surplusToWallet > 0 ? `الزيادة ${fmt(r.surplus)} ج اتحوّلت لمحفظته` : `الزيادة ${fmt(r.surplus)} ج رجعت له كاش`) : undefined,
                  studentId: instantPay.studentId, sessionId: instantPay.sessionId, undoable: false,
                });
                setInstantPay(null);
                loadPayQueue();
                loadSessions();
                inputRef.current?.focus();
              }}
              onSkip={() => {
                pushReceipt({
                  kind: "INFO", name: instantPay.studentName, code: instantPay.studentCode,
                  line: `اتسجل حضوره · التحصيل اتأجل — عليه ${fmt(instantPay.duePi)} ج في طابور مستحقين دفع`,
                  studentId: instantPay.studentId, sessionId: instantPay.sessionId, undoable: false,
                });
                setInstantPay(null);
                loadPayQueue();
                inputRef.current?.focus();
              }}
            />
          )}
          {flash && (
            <div data-testid="ua-receipt" className={cn(
              "nk-receipt mt-3.5 rounded-2xl border-2 p-3.5 flex items-start gap-2.5",
              "lg:fixed lg:bottom-4 lg:end-4 lg:z-50 lg:mt-0 lg:w-[380px] lg:shadow-lg lg:border-2",
              KIND_CLS[flash.kind],
            )}>
              <ReceiptIcon kind={flash.kind} className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <b className="block text-[14px] font-extrabold truncate">
                  {flash.name}{flash.code ? <span className="nk-num opacity-70"> · <span dir="ltr">{flash.code}</span></span> : null}
                </b>
                <p className="text-[12px] font-bold opacity-90 mt-0.5 mb-0">{flash.line}</p>
                {flash.warnLine && (
                  <p className="text-[11.5px] font-extrabold mt-1 mb-0 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {flash.warnLine}
                  </p>
                )}
                <p className="text-[10.5px] font-bold opacity-60 mt-0.5 mb-0 nk-num">{flash.at}</p>
              </div>
              {flash.undoable && flash.attId && (
                <button type="button" data-testid="ua-receipt-undo" onClick={() => undoReceipt(flash)}
                  className="shrink-0 rounded-lg border border-black/10 dark:border-white/20 px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-black/5 dark:hover:bg-white/10 transition inline-flex items-center gap-1 active:scale-95">
                  <Undo2 className="w-3.5 h-3.5" /> تراجع
                </button>
              )}
              {flash.kind === "PENDING" && (
                <button type="button" data-testid="ua-receipt-confirm" onClick={() => confirmPending(flash)}
                  className="shrink-0 rounded-lg border border-[var(--nkx-pending-line)] px-2.5 py-1.5 text-[11px] font-extrabold text-[var(--nkx-pending)] hover:opacity-80 transition inline-flex items-center gap-1 active:scale-95">
                  <CheckCircle2 className="w-3.5 h-3.5" /> اتأكد
                </button>
              )}
              <button type="button" onClick={() => setFlash(null)} className="shrink-0 rounded-lg p-1 opacity-60 hover:opacity-100 transition" aria-label="إغلاق">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* ===== كارت النتيجة، للحالات اللي محتاجة قرار ===== */}
          {res && (
            <ResultCardUA
              res={res}
              busy={busy}
              lateCap={lateCap}
              canRegister={!!res.canRegister}
              onMark={(status) => res.student && res.session && doMark({
                studentId: res.student.id, sessionId: res.session.id, status,
                display: res.student.name, sessLabel: `${res.session.subject} ${res.session.groupName}`,
                code: res.student.code,
              })}
              onPickCandidate={(c) => pickCandidate(res, c)}
              onClose={() => setRes(null)}
              onRetry={(code) => resolve(code)}
              onRestoreArchived={(code) => resolve(code, true)}
              onOpenSession={() => {
                // بند ٣: زرار «افتح حصة» جوه البوكس — بيرحّك لشاشة حصص اليوم (فيها «ابدأ» على الحصص المجدولة + «حصة جديدة»)
                setRes(null);
                toast.info("افتح حصته من «حصص النهاردة» — دوس «ابدأ» على الحصة المجدولة، أو اعمل حصة جديدة.", { duration: 6000 });
                window.dispatchEvent(new CustomEvent("nk-navigate", { detail: { view: "today" } }));
              }}
            />
          )}
        </div>

        {/* ===== طابور الدفع، C Wallet + كاش في نفس مساحة الشغل ===== */}
        <div ref={payQueueRef}>
          <PayQueue
            items={payItems}
            openId={payOpen}
            onToggle={(sid) => setPayOpen((cur) => (cur === sid ? null : sid))}
            onClose={() => setPayOpen(null)}
            onReceipt={pushReceipt}
            onRefresh={() => { loadPayQueue(); loadSessions(); }}
          />
        </div>

        {/* ===== سجل الطابور، كل التسجيلات + تراجع لكل سطر ===== */}
        {receipts.length > 0 && (
          <div className="mt-3.5 rounded-2xl border border-border bg-background p-3" data-testid="ua-log">
            <p className="text-[11px] font-extrabold text-muted-foreground m-0 mb-1.5 flex items-center gap-1.5">
              <Clock3 className="w-3.5 h-3.5" /> سجل الطابور، آخر {receipts.length} تسجيل
              <span className="text-[10px] font-bold opacity-70 normal-case">(الغلطة بتصلح بضغطة «تراجع»)</span>
            </p>
            <ul className="divide-y m-0 p-0 list-none">
              {receipts.slice(0, 8).map((rc) => (
                <li key={rc.id} className="flex items-center gap-2 py-1.5 min-w-0">
                  <ReceiptIcon kind={rc.kind} className={cn("w-4 h-4 shrink-0", KIND_TEXT[rc.kind])} />
                  <span className="font-extrabold text-[12.5px] truncate min-w-0 max-w-[110px]">{rc.name}</span>
                  <span className="text-[11px] text-muted-foreground font-bold truncate min-w-0 flex-1">{rc.line}</span>
                  {rc.undoable && rc.attId && (
                    <button type="button" data-testid={`ua-log-undo-${rc.id}`} disabled={rc.undoing} onClick={() => undoReceipt(rc)}
                      className="shrink-0 rounded-lg border border-border px-2 py-1 text-[10.5px] font-extrabold text-muted-foreground hover:text-foreground transition disabled:opacity-50 inline-flex items-center gap-1">
                      <Undo2 className="w-3 h-3" /> تراجع
                    </button>
                  )}
                  {rc.kind === "PENDING" && (
                    <button type="button" data-testid={`ua-log-confirm-${rc.id}`} disabled={rc.undoing} onClick={() => confirmPending(rc)}
                      className="shrink-0 rounded-lg border border-[var(--nkx-pending-line)] px-2 py-1 text-[10.5px] font-extrabold text-[var(--nkx-pending)] hover:opacity-80 transition disabled:opacity-50 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> اتأكد
                    </button>
                  )}
                  <span className="text-[10px] text-muted-foreground font-bold shrink-0 nk-num">{rc.at}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

      </div>

      {/* ===== تسجيل طالب سريع، نفس الـ dialog المشترك، وبعد النجاح الكود يتحل في نفس الفلو ===== */}
      {showQuickAdd && (
        <QuickRegisterDialog
          onClose={() => setShowQuickAdd(false)}
          canWallet={isManager} /* بنود المالك 28/12 بند ٥: المحفظة للمدير بس */
          onCreated={(st) => {
            setShowQuickAdd(false);
            toast.success(`اتسجّل، كوده ${st.code}`);
            void resolve(st.code); // smart detection هيختار حصته ويسجله
          }}
        />
      )}

      {/* ===== نقل حضور، تصحيح مصرح به + فرق سعر واضح ===== */}
      {moveTarget && (
        <MoveDialog
          target={moveTarget}
          openSessions={openSessions.filter((s) => s.id !== moveTarget.sess.id)}
          onClose={() => setMoveTarget(null)}
          onConfirm={(toSessionId, reason, registerGroup) => doMove(moveTarget, toSessionId, reason, registerGroup)}
        />
      )}

      {/* ===== بند ٤: تأكيد القفل من اللوحة الموحدة — نفس نص لوحة اليوم (نفس الفعل) ===== */}
      {closeConfirm && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setCloseConfirm(null)}>
          <div className="bg-card w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl p-5 space-y-3" onClick={(e) => e.stopPropagation()} data-testid="ua-close-confirm">
            <h3 className="font-extrabold text-[15px] flex items-center gap-2 m-0">
              <Lock className="w-5 h-5 text-rose-600" /> قفل الحصة من اللوحة
            </h3>
            <p className="text-sm font-bold">
              «{closeConfirm.sess.subject}، {closeConfirm.sess.grade} {closeConfirm.sess.groupName}» فيها <b>{closeConfirm.pending}</b> طالب مسجل ومش متسجل لهم حضور.
            </p>
            <p className="text-xs font-bold text-muted-foreground bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2 leading-relaxed m-0">
              لو قفلت دلوقتي: المش مسجل هيتحسب «مش متسجل» ومايتحملش تمن الحصة، والحسابات هتتقفل على اللي حضروا.
            </p>
            <div className="flex gap-2">
              <button type="button" disabled={!!closingSessId}
                onClick={() => void doCloseSession(closeConfirm.sess, true)}
                className="flex-1 bg-rose-600 text-white font-extrabold rounded-xl py-3 text-sm disabled:opacity-60 flex items-center justify-center gap-2">
                {closingSessId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />} أكّد القفل على أي حال
              </button>
              <button type="button" onClick={() => setCloseConfirm(null)} disabled={!!closingSessId} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================
   طابور الدفع، الطلاب اللي سجلوا حضور وعليهم مستحقات
   ------------------------------------------------------------
   - بند ٧ (برومبت الإصلاح): تمن الحصة بيتخصم تلقائيًا من المحفظة عند التسجيل —
     اللي بيجي هنا هو المتبقي فقط (الرصيد مش كفاي أو مفيش رصيد).
   - كاش هو الافتراضي للتحصيل، والمحفظة/انستاباي اختيار صريح.
   - زيادة عن المطلوب → سؤال صريح: الفرق يرجّع كاش ولا يتحول لمحفظة الطالب؟
   - كل عملية idempotent (idemKey)، ومينفعش يتحصّل مرتين بالغلط.
============================================================ */
function PayQueue({ items, openId, onToggle, onClose, onReceipt, onRefresh }: {
  items: PayItem[];
  openId: string | null;
  onToggle: (studentId: string) => void;
  onClose: () => void;
  onReceipt: (rc: Omit<Receipt, "id" | "at">) => void;
  onRefresh: () => void;
}) {
  if (items.length === 0) return null;
  const totalDue = items.reduce((s, it) => s + it.due, 0);
  return (
    <div className="mt-3.5 rounded-2xl border-2 border-[color-mix(in_srgb,var(--c-primary)_28%,var(--card))] bg-card p-3" data-testid="ua-payqueue">
      <p className="text-[11.5px] font-extrabold text-muted-foreground m-0 mb-2 flex items-center gap-1.5 flex-wrap">
        <HandCoins className="w-4 h-4 nk-brand-text" />
        <span>مستحقين دفع، <span className="nk-num">{items.length}</span> طالب · <span className="nk-num nk-brand-text">{fmt(totalDue)} ج</span></span>
        <span className="text-[10.5px] font-bold opacity-70 normal-case">(السجل مبيوقفش المسح، الدفع في أي وقت)</span>
      </p>
      <ul className="divide-y m-0 p-0 list-none">
        {items.map((it) => (
          <li key={`${it.studentId}:${it.sessionId}`} className="py-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-8 h-8 rounded-lg nk-brand-bg-soft nk-brand-text grid place-items-center font-extrabold text-[12px] shrink-0">{it.studentName.trim()[0]}</span>
              <div className="flex-1 min-w-0">
                <b className="block text-[12.5px] font-extrabold truncate">
                  {it.studentName}
                  <span className="nk-num opacity-60 font-bold"> · <span dir="ltr">{it.studentCode}</span></span>
                </b>
                <span className="block text-[10.5px] text-muted-foreground font-bold truncate">{it.sessionLabel}</span>
              </div>
              <div className="text-end shrink-0">
                <b className="block nk-num text-[13px] font-extrabold">{fmt(it.due)} ج</b>
                <span className={cn("block text-[10.5px] font-extrabold nk-num", it.wallet > 0 ? "nk-brand-text" : "text-muted-foreground opacity-70")}>
                  <Wallet className="w-3 h-3 inline -mt-0.5" /> {fmt(it.wallet)} ج
                </span>
              </div>
              <button type="button" data-testid={`ua-pay-cash-${it.studentCode}`} onClick={() => quickPay(it, "CASH", it.due, onReceipt, onRefresh)}
                className="shrink-0 rounded-lg px-2.5 py-2 text-[11.5px] font-extrabold bg-[var(--nk-ok-bg)] text-[var(--nk-ok-strong)] border border-[var(--nk-ok-border)] transition active:scale-95 inline-flex items-center gap-1 min-h-[38px]">
                <Banknote className="w-3.5 h-3.5" /> كاش
              </button>
              {it.wallet > 0 && (
                <button type="button" data-testid={`ua-pay-wallet-${it.studentCode}`} onClick={() => quickPay(it, "WALLET", Math.min(it.wallet, it.due), onReceipt, onRefresh)}
                  className="shrink-0 rounded-lg px-2.5 py-2 text-[11.5px] font-extrabold nk-brand-bg-soft nk-brand-text border border-transparent transition active:scale-95 inline-flex items-center gap-1 min-h-[38px]">
                  <Wallet className="w-3.5 h-3.5" /> محفظة
                </button>
              )}
              <button type="button" data-testid={`ua-pay-details-${it.studentCode}`} onClick={() => onToggle(it.studentId)}
                className={cn("shrink-0 rounded-lg border px-2 py-2 text-[11px] font-extrabold transition min-h-[38px]",
                  openId === it.studentId ? "border-[color:var(--c-primary)] nk-brand-text bg-[color-mix(in_srgb,var(--c-primary)_8%,var(--card))]" : "border-border text-muted-foreground hover:text-foreground")}>
                تفاصيل
              </button>
            </div>
            {openId === it.studentId && (
              <PayPanel item={it} onClose={onClose} onReceipt={onReceipt} onRefresh={onRefresh} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** دفع سريع بضغطة — كاش كامل أو خصم المحفظة كامل. نداء واحد ذري (collect):
 *  السيرفر بيتحقق من المتبقي والرصيد، والمحفظة بقيدها المقترن (PAYMENT+ADJUSTMENT)،
 *  وidempotent — الضغط المتكرر بيرجّع نفس النتيجة من غير تسجيل مزدوج. */
async function quickPay(
  it: PayItem, method: "CASH" | "WALLET", amountPi: number,
  onReceipt: (rc: Omit<Receipt, "id" | "at">) => void, onRefresh: () => void,
) {
  if (amountPi <= 0) return;
  const idemKey = `p-${it.studentId.slice(-8)}-${it.sessionId.slice(-8)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const r = await api<InstantPayResult>("/api/reception/collect", {
      method: "POST",
      body: {
        studentId: it.studentId, sessionId: it.sessionId,
        cash: method === "CASH" ? amountPi / 100 : 0,
        coverFromWallet: method === "WALLET",
        idemKey,
      },
    });
    onReceipt({
      kind: "OK", name: it.studentName, code: it.studentCode,
      line: `حصّل ${fmt(r.cash + r.walletUsed)} ج ${method === "WALLET" ? "من محفظته C" : "كاش"} · ${it.subject}`,
      warnLine: r.remaining > 0 ? `المتبقي ${fmt(r.remaining)} ج` : r.insufficientWallet ? `محفظته ${fmt(r.insufficientWallet.available)} ج مش كفاية — الفرق لسه مستحق` : undefined,
      studentId: it.studentId, sessionId: it.sessionId, undoable: false,
    });
    feedback("success");
    onRefresh();
  } catch (e) {
    onReceipt({ kind: "ERR", name: it.studentName, code: it.studentCode, line: e instanceof Error ? e.message : "الدفع ماعملش.", undoable: false });
    feedback("red");
  }
}

/** لوحة الدفع الكاملة — تفصيل المحفظة + المتبقي + الاستلام + الزيادة.
 *  كل التركيبات بتمشي في نداء واحد ذري (POST /api/reception/collect):
 *  السيرفر هو اللي بيتحقق من المتبقي والرصيد ويقسم ويمنع التكرار. */
function PayPanel({ item, onClose, onReceipt, onRefresh }: {
  item: PayItem; onClose: () => void;
  onReceipt: (rc: Omit<Receipt, "id" | "at">) => void;
  onRefresh: () => void;
}) {
  const caps = useCaps();
  const capCfg = caps.rec_instant_pay?.config ?? {};
  const shortcutsOn = capCfg.shortcutsEnabled !== false;
  const shortcuts = useMemo<number[]>(() => {
    const raw = Array.isArray(capCfg.shortcuts) ? capCfg.shortcuts : [];
    return raw.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 100000).slice(0, 8);
  }, [capCfg.shortcuts]);
  const [walletOn, setWalletOn] = useState(item.wallet > 0);
  const [walletEgp, setWalletEgp] = useState(item.wallet > 0 ? (Math.min(item.wallet, item.due) / 100).toFixed(2) : "0");
  const [method, setMethod] = useState<"CASH" | "INSTAPAY" | "VODAFONE">("CASH"); // كاش افتراضي دايمًا
  const [receivedEgp, setReceivedEgp] = useState("");
  const [creditChange, setCreditChange] = useState<boolean | null>(null); // زيادة: true = محفظة / false = رجّع كاش
  const [busy, setBusy] = useState(false);

  const toPi = (v: string) => { const n = parseFloat(v || "0"); return isFinite(n) && n > 0 ? Math.round(n * 100) : 0; };
  const walletUse = walletOn ? Math.min(toPi(walletEgp), item.wallet, item.due) : 0;
  const remaining = Math.max(item.due - walletUse, 0);
  const received = method === "CASH" ? toPi(receivedEgp) : remaining; // انستاباي/فودافون = تحويل بالمبلغ بالظبط
  const change = Math.max(received - remaining, 0);
  // الكاش/التحويل المرسل للسيرفر: كاش فاضي = المتبقي بالظبط، وأكتر من المتبقي = زيادة بقرار صريح
  const cashSent = method === "CASH" ? (received > 0 ? received : remaining) : remaining;
  const totalCollect = walletUse + Math.min(cashSent, remaining);
  const needSurplusDecision = method === "CASH" && received > remaining && remaining > 0 && creditChange === null;
  const canSubmit = totalCollect > 0 && !needSurplusDecision;

  const submit = async () => {
    if (busy || !canSubmit) return;
    setBusy(true);
    const idemKey = `p-${item.studentId.slice(-8)}-${item.sessionId.slice(-8)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      const r = await api<InstantPayResult>("/api/reception/collect", {
        method: "POST",
        body: {
          studentId: item.studentId, sessionId: item.sessionId,
          cash: cashSent / 100, method,
          wallet: walletOn ? walletUse / 100 : undefined,
          addSurplusToWallet: creditChange === true,
          idemKey,
        },
      });
      onReceipt({
        kind: "OK", name: item.studentName, code: item.studentCode,
        line: `حصّل ${fmt(r.cash + r.walletUsed)} ج (${r.walletUsed > 0 ? `محفظة ${fmt(r.walletUsed)} ج + ` : ""}${method === "CASH" ? "كاش" : method === "INSTAPAY" ? "انستاباي" : "فودافون"}) · ${item.subject}`,
        warnLine: r.remaining > 0
          ? `دفع جزئي — فاضل ${fmt(r.remaining)} ج دين`
          : r.insufficientWallet
            ? `محفظته ${fmt(r.insufficientWallet.available)} ج مش كفاية — الفرق لسه مستحق`
            : r.surplus > 0 ? (r.surplusToWallet > 0 ? `الزيادة ${fmt(r.surplus)} ج اتحوّلت لمحفظته` : `الزيادة ${fmt(r.surplus)} ج رجعت له كاش`) : undefined,
        studentId: item.studentId, sessionId: item.sessionId, undoable: false,
      });
      feedback("success");
      onRefresh();
      onClose();
    } catch (e) {
      onReceipt({ kind: "ERR", name: item.studentName, code: item.studentCode, line: e instanceof Error ? e.message : "الدفع ماعملش، راجع الرصيد قبل ما تحاول تاني.", undoable: false });
      feedback("red");
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 rounded-xl border border-border bg-muted/30 p-2.5 grid gap-2" data-testid={`ua-paypanel-${item.studentCode}`}>
      {/* ملخص مستحقات الطالب، سطر واحد واضح */}
      <div className="flex items-center gap-2 flex-wrap text-[12px] font-extrabold">
        <span>المطلوب: <b className="nk-num">{fmt(item.due)} ج</b></span>
        <span className="text-muted-foreground">·</span>
        <span>محفظته: <b className={cn("nk-num", item.wallet > 0 ? "nk-brand-text" : "text-muted-foreground")}>{fmt(item.wallet)} ج</b></span>
        {item.balance < 0 && <span className="text-[11px] text-[var(--nk-danger-strong)]">(عليه دين سابق {fmt(-item.balance)} ج، مش بيتخصم من محفظة مفيهاش حاجة)</span>}
      </div>

      {/* C Wallet، تحكم صريح في منطقة دفع واضحة (عمرها ما مدفونة ولا في تاب تاني) */}
      {item.wallet > 0 ? (
        <div className="rounded-xl border border-[color-mix(in_srgb,var(--c-primary)_25%,var(--card))] bg-[color-mix(in_srgb,var(--c-primary)_6%,var(--card))] p-2.5">
          <label className="flex items-center gap-2 cursor-pointer select-none flex-wrap">
            <input type="checkbox" data-testid={`ua-wallet-toggle-${item.studentCode}`} checked={walletOn} onChange={(e) => setWalletOn(e.target.checked)}
              className="w-4.5 h-4.5 accent-[color:var(--c-primary)]" />
            <Wallet className="w-4 h-4 nk-brand-text" />
            <span className="text-[12.5px] font-extrabold">استخدم C Wallet</span>
            {walletOn && (
              <span className="inline-flex items-center gap-1 ms-auto">
                <input dir="ltr" inputMode="decimal" value={walletEgp} data-testid={`ua-wallet-amount-${item.studentCode}`}
                  onChange={(e) => setWalletEgp(e.target.value)}
                  className="w-24 rounded-lg border border-border bg-card px-2 py-1.5 text-[12.5px] font-extrabold nk-num text-center outline-none focus:border-[color:var(--c-primary)]" />
                <span className="text-[11.5px] font-bold text-muted-foreground">ج</span>
              </span>
            )}
          </label>
          {walletOn && (
            <p className="text-[11px] font-extrabold nk-brand-text mt-1.5 mb-0 nk-num">
              الخصم من المحفظة: {fmt(walletUse)} ج ← المتبقي على الطالب: {fmt(remaining)} ج
            </p>
          )}
        </div>
      ) : (
        <p className="text-[11px] font-bold text-muted-foreground m-0">مفيش رصيد في محفظته، الدفع كاش/تحويل، والمديونية بتتراكم في حسابه.</p>
      )}

      {/* طريقة المتبقي، كاش افتراضي */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[11.5px] font-extrabold text-muted-foreground">طريقة المتبقي ({fmt(remaining)} ج):</span>
        {([["CASH", "كاش"], ["INSTAPAY", "انستاباي"], ["VODAFONE", "فودافون"]] as const).map(([m, label]) => (
          <button key={m} type="button" onClick={() => { setMethod(m); if (m !== "CASH") setReceivedEgp(""); }}
            className={cn("rounded-full px-2.5 py-1 text-[11px] font-extrabold border transition active:scale-95 min-h-[30px]",
              method === m ? "nk-brand-bg text-white border-transparent" : "bg-card border-border text-muted-foreground hover:text-foreground")}>
            {label}
          </button>
        ))}
        {method === "CASH" && (
          <span className="inline-flex items-center gap-1">
            <span className="text-[11.5px] font-extrabold text-muted-foreground">استلم:</span>
            <input dir="ltr" inputMode="decimal" value={receivedEgp} placeholder={(remaining / 100).toFixed(2)} data-testid={`ua-received-${item.studentCode}`}
              onChange={(e) => setReceivedEgp(normalizeDigits(e.target.value))}
              className="w-24 rounded-lg border border-border bg-card px-2 py-1.5 text-[12.5px] font-extrabold nk-num text-center outline-none focus:border-[color:var(--c-primary)] placeholder:text-muted-foreground/40" />
            <span className="text-[11.5px] font-bold text-muted-foreground">ج</span>
          </span>
        )}
      </div>

      {/* اختصارات المبالغ — إعدادات الأدمن، الضغطة بتملأ خانة الاستلام وتقدر تعدّل بعدها */}
      {shortcutsOn && shortcuts.length > 0 && method === "CASH" && (
        <div className="flex items-center gap-1 flex-wrap" data-testid={`ua-shortcuts-${item.studentCode}`}>
          <span className="text-[11px] font-extrabold text-muted-foreground">اختصارات:</span>
          {shortcuts.map((v, i) => (
            <button key={`${v}-${i}`} type="button" onClick={() => { setReceivedEgp(String(v)); setCreditChange(null); }}
              className="rounded-full px-2.5 py-1 text-[11px] font-extrabold bg-background border border-border text-muted-foreground hover:text-foreground transition active:scale-95 min-h-[28px]">
              {v}
            </button>
          ))}
        </div>
      )}

      {/* الحساب اللحظي، صفوف مرقمة بأرقام جدولية */}
      <div className="rounded-lg bg-card border border-border px-3 py-2 text-[12px] font-bold grid gap-1">
        <span className="flex justify-between gap-2"><span className="text-muted-foreground">متبقي بعد المحفظة</span><b className="nk-num">{fmt(remaining)} ج</b></span>
        {walletUse > 0 && (
          <span className="flex justify-between gap-2"><span className="text-muted-foreground">خصم محفظة C</span><b className="nk-num nk-brand-text">{fmt(walletUse)} ج</b></span>
        )}
        {method === "CASH" && received > 0 && remaining > 0 && received >= remaining && (
          <span className="flex justify-between gap-2"><span className="text-muted-foreground">الباقي له (كاش)</span><b className="nk-num">{fmt(change)} ج</b></span>
        )}
        {method === "CASH" && received > 0 && remaining > 0 && received < remaining && (
          <span className="flex justify-between gap-2"><span className="text-muted-foreground">لسه ناقص، هيتسجل دين جزئي</span><b className="nk-num text-[var(--nk-danger-strong)]">{fmt(remaining - received)} ج</b></span>
        )}
        <span className="flex justify-between gap-2"><span className="text-muted-foreground">هيتحصّل في العملية دي</span><b className="nk-num nk-brand-text">{fmt(totalCollect)} ج</b></span>
      </div>

      {/* الزيادة: قرار صريح، رجّع ولا محفظة (مفيش خلط تلقائي) */}
      {method === "CASH" && received > remaining && remaining > 0 && (
        <div className="rounded-lg border border-[var(--nk-warn-border)] bg-[var(--nk-warn-bg)] p-2 text-[11.5px] font-extrabold" data-testid={`ua-change-decision-${item.studentCode}`}>
          <p className="m-0 mb-1.5 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> استلمت زيادة {fmt(change)} ج، تعمل فيها إيه؟</p>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setCreditChange(false)}
              className={cn("rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold border transition active:scale-95", creditChange === false ? "nk-brand-bg text-white border-transparent" : "bg-card border-border")}>
              رجّعها له كاش
            </button>
            <button type="button" onClick={() => setCreditChange(true)}
              className={cn("rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold border transition active:scale-95", creditChange === true ? "nk-brand-bg text-white border-transparent" : "bg-card border-border")}>
              حوّلها لمحفظته
            </button>
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <button type="button" data-testid={`ua-pay-confirm-${item.studentCode}`} disabled={busy || !canSubmit} onClick={submit}
          className="flex-1 rounded-xl nk-brand-grad text-white font-extrabold py-2.5 text-[13px] shadow active:scale-[0.98] transition disabled:opacity-50 inline-flex items-center justify-center gap-1.5 min-h-[44px]">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
          اقبل الدفع، {fmt(totalCollect)} ج
        </button>
        <button type="button" onClick={onClose} className="rounded-xl border border-border px-3 font-extrabold text-[12px] text-muted-foreground hover:text-foreground transition min-h-[44px]">إلغاء</button>
      </div>
    </div>
  );
}

/* ==================== نقل حضور، تصحيح مصرح به ==================== */
function MoveDialog({ target, openSessions, onClose, onConfirm }: {
  target: { sess: PanelSess; row: RosterRow };
  openSessions: PanelSess[];
  onClose: () => void;
  onConfirm: (toSessionId: string, reason: string, registerGroup: boolean) => void;
}) {
  const [toSessionId, setToSessionId] = useState("");
  const [reason, setReason] = useState("");
  const [registerGroup, setRegisterGroup] = useState(false);
  const dest = openSessions.find((s) => s.id === toSessionId);
  const delta = dest ? dest.price - (target.row.charged ?? 0) : 0;
  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="bg-card w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 space-y-3.5 max-h-[92vh] overflow-y-auto nk-scroll" data-testid="ua-move-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-extrabold text-[15px] flex items-center gap-2 m-0">
            <ArrowLeftRight className="w-4.5 h-4.5 nk-brand-text" /> نقل حضور، {target.row.name}
          </h3>
          <button onClick={onClose} className="rounded-full hover:bg-muted p-2 text-muted-foreground" aria-label="إغلاق"><X className="w-4.5 h-4.5" /></button>
        </div>
        <p className="text-[12px] font-bold text-muted-foreground bg-muted/60 rounded-xl px-3 py-2 m-0">
          حاليًا في: <b>{target.sess.subject} · {target.sess.grade} {target.sess.groupName}</b>
          {target.row.charged ? <>، اتحسب منه <b className="nk-num">{fmt(target.row.charged)} ج</b></> : null}
        </p>
        <div className="grid gap-1.5 max-h-64 overflow-y-auto nk-scroll">
          {openSessions.length === 0 && <p className="text-[12px] font-bold text-muted-foreground m-0">مفيش حصة مفتوحة تانية، افتح الحصة الأول.</p>}
          {openSessions.map((s) => (
            <button key={s.id} type="button" onClick={() => setToSessionId(s.id)} data-testid={`ua-move-dest-${s.id}`}
              className={cn("rounded-xl border-2 px-3 py-2.5 text-start transition",
                toSessionId === s.id ? "border-[color:var(--c-primary)] bg-[color-mix(in_srgb,var(--c-primary)_8%,var(--card))]" : "border-border bg-background hover:bg-muted/50")}>
              <b className="text-[13px] font-extrabold">{s.subject}، {s.grade} {s.groupName}</b>
              <span className="block text-[11px] font-bold text-muted-foreground mt-0.5">
                {formatTime12(s.startTime)}{s.room ? ` · ${s.room}` : ""} · <span className="nk-num">{fmt(s.price)} ج</span>
              </span>
            </button>
          ))}
        </div>
        {dest && delta !== 0 && (
          <p className={cn("text-[12px] font-extrabold rounded-xl px-3 py-2 m-0",
            delta > 0 ? "text-[var(--nk-warn-strong)] bg-[var(--nk-warn-bg)]" : "text-[var(--nk-ok-strong)] bg-[var(--nk-ok-bg)]")} data-testid="ua-move-delta">
            {delta > 0
              ? `الحصة الجديدة أغلى بـ ${fmt(delta)} ج، الفرق هيبقى دين على حسابه (قيود صريحة في الدفتر)`
              : `الحصة الجديدة أرخص بـ ${fmt(-delta)} ج، الفرق هيبقى رصيد له`}
          </p>
        )}
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="سبب النقل (اختياري، بيتسجل في التدقيق)"
          className="w-full h-11 rounded-xl border border-input bg-card px-3.5 text-[13px] font-semibold outline-none focus:border-[color:var(--c-primary)]" />
        <label className="flex items-center gap-2 text-[12.5px] font-bold cursor-pointer select-none">
          <input type="checkbox" checked={registerGroup} onChange={(e) => setRegisterGroup(e.target.checked)} className="w-4 h-4 accent-[color:var(--c-primary)]" />
          سجّله في مجموعة الحصة الجديدة (لو مش مسجل)
        </label>
        <div className="flex gap-2">
          <button type="button" data-testid="ua-move-confirm" disabled={!toSessionId} onClick={() => onConfirm(toSessionId, reason, registerGroup)}
            className="flex-1 rounded-xl nk-brand-grad text-white font-extrabold py-3 text-[13.5px] shadow active:scale-[0.98] transition disabled:opacity-50">
            ناقل
          </button>
          <button type="button" onClick={onClose} className="rounded-xl border border-border px-4 font-extrabold text-[12.5px] text-muted-foreground hover:text-foreground transition">إلغاء</button>
        </div>
      </div>
    </div>
  );
}

/* ==================== كشف مجموعة داخل المساحة ==================== */
function RosterCard({ s, rows, loading, marking, lateCap, onMark, onDelete, onMove, onCheckout, onUndoCheckout, canUndoCheckout, canEnd, ending, onEndSession }: {
  s: PanelSess; rows?: RosterRow[]; loading: boolean;
  marking: Record<string, boolean>; lateCap: boolean;
  onMark: (s: PanelSess, r: RosterRow, status: "PRESENT" | "LATE") => void;
  onDelete: (s: PanelSess, r: RosterRow) => void;
  onMove: (s: PanelSess, r: RosterRow) => void;
  onCheckout: (s: PanelSess, r: RosterRow) => void;
  onUndoCheckout: (s: PanelSess, r: RosterRow) => void;
  canUndoCheckout: boolean;
  /** بند ٤: قفل الحصة من اللوحة الموحدة — نفس الفعل زي لوحة اليوم */
  canEnd: boolean; ending: boolean;
  onEndSession: (s: PanelSess) => void;
}) {
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    if (!rows) return [];
    const t = q.trim().toLowerCase();
    if (!t) return rows;
    return rows.filter((r) => r.name.toLowerCase().includes(t) || r.code.includes(t));
  }, [rows, q]);
  const presentN = rows ? rows.filter((r) => r.status !== null).length : s.attendanceCount;

  return (
    <div className="nk-snap-item shrink-0 w-[min(88vw,400px)] lg:w-auto rounded-2xl border border-border bg-card overflow-hidden min-w-0 flex flex-col" data-testid={`ua-roster-${s.id}`}>
      {/* راس الكشف */}
      <div className="px-3.5 pt-3 pb-2.5 border-b border-border">
        <div className="flex items-center justify-between gap-2">
          <b className="text-[13.5px] font-extrabold truncate">{s.subject} · {s.grade} {s.groupName}</b>
          <span className="flex items-center gap-1.5 shrink-0">
            <span className="nk-pill nk-pill-live nk-num">{presentN}{rows ? ` / ${rows.length}` : ""}</span>
            {/* بند ٤: قفل الحصة من هنا — نفس زرار لوحة اليوم بنفس المنطق (نفس النداء + تأكيد 409) */}
            {canEnd && (
              <button type="button" data-testid={`ua-close-${s.id}`} disabled={ending}
                title="قفل الحصة من هنا — نفس فعل لوحة اليوم"
                onClick={() => onEndSession(s)}
                className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground transition disabled:opacity-50 shrink-0">
                {ending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Lock className="w-3.5 h-3.5" />}
              </button>
            )}
          </span>
        </div>
        <p className="text-[11px] font-bold text-muted-foreground mt-0.5 mb-0 truncate">
          {formatTime12(s.startTime)}{s.room ? ` · ${s.room}` : ""}{s.teacher ? ` · ${s.teacher}` : ""}
        </p>
      </div>

      {/* بحث داخلي، دوّر على الطالب في الكشف فورًا */}
      {rows && rows.length > 0 && (
        <div className="px-2.5 pt-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute start-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="دوّر في الكشف، اسم أو كود…"
              data-testid={`ua-roster-search-${s.id}`}
              className="w-full rounded-lg border border-border bg-muted/40 ps-8 pe-2 py-1.5 text-[12px] font-bold outline-none focus:border-[color:var(--c-primary)] placeholder:text-muted-foreground/60" />
          </div>
        </div>
      )}

      {/* الصفوف */}
      {!rows ? (
        <div className="p-3 grid gap-1.5" aria-hidden={loading}>
          {[0, 1, 2].map((i) => <div key={i} className="h-9 rounded-lg bg-muted animate-pulse" />)}
        </div>
      ) : (
        <div className="grid gap-1 p-1.5 max-h-[340px] lg:max-h-[430px] overflow-y-auto nk-scroll">
          {filtered.map((r) => {
            const isMarking = !!marking[`${s.id}:${r.studentId}`];
            // بند ١: الطالب مؤرشف — شارة «مؤرشف» وزراراته مقفولة كلها في الكشف
            const locked = r.archived === true;
            return (
              <div key={r.studentId} className={cn("nk-att-row !py-2", r.status && r.status !== "EXCUSED" && "nk-att-row--present", locked && "opacity-70")}>
                <span className="nk-att-row__name">
                  <b className="truncate">{r.name}</b>
                  <small><span className="nk-num" dir="ltr">{r.code}</span>{r.charged ? ` · ${fmt(r.charged)} ج` : ""}{r.status ? ` · ${ATTENDANCE_LABEL[r.status] ?? r.status}` : ""}{r.checkoutAt && r.checkedOutByName ? ` · سجّل الخروج: ${r.checkedOutByName}` : ""}</small>
                </span>
                {locked ? (
                  <span className="shrink-0 rounded-lg px-2 py-1.5 text-[10.5px] font-extrabold bg-[var(--nk-danger-bg)] text-[var(--nk-danger-strong)] border border-[var(--nk-danger-border)]" title="الطالب مؤرشف — زراراته مقفولة. الرجوع من الأرشيف من خانة الكود فوق.">
                    مؤرشف
                  </span>
                ) : r.status ? (
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span className={cn("nk-pill", r.status === "LATE" ? "nk-pill-pending" : "nk-pill-live")}>{ATTENDANCE_LABEL[r.status] ?? r.status}</span>
                    {/* خروج الطالب (check-out): شارة «خرج HH:MM» لو سجل، وزرار «خروج» لو لسه جوه */}
                    {r.checkoutAt ? (
                      <span className="nk-pill nk-pill-muted shrink-0"
                        title={r.checkedOutByName ? `خرج ${fmtClock(r.checkoutAt)} — سجّل الخروج: ${r.checkedOutByName}` : `خرج ${fmtClock(r.checkoutAt)}`}>
                        خرج <span className="nk-num">{fmtClock(r.checkoutAt)}</span>
                      </span>
                    ) : r.status !== "EXCUSED" ? (
                      isMarking
                        ? <Loader2 className="w-4 h-4 animate-spin text-muted-foreground shrink-0" />
                        : (
                          <button type="button" title="تسجيل خروج الطالب من الحصة" data-testid={`ua-checkout-${r.code}`}
                            onClick={() => onCheckout(s, r)}
                            className="rounded-lg px-2 py-1.5 text-[11px] font-extrabold border border-border text-muted-foreground hover:text-foreground transition active:scale-95 min-h-[38px] shrink-0">
                            خروج
                          </button>
                        )
                    ) : null}
                    {r.checkoutAt && canUndoCheckout && (
                      <button type="button" title="تراجع عن الخروج (المدير)" data-testid={`ua-undo-checkout-${r.code}`}
                        disabled={isMarking} onClick={() => onUndoCheckout(s, r)}
                        className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground transition disabled:opacity-50 shrink-0">
                        <Undo2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {r.attId && (
                      <button type="button" title="مسح الرصد" disabled={isMarking} onClick={() => onDelete(s, r)}
                        className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground transition disabled:opacity-50">
                        <Undo2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {r.attId && (
                      <button type="button" title="نقل لحصة تانية (تصحيح)" disabled={isMarking} onClick={() => onMove(s, r)}
                        data-testid={`ua-move-${r.code}`}
                        className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground transition disabled:opacity-50">
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </span>
                ) : (
                  <span className="flex items-center gap-1 shrink-0">
                    {isMarking ? <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /> : (
                      <>
                        <button type="button" data-testid={`ua-mark-${r.code}`}
                          onClick={() => onMark(s, r, "PRESENT")}
                          className="rounded-lg px-2.5 py-1.5 text-[11.5px] font-extrabold bg-[var(--nk-ok-bg)] text-[var(--nk-ok-strong)] border border-[var(--nk-ok-border)] transition active:scale-95 min-h-[38px]">
                          حاضر
                        </button>
                        {lateCap && (
                          <button type="button"
                            onClick={() => onMark(s, r, "LATE")}
                            className="rounded-lg px-2.5 py-1.5 text-[11.5px] font-extrabold bg-[var(--nk-warn-bg)] text-[var(--nk-warn-strong)] border border-[var(--nk-warn-border)] transition active:scale-95 min-h-[38px]">
                            متأخر
                          </button>
                        )}
                      </>
                    )}
                  </span>
                )}
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="text-center py-6 grid justify-items-center gap-1.5">
              <Users className="w-6 h-6 text-muted-foreground/50" aria-hidden />
              <p className="text-xs font-bold text-muted-foreground m-0">
                {rows.length === 0 ? "الكشف فاضي، المجموعة دي مفيهاش طلاب نشطين." : "مفيش حد بالاسم أو الكود ده في الكشف."}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ==================== كارت النتيجة، للحالات المحتاجة قرار ==================== */
function ResultCardUA({ res, busy, lateCap, canRegister, onMark, onPickCandidate, onClose, onRetry, onRestoreArchived, onOpenSession }: {
  res: UARes; busy: boolean; lateCap: boolean; canRegister: boolean;
  onMark: (status: "PRESENT" | "LATE") => void;
  onPickCandidate: (c: CandidateInfo) => void;
  onClose: () => void; onRetry: (code: string) => void;
  /** بند ١: الطالب مؤرشف — زرار «رجّعه من الأرشيف» بيرجّعه ويسجل حضوره في نفس الخطوة */
  onRestoreArchived: (code: string) => void;
  /** بند ٣: زرار «افتح حصة» جوه نفس البوكس لما مفيش حصة مجدولة تتفتح تلقائيًا */
  onOpenSession: () => void;
}) {
  if (res.status === "RED" || !res.student) {
    const archived = res.archived;
    return (
      <div className="mt-3.5 rounded-2xl border-2 border-[var(--nk-danger-border)] bg-[var(--nk-danger-bg)] p-3.5" data-testid="ua-result-red">
        <div className="flex items-start gap-2.5">
          <XCircle className="w-5 h-5 text-[var(--nk-danger-strong)] shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <b className="block text-[13.5px] font-extrabold text-[var(--nk-danger-strong)]">
              {archived ? "الطالب مؤرشف" : "الكود ده مش معروف"}
            </b>
            <p className="text-[12px] font-bold text-[var(--nk-danger-strong)] opacity-85 mt-0.5 mb-0">{res.message ?? res.hint ?? "جرب تاني أو امسح الـ QR."}</p>
            {archived && (
              <p className="text-[12px] font-extrabold text-[var(--nk-danger-strong)] mt-1 mb-0">
                {archived.name}{archived.code ? <> · كود <span className="nk-num" dir="ltr">{archived.code}</span></> : null}
              </p>
            )}
            {archived && (
              <button
                type="button"
                data-testid="ua-restore-archived"
                disabled={busy}
                onClick={() => onRestoreArchived(archived.code || archived.id)}
                className="mt-2.5 rounded-xl nk-brand-grad text-white font-extrabold py-2.5 px-4 text-[12.5px] shadow active:scale-[0.98] transition disabled:opacity-60 inline-flex items-center justify-center gap-1.5 min-h-[44px]">
                <Undo2 className="w-4 h-4" /> رجّعه من الأرشيف وسجّل حضوره
              </button>
            )}
          </div>
          <button onClick={onClose} className="shrink-0 rounded-lg p-1 text-muted-foreground hover:text-foreground" aria-label="إغلاق"><X className="w-4.5 h-4.5" /></button>
        </div>
      </div>
    );
  }

  const s = res.student;
  const sess = res.session;
  const done = res.alreadyAttended;

  return (
    <div
      data-testid="ua-result"
      className={cn(
        "mt-3.5 rounded-2xl border-2 p-3.5",
        sess && !done && "border-[color-mix(in_srgb,var(--c-primary)_45%,var(--card))] bg-gradient-to-b from-[color-mix(in_srgb,var(--c-primary)_8%,var(--card))] to-card",
        (!sess || done) && "border-[var(--nk-warn-border)] bg-[var(--nk-warn-bg)]",
      )}
    >
      <div className="flex items-center gap-3">
        <span className="w-11 h-11 rounded-xl nk-brand-grad text-white grid place-items-center font-extrabold text-[15px] shrink-0">{s.name.trim()[0]}</span>
        <div className="flex-1 min-w-0">
          <b className="block text-[15px] font-extrabold truncate">{s.name}</b>
          <span className="block text-[11.5px] font-bold text-muted-foreground truncate">
            كود <span className="nk-num" dir="ltr">{s.code}</span>{s.grade ? ` · ${s.grade}` : ""}
          </span>
        </div>
        <button onClick={onClose} className="shrink-0 rounded-lg p-1 text-muted-foreground hover:text-foreground" aria-label="إغلاق"><X className="w-4.5 h-4.5" /></button>
      </div>

      {/* ===== قايمة المرشحين، أكتر من حصة مؤهلة: الموظف يختار، النظام ميخمّش ===== */}
      {res.candidates && res.candidates.length > 0 && (
        <div className="mt-2.5" data-testid="ua-candidates">
          <p className="text-[12px] font-extrabold text-muted-foreground m-0 mb-1.5 flex items-center gap-1.5">
            <ListChecks className="w-4 h-4 nk-brand-text" />
            الطالب مسجل في أكتر من حصة شغالة دلوقتي، اختار الحصة الصح:
          </p>
          <div className="grid gap-1.5">
            {res.candidates.map((c) => (
              <button key={c.sessionId} type="button" data-testid={`ua-cand-${c.sessionId}`} disabled={busy}
                onClick={() => onPickCandidate(c)}
                className={cn("rounded-xl border-2 px-3 py-2.5 text-start transition active:scale-[0.99] disabled:opacity-60",
                  c.live ? "border-[color-mix(in_srgb,var(--c-primary)_45%,var(--card))] bg-[color-mix(in_srgb,var(--c-primary)_7%,var(--card))] hover:border-[color:var(--c-primary)]" : "border-border bg-background hover:bg-muted/50")}>
                <span className="flex items-center justify-between gap-2">
                  <b className="text-[13px] font-extrabold truncate">{c.subject}، {c.grade} {c.groupName}</b>
                  {c.live && <span className="nkx-live-badge shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-extrabold"><i className="nkx-live-dot w-[6px] h-[6px] rounded-full animate-pulse not-italic" />جارية</span>}
                </span>
                <span className="block text-[11px] font-bold text-muted-foreground mt-0.5">
                  {c.teacher ?? "—"} · {formatTime12(c.startTime)}{c.room ? ` · ${c.room}` : ""} · <span className="nk-num">{fmt(c.price)} ج</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {sess && (
        <div className="mt-2.5 rounded-xl border border-[var(--nkx-sage-line,transparent)] nk-brand-bg-soft px-3 py-2.5 text-[12.5px] font-extrabold flex items-center gap-2 flex-wrap" data-testid="ua-route">
          <Navigation className="w-4 h-4 nk-brand-text shrink-0" />
          <span>راح مجموعته:</span>
          <span>{sess.subject}، {sess.grade} {sess.groupName}</span>
          {sess.teacher ? <span className="opacity-75">{sess.teacher}</span> : null}
          <span className="opacity-75 nk-num">{formatTime12(sess.startTime)}</span>
          {sess.room ? <span className="opacity-75">{sess.room}</span> : null}
          <span className="opacity-75">شغالة دلوقتي</span>
        </div>
      )}

      {sess && done && (
        <p className="text-[12.5px] font-extrabold mt-2.5 mb-0 text-[var(--nk-ok-strong)] flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4" /> متسجل في الحصة دي من قبل ✓، مفيش تكرار.
        </p>
      )}

      {!sess && res.autoHint && (
        <div className={cn("mt-2.5 rounded-xl px-3 py-2.5",
          res.autoHint.kind === "NONE_TODAY" ? "bg-[var(--nk-warn-bg)]" : "bg-[var(--nk-danger-bg)]")} data-testid="ua-hint">
          <p className={cn("text-[12.5px] font-extrabold m-0 flex items-start gap-1.5",
            res.autoHint.kind === "NONE_TODAY" ? "text-[var(--nk-warn-strong)]" : "text-[var(--nk-danger-strong)]")}>
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            {res.autoHint.message}
            {res.autoHint.sessions.length > 0 && (
              <span className="block w-full text-[11px] font-bold opacity-80">
                حصصه النهاردة: {res.autoHint.sessions.map((x) => `${x.subject} ${x.grade} ${x.groupName} (${formatTime12(x.startTime)})`).join(" · ")}
              </span>
            )}
          </p>
          {res.autoHint.openable && (
            <button type="button" data-testid="ua-open-session-hint"
              onClick={onOpenSession}
              className="mt-2 rounded-xl nk-brand-grad text-white font-extrabold py-2.5 px-4 text-[12.5px] shadow active:scale-[0.98] transition inline-flex items-center justify-center gap-1.5 min-h-[44px] w-full">
              <LockOpen className="w-4 h-4" /> افتح حصة
            </button>
          )}
        </div>
      )}

      {(sess || (res.candidates && res.candidates.length > 0)) && res.balance != null && (
        <div className="mt-2.5 rounded-xl border border-border bg-background px-3 py-2.5 flex items-center gap-3 flex-wrap" data-testid="ua-money">
          {/* سعر الحصة أولًا (مش المستحق) + رصيده بجواره: عليه أو ليه — طلب صاحب السنتر 2026-11-19 */}
          {(res.price ?? 0) > 0 && (
            <span className="text-[12px] font-bold text-muted-foreground">
              سعر الحصة: <b className="nk-num text-[13px] font-extrabold text-foreground" dir="ltr">{fmt(res.price!)} ج</b>
            </span>
          )}
          <span className="text-[12px] font-bold text-muted-foreground">
            {res.balance < 0
              ? <>عليه: <b className="nk-num text-[13px] font-extrabold text-[var(--nk-danger-strong)]" dir="ltr">{fmt(-res.balance)} ج</b></>
              : res.balance > 0
                ? <>ليه: <b className="nk-num text-[13px] font-extrabold nk-brand-text" dir="ltr">{fmt(res.balance)} ج</b></>
                : <b className="nk-num text-[13px] font-extrabold text-foreground">متوازن</b>}
          </span>
          {(res.amountDue ?? 0) > 0 && (
            <span className="text-[10.5px] font-extrabold text-[var(--nk-warn-strong)] inline-flex items-center gap-1 ms-auto">
              <Wallet className="w-3.5 h-3.5" /> الدفع من طابور «مستحقين دفع» تحت، كاش افتراضي، أو C Wallet
            </span>
          )}
        </div>
      )}

      {sess && !done && (
        <div className="flex gap-2 mt-2.5 flex-wrap">
          <button
            data-testid="ua-mark-present"
            disabled={busy}
            onClick={() => onMark("PRESENT")}
            className="flex-1 min-w-[130px] rounded-xl nk-brand-grad text-white font-extrabold py-3 text-[13.5px] shadow active:scale-[0.98] transition disabled:opacity-60 inline-flex items-center justify-center gap-1.5 min-h-[48px]">
            <CheckCircle2 className="w-4.5 h-4.5" /> سجّل حاضر
          </button>
          {lateCap && (
            <button
              disabled={busy}
              onClick={() => onMark("LATE")}
              className="rounded-xl border-2 border-[var(--nk-warn-border)] bg-background text-[var(--nk-warn-strong)] font-extrabold py-3 px-4 text-[13px] active:scale-[0.98] transition disabled:opacity-60 inline-flex items-center gap-1.5 min-h-[48px]">
              <Clock3 className="w-4 h-4" /> متأخر
            </button>
          )}
        </div>
      )}

      {!sess && res.student && res.student.groups.length > 0 && (
        <p className="text-[11px] font-bold text-muted-foreground mt-2 mb-0">
          مجموعاته: {res.student.groups.map((g) => `${g.subject} ${g.name}`).join(" · ")}
        </p>
      )}
      {sess && !res.registered && canRegister && (
        <p className="text-[11.5px] font-extrabold text-[var(--nk-warn-strong)] mt-2 mb-0">
          الطالب مش مسجل في المجموعة دي، استخدم «وضع الحصة المحددة» تحت لتسجيله في المجموعة.
        </p>
      )}
      {/* زرار إعادة للمستخدم الفضولي، بيفتح نفس الكود تاني */}
      {sess && done && (
        <button onClick={() => onRetry(s.code)} className="mt-2 text-[11px] font-extrabold text-muted-foreground hover:text-foreground underline underline-offset-2">
          اتأكد بكود تاني
        </button>
      )}
    </div>
  );
}

/* ==================== رسالة القفل/الأوفلاين ==================== */
function CapOff({ msg, warn }: { msg: string; warn?: boolean }) {
  return (
    <p className={cn("rounded-xl px-3.5 py-3 text-[12.5px] font-extrabold flex items-start gap-2 m-0",
      warn
        ? "text-[var(--nk-warn-strong)] bg-[var(--nk-warn-bg)] border border-[var(--nk-warn-border)]"
        : "text-muted-foreground bg-muted border border-border")}>
      <Zap className="w-4 h-4 shrink-0 mt-0.5" />
      {msg}
    </p>
  );
}

/* ==================== كارت حصة شغالة في شريط اللوقو ==================== */
function LiveSessionCard({ s }: { s: PanelSess }) {
  return (
    <div className="rounded-2xl border-2 border-[color-mix(in_srgb,var(--c-primary)_30%,var(--card))] bg-gradient-to-b from-[color-mix(in_srgb,var(--c-primary)_7%,var(--card))] to-card p-3 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <b className="text-[13.5px] font-extrabold truncate">{s.subject} · {s.grade} {s.groupName}</b>
        <span className="nkx-live-badge inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold shrink-0">
          <i className="nkx-live-dot w-[7px] h-[7px] rounded-full animate-pulse not-italic" />شغالة
        </span>
      </div>
      <p className="text-[11px] font-bold text-muted-foreground mt-0.5 mb-2 truncate">
        {formatTime12(s.startTime)}{s.room ? ` · ${s.room}` : ""}{s.teacher ? ` · ${s.teacher}` : ""}
      </p>
      <div className="flex items-baseline gap-1.5">
        <span key={s.attendanceCount} className="text-[22px] font-extrabold nk-brand-text nk-num leading-none nk-anim-num">{s.attendanceCount}</span>
        <span className="text-[11px] font-bold text-muted-foreground">مسجل حضور</span>
      </div>
    </div>
  );
}

/* ==================== حالة الاتصال والمزامنة، شارة هادية في الهيدر ====================
   متصلة = نقطة هادية · فيه تسجيلات في طابور الأوفلاين = تنبيه بعداد ·
   أوفلاين = تحذير واضح، النص دايمًا جانب اللون (مفيش لون لوحده). */
function SyncBadge() {
  const online = useOnlineStatus();
  const [pending, setPending] = useState(0);
  useEffect(() => {
    const refresh = () => {
      try { setPending(readPending().filter((p) => p.status !== "SYNCED").length); } catch { /* ignore */ }
    };
    refresh();
    const iv = setInterval(refresh, 8_000);
    window.addEventListener("online", refresh);
    window.addEventListener("nk-sessions-changed", refresh);
    return () => { clearInterval(iv); window.removeEventListener("online", refresh); window.removeEventListener("nk-sessions-changed", refresh); };
  }, []);
  if (!online) {
    return (
      <span data-testid="ua-sync-badge" title="أنت أوفلاين، الحضور بيتسجل في طابور المزامنة وبيترفع أول ما النت يرجع"
        className="shrink-0 rounded-full px-2.5 py-1.5 text-[10.5px] font-extrabold border inline-flex items-center gap-1.5 bg-[var(--nk-danger-bg)] border-[var(--nk-danger-border)] text-[var(--nk-danger-strong)]">
        <WifiOff className="w-3.5 h-3.5" />
        أوفلاين{pending > 0 ? ` · ${pending} في الطابور` : ""}
      </span>
    );
  }
  if (pending > 0) {
    return (
      <span data-testid="ua-sync-badge" title="فيه تسجيلات محفوظة محليًا مستنية المزامنة"
        className="shrink-0 rounded-full px-2.5 py-1.5 text-[10.5px] font-extrabold border inline-flex items-center gap-1.5 bg-[var(--nk-warn-bg)] border-[var(--nk-warn-border)] text-[var(--nk-warn-strong)]">
        <RefreshCw className="w-3.5 h-3.5" />
        {pending} في انتظار المزامنة
      </span>
    );
  }
  return (
    <span data-testid="ua-sync-badge" title="متصل، البيانات بتتزامن تلقائيًا"
      className="nkx-live-badge shrink-0 rounded-full px-2.5 py-1.5 text-[10.5px] font-extrabold inline-flex items-center gap-1.5">
      <Wifi className="w-3.5 h-3.5" />
      متصل
    </span>
  );
}

/* ==================== أدوات ==================== */
/** تنسيق وقت الخروج «خرج HH:MM» — بنفس نمط أوقات إيصالات الطابور (وقت الجهاز، ساعة 12) */
function fmtClock(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : formatTimeISO12(d);
}
function ymdCairo(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);
}