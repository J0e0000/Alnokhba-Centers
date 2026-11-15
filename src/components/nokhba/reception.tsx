"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Search, Camera, RefreshCcw, RotateCcw, UserPlus, Users, Clock, CheckCircle2,
  XCircle, FileText, MinusCircle, LogOut, MoreVertical, AlertTriangle, Zap,
  GraduationCap, BookOpen, DoorOpen, Wifi, WifiOff, ChevronDown, Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, formatTime12, formatTimeRange12, todayStr, type SessionUser } from "./lib";
import { QrCameraScanner } from "./qr-scanner";
import { QuickRegisterDialog } from "./quick-register";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { STATUS_LABEL_AR, type ReceptionStatus } from "@/lib/reception-core";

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

type RosterRow = {
  studentId: string; name: string; code: string; studentStatus: string;
  attendanceId: string | null; attStatus: string | null; charged: number | null;
  checkInAt: string | null; checkoutAt: string | null; recordedBy: string | null;
};

type CardStats = { total: number; present: number; late: number; excused: number; absent: number; unmarked: number };

type Card = {
  kind: "SESSION" | "SLOT";
  id: string; sessionId: string | null; scheduleSlotId: string | null;
  groupId: string; groupName: string; subject: string; subjectId: string | null;
  grade: string; gradeId: string | null; teacher: string | null; teacherId: string | null;
  room: string | null; startTime: string; endTime: string;
  status: "OPEN" | "CLOSED" | "SCHEDULED"; live: boolean; price: number;
  overlap: string[];
  stats: CardStats;
  rosterTotal: number; rosterPage: number; rosterPageSize: number; hasMore: boolean;
  roster: RosterRow[];
};

type SearchOption = {
  kind: "SESSION" | "SLOT"; id: string; sessionId: string | null; scheduleSlotId: string | null;
  groupId: string; groupName: string; subject: string; grade: string; teacher: string | null;
  startTime: string; endTime: string; room: string | null; price: number; status: string;
  registered: boolean; alreadyAttended: boolean; attendanceId: string | null;
  attendanceStatus: string | null; checkedOut: boolean; overlap: string[];
};

type SearchResult = {
  kind: "EMPTY" | "NEW" | "AMBIGUOUS" | "UNIQUE" | "MULTIPLE" | "NOT_ENROLLED" | "NONE_TODAY" | "DONE_TODAY";
  student?: { id: string; name: string; code: string; gradeName: string | null; status: string };
  option?: SearchOption;
  options?: SearchOption[];
  students?: { id: string; name: string; code: string; grade: string | null }[];
  balance?: number | null;
  canRegister?: boolean;
  message?: string;
  scanned?: string;
};

const STATUSES: ReceptionStatus[] = ["PRESENT", "LATE", "EXCUSED", "ABSENT"];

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

function fmtEGP(pi: number | null | undefined): string {
  if (!pi) return "0 ج";
  return `${(pi / 100).toLocaleString("ar-EG", { maximumFractionDigits: 2 })} ج`;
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
  const [scannerOpen, setScannerOpen] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [multiOpen, setMultiOpen] = useState<SearchResult | null>(null);
  const [multiChecked, setMultiChecked] = useState<Set<string>>(new Set());
  const [chosenStatus, setChosenStatus] = useState<ReceptionStatus>("PRESENT");
  const [quickReg, setQuickReg] = useState<{ preset?: { name?: string; gradeId?: string; groupId?: string }; target?: { sessionId?: string; scheduleSlotId?: string; label?: string } } | null>(null);
  const [notEnrolled, setNotEnrolled] = useState<SearchResult | null>(null);
  const [lastDone, setLastDone] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // بحث موجّه لحصة محددة (مسح من جوه كارت الحصة) — بيفعّل سيناريو C/D الذري
  const [scopedTarget, setScopedTarget] = useState<{ sessionId: string; label: string } | null>(null);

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
      const res = await api<{ cards: Card[] }>(`/api/reception/sessions?${p}`, { silent: true });
      setCards(res.cards);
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
    requestAnimationFrame(() => searchRef.current?.focus());
  }, []);

  /** بحث موجّه لحصة محددة (من زر المسح داخل الكارت) — سيناريو C */
  const runSessionScoped = useCallback(async (q: string, sessionId: string) => {
    setSearching(true);
    try {
      const res = await api<SearchResult>(`/api/reception/search?q=${encodeURIComponent(q)}&sessionId=${sessionId}&date=${date}`);
      setResult(res.kind === "EMPTY" ? null : res);
    } catch { /* توست */ } finally { setSearching(false); }
  }, [date]);

  // ───────────────────────── عمليات الحضور ─────────────────────────
  const targetsOf = (o: SearchOption) =>
    o.sessionId ? [{ sessionId: o.sessionId }] : [{ scheduleSlotId: o.scheduleSlotId! }];

  const doAttend = useCallback(async (opts: {
    key: string; studentId: string; targets: ({ sessionId: string } | { scheduleSlotId: string })[];
    status: ReceptionStatus; enroll?: boolean; idemKey?: string;
  }) => {
    await withBusy(opts.key, async () => {
      try {
        const res = await api<{
          results: { sessionId: string; status: string; charged: number; alreadyAttended: boolean; corrected: boolean; subject: string }[];
          autoOpened?: { groupName: string; subject: string }[];
        }>("/api/reception/attend", {
          method: "POST",
          body: { studentId: opts.studentId, status: opts.status, targets: opts.targets, enroll: opts.enroll, idemKey: opts.idemKey },
        });
        const touched = [...new Set(res.results.map((r) => r.sessionId))];
        for (const sid of touched) void refreshCard(sid);
        const fresh = res.results.filter((r) => !r.alreadyAttended && !r.corrected);
        const corrected = res.results.filter((r) => r.corrected);
        if (res.autoOpened?.length) {
          for (const o of res.autoOpened) toast.success(`اتفتحت حصة «${o.groupName}» لوحدها عشان التسجيل ✅`);
        }
        if (fresh.length > 0) {
          const s = STATUS_LABEL_AR[opts.status] ?? opts.status;
          const charge = fresh.reduce((a, r) => a + (r.charged ?? 0), 0);
          setLastDone(`${res.results[0]?.subject ?? ""} — ${s}${charge > 0 ? ` · تحميل ${fmtEGP(charge)}` : ""}`);
          toast.success(`تم تسجيل الحضور: ${s}${fresh.length > 1 ? ` في ${fresh.length} حصص` : ""} ✅`);
        } else if (corrected.length > 0) {
          toast.success(`اتصححت الحالة إلى: ${STATUS_LABEL_AR[opts.status] ?? opts.status} ✅`);
        } else {
          toast.info("الطالب متسجل من قبل في الحصة دي — الحضور محفوظ بالفعل.");
        }
        clearSearch();
      } catch { /* توست الخطأ ظهر — الكشف مااتلمسش والبحث متاح للمحاولة */ }
    });
  }, [busy, withBusy, refreshCard, clearSearch]);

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
      {/* ============ ① البحث + الكاميرا ============ */}
      <form
        className="flex gap-2"
        onSubmit={(e) => { e.preventDefault(); void runSearch(searchQ); }}
      >
        <div className="relative flex-1">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input
            ref={searchRef}
            autoFocus
            className="w-full h-13 rounded-2xl border-2 border-input bg-card pr-10 pl-24 py-3.5 text-base font-bold shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus:border-[color:var(--c-primary)]"
            placeholder="ابحث باسم الطالب أو كوده أو رقم موبايله…"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            aria-label="بحث عن طالب"
          />
          {searching && <Loader2 className="absolute left-20 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-muted-foreground" />}
          {searchQ && (
            <button type="button" onClick={clearSearch} className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full hover:bg-muted p-1.5" aria-label="مسح البحث">
              <XCircle className="w-5 h-5 text-muted-foreground" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="shrink-0 h-13 rounded-2xl nk-brand-bg text-white font-extrabold px-4 flex flex-col items-center justify-center gap-0.5 shadow active:scale-[0.98]"
          aria-label="مسح كود الطالب بالكاميرا"
        >
          <Camera className="w-5 h-5" />
          <span className="text-[10px] font-bold">مسح QR</span>
        </button>
      </form>

      {lastDone && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 px-3 py-2 text-sm font-extrabold">
          <span className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{lastDone}</span>
          <button onClick={() => setLastDone(null)} className="text-xs underline">إخفاء</button>
        </div>
      )}

      {scopedTarget && (
        <div className="flex items-center justify-between rounded-xl border border-sky-200 bg-sky-50 text-sky-800 px-3 py-2 text-xs font-extrabold">
          <span className="flex items-center gap-1"><Zap className="w-3.5 h-3.5" />البحث والتسجيل الجايين موجّهين لحصة: {scopedTarget.label}</span>
          <button onClick={() => setScopedTarget(null)} className="underline">إلغاء التوجيه</button>
        </div>
      )}

      {/* نتيجة البحث الواحد — السيناريوهات A-D */}
      {result && (
        <SearchResultPanel
          result={result}
          user={user}
          busy={busy}
          chosenStatus={chosenStatus}
          setChosenStatus={setChosenStatus}
          onAttend={doAttend}
          onPickStudent={(sid) => void runSearch("", { studentId: sid })}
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
              isBusy={opKey}
              withBusy={withBusy}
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

      {/* سيناريو C: موجود لكن مش مسجل في المجموعة */}
      <Dialog open={!!notEnrolled} onOpenChange={(o) => !o && setNotEnrolled(null)}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><AlertTriangle className="w-5 h-5 text-amber-500" />الطالب مش مسجل في المجموعة دي</DialogTitle>
          </DialogHeader>
          <p className="text-sm font-bold">
            «{notEnrolled?.student?.name}» مسجل في النظام لكنه مش مسجل في مجموعة «{notEnrolled?.option?.groupName}».
            تحب تضيفه للمجموعة وتسجل حضوره الآن؟
          </p>
          <p className="text-xs font-bold text-muted-foreground">
            العملية ذرّية: التسجيل والحضور بيتسجلوا سوا — ولو فشل حاجة مفيش أثر ناقص.
          </p>
          <div className="flex gap-2">
            <button
              disabled={busy.has("enroll")}
              onClick={() => {
                const r = notEnrolled!;
                const o = r.option!;
                setNotEnrolled(null);
                void doAttend({ key: "enroll", studentId: r.student!.id, targets: targetsOf(o), status: chosenStatus, enroll: true });
              }}
              className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {busy.has("enroll") ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              إضافة للمجموعة + تسجيل الحضور
            </button>
            <button onClick={() => setNotEnrolled(null)} className="rounded-xl border px-4 font-extrabold text-sm hover:bg-muted">إلغاء</button>
          </div>
        </DialogContent>
      </Dialog>

      {/* سيناريو D: تسجيل طالب جديد سريع */}
      {quickReg && (
        <QuickRegisterDialog
          preset={quickReg.preset}
          target={quickReg.target}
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
    </div>
  );
}

/* ============================ نتيجة البحث ============================ */

function SearchResultPanel(props: {
  result: SearchResult;
  user: SessionUser;
  busy: Set<string>;
  chosenStatus: ReceptionStatus;
  setChosenStatus: (s: ReceptionStatus) => void;
  onAttend: (opts: { key: string; studentId: string; targets: ({ sessionId: string } | { scheduleSlotId: string })[]; status: ReceptionStatus; enroll?: boolean }) => void;
  onPickStudent: (studentId: string) => void;
  onOpenQuickRegister: (preset?: { name?: string; gradeId?: string; groupId?: string }, target?: { sessionId?: string; scheduleSlotId?: string; label?: string }) => void;
  onOpenMulti: (r: SearchResult) => void;
  onEnrollConfirm: (r: SearchResult) => void;
}) {
  const { result: r, user, busy, chosenStatus, setChosenStatus, onAttend, onPickStudent, onOpenQuickRegister, onOpenMulti, onEnrollConfirm } = props;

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
  return (
    <div className="rounded-2xl border bg-card p-3 shadow-sm space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-extrabold">{r.student.name}</span>
        <span className="text-xs font-bold text-muted-foreground">كود {r.student.code}</span>
        {r.student.gradeName && <span className="text-xs font-bold text-muted-foreground">· {r.student.gradeName}</span>}
        {r.balance !== null && r.balance !== undefined && (
          <span className={cn("text-xs font-extrabold rounded-full px-2 py-0.5", r.balance < 0 ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700")}>
            الرصيد: {fmtEGP(r.balance)}
          </span>
        )}
      </div>

      {r.kind === "UNIQUE" && option && (
        <div className="space-y-2">
          <OptionLine o={option} />
          <StatusPicker chosen={chosenStatus} setChosen={setChosenStatus} />
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={busy.has("unique")}
              onClick={() => onAttend({ key: "unique", studentId: r.student!.id, targets: [option.sessionId ? { sessionId: option.sessionId } : { scheduleSlotId: option.scheduleSlotId! }], status: chosenStatus })}
              className="nk-brand-bg text-white font-extrabold rounded-xl px-5 py-3 shadow active:scale-[0.99] disabled:opacity-60 flex items-center gap-2"
            >
              {busy.has("unique") ? <Loader2 className="w-5 h-5 animate-spin" /> : <Zap className="w-5 h-5" />}
              {option.alreadyAttended ? "متسجل من قبل — عرض الحالة" : "سجّل الحضور"}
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
          <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto nk-scroll">
            {(r.options ?? []).map((o) => (
              <div key={o.id} className={cn("rounded-xl border p-2.5 text-xs font-bold space-y-1", o.alreadyAttended ? "opacity-60" : "hover:bg-muted/50")}>
                <div className="font-extrabold text-sm">{o.subject} — {o.groupName}</div>
                <div className="text-muted-foreground">{o.teacher ?? "—"} · {formatTimeRange12(o.startTime, o.endTime)}{o.room ? ` · ${o.room}` : ""}</div>
                {o.alreadyAttended
                  ? <StatusBadge status={o.attendanceStatus} />
                  : (
                    <button
                      onClick={() => onAttend({ key: `opt:${o.id}`, studentId: r.student!.id, targets: [o.sessionId ? { sessionId: o.sessionId } : { scheduleSlotId: o.scheduleSlotId! }], status: chosenStatus })}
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

      {r.kind === "NONE_TODAY" && (
        <p className="text-sm font-extrabold text-muted-foreground flex items-center gap-1"><AlertTriangle className="w-4 h-4" />{r.message}</p>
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
  withBusy: (key: string, fn: () => Promise<void>) => Promise<void>;
  onAttend: (opts: { key: string; studentId: string; targets: ({ sessionId: string } | { scheduleSlotId: string })[]; status: ReceptionStatus; enroll?: boolean }) => void;
  onRefreshCard: (sessionId: string) => Promise<void>;
  onOpenSession: () => Promise<void>;
  onCardScopedSearch: () => void;
  onAppendRows: (rows: RosterRow[], hasMore: boolean, page: number) => void;
}) {
  const { card: c, user, busy, withBusy, onAttend, onRefreshCard, onOpenSession, onAppendRows } = props;
  const [chosen, setChosen] = useState<Record<string, ReceptionStatus>>({});

  async function markRow(row: RosterRow, status: ReceptionStatus) {
    if (!c.sessionId) return;
    await onAttend({ key: `row:${c.sessionId}:${row.studentId}`, studentId: row.studentId, targets: [{ sessionId: c.sessionId! }], status });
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
    <div className={cn(
      "rounded-2xl border bg-card shadow-sm overflow-hidden flex flex-col",
      c.live && "ring-2 ring-emerald-400",
    )}>
      {/* الترويسة */}
      <div className="p-3 pb-2 border-b bg-muted/30 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-extrabold text-sm leading-tight">{c.subject} — {c.groupName}</span>
          {c.status === "OPEN"
            ? <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-extrabold border", c.live ? "bg-emerald-500 text-white border-emerald-500" : "bg-emerald-50 text-emerald-700 border-emerald-200")}>{c.live ? "جارية الآن" : "مفتوحة"}</span>
            : c.status === "CLOSED"
              ? <span className="rounded-full px-2 py-0.5 text-[10px] font-extrabold border bg-muted text-muted-foreground">مقفولة</span>
              : <span className="rounded-full px-2 py-0.5 text-[10px] font-extrabold border bg-sky-50 text-sky-700 border-sky-200">مجدولة</span>}
        </div>
        <div className="text-[11px] font-bold text-muted-foreground flex flex-wrap gap-x-2.5 gap-y-0.5">
          <span className="flex items-center gap-1"><UserPlus className="w-3 h-3" />{c.teacher ?? "—"}</span>
          <span className="flex items-center gap-1"><GraduationCap className="w-3 h-3" />{c.grade}</span>
          <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatTimeRange12(c.startTime, c.endTime)}</span>
          {c.room && <span className="flex items-center gap-1"><DoorOpen className="w-3 h-3" />{c.room}</span>}
          <span className="flex items-center gap-1">{c.live ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}{fmtEGP(c.price)}</span>
        </div>
        {c.overlap.length > 0 && (
          <div className="text-[10px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5 inline-flex items-center gap-1">
            <AlertTriangle className="w-3 h-3" />متداخلة مع {c.overlap.length} حصة بنفس الوقت
          </div>
        )}
      </div>

      {/* الإحصائيات */}
      <div className="grid grid-cols-3 gap-1 p-2 border-b">
        <Stat label="مسجلين" value={c.stats.total} meta={STATUS_META.UNMARKED} />
        <Stat label="حاضر" value={c.stats.present} meta={STATUS_META.PRESENT} />
        <Stat label="متأخر" value={c.stats.late} meta={STATUS_META.LATE} />
        <Stat label="بعذر" value={c.stats.excused} meta={STATUS_META.EXCUSED} />
        <Stat label="غائب" value={c.stats.absent} meta={STATUS_META.ABSENT} />
        <Stat label="لم يُسجل" value={c.stats.unmarked} meta={STATUS_META.UNMARKED} strong={c.stats.unmarked > 0} />
      </div>

      {/* الكشف */}
      <div className="flex-1 overflow-y-auto nk-scroll max-h-[420px]">
        {c.kind === "SLOT" ? (
          <div className="p-4 text-center space-y-3">
            <p className="text-xs font-bold text-muted-foreground">الحصة لسه متفتحتش — افتحها عشان تحضر منها.</p>
            <button onClick={() => void onOpenSession()} disabled={busy.has(`open:${c.id}`)} className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm disabled:opacity-60 flex items-center gap-2 mx-auto">
              {busy.has(`open:${c.id}`) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}افتح الحصة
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
                    <div className="text-[10px] font-bold text-muted-foreground flex gap-2 items-center">
                      <span>كود {row.code}</span>
                      {row.attStatus && <StatusBadge status={row.attStatus} />}
                      {row.checkInAt && <span>دخول {fmtTimeISO(row.checkInAt)}</span>}
                      {row.checkoutAt && <span className="text-sky-700">خروج ✓</span>}
                      {row.attStatus && row.charged ? <span>{fmtEGP(row.charged)}</span> : null}
                    </div>
                  </div>
                  {!row.attStatus ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => void markRow(row, rowStatus)}
                        disabled={pending || c.status !== "OPEN"}
                        className="nk-brand-bg text-white rounded-lg px-2.5 py-1.5 text-xs font-extrabold disabled:opacity-50 flex items-center gap-1"
                        title={c.status !== "OPEN" ? "الحصة مش مفتوحة" : "تسجيل حضور"}
                      >
                        {pending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}حضور
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button className="rounded-lg border px-1.5 py-1.5 hover:bg-muted disabled:opacity-50" disabled={pending || c.status !== "OPEN"} aria-label="حالات أخرى">
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" dir="rtl">
                          {STATUSES.filter((s) => s !== "PRESENT").map((s) => (
                            <DropdownMenuItem key={s} onClick={() => void markRow(row, s)}>
                              {STATUS_LABEL_AR[s]}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 shrink-0">
                      {!row.checkoutAt && c.status === "OPEN" && (
                        <button onClick={() => void checkout(row, false)} disabled={pending} className="rounded-lg border px-2.5 py-1.5 text-xs font-extrabold hover:bg-muted flex items-center gap-1 disabled:opacity-50">
                          <LogOut className="w-3.5 h-3.5" />خروج
                        </button>
                      )}
                      {row.checkoutAt && user.role === "MANAGER" && (
                        <button onClick={() => void checkout(row, true)} disabled={pending} className="rounded-lg border px-2 py-1.5 text-[10px] font-extrabold text-muted-foreground hover:bg-muted disabled:opacity-50">
                          تراجع خروج
                        </button>
                      )}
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
          <button onClick={() => void loadMore()} disabled={busy.has(`more:${c.id}`)} className="rounded-lg border px-2.5 py-1.5 text-xs font-extrabold hover:bg-muted flex items-center gap-1 disabled:opacity-60">
            {busy.has(`more:${c.id}`) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronDown className="w-3.5 h-3.5" />}
            تحميل المزيد ({c.roster.length}/{c.rosterTotal})
          </button>
        )}
        {!c.hasMore && c.roster.length > 0 && (
          <span className="text-[10px] font-bold text-muted-foreground px-1">{c.roster.length}/{c.rosterTotal} طالب</span>
        )}
        {c.sessionId && (
          <button
            onClick={() => void props.onCardScopedSearch()}
            className="mr-auto rounded-lg border px-2.5 py-1.5 text-xs font-extrabold hover:bg-muted flex items-center gap-1"
            title="بحث موجّه للحصة دي — الطالب الجديد هيتسجل هنا"
          >
            <Camera className="w-3.5 h-3.5" />مسح لهذي الحصة
          </button>
        )}
      </div>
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
