"use client";

/* ============================================================
   §5 صندوق اليوم (CashDay) — كارت مضغوط للاستقبال
   بيظهر بس للموظف اللي المدير منحه صلاحية «فتح وقفل الصندوق»
   (userCan CLOSE_CASH_DAY — والسيرفر بيفرضها فعلًا على /api/accounting).
   نفس منطق تاب الصندوق في الحسابات: رصيد افتتاحي → متوقع → معدود → فرق.
============================================================ */

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Wallet, DoorOpen, DoorClosed, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, fmt } from "./lib";

type CashData = {
  opening: number; cashIn: number; cashOut: number; expensesTotal: number;
  teacherPayouts: number; refunds: number; expected: number;
  cashDay: { id: string; status: string; countedCash: number | null; openingCash: number; closedAt: string | null } | null;
  movements: { id: string; type: string; amount: number; createdAt: string }[];
};

export function CashBoxCard() {
  const [data, setData] = useState<CashData | null>(null);
  const [opening, setOpening] = useState("");
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<CashData>("/api/accounting?section=cash").then((d) => {
      setData(d);
      if (d.cashDay?.openingCash) setOpening(String(d.cashDay.openingCash / 100));
    }).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  async function openDay() {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/accounting", { method: "POST", body: { action: "open-day", openingCash: parseFloat(opening || "0") } });
      toast.success("اتفتح صندوق اليوم");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل فتح الصندوق");
    } finally { setBusy(false); }
  }

  async function closeDay() {
    if (busy) return;
    const countedPi = Math.round(parseFloat(counted || "0") * 100);
    const diff = data ? countedPi - data.expected : 0;
    if (diff !== 0 && !reason.trim()) {
      toast.error(`فيه فرق (${(diff / 100).toFixed(2)} ج) — اكتب سبب الفرق قبل القفل`);
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ difference: number; expected: number }>("/api/accounting", {
        method: "POST", body: { action: "close-day", countedCash: countedPi, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      });
      toast.success(`اتقفل الصندوق — المتوقع ${(r.expected / 100).toFixed(2)} ج، الفرق ${(r.difference / 100).toFixed(2)} ج`);
      setCounted(""); setReason("");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل قفل الصندوق");
    } finally { setBusy(false); }
  }

  if (!data) return null;
  const day = data.cashDay;
  const isOpen = day?.status === "OPEN";
  const countedPi = Math.round(parseFloat(counted || "0") * 100);
  const diff = countedPi - data.expected;
  const closed = day?.status === "CLOSED";

  return (
    <section className="nk-card rounded-2xl p-3.5 space-y-2.5" aria-label="صندوق اليوم">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-extrabold text-muted-foreground flex items-center gap-1.5 m-0">
          <Wallet className="w-3.5 h-3.5 nk-brand-text" /> صندوق اليوم
        </h3>
        <span className={cn("text-[10px] font-extrabold rounded-full border px-2 py-0.5",
          closed ? "bg-muted border-border text-muted-foreground" : isOpen ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" : "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300")}>
          {closed ? "مقفول" : isOpen ? "مفتوح" : "لسه مفتحش"}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl border border-border bg-muted/30 p-2">
          <p className="text-[10px] font-bold text-muted-foreground m-0">متحصل كاش</p>
          <p className="nk-num font-black text-sm m-0">{fmt(data.cashIn)} ج</p>
        </div>
        <div className="rounded-xl border border-border bg-muted/30 p-2">
          <p className="text-[10px] font-bold text-muted-foreground m-0">متوقع في الصندوق</p>
          <p className="nk-num font-black text-sm m-0">{fmt(data.expected)} ج</p>
        </div>
        <div className="rounded-xl border border-border bg-muted/30 p-2">
          <p className="text-[10px] font-bold text-muted-foreground m-0">استردادات/مصروفات</p>
          <p className="nk-num font-black text-sm m-0">{fmt(data.cashOut)} ج</p>
        </div>
      </div>

      {closed ? (
        <p className="text-[11px] font-bold text-muted-foreground m-0">
          اتعمد فيه {(day?.countedCash ?? 0) / 100} ج — الفرق كان {day && day.countedCash != null ? ((day.countedCash - data.expected) / 100).toFixed(2) : "—"} ج
        </p>
      ) : (
        <div className="space-y-2">
          {!isOpen && (
            <div className="flex items-center gap-2">
              <input
                dir="ltr" inputMode="decimal"
                className="flex-1 h-10 rounded-xl border-2 border-input bg-card px-3 text-sm font-bold nk-num"
                placeholder="رصيد افتتاحي (جنيه)"
                value={opening}
                onChange={(e) => setOpening(e.target.value.replace(/[^\d.]/g, ""))}
                aria-label="الرصيد الافتتاحي"
              />
              <button type="button" onClick={openDay} disabled={busy}
                className="h-10 rounded-xl nk-brand-bg text-white px-4 text-xs font-extrabold flex items-center gap-1.5 active:scale-[0.98] transition disabled:opacity-50">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <DoorOpen className="w-4 h-4" />} فتح الصندوق
              </button>
            </div>
          )}
          {isOpen && (
            <>
              <div className="flex items-center gap-2">
                <input
                  dir="ltr" inputMode="decimal"
                  className="flex-1 h-10 rounded-xl border-2 border-input bg-card px-3 text-sm font-bold nk-num"
                  placeholder={`المعدود فعليًا (متوقع ${fmt(data.expected)})`}
                  value={counted}
                  onChange={(e) => setCounted(e.target.value.replace(/[^\d.]/g, ""))}
                  aria-label="المبلغ المعدود"
                />
                <span className={cn("nk-num text-sm font-black shrink-0 rounded-full border px-2.5 py-1",
                  !counted ? "text-muted-foreground border-border" : diff === 0 ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" : "bg-red-50 border-red-200 text-red-700 dark:bg-red-950/40 dark:border-red-900 dark:text-red-300")}>
                  {counted ? `الفرق ${(diff / 100).toFixed(2)} ج` : "—"}
                </span>
              </div>
              {counted && diff !== 0 && (
                <input
                  className="w-full h-10 rounded-xl border-2 border-input bg-card px-3 text-sm font-bold"
                  placeholder="سبب الفرق (إجباري)"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  aria-label="سبب الفرق"
                />
              )}
              <button type="button" onClick={closeDay} disabled={busy || !counted}
                className="w-full h-10 rounded-xl border-2 border-[var(--c-primary)] bg-card text-xs font-extrabold flex items-center justify-center gap-1.5 active:scale-[0.98] transition disabled:opacity-50">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <DoorClosed className="w-4 h-4" />} قفل الصندوق ومطابقة المعدود
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
