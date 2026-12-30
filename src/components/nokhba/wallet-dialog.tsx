"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Wallet, Plus, BanknoteArrowDown, Scale, CheckCircle2, XCircle, X, HelpCircle, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, formatDateTimeAR } from "./lib";

/** عرض قرش كجنيه منسق — أرقام لاتينية موحدة (بند ٦) */
function fmtEGP(pi: number | null | undefined): string {
  const v = (pi ?? 0) / 100;
  return v.toLocaleString("en-EG", { minimumFractionDigits: v % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

/* ============================================================
   بند ٦ — بانل محفظة الطالب C (يتعوض عن المودال القديم خالص)
   ------------------------------------------------------------
   - ديسكتوب: بانل بينزل من فوق (top sheet) ثابت — القايمة اللي تحته
     بتسكرول عادي والبانل واقف مكانه مش بيختفي.
   - موبايل: شيت من تحت (bottom sheet).
   - الهيدر: اسم الطالب + الكود + شارة المجموعة (بدون أي سطر إضافي).
   - كارت الرصيد: رقم كبير 32px + «الرصيد الحالي» أو «مستحق عليه» +
     تاريخ آخر حركة جنبه.
   - ٤ أزرار بنفس المقاس: إضافة / سحب / سداد الحصة / تسوية —
     سداد الحصة أساسي كحلي والباقي أوتلاين. «رجوع» اتشال وX في الهيدر.
   - الشرح الطويل اتشال — سطر رمادي 12px تحت زرار السداد (أو أيقونة ؟).
   - خانة المبلغ: ليبل «المبلغ» فوق و«ج.م» جواها — القيمة بتبدأ فاضية.
   - آخر العمليات: آخر ٣ حركات (تاريخ، نوع، مبلغ ملون) + لينك «كل العمليات».
   - كل قسم مفصول بخط رفيع · حشو 24px متساوي · عنوان 18px bold · نص 14px.
============================================================ */

type WalletData = {
  student: { id: string; name: string; code: string };
  /** بند ٦: شارات المجموعات النشطة للهيدر */
  groups?: string[];
  balance: number; // قرش
  /** بند ٢ (٣٠ ديسمبر): المستحق فوق الحد المسموح (قرش) — محسوب من الرصيد وبيتقاص أول ما يتشحن */
  overLimitPi?: number;
  recent: { id: string; type: string; amount: number; method: string | null; reason: string | null; createdAt: string }[];
};

const TXN_LABEL: Record<string, string> = {
  PAYMENT: "سداد / شحن",
  REFUND: "صرف نقدي",
  ADJUSTMENT: "تسوية",
  CHARGE: "تحميل حصة",
};

export function WalletDialog(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  studentId: string;
  studentName: string;
  /** سعر حصة اليوم الحالية (قرش) — لو موجود نعرض سداد من المحفظة */
  lessonPricePi?: number | null;
  lessonLabel?: string | null;
  /** @deprecated بند ٦: الخانة بتبدأ فاضية دايمًا — المتغير ده متجاهل عمدًا */
  defaultWithdrawPi?: number | null;
  /** استدعاء حضور + سداد من المحفظة (payMode WALLET) — الرحلة للسيرفر في مستدعي الأب */
  onLessonPayFromWallet?: () => Promise<void>;
  lessonPayBusy?: boolean;
  canSettle: boolean;
  /** بنود المالك 28/12 (بند ٤-و): الشحن للمدير بس — زرار الإضافة مخفي لغيره */
  canAdd?: boolean;
  onBalanceChanged?: () => void;
  /** بند ٦: لينك «كل العمليات» — لو المستدعي مافهمّهوش، اللينك بيختفي */
  onViewAll?: () => void;
}) {
  const { open, onOpenChange, studentId, studentName, lessonPricePi, lessonLabel, onLessonPayFromWallet, lessonPayBusy, canSettle, canAdd = true, onBalanceChanged, onViewAll } = props;
  const [data, setData] = useState<WalletData | null>(null);
  const [loading, setLoading] = useState(false);
  // بند ٦: مفيش تابات ولا «رجوع» — زرار بيفتح فورمه جوه نفس البانل، وX في الهيدر يقفل الكل
  const [active, setActive] = useState<"add" | "withdraw" | "settle" | "lesson" | null>(null);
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
    // بند ٦: كل فتح = بانل نضيف والخانة فاضية (مش ٨٩ ولا أي رقم جاهز)
    if (open) { setActive(null); setAmount(""); void load(); }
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
  const lastAt = data?.recent[0]?.createdAt ?? null;
  const groupBadge = data?.groups?.[0] ?? null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 sm:bg-black/40 flex items-end sm:items-start justify-center"
      onClick={() => onOpenChange(false)}
      data-testid="wallet-panel"
    >
      {/* ديسكتوب: top sheet ثابت من فوق · موبايل: شيت من تحت — مفيش وسط الشاشة ولا مودال قديم */}
      <div
        className="w-full sm:max-w-2xl bg-card shadow-2xl rounded-t-3xl sm:rounded-b-3xl sm:rounded-t-none max-h-[92vh] sm:max-h-[88vh] overflow-y-auto nk-scroll"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ===== الهيدر: اسم الطالب + الكود + شارة المجموعة — والسطر المكسور اللي تحت الاسم اتشال خالص ===== */}
        <div className="flex items-center justify-between gap-3 px-6 py-5 border-b border-border">
          <div className="flex items-center gap-3 min-w-0">
            <span className="rounded-xl bg-muted p-2.5 shrink-0"><Wallet className="w-5 h-5" /></span>
            <div className="min-w-0">
              <p className="text-[18px] font-extrabold truncate leading-tight m-0">{studentName}</p>
              <div className="flex items-center gap-2 flex-wrap mt-1">
                <span className="nk-num text-[12px] font-extrabold text-muted-foreground" dir="ltr">{data?.student?.code ?? ""}</span>
                {groupBadge && (
                  <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-extrabold text-foreground truncate max-w-[220px]">{groupBadge}</span>
                )}
              </div>
            </div>
          </div>
          <button onClick={() => onOpenChange(false)} className="rounded-full hover:bg-muted p-2 text-muted-foreground hover:text-foreground shrink-0" aria-label="إغلاق">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* ===== كارت الرصيد: رقم كبير 32px + تسمية + تاريخ آخر حركة جنبه =====
            بند ٢: لو المستحق عدّى حد السالب — سطر أحمر «مستحق فوق الحد» بيوضّح الفرق ===== */}
        <div className="px-6 py-6 border-b border-border" data-testid="wallet-balance">
          <div className="flex items-end justify-between gap-3 flex-wrap">
            <div>
              {loading || balance == null ? (
                <Loader2 className="w-7 h-7 animate-spin text-muted-foreground" />
              ) : (
                <>
                  <span className={cn("text-[32px] font-extrabold leading-none nk-num block", balance < 0 ? "text-rose-600" : "text-foreground")} dir="ltr">
                    {fmtEGP(balance)}
                  </span>
                  <span className="text-[14px] font-bold text-muted-foreground mt-2 block">
                    {balance < 0 ? "مستحق عليه" : "الرصيد الحالي"} <span className="opacity-70">ج.م</span>
                  </span>
                </>
              )}
            </div>
            {lastAt && (
              <span className="text-[12px] font-bold text-muted-foreground shrink-0">
                آخر حركة: <span className="nk-num">{formatDateTimeAR(lastAt)}</span>
              </span>
            )}
          </div>
          {(data?.overLimitPi ?? 0) > 0 && (
            <p className="mt-4 m-0 rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-900 px-3.5 py-2.5 text-[14px] font-extrabold text-rose-700 dark:text-rose-300 flex items-center gap-2" data-testid="wallet-over-limit">
              <AlertTriangle className="w-4.5 h-4.5 shrink-0" />
              مستحق فوق الحد المسموح: <span className="nk-num">{fmtEGP(data?.overLimitPi)}</span> ج.م — بيتقاص أول ما الرصيد يتشحن
            </p>
          )}
        </div>

        {/* ===== ٤ أزرار بنفس المقاس — سداد الحصة أساسي كحلي والباقي أوتلاين ===== */}
        <div className="px-6 py-6 border-b border-border" data-testid="wallet-actions">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <button
              type="button"
              disabled={!sufficient || lessonPayBusy || !!busyKey}
              onClick={() => { setActive("lesson"); setAmount(""); }}
              data-testid="wallet-act-lesson"
              className={cn(
                "rounded-xl py-3 px-2 font-extrabold text-[13px] min-h-[64px] flex flex-col items-center justify-center gap-1 transition active:scale-[0.98] disabled:opacity-40",
                active === "lesson" ? "nk-brand-bg text-white shadow" : sufficient ? "nk-brand-bg text-white shadow" : "border border-border bg-background text-muted-foreground hover:text-foreground",
              )}
              aria-label="سداد الحصة من المحفظة"
            >
              <Wallet className="w-4.5 h-4.5" /> سداد الحصة
            </button>
            {canAdd && (
              <button
                type="button"
                onClick={() => { setActive("add"); setAmount(""); }}
                data-testid="wallet-act-add"
                className={cn(
                  "rounded-xl py-3 px-2 font-extrabold text-[13px] min-h-[64px] flex flex-col items-center justify-center gap-1 transition active:scale-[0.98] border border-border bg-background hover:bg-muted",
                  active === "add" && "nk-brand-bg text-white border-transparent shadow",
                )}
                aria-label="إضافة رصيد للمحفظة"
              >
                <Plus className="w-4.5 h-4.5" /> إضافة
              </button>
            )}
            <button
              type="button"
              onClick={() => { setActive("withdraw"); setAmount(""); }}
              data-testid="wallet-act-withdraw"
              className={cn(
                "rounded-xl py-3 px-2 font-extrabold text-[13px] min-h-[64px] flex flex-col items-center justify-center gap-1 transition active:scale-[0.98] border border-border bg-background hover:bg-muted",
                active === "withdraw" && "nk-brand-bg text-white border-transparent shadow",
              )}
              aria-label="سحب رصيد نقدي للطالب"
            >
              <BanknoteArrowDown className="w-4.5 h-4.5" /> سحب
            </button>
            {canSettle && (
              <button
                type="button"
                onClick={() => { setActive("settle"); setAmount(""); }}
                data-testid="wallet-act-settle"
                className={cn(
                  "rounded-xl py-3 px-2 font-extrabold text-[13px] min-h-[64px] flex flex-col items-center justify-center gap-1 transition active:scale-[0.98] border border-border bg-background hover:bg-muted",
                  active === "settle" && "nk-brand-bg text-white border-transparent shadow",
                )}
                aria-label="تسوية محفظة إدارية"
              >
                <Scale className="w-4.5 h-4.5" /> تسوية
              </button>
            )}
          </div>

          {/* ===== الفورم النشط — الشرح الطويل اتشال، سطر رمادي 12px بس ===== */}
          {active === "lesson" && (
            lessonPricePi == null ? (
              <p className="text-[14px] font-bold text-muted-foreground mt-4 m-0">مفيش حصة محددة لسدادها من المحفظة — سجّل الحضور الأول.</p>
            ) : (
              <div className="mt-5 pt-5 border-t border-border" data-testid="wallet-lesson-form">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[18px] font-extrabold m-0">سداد الحصة</p>
                  <button type="button" onClick={() => setActive(null)} className="rounded-full p-1.5 hover:bg-muted text-muted-foreground" aria-label="إلغاء"><X className="w-4 h-4" /></button>
                </div>
                <div className={cn("mt-3 rounded-xl border p-4 flex items-center justify-between gap-2", sufficient ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-900" : "border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-900")}>
                  <span className="text-[14px] font-extrabold flex items-center gap-2">
                    {sufficient ? <CheckCircle2 className="w-5 h-5 text-emerald-600" /> : <XCircle className="w-5 h-5 text-rose-600" />}
                    {sufficient ? "الرصيد كافي للسداد" : "الرصيد مش كافي"}
                  </span>
                  <span className="text-[14px] font-bold text-muted-foreground text-left">
                    الأجرة <b className="nk-num">{fmtEGP(lessonPricePi)}</b> ج.م{lessonLabel ? ` · ${lessonLabel}` : ""}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!sufficient || lessonPayBusy || !!busyKey}
                  onClick={async () => { await onLessonPayFromWallet?.(); }}
                  className="mt-4 w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3.5 disabled:opacity-50 flex items-center justify-center gap-2 active:scale-[0.99] transition text-[14px]"
                >
                  {lessonPayBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wallet className="w-4 h-4" />}
                  سجّل حضور + سداد من المحفظة ({fmtEGP(lessonPricePi)} ج.م)
                </button>
                <p className="text-[12px] font-bold text-muted-foreground mt-2.5 m-0 flex items-center gap-1">
                  لو الرصيد مش كافي، سجّل حضور عادي وسدّد كاش، أو اشحن المحفظة من «إضافة».
                  <HelpCircle className="w-3.5 h-3.5 shrink-0 opacity-60" />
                </p>
              </div>
            )
          )}

          {(active === "add" || active === "withdraw" || active === "settle") && (
            <div className="mt-5 pt-5 border-t border-border" data-testid={`wallet-form-${active}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[18px] font-extrabold m-0">
                  {active === "add" ? "إضافة رصيد" : active === "withdraw" ? "سحب نقدي" : "تسوية إدارية"}
                </p>
                <button type="button" onClick={() => setActive(null)} className="rounded-full p-1.5 hover:bg-muted text-muted-foreground" aria-label="إلغاء"><X className="w-4 h-4" /></button>
              </div>
              <p className="text-[12px] font-bold text-muted-foreground mt-1.5 m-0">
                {active === "add"
                  ? "الطالب دفع فلوس في محفظته — الكاش بيدخل خزنة اليوم"
                  : active === "withdraw"
                    ? "بيرجّع للطالب فلوسه من الرصيد كاش — بيتحسب صادر في خزنة اليوم"
                    : "تسوية استثنائية مسجلة بالتدقيق — مش بتدخل في سير الحضور والتحصيل"}
              </p>
              {active === "add" && (
                <div className="flex gap-1.5 mt-3">
                  {(["CASH", "VODAFONE", "INSTAPAY"] as const).map((m) => (
                    <button key={m} type="button" onClick={() => setMethod(m)}
                      className={cn("flex-1 rounded-lg px-2 py-2 text-[12px] font-extrabold transition", method === m ? "nk-brand-bg text-white" : "border border-border hover:bg-muted")}>
                      {m === "CASH" ? "كاش" : m === "VODAFONE" ? "فودافون" : "انستاباي"}
                    </button>
                  ))}
                </div>
              )}
              {active === "settle" && (
                <div className="flex gap-1.5 mt-3">
                  <button type="button" onClick={() => setSettleDir("credit")} className={cn("flex-1 rounded-lg px-2 py-2 text-[12px] font-extrabold", settleDir === "credit" ? "nk-brand-bg text-white" : "border border-border")}>تصفير رصيد زائد</button>
                  <button type="button" onClick={() => setSettleDir("debt")} className={cn("flex-1 rounded-lg px-2 py-2 text-[12px] font-extrabold", settleDir === "debt" ? "nk-brand-bg text-white" : "border border-border")}>سداد مديونية</button>
                </div>
              )}
              {/* خانة المبلغ: ليبل فوق + «ج.م» جواها — القيمة بتبدأ فاضية */}
              <div className="mt-3">
                <label className="text-[14px] font-bold text-muted-foreground block mb-1.5">المبلغ</label>
                <div className="relative">
                  <input
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-xl border-2 border-input bg-card px-4 pe-14 py-3.5 text-[16px] font-extrabold nk-num outline-none focus:border-[color:var(--c-primary)]"
                    dir="ltr"
                  />
                  <span className="absolute end-4 top-1/2 -translate-y-1/2 text-[13px] font-extrabold text-muted-foreground pointer-events-none">ج.م</span>
                </div>
              </div>
              <button
                type="button"
                disabled={!validAmount || busyKey !== ""}
                onClick={async () => {
                  if (active === "add") {
                    const res = await post("add", { amountEgp: amount, method });
                    if (res) { toast.success(`اتشحن ${fmtEGP(res.amount)} ج.م في المحفظة${res.receipt ? ` — إيصال ${res.receipt.number}` : ""} ✅`); setAmount(""); }
                  } else if (active === "withdraw") {
                    const res = await post("withdraw", { amountEgp: amount });
                    if (res) { toast.success(`اتصرف ${fmtEGP(res.amount)} ج.م من المحفظة نقدًا ✅`); setAmount(""); }
                  } else {
                    const res = await post("settle", { amountEgp: amount, direction: settleDir });
                    if (res) { toast.success(`تمت تسوية المحفظة (${fmtEGP(res.amount)} ج.م) ومسجلة بالتدقيق ✅`); setAmount(""); }
                  }
                }}
                className="mt-4 w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3.5 disabled:opacity-50 flex items-center justify-center gap-2 text-[14px]"
              >
                {busyKey ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                {active === "add" ? "شحن المحفظة" : active === "withdraw" ? "صرف نقدي للطالب" : "تنفيذ التسوية"}
              </button>
            </div>
          )}
        </div>

        {/* ===== آخر العمليات: آخر ٣ حركات + لينك «كل العمليات» ===== */}
        <div className="px-6 py-6" data-testid="wallet-recent">
          <div className="flex items-center justify-between gap-2 mb-3">
            <p className="text-[18px] font-extrabold m-0">آخر العمليات</p>
            {onViewAll && (
              <button type="button" onClick={onViewAll} className="text-[12px] font-extrabold nk-brand-text hover:underline underline-offset-2">
                كل العمليات
              </button>
            )}
          </div>
          {!data || (data.recent.length === 0 && (data.overLimitPi ?? 0) <= 0) ? (
            <p className="text-[14px] font-bold text-muted-foreground m-0">مفيش حركات على المحفظة لسه.</p>
          ) : (
            <ul className="divide-y divide-border m-0 p-0 list-none">
              {/* بند ٢: المستحق فوق الحد — أول سطر في آخر العمليات بلون أحمر لحد ما يتقاص بالشحن */}
              {(data?.overLimitPi ?? 0) > 0 && (
                <li className="py-2.5 flex items-center gap-3 min-w-0" data-testid="wallet-recent-over-limit">
                  <span className="text-[12px] font-bold text-rose-600 shrink-0">الآن</span>
                  <span className="text-[14px] font-extrabold text-rose-600 truncate flex-1">مستحق فوق الحد المسموح</span>
                  <span className="text-[14px] font-extrabold nk-num text-rose-600 shrink-0" dir="ltr">−{fmtEGP(data?.overLimitPi)} ج.م</span>
                </li>
              )}
              {data?.recent.slice(0, 3).map((t) => (
                <li key={t.id} className="py-2.5 flex items-center gap-3 min-w-0">
                  <span className="text-[12px] font-bold text-muted-foreground nk-num shrink-0">{formatDateTimeAR(t.createdAt)}</span>
                  <span className="text-[14px] font-extrabold truncate flex-1">{TXN_LABEL[t.type] ?? t.type}{t.reason ? <span className="font-bold text-muted-foreground"> · {t.reason}</span> : null}</span>
                  <span className={cn("text-[14px] font-extrabold nk-num shrink-0", t.amount < 0 ? "text-rose-600" : "text-emerald-600")} dir="ltr">
                    {t.amount < 0 ? "−" : "+"}{fmtEGP(t.amount)} ج.م
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
