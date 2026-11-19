"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Banknote, CheckCircle2, HandCoins, Loader2, SkipForward, Wallet, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, fmt, normalizeDigits } from "./lib";
import { useCaps } from "./caps";
import { feedback } from "./feedback";

/* ============================================================
   لوحة التحصيل الفوري بعد الحضور (Instant Pay Card)
   ------------------------------------------------------------
   بتظهر في نفس مكان نتيجة التسجيل لحظة نجاح الحضور — مش modal
   ومش صفحة تانية: الطالب اتسجل، والمستحق قدام الموظف على طول.
   - الإدخال جاهز للكتابة فورًا (autofocus) + اختصارات المبالغ من
     إعدادات الأدمن (ترتيبها = ترتيب ظهورها).
   - المتبقي/الزيادة بيتحسبوا لحظيًا من غير زرار حساب.
   - الكاش هو اللي بيتحصّل، والمحفظة بتغطي المتبقي باختيار صريح بس،
     والزيادة إما محفظة أو رجوع كاش بقرار صريح (مفيش تخمين).
   - التخطي بيسيب الحضور زي ما هو — التحصيل بيتأجل لطابور مستحقين دفع.
   - نداء واحد ذري: POST /api/reception/collect — السيرفر هو اللي
     بيتحقق من المستحق والرصيد ويقسم الكاش/المحفظة ويمنع التكرار.
============================================================ */

export type InstantPayTarget = {
  studentId: string; studentName: string; studentCode: string;
  sessionId: string; sessionLabel: string;
  duePi: number;      // سعر/تحميل الحصة دي (من ردّ السيرفر وقت الحضور)
  walletPi: number;   // رصيد المحفظة المتاح (موجب)
  balancePi: number;  // رصيد الطالب بعد الحضور — سالب = عليه، موجب = ليه
};

export type InstantPayResult = {
  cash: number; walletUsed: number; surplus: number; surplusToWallet: number;
  remaining: number; balance: number;
  receipt: { id: string; number: string } | null;
  insufficientWallet: { available: number; shortfall: number } | null;
  message: string;
};

const toPi = (v: string): number => {
  const n = parseFloat(v || "0");
  return isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};

export function InstantPayCard({ target, onDone, onSkip }: {
  target: InstantPayTarget;
  onDone: (r: InstantPayResult) => void;
  onSkip: () => void;
}) {
  const caps = useCaps();
  const capCfg = caps.rec_instant_pay?.config ?? {};
  const shortcutsOn = capCfg.shortcutsEnabled !== false;
  const shortcuts = useMemo<number[]>(() => {
    const raw = Array.isArray(capCfg.shortcuts) ? capCfg.shortcuts : [];
    return raw.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 100000).slice(0, 8);
  }, [capCfg.shortcuts]);

  const [amountEgp, setAmountEgp] = useState("");
  const [coverWallet, setCoverWallet] = useState(false);
  const [surplusDecision, setSurplusDecision] = useState<"wallet" | "cash" | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<InstantPayResult | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const amountPi = toPi(normalizeDigits(amountEgp));
  const due = target.duePi;
  const wallet = Math.max(target.walletPi, 0);
  const bal = target.balancePi;
  const remaining = Math.max(due - amountPi, 0);
  const surplus = Math.max(amountPi - due, 0);
  const walletWillCover = coverWallet && remaining > 0;
  const walletShort = walletWillCover && wallet < remaining;
  // الزيادة محتاجة قرار صريح قبل التنفيذ (محفظة ولا رجوع كاش)
  const needSurplusDecision = surplus > 0 && surplusDecision === null;
  const collectCash = Math.min(amountPi, due);
  const totalCollect = collectCash + (walletWillCover && !walletShort ? remaining : 0);
  const canSubmit = totalCollect > 0 && !needSurplusDecision && !busy;

  // الإدخال جاهز للكتابة لحظة ظهور اللوحة — صفر ضغطات إضافية
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 120);
    return () => clearTimeout(t);
  }, []);

  // النجاح بيتقفل لوحده بعد لحظة — الموظف يكمل على الطالب اللي بعده
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => onDone(done), 2600);
    return () => clearTimeout(t);
  }, [done, onDone]);

  const submit = async (opts?: { walletOnly?: boolean; depositWallet?: boolean }) => {
    if (busy) return;
    setBusy(true);
    setErrMsg(null);
    const walletOnly = opts?.walletOnly === true;
    const depositWallet = opts?.depositWallet === true;
    try {
      const r = await api<InstantPayResult>("/api/reception/collect", {
        method: "POST",
        body: {
          studentId: target.studentId,
          sessionId: target.sessionId,
          cash: walletOnly ? 0 : collectCash / 100,
          coverFromWallet: walletOnly ? true : walletWillCover,
          addSurplusToWallet: !walletOnly && (depositWallet || surplusDecision === "wallet"),
          idemKey: `ip-${target.studentId.slice(-8)}-${target.sessionId.slice(-8)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        },
      });
      feedback("success");
      setDone(r);
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : "التحصيل ماعملش — جرب تاني.");
      feedback("red");
    } finally {
      setBusy(false);
    }
  };

  /* ---------- حالة النجاح: رسالة مختصرة + إيصال، وبتقفل لوحدها ---------- */
  if (done) {
    return (
      <div className="mt-3 rounded-2xl border-2 border-[var(--nk-ok-border)] bg-[var(--nk-ok-bg)] p-3.5" data-testid="ip-done">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="w-5 h-5 text-[var(--nk-ok-strong)] shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <b className="block text-[13.5px] font-extrabold text-[var(--nk-ok-strong)]">
              {done.message}
            </b>
            <p className="text-[11.5px] font-bold text-[var(--nk-ok-strong)] opacity-80 mt-1 mb-0">
              {done.receipt ? `إيصال ${done.receipt.number} · ` : ""}الرصيد بعد العملية: <span className="nk-num">{fmt(done.balance)}</span> ج
              {done.remaining > 0 ? ` · المتبقي ${fmt(done.remaining)} ج في طابور المستحقات` : ""}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="mt-3 rounded-2xl border-2 border-[color-mix(in_srgb,var(--c-primary)_40%,var(--card))] bg-card p-3.5 shadow-sm"
      data-testid="ip-card"
    >
      {/* الراس: الطالب + المستحق بارز */}
      <div className="flex items-center gap-2.5 flex-wrap">
        <span className="w-9 h-9 rounded-xl nk-brand-bg-soft nk-brand-text grid place-items-center font-extrabold text-[14px] shrink-0">
          {target.studentName.trim()[0]}
        </span>
        <div className="flex-1 min-w-0">
          <b className="block text-[13.5px] font-extrabold truncate">
            {target.studentName}
            <span className="nk-num opacity-60 font-bold text-[11px]"> · <span dir="ltr">{target.studentCode}</span></span>
          </b>
          <span className="block text-[10.5px] font-bold text-muted-foreground truncate">{target.sessionLabel} — اتسجل حضوره ✓</span>
        </div>
        <div className="text-end shrink-0">
          <b className="block text-[10px] font-extrabold text-muted-foreground">سعر الحصة</b>
          <span className="nk-num text-[19px] font-extrabold nk-brand-text leading-none">{fmt(due)}<span className="text-[11px]"> ج</span></span>
          {/* رصيد الطالب بعد الحضور: عليه (سالب) أو ليه (موجب) — طلب صاحب السنتر 2026-11-19 */}
          <span className={cn("block text-[10.5px] font-extrabold nk-num leading-tight",
            bal < 0 ? "text-[var(--nk-danger-strong)]" : bal > 0 ? "nk-brand-text" : "text-muted-foreground")} data-testid="ip-balance">
            {bal < 0 ? `عليه ${fmt(-bal)} ج` : bal > 0 ? `ليه ${fmt(bal)} ج` : "متوازن"}
          </span>
        </div>
        <button type="button" onClick={onSkip} className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:text-foreground transition" aria-label="إغلاق لوحة التحصيل" data-testid="ip-close">
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* الإدخال + الاختصارات جنب بعض */}
      <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
        <input
          ref={inputRef}
          dir="ltr"
          inputMode="decimal"
          autoComplete="off"
          placeholder={(due / 100).toFixed(0)}
          value={amountEgp}
          onChange={(e) => setAmountEgp(normalizeDigits(e.target.value))}
          onKeyDown={(e) => { if (e.key === "Enter" && canSubmit) void submit(); }}
          aria-label="المبلغ المدفوع نقدًا"
          data-testid="ip-amount"
          className="w-28 rounded-xl border-2 border-border bg-background py-2.5 px-3 text-center text-[16px] font-extrabold nk-num outline-none focus:border-[color:var(--c-primary)] focus-visible:ring-4 focus-visible:ring-[color-mix(in_srgb,var(--c-primary)_12%,transparent)] placeholder:text-muted-foreground/35"
        />
        <span className="text-[12px] font-extrabold text-muted-foreground">ج كاش</span>
        {shortcutsOn && shortcuts.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap" data-testid="ip-shortcuts">
            {shortcuts.map((v, i) => (
              <button key={`${v}-${i}`} type="button" onClick={() => setAmountEgp(String(v))}
                className={cn("rounded-full px-2.5 py-1.5 text-[11px] font-extrabold border transition active:scale-95 min-h-[30px]",
                  amountPi === Math.round(v * 100) ? "nk-brand-bg text-white border-transparent" : "bg-background border-border text-muted-foreground hover:text-foreground")}>
                {v}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* الحساب اللحظي — سطر واحد واضح */}
      {(amountPi > 0 || coverWallet) && (
        <div className="mt-2 rounded-xl bg-muted/50 border border-border px-3 py-2 text-[12px] font-bold flex items-center gap-2 flex-wrap" data-testid="ip-live-calc">
          {surplus > 0 ? (
            <span className="text-[var(--nk-warn-strong)] font-extrabold">
              زيادة <span className="nk-num">{fmt(surplus)}</span> ج عن المستحق
            </span>
          ) : (
            <>
              <span>هيتحصّل <b className="nk-num nk-brand-text">{fmt(totalCollect)} ج</b></span>
              {remaining > 0 && (
                <span className={cn("font-extrabold", walletWillCover && !walletShort ? "nk-brand-text" : "text-[var(--nk-warn-strong)]")}>
                  {walletWillCover
                    ? walletShort
                      ? `· محفظته ${fmt(wallet)} ج مش كفاية للـ${fmt(remaining)} ج — الناقص يفضل مستحقًا`
                      : `· المتبقي ${fmt(remaining)} ج من محفظته`
                    : `· المتبقي عليه ${fmt(remaining)} ج`}
                </span>
              )}
            </>
          )}
        </div>
      )}

      {/* المتبقي: تغطية من المحفظة — اختيار صريح وعمره ما تلقائي */}
      {remaining > 0 && surplus === 0 && (
        <label className="mt-2 flex items-center gap-2 cursor-pointer select-none rounded-xl border border-[color-mix(in_srgb,var(--c-primary)_25%,var(--card))] bg-[color-mix(in_srgb,var(--c-primary)_6%,var(--card))] px-3 py-2" data-testid="ip-wallet-row">
          <input type="checkbox" checked={coverWallet} onChange={(e) => setCoverWallet(e.target.checked)}
            className="w-4.5 h-4.5 accent-[color:var(--c-primary)]" data-testid="ip-wallet-toggle" />
          <Wallet className="w-4 h-4 nk-brand-text shrink-0" />
          <span className="text-[12px] font-extrabold">
            غطّي المتبقي (<span className="nk-num">{fmt(remaining)}</span> ج) من محفظته
          </span>
          <span className={cn("ms-auto text-[11px] font-extrabold nk-num shrink-0", wallet > 0 ? "nk-brand-text" : "text-muted-foreground")}>
            الرصيد: {fmt(wallet)} ج
          </span>
        </label>
      )}

      {/* الزيادة: قرار صريح — محفظة ولا رجوع كاش، مفيش تنفيذ قبل الاختيار */}
      {surplus > 0 && (
        <div className="mt-2 rounded-xl border border-[var(--nk-warn-border)] bg-[var(--nk-warn-bg)] p-2.5 text-[11.5px] font-extrabold" data-testid="ip-surplus-decision">
          <p className="m-0 mb-1.5 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />
            استلمت زيادة <span className="nk-num">{fmt(surplus)}</span> ج — تحوّل فين؟
          </p>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setSurplusDecision("cash")}
              className={cn("rounded-lg px-3 py-1.5 text-[11px] font-extrabold border transition active:scale-95",
                surplusDecision === "cash" ? "nk-brand-bg text-white border-transparent" : "bg-card border-border")}>
              ترجع له كاش (تحصيل المستحق بس)
            </button>
            <button type="button" onClick={() => setSurplusDecision("wallet")}
              className={cn("rounded-lg px-3 py-1.5 text-[11px] font-extrabold border transition active:scale-95",
                surplusDecision === "wallet" ? "nk-brand-bg text-white border-transparent" : "bg-card border-border")}>
              تُودع في محفظته
            </button>
          </div>
        </div>
      )}

      {errMsg && (
        <p className="mt-2 rounded-xl border border-[var(--nk-danger-border)] bg-[var(--nk-danger-bg)] text-[var(--nk-danger-strong)] px-3 py-2 text-[11.5px] font-extrabold m-0" data-testid="ip-error">
          {errMsg}
        </p>
      )}

      {/* أزرار التنفيذ: تحصيل / محفظة بالكامل / تخطي */}
      <div className="mt-2.5 flex gap-1.5 flex-wrap">
        <button type="button" disabled={!canSubmit} onClick={() => void submit()}
          data-testid="ip-submit"
          className="flex-1 min-w-[170px] rounded-xl nk-brand-grad text-white font-extrabold py-3 text-[13px] shadow active:scale-[0.98] transition disabled:opacity-50 inline-flex items-center justify-center gap-1.5 min-h-[46px]">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Banknote className="w-4 h-4" />}
          {totalCollect > 0 ? `تحصيل ${fmt(totalCollect)} ج${walletWillCover && !walletShort ? " (كاش + محفظة)" : " كاش"}` : "اكتب المبلغ الأول"}
        </button>
        {due > 0 && wallet >= due && (
          <button type="button" disabled={busy} onClick={() => void submit({ walletOnly: true })}
            data-testid="ip-wallet-full"
            className="rounded-xl border-2 border-[color-mix(in_srgb,var(--c-primary)_35%,var(--card))] bg-[color-mix(in_srgb,var(--c-primary)_8%,var(--card))] nk-brand-text font-extrabold py-3 px-3.5 text-[12.5px] active:scale-[0.98] transition disabled:opacity-50 inline-flex items-center gap-1.5 min-h-[46px]">
            <Wallet className="w-4 h-4" /> خصم من المحفظة
          </button>
        )}
        {/* زرار الدفع على المحفظة: استلم كاش فوق المستحق → الزيادة تشحّن محفظته
            على طول بقرار صريح من غير سؤال الزيادة — طلب صاحب السنتر (2026-11-19) */}
        {due > 0 && amountPi > due && (
          <button type="button" disabled={busy} onClick={() => void submit({ depositWallet: true })}
            data-testid="ip-wallet-deposit"
            title="كاش يغطي المستحق والزيادة تتشحن في محفظته"
            className="rounded-xl border-2 border-[color-mix(in_srgb,var(--c-primary)_35%,var(--card))] bg-[color-mix(in_srgb,var(--c-primary)_8%,var(--card))] nk-brand-text font-extrabold py-3 px-3.5 text-[12.5px] active:scale-[0.98] transition disabled:opacity-50 inline-flex items-center gap-1.5 min-h-[46px]">
            <Wallet className="w-4 h-4" /> دفع على المحفظة
          </button>
        )}
        <button type="button" onClick={onSkip} disabled={busy}
          data-testid="ip-skip"
          className="rounded-xl border border-border px-3.5 font-extrabold text-[12px] text-muted-foreground hover:text-foreground transition min-h-[46px] inline-flex items-center gap-1.5">
          <SkipForward className="w-3.5 h-3.5" /> تخطي التحصيل
        </button>
      </div>
      <p className="text-[10.5px] font-bold text-muted-foreground mt-2 mb-0 flex items-center gap-1">
        <HandCoins className="w-3 h-3" />
        التخطي بيسيب حضوره زي ما هو — التحصيل بيتأجل لطابور «مستحقين دفع».
      </p>
    </div>
  );
}
