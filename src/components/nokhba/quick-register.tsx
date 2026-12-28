"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { UserPlus, XCircle, Banknote, RefreshCcw, ArrowLeft, ReceiptText, CheckCircle2, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, normalizeDigits } from "./lib";
import { Loading } from "./shared";
import { WalletDialog } from "./wallet-dialog";

/* ============================================================
   تسجيل طالب سريع v2 — بضغطتين (مشتركة: الهيدر/الرئيسية/الاستقبال)
   ------------------------------------------------------------
   خطوة 1 «التسجيل»: اسم + موبايل الطالب + موبايل ولي الأمر + مرحلة + مجموعات
     - اسم ولي الأمر بيتستنتج من اسم الطالب (الاسم التاني — نفس قاعدة شاشة الطلاب)
     - الكود بيتولد على السيرفر + كشف تكرار الموبايل تلقائي
   خطوة 2 «الدفع» (بعد الحفظ فورًا): «هيدفع إزاي؟» أزرار جنب بعض
     [كاش] [تحويل] + مبلغ حر مسبق بالمستحق (مجموع أسعار المجموعات المختارة)
     - الزيادة عن المستحق بتحفظ رصيد للطالب تلقائيًا (محاسبة /api/payments نفسها)
     - «مش دلوقتي» = يقفل من غير دفعة والطالب مسجل خلاص
   وضع الاستقبال الذري (target) زي ما هو: التسجيل + الحضور في معاملة واحدة
   والشاشة المستدعية بتكمل فلو الدفع بتاعها بنفسها.
============================================================ */

/** اسم ولي الأمر من اسم الطالب: الاسم التاني (نفس استنتاج شاشة الطلاب) */
function inferDad(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? parts[1] : "";
}

export function QuickRegisterDialog({ onClose, onCreated, preset, target, onDuplicate, canWallet = false }: {
  onClose: () => void;
  onCreated: (st: { id: string; code: string; name: string }) => void;
  /** تعبئة مسبقة من سياق الاستقبال (اسم مكتوب/صف المجموعة المستهدفة) */
  preset?: { name?: string; gradeId?: string; groupId?: string };
  /** وضع الحضور الذري: الحصة المستهدفة — التسجيل والحضور في عملية واحدة */
  target?: { sessionId?: string; scheduleSlotId?: string; label?: string };
  /** طالب مكرر قوي (نفس الاسم + نفس الموبايل) → الشاشة تحوّله لمسار الحضور */
  onDuplicate?: (existing: { id: string; name: string; code: string }) => void;
  /** بنود المالك 28/12 (بند ٥): شاشة المحفظة للمدير بس — لغيره الزرار بيتخفي */
  canWallet?: boolean;
}) {
  const [academics, setAcademics] = useState<{
    grades: { id: string; name: string }[];
    groups: { id: string; name: string; subject: string; grade: string; gradeId: string; price: number }[];
  } | null>(null);
  const [form, setForm] = useState({
    name: preset?.name ?? "",
    phone: "", parentPhone: "",
    gradeId: preset?.gradeId ?? "", groupIds: preset?.groupId ? [preset.groupId] : [],
  });
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<"form" | "pay" | "paid">("form");
  const [created, setCreated] = useState<{ id: string; code: string; name: string } | null>(null);
  const [method, setMethod] = useState<"CASH" | "TRANSFER">("CASH");
  const [amount, setAmount] = useState("");
  // §5 دفع كاش تلقائي — اتسجل لحظة إنشاء الطالب (لو فيه مستحق) + فتحة المحفظة
  const [autoPaid, setAutoPaid] = useState<{ pi: number; receipt: string | null } | null>(null);
  const [walletOpen, setWalletOpen] = useState(false);
  const finishedRef = useRef(false);

  useEffect(() => {
    api<typeof academics>("/api/academics").then(setAcademics).catch(() => {});
  }, []);

  useEffect(() => {
    if (academics && !form.gradeId) {
      setForm((f) => ({ ...f, gradeId: academics.grades[0]?.id ?? "" }));
    }
  }, [academics]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredGroups = academics?.groups.filter((g) => !form.gradeId || g.gradeId === form.gradeId) ?? [];

  /** المستحق المتوقع: مجموع أسعار المجموعات المختارة (بالقروش) */
  const duePi = academics?.groups.filter((g) => form.groupIds.includes(g.id)).reduce((s, g) => s + (g.price ?? 0), 0) ?? 0;
  const dueEgp = duePi / 100;
  const amountEgp = parseFloat(amount) || 0;
  const overpay = dueEgp > 0 && amountEgp > dueEgp;

  /** قفل نهائي واحد — حتى لو اتقفل بالـX/الخلفية، onCreated بيتنادى مرة واحدة */
  function finish() {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const st = created;
    setCreated(null);
    if (st) onCreated(st);
    onClose();
  }

  async function save() {
    // السيرفر بيطالب بموبايل الطالب إجباري في /api/students — نتحقق قبل ما نضيع ضغطة على 400 صامت (بق مؤكد 2026-12-22)
    const phoneDigits = normalizeDigits(form.phone);
    if (!phoneDigits) { toast.error("اكتب موبايل الطالب — مطلوب."); return; }
    if (!/^01[0125]\d{8}$/.test(phoneDigits)) { toast.error("الموبايل لازم 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015."); return; }
    setBusy(true);
    try {
      if (target) {
        // ===== وضع الاستقبال الذري: طالب + تسجيل مجموعة + حضور في معاملة واحدة =====
        const res = await api<{ kind: string; student?: { id: string; code: string; name: string }; existing?: { id: string; name: string; code: string }; error?: string; attendance?: unknown }>(
          "/api/reception/quick-register",
          {
            method: "POST",
            body: {
              name: form.name, phone: form.phone, parentName: inferDad(form.name) || "ولي أمر الطالب",
              parentPhone: form.parentPhone,
              gradeId: form.gradeId || undefined,
              groupId: preset?.groupId || undefined,
              sessionId: target.sessionId, scheduleSlotId: target.scheduleSlotId,
              attend: true, status: "PRESENT",
            },
          },
        );
        if (res.kind === "DUPLICATE" && res.existing) {
          if (onDuplicate) onDuplicate(res.existing);
          else {
            const { toast } = await import("sonner");
            toast.error(res.error ?? "الطالب مسجل خلاص.");
          }
          return;
        }
        if (res.student) { finishedRef.current = true; onCreated(res.student); }
        return;
      }
      // ===== التسجيل العادي: الطالب يتسجل → دفعة كاش تلقائية فورًا (لو فيه مستحق) =====
      const res = await api<{ student: { id: string; code: string; name: string } }>("/api/students", {
        method: "POST",
        body: { ...form, parentName: inferDad(form.name) || "ولي أمر الطالب" },
      });
      setCreated(res.student);
      if (dueEgp > 0) {
        // §5 تلقائي: كاش بقيمة المستحق (تمن الحصة) — فشلها بيرجّع فلو الدفع اليدوي زي ما هو
        try {
          const pay = await api<{ receipt: { number: string | number } | null }>("/api/payments", {
            method: "POST",
            body: {
              studentId: res.student.id, amount: dueEgp, method: "CASH", type: "PAYMENT",
              note: "دفعة كاش تلقائية — التسجيل", idemKey: `autocash:${res.student.id}`,
            },
          });
          setAutoPaid({ pi: duePi, receipt: pay.receipt ? String(pay.receipt.number) : null });
          window.dispatchEvent(new CustomEvent("nk-payments-changed"));
          setStep("paid");
        } catch {
          setAmount(String(dueEgp));
          setStep("pay");
        }
      } else {
        setAmount("");
        setStep("pay");
      }
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  async function submitPayment(amountEgpOverride?: number) {
    if (!created) return;
    const amt = amountEgpOverride ?? amountEgp;
    if (!isFinite(amt) || amt <= 0) return;
    setBusy(true);
    try {
      const res = await api<{ receipt: { number: string | number } | null; balance: number; message?: string }>("/api/payments", {
        method: "POST",
        body: {
          studentId: created.id,
          amount: amt,
          method: method === "TRANSFER" ? "INSTAPAY" : "CASH",
          type: "PAYMENT",
          idemKey: `qr-${created.id}-${Date.now()}`,
        },
      });
      const { toast } = await import("sonner");
      toast.success(
        res.receipt
          ? `اتسجلت دفعة ${amt} ج — إيصال #${res.receipt.number}`
          : `اتسجلت دفعة ${amt} ج — الرصيد بقى ${res.balance} ج`,
      );
      window.dispatchEvent(new CustomEvent("nk-payments-changed"));
      finish();
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  function skipPayment() {
    finish();
  }

  const inputCls = "w-full h-12 rounded-xl border-2 border-input bg-card px-3.5 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus:border-[color:var(--c-primary)]";

  return (
    <>
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => { if (step === "form") onClose(); else finish(); }}>
      <div
        className="bg-card w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[92vh] overflow-y-auto nk-scroll"
        onClick={(e) => e.stopPropagation()}
      >
        {step === "form" ? (
          <>
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-lg flex items-center gap-2">
                <UserPlus className="w-5 h-5 nk-brand-text" /> تسجيل طالب جديد
              </h3>
              <button onClick={onClose} className="rounded-full hover:bg-muted p-2 text-muted-foreground" aria-label="إغلاق">
                <XCircle className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs font-bold text-muted-foreground bg-muted/60 rounded-xl px-3 py-2">
              الطالب واقف قدامك؟ سجّله هنا وكمّل حضوره على طول، الكود بيتولد أوتوماتيك.
            </p>

            {target && (
              <p className="text-xs font-extrabold rounded-xl px-3 py-2 border border-emerald-200 bg-emerald-50 text-emerald-800">
                هيتسجل في: <span className="underline">{target.label ?? "الحصة المستهدفة"}</span> — وهيتحسب حضوره فورًا في نفس العملية.
              </p>
            )}

            {!academics ? (
              <Loading label="جاري تحميل المراحل والمجموعات..." />
            ) : (
              <div className="space-y-3">
                <input
                  className={inputCls}
                  placeholder="اسم الطالب (3 أسماء)"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  autoFocus
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    className={inputCls}
                    placeholder="موبايل الطالب (مطلوب)"
                    inputMode="tel"
                    dir="ltr"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
                  <input
                    className={inputCls}
                    placeholder="موبايل ولي الأمر"
                    inputMode="tel"
                    dir="ltr"
                    value={form.parentPhone}
                    onChange={(e) => setForm({ ...form, parentPhone: e.target.value })}
                  />
                </div>
                <select
                  className={inputCls}
                  value={form.gradeId}
                  onChange={(e) => setForm({ ...form, gradeId: e.target.value, groupIds: [] })}
                >
                  {academics.grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>

                {filteredGroups.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-extrabold text-muted-foreground">المجموعات (اختار اللي هو مشترك فيها):</p>
                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto nk-scroll p-1">
                      {filteredGroups.map((g) => {
                        const on = form.groupIds.includes(g.id);
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => setForm((f) => ({
                              ...f,
                              groupIds: on ? f.groupIds.filter((x) => x !== g.id) : [...f.groupIds, g.id],
                            }))}
                            className={cn(
                              "rounded-full border px-3 py-1.5 text-xs font-bold transition",
                              on ? "nk-brand-bg text-white border-transparent shadow" : "border-border bg-background hover:bg-muted",
                            )}
                          >
                            {g.subject}: {g.grade} {g.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button
                  onClick={save}
                  disabled={busy || !form.name.trim()}
                  className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3.5 shadow active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {busy ? <span className="w-5 h-5 rounded-full border-[3px] border-white/60 border-t-white animate-spin" /> : <UserPlus className="w-5 h-5" />}
                  سجّله — وبعدها الدفعة
                </button>
              </div>
            )}
          </>
        ) : step === "paid" && created && autoPaid ? (
          <>
            {/* ═══ §5 خطوة «خلص»: الدفعة الكاش التلقائية اتسجلت + المحفظة جنبها ═══ */}
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-lg flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" /> التسجيل خلص — والدفع اتسجل تلقائي
              </h3>
              <button onClick={finish} className="rounded-full hover:bg-muted p-2 text-muted-foreground" aria-label="إغلاق">
                <XCircle className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm font-extrabold rounded-xl px-3 py-2 border border-emerald-200 bg-emerald-50 text-emerald-800">
              {created.name} اتسجل — كوده <b className="nk-num">{created.code}</b> · اتسجل دفع كاش تلقائي{" "}
              <b className="nk-num">{(autoPaid.pi / 100).toLocaleString("en-EG", { maximumFractionDigits: 2 })}</b> ج
              {autoPaid.receipt ? <> — إيصال <b className="nk-num">#{autoPaid.receipt}</b></> : null}
            </p>
            {canWallet && (
              <button onClick={() => setWalletOpen(true)}
                className="w-full rounded-xl border-2 border-border bg-card font-extrabold px-4 py-3.5 flex items-center justify-center gap-2 hover:bg-muted transition active:scale-[0.99]">
                <Wallet className="w-4.5 h-4.5" />
                محفظة الطالب — شحن بمبلغ يدوي أو صرف (تمن الحصة جاهز)
              </button>
            )}
            <button onClick={finish} disabled={busy}
              className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3.5 shadow active:scale-[0.99] flex items-center justify-center gap-2">
              <CheckCircle2 className="w-5 h-5" /> تمام — قفل
            </button>
            <p className="text-[11px] font-bold text-muted-foreground text-center">
              الدفعة اتسجلت كاش على الزر تلقائي — لو الدفع حصل بطريقة تانية عدّلها من كشف حساب الطالب.
            </p>
          </>
        ) : (
          <>
            {/* ═══ خطوة الدفع: «هيدفع إزاي؟» — أزرار جنب بعض ═══ */}
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-lg flex items-center gap-2">
                <Banknote className="w-5 h-5 nk-brand-text" /> هيدفع إزاي؟
              </h3>
              <button onClick={finish} className="rounded-full hover:bg-muted p-2 text-muted-foreground" aria-label="إغلاق">
                <XCircle className="w-5 h-5" />
              </button>
            </div>
            {created && (
              <p className="text-sm font-extrabold rounded-xl px-3 py-2 border border-emerald-200 bg-emerald-50 text-emerald-800">
                {created.name} اتسجل خلاص — كوده <b className="nk-num">{created.code}</b>. باقي خطوة واحدة: الدفعة.
              </p>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMethod("CASH")}
                className={cn(
                  "rounded-xl border-2 px-4 py-3.5 font-extrabold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98]",
                  method === "CASH" ? "nk-brand-bg text-white border-transparent shadow" : "border-border bg-card hover:bg-muted",
                )}
              >
                <Banknote className="w-4.5 h-4.5" /> كاش
              </button>
              <button
                type="button"
                onClick={() => setMethod("TRANSFER")}
                className={cn(
                  "rounded-xl border-2 px-4 py-3.5 font-extrabold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98]",
                  method === "TRANSFER" ? "nk-brand-bg text-white border-transparent shadow" : "border-border bg-card hover:bg-muted",
                )}
              >
                <RefreshCcw className="w-4.5 h-4.5" /> تحويل
              </button>
            </div>

            <div>
              <label className="text-xs font-extrabold text-muted-foreground block mb-1">
                المبلغ (جنيه){dueEgp > 0 && <> — المستحق المتوقع: <b className="nk-num">{dueEgp}</b> ج</>}
              </label>
              <input
                className={inputCls}
                placeholder={dueEgp > 0 ? String(dueEgp) : "0"}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                autoFocus
                dir="ltr"
              />
              {overpay && (
                <p className="text-[11px] font-bold text-muted-foreground mt-1.5 flex items-center gap-1">
                  <ReceiptText className="w-3.5 h-3.5" />
                  الزيادة ({(amountEgp - dueEgp).toFixed(2)} ج) هتتحفظ رصيد للطالب تلقائي — أو سجّل المستحق بس.
                </p>
              )}
            </div>

            <button
              onClick={() => void submitPayment()}
              disabled={busy || amountEgp <= 0}
              className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3.5 shadow active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {busy ? <span className="w-5 h-5 rounded-full border-[3px] border-white/60 border-t-white animate-spin" /> : <Banknote className="w-5 h-5" />}
              سجّل {amountEgp > 0 ? `${amountEgp} ج` : "الدفعة"} {method === "TRANSFER" ? "(تحويل)" : "(كاش)"}
            </button>
            {overpay && (
              <button
                onClick={() => void submitPayment(dueEgp)}
                disabled={busy}
                className="w-full border-2 border-border bg-card font-extrabold rounded-xl px-4 py-3 active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2 text-sm hover:bg-muted"
              >
                <ArrowLeft className="w-4 h-4" />
                سجّل المستحق بس ({dueEgp} ج) — والباقي كاش معاك
              </button>
            )}
            <button
              onClick={skipPayment}
              disabled={busy}
              className="w-full text-xs font-extrabold text-muted-foreground hover:text-foreground py-2"
            >
              مش دلوقتي — الطالب مسجل خلاص والدفعة تتعمل في أي وقت
            </button>
          </>
        )}
      </div>
    </div>
    {/* §5 محفظة الطالب — شحن يدوي أو صرف تمن الحصة الجاهز */}
    {created && walletOpen && (
      <WalletDialog
        open={walletOpen}
        onOpenChange={setWalletOpen}
        studentId={created.id}
        studentName={created.name}
        defaultWithdrawPi={duePi}
        canSettle={false}
        canAdd={false} /* بنود المالك 28/12: الشحن للمدير بس */
      />
    )}
    </>
  );
}
