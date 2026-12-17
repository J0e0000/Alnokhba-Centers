"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  Search, X, Banknote, Wallet as WalletIcon, UserPlus, CheckCircle2, Loader2,
  GraduationCap, BookOpen, Clock, CircleDollarSign, Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, formatTimeRange12 } from "./lib";
import type { SessionUser } from "./lib";
import type { SearchOption, SearchResult, Card, Features } from "./reception";

/* ============================================================
   «بداية التسجيل» — الوضع المبسّط لأي موظف يستقبل
   ------------------------------------------------------------
   كارت كاملة وسط الشاشة (هيدر + جسم بيـscroll + فوتر ثابت بزر
   التأكيد)، والشاشة ورا dim لكن الكروت لسه مقبولة بالنقر —
   دوسة على أي كارت حصة = تبقى هي مكان تسجيل الطالب («داخل فين»).
   الخطوات:
   ① اكتب اسم الطالب → اختار من الاقتراحات (أو كود/موبايل).
   ② «داخل فين؟» — حصص النهاردة بتاعته، السعر ظاهر على كل واحدة.
   ③ «دفع كام؟» — سعر الحصة ظاهر فوق الخانة عشان الفرق واضح،
     وطريقة الدفع: كاش أو من المحفظة (لو المحفظة مش كفاية
     هيتقطع المتاح والباقي كاش — من غير رفض أبدًا).
   ④ «الباقي يروح فين؟» — لو دفع كاش أكبر من المستحق:
     يتحفظ في محفظته (credit) أو يرد للولي فكًّا.
   الكيبورد بيمشي في كل حتة: Enter تأكيد · ↑↓ اختيار الحصة ·
   ←→ تبديل طريقة الدفع · 1 كاش · 2 محفظة · 3/4 الباقي · Esc خروج.
   مفيش «افتح الحصة» ولا خطوة إضافية — الحصة بتتفتح لوحدها
   لحظة أول تسجيل (فتح تلقائي على السيرفر).
============================================================ */

type PayOutcomeUI = {
  amount: number; walletUsed: number; cash: number; change: number; needed: number;
  receipt: { id: string; number: string } | null;
  balanceAfter: number | null; replay: boolean;
};

type AttendResult = {
  results: { sessionId: string; subject: string; charged: number; alreadyAttended: boolean; corrected: boolean }[];
  autoOpened?: { groupName: string; subject: string; adhoc?: boolean }[];
  pay?: PayOutcomeUI;
  student?: { id: string; name: string; code: string };
};

type WizTarget =
  | { src: "option"; o: SearchOption }
  | { src: "card"; c: Card };

function egp(pi: number | null | undefined): string {
  return ((pi ?? 0) / 100).toLocaleString("ar-EG", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

/** عنوان مفتاح في صف الاختصارات */
function Kbd({ k, label }: { k: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <kbd dir="ltr" className="rounded-md border border-border bg-muted px-1.5 py-0.5 font-sans text-[10px] font-black text-foreground">{k}</kbd>
      <span className="text-[10px] font-bold text-muted-foreground">{label}</span>
    </span>
  );
}

/** ترويسة خطوة مرقمة */
function StepHead({ n, label, hint }: { n: number; label: string; hint?: string }) {
  return (
    <div className="flex items-center gap-2 mb-2">
      <span className="shrink-0 w-6 h-6 rounded-full nk-brand-bg text-white text-xs font-black flex items-center justify-center nk-num">{n}</span>
      <span className="text-xs font-extrabold">{label}</span>
      {hint && <span className="text-[10px] font-bold text-muted-foreground truncate">{hint}</span>}
    </div>
  );
}

export function ReceptionQuickFlow(props: {
  open: boolean;
  onClose: () => void;
  user: SessionUser;
  features: Features | null;
  /** كارت الحصة اللي اتداس عليه والوضع شغال — بيبقى هو «داخل فين» */
  targetCard: Card | null;
  onConsumeTargetCard: () => void;
  onAfterAttend: (sessionIds: string[]) => void;
  onOpenQuickRegister: (name: string) => void;
}) {
  const { open, onClose, features, targetCard, onConsumeTargetCard } = props;
  const canPay = !!features?.canRecordPayment;
  const canAttend = !!features?.canEditAttendance;

  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<{ id: string; name: string; code: string; grade: string | null }[]>([]);
  const [suggIdx, setSuggIdx] = useState(0);
  const [student, setStudent] = useState<SearchResult | null>(null);
  const [loadingStudent, setLoadingStudent] = useState(false);
  const [target, setTarget] = useState<WizTarget | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"CASH" | "WALLET">("CASH");
  const [surplusTo, setSurplusTo] = useState<"WALLET" | "CHANGE">("WALLET");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<AttendResult | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const againRef = useRef<HTMLButtonElement>(null);

  // فتح الوضع = تصفير + تركيز على خانة الاسم
  useEffect(() => {
    if (open) {
      setQuery(""); setSuggestions([]); setSuggIdx(0); setStudent(null); setTarget(null);
      setAmount(""); setMethod("CASH"); setSurplusTo("WALLET"); setDone(null);
      setTimeout(() => nameRef.current?.focus(), 150);
    }
  }, [open]);

  // دوسة على كارت حصة والوضع شغال → بقت هي الهدف
  useEffect(() => {
    if (open && targetCard) {
      setTarget({ src: "card", c: targetCard });
      onConsumeTargetCard();
    }
  }, [open, targetCard, onConsumeTargetCard]);

  // اقتراحات أثناء الكتابة
  useEffect(() => {
    const q = query.trim();
    if (!open || done || q.length < 2) { setSuggestions([]); return; }
    const t = setTimeout(() => {
      api<{ students?: { id: string; name: string; code: string; grade: string | null }[] }>(
        `/api/reception/search?suggest=1&q=${encodeURIComponent(q)}`, { silent: true },
      ).then((r) => {
        setSuggestions(r.students ?? []);
        setSuggIdx(0);
      }).catch(() => setSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [query, open, done]);

  const pickStudent = useCallback((id: string) => {
    setLoadingStudent(true);
    setSuggestions([]);
    api<SearchResult>(`/api/reception/search?studentId=${id}&balance=1`, { silent: true })
      .then((res) => {
        setStudent(res);
        setAmount("");
        // اختيار تلقائي: حصة واحدة مناسبة → هي الهدف على طول
        const o = res.kind === "UNIQUE" ? res.option : res.options?.find((x) => !x.alreadyAttended);
        if (o) {
          setTarget({ src: "option", o });
          // سلسلة الكيبورد: الاسم خلص → النقل لخانة «دفع كام؟» على طول
          setTimeout(() => amountRef.current?.focus(), 100);
        } else if (res.kind === "NEW") toast.info(res.message ?? "الطالب مش موجود — سجّله الأول.");
        else if (res.kind === "AMBIGUOUS" || res.kind === "MULTIPLE") toast.info(res.message ?? "اختار الحصة الصح.");
        else toast.info(res.message ?? "اختار حصة من الكروت اللي ورا لو محتاج.");
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : "فشل البحث."))
      .finally(() => setLoadingStudent(false));
  }, []);

  // ───────────────────────── أرقام الشاشة ─────────────────────────
  const options = student?.options ?? [];
  const kind = student?.kind;
  const price = target ? (target.src === "option" ? target.o.price : target.c.price) : 0;
  const balance = student?.balance ?? null;
  const debt = balance != null && balance < 0 ? -balance : 0;
  const amountPi = Math.round((parseFloat(amount) || 0) * 100);
  const walletPart = canPay && method === "WALLET"
    ? Math.min(amountPi, Math.max(balance ?? 0, 0))
    : 0;
  const cashPart = Math.max(0, amountPi - walletPart);
  const neededPreview = price + debt;
  const surplus = Math.max(0, cashPart - Math.max(0, neededPreview - walletPart));
  const mixed = walletPart > 0 && cashPart > 0;
  const readyToSubmit = !!student?.student && !!target && !busy && !done;
  const showSurplusKeys = canPay && !!student?.student && !!target && surplus > 0;

  const targetLabel = target
    ? target.src === "option"
      ? `${target.o.subject} — ${target.o.groupName} · ${formatTimeRange12(target.o.startTime, target.o.endTime)}`
      : `${target.c.subject} — ${target.c.groupName} · ${formatTimeRange12(target.c.startTime, target.c.endTime)}`
    : "";
  const targetGroupRegistered = (() => {
    if (!target || !student) return true;
    const gid = target.src === "option" ? target.o.groupId : target.c.groupId;
    return (student.registrations ?? []).some((r) => r.groupId === gid);
  })();
  const targetAttended = target?.src === "option" ? target.o.alreadyAttended : false;

  // ───────────────────────── التسجيل ─────────────────────────
  const submit = useCallback(async () => {
    if (!student || !target || busy) return;
    const t = target.src === "option" ? target.o : target.c;
    const tId: { sessionId: string } | { scheduleSlotId: string } | { groupId: string } =
      target.src === "card"
        ? (target.c.sessionId ? { sessionId: target.c.sessionId } : { scheduleSlotId: target.c.scheduleSlotId! })
        : (target.o.sessionId ? { sessionId: target.o.sessionId }
          : target.o.groupTargetId ? { groupId: target.o.groupTargetId }
            : target.o.scheduleSlotId ? { scheduleSlotId: target.o.scheduleSlotId }
              : { groupId: target.o.groupId });
    const needEnroll = !targetGroupRegistered && !!props.user && (student.canRegister ?? false);
    const pay = canPay && amountPi > 0
      ? { amount: +(amountPi / 100).toFixed(2), wallet: +(walletPart / 100).toFixed(2), surplusTo }
      : undefined;
    setBusy(true);
    try {
      const res = await api<AttendResult>("/api/reception/attend", {
        method: "POST",
        body: { studentId: student.student!.id, status: "PRESENT", targets: [tId], enroll: needEnroll || undefined, pay },
      });
      setDone(res);
      props.onAfterAttend([...new Set(res.results.map((r) => r.sessionId))]);
      setTimeout(() => againRef.current?.focus(), 100);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "التسجيل ماعجّش — جرب تاني.");
    } finally {
      setBusy(false);
    }
  }, [student, target, busy, targetGroupRegistered, amountPi, walletPart, surplusTo, canPay]);

  function nextStudent() {
    setDone(null);
    setStudent(null);
    setQuery("");
    setSuggestions([]);
    setSuggIdx(0);
    setTarget(null);
    setAmount("");
    setMethod("CASH");
    setSurplusTo("WALLET");
    setTimeout(() => nameRef.current?.focus(), 100);
  }

  // ───────────────────────── اختصارات الكيبورد ─────────────────────────
  // الوضع ده بيقبض التركيز: كل الاختصارات هنا بـcapture — Esc منه دايمًا.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      const inName = el === nameRef.current;

      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
      if (busy) return;

      // شاشة النتيجة: Enter = الطالب اللي بعده
      if (done) {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); nextStudent(); }
        return;
      }

      // الاقتراحات مفتوحة وخانة الاسم متركزة: ↑↓ بين الاقتراحات وEnter بيختار المظلل
      if (inName && suggestions.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault(); e.stopPropagation();
        setSuggIdx((i) => (e.key === "ArrowDown" ? (i + 1) % suggestions.length : (i - 1 + suggestions.length) % suggestions.length));
        return;
      }
      if (inName && suggestions.length > 0 && e.key === "Enter") {
        e.preventDefault(); e.stopPropagation();
        const s = suggestions[Math.min(suggIdx, suggestions.length - 1)];
        if (s) pickStudent(s.id);
        return;
      }

      // Enter في أي حتة = تأكيد (لما يكونوا جاهزين)
      if (e.key === "Enter" && readyToSubmit) {
        e.preventDefault(); e.stopPropagation();
        void submit();
        return;
      }

      if (typing) return; // باقي الاختصارات مش وأنت بتكتب

      // ↑↓ = اختيار الحصة من قايمة «داخل فين؟»
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length > 0 && student?.student) {
        e.preventDefault(); e.stopPropagation();
        const cur = target?.src === "option" ? options.findIndex((o) => o.id === target.o.id) : -1;
        const next = e.key === "ArrowDown" ? (cur + 1) % options.length : (cur - 1 + options.length) % options.length;
        setTarget({ src: "option", o: options[next] });
        return;
      }
      // ←→ = تبديل طريقة الدفع
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && canPay && student?.student && target) {
        e.preventDefault(); e.stopPropagation();
        setMethod((m) => (m === "CASH" ? "WALLET" : "CASH"));
        return;
      }
      // 1/2 = كاش/محفظة · 3/4 = الباقي
      if (e.key === "1" && canPay) { e.preventDefault(); setMethod("CASH"); return; }
      if (e.key === "2" && canPay) { e.preventDefault(); setMethod("WALLET"); return; }
      if (e.key === "3" && showSurplusKeys) { e.preventDefault(); setSurplusTo("WALLET"); return; }
      if (e.key === "4" && showSurplusKeys) { e.preventDefault(); setSurplusTo("CHANGE"); return; }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, busy, done, suggestions, suggIdx, pickStudent, readyToSubmit, submit, options, target, student?.student, canPay, showSurplusKeys, onClose]);

  if (!open || typeof document === "undefined") return null;

  // Portal لـbody: الغطاء والكارت لازم يثبتوا على الشاشة كلها — لو اتصيروا جوه
  // الشل (فيه transform) بيبقوا مقيودين بمنطقة الشل بدل الشاشة.
  return createPortal(
    <>
      {/* الغطاء: dim على الشاشة كلها — من غير اعتراض النقر، الكروت ورا تفضل شغالة */}
      <div aria-hidden className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1.5px] pointer-events-none" />

      {/* كارت التسجيل الكاملة — هيدر + جسم + فوتر ثابت */}
      <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center sm:p-6 pointer-events-none">
        <div
          className="pointer-events-auto nk-sheet-full w-full max-w-2xl mx-auto sm:my-auto flex flex-col rounded-none sm:rounded-3xl border-0 sm:border-2 border-[color:var(--c-primary)] bg-card shadow-2xl overflow-hidden"
          role="dialog" aria-modal="true" aria-label="بداية التسجيل"
        >
          {/* ===== الهيدر ===== */}
          <div className="shrink-0 flex items-center gap-2 nk-brand-bg text-white px-4 py-3">
            <Zap className="w-4.5 h-4.5" />
            <h2 className="font-extrabold text-sm sm:text-base">بداية التسجيل</h2>
            <span className="hidden md:inline text-[10px] font-bold opacity-80 truncate">دوس على أي حصة ورا عشان تغيّر «داخل فين» — والكيبورد بيمشي في كل حتة ↓</span>
            <button onClick={onClose} aria-label="إغلاق (Esc)" className="ms-auto rounded-full bg-white/15 p-1.5 hover:bg-white/25 transition">
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* ===== الجسم ===== */}
          <div className="flex-1 overflow-y-auto nk-scroll p-4 sm:p-5 space-y-5">
            {done ? (
              /* ---------- كارت النتيجة ---------- */
              <div className="space-y-4">
                <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3.5 text-emerald-800 dark:text-emerald-200">
                  <CheckCircle2 className="w-8 h-8 shrink-0" />
                  <div>
                    <p className="font-black text-lg">تم التسجيل ✅</p>
                    <p className="text-xs font-bold">
                      {done.student?.name} — {done.results[0]?.subject}
                      {done.autoOpened?.length ? " · الحصة اتفتحت لوحدها" : ""}
                    </p>
                  </div>
                </div>
                {done.pay && !done.pay.replay && (
                  <div className="rounded-2xl border border-border bg-muted/40 p-4 space-y-2 text-sm font-bold">
                    <p className="flex justify-between"><span>تحميل الحصة</span><span className="nk-num">{egp(done.results[0]?.charged ?? 0)} ج</span></p>
                    {done.pay.walletUsed > 0 && <p className="flex justify-between"><span>اتسدد من المحفظة</span><span className="nk-num">{egp(done.pay.walletUsed)} ج</span></p>}
                    {done.pay.cash > 0 && (
                      <p className="flex justify-between">
                        <span>كاش {done.pay.receipt ? `— إيصال ${done.pay.receipt.number}` : ""}</span>
                        <span className="nk-num">{egp(done.pay.cash)} ج</span>
                      </p>
                    )}
                    {done.pay.change > 0 && (
                      <p className="flex justify-between text-amber-700 dark:text-amber-400">
                        <span className="inline-flex items-center gap-1"><CircleDollarSign className="w-4 h-4" /> يرد للولي فكًّا (مش متسجل)</span>
                        <span className="nk-num">{egp(done.pay.change)} ج</span>
                      </p>
                    )}
                    {done.pay.balanceAfter != null && (
                      <p className="flex justify-between border-t border-border pt-2"><span>رصيد الطالب بعد العملية</span><span className="nk-num">{egp(done.pay.balanceAfter)} ج</span></p>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* ---------- ① الطالب ---------- */}
                <section aria-label="الطالب">
                  <StepHead n={1} label="الطالب" hint="اسم / كود / موبايل ولي الأمر" />
                  <div className="relative">
                    <div className="relative">
                      <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-muted-foreground pointer-events-none" />
                      <input
                        ref={nameRef}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="مثال: أحمد محمد علي"
                        className="w-full h-13 rounded-xl border-2 border-input bg-card pr-10 pl-3.5 font-bold text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      {loadingStudent && <Loader2 className="w-4 h-4 animate-spin absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />}
                    </div>
                    {suggestions.length > 0 && (
                      <ul className="absolute z-10 top-full mt-1 inset-x-0 rounded-2xl border bg-card shadow-lg overflow-hidden max-h-56 overflow-y-auto nk-scroll" role="listbox" aria-label="اقتراحات الطلاب">
                        {suggestions.map((s, i) => (
                          <li key={s.id} role="option" aria-selected={i === suggIdx}>
                            <button type="button" onClick={() => pickStudent(s.id)}
                              onMouseEnter={() => setSuggIdx(i)}
                              className={cn("w-full text-right px-3 py-2.5 flex items-center justify-between gap-2 transition", i === suggIdx ? "bg-muted" : "hover:bg-muted/60")}>
                              <span className="text-sm font-extrabold truncate">{s.name}</span>
                              <span className="text-[11px] font-bold text-muted-foreground whitespace-nowrap">كود {s.code}{s.grade ? ` · ${s.grade}` : ""}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>

                {/* الطالب المختار */}
                {student?.student && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2">
                    <span className="font-extrabold text-sm">{student.student.name}</span>
                    <span className="text-[11px] font-bold text-muted-foreground">كود {student.student.code}</span>
                    {student.student.gradeName && <span className="text-[11px] font-bold text-muted-foreground">{student.student.gradeName}</span>}
                    {balance != null && (
                      <span className={cn("ms-auto text-xs font-extrabold rounded-full px-2.5 py-1 border nk-num",
                        balance < 0 ? "bg-rose-50 border-rose-200 text-rose-700" : "bg-emerald-50 border-emerald-200 text-emerald-700")}>
                        رصيده {egp(balance)} ج
                      </span>
                    )}
                  </div>
                )}

                {/* طالب مش موجود → تسجيل جديد */}
                {kind === "NEW" && (
                  <button onClick={() => { props.onOpenQuickRegister(query.trim()); onClose(); }}
                    className="w-full h-12 rounded-xl border-2 border-dashed border-[color:var(--c-primary)] text-[color:var(--c-primary)] font-extrabold text-sm inline-flex items-center justify-center gap-2 hover:bg-muted transition">
                    <UserPlus className="w-4.5 h-4.5" /> الطالب مش موجود — تسجيل طالب جديد
                  </button>
                )}

                {/* أسماء متشابهة */}
                {kind === "AMBIGUOUS" && (student?.students?.length ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-extrabold text-muted-foreground">{student?.message}</p>
                    {(student?.students ?? []).map((s) => (
                      <button key={s.id} onClick={() => pickStudent(s.id)}
                        className="w-full rounded-xl border border-border bg-card px-3 py-2.5 flex items-center justify-between hover:bg-muted transition">
                        <span className="text-sm font-extrabold">{s.name}</span>
                        <span className="text-[11px] font-bold text-muted-foreground">كود {s.code}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* ---------- ② داخل فين؟ ---------- */}
                {student?.student && (options.length > 0 || target) && (
                  <section aria-label="داخل فين">
                    <StepHead n={2} label="داخل فين؟" hint="حصص النهاردة بتاعته — والسعر على كل واحدة" />
                    <div role="radiogroup" aria-label="اختيار الحصة" className="space-y-1.5">
                      {target?.src === "card" && (
                        <button onClick={() => setTarget({ src: "card", c: target.c })}
                          role="radio" aria-checked={true}
                          className="w-full rounded-xl nk-brand-bg text-white border border-transparent px-3 py-2.5 flex items-center justify-between gap-2 text-start">
                          <span className="text-xs font-extrabold flex items-center gap-1.5 min-w-0">
                            <BookOpen className="w-4 h-4 shrink-0" />
                            <span className="truncate">{target.c.subject} — {target.c.groupName}</span>
                          </span>
                          <span className="text-[10px] font-bold opacity-90 whitespace-nowrap nk-num">
                            {formatTimeRange12(target.c.startTime, target.c.endTime)} · {egp(target.c.price)} ج
                          </span>
                        </button>
                      )}
                      {options.map((o) => {
                        const active = target?.src === "option" && target.o.id === o.id;
                        return (
                          <button key={o.id} onClick={() => setTarget({ src: "option", o })}
                            role="radio" aria-checked={active}
                            className={cn(
                              "w-full rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-start transition",
                              active ? "nk-brand-bg text-white border-transparent" : "border-border bg-card hover:bg-muted",
                            )}>
                            <span className="text-xs font-extrabold flex items-center gap-1.5 min-w-0">
                              {active
                                ? <CheckCircle2 className="w-4 h-4 shrink-0" />
                                : <BookOpen className="w-4 h-4 shrink-0 opacity-60" />}
                              <span className="truncate">{o.subject} — {o.groupName}</span>
                            </span>
                            <span className={cn("text-[10px] font-bold whitespace-nowrap flex items-center gap-1 nk-num", active ? "opacity-90" : "text-muted-foreground")}>
                              <Clock className="w-3 h-3" /> {formatTimeRange12(o.startTime, o.endTime)} · {egp(o.price)} ج
                              {o.alreadyAttended ? " · حضر ✅" : o.registered ? "" : " · مش مسجل"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {targetAttended && (
                      <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400 mt-1.5">
                        الطالب حضر الحصة دي خلاص — التسجيل تاني مش هيعمل ازدواج، لو عايز تغيّر الحالة استخدم الكارت.
                      </p>
                    )}
                    {!targetGroupRegistered && target && (
                      <p className="text-[11px] font-bold text-sky-700 dark:text-sky-400 mt-1.5">
                        الطالب مش مسجل في المجموعة دي — هيضاف ويحضر في نفس الخطوة.
                      </p>
                    )}
                  </section>
                )}
                {student?.student && options.length === 0 && !target && kind !== "NEW" && kind !== "AMBIGUOUS" && (
                  <p className="text-xs font-bold text-muted-foreground rounded-xl bg-muted/40 px-3 py-2.5">
                    {student.message ?? "مفيش حصة مناسبة ليه النهاردة"} — دوس على أي كارت حصة ورا عشان تسجّله فيها.
                  </p>
                )}

                {/* ---------- ③ الدفع ---------- */}
                {student?.student && target && canAttend && (
                  <section aria-label="الدفع">
                    <StepHead n={3} label="الدفع" hint="سعر الحصة ظاهر فوق الخانة — الفرق واضح" />
                    {canPay ? (
                      <div className="rounded-2xl border-2 border-border p-3.5 space-y-3">
                        {/* سعر الحصة فوق خانة الدفع — الفرق واضح على طول */}
                        <div className="flex items-center justify-between rounded-xl bg-muted/60 px-3 py-2">
                          <span className="text-xs font-extrabold text-muted-foreground flex items-center gap-1.5">
                            <GraduationCap className="w-4 h-4" /> سعر الحصة
                          </span>
                          <span className="text-lg font-black nk-num nk-brand-text">{egp(price)} ج</span>
                        </div>
                        <label className="block space-y-1">
                          <span className="text-xs font-extrabold text-muted-foreground">دفع كام؟</span>
                          <input
                            ref={amountRef}
                            inputMode="decimal"
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            placeholder={String(Math.round(price / 100))}
                            className="w-full h-13 rounded-xl border-2 border-input bg-card px-3.5 font-black text-xl nk-num focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                        </label>
                        {amountPi > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                            {walletPart > 0 && <span className="rounded-full bg-sky-50 border border-sky-200 text-sky-700 px-2.5 py-1 nk-num">محفظة {egp(walletPart)} ج</span>}
                            {cashPart > 0 && <span className="rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 px-2.5 py-1 nk-num">كاش {egp(cashPart)} ج</span>}
                            {mixed && <span className="text-muted-foreground">المحفظة مش كفاية — هيتقطع المتاح والباقي كاش.</span>}
                            {surplus > 0 && <span className="text-amber-700 dark:text-amber-400 nk-num">الباقي {egp(surplus)} ج</span>}
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-1.5">
                          <button onClick={() => setMethod("CASH")} aria-pressed={method === "CASH"}
                            className={cn("h-11 rounded-xl border-2 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition",
                              method === "CASH" ? "nk-brand-bg text-white border-transparent" : "border-border bg-card hover:bg-muted")}>
                            <Banknote className="w-4 h-4" /> كاش
                          </button>
                          <button onClick={() => setMethod("WALLET")} aria-pressed={method === "WALLET"}
                            className={cn("h-11 rounded-xl border-2 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition",
                              method === "WALLET" ? "nk-brand-bg text-white border-transparent" : "border-border bg-card hover:bg-muted")}>
                            <WalletIcon className="w-4 h-4" /> من المحفظة
                          </button>
                        </div>
                        {/* الباقي يروح فين — بس لما فعلاً فيه كاش زايد عن المستحق */}
                        {surplus > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-xs font-extrabold text-muted-foreground">الباقي ({egp(surplus)} ج) يروح فين؟</p>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button onClick={() => setSurplusTo("WALLET")} aria-pressed={surplusTo === "WALLET"}
                                className={cn("h-11 rounded-xl border-2 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition",
                                  surplusTo === "WALLET" ? "nk-brand-bg text-white border-transparent" : "border-border bg-card hover:bg-muted")}>
                                <WalletIcon className="w-4 h-4" /> يتحفظ في محفظته
                              </button>
                              <button onClick={() => setSurplusTo("CHANGE")} aria-pressed={surplusTo === "CHANGE"}
                                className={cn("h-11 rounded-xl border-2 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition",
                                  surplusTo === "CHANGE" ? "nk-brand-bg text-white border-transparent" : "border-border bg-card hover:bg-muted")}>
                                <CircleDollarSign className="w-4 h-4" /> يرد للولي فكًّا
                              </button>
                            </div>
                          </div>
                        )}
                        <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
                          من غير مبلغ؟ سيب الخانة فاضية — هيتحضر ويحمل على حسابه ويتسدد من رصيده لو عندك.
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs font-bold text-muted-foreground rounded-2xl border-2 border-border p-3.5">
                        تسجيل حضور بدون دفع — تسجيل الدفعات بصلاحية منفصلة عندك مش مفعّلة.
                      </p>
                    )}
                  </section>
                )}
                {student?.student && target && !canAttend && (
                  <p className="text-xs font-bold text-rose-600 dark:text-rose-400">
                    تسجيل الحضور محتاج صلاحية «تعديل الحضور» — كلّم المدير.
                  </p>
                )}
              </>
            )}
          </div>

          {/* ===== الفوتر الثابت: الاختصارات + زر التأكيد ===== */}
          <div className="shrink-0 border-t border-border bg-card px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 space-y-2.5">
            {!done && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-hidden>
                <Kbd k="Enter" label={done ? "طالب تاني" : "تأكيد"} />
                {!done && options.length > 0 && <Kbd k="↑↓" label="اختيار الحصة" />}
                {canPay && !done && student?.student && <Kbd k="1/2" label="كاش / محفظة" />}
                {showSurplusKeys && <Kbd k="3/4" label="الباقي" />}
                <Kbd k="Esc" label="خروج" />
              </div>
            )}
            {done ? (
              <div className="flex gap-2">
                <button ref={againRef} onClick={nextStudent}
                  className="flex-1 h-12 rounded-xl nk-brand-bg text-white font-extrabold text-sm active:scale-[0.99] transition">
                  تسجيل طالب تاني <span className="opacity-80">(Enter)</span>
                </button>
                <button onClick={onClose}
                  className="h-12 rounded-xl border-2 border-border bg-card px-5 font-extrabold text-sm hover:bg-muted transition">
                  خلص
                </button>
              </div>
            ) : (
              <button onClick={() => void submit()} disabled={!readyToSubmit}
                className="w-full h-14 rounded-2xl nk-brand-bg text-white font-black text-base shadow-lg active:scale-[0.99] transition disabled:opacity-50 inline-flex items-center justify-center gap-2">
                {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <CheckCircle2 className="w-5 h-5" />}
                {busy ? "جاري التسجيل..."
                  : !student?.student ? "اختار الطالب الأول"
                    : !target ? "اختار الحصة (دوس على كارت ورا أو ↑↓)"
                      : `تسجيل الحضور — ${targetLabel}`}
              </button>
            )}
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
