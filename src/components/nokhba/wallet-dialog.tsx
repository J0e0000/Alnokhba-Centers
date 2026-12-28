"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Wallet, Plus, BanknoteArrowDown, Scale, CheckCircle2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api } from "./lib";

/** عرض قرش كجنيه منسق (نفس منطق fmtEGP في reception بدون تصديرها) */
function fmtEGP(pi: number | null | undefined): string {
  const v = (pi ?? 0) / 100;
  return v.toLocaleString("en-EG", { minimumFractionDigits: v % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

/* ============================================================
   دايلوج محفظة الطالب C (§3-§4) — بيتفتح من زرار «محفظة» جنب اسم الطالب
   في شاشة الكاشير. سريع وبأقل ضغطات:
     • سداد أجرة الحصة من المحفظة — كارت أخضر/أحمر حسب كفاية الرصيد
     • شحن المحفظة (نقد/فودافون/انستاباي) — اختياري استثنائي
     • صرف رصيد نقدي للطالب
     • تسوية محفظة إدارية (مدير بس)
============================================================ */

type WalletData = {
  student: { id: string; name: string; code: string };
  balance: number; // قرش
  recent: { id: string; type: string; amount: number; method: string | null; reason: string | null; createdAt: string }[];
};

export function WalletDialog(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  studentId: string;
  studentName: string;
  /** سعر حصة اليوم الحالية (قرش) — لو موجود نعرض كارت كفاية الرصيد + سداد من المحفظة */
  lessonPricePi?: number | null;
  lessonLabel?: string | null;
  /** §5 تمن الحصة الجاهز للصرف (قرش) — بيملى خانة الصرف تلقائيًا أول ما تفتحها */
  defaultWithdrawPi?: number | null;
  /** استدعاء حضور + سداد من المحفظة (payMode WALLET) — الرحلة للسيرفر في مستدعي الأب */
  onLessonPayFromWallet?: () => Promise<void>;
  lessonPayBusy?: boolean;
  canSettle: boolean;
  /** بنود المالك 28/12 (بند ٤-و): الشحن للمدير بس — زرار الإضافة مخفي لغيره */
  canAdd?: boolean;
  onBalanceChanged?: () => void;
}) {
  const { open, onOpenChange, studentId, studentName, lessonPricePi, lessonLabel, defaultWithdrawPi, onLessonPayFromWallet, lessonPayBusy, canSettle, canAdd = true, onBalanceChanged } = props;
  const [data, setData] = useState<WalletData | null>(null);
  const [loading, setLoading] = useState(false);
  // بنود المالك 28/12 (بند ٤-هـ): المحفظة بتفتح على السحب على طول — والرجوع للاختيار جوه الدايلوج.
  // ده عكس قرار بند ٥ من مراجعة 28/12، والمالك هو اللي طلبه صريح (بند ٤-هـ) — التعليق ده للجيل الجاي:
  // ماترجعش الافتراضي لـ"menu" غير بقرار مالك جديد.
  const [tab, setTab] = useState<"menu" | "lesson" | "add" | "withdraw" | "settle">("withdraw");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"CASH" | "VODAFONE" | "INSTAPAY">("CASH");
  const [settleDir, setSettleDir] = useState<"credit" | "debt">("credit");
  const [busyKey, setBusyKey] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api<WalletData>(`/api/wallet?studentId=${studentId}`);
      setData(d);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "تعذر تحميل المحفظة.");
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    // بنود المالك 28/12 (بند ٤-هـ): بيفتح على السحب مباشرة — الاختيار (menu) لسه متاح من زرار الرجوع
    if (open) { setTab("withdraw"); setAmount(defaultWithdrawPi ? String(defaultWithdrawPi / 100) : ""); void load(); }
  }, [open, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const balance = data?.balance ?? null;
  const sufficient = lessonPricePi != null && balance != null && balance >= lessonPricePi;

  async function post(action: string, body: Record<string, unknown>) {
    const key = `${action}-${Date.now()}`;
    setBusyKey(key);
    try {
      const res = await api<{ ok: boolean; balanceAfter: number; amount: number; receipt?: { id: string; number: string } | null; replayed?: boolean }>("/api/wallet", {
        method: "POST",
        body: { action, studentId, idemKey: `${studentId}:${key}:${Math.random().toString(36).slice(2, 8)}`, ...body },
      });
      if (res.replayed) toast.info("العملية دي اتسجلت قبل كده بنفس اللمسة — مفيش ازدواج ✅");
      await load();
      onBalanceChanged?.();
      return res;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في عملية المحفظة.");
      return null;
    } finally {
      setBusyKey("");
    }
  }

  if (!open) return null;

  const amountPi = Math.round((parseFloat(amount) || 0) * 100);
  const validAmount = amountPi > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-3" onClick={() => onOpenChange(false)}>
      <div className="w-full max-w-md rounded-2xl border bg-card shadow-xl max-h-[92vh] overflow-y-auto nk-scroll" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2 min-w-0">
            <span className="rounded-lg bg-muted p-1.5"><Wallet className="w-4 h-4" /></span>
            <div className="min-w-0">
              <p className="font-extrabold text-sm truncate">محفظة {studentName}</p>
              <p className="text-[11px] font-bold text-muted-foreground">C Wallet — اختيارية واستثنائية، مش الافتراضي</p>
            </div>
          </div>
          <span className={cn("font-extrabold text-sm rounded-full px-2.5 py-1", balance == null ? "bg-muted" : balance < 0 ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700")}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : `${fmtEGP(balance)} ج`}
          </span>
        </div>

        <div className="p-3 space-y-3">
          {/* ── شاشة الاختيار (بند ٥) — بتفتح الأول: إضافة أو سحب، وسداد الحصة لو فيه حصة ── */}
          {tab === "menu" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                {lessonPricePi != null && (
                  <button
                    onClick={() => setTab("lesson")}
                    className={cn("col-span-2 rounded-xl border-2 p-4 text-start font-extrabold transition active:scale-[0.99]", sufficient ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-900" : "border-border bg-card hover:bg-muted")}
                    aria-label="سداد أجرة الحصة من المحفظة"
                  >
                    <span className="flex items-center gap-2 text-sm"><Wallet className="w-4.5 h-4.5 nk-brand-text" />سداد أجرة الحصة</span>
                    <span className="block text-[11px] font-bold text-muted-foreground mt-1">
                      {lessonLabel ? `${lessonLabel} — ` : ""}{fmtEGP(lessonPricePi)} ج · الرصيد {sufficient ? "كافي" : "مش كافي"}
                    </span>
                  </button>
                )}
                {canAdd && (
                  <button
                    onClick={() => setTab("add")}
                    className="rounded-xl border-2 border-border bg-card p-4 text-start font-extrabold transition hover:bg-muted active:scale-[0.99]"
                    aria-label="إضافة رصيد للمحفظة"
                  >
                    <span className="flex items-center gap-2 text-sm"><Plus className="w-4.5 h-4.5 text-emerald-600" />إضافة رصيد</span>
                    <span className="block text-[11px] font-bold text-muted-foreground mt-1">الطالب دفع فلوس في محفظته (كاش/فودافون/انستاباي)</span>
                  </button>
                )}
                <button
                  onClick={() => { if (defaultWithdrawPi && !amount) setAmount(String(defaultWithdrawPi / 100)); setTab("withdraw"); }}
                  className="rounded-xl border-2 border-border bg-card p-4 text-start font-extrabold transition hover:bg-muted active:scale-[0.99]"
                  aria-label="سحب رصيد نقدي للطالب"
                >
                  <span className="flex items-center gap-2 text-sm"><BanknoteArrowDown className="w-4.5 h-4.5 nk-brand-text" />سحب رصيد</span>
                  <span className="block text-[11px] font-bold text-muted-foreground mt-1">صرف نقدي للطالب من رصيده</span>
                </button>
              </div>
              {canSettle && (
                <button onClick={() => setTab("settle")} className="w-full text-[11px] font-extrabold text-muted-foreground hover:text-foreground underline">
                  تسوية إدارية استثنائية (مدير)
                </button>
              )}
            </>
          )}

          {/* ── شريط رجوع للاختيار لما تكون في فورم ── */}
          {tab !== "menu" && (
            <div className="flex gap-1.5 px-0">
              <button onClick={() => setTab("menu")} className="rounded-lg border border-border px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-muted shrink-0">
                ← رجوع
              </button>
              <div className="flex gap-1.5 flex-1 overflow-x-auto nk-scroll">
                {(["lesson", "add", "withdraw"] as const).filter((k) => (k === "lesson" ? lessonPricePi != null : k === "add" ? canAdd : true)).map((k) => (
                  <button key={k} onClick={() => { setTab(k); if (k === "withdraw" && !amount && defaultWithdrawPi) setAmount(String(defaultWithdrawPi / 100)); }}
                    className={cn("rounded-lg px-3 py-1.5 text-xs font-extrabold whitespace-nowrap transition", tab === k ? "nk-brand-bg text-white" : "border border-border hover:bg-muted")}>
                    {k === "lesson" ? "سداد الحصة" : k === "add" ? "إضافة" : "سحب"}
                  </button>
                ))}
                {canSettle && (
                  <button onClick={() => setTab("settle")}
                    className={cn("rounded-lg px-3 py-1.5 text-xs font-extrabold whitespace-nowrap transition", tab === "settle" ? "nk-brand-bg text-white" : "border border-border hover:bg-muted")}>
                    تسوية
                  </button>
                )}
              </div>
            </div>
          )}
          {/* ── سداد الحصة من المحفظة (§3A) ── */}
          {tab === "lesson" && (
            lessonPricePi == null ? (
              <p className="text-xs font-bold text-muted-foreground px-1">مفيش حصة محددة لسدادها من المحفظة — سجل الحضور الأول واختار الحصة.</p>
            ) : (
              <>
                <div className={cn("rounded-xl border p-3 flex items-center justify-between gap-2", sufficient ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-900" : "border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-900")}>
                  <div className="text-sm font-extrabold flex items-center gap-2">
                    {sufficient ? <CheckCircle2 className="w-5 h-5 text-emerald-600" /> : <XCircle className="w-5 h-5 text-rose-600" />}
                    {sufficient ? "الرصيد كافي للسداد" : "الرصيد مش كافي"}
                  </div>
                  <div className="text-xs font-bold text-muted-foreground text-left">
                    الأجرة {fmtEGP(lessonPricePi)} ج {lessonLabel ? `· ${lessonLabel}` : ""}
                    <br />بعد السداد: {fmtEGP(Math.max((balance ?? 0) - (lessonPricePi ?? 0), 0) - Math.max(0, (lessonPricePi ?? 0) - (balance ?? 0)))} ج
                  </div>
                </div>
                <button
                  disabled={!sufficient || lessonPayBusy || !!busyKey}
                  onClick={async () => { await onLessonPayFromWallet?.(); }}
                  className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2 active:scale-[0.99] transition"
                >
                  {lessonPayBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wallet className="w-4 h-4" />}
                  سجّل حضور + سداد من المحفظة ({fmtEGP(lessonPricePi)} ج)
                </button>
                {!sufficient && <p className="text-[11px] font-bold text-rose-600">سجل حضور عادي وسدد كاش، أو اشحن المحفظة الأول من التاب اللي جنبه.</p>}
              </>
            )
          )}

          {/* ── شحن المحفظة (§3B) ── */}
          {tab === "add" && (
            <>
              <input inputMode="decimal" placeholder="المبلغ بالجنيه — مثال: 100" value={amount} onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-xl border border-border bg-card px-3 py-3 text-sm font-extrabold" />
              <div className="flex gap-1.5">
                {(["CASH", "VODAFONE", "INSTAPAY"] as const).map((m) => (
                  <button key={m} onClick={() => setMethod(m)}
                    className={cn("flex-1 rounded-lg px-2 py-2 text-xs font-extrabold transition", method === m ? "nk-brand-bg text-white" : "border border-border hover:bg-muted")}>
                    {m === "CASH" ? "كاش" : m === "VODAFONE" ? "فودافون" : "انستاباي"}
                  </button>
                ))}
              </div>
              <button disabled={!validAmount || busyKey === "add"} onClick={async () => {
                const res = await post("add", { amountEgp: amount, method });
                if (res) { toast.success(`اتشحن ${fmtEGP(res.amount)} ج في المحفظة${res.receipt ? ` — إيصال ${res.receipt.number}` : ""} ✅`); setAmount(""); }
              }} className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2">
                {busyKey === "add" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} شحن المحفظة
              </button>
            </>
          )}

          {/* ── صرف نقدي من الرصيد (§3 استثناء) ── */}
          {tab === "withdraw" && (
            <>
              <p className="text-[11px] font-bold text-muted-foreground px-1">بيرجّع للطالب فلوسه من الرصيد كاش — بيتحسب صادر في خزنة اليوم.</p>
              {!!defaultWithdrawPi && (
                <p className="text-[11px] font-extrabold text-emerald-700 dark:text-emerald-400 px-1">
                  تمن الحصة الجاهز: <b className="nk-num">{fmtEGP(defaultWithdrawPi)}</b> ج — اتملى تلقائي، ويقدر يعدّله.
                </p>
              )}
              <input inputMode="decimal" placeholder="المبلغ بالجنيه" value={amount} onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-xl border border-border bg-card px-3 py-3 text-sm font-extrabold" />
              <button disabled={!validAmount || busyKey === "withdraw"} onClick={async () => {
                const res = await post("withdraw", { amountEgp: amount });
                if (res) { toast.success(`اتصرف ${fmtEGP(res.amount)} ج من المحفظة نقدًا ✅`); setAmount(""); }
              }} className="w-full rounded-xl border-2 border-border font-extrabold px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2 hover:bg-muted">
                {busyKey === "withdraw" ? <Loader2 className="w-4 h-4 animate-spin" /> : <BanknoteArrowDown className="w-4 h-4" />} صرف نقدي للطالب
              </button>
            </>
          )}

          {/* ── تسوية المحفظة الإدارية (§4 — مدير بس) ── */}
          {tab === "settle" && (
            <>
              <p className="text-[11px] font-bold text-muted-foreground px-1">تسوية استثنائية مسجلة بالتدقيق — مش بتدخل في سير الحضور/التحصيل العادي.</p>
              <div className="flex gap-1.5">
                <button onClick={() => setSettleDir("credit")} className={cn("flex-1 rounded-lg px-2 py-2 text-xs font-extrabold", settleDir === "credit" ? "nk-brand-bg text-white" : "border border-border")}>تصفير رصيد زائد</button>
                <button onClick={() => setSettleDir("debt")} className={cn("flex-1 rounded-lg px-2 py-2 text-xs font-extrabold", settleDir === "debt" ? "nk-brand-bg text-white" : "border border-border")}>سداد مديونية</button>
              </div>
              <input inputMode="decimal" placeholder="المبلغ بالجنيه" value={amount} onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-xl border border-border bg-card px-3 py-3 text-sm font-extrabold" />
              <button disabled={!validAmount || busyKey === "settle"} onClick={async () => {
                const res = await post("settle", { amountEgp: amount, direction: settleDir });
                if (res) { toast.success(`تمت تسوية المحفظة (${fmtEGP(res.amount)} ج) ومسجلة بالتدقيق ✅`); setAmount(""); }
              }} className="w-full rounded-xl border-2 border-border font-extrabold px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2 hover:bg-muted">
                {busyKey === "settle" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Scale className="w-4 h-4" />} تنفيذ التسوية
              </button>
            </>
          )}

          {/* ── آخر الحركات ── */}
          {data && data.recent.length > 0 && (
            <div className="pt-1 border-t border-border">
              <p className="text-[11px] font-extrabold text-muted-foreground px-1 pt-2">آخر الحركات المالية</p>
              <div className="max-h-36 overflow-y-auto nk-scroll mt-1 space-y-1">
                {data.recent.map((t) => (
                  <div key={t.id} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-bold hover:bg-muted/60">
                    <span className="truncate max-w-[65%]">{t.reason ?? t.type}</span>
                    <span className={cn("font-extrabold", t.amount < 0 ? "text-rose-600" : "text-emerald-600")}>{t.amount < 0 ? "−" : "+"}{fmtEGP(t.amount)} ج</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
