"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Search, Camera, RefreshCcw, RotateCcw, UserPlus, Users, Clock, CheckCircle2,
  XCircle, FileText, MinusCircle, LogOut, MoreVertical, AlertTriangle, Zap,
  GraduationCap, BookOpen, DoorOpen, Wifi, WifiOff, ChevronDown, Loader2,
  Banknote, Keyboard, CircleDollarSign, ShieldCheck, X, Footprints, Wallet as WalletIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, formatTime12, formatTimeRange12, todayStr, userCan, type SessionUser } from "./lib";
import { CashBoxCard } from "./cash-box";
import { WalletDialog } from "./wallet-dialog";
import { useOnlineStatus } from "./pwa";
import { QrCameraScanner } from "./qr-scanner";
import { QuickRegisterDialog } from "./quick-register";
import { ReceptionQuickFlow } from "./reception-quick-flow";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { STATUS_LABEL_AR, PAY_STATE_LABEL_AR, type ReceptionStatus, type PayState, type AttendanceWindows } from "@/lib/reception-core";

/* ============================================================
   شاشة الاستقبال الموحدة (منطقة الحضور) — وفق الوايرفريم الوظيفي
   ------------------------------------------------------------
   أعلى الشاشة: بحث واحد (اسم/كود/موبايل) + زر كاميرا للمسح.
   تحتها: فلاتر أكاديمية معتمدة (صف ← مادة ← مدرس ← مجموعة).
   الكروت: حصص اليوم (مفتوحة + مجدولة) بعدد ديناميكي، كل كارت
   فيه الإحصائيات وقائمة الطلاب وأزرار الحضور السريعة.
   البحث الواحد يحسم السيناريوهات A-D من غير أسئلة زائدة.
============================================================ */

type FiltersData = {
  grades: { id: string; name: string; order: number }[];
  subjects: { id: string; name: string }[];
  teachers: { id: string; name: string }[];
  groups: { id: string; name: string; room: string | null; sessionPrice: number; gradeId: string; subjectId: string; teacherId: string | null }[];
};

export type RosterRow = {
  studentId: string; name: string; code: string; studentStatus: string;
  attendanceId: string | null; attStatus: string | null; attDisplay: string | null; charged: number | null;
  checkInAt: string | null; checkoutAt: string | null; recordedBy: string | null;
  payState: PayState; payDue: number | null; payPaid: number | null;
};

export type CardStats = { total: number; present: number; late: number; excused: number; absent: number; unmarked: number };

export type Features = {
  autoDetect: boolean; autoOpen: boolean; autoGroup: boolean; smartSuggest: boolean;
  quickRegister: boolean; multiGroup: boolean;
  walkin: boolean; walkinMode: "ASK" | "ONCE" | "PERMANENT"; walkinApproval: boolean; walkinCharge: boolean;
  quickPay: boolean; batch: boolean; shortcuts: boolean; autoClassify: boolean;
  windows: AttendanceWindows;
  canSeeAmounts: boolean; canRecordPayment: boolean; canEditAttendance: boolean; canStartSession: boolean;
};

export type Card = {
  kind: "SESSION" | "SLOT";
  id: string; sessionId: string | null; scheduleSlotId: string | null;
  groupId: string; groupName: string; subject: string; subjectId: string | null;
  grade: string; gradeId: string | null; teacher: string | null; teacherId: string | null;
  room: string | null; startTime: string; endTime: string;
  status: "OPEN" | "CLOSED" | "SCHEDULED"; phase: string; live: boolean; price: number;
  firstAttendanceAt: string | null;
  /** تعارض موارد فعلي (قاعة+وقت أو مدرس+وقت) — مش الوقت لوحده (مراجعة 28/12 بند ٨) */
  overlap: string[];
  conflictKind: "" | "ROOM" | "TEACHER" | "ROOM+TEACHER";
  stats: CardStats;
  payCounts?: { paid: number; partial: number; unpaid: number; exempt: number };
  rosterTotal: number; rosterPage: number; rosterPageSize: number; hasMore: boolean;
  roster: RosterRow[];
};

export type SearchOption = {
  kind: "SESSION" | "SLOT"; id: string; sessionId: string | null; scheduleSlotId: string | null;
  groupId: string; groupName: string; subject: string; grade: string; teacher: string | null;
  startTime: string; endTime: string; room: string | null; price: number; status: string; phase?: string;
  registered: boolean; alreadyAttended: boolean; attendanceId: string | null;
  attendanceStatus: string | null; checkedOut: boolean; overlap: string[];
  /** حصة استثنائية — المجموعة ملهاش حصة مجدولة النهاردة: التسجيل بـ groupId على طول */
  adhoc?: boolean; groupTargetId?: string;
};

export type SearchResult = {
  kind: "EMPTY" | "NEW" | "AMBIGUOUS" | "UNIQUE" | "MULTIPLE" | "NOT_ENROLLED" | "NONE_TODAY" | "DONE_TODAY" | "SUGGESTIONS" | "NO_GROUPS";
  student?: { id: string; name: string; code: string; externalCode?: string | null; gradeName: string | null; status: string };
  /** بنود المالك 28/12 الجزء التاني بند ١٠: أنهي كود اتطابق في البحث */
  matchedCode?: "داخلي" | "خارجي" | null;
  option?: SearchOption;
  options?: SearchOption[];
  students?: { id: string; name: string; code: string; grade: string | null }[];
  /** مجموعات الطالب النشطة — لتشتق حصص استثنائية للمجموعات من غير حصة النهاردة */
  registrations?: { groupId: string; groupName: string; subject: string; price: number }[];
  /** «إضافة طالب لمجموعة» (طلب المالك 28/12): مجموعات صف الطالب بس — بمواعيدها ومدرسها وقاعتها */
  eligibleGroups?: EligibleGroup[];
  gradeName?: string | null;
  canManageGroups?: boolean;
  balance?: number | null;
  /** تحصيلات اليوم (بند ٣٠: «دفع إيه») — تظهر تحت الطالب قبل التسجيل بصلاحية المالية */
  paidToday?: { amount: number; method: string | null; createdAt: string }[];
  canRegister?: boolean;
  message?: string;
  scanned?: string;
};

/** مجموعة من صف الطالب — كارت الاختيار لما الطالب يكون مش مسجل في أي مجموعة */
export type EligibleGroup = {
  id: string; name: string; subject: string;
  teacher: string | null; room: string | null;
  price: number; capacity: number | null; enrolled: number;
  schedule: { dayOfWeek: number; startTime: string; endTime: string }[];
};

const DOW_AR = ["الأحد", "الإتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];

/** ناتج الدفعة المدموجة من attend — المبالغ بالبياستر */
export type PayOutcomeUI = {
  amount: number; walletUsed: number; cash: number;
  receipt: { id: string; number: string } | null;
  balanceAfter: number | null; replay: boolean;
};
/** مسودة الدفع المدموج — حالة مشتركة بين نتيجة البحث وحوار الزائر */
export type PayDraft = { amount: string; useWallet: boolean };

// §8: العرض القياسي بدون تصنيف «متأخر» — حاضر/غائب/بعذر/لم يُسجل بس
const STATUSES: ReceptionStatus[] = ["PRESENT", "EXCUSED", "ABSENT"];

const STATUS_META: Record<string, { icon: typeof CheckCircle2; cls: string }> = {
  PRESENT: { icon: CheckCircle2, cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  LATE: { icon: Clock, cls: "bg-amber-50 text-amber-700 border-amber-200" },
  EXCUSED: { icon: FileText, cls: "bg-sky-50 text-sky-700 border-sky-200" },
  ABSENT: { icon: XCircle, cls: "bg-rose-50 text-rose-700 border-rose-200" },
  UNMARKED: { icon: MinusCircle, cls: "bg-muted text-muted-foreground border-border" },
};

function StatusBadge({ status }: { status: string | null }) {
  const meta = STATUS_META[status ?? "UNMARKED"] ?? STATUS_META.UNMARKED;
  const Icon = meta.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-extrabold whitespace-nowrap", meta.cls)}>
      <Icon className="w-3 h-3" />
      {STATUS_LABEL_AR[status ?? "UNMARKED"]}
    </span>
  );
}

/* ---- مؤشر الدفع المبسط (§7) — نص دايمًا جنب اللون، والمبالغ جوه الحصة بس ---- */
const PAY_META: Record<PayState, { dot: string; text: string; icon: typeof CheckCircle2 }> = {
  PAID: { dot: "bg-emerald-500", text: "text-emerald-700", icon: CheckCircle2 },
  UNPAID: { dot: "bg-rose-500", text: "text-rose-700", icon: XCircle },
  PARTIAL: { dot: "bg-amber-500", text: "text-amber-700", icon: CircleDollarSign },
  EXEMPT: { dot: "bg-slate-400", text: "text-slate-600", icon: ShieldCheck },
  NONE: { dot: "bg-border", text: "text-muted-foreground", icon: MinusCircle },
};

function PayDot({ state }: { state: PayState }) {
  const meta = PAY_META[state] ?? PAY_META.NONE;
  const Icon = meta.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 text-[10px] font-extrabold whitespace-nowrap", meta.text)} title={PAY_STATE_LABEL_AR[state]}>
      <span className={cn("w-2 h-2 rounded-full inline-block", meta.dot)} aria-hidden />
      <Icon className="w-3 h-3" />
      {PAY_STATE_LABEL_AR[state]}
    </span>
  );
}

/* ---- مراحل عرض الكارت (§2D) — شارة نصية واضحة لكل حالة ---- */
const PHASE_META: Record<string, { label: string; cls: string }> = {
  RUNNING: { label: "جارية الآن", cls: "bg-emerald-500 text-white border-emerald-500" },
  OPEN: { label: "مفتوحة", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  AVAILABLE: { label: "متاحة للحضور", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  UPCOMING: { label: "قادمة", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  PAST: { label: "لم تُفتح / انتهت", cls: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800" },
  CLOSED: { label: "مقفولة", cls: "bg-muted text-muted-foreground border-border" },
  SCHEDULED: { label: "مجدولة", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
};

/** حالة واحدة واضحة لكل كارت (مراجعة 28/12 بند ١٢) — مفيش لابلين متناقضين في شارة واحدة:
 *  سلوت ما اتحصصش حصة = «مفتحتش» · حصة خلصت وقتها = «انتهت» */
function phaseMetaFor(c: { phase: string; status: string; kind: string }): { label: string; cls: string } {
  const past = PHASE_META.PAST.cls;
  if (c.phase === "PAST") {
    if (c.kind === "SLOT") return { label: "مفتحتش", cls: past };
    return { label: "انتهت", cls: past };
  }
  return PHASE_META[c.phase] ?? PHASE_META[c.status] ?? PHASE_META.PAST;
}

function fmtEGP(pi: number | null | undefined): string {
  if (!pi) return "0 ج";
  return `${(pi / 100).toLocaleString("en-EG", { maximumFractionDigits: 2 })} ج`;
}

/** وقت لحظة ISO → HH:MM بتوقيت القاهرة (نفس نظام السنتر بالظبط) */
function fmtTimeISO(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
  } catch { return ""; }
}

export function ReceptionView({ user }: { user: SessionUser }) {
  const [filtersData, setFiltersData] = useState<FiltersData | null>(null);
  const [filters, setFilters] = useState({ gradeId: "", subjectId: "", teacherId: "", groupId: "" });
  const [date] = useState(() => todayStr());
  const [cards, setCards] = useState<Card[]>([]);
  const [loadingCards, setLoadingCards] = useState(true);
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [searchQ, setSearchQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  // شاشة «تسجيل الحضور» (بند ٣٠): زرار كبير فوق بيفتح الشاشة — جواها ٣ طرق
  const [regOpen, setRegOpen] = useState(false);
  const [regMethod, setRegMethod] = useState<"name" | "code">("name");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [multiOpen, setMultiOpen] = useState<SearchResult | null>(null);
  const [multiChecked, setMultiChecked] = useState<Set<string>>(new Set());
  const [chosenStatus, setChosenStatus] = useState<ReceptionStatus>("PRESENT");
  const [quickReg, setQuickReg] = useState<{ preset?: { name?: string; gradeId?: string; groupId?: string }; target?: { sessionId?: string; scheduleSlotId?: string; label?: string } } | null>(null);
  // «بداية التسجيل» — الوضع المبسط: الشاشة dim وكروت الحصص ورا مقبولة بالنقر لتحديد «داخل فين»
  const [quickFlowOpen, setQuickFlowOpen] = useState(false);
  const [quickFlowTarget, setQuickFlowTarget] = useState<Card | null>(null);
  const [notEnrolled, setNotEnrolled] = useState<SearchResult | null>(null);
  const [lastDone, setLastDone] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // بحث موجّه لحصة محددة (مسح من جوه كارت الحصة) — بيفعّل سيناريو C/D الذري
  const [scopedTarget, setScopedTarget] = useState<{ sessionId: string; label: string } | null>(null);
  // ─── ميزات الاستقبال المرخصة (من السيرفر) + حالة الاتصال الحقيقية ───
  const [features, setFeatures] = useState<Features | null>(null);
  // ─── الجلسات الخاصة (قاعات مستأجرة) — بتظهر جنب الحصص في نفس الشاشة (2026-12) ───
  const [privateSessions, setPrivateSessions] = useState<PrivateCard[]>([]);
  const online = useOnlineStatus();
  // ─── فتح الحصة بحماية نقرتين (§5): نغرة أولى = تحديد، ثانية خلال 3.5 ثانية = فتح ───
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const lastClickRef = useRef<{ id: string; at: number }>({ id: "", at: 0 });
  const [drawerCard, setDrawerCard] = useState<Card | null>(null);
  // ─── الاقتراحات أثناء الكتابة (§10) + مساعد الاختصارات (§11) ───
  const [suggestions, setSuggestions] = useState<{ id: string; name: string; code: string; grade: string | null }[]>([]);
  const [helpOpen, setHelpOpen] = useState(false);
  // ─── مسودة الدفع المدموج (حضور + دفعة = عملية واحدة) — مشتركة بين نتيجة البحث وحوار الزائر ───
  // المبلغ بالجنيه كنص مكتوب + «محفظة أولاً»: السيرفر بيقتط من المحفظة بالرصيد المتاح
  // والباقي كاش تلقائيًا — مفيش سؤال «الباقي فين» ولا رفض «الرصيد مش كفاية».
  const [payDraft, setPayDraft] = useState<PayDraft>({ amount: "", useWallet: true });
  const draftPrice = result?.option?.price ?? result?.options?.find((o) => !o.alreadyAttended)?.price ?? null;
  useEffect(() => {
    if (draftPrice != null && draftPrice > 0) {
      setPayDraft((d) => (d.amount ? d : { ...d, amount: String(Math.round(draftPrice / 100)) }));
    } else if (draftPrice == null) {
      setPayDraft({ amount: "", useWallet: true });
    }
  }, [draftPrice]);

  const opKey = useCallback((...parts: (string | undefined)[]) => parts.filter(Boolean).join(":"), []);
  const withBusy = async (key: string, fn: () => Promise<void>): Promise<void> => {
    if (busy.has(key)) return; // منع الإرسال المزدوج (دبل-كليك/ريتراي)
    setBusy((s) => new Set(s).add(key));
    try { await fn(); } finally {
      setBusy((s) => { const n = new Set(s); n.delete(key); return n; });
    }
  };

  // ───────────────────────── تحميل البيانات ─────────────────────────
  const loadFilters = useCallback(() => {
    api<FiltersData>("/api/reception/filters", { silent: true }).then(setFiltersData).catch(() => {});
  }, []);

  const loadCards = useCallback(async (silent = false) => {
    if (!silent) setLoadingCards(true);
    try {
      const p = new URLSearchParams({ date });
      if (filters.gradeId) p.set("gradeId", filters.gradeId);
      if (filters.subjectId) p.set("subjectId", filters.subjectId);
      if (filters.teacherId) p.set("teacherId", filters.teacherId);
      if (filters.groupId) p.set("groupId", filters.groupId);
      const res = await api<{ cards: Card[]; privateSessions?: PrivateCard[]; features?: Features }>(`/api/reception/sessions?${p}`, { silent: true });
      setCards(res.cards);
      setPrivateSessions(res.privateSessions ?? []);
      if (res.features) setFeatures(res.features);
      setCardErrors({});
    } catch (e) {
      setCardErrors({ _global: e instanceof Error ? e.message : "فشل تحميل الحصص" });
    } finally {
      setLoadingCards(false);
    }
  }, [date, filters]);

  /** تحديث كارت واحد فقط بعد العملية — من غير إعادة تحميل كاملة */
  const refreshCard = useCallback(async (sessionId: string) => {
    try {
      const res = await api<{ cards: Card[] }>(`/api/reception/sessions?sessionId=${sessionId}&date=${date}&rosterPage=1`, { silent: true });
      const c = res.cards[0];
      if (c) setCards((prev) => prev.map((x) => (x.sessionId === sessionId ? c : x)));
      else await loadCards(true);
    } catch { /* الكارت يفضل بقيمته القديمة — الرفريش اليدوي متاح */ }
  }, [date, loadCards]);

  useEffect(() => { loadFilters(); }, [loadFilters]);
  useEffect(() => { void loadCards(); }, [loadCards]);

  // ── تحديث حي (§4): polling كل 20 ثانية لما التاب مفتوح ومتصل — بدون بنية جديدة
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && online && busy.size === 0) void loadCards(true);
    }, 20_000);
    return () => clearInterval(t);
  }, [loadCards, online, busy.size]);

  // ── الاقتراحات أثناء الكتابة (§10): نتايمة خفيفة debounce 200ms — وبتتخفي لما النتيجة الكاملة تظهر
  useEffect(() => {
    const q = searchQ.trim();
    if (!features?.smartSuggest || q.length < 2 || result || searching) { setSuggestions([]); return; }
    const t = setTimeout(() => {
      api<{ students?: { id: string; name: string; code: string; grade: string | null }[] }>(`/api/reception/search?suggest=1&q=${encodeURIComponent(q)}&date=${date}`, { silent: true })
        .then((res) => setSuggestions(res.students ?? []))
        .catch(() => setSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [searchQ, features?.smartSuggest, result, searching, date]);

  // ───────────────────────── البحث الواحد ─────────────────────────
  const runSearch = useCallback(async (raw: string, opts: { studentId?: string } = {}) => {
    setSearching(true);
    try {
      const p = new URLSearchParams({ date });
      if (opts.studentId) p.set("studentId", opts.studentId);
      else if (raw) p.set("q", raw);
      const res = await api<SearchResult>(`/api/reception/search?${p}`);
      setResult(res.kind === "EMPTY" ? null : res);
    } catch {
      setResult(null); // رسالة الخطأ ظهرت توست — البحث يفضل متاح للمحاولة تاني
    } finally {
      setSearching(false);
    }
  }, [date]);

  // بحث فوري بالكتابة (debounce) — الكود والموبايل والاسم كلهم بيدوروا لوحدهم
  useEffect(() => {
    const q = searchQ.trim();
    if (q.length < 2) { setResult(null); return; }
    const t = setTimeout(() => { void runSearch(q); }, 350);
    return () => clearTimeout(t);
  }, [searchQ, runSearch]);

  const clearSearch = useCallback(() => {
    setSearchQ("");
    setResult(null);
    setLastDone(null);
    setScopedTarget(null);
    setSuggestions([]);
    requestAnimationFrame(() => searchRef.current?.focus());
  }, []);

  /** تحويل مسودة الدفع لحمولة attend — بدون صلاحية أو بمبلغ غير صحيح = مفيش دفع (حضور بس) */
  const payFromDraft = useCallback((balancePi: number | null, capPi?: number | null): { amount: number; wallet: number } | undefined => {
    if (!features?.canRecordPayment) return undefined;
    const egp = parseFloat(payDraft.amount);
    if (!Number.isFinite(egp) || egp <= 0) return undefined;
    let amountPi = Math.round(egp * 100);
    if (capPi != null && capPi > 0) amountPi = Math.min(amountPi, capPi);
    if (amountPi <= 0) return undefined;
    const balance = balancePi != null ? Math.max(balancePi, 0) : amountPi;
    const wallet = payDraft.useWallet ? Math.min(amountPi, balance) : 0;
    return { amount: +(amountPi / 100).toFixed(2), wallet: +(wallet / 100).toFixed(2) };
  }, [features?.canRecordPayment, payDraft]);

  // ── اختصارات الكيبورد (§11) — ببوابة rec_shortcuts ومن غير تعارض مع الكتابة
  useEffect(() => {
    if (!features?.shortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      if (e.key === "Escape") {
        if (drawerCard) { setDrawerCard(null); return; }
        if (regOpen) { setRegOpen(false); return; }
        if (multiOpen || notEnrolled || helpOpen || quickReg) { setMultiOpen(null); setNotEnrolled(null); setHelpOpen(false); setQuickReg(null); return; }
        if (typing) return; // Esc جوه خانة كتابة = سلوك المتصفح الطبيعي
        if (searchQ) clearSearch();
        else setSelectedId(null);
        return;
      }
      if (typing) return; // باقي الاختصارات مش وأنت بتكتب
      if (e.key === "/") { e.preventDefault(); setRegOpen(true); setTimeout(() => searchRef.current?.focus(), 60); }
      else if (e.key.toLowerCase() === "c" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setRegOpen(true); setScannerOpen(true); }
      else if (e.key.toLowerCase() === "r" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); void loadCards(); }
      else if (e.key === "?") { e.preventDefault(); setHelpOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [features?.shortcuts, loadCards, drawerCard, multiOpen, notEnrolled, helpOpen, quickReg, searchQ, clearSearch, regOpen]);

  /** بحث موجّه لحصة محددة (من زر المسح داخل الكارت) — سيناريو C */
  const runSessionScoped = useCallback(async (q: string, sessionId: string) => {
    setSearching(true);
    try {
      const res = await api<SearchResult>(`/api/reception/search?q=${encodeURIComponent(q)}&sessionId=${sessionId}&date=${date}`);
      setResult(res.kind === "EMPTY" ? null : res);
    } catch { /* توست */ } finally { setSearching(false); }
  }, [date]);

  // ── فتح الحصة بحماية نقرتين (§5): أول نقرة تحدد الكارت — الثانية خلال 3.5 ثانية تفتح التفاصيل
  const onCardClick = useCallback((c: Card) => {
    // وضع «بداية التسجيل» شغال؟ النقرة على أي كارت حصة = بقت هي مكان تسجيل الطالب
    if (quickFlowOpen) { setQuickFlowTarget(c); return; }
    const now = Date.now();
    if (lastClickRef.current.id === c.id && now - lastClickRef.current.at < 3500) {
      setSelectedId(c.id);
      setDrawerCard(c);
      lastClickRef.current = { id: "", at: 0 };
    } else {
      lastClickRef.current = { id: c.id, at: now };
      setSelectedId(c.id);
    }
  }, [quickFlowOpen]);

  // الدروب يفضل محدث مع الكروت (بعد أي عملية أو polling)
  useEffect(() => {
    if (drawerCard) {
      const fresh = cards.find((c) => c.id === drawerCard.id);
      if (fresh && fresh !== drawerCard) setDrawerCard(fresh);
    }
  }, [cards, drawerCard]);

  // ───────────────────────── عمليات الحضور ─────────────────────────
  const targetsOf = (o: SearchOption): ({ sessionId: string } | { scheduleSlotId: string } | { groupId: string })[] =>
    o.groupTargetId ? [{ groupId: o.groupTargetId }] :
    o.sessionId ? [{ sessionId: o.sessionId }] : [{ scheduleSlotId: o.scheduleSlotId! }];

  const doAttend = useCallback(async (opts: {
    key: string; studentId: string; targets: ({ sessionId: string } | { scheduleSlotId: string } | { groupId: string })[];
    status: ReceptionStatus; enroll?: boolean; idemKey?: string;
    walkin?: boolean; walkinMode?: "ONCE" | "PERMANENT"; studentIds?: string[];
    /** دفع مدموج في نفس العملية الذرية: amount بالجنيه + wallet (السيرفر بيقتط بالرصيد والباقي كاش) */
    pay?: { amount: number; wallet: number };
    /** §2 وضع التحصيل التلقائي: AUTO_CASH = حضور + تحصيل نقدي بضغطة واحدة · WALLET = سداد من محفظة C · NONE */
    payMode?: "AUTO_CASH" | "WALLET" | "NONE";
  }) => {
    if (!online) { toast.error("أنت أوفلاين — التسجيل مش هيتأكد. استنى رجوع الاتصال أو استخدم شاشة المسح الأوفلاين."); return; }
    await withBusy(opts.key, async () => {
      try {
        const res = await api<{
          results: { sessionId: string; status: string; charged: number; alreadyAttended: boolean; corrected: boolean; subject: string; studentName: string }[];
          autoOpened?: { groupName: string; subject: string; adhoc?: boolean }[];
          batch?: { total: number; marked: number };
          walkin?: { mode: string; charged: boolean };
          firstAttendanceAt?: string;
          pay?: PayOutcomeUI;
        }>("/api/reception/attend", {
          method: "POST",
          body: {
            studentId: opts.studentId, status: opts.status, targets: opts.targets,
            enroll: opts.enroll, idemKey: opts.idemKey,
            walkin: opts.walkin, walkinMode: opts.walkinMode, studentIds: opts.studentIds,
            pay: opts.pay, payMode: opts.payMode,
          },
        });
        const touched = [...new Set(res.results.map((r) => r.sessionId))];
        for (const sid of touched) void refreshCard(sid);
        const fresh = res.results.filter((r) => !r.alreadyAttended && !r.corrected);
        const corrected = res.results.filter((r) => r.corrected);
        if (res.autoOpened?.length) {
          for (const o of res.autoOpened) {
            toast.success(o.adhoc
              ? `اتفتحت حصة استثنائية «${o.groupName}» على طول ✅`
              : `اتفتحت حصة «${o.groupName}» لوحدها عشان التسجيل ✅`);
          }
        }
        if (res.batch) {
          toast.success(`تحضير جماعي: ${res.batch.marked}/${res.batch.total} طالب اتسجلوا ✅ — التحصيل من زرار المحفظة جنب كل طالب`);
        } else if (fresh.length > 0) {
          const s = STATUS_LABEL_AR[opts.status] ?? opts.status;
          const charge = fresh.reduce((a, r) => a + (r.charged ?? 0), 0);
          // §9 توست موحد واضح: الحضور + ناتج الدفعة التلقائية في رسالة واحدة
          const payPart = res.pay && !res.pay.replay
            ? ` · دفعة ${fmtEGP(res.pay.amount)}${res.pay.cash > 0 ? " كاش" : res.pay.walletUsed > 0 ? " من المحفظة" : ""}${res.pay.receipt ? ` (إيصال ${res.pay.receipt.number})` : ""}`
            : res.pay?.replay ? " · الدفعة متسجلة من قبل" : "";
          setLastDone(`${res.results[0]?.subject ?? ""} — ${s}${charge > 0 ? ` · تحميل ${fmtEGP(charge)}` : ""}`);
          toast.success(`تم تسجيل الحضور: ${s}${fresh.length > 1 ? ` في ${fresh.length} حصص` : ""}${payPart} ✅`);
        } else if (corrected.length > 0) {
          toast.success(`اتصححت الحالة إلى: ${STATUS_LABEL_AR[opts.status] ?? opts.status} ✅`);
        } else {
          toast.info("الطالب متسجل من قبل في الحصة دي — الحضور محفوظ بالفعل.");
        }
        // ناتج الدفعة المدموجة لما مفيش حضور جديد معاها (تصحيح/تكرار + دفعة) — التقسيم الفعلي بعد قص المحفظة
        if (res.pay && fresh.length === 0) {
          if (res.pay.replay) {
            toast.info("الدفعة دي متسجلة من قبل بنفس المفتاح — مفيش ازدواج ✅");
          } else {
            const parts: string[] = [];
            if (res.pay.walletUsed > 0) parts.push(`محفظة ${fmtEGP(res.pay.walletUsed)}`);
            if (res.pay.cash > 0) parts.push(`كاش ${fmtEGP(res.pay.cash)}`);
            toast.success(`اتسجلت دفعة ${fmtEGP(res.pay.amount)} (${parts.join(" + ") || "—"})${res.pay.receipt ? ` — إيصال ${res.pay.receipt.number}` : ""} ✅`);
          }
        }
        if (!opts.studentIds) clearSearch();
      } catch { /* توست الخطأ ظهر — الكشف مااتلمسش والبحث متاح للمحاولة */ }
    });
  }, [busy, withBusy, refreshCard, clearSearch, online]);

  /** تسجيل طالب جديد + حضوره — لو فيه هدف محدد يتسجلوا في معاملة واحدة على السيرفر */
  const quickRegisterFor = useCallback((st: { id: string; code: string; name: string }, hadTarget: boolean) => {
    toast.success(`اتسجل الطالب ${st.name} (كود ${st.code}) ✅`);
    void loadCards(true);
    if (hadTarget) { clearSearch(); return; }
    // من غير هدف محدد: ندور على حصته الجديدة ونحضرها لو هي واحدة مناسبة (سيناريو D)
    api<SearchResult>(`/api/reception/search?studentId=${st.id}&date=${date}`, { silent: true })
      .then(async (res) => {
        const o = res.kind === "UNIQUE" ? res.option : undefined;
        if (o && !o.alreadyAttended) {
          await doAttend({
            key: "newreg", studentId: st.id,
            targets: o.sessionId ? [{ sessionId: o.sessionId }] : [{ scheduleSlotId: o.scheduleSlotId! }],
            status: "PRESENT",
          });
        } else {
          toast.info(res.kind === "NONE_TODAY" ? "اتسجل — مفيش حصة مناسبة ليه النهاردة." : "اتسجل — اختار حصته من الكروت لو محتاج تحضّره.");
          clearSearch();
        }
      })
      .catch(() => clearSearch());
  }, [date, loadCards, clearSearch, doAttend]);

  // ───────────────────────── فلاتر معتمدة ─────────────────────────
  const gradeOpts = filtersData?.grades ?? [];
  const subjectOpts = useMemo(() => {
    if (!filtersData) return [];
    if (!filters.gradeId) return filtersData.subjects;
    const ids = new Set(filtersData.groups.filter((g) => g.gradeId === filters.gradeId).map((g) => g.subjectId));
    return filtersData.subjects.filter((s) => ids.has(s.id));
  }, [filtersData, filters.gradeId]);
  const teacherOpts = useMemo(() => {
    if (!filtersData) return [];
    let gs = filtersData.groups;
    if (filters.gradeId) gs = gs.filter((g) => g.gradeId === filters.gradeId);
    if (filters.subjectId) gs = gs.filter((g) => g.subjectId === filters.subjectId);
    const ids = new Set(gs.map((g) => g.teacherId).filter(Boolean));
    return filtersData.teachers.filter((t) => ids.has(t.id));
  }, [filtersData, filters.gradeId, filters.subjectId]);
  const groupOpts = useMemo(() => {
    if (!filtersData) return [];
    let gs = filtersData.groups;
    if (filters.gradeId) gs = gs.filter((g) => g.gradeId === filters.gradeId);
    if (filters.subjectId) gs = gs.filter((g) => g.subjectId === filters.subjectId);
    if (filters.teacherId) gs = gs.filter((g) => g.teacherId === filters.teacherId);
    return gs;
  }, [filtersData, filters.gradeId, filters.subjectId, filters.teacherId]);

  const filtersDirty = filters.gradeId || filters.subjectId || filters.teacherId || filters.groupId;
  const selectCls = "h-9 rounded-lg border bg-card px-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-w-[10.5rem] truncate";

  // ───────────────────────── التصيير ─────────────────────────
  return (
    <div className="p-3 sm:p-4 space-y-3 max-w-[1800px] mx-auto">
      {/* ============ ① الزرار الأساسي: تسجيل الحضور (مراجعة 28/12 بند ٣٠) ============
          زرار كبير فوق — بيفتح شاشة فيها ٣ طرق: مسح QR · كود الطالب · اسم الطالب */}
      <button
        type="button"
        onClick={() => { setRegOpen(true); setTimeout(() => searchRef.current?.focus(), 80); }}
        className="w-full nk-brand-bg text-white font-extrabold rounded-2xl px-6 py-4 text-base shadow-lg flex items-center justify-center gap-2.5 active:scale-[0.99] transition"
        aria-label="تسجيل حضور طالب — بالـQR أو الكود أو الاسم"
        data-tour="rec-open-register"
      >
        <UserPlus className="w-5 h-5" />
        تسجيل الحضور
        <span className="text-[11px] font-bold opacity-85 hidden sm:inline">— بالـQR أو الكود أو الاسم</span>
      </button>

      {!online && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 text-amber-800 px-3 py-2 text-sm font-extrabold flex items-center gap-2" role="alert">
          <WifiOff className="w-4 h-4" />
          أنت غير متصل بالسيرفر — البيانات المعروضة آخر نسخة، وتسجيل الحضور/الدفع مقفول لحد رجوع الاتصال.
        </div>
      )}

      {lastDone && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 px-3 py-2 text-sm font-extrabold">
          <span className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{lastDone}</span>
          <button onClick={() => setLastDone(null)} className="text-xs underline">إخفاء</button>
        </div>
      )}

      {/* §5 صندوق اليوم — سطر واحد + زرار (بند ١) */}
      {userCan(user, "CLOSE_CASH_DAY") && <CashBoxCard />}
      {/* ============ ② الفلاتر الأكاديمية ============ */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-2 shadow-sm">
        <span className="text-xs font-extrabold text-muted-foreground px-1 flex items-center gap-1"><GraduationCap className="w-4 h-4" />فلاتر:</span>
        <select className={selectCls} value={filters.gradeId} onChange={(e) => setFilters((f) => ({ ...f, gradeId: e.target.value, subjectId: "", teacherId: "", groupId: "" }))} aria-label="الصف الدراسي">
          <option value="">كل الصفوف</option>
          {gradeOpts.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <select className={selectCls} value={filters.subjectId} onChange={(e) => setFilters((f) => ({ ...f, subjectId: e.target.value, teacherId: "", groupId: "" }))} disabled={!filters.gradeId && !filtersData} aria-label="المادة">
          <option value="">كل المواد</option>
          {subjectOpts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select className={selectCls} value={filters.teacherId} onChange={(e) => setFilters((f) => ({ ...f, teacherId: e.target.value, groupId: "" }))} aria-label="المدرس">
          <option value="">كل المدرسين</option>
          {teacherOpts.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select className={selectCls} value={filters.groupId} onChange={(e) => setFilters((f) => ({ ...f, groupId: e.target.value }))} aria-label="المجموعة">
          <option value="">كل المجموعات</option>
          {groupOpts.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        {filtersDirty && (
          <button onClick={() => setFilters({ gradeId: "", subjectId: "", teacherId: "", groupId: "" })} className="rounded-lg border px-2.5 py-1.5 text-xs font-extrabold hover:bg-muted flex items-center gap-1">
            <RotateCcw className="w-3.5 h-3.5" />مسح الفلاتر
          </button>
        )}
        <button onClick={() => void loadCards()} className="mr-auto rounded-lg border px-2.5 py-1.5 text-xs font-extrabold hover:bg-muted flex items-center gap-1" aria-label="تحديث">
          <RefreshCcw className={cn("w-3.5 h-3.5", loadingCards && "animate-spin")} />تحديث
        </button>
      </div>

      {/* ============ ③ كروت الحصص (عدد ديناميكي) ============ */}
      {loadingCards ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-72 rounded-2xl border bg-muted/40 animate-pulse" />)}
        </div>
      ) : cardErrors._global ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 text-rose-800 p-4 font-extrabold flex items-center gap-2">
          <AlertTriangle className="w-5 h-5" />{cardErrors._global}
          <button onClick={() => void loadCards()} className="underline mr-auto">إعادة المحاولة</button>
        </div>
      ) : cards.length === 0 ? (
        <div className="rounded-2xl border bg-card p-8 text-center text-muted-foreground font-bold">
          مفيش حصص مطابقة النهاردة — غيّر الفلاتر أو اتأكد من جدول اليوم.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 items-start">
          {cards.map((c) => (
            <LessonCard
              key={c.id}
              card={c}
              user={user}
              busy={busy}
              withBusy={withBusy}
              features={features}
              selected={selectedId === c.id}
              onCardClick={() => onCardClick(c)}
              onAttend={doAttend}
              onRefreshCard={refreshCard}
              onOpenSession={async () => {
                await withBusy(`open:${c.id}`, async () => {
                  try {
                    await api<{ session: { id: string } }>("/api/sessions", { method: "POST", body: { scheduleId: c.scheduleSlotId ?? c.id } });
                    toast.success("اتفتحت الحصة ✅");
                    await loadCards(true);
                  } catch { /* توست الخطأ */ }
                });
              }}
              onCardScopedSearch={() => {
                // البحث من جوه الكارت: يستهدف الحصة دي صراحةً (سيناريو C/D)
                if (!c.sessionId) return;
                setScopedTarget({ sessionId: c.sessionId, label: `${c.subject} — ${c.groupName}` });
                searchRef.current?.focus();
                setScannerOpen(true);
              }}
              onAppendRows={(rows, hasMore, page) => {
                setCards((prev) => prev.map((x) => (x.id === c.id ? { ...x, roster: [...x.roster, ...rows], hasMore, rosterPage: page } : x)));
              }}
            />
          ))}
        </div>
      )}

      {/* ============ ③ب الجلسات الخاصة — جنب الحصص في نفس الشاشة (2026-12) ============ */}
      <PrivateSessionsStrip sessions={privateSessions} onChanged={() => void loadCards(true)} />

      {/* ============ شاشة «تسجيل الحضور» — ٣ طرق والمدفوعات تحت كل طالب (بند ٣٠) ============ */}
      {regOpen && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/55 p-0 sm:p-4" onClick={() => setRegOpen(false)}>
          <div
            className="w-full sm:max-w-2xl h-full sm:h-auto sm:max-h-[92vh] rounded-none sm:rounded-2xl border bg-card shadow-xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="شاشة تسجيل الحضور"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border shrink-0">
              <h2 className="font-extrabold text-base flex items-center gap-2 m-0">
                <UserPlus className="w-4.5 h-4.5 nk-brand-text" /> تسجيل الحضور
              </h2>
              <button onClick={() => setRegOpen(false)} className="rounded-full hover:bg-muted p-1.5" aria-label="قفل شاشة تسجيل الحضور">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 space-y-3 overflow-y-auto nk-scroll flex-1">
              {/* الطرق التلاتة — كل طريقة بتوجه نفس البحث الواحد */}
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="طرق تسجيل الحضور">
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="rounded-xl border-2 border-border bg-card px-2 py-3 font-extrabold text-xs flex flex-col items-center gap-1.5 hover:bg-muted transition active:scale-[0.98]"
                  aria-label="طريقة مسح كود الطالب بالكاميرا"
                >
                  <Camera className="w-5 h-5 nk-brand-text" />
                  <span className="leading-tight">مسح QR</span>
                  <span className="text-[10px] font-bold text-muted-foreground leading-tight">كاميرا كود الطالب</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setRegMethod("code"); setTimeout(() => searchRef.current?.focus(), 40); }}
                  className={cn("rounded-xl border-2 px-2 py-3 font-extrabold text-xs flex flex-col items-center gap-1.5 transition active:scale-[0.98]",
                    regMethod === "code" ? "nk-brand-bg text-white border-transparent shadow" : "border-border bg-card hover:bg-muted")}
                  aria-pressed={regMethod === "code"}
                  aria-label="طريقة كتابة كود الطالب"
                >
                  <Banknote className={cn("w-5 h-5", regMethod === "code" ? "text-white" : "nk-brand-text")} />
                  <span className="leading-tight">كود الطالب</span>
                  <span className={cn("text-[10px] font-bold leading-tight", regMethod === "code" ? "text-white/80" : "text-muted-foreground")}>٥ أرقام — مثال 12345</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setRegMethod("name"); setTimeout(() => searchRef.current?.focus(), 40); }}
                  className={cn("rounded-xl border-2 px-2 py-3 font-extrabold text-xs flex flex-col items-center gap-1.5 transition active:scale-[0.98]",
                    regMethod === "name" ? "nk-brand-bg text-white border-transparent shadow" : "border-border bg-card hover:bg-muted")}
                  aria-pressed={regMethod === "name"}
                  aria-label="طريقة كتابة اسم الطالب"
                >
                  <Search className={cn("w-5 h-5", regMethod === "name" ? "text-white" : "nk-brand-text")} />
                  <span className="leading-tight">اسم الطالب</span>
                  <span className={cn("text-[10px] font-bold leading-tight", regMethod === "name" ? "text-white/80" : "text-muted-foreground")}>أو رقم موبايله</span>
                </button>
              </div>

              {/* خانة الكود/الاسم — نفس البحث الواحد، الطريقة بتحدد اللابل والكيبورد */}
              <form className="relative" onSubmit={(e) => { e.preventDefault(); void runSearch(searchQ); }}>
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground pointer-events-none" />
                <input
                  ref={searchRef}
                  data-tour="rec-search"
                  className="w-full h-13 rounded-2xl border-2 border-input bg-card pr-10 pl-24 py-3.5 text-base font-bold shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus:border-[color:var(--c-primary)]"
                  placeholder={regMethod === "code" ? "اكتب كود الطالب (٥ أرقام)…" : "اكتب اسم الطالب أو رقم موبايله…"}
                  inputMode={regMethod === "code" ? "numeric" : "text"}
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  aria-label={regMethod === "code" ? "كود الطالب" : "اسم الطالب أو رقم موبايله"}
                />
                {searching && <Loader2 className="absolute left-20 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-muted-foreground" />}
                {searchQ && (
                  <button type="button" onClick={clearSearch} className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full hover:bg-muted p-1.5" aria-label="مسح البحث">
                    <XCircle className="w-5 h-5 text-muted-foreground" />
                  </button>
                )}
                {/* الاقتراحات أثناء الكتابة (§10) */}
                {suggestions.length > 0 && !result && (
                  <ul className="absolute z-40 top-full mt-1 inset-x-0 rounded-2xl border bg-card shadow-lg overflow-hidden max-h-72 overflow-y-auto nk-scroll" role="listbox" aria-label="اقتراحات الطلاب">
                    {suggestions.map((s, i) => (
                      <li key={s.id} role="option" aria-selected={false}>
                        <button
                          type="button"
                          onClick={() => { setSuggestions([]); void runSearch("", { studentId: s.id }); }}
                          className={cn("w-full text-right px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-muted", i === 0 && "bg-muted/40")}
                        >
                          <span className="text-sm font-extrabold truncate">{s.name}</span>
                          <span className="text-[11px] font-bold text-muted-foreground whitespace-nowrap">كود {s.code}{s.grade ? ` · ${s.grade}` : ""}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </form>

              <p className="text-[11px] font-bold text-muted-foreground px-1 m-0">
                الطالب مش موجود؟ <button type="button" onClick={() => { setQuickFlowTarget(null); setQuickFlowOpen(true); }} className="nk-brand-text underline font-extrabold">بداية التسجيل السريع</button> — وبيسجل حضوره بعد كده من نفس الشاشة.
              </p>

              {scopedTarget && (
                <div className="flex items-center justify-between rounded-xl border border-sky-200 bg-sky-50 text-sky-800 px-3 py-2 text-xs font-extrabold">
                  <span className="flex items-center gap-1"><Zap className="w-3.5 h-3.5" />البحث والتسجيل الجايين موجّهين لحصة: {scopedTarget.label}</span>
                  <button onClick={() => setScopedTarget(null)} className="underline">إلغاء التوجيه</button>
                </div>
              )}

              {/* نتيجة البحث — والمدفوعات ظاهرة تحت اسم الطالب قبل التسجيل */}
              {result && (
                <SearchResultPanel
                  result={result}
                  user={user}
                  busy={busy}
                  features={features}
                  chosenStatus={chosenStatus}
                  setChosenStatus={setChosenStatus}
                  payDraft={payDraft}
                  setPayDraft={setPayDraft}
                  payFromDraft={payFromDraft}
                  onAttend={doAttend}
                  onPickStudent={(sid) => void runSearch("", { studentId: sid })}
                  onBalanceChanged={() => { if (searchQ.trim().length >= 2) void runSearch(searchQ); }}
                  onOpenQuickRegister={(preset, target) => {
                    // من غير تحديد صريح: ناخد الاسم المكتوب والهدف الموجّه من آخر مسح كارت
                    setQuickReg({
                      preset: preset ?? (searchQ.trim() && !/^\d{5}$/.test(searchQ.trim()) && searchQ.trim().length >= 5 ? { name: searchQ.trim() } : preset),
                      target: target ?? (scopedTarget ? { sessionId: scopedTarget.sessionId, label: scopedTarget.label } : undefined),
                    });
                  }}
                  onOpenMulti={(r) => { setMultiChecked(new Set()); setMultiOpen(r); }}
                  onEnrollConfirm={(r) => setNotEnrolled(r)}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============ ④ الماسح ============ */}
      <Dialog open={scannerOpen} onOpenChange={setScannerOpen}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Camera className="w-5 h-5 nk-brand-text" />امسح كارت الطالب</DialogTitle>
          </DialogHeader>
          {scopedTarget && (
            <p className="text-xs font-extrabold rounded-xl px-3 py-2 border border-emerald-200 bg-emerald-50 text-emerald-800 text-center">
              المسح موجّه لحصة: {scopedTarget.label} — أي طالب جديد هيتسجل هنا ويحضر فورًا.
            </p>
          )}
          <QrCameraScanner
            active={scannerOpen}
            onScan={(text) => {
              setScannerOpen(false);
              setSearchQ(text);
              if (scopedTarget) void runSessionScoped(text, scopedTarget.sessionId);
              else void runSearch(text);
            }}
          />
          <p className="text-xs text-muted-foreground font-bold text-center">
            الكاميرا بتشتغل بعد إذنك — ولو مرفوضة، البحث اليدوي فوق شغال عادي.
          </p>
        </DialogContent>
      </Dialog>

      {/* حوار الاختيار بين حصص متعددة (سيناريو B + التداخل) */}
      <Dialog open={!!multiOpen} onOpenChange={(o) => !o && setMultiOpen(null)}>
        <DialogContent className="max-w-lg" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Users className="w-5 h-5 nk-brand-text" />الطالب مسجل في أكتر من حصة</DialogTitle>
          </DialogHeader>
          <p className="text-sm font-bold text-muted-foreground">اختار الحصة المقصودة — ولو محتاج تسجيله في أكتر من حصة، فعّل أكتر من اختيار.</p>
          <div className="space-y-2 max-h-[50vh] overflow-y-auto nk-scroll">
            {(multiOpen?.options ?? []).filter((o) => !o.alreadyAttended).map((o) => {
              const on = multiChecked.has(o.id);
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setMultiChecked((s) => { const n = new Set(s); if (n.has(o.id)) n.delete(o.id); else n.add(o.id); return n; })}
                  className={cn("w-full text-right rounded-xl border-2 p-3 transition", on ? "border-[color:var(--c-primary)] bg-muted/60" : "border-border hover:bg-muted/40")}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-sm">{o.subject} — {o.groupName}</span>
                    <span className={cn("w-5 h-5 rounded-md border-2 flex items-center justify-center", on ? "nk-brand-bg border-transparent text-white" : "border-input")}>
                      {on && <CheckCircle2 className="w-4 h-4" />}
                    </span>
                  </div>
                  <div className="text-xs font-bold text-muted-foreground mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span className="flex items-center gap-1"><BookOpen className="w-3 h-3" />{o.grade}</span>
                    <span className="flex items-center gap-1"><UserPlus className="w-3 h-3" />{o.teacher ?? "—"}</span>
                    <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatTimeRange12(o.startTime, o.endTime)}</span>
                    {o.room && <span className="flex items-center gap-1"><DoorOpen className="w-3 h-3" />{o.room}</span>}
                  </div>
                  {o.overlap.length > 0 && (
                    <div className="mt-1 text-[11px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 inline-flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />متداخلة زمنيًا مع حصة تانية — التسجيل في الاتنين لازم اختيار صريح
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            <button
              disabled={multiChecked.size === 0 || busy.has("multi")}
              onClick={() => {
                const r = multiOpen!;
                const targets = (r.options ?? []).filter((o) => multiChecked.has(o.id)).flatMap(targetsOf);
                const studentId = r.student!.id;
                setMultiOpen(null);
                void doAttend({ key: "multi", studentId, targets, status: chosenStatus });
              }}
              className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {busy.has("multi") ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {multiChecked.size > 1 ? `تسجيل حضور في ${multiChecked.size} حصص (صريح)` : "تسجيل الحضور"}
            </button>
            <button onClick={() => setMultiOpen(null)} className="rounded-xl border px-4 font-extrabold text-sm hover:bg-muted">إلغاء</button>
          </div>
        </DialogContent>
      </Dialog>

      {/* سيناريو C + الزائر (§9): موجود لكن مش مسجل في المجموعة */}
      <Dialog open={!!notEnrolled} onOpenChange={(o) => !o && setNotEnrolled(null)}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><AlertTriangle className="w-5 h-5 text-amber-500" />الطالب مش مسجل في المجموعة دي</DialogTitle>
          </DialogHeader>
          <p className="text-sm font-bold">
            «{notEnrolled?.student?.name}» مسجل في النظام لكنه مش مسجل في مجموعة «{notEnrolled?.option?.groupName}».
          </p>
          <p className="text-xs font-bold text-muted-foreground">
            العملية ذرّية: التسجيل والحضور بيتسجلوا سوا — ولو فشل حاجة مفيش أثر ناقص.
            {features?.walkin === false && " حضور الزائر مقفول من إعدادات المركز — إضافة المجموعة هي الطريق الوحيد."}
            {features?.walkin && !features.walkinCharge && " سياسة المركز: الزائر بدون تحميل."}
            {features?.walkin && features.walkinCharge && " الزائر بيتحمل سعر الحصة حسب سياسة المركز (مش معفى تلقائيًا)."}
          </p>
          {features?.canRecordPayment && features.canSeeAmounts && notEnrolled?.option && (
            <PaySplitRow
              pricePi={notEnrolled.option.price}
              balancePi={null}
              features={features}
              value={payDraft}
              onChange={setPayDraft}
            />
          )}
          <div className="flex flex-col gap-2">
            {features?.walkin && (features.walkinMode === "ASK" || features.walkinMode === "ONCE") && (
              <button
                disabled={busy.has("walkin") || !online}
                onClick={() => {
                  const r = notEnrolled!;
                  const o = r.option!;
                  setNotEnrolled(null);
                  void doAttend({ key: "walkin", studentId: r.student!.id, targets: targetsOf(o), status: chosenStatus, walkin: true, walkinMode: "ONCE", pay: payFromDraft(null) });
                }}
                className="w-full rounded-xl border-2 border-amber-300 bg-amber-50 text-amber-800 font-extrabold rounded-xl px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {busy.has("walkin") ? <Loader2 className="w-4 h-4 animate-spin" /> : <Footprints className="w-4 h-4" />}
                حضور زائر — مرة واحدة بس (بدون إضافة للمجموعة)
              </button>
            )}
            {features?.walkin && (features.walkinMode === "ASK" || features.walkinMode === "PERMANENT") && (
              <button
                disabled={busy.has("enroll") || !online}
                onClick={() => {
                  const r = notEnrolled!;
                  const o = r.option!;
                  setNotEnrolled(null);
                  void doAttend({ key: "enroll", studentId: r.student!.id, targets: targetsOf(o), status: chosenStatus, walkin: true, walkinMode: "PERMANENT", pay: payFromDraft(null) });
                }}
                className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {busy.has("enroll") ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                إضافة للمجموعة دائمًا + تسجيل الحضور
              </button>
            )}
            {!features?.walkin && (
              <button
                disabled={busy.has("enroll") || !online}
                onClick={() => {
                  const r = notEnrolled!;
                  const o = r.option!;
                  setNotEnrolled(null);
                  void doAttend({ key: "enroll", studentId: r.student!.id, targets: targetsOf(o), status: chosenStatus, enroll: true, pay: payFromDraft(null) });
                }}
                className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {busy.has("enroll") ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                إضافة للمجموعة + تسجيل الحضور
              </button>
            )}
            <button onClick={() => setNotEnrolled(null)} className="rounded-xl border px-4 font-extrabold text-sm hover:bg-muted">إلغاء</button>
          </div>
        </DialogContent>
      </Dialog>

      {/* سيناريو D: تسجيل طالب جديد سريع */}
      {quickReg && (
        <QuickRegisterDialog
          preset={quickReg.preset}
          target={quickReg.target}
          canWallet={user.role === "MANAGER"}
          onClose={() => { setQuickReg(null); setScopedTarget(null); }}
          onCreated={(st) => quickRegisterFor(st, !!quickReg.target)}
          onDuplicate={(existing) => {
            setQuickReg(null);
            setScopedTarget(null);
            toast.info(`الطالب مسجل خلاص: ${existing.name} (كود ${existing.code}) — بحثنا بيه`);
            void runSearch("", { studentId: existing.id });
          }}
        />
      )}

      {/* «بداية التسجيل» — الوضع المبسط لأي حد يستخدمه: اسم → داخل فين → دفع كام → الباقي فين */}
      <ReceptionQuickFlow
        open={quickFlowOpen}
        onClose={() => { setQuickFlowOpen(false); setQuickFlowTarget(null); }}
        user={user}
        features={features}
        targetCard={quickFlowTarget}
        onConsumeTargetCard={() => setQuickFlowTarget(null)}
        onAfterAttend={(sids) => { for (const sid of sids) void refreshCard(sid); }}
        onOpenQuickRegister={(name) => setQuickReg(name ? { preset: { name } } : null)}
      />

      {/* تفاصيل الحصة (§6) — بتتفتح بنقرة ثانية متعمدة أو زر «فتح الحصة» */}
      {drawerCard && (
        <SessionDrawer
          card={drawerCard}
          user={user}
          busy={busy}
          features={features}
          withBusy={withBusy}
          onAttend={doAttend}
          onClose={() => setDrawerCard(null)}
          onRefreshCard={refreshCard}
        />
      )}

      {/* مساعد الاختصارات (§11) */}
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Keyboard className="w-5 h-5 nk-brand-text" />اختصارات شاشة الاستقبال</DialogTitle>
          </DialogHeader>
          <ul className="text-sm font-bold space-y-2">
            <li className="flex justify-between gap-2"><span>التركيز على البحث</span><kbd className="rounded-lg border px-2 py-0.5 font-black">/</kbd></li>
            <li className="flex justify-between gap-2"><span>فتح الماسح بالكاميرا</span><kbd className="rounded-lg border px-2 py-0.5 font-black">C</kbd></li>
            <li className="flex justify-between gap-2"><span>تحديث حصص اليوم</span><kbd className="rounded-lg border px-2 py-0.5 font-black">R</kbd></li>
            <li className="flex justify-between gap-2"><span>تأكيد البحث / التسجيل</span><kbd className="rounded-lg border px-2 py-0.5 font-black">Enter</kbd></li>
            <li className="flex justify-between gap-2"><span>قفل الحوار / مسح التحديد</span><kbd className="rounded-lg border px-2 py-0.5 font-black">Esc</kbd></li>
            <li className="flex justify-between gap-2"><span>المساعد ده</span><kbd className="rounded-lg border px-2 py-0.5 font-black">?</kbd></li>
          </ul>
          <p className="text-xs font-bold text-muted-foreground">مفيش أي عمل مالية مربوطة باختصار — الاعتماد والتحصيل بضغطات مؤكدة بس.</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ============================ نتيجة البحث ============================ */

function SearchResultPanel(props: {
  result: SearchResult;
  user: SessionUser;
  busy: Set<string>;
  features: Features | null;
  chosenStatus: ReceptionStatus;
  setChosenStatus: (s: ReceptionStatus) => void;
  payDraft: PayDraft;
  setPayDraft: (v: PayDraft) => void;
  payFromDraft: (balancePi: number | null, capPi?: number | null) => { amount: number; wallet: number } | undefined;
  onAttend: (opts: { key: string; studentId: string; targets: ({ sessionId: string } | { scheduleSlotId: string } | { groupId: string })[]; status: ReceptionStatus; enroll?: boolean; pay?: { amount: number; wallet: number } | undefined; payMode?: "AUTO_CASH" | "WALLET" | "NONE" }) => void;
  onPickStudent: (studentId: string) => void;
  onOpenQuickRegister: (preset?: { name?: string; gradeId?: string; groupId?: string }, target?: { sessionId?: string; scheduleSlotId?: string; label?: string }) => void;
  onOpenMulti: (r: SearchResult) => void;
  onEnrollConfirm: (r: SearchResult) => void;
  /** إعادة تشغيل البحث بعد أي عملية محفظة — عشان شريحة الرصيد تتحدث */
  onBalanceChanged: () => void;
}) {
  const { result: r, user, busy, features, chosenStatus, setChosenStatus, payDraft, setPayDraft, payFromDraft, onAttend, onPickStudent, onOpenQuickRegister, onOpenMulti, onEnrollConfirm, onBalanceChanged } = props;
  // زرار محفظة C جنب اسم الطالب (§3) — hooks فوق قبل أي return شرطي
  const [walletOpen, setWalletOpen] = useState(false);

  if (r.kind === "AMBIGUOUS") {
    return (
      <div className="rounded-2xl border bg-card p-3 shadow-sm space-y-2">
        <p className="text-sm font-extrabold">{r.message}</p>
        <div className="flex flex-wrap gap-2">
          {(r.students ?? []).map((s) => (
            <button key={s.id} onClick={() => onPickStudent(s.id)} className="rounded-xl border-2 px-3 py-2 text-sm font-extrabold hover:bg-muted text-right">
              {s.name} <span className="text-muted-foreground text-xs">كود {s.code}{s.grade ? ` · ${s.grade}` : ""}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (r.kind === "NEW") {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 shadow-sm flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm font-extrabold text-amber-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />{r.message}
        </p>
        {r.canRegister ? (
          <button onClick={() => onOpenQuickRegister()} className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm flex items-center gap-2">
            <UserPlus className="w-4 h-4" />تسجيل طالب جديد
          </button>
        ) : (
          <span className="text-xs font-bold text-amber-700">مش عندك صلاحية تسجيل طلاب — كلّم المدير.</span>
        )}
      </div>
    );
  }

  if (!r.student) return null;

  const option = r.option;
  // مجموعات الطالب النشطة اللي ملهاش حصة النهاردة (ولا حصة مفتوحة) → أهداف groupId:
  // الكاشير يقدر يحضّره في حصة استثنائية بتتفتح على طول (حتى لو مش يوم مجموعته)
  const seenGroupIds = new Set([...(r.options ?? []), ...(option ? [option] : [])].map((o) => o.groupId));
  const adhocRegs = (r.registrations ?? []).filter((g) => !seenGroupIds.has(g.groupId));
  // مدفوعات الطالب قبل التسجيل (بند ٣٠): عليه كام + دفع إيه النهاردة — القرار قبل التسجيل
  const duePi = r.balance != null ? Math.max(-r.balance, 0) : null;
  const paidTodaySum = (r.paidToday ?? []).reduce((a, p) => a + p.amount, 0);
  const METHOD_AR: Record<string, string> = { CASH: "كاش", VODAFONE: "فودافون", INSTAPAY: "انستاباي", WALLET: "محفظة" };
  return (
    <div className="rounded-2xl border bg-card p-3 shadow-sm space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-extrabold">{r.student.name}</span>
        <span className="text-xs font-bold text-muted-foreground">كود داخلي {r.student.code}</span>
        {/* بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي + أنهي كود اتطابق */}
        {r.student.externalCode && <span className="text-xs font-bold text-muted-foreground">· كود خارجي <span className="nk-num" dir="ltr">{r.student.externalCode}</span></span>}
        {r.matchedCode === "خارجي" && (
          <span className="text-[10px] font-extrabold rounded-full px-2 py-0.5 bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/40 dark:border-sky-800/60 dark:text-sky-300">اتطابق بالكود الخارجي</span>
        )}
        {r.student.gradeName && <span className="text-xs font-bold text-muted-foreground">· {r.student.gradeName}</span>}
        {r.balance !== null && r.balance !== undefined && (
          <span className={cn("text-xs font-extrabold rounded-full px-2 py-0.5", r.balance < 0 ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700")}>
            الرصيد: {fmtEGP(r.balance)}
          </span>
        )}
        {/* بنود المالك 28/12 (بند ٥): زرار المحفظة للمدير بس — الشاشة كلها مقفولة لغيره */}
        {user.role === "MANAGER" && (
          <button onClick={() => setWalletOpen(true)}
            title="محفظة C — سداد من المحفظة / شحن / صرف / تسوية"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2 py-1 text-xs font-extrabold hover:bg-muted transition active:scale-[0.97]">
            <WalletIcon className="w-3.5 h-3.5" /> محفظة
          </button>
        )}
      </div>

      {/* مدفوعاته — ظاهرة قبل التسجيل (بند ٣٠): عليه كام / دفع إيه النهاردة */}
      {(duePi != null || (r.paidToday ?? []).length > 0) && (
        <div className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs font-bold space-y-1">
          {duePi != null && (
            <p className={cn("m-0 flex items-center gap-1.5", duePi > 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>
              {duePi > 0 ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
              <b>عليه كام:</b> {duePi > 0 ? `${fmtEGP(duePi)} — لازم يسلّم قبل أو مع التسجيل` : "مفيش عليه مطالبات — رصيده سليم"}
            </p>
          )}
          {(r.paidToday ?? []).length > 0 && (
            <p className="m-0 flex items-start gap-1.5 text-foreground">
              <Banknote className="w-3.5 h-3.5 shrink-0 mt-0.5 nk-brand-text" />
              <span>
                <b>دفع النهاردة:</b> {fmtEGP(paidTodaySum)} —{" "}
                {(r.paidToday ?? []).map((p, i) => (
                  <span key={i} className="whitespace-nowrap">{fmtEGP(p.amount)} {p.method ? METHOD_AR[p.method] ?? p.method : ""}{i < (r.paidToday ?? []).length - 1 ? " · " : ""}</span>
                ))}
              </span>
            </p>
          )}
        </div>
      )}

      <WalletDialog
        open={walletOpen}
        onOpenChange={setWalletOpen}
        studentId={r.student.id}
        studentName={r.student.name}
        lessonPricePi={option && !option.alreadyAttended ? option.price : null}
        lessonLabel={option?.subject ?? null}
        lessonPayBusy={busy.has("wallet-lesson")}
        canSettle={user.role === "MANAGER"}
        canAdd={user.role === "MANAGER"}
        onBalanceChanged={onBalanceChanged}
        onLessonPayFromWallet={async () => {
          if (!option) return;
          await Promise.resolve(onAttend({
            key: "wallet-lesson",
            studentId: r.student!.id,
            targets: [option.sessionId ? { sessionId: option.sessionId } : { scheduleSlotId: option.scheduleSlotId! }],
            status: chosenStatus,
            payMode: "WALLET",
          }));
          setWalletOpen(false);
          onBalanceChanged();
        }}
      />

      {r.kind === "UNIQUE" && option && (
        <div className="space-y-2">
          <OptionLine o={option} />
          <StatusPicker chosen={chosenStatus} setChosen={setChosenStatus} />
          {features?.canRecordPayment && features.canSeeAmounts && features.quickPay && !option.alreadyAttended && (
            <PaySplitRow pricePi={option.price} balancePi={r.balance ?? null} features={features} value={payDraft} onChange={setPayDraft} />
          )}
          <div className="flex flex-wrap items-center gap-2">
            {!option.alreadyAttended && payFromDraft(r.balance ?? null) && (
              <button
                disabled={busy.has("unique")}
                onClick={() => onAttend({ key: "unique", studentId: r.student!.id, targets: [option.sessionId ? { sessionId: option.sessionId } : { scheduleSlotId: option.scheduleSlotId! }], status: chosenStatus, pay: payFromDraft(r.balance ?? null) })}
                className="nk-brand-bg text-white font-extrabold rounded-xl px-5 py-3 shadow active:scale-[0.99] disabled:opacity-60 flex items-center gap-2"
              >
                {busy.has("unique") ? <Loader2 className="w-5 h-5 animate-spin" /> : <Banknote className="w-5 h-5" />}
                حضور + دفعة مخصصة
              </button>
            )}
            {!option.alreadyAttended && !payFromDraft(r.balance ?? null) && features?.canRecordPayment && features.canSeeAmounts && (
              // §2 الافتراضي: حضور + تحصيل نقدي تلقائي بضغطة واحدة — من غير اختيار طريقة ولا تأكيد
              <button
                disabled={busy.has("unique")}
                onClick={() => onAttend({ key: "unique", studentId: r.student!.id, targets: [option.sessionId ? { sessionId: option.sessionId } : { scheduleSlotId: option.scheduleSlotId! }], status: chosenStatus, payMode: "AUTO_CASH" })}
                className="nk-brand-bg text-white font-extrabold rounded-xl px-5 py-3 shadow active:scale-[0.99] disabled:opacity-60 flex items-center gap-2"
              >
                {busy.has("unique") ? <Loader2 className="w-5 h-5 animate-spin" /> : <Banknote className="w-5 h-5" />}
                سجّل حضور + تحصيل نقدي
              </button>
            )}
            <button
              disabled={busy.has("unique")}
              onClick={() => onAttend({ key: "unique", studentId: r.student!.id, targets: [option.sessionId ? { sessionId: option.sessionId } : { scheduleSlotId: option.scheduleSlotId! }], status: chosenStatus, payMode: "NONE" })}
              className={cn("font-extrabold rounded-xl px-5 py-3 active:scale-[0.99] disabled:opacity-60 flex items-center gap-2", payFromDraft(r.balance ?? null) ? "border-2 hover:bg-muted" : "border-2 hover:bg-muted")}
            >
              {busy.has("unique") ? <Loader2 className="w-5 h-5 animate-spin" /> : <Zap className="w-5 h-5" />}
              {option.alreadyAttended ? "متسجل من قبل — عرض الحالة" : "سجّل الحضور (بدون دفعة)"}
            </button>
            {option.alreadyAttended && (
              <span className="text-xs font-extrabold text-muted-foreground flex items-center gap-1">
                <StatusBadge status={option.attendanceStatus} />
                {option.checkedOut ? "خرج بالفعل" : "الخطوة الجاية: الخروج من الكارت"}
              </span>
            )}
          </div>
        </div>
      )}

      {r.kind === "MULTIPLE" && (
        <div className="space-y-2">
          <p className="text-sm font-extrabold text-amber-700 flex items-center gap-1"><AlertTriangle className="w-4 h-4" />{r.message}</p>
          {features?.canRecordPayment && features.canSeeAmounts && features.quickPay && (r.options ?? []).some((o) => !o.alreadyAttended) && (
            <>
              <PaySplitRow pricePi={(r.options ?? []).find((o) => !o.alreadyAttended)?.price ?? 0} balancePi={r.balance ?? null} features={features} value={payDraft} onChange={setPayDraft} />
              <p className="text-[11px] font-bold text-muted-foreground">الدفعة هتتسجل مع الحصة اللي هتسجلها تحت (مبلغ واحد لحصة واحدة).</p>
            </>
          )}
          <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto nk-scroll">
            {(r.options ?? []).map((o) => (
              <div key={o.id} className={cn("rounded-xl border p-2.5 text-xs font-bold space-y-1", o.alreadyAttended ? "opacity-60" : "hover:bg-muted/50")}>
                <div className="font-extrabold text-sm">{o.subject} — {o.groupName}</div>
                <div className="text-muted-foreground">{o.teacher ?? "—"} · {formatTimeRange12(o.startTime, o.endTime)}{o.room ? ` · ${o.room}` : ""}</div>
                {o.alreadyAttended
                  ? <StatusBadge status={o.attendanceStatus} />
                  : (
                    <button
                      onClick={() => { const draft = payFromDraft(r.balance ?? null); onAttend({ key: `opt:${o.id}`, studentId: r.student!.id, targets: [o.sessionId ? { sessionId: o.sessionId } : { scheduleSlotId: o.scheduleSlotId! }], status: chosenStatus, pay: draft, payMode: draft ? undefined : features?.canRecordPayment ? "AUTO_CASH" : undefined }); }}
                      disabled={busy.has(`opt:${o.id}`)}
                      className="nk-brand-bg text-white rounded-lg px-3 py-1.5 font-extrabold disabled:opacity-60"
                    >
                      سجّل هنا
                    </button>
                  )}
              </div>
            ))}
          </div>
          <StatusPicker chosen={chosenStatus} setChosen={setChosenStatus} />
          <button
            onClick={() => onOpenMulti(r)}
            disabled={busy.has("multi")}
            className="rounded-xl border-2 px-4 py-2 text-sm font-extrabold hover:bg-muted flex items-center gap-1"
          >
            <Users className="w-4 h-4" />اختيار من حوار مفصّل (تسجيل في أكتر من حصة)
          </button>
        </div>
      )}

      {r.kind === "NOT_ENROLLED" && option && (
        <div className="space-y-2">
          <OptionLine o={option} />
          <div className="flex flex-wrap gap-2">
            {r.canRegister ? (
              <button onClick={() => onEnrollConfirm(r)} className="nk-brand-bg text-white font-extrabold rounded-xl px-5 py-3 flex items-center gap-2">
                <UserPlus className="w-5 h-5" />إضافة للمجموعة + تسجيل الحضور
              </button>
            ) : (
              <span className="text-xs font-bold text-amber-700">مش عندك صلاحية تسجيل طلاب في مجموعات — كلّم المدير.</span>
            )}
          </div>
        </div>
      )}

      {r.kind === "DONE_TODAY" && (
        <div className="space-y-1">
          <p className="text-sm font-extrabold text-emerald-700 flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />{r.message}</p>
          {(r.options ?? []).map((o) => (
            <div key={o.id} className="flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-bold">
              <span>{o.subject} — {o.groupName} · {formatTimeRange12(o.startTime, o.endTime)}</span>
              <StatusBadge status={o.attendanceStatus} />
            </div>
          ))}
        </div>
      )}

      {r.kind === "NO_GROUPS" && (
        <NoGroupsPicker
          result={r}
          canSeeAmounts={!!features?.canSeeAmounts}
          onEnrolled={() => onPickStudent(r.student!.id)}
        />
      )}

      {r.kind === "NONE_TODAY" && (
        <p className="text-sm font-extrabold text-muted-foreground flex items-center gap-1"><AlertTriangle className="w-4 h-4" />{r.message}</p>
      )}

      {/* حصص استثنائية — بتتفتح على طول بأول حضور، حتى لو المجموعة ملهاش جدول النهاردة */}
      {adhocRegs.length > 0 && features?.canStartSession && (
        <div className="space-y-1.5 rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-2.5">
          <p className="text-xs font-extrabold text-amber-800 flex items-center gap-1">
            <Zap className="w-3.5 h-3.5" />حصص استثنائية — مجموعاته من غير حصة مجدولة النهاردة (بتتفتح لحظة التسجيل)
          </p>
          <div className="flex flex-wrap gap-2">
            {adhocRegs.map((g) => (
              <button
                key={g.groupId}
                disabled={busy.has(`adhoc:${g.groupId}`)}
                onClick={() => { const draft = payFromDraft(r.balance ?? null); onAttend({ key: `adhoc:${g.groupId}`, studentId: r.student!.id, targets: [{ groupId: g.groupId }], status: chosenStatus, pay: draft, payMode: draft ? undefined : features?.canRecordPayment ? "AUTO_CASH" : undefined }); }}
                className="rounded-xl border-2 border-amber-300 bg-card px-3 py-2 text-xs font-extrabold hover:bg-muted disabled:opacity-50"
              >
                {busy.has(`adhoc:${g.groupId}`) ? <Loader2 className="w-3.5 h-3.5 inline animate-spin" /> : null}
                {g.subject} — {g.groupName} · {fmtEGP(g.price)} ج
              </button>
            ))}
          </div>
          {features?.canRecordPayment && features.canSeeAmounts && features.quickPay && (
            <PaySplitRow pricePi={adhocRegs[0]?.price ?? 0} balancePi={r.balance ?? null} features={features} value={payDraft} onChange={setPayDraft} />
          )}
        </div>
      )}
    </div>
  );
}

/* ---- «إضافة طالب لمجموعة» (طلب المالك 28/12) — الطالب مش مسجل في أي مجموعة:
   قايمة مجموعات صفه بس (أي شعبة)، كل واحدة بمواعيدها ومدرسها وقاعتها وعدد المسجلين،
   والاختيار بيلحقه فورًا في الجدول والحضور والمالية. ممنوع تظهر مجموعات صف تاني
   (والسيرفر برضه بيرفض أي إضافة بره الصف). لو مفيش مجموعات — رسالة صريحة + زرار إضافة. ---- */
function NoGroupsPicker({ result: r, canSeeAmounts, onEnrolled }: {
  result: SearchResult;
  canSeeAmounts: boolean;
  onEnrolled: () => void;
}) {
  const [enrollBusy, setEnrollBusy] = useState<string | null>(null);

  async function enrollInGroup(g: EligibleGroup) {
    if (!r.student || enrollBusy) return;
    setEnrollBusy(g.id);
    try {
      await api(`/api/students/${r.student.id}`, { method: "PATCH", body: { addGroupIds: [g.id] } });
      toast.success(`${r.student.name} اتسجل في «${g.subject} — ${g.name}» — ظهر في الجدول والحضور والمالية.`);
      onEnrolled(); // إعادة البحث — الطالب بقى مسجل والشاشة تكمل فلو الحضور عادي
    } catch { /* toast from api */ } finally {
      setEnrollBusy(null);
    }
  }

  const groups = r.eligibleGroups ?? [];
  return (
    <div className="space-y-2">
      <p className="text-sm font-extrabold text-amber-700 flex items-center gap-1"><AlertTriangle className="w-4 h-4" />{r.message}</p>
      {groups.length === 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 space-y-2">
          <p className="text-sm font-extrabold text-amber-800 m-0">
            {r.student?.gradeName
              ? `مفيش مجموعات ${r.student.gradeName}`
              : "الطالب ملوش صف مسجل"}
          </p>
          <p className="text-xs font-bold text-muted-foreground m-0">
            {r.student?.gradeName
              ? "مفيش ولا مجموعة شغالة للصف ده في السنتر — ضيف مجموعة جديدة للصف ده."
              : "حدد صف الطالب الأول من بياناته، وبعدها هتظهر مجموعات صفه هنا."}
          </p>
          {r.canManageGroups && r.student?.gradeName && (
            <button
              onClick={() => window.dispatchEvent(new CustomEvent("nk-navigate", { detail: { view: "groups" } }))}
              className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2 text-sm flex items-center gap-1.5"
            >
              <UserPlus className="w-4 h-4" /> إضافة مجموعة
            </button>
          )}
          {!r.canManageGroups && r.student?.gradeName && (
            <p className="text-[11px] font-bold text-muted-foreground m-0">إضافة المجموعات للمدير — كلّمه عشان يضيف مجموعة للصف ده.</p>
          )}
        </div>
      ) : (
        <div className="space-y-1.5 max-h-80 overflow-y-auto nk-scroll">
          {groups.map((g) => (
            <div key={g.id} className="rounded-xl border p-2.5 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold">
                <span className="font-extrabold text-sm">{g.subject} — {g.name}</span>
                {g.teacher && <span className="text-muted-foreground">{g.teacher}</span>}
                {g.room && <span className="text-muted-foreground">· {g.room}</span>}
                <span className="text-muted-foreground nk-num">· {g.enrolled}{g.capacity != null ? `/${g.capacity}` : ""} مسجل</span>
                {canSeeAmounts && <span className="text-muted-foreground nk-num">· {fmtEGP(g.price)}</span>}
              </div>
              <p className="text-[11px] font-bold text-muted-foreground m-0">
                {g.schedule.length
                  ? g.schedule.map((s) => `${DOW_AR[s.dayOfWeek] ?? ""} ${formatTimeRange12(s.startTime, s.endTime)}`).join(" · ")
                  : "بدون موعد مسجل — المواعيد بتتحدد من جدول الحصص"}
              </p>
              {r.canRegister ? (
                <button
                  disabled={enrollBusy === g.id}
                  onClick={() => void enrollInGroup(g)}
                  className="nk-brand-bg text-white rounded-lg px-3 py-1.5 text-xs font-extrabold disabled:opacity-60 flex items-center gap-1"
                >
                  {enrollBusy === g.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
                  سجّله في المجموعة دي
                </button>
              ) : (
                <p className="text-[11px] font-bold text-amber-700 m-0">مش عندك صلاحية تسجيل طلاب في مجموعات — كلّم المدير.</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function OptionLine({ o }: { o: SearchOption }) {
  return (
    <div className="rounded-xl border bg-muted/40 px-3 py-2 text-sm font-bold flex flex-wrap gap-x-4 gap-y-1 items-center">
      <span className="font-extrabold">{o.subject} — {o.groupName}</span>
      <span className="text-muted-foreground flex items-center gap-1"><UserPlus className="w-3.5 h-3.5" />{o.teacher ?? "—"}</span>
      <span className="text-muted-foreground flex items-center gap-1"><GraduationCap className="w-3.5 h-3.5" />{o.grade}</span>
      <span className="text-muted-foreground flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{formatTimeRange12(o.startTime, o.endTime)}</span>
      {o.room && <span className="text-muted-foreground flex items-center gap-1"><DoorOpen className="w-3.5 h-3.5" />{o.room}</span>}
      {o.overlap.length > 0 && (
        <span className="text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5 text-[11px] font-extrabold flex items-center gap-1">
          <AlertTriangle className="w-3 h-3" />متداخلة مع حصة تانية
        </span>
      )}
    </div>
  );
}

/* ---- صف الدفع المدموج: مبلغ واحد + «محفظة أولاً» بالرصيد + الباقي كاش — مفيش أسئلة ----
   القص النهائي بيحصل على السيرفر جوه معاملة الحضور (لو الرصيد أقل من المطلوب بيتقص
   والباقي كاش) — العرض هنا تقديري بس عشان الكاشير يعرف إيه اللي هيدفعه قبل الضغط. */
function PaySplitRow(props: {
  pricePi: number;
  balancePi: number | null;
  features: Features;
  value: PayDraft;
  onChange: (v: PayDraft) => void;
}) {
  const { pricePi, balancePi, value, onChange } = props;
  const egp = parseFloat(value.amount);
  const amountPi = Number.isFinite(egp) && egp > 0 ? Math.round(egp * 100) : pricePi;
  const balance = balancePi != null ? Math.max(balancePi, 0) : amountPi;
  const wallet = value.useWallet ? Math.min(amountPi, balance) : 0;
  const cash = amountPi - wallet;
  return (
    <div className="rounded-xl border bg-muted/30 px-3 py-2 text-xs font-bold space-y-1.5">
      <div className="flex items-center gap-1.5 flex-wrap">
        <Banknote className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        <input
          className="h-8 w-28 rounded-lg border bg-card px-2 font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder={`${(pricePi / 100).toFixed(0)} ج`}
          value={value.amount}
          onChange={(e) => onChange({ ...value, amount: e.target.value })}
          inputMode="decimal"
          aria-label="مبلغ الدفعة بالجنيه"
        />
        <button
          type="button"
          onClick={() => onChange({ ...value, useWallet: !value.useWallet })}
          disabled={balancePi != null && balancePi <= 0}
          className={cn("rounded-lg px-2.5 py-1.5 font-extrabold border disabled:opacity-50", value.useWallet ? "nk-brand-bg text-white border-transparent" : "border-input hover:bg-muted")}
          aria-pressed={value.useWallet}
        >
          {value.useWallet ? "محفظة أولاً ✅" : "محفظة أولاً"}
        </button>
        <span className="text-[11px] font-bold text-muted-foreground">
          {balancePi != null ? `رصيد المحفظة: ${fmtEGP(balancePi)}` : "الرصيد بيتحدد على السيرفر"}
        </span>
      </div>
      <div className="text-[11px] font-extrabold text-muted-foreground">
        التقسيم: {wallet > 0 ? `من المحفظة ${fmtEGP(wallet)}` : "بدون محفظة"}{cash > 0 ? ` + كاش ${fmtEGP(cash)}` : ""}
        {wallet > 0 && cash === 0 ? " — الخلاص كامل من المحفظة" : ""}
        {wallet === 0 && cash > 0 && balancePi != null && balancePi <= 0 ? " — المحفظة فاضية" : ""}
      </div>
    </div>
  );
}

function StatusPicker({ chosen, setChosen }: { chosen: ReceptionStatus; setChosen: (s: ReceptionStatus) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="حالة الحضور">
      {STATUSES.map((s) => {
        const meta = STATUS_META[s];
        const Icon = meta.icon;
        return (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={chosen === s}
            onClick={() => setChosen(s)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-extrabold flex items-center gap-1.5 transition",
              chosen === s ? cn(meta.cls, "ring-2 ring-[color:var(--c-primary)] ring-offset-1") : "border-border hover:bg-muted",
            )}
          >
            <Icon className="w-3.5 h-3.5" />{STATUS_LABEL_AR[s]}
          </button>
        );
      })}
    </div>
  );
}

/* ============================ كارت الحصة ============================ */
function LessonCard(props: {
  card: Card;
  user: SessionUser;
  busy: Set<string>;
  features: Features | null;
  selected: boolean;
  onCardClick: () => void;
  withBusy: (key: string, fn: () => Promise<void>) => Promise<void>;
  onAttend: (opts: { key: string; studentId: string; targets: ({ sessionId: string } | { scheduleSlotId: string })[]; status: ReceptionStatus; enroll?: boolean; payMode?: "AUTO_CASH" | "WALLET" | "NONE" }) => void;
  onRefreshCard: (sessionId: string) => Promise<void>;
  onOpenSession: () => Promise<void>;
  onCardScopedSearch: () => void;
  onAppendRows: (rows: RosterRow[], hasMore: boolean, page: number) => void;
}) {
  const { card: c, user, busy, features, selected, onCardClick, withBusy, onAttend, onRefreshCard, onOpenSession, onAppendRows } = props;
  const online = useOnlineStatus();
  const [chosen, setChosen] = useState<Record<string, ReceptionStatus>>({});
  const [walletRow, setWalletRow] = useState<RosterRow | null>(null);
  // بنود المالك 28/12 (الجزء التاني بند ٧-٢): استرداد وخرج من الحصة — حالة الكومبوننت
  const [refundExit, setRefundExit] = useState<{ attId: string; sessionId: string; studentId: string; studentName: string; charged: number } | null>(null);
  const [refundExitReason, setRefundExitReason] = useState("");
  const [refundExitBusy, setRefundExitBusy] = useState(false);
  async function submitRefundExit() {
    if (!refundExit) return;
    if (refundExitReason.trim().length < 3) { toast.error("اكتب سبب الاسترداد (3 حروف على الأقل) — التدقيق محتاجه."); return; }
    setRefundExitBusy(true);
    try {
      const res = await api<{ refund?: { amount?: number }; ok?: boolean }>("/api/refunds/session-exit", {
        method: "POST",
        body: {
          attendanceId: refundExit.attId, sessionId: refundExit.sessionId, studentId: refundExit.studentId,
          reason: `استرداد وخرج — ${refundExitReason}`,
        },
      });
      toast.success(`اتسجل استرداد ${((res.refund?.amount ?? refundExit.charged) / 100).toLocaleString("en-EG")} ج وخروج الطالب — إيراد الحصة بينقص بنفس اللحظة.`);
      setRefundExit(null); setRefundExitReason("");
      void onRefreshCard(refundExit.sessionId);
    } catch { /* toast */ } finally { setRefundExitBusy(false); }
  }
  const phaseMeta = phaseMetaFor(c);

  async function markRow(row: RosterRow, status: ReceptionStatus) {
    if (!c.sessionId) return;
    // §9 حضور = دفع كاش تلقائي: التحميل والتحصيل في نفس المعاملة الذرية — الطالب يطلع مدفوع على طول.
    // للموظف من غير صلاحية مالية (أو الحالات غير الحاضرة) — حضور عادي زي ما هو.
    await onAttend({
      key: `row:${c.sessionId}:${row.studentId}`, studentId: row.studentId,
      targets: [{ sessionId: c.sessionId! }], status,
      payMode: status === "PRESENT" && features?.canRecordPayment ? "AUTO_CASH" : undefined,
    });
  }

  async function checkout(row: RosterRow, undo: boolean) {
    if (!c.sessionId || !row.attendanceId) return;
    await withBusy(`out:${row.attendanceId}`, async () => {
      try {
        await api("/api/attendance/checkout", { method: "POST", body: { sessionId: c.sessionId, attendanceId: row.attendanceId, action: undo ? "undo" : "check-out" } });
        await onRefreshCard(c.sessionId!);
      } catch { /* توست */ }
    });
  }

  async function loadMore() {
    if (!c.sessionId) return;
    await withBusy(`more:${c.id}`, async () => {
      try {
        const res = await api<{ cards: Card[] }>(`/api/reception/sessions?sessionId=${c.sessionId}&date=${todayStr()}&rosterPage=${c.rosterPage + 1}&rosterPageSize=${c.rosterPageSize}`, { silent: true });
        const nc = res.cards[0];
        if (nc) onAppendRows(nc.roster, nc.hasMore, nc.rosterPage);
      } catch { /* توست */ }
    });
  }

  return (
    <div
      onClick={(e) => {
        // النقر جوه أزرار الحضور/القوائم مش بيفتح التفاصيل — الفتح مقصود بس (§5)
        if ((e.target as HTMLElement).closest("button")) return;
        onCardClick();
      }}
      className={cn(
        "rounded-2xl border bg-card shadow-sm overflow-hidden flex flex-col cursor-pointer transition",
        c.live && "ring-2 ring-emerald-400",
        selected && "ring-2 ring-[color:var(--c-primary)] border-[color:var(--c-primary)]",
      )}
      title={selected ? "اضغط تاني لفتح تفاصيل الحصة" : "اضغط لتحديد الحصة — نقرة تانية تفتح التفاصيل"}
    >
      {/* الترويسة */}
      <div className="p-3 pb-2 border-b bg-muted/30 space-y-1.5">
        {/* flex-wrap + break-words — على ٣٩٠ كان العنوان بيتقطع من أوله («كيمياء — ج2» بتطلع «ياء — 2»)
            والحرف بتاع المجموعة (ج/ب/ح) هو اللي الاستقبال بيفرق بيه بين حصتين نفس المادة (بند ٧-٣) */}
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <span className="font-extrabold text-sm leading-tight min-w-0 break-words">{c.subject} — {c.groupName}</span>
          <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-extrabold border whitespace-nowrap shrink-0", phaseMeta?.cls ?? "bg-muted text-muted-foreground")}>
            {phaseMeta?.label ?? c.status}
          </span>
        </div>
        <div className="text-[11px] font-bold text-muted-foreground flex flex-wrap gap-x-2.5 gap-y-0.5">
          <span className="flex items-center gap-1"><UserPlus className="w-3 h-3" />{c.teacher ?? "—"}</span>
          <span className="flex items-center gap-1"><GraduationCap className="w-3 h-3" />{c.grade}</span>
          <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatTimeRange12(c.startTime, c.endTime)}</span>
          {c.room && <span className="flex items-center gap-1"><DoorOpen className="w-3 h-3" />{c.room}</span>}
          <span className="flex items-center gap-1">{fmtEGP(c.price)}</span>
        </div>
        {c.firstAttendanceAt && (
          <div className="text-[10px] font-extrabold text-emerald-700 flex items-center gap-1">
            <Zap className="w-3 h-3" />أول حضور فعلًا: {fmtTimeISO(c.firstAttendanceAt)}
          </div>
        )}
        {c.overlap.length > 0 && (
          <div className="text-[10px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5 inline-flex items-center gap-1">
            <AlertTriangle className="w-3 h-3" />
            {c.conflictKind === "TEACHER"
              ? `تعارض مدرس — ${c.teacher ?? "نفس المدرس"} مع ${c.overlap.length} ${c.overlap.length === 1 ? "حصة" : "حصص"} بنفس الوقت`
              : c.conflictKind === "ROOM"
                ? `تعارض قاعة — ${c.room ?? ""} مع ${c.overlap.length} ${c.overlap.length === 1 ? "حصة" : "حصص"} بنفس الوقت`
                : `تعارض قاعة ومدرس مع ${c.overlap.length} ${c.overlap.length === 1 ? "حصة" : "حصص"} بنفس الوقت`}
          </div>
        )}
        {selected && (
          <div className="text-[10px] font-extrabold text-[color:var(--c-primary)] bg-muted rounded-lg px-2 py-1 inline-flex items-center gap-1">
            محددة — اضغط تاني لفتح التفاصيل أو استخدم زر «فتح الحصة»
          </div>
        )}
      </div>

      {/* الإحصائيات + الدفع */}
      <div className="grid grid-cols-3 gap-1 p-2 border-b">
        <Stat label="مسجلين" value={c.stats.total} meta={STATUS_META.UNMARKED} />
        <Stat label="حاضر" value={c.stats.present} meta={STATUS_META.PRESENT} />
        <Stat label="لم يُسجل" value={c.stats.unmarked} meta={STATUS_META.UNMARKED} strong={c.stats.unmarked > 0} />
        <Stat label="بعذر" value={c.stats.excused} meta={STATUS_META.EXCUSED} />
        <Stat label="غائب" value={c.stats.absent} meta={STATUS_META.ABSENT} />
        <Stat
          label="مدفوع"
          value={c.payCounts ? c.payCounts.paid : 0}
          meta={{ icon: CircleDollarSign, cls: "bg-emerald-50 text-emerald-700 border-emerald-200" }}
          strong={(c.payCounts?.unpaid ?? 0) > 0}
        />
      </div>

      {/* الكشف */}
      <div className="flex-1 overflow-y-auto nk-scroll max-h-[420px]">
        {c.kind === "SLOT" ? (
          <div className="p-4 text-center space-y-3">
            <p className="text-xs font-bold text-muted-foreground">
              {c.phase === "AVAILABLE"
                ? "الحصة متاحة للحضور — أول تسجيل هيفتحها لوحدها."
                : c.phase === "PAST"
                  ? "عدّى وقت الحصة ولم تُفتح — تقدر تفتحها يدويًا للتسجيل."
                  : "الحصة قادمة — نافذة الحضور هتفتح قبل بدايتها."}
            </p>
            <button
              onClick={(e) => { e.stopPropagation(); void onOpenSession(); }}
              disabled={busy.has(`open:${c.id}`)}
              className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm disabled:opacity-60 flex items-center gap-2 mx-auto"
            >
              {busy.has(`open:${c.id}`) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}افتح الحصة الآن
            </button>
          </div>
        ) : c.roster.length === 0 ? (
          <div className="p-4 text-center text-xs font-bold text-muted-foreground">
            مفيش طلاب مسجلين في المجموعة دي لسه.
          </div>
        ) : (
          <ul className="divide-y">
            {c.roster.map((row) => {
              const key = `${c.sessionId}:${row.studentId}`;
              const rowStatus = chosen[row.studentId] ?? "PRESENT";
              const pending = busy.has(`row:${key}`) || busy.has(`out:${row.attendanceId}`);
              return (
                <li key={row.studentId} className="px-3 py-2 flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-extrabold truncate">{row.name}</div>
                    <div className="text-[10px] font-bold text-muted-foreground flex gap-2 items-center flex-wrap">
                      <span>كود {row.code}</span>
                      {row.attDisplay && <StatusBadge status={row.attDisplay} />}
                      {row.checkInAt && <span>دخول {fmtTimeISO(row.checkInAt)}</span>}
                      {row.checkoutAt && <span className="text-sky-700">خروج ✓</span>}
                      <PayDot state={row.payState} />
                    </div>
                  </div>
                  {!row.attStatus ? (
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => void markRow(row, rowStatus)}
                        data-tour="rec-attend"
                        disabled={pending || c.status !== "OPEN" || !row.studentStatus || !online}
                        className="nk-brand-bg text-white rounded-lg px-2.5 py-1.5 text-xs font-extrabold disabled:opacity-50 flex items-center gap-1"
                        title={c.status !== "OPEN" ? "الحصة مش مفتوحة" : features?.canRecordPayment ? "حضور + تحصيل أجرة الحصة كاش تلقائيًا" : "تسجيل حضور"}
                      >
                        {pending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}حضور
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button className="rounded-lg border px-1.5 py-1.5 hover:bg-muted disabled:opacity-50" disabled={pending || c.status !== "OPEN"} aria-label="حالات أخرى">
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {STATUSES.filter((s) => s !== "PRESENT").map((s) => (
                            <DropdownMenuItem key={s} onClick={() => void markRow(row, s)}>
                              {STATUS_LABEL_AR[s]}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      {/* §9 محفظة الطالب — للمدير بس (بند ٥، المالك 28/12) */}
                      {user.role === "MANAGER" && (
                        <button
                          onClick={() => setWalletRow(row)}
                          data-tour="rec-wallet"
                          className="rounded-lg border px-1.5 py-1.5 hover:bg-muted disabled:opacity-50"
                          aria-label={`محفظة ${row.name}`}
                          title="محفظة الطالب — شحن بمبلغ يدوي أو صرف (تمن الحصة جاهز)"
                        >
                          <WalletIcon className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {!row.checkoutAt && c.status === "OPEN" && (
                        <button onClick={() => void checkout(row, false)} disabled={pending} title="الخروج مفيش فلوس بتتحرك — الفلوس اتحملت وقت الحضور" className="rounded-lg border px-2.5 py-1.5 text-xs font-extrabold hover:bg-muted flex items-center gap-1 disabled:opacity-50">
                          <LogOut className="w-3.5 h-3.5" />خروج
                        </button>
                      )}
                      {row.checkoutAt && user.role === "MANAGER" && (
                        <button onClick={() => void checkout(row, true)} disabled={pending} className="rounded-lg border px-2 py-1.5 text-[10px] font-extrabold text-muted-foreground hover:bg-muted disabled:opacity-50">
                          تراجع خروج
                        </button>
                      )}
                      {/* بنود المالك 28/12 (الجزء التاني بند ٧-٢): استرداد وخرج — للمدير بس:
                          REFUND مربوط بتحميل الحصة + checkout في نفس العملية */}
                      {!row.checkoutAt && c.status === "OPEN" && user.role === "MANAGER" && row.charged != null && row.charged > 0 && (
                        <button onClick={() => setRefundExit({ attId: row.attendanceId!, sessionId: c.sessionId, studentId: row.studentId, studentName: row.name, charged: row.charged })} disabled={pending}
                          className="rounded-lg border px-2.5 py-1.5 text-xs font-extrabold text-amber-700 hover:bg-muted flex items-center gap-1 disabled:opacity-50" title="استرداد تمن الحصة للطالب وتسجيل خروجه — الفلوس بترجع بقيد">
                          استرداد وخرج
                        </button>
                      )}
                      {/* §9 محفظة الطالب — دايمًا متاحة حتى بعد الحضور */}
                      <button
                        onClick={() => setWalletRow(row)}
                        className="rounded-lg border px-1.5 py-1.5 hover:bg-muted"
                        aria-label={`محفظة ${row.name}`}
                        title="محفظة الطالب — شحن بمبلغ يدوي أو صرف (تمن الحصة جاهز)"
                      >
                        <WalletIcon className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* المزيد + بحث داخل الكارت */}
      <div className="p-2 border-t flex items-center gap-2">
        {c.hasMore && (
          <button onClick={(e) => { e.stopPropagation(); void loadMore(); }} disabled={busy.has(`more:${c.id}`)} className="rounded-lg border px-2.5 py-1.5 text-xs font-extrabold hover:bg-muted flex items-center gap-1 disabled:opacity-60">
            {busy.has(`more:${c.id}`) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronDown className="w-3.5 h-3.5" />}
            تحميل المزيد ({c.roster.length}/{c.rosterTotal})
          </button>
        )}
        {!c.hasMore && c.roster.length > 0 && (
          <span className="text-[10px] font-bold text-muted-foreground px-1">{c.roster.length}/{c.rosterTotal} طالب</span>
        )}
        {c.sessionId && (
          <button
            onClick={(e) => { e.stopPropagation(); props.onCardScopedSearch(); }}
            data-tour="rec-scan-card"
            className="mr-auto rounded-lg border px-2.5 py-1.5 text-xs font-extrabold hover:bg-muted flex items-center gap-1"
            title="بحث موجّه للحصة دي — الطالب الجديد هيتسجل هنا"
          >
            <Camera className="w-3.5 h-3.5" />مسح
          </button>
        )}
        {c.sessionId && selected && (
          <button
            onClick={(e) => { e.stopPropagation(); onCardClick(); }}
            data-tour="rec-open-session"
            className="rounded-lg nk-brand-bg text-white px-2.5 py-1.5 text-xs font-extrabold flex items-center gap-1"
            title="فتح تفاصيل الحصة"
          >
            فتح الحصة
          </button>
        )}
      </div>

      {/* §9 محفظة الطالب من الكارت — شحن/صرف + «سداد الحصة» بحضور تلقائي
          (المبدأ الموحد: سداد الحصة لطالب لسه محضرش = حضور + سداد في عملية ذرية) */}
      {walletRow && (
        <WalletDialog
          open
          onOpenChange={(o) => { if (!o) setWalletRow(null); }}
          studentId={walletRow.studentId}
          studentName={walletRow.name}
          lessonPricePi={c.sessionId && c.status === "OPEN" && !walletRow.attStatus ? c.price : null}
          lessonLabel={c.subject}
          lessonPayBusy={busy.has(`wlesson:${walletRow.studentId}`)}
          onLessonPayFromWallet={async () => {
            if (!c.sessionId) return;
            await Promise.resolve(onAttend({ key: `wlesson:${walletRow.studentId}`, studentId: walletRow.studentId, targets: [{ sessionId: c.sessionId }], status: "PRESENT", payMode: "WALLET" }));
            setWalletRow(null);
            void onRefreshCard(c.sessionId);
          }}
          defaultWithdrawPi={c.price}
          canSettle={user.role === "MANAGER"}
        canAdd={user.role === "MANAGER"}
          onBalanceChanged={() => { if (c.sessionId) void onRefreshCard(c.sessionId); }}
        />
      )}
      {/* بنود المالك 28/12 (الجزء التاني بند ٧-٢): استرداد وخرج — سبب إجباري، وتأكيد */}
      <Dialog open={!!refundExit} onOpenChange={(o) => { if (!o) setRefundExit(null); }}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader>
            <DialogTitle>استرداد وخرج — {refundExit?.studentName}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-xs font-bold text-muted-foreground bg-muted/50 rounded-xl px-3 py-2 leading-relaxed m-0">
              الفلوس هترجع للطالب بقيد استرداد مربوط بتحميل الحصة ({((refundExit?.charged ?? 0) / 100).toLocaleString("en-EG")} ج)،
              وخروجه هيتسجل في نفس العملية — إيراد الحصة بينقص بنفس اللحظة والحركة بتظهر في صندوق اليوم.
              <b> ده مختلف عن «مسح الرصد»:</b> المسح معناه الطالب ما حضرش ومفيش فلوس دخلت أصلًا.
            </p>
            <input className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 text-sm font-bold"
              placeholder="سبب الاسترداد (إجباري)" value={refundExitReason} onChange={(e) => setRefundExitReason(e.target.value)} autoFocus />
            <div className="flex gap-2">
              <button onClick={submitRefundExit} disabled={refundExitBusy || refundExitReason.trim().length < 3}
                className="flex-1 bg-amber-600 text-white font-extrabold rounded-xl py-3 text-sm disabled:opacity-60 flex items-center justify-center gap-2">
                {refundExitBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Banknote className="w-4 h-4" />}
                استرداد وخرج ({((refundExit?.charged ?? 0) / 100).toLocaleString("en-EG")} ج)
              </button>
              <button onClick={() => setRefundExit(null)} disabled={refundExitBusy} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>


  );
}

function Stat({ label, value, meta, strong }: { label: string; value: number; meta: { icon: typeof CheckCircle2; cls: string }; strong?: boolean }) {
  const Icon = meta.icon;
  return (
    <div className={cn("rounded-lg border px-1.5 py-1 text-center", meta.cls, strong && "ring-1 ring-[color:var(--c-primary)]")}>
      <div className="flex items-center justify-center gap-1 text-[10px] font-bold opacity-80">
        <Icon className="w-3 h-3" />{label}
      </div>
      <div className="text-base font-black leading-tight tabular-nums">{value}</div>
    </div>
  );
}

/* ============================ تفاصيل الحصة (§6) ============================
   بتتفتح بنقرة ثانية متعمدة على الكارت — هنا مكان التفاصيل المالية الكاملة:
   الحضور + وقت الدخول/الخروج + المستحق/المدفوع/المتبقي + حالة الإعفاء
   + دفعة سريعة + سجل الدفع + تحضير جماعي للطلاب المحددين صراحةً.
   كل المبالغ من الليدجر وبتظهر بصلاحية مالية فقط (VIEW_STUDENT_FINANCIAL_STATUS).
============================================================================ */
type PaymentTxn = { id: string; type: string; amount: number; reason: string | null; method: string | null; createdAt: string; student?: { name: string } };

function SessionDrawer(props: {
  card: Card;
  user: SessionUser;
  busy: Set<string>;
  features: Features | null;
  withBusy: (key: string, fn: () => Promise<void>) => Promise<void>;
  onAttend: (opts: { key: string; studentId: string; targets: ({ sessionId: string } | { scheduleSlotId: string } | { groupId: string })[]; status: ReceptionStatus; enroll?: boolean; studentIds?: string[]; pay?: { amount: number; wallet: number }; payMode?: "AUTO_CASH" | "WALLET" | "NONE" }) => void;
  onClose: () => void;
  onRefreshCard: (sessionId: string) => Promise<void>;
}) {
  const { card: c, user, busy, features, withBusy, onAttend, onClose, onRefreshCard } = props;
  const online = useOnlineStatus();
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [history, setHistory] = useState<PaymentTxn[] | null>(null);
  const [payAmount, setPayAmount] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [walletRow, setWalletRow] = useState<RosterRow | null>(null);
  const phaseMeta = phaseMetaFor(c);

  async function loadHistory(studentId: string) {
    if (historyFor === studentId) { setHistoryFor(null); setHistory(null); return; }
    setHistoryFor(studentId);
    setHistory(null);
    try {
      const res = await api<{ payments?: PaymentTxn[] }>(`/api/payments?studentId=${studentId}&sessionId=${c.sessionId}&pageSize=20`, { silent: true });
      setHistory(res.payments ?? []);
    } catch { setHistory([]); }
  }

  async function quickPay(row: RosterRow) {
    if (!c.sessionId || !features?.canRecordPayment) return;
    const remaining = Math.max(0, (row.payDue ?? 0) - (row.payPaid ?? 0));
    const raw = payAmount[row.studentId]?.trim();
    const egp = raw ? parseFloat(raw) : remaining / 100;
    if (!Number.isFinite(egp) || egp <= 0) { toast.error("اكتب مبلغ صحيح."); return; }
    // المبدأ الموحد (2026-12): سداد مستحق حصة لطالب لسه محضرش في حصة مفتوحة
    // = حضور تلقائي + دفعة في نفس العملية الذرية — مش مجرد قيد مالي.
    if (!row.attStatus && c.status === "OPEN") {
      onAttend({ key: `pay:${row.studentId}`, studentId: row.studentId, targets: [{ sessionId: c.sessionId }], status: "PRESENT", pay: { amount: egp, wallet: 0 } });
      setPayAmount((m) => ({ ...m, [row.studentId]: "" }));
      return;
    }
    await withBusy(`pay:${row.studentId}`, async () => {
      try {
        await api("/api/payments", {
          method: "POST",
          body: { studentId: row.studentId, sessionId: c.sessionId, amount: egp, method: "CASH", idemKey: `recpay-${c.sessionId}-${row.studentId}-${Date.now()}` },
        });
        toast.success(`اتسجلت دفعة ${fmtEGP(Math.round(egp * 100))} لـ${row.name} ✅`);
        setPayAmount((m) => ({ ...m, [row.studentId]: "" }));
      } catch { /* توست */ }
    });
  }

  /** دفع من محفظة C — نفس attend الذري: لو الطالب محضر أصلًا بيخش بـalreadyAttended
   *  والدفعة بتتسجل في نفس النداء، ولو لسه محضرش = حضور + دفعة في عملية واحدة.
   *  الـwallet بيتبعت بكامل المبلغ — السيرفر بيقتط بالرصيد المتاح والباقي كاش. */
  function quickPayWallet(row: RosterRow) {
    if (!c.sessionId || !features?.canRecordPayment) return;
    const remaining = Math.max(0, (row.payDue ?? 0) - (row.payPaid ?? 0));
    const raw = payAmount[row.studentId]?.trim();
    const egp = raw ? parseFloat(raw) : remaining / 100;
    if (!Number.isFinite(egp) || egp <= 0) { toast.error("اكتب مبلغ صحيح."); return; }
    onAttend({ key: `wpay:${row.studentId}`, studentId: row.studentId, targets: [{ sessionId: c.sessionId }], status: "PRESENT", pay: { amount: egp, wallet: egp } });
  }

  function toggleCheck(studentId: string) {
    setChecked((s) => { const n = new Set(s); if (n.has(studentId)) n.delete(studentId); else n.add(studentId); return n; });
  }

  return (
    <div className="fixed inset-0 z-50 flex" role="dialog" aria-label={`تفاصيل حصة ${c.subject}`}>
      <div className="flex-1 bg-black/40" onClick={onClose} />
      <div className="w-full sm:w-[520px] bg-card shadow-2xl border-l flex flex-col max-h-full">
        {/* الترويسة */}
        <div className="p-4 border-b space-y-1.5 bg-muted/30">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-black text-lg leading-tight">{c.subject} — {c.groupName}</div>
              <div className="text-xs font-bold text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 mt-1">
                <span>{c.teacher ?? "—"}</span>
                <span>{c.grade}</span>
                <span>{formatTimeRange12(c.startTime, c.endTime)}</span>
                {c.room && <span>{c.room}</span>}
                <span className={cn("rounded-full px-2 py-0.5 border", phaseMeta?.cls)}>{phaseMeta?.label}</span>
              </div>
              {c.firstAttendanceAt && (
                <div className="text-[11px] font-extrabold text-emerald-700 mt-1">أول حضور فعلًا: {fmtTimeISO(c.firstAttendanceAt)}</div>
              )}
            </div>
            <button onClick={onClose} className="rounded-full hover:bg-muted p-2" aria-label="قفل التفاصيل">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1 pt-1">
            <Stat label="مسجلين" value={c.stats.total} meta={STATUS_META.UNMARKED} />
            <Stat label="حاضر" value={c.stats.present} meta={STATUS_META.PRESENT} />
            <Stat label="لم يُسجل" value={c.stats.unmarked} meta={STATUS_META.UNMARKED} strong={c.stats.unmarked > 0} />
          </div>
        </div>

        {/* تحضير جماعي للطلاب المحددين صراحةً (§12E) */}
        {features?.batch && c.status === "OPEN" && (
          <div className="px-4 py-2 border-b bg-muted/20 flex items-center gap-2">
            <button
              disabled={checked.size === 0 || busy.has("batch")}
              onClick={() => {
                const ids = [...checked];
                setChecked(new Set());
                void onAttend({ key: "batch", studentId: ids[0], studentIds: ids, targets: [{ sessionId: c.sessionId! }], status: "PRESENT" });
              }}
              className="rounded-lg border-2 px-3 py-1.5 text-xs font-extrabold hover:bg-muted disabled:opacity-50 flex items-center gap-1"
            >
              {busy.has("batch") ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              تحضير المحدد حاضر ({checked.size})
            </button>
            <span className="text-[10px] font-bold text-muted-foreground">حدد الطلاب من القايمة — العملية ذرّية لكلهم</span>
          </div>
        )}

        {/* القائمة التفصيلية */}
        <div className="flex-1 overflow-y-auto nk-scroll">
          {c.roster.length === 0 ? (
            <p className="p-6 text-center text-sm font-bold text-muted-foreground">مفيش طلاب مسجلين في المجموعة دي لسه.</p>
          ) : (
            <ul className="divide-y">
              {c.roster.map((row) => {
                const remaining = Math.max(0, (row.payDue ?? 0) - (row.payPaid ?? 0));
                const pending = busy.has(`pay:${row.studentId}`);
                return (
                  <li key={row.studentId} className="px-4 py-3 space-y-2">
                    <div className="flex items-center gap-2">
                      {features?.batch && !row.attStatus && c.status === "OPEN" && (
                        <input type="checkbox" checked={checked.has(row.studentId)} onChange={() => toggleCheck(row.studentId)} className="w-4 h-4 accent-current" aria-label={`تحديد ${row.name}`} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="font-extrabold text-sm truncate">{row.name}</div>
                        <div className="text-[11px] font-bold text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>كود {row.code}</span>
                          {row.attDisplay && <StatusBadge status={row.attDisplay} />}
                          {row.checkInAt && <span>دخول {fmtTimeISO(row.checkInAt)}</span>}
                          {row.checkoutAt && <span>خروج {fmtTimeISO(row.checkoutAt)}</span>}
                        </div>
                      </div>
                      {!row.attStatus && c.status === "OPEN" && (
                        <button
                          disabled={busy.has(`row:${c.sessionId}:${row.studentId}`) || !online}
                          onClick={() => onAttend({ key: `row:${c.sessionId}:${row.studentId}`, studentId: row.studentId, targets: [{ sessionId: c.sessionId! }], status: "PRESENT", payMode: features?.canRecordPayment ? "AUTO_CASH" : undefined })}
                          className="nk-brand-bg text-white rounded-lg px-3 py-1.5 text-xs font-extrabold disabled:opacity-50 flex items-center gap-1"
                          title={features?.canRecordPayment ? "حضور + تحصيل أجرة الحصة كاش تلقائيًا" : "تسجيل حضور"}
                        >
                          {busy.has(`row:${c.sessionId}:${row.studentId}`) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}حضور
                        </button>
                      )}
                      {/* §9 محفظة الطالب — للمدير بس (بند ٥، المالك 28/12) */}
                      {user.role === "MANAGER" && (
                        <button
                          onClick={() => setWalletRow(row)}
                          disabled={busy.has(`pay:${row.studentId}`)}
                          className="rounded-lg border px-1.5 py-1.5 hover:bg-muted disabled:opacity-50 flex items-center gap-1"
                          aria-label={`محفظة ${row.name}`}
                          title="محفظة الطالب — شحن بمبلغ يدوي أو صرف (تمن الحصة جاهز)"
                        >
                          <WalletIcon className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {row.attStatus && !row.checkoutAt && c.status === "OPEN" && (
                        <button
                          disabled={busy.has(`out:${row.attendanceId}`)}
                          onClick={async () => {
                            await withBusy(`out:${row.attendanceId}`, async () => {
                              try {
                                await api("/api/attendance/checkout", { method: "POST", body: { sessionId: c.sessionId, attendanceId: row.attendanceId, action: "check-out" } });
                              } catch { /* توست */ }
                            });
                          }}
                          className="rounded-lg border px-3 py-1.5 text-xs font-extrabold hover:bg-muted flex items-center gap-1"
                        >
                          <LogOut className="w-3.5 h-3.5" />خروج
                        </button>
                      )}
                    </div>

                    {/* الماليات — بصلاحية فقط (§6/§7): الحالة الدقيقة والمبالغ هنا مش بره الكارت */}
                    {features?.canSeeAmounts && row.payState !== "NONE" && (
                      <div className="rounded-xl border bg-muted/30 px-3 py-2 text-xs font-bold space-y-1">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                          <PayDot state={row.payState} />
                          {row.payDue !== null && <span>المستحق: <b>{fmtEGP(row.payDue)}</b></span>}
                          {row.payPaid !== null && <span className="text-emerald-700">المدفوع: <b>{fmtEGP(row.payPaid)}</b></span>}
                          {remaining > 0 && <span className="text-rose-700">المتبقي: <b>{fmtEGP(remaining)}</b></span>}
                        </div>
                        {features.quickPay && (row.payState === "UNPAID" || row.payState === "PARTIAL") && (
                          <div className="flex items-center gap-1.5 pt-1">
                            <input
                              className="h-8 w-28 rounded-lg border bg-card px-2 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              placeholder={`${(remaining / 100).toFixed(0)} ج`}
                              value={payAmount[row.studentId] ?? ""}
                              onChange={(e) => setPayAmount((m) => ({ ...m, [row.studentId]: e.target.value }))}
                              inputMode="decimal"
                              aria-label={`مبلغ دفعة لـ${row.name}`}
                            />
                            <button
                              onClick={() => void quickPay(row)}
                              disabled={pending || !online}
                              className="rounded-lg nk-brand-bg text-white px-3 py-1.5 text-xs font-extrabold disabled:opacity-50 flex items-center gap-1"
                            >
                              {pending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Banknote className="w-3.5 h-3.5" />}سجّل دفعة
                            </button>
                            <button
                              onClick={() => quickPayWallet(row)}
                              disabled={pending || busy.has(`wpay:${row.studentId}`) || !online}
                              className="rounded-lg border-2 px-3 py-1.5 text-xs font-extrabold hover:bg-muted disabled:opacity-50 flex items-center gap-1"
                              aria-label={`دفع من محفظة ${row.name} — بيقتط الرصيد المتاح والباقي كاش`}
                            >
                              {busy.has(`wpay:${row.studentId}`) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <WalletIcon className="w-3.5 h-3.5" />}من المحفظة
                            </button>
                            <button onClick={() => void loadHistory(row.studentId)} className="rounded-lg border px-2 py-1.5 text-[10px] font-extrabold hover:bg-muted">
                              {historyFor === row.studentId ? "قفل السجل" : "سجل الدفع"}
                            </button>
                          </div>
                        )}
                        {historyFor === row.studentId && (
                          <ul className="text-[10px] font-bold text-muted-foreground space-y-0.5 pt-1 border-t">
                            {(history ?? []).map((t) => (
                              <li key={t.id} className="flex justify-between gap-2">
                                <span>{t.type === "CHARGE" ? "تحميل" : t.type === "PAYMENT" ? "دفعة" : t.type} {t.reason ? `— ${t.reason}` : ""}</span>
                                <span className={cn("tabular-nums font-black", t.amount >= 0 ? "text-emerald-700" : "text-rose-700")}>{fmtEGP(t.amount)}</span>
                              </li>
                            ))}
                            {history !== null && history.length === 0 && <li>مفيش قيود على الحصة دي للطالب.</li>}
                          </ul>
                        )}
                      </div>
                    )}
                    {!features?.canSeeAmounts && row.payState !== "NONE" && (
                      <div className="text-[11px] font-bold text-muted-foreground"><PayDot state={row.payState} /> — تفاصيل المبالغ بصلاحية مالية بس.</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="p-3 border-t text-[10px] font-bold text-muted-foreground flex items-center justify-between">
          <span>{c.roster.length}/{c.rosterTotal} طالب في الصفحة الأولى</span>
          <span>ضغطة «حضور» بتسجل الحضور وتحصيل أجرة الحصة كاش في نفس اللحظة — والتصحيح متاح في أي وقت</span>
        </div>
      </div>

      {/* §9 محفظة الطالب من الدرج — شحن/صرف + «سداد الحصة» بحضور تلقائي (نفس المبدأ الموحد) */}
      {walletRow && (
        <WalletDialog
          open
          onOpenChange={(o) => { if (!o) setWalletRow(null); }}
          studentId={walletRow.studentId}
          studentName={walletRow.name}
          lessonPricePi={c.sessionId && c.status === "OPEN" && !walletRow.attStatus ? c.price : null}
          lessonLabel={c.subject}
          lessonPayBusy={busy.has(`wlesson:${walletRow.studentId}`)}
          onLessonPayFromWallet={async () => {
            if (!c.sessionId) return;
            await Promise.resolve(onAttend({ key: `wlesson:${walletRow.studentId}`, studentId: walletRow.studentId, targets: [{ sessionId: c.sessionId }], status: "PRESENT", payMode: "WALLET" }));
            setWalletRow(null);
            void onRefreshCard(c.sessionId);
          }}
          defaultWithdrawPi={c.price}
          canSettle={user.role === "MANAGER"}
        canAdd={user.role === "MANAGER"}
          onBalanceChanged={() => { if (c.sessionId) void onRefreshCard(c.sessionId); }}
        />
      )}
    </div>
  );
}

/* اقتراحات المدير (§1) اتشالت من الشاشة (مراجعة 28/12 بند ١) — كانت بانر فوق
   الكروت بيغطي المحتوى، والمفاتيح نفسها موجودة في الإعدادات ← الحضور بنص واضح */

/* ============================ الجلسات الخاصة جنب الحصص (2026-12) ============================
   نفس عمليات شاشة الجلسات الخاصة بالظبط (فتح/قفل/إلغاء/تحصيل أجرة) بس مدموجة في
   شاشة الاستقبال عشان الكاشير يشوف يومه كله من مكان واحد. التسجيل بعدد الحضور
   الكلي من بورتال المدرس — بره نظام الحضور الفردي (بدون أسماء/طلاب).
============================================================================ */

type PrivateCard = {
  id: string;
  teacherName: string;
  room: string | null;
  startTime: string;
  endTime: string | null;
  status: string;
  attendanceCount: number | null;
  feeAmount: number | null;
  feeStatus: string | null;
  feeMethod: string | null;
  notes: string | null;
  roomCapacity: number | null;
};

const PRIVATE_STATUS_META: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: "شغالة", cls: "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300" },
  CLOSED: { label: "مقفولة", cls: "bg-muted border-border text-muted-foreground" },
  CANCELLED: { label: "ملغاة", cls: "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300" },
};

function PrivateSessionsStrip({ sessions, onChanged }: { sessions: PrivateCard[]; onChanged: () => void }) {
  // الصلاحيات من السيرفر — الأزرار بيظهر والأكواد بترجع 403 برسالة واضحة (نفس نمط شاشة الجلسات الخاصة)
  const [createOpen, setCreateOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<PrivateCard | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [busyId, setBusyId] = useState("");
  const [form, setForm] = useState({ teacherId: "", roomId: "", startTime: "", endTime: "", notes: "", feeEgp: "", feeMethod: "CASH" });
  const [refs, setRefs] = useState<{ teachers: { id: string; name: string }[]; rooms: { id: string; name: string; capacity: number | null }[] } | null>(null);

  const openCreate = () => {
    setCreateOpen(true);
    api<{ teachers: { id: string; name: string }[]; rooms: { id: string; name: string; capacity: number | null }[] }>(`/api/private-sessions?date=${todayStr()}&days=1`, { silent: true })
      .then((d) => setRefs({ teachers: d.teachers ?? [], rooms: d.rooms ?? [] }))
      .catch(() => setRefs({ teachers: [], rooms: [] }));
  };

  async function patch(body: Record<string, unknown>, okMsg: string, id: string) {
    setBusyId(id);
    try {
      await api("/api/private-sessions", { method: "PATCH", body });
      toast.success(okMsg);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في عملية الجلسة.");
    } finally {
      setBusyId("");
    }
  }

  async function createSession() {
    setBusyId("create");
    try {
      await api("/api/private-sessions", {
        method: "POST",
        body: {
          teacherId: form.teacherId, roomId: form.roomId || undefined, date: todayStr(),
          startTime: form.startTime, endTime: form.endTime || undefined, notes: form.notes || undefined,
          feeEgp: form.feeEgp || undefined, feeMethod: form.feeMethod,
        },
      });
      toast.success("الجلسة الخاصة اتفتحت — ظاهرة دلوقتي جنب الحصص، والمدرس هيلاقيها في بورتاله ✅");
      setCreateOpen(false);
      setForm({ teacherId: "", roomId: "", startTime: "", endTime: "", notes: "", feeEgp: "", feeMethod: "CASH" });
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في فتح الجلسة.");
    } finally {
      setBusyId("");
    }
  }

  const inputCls2 = "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  const egp = (pi: number) => (pi / 100).toLocaleString("en-EG", { maximumFractionDigits: 2 });

  return (
    <div data-tour="rec-private" className="rounded-2xl border bg-card p-3 shadow-sm space-y-2.5">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs font-extrabold text-muted-foreground flex items-center gap-1.5">
          <DoorOpen className="w-4 h-4 nk-brand-text" />الجلسات الخاصة (قاعات مستأجرة)
        </span>
        <span className="text-[10px] font-bold text-muted-foreground hidden sm:inline">— العدد الكلي للحضور بيتسجل من بورتال المدرس</span>
        <button
          onClick={openCreate}
          data-tour="rec-private-new"
          className="mr-auto nk-brand-bg text-white rounded-xl px-3.5 py-2 text-xs font-extrabold flex items-center gap-1.5 transition active:scale-[0.97]"
        >
          <UserPlus className="w-3.5 h-3.5" />جلسة خاصة جديدة
        </button>
      </div>

      {sessions.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3 items-start">
          {sessions.map((s) => {
            const chip = PRIVATE_STATUS_META[s.status] ?? PRIVATE_STATUS_META.ACTIVE;
            return (
              <div key={s.id} className="rounded-xl border border-border bg-muted/30 px-3 py-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <b className="text-sm font-extrabold">{s.teacherName}</b>
                  <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-extrabold border", chip.cls)}>{chip.label}</span>
                  <span className="text-[11px] font-bold text-muted-foreground">{formatTimeRange12(s.startTime, s.endTime ?? "")}</span>
                  {s.room && <span className="text-[11px] font-bold text-muted-foreground">· {s.room}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold text-muted-foreground">
                  {s.attendanceCount !== null && (
                    <span className={cn("font-extrabold", s.roomCapacity !== null && s.attendanceCount > s.roomCapacity ? "text-amber-600 dark:text-amber-400" : "text-sky-600 dark:text-sky-400")}>
                      حضور: {s.attendanceCount}{s.roomCapacity !== null ? ` / ${s.roomCapacity}` : ""}{s.roomCapacity !== null && s.attendanceCount > s.roomCapacity && " ⚠ فوق السعة"}
                    </span>
                  )}
                  {s.feeAmount !== null && s.feeAmount > 0 && (
                    <span className={s.feeStatus === "PAID" ? "text-emerald-600 dark:text-emerald-400 font-extrabold" : "text-amber-600 dark:text-amber-400 font-extrabold"}>
                      أجرة {egp(s.feeAmount)} ج {s.feeStatus === "PAID" ? "محصلة ✓" : "غير محصلة"}
                    </span>
                  )}
                  {s.status === "ACTIVE" && s.attendanceCount === null && <span className="text-amber-600 dark:text-amber-400">المدرس لسه ماسجلش العدد</span>}
                </div>
                {s.status === "ACTIVE" && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      onClick={() => void patch({ id: s.id, action: "close" }, "الجلسة اتقفلت واتسجلت في التقارير ✅", s.id)}
                      disabled={busyId === s.id}
                      className="nk-brand-bg text-white rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold disabled:opacity-50 flex items-center gap-1"
                    >
                      {busyId === s.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <DoorOpen className="w-3 h-3" />}قفل الجلسة
                    </button>
                    <button
                      onClick={() => { setCancelTarget(s); setCancelReason(""); }}
                      className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-rose-100 dark:hover:bg-rose-900"
                    >
                      إلغاء
                    </button>
                    {s.feeAmount !== null && s.feeAmount > 0 && s.feeStatus !== "PAID" && (
                      <button
                        onClick={() => void patch({ id: s.id, action: "collect-fee" }, `أجرة القاعة اتحصلت (${egp(s.feeAmount ?? 0)} ج) ✅`, s.id)}
                        disabled={busyId === s.id}
                        className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-emerald-100 dark:hover:bg-emerald-900 disabled:opacity-50"
                      >
                        تحصيل الأجرة
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* دايلوج فتح جلسة خاصة */}
      <Dialog open={createOpen} onOpenChange={(o) => { if (!o) setCreateOpen(false); }}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><DoorOpen className="w-4 h-4 nk-brand-text" />فتح جلسة خاصة</DialogTitle></DialogHeader>
          <div className="space-y-2.5">
            <label className="block">
              <span className="text-xs font-extrabold block mb-1">المدرس المستأجر</span>
              <select className={inputCls2} value={form.teacherId} onChange={(e) => setForm((f) => ({ ...f, teacherId: e.target.value }))}>
                <option value="">{refs === null ? "جاري التحميل..." : "اختار المدرس..."}</option>
                {(refs?.teachers ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              {refs !== null && refs.teachers.length === 0 && <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 mt-1 block">مفيش مدرسين نشطين — ضيف المدرس الأول من تاب المدرسين.</span>}
            </label>
            <label className="block">
              <span className="text-xs font-extrabold block mb-1">القاعة (اختياري)</span>
              <select className={inputCls2} value={form.roomId} onChange={(e) => setForm((f) => ({ ...f, roomId: e.target.value }))}>
                <option value="">من غير قاعة محددة</option>
                {(refs?.rooms ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}{r.capacity ? ` (سعة ${r.capacity})` : ""}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-xs font-extrabold block mb-1">وقت البداية</span>
                <input type="time" className={inputCls2} value={form.startTime} onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))} />
              </label>
              <label className="block">
                <span className="text-xs font-extrabold block mb-1">وقت النهاية (اختياري)</span>
                <input type="time" className={inputCls2} value={form.endTime} onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))} />
              </label>
            </div>
            <label className="block">
              <span className="text-xs font-extrabold block mb-1">أجرة القاعة (اختياري — جنيه)</span>
              <input type="number" min={0} step="0.01" className={inputCls2} value={form.feeEgp} onChange={(e) => setForm((f) => ({ ...f, feeEgp: e.target.value }))} placeholder="مثال: 300" />
            </label>
            <label className="block">
              <span className="text-xs font-extrabold block mb-1">طريقة التحصيل</span>
              <select className={inputCls2} value={form.feeMethod} onChange={(e) => setForm((f) => ({ ...f, feeMethod: e.target.value }))}>
                <option value="CASH">كاش</option>
                <option value="VODAFONE">فودافون كاش</option>
                <option value="INSTAPAY">انستا باي</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-extrabold block mb-1">ملاحظة (اختياري)</span>
              <input className={inputCls2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder="مثال: مراجعة فيزياء — قاعة 2" />
            </label>
            <div className="flex gap-2 justify-end pt-1">
              <button onClick={() => setCreateOpen(false)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted">إلغاء</button>
              <button onClick={() => void createSession()} disabled={busyId === "create" || !form.teacherId || !form.startTime}
                className="nk-brand-bg text-white rounded-xl px-4 py-2.5 text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-50">
                {busyId === "create" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <DoorOpen className="w-3.5 h-3.5" />}فتح الجلسة
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* تأكيد الإلغاء */}
      <Dialog open={!!cancelTarget} onOpenChange={(o) => { if (!o) setCancelTarget(null); }}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader><DialogTitle>إلغاء جلسة خاصة — {cancelTarget?.teacherName}</DialogTitle></DialogHeader>
          <div className="space-y-2.5">
            <label className="block">
              <span className="text-xs font-extrabold block mb-1">سبب الإلغاء (مطلوب وبيتسجل في التدقيق)</span>
              <input className={inputCls2} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="مثال: المدرس أنسحب" />
            </label>
            <div className="flex gap-2 justify-end pt-1">
              <button onClick={() => setCancelTarget(null)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted">رجوع</button>
              <button
                onClick={() => { if (!cancelTarget) return; void patch({ id: cancelTarget.id, action: "cancel", reason: cancelReason }, "الجلسة اتلغت ومسجلة بالسبب ✅", cancelTarget.id).then(() => setCancelTarget(null)); }}
                disabled={busyId === cancelTarget?.id || !cancelReason.trim()}
                className="rounded-xl bg-rose-600 text-white px-4 py-2.5 text-xs font-extrabold disabled:opacity-50"
              >
                تأكيد الإلغاء
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
