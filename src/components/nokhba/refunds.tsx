"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { RotateCcw, Loader2, Undo2, CalendarX2, Download, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, fmt, formatDateAR } from "./lib";
import { MoneyStat, Chip, Loading, EmptyState, SectionCard } from "./shared";
import { Field, inputCls } from "./students";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/* ============================================================
   لوحة الاستردادات (spec: Refunds & Cancellation — Financial Dashboard)
   ------------------------------------------------------------
   - ملخص كامل: إجمالي/نقدي/محفظة/جزئي/معلق/فاشل/معكوس (من سجل Refund الموحّد).
   - تاريخ الاستردادات + تصدير CSV.
   - معالج إلغاء محاضرة بالسياسات A–E مع معاينة لكل طالب قبل التأكيد.
   كل الحركات سيرفر-محمية — هنا عرض وتشغيل بس.
============================================================ */

type RefundRow = {
  id: string; amount: number; cashAmount: number; walletAmount: number;
  policy: string; status: string; origTxnId: string | null; sessionId: string | null;
  reason: string | null; requestedByName: string; decidedByName: string | null;
  completedAt: string | null; reversedAt: string | null; reversalId: string | null; createdAt: string;
  partial: boolean;
  student: { id: string; name: string; code: string } | null;
};

type RefundsData = {
  totals: Record<string, { count: number; amount: number; cash: number; wallet: number }>;
  refunds: RefundRow[];
};

const POLICY_LABEL: Record<string, string> = {
  SINGLE: "فردي", LECTURE_A: "إلغاء محاضرة — نقدي", LECTURE_B: "إلغاء محاضرة — محفظة",
  LECTURE_C: "إلغاء محاضرة — منقسم", LECTURE_D: "إلغاء محاضرة — قرار فردي",
  LECTURE_E: "إلغاء بدون استرداد", REVERSAL: "عكس استرداد",
};

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  COMPLETED: { label: "مكتمل", cls: "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300" },
  PENDING_APPROVAL: { label: "مستنى موافقة", cls: "bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300" },
  PROCESSING: { label: "جاري", cls: "bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300" },
  FAILED: { label: "فاشل", cls: "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300" },
  REJECTED: { label: "مرفوض", cls: "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300" },
  REVERSED: { label: "معكوس", cls: "bg-muted border-border text-muted-foreground" },
  REQUESTED: { label: "مطلوب", cls: "bg-muted border-border text-muted-foreground" },
  APPROVED: { label: "معتمد", cls: "bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300" },
};

export function RefundsSection() {
  const [data, setData] = useState<RefundsData | null>(null);
  const [busy, setBusy] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<RefundRow | null>(null);
  const [reverseReason, setReverseReason] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api<RefundsData>("/api/refunds?summary=1");
      setData(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في تحميل الاستردادات.");
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const t = (s: string) => data?.totals[s] ?? { count: 0, amount: 0, cash: 0, wallet: 0 };
  const completed = t("COMPLETED");

  async function doReverse() {
    if (!reverseTarget) return;
    setBusy(true);
    try {
      await api("/api/refunds", { method: "PATCH", body: { id: reverseTarget.id, reason: reverseReason } });
      toast.success("تم عكس الاسترداد — القيود المضادة اتسجلت والأصل محفوظ.");
      setReverseTarget(null); setReverseReason("");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    } finally { setBusy(false); }
  }

  if (data === null) return <Loading label="جاري تحميل الاستردادات..." />;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <MoneyStat label="إجمالي المكتمل" piastres={completed.amount} tone="warning" hint={`${completed.count} عملية`} />
        <MoneyStat label="نقدي (خرج من الدرج)" piastres={completed.cash} tone="muted" />
        <MoneyStat label="محفظة (فضل رصيد)" piastres={completed.wallet} tone="brand" />
        <div className="rounded-xl border border-border bg-card px-3.5 py-3 flex flex-col justify-center gap-1">
          <span className="text-[11px] font-bold text-muted-foreground">الحالات</span>
          <span className="text-xs font-extrabold flex flex-wrap gap-x-2">
            <span className="text-amber-600">جزئي: {t("PARTIAL_COUNT")?.count ?? 0}</span>
            <span className="text-sky-600">معلق: {(t("PENDING_APPROVAL")?.count ?? 0) + (t("PROCESSING")?.count ?? 0)}</span>
            <span className="text-rose-600">فاشل: {t("FAILED")?.count ?? 0}</span>
            <span className="text-muted-foreground">معكوس: {t("REVERSED")?.count ?? 0}</span>
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setWizardOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl nk-brand-bg text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97]">
          <CalendarX2 className="w-4 h-4" /> إلغاء محاضرة مع استردادات
        </button>
        <a href="/api/refunds?format=csv" download
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">
          <Download className="w-4 h-4" /> تصدير CSV
        </a>
        <button onClick={load}
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-extrabold hover:bg-muted transition">
          <RefreshCw className="w-3.5 h-3.5" /> تحديث
        </button>
        <span className="text-[11px] font-semibold text-muted-foreground">
          الاسترداد النقدي بيخصم من الدرج، وجزء المحفظة بيفضل رصيد للطالب — الأصل عمره ما بيتعدل.
        </span>
      </div>

      <SectionCard title="آخر الاستردادات" icon={<RotateCcw className="w-4 h-4" />}>
        {data.refunds.length === 0 ? (
          <EmptyState icon={<RotateCcw className="w-6 h-6" />} title="مفيش استردادات مسجلة" hint="الاسترداد الفردي من ملف الطالب، والإلغاء الجماعي من زرار «إلغاء محاضرة» فوق." />
        ) : (
          <div className="space-y-2">
            {data.refunds.map((r) => {
              const st = STATUS_LABEL[r.status] ?? STATUS_LABEL.REQUESTED;
              return (
                <div key={r.id} className="rounded-xl border border-border bg-card px-3.5 py-3">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <Chip className={st.cls}>{st.label}</Chip>
                    <span className="font-extrabold text-sm">{r.student?.name ?? "طالب محذوف"}</span>
                    {r.student && <span className="text-[11px] font-bold text-muted-foreground">كود {r.student.code}</span>}
                    <span className="text-xs font-extrabold">{fmt(r.amount)} ج</span>
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      {r.cashAmount > 0 && <>نقدي {fmt(r.cashAmount)} ج</>}
                      {r.cashAmount > 0 && r.walletAmount > 0 && " + "}
                      {r.walletAmount > 0 && <>رصيد {fmt(r.walletAmount)} ج</>}
                    </span>
                    {r.partial && <Chip className="bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300">جزئي</Chip>}
                    <span className="ms-auto text-[11px] font-semibold text-muted-foreground">{formatDateAR(r.createdAt)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] font-semibold text-muted-foreground">
                    <span>{POLICY_LABEL[r.policy] ?? r.policy}</span>
                    {r.reason && <span className="truncate max-w-[36ch]">السبب: {r.reason}</span>}
                    {r.decidedByName && <span>قرار: {r.decidedByName}</span>}
                    {r.status === "COMPLETED" && !r.reversalId && (
                      <button onClick={() => { setReverseTarget(r); setReverseReason(""); }}
                        className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 font-extrabold hover:bg-muted transition">
                        <Undo2 className="w-3 h-3" /> عكس
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      <ReverseDialog target={reverseTarget} reason={reverseReason} setReason={setReverseReason}
        busy={busy} onCancel={() => setReverseTarget(null)} onConfirm={doReverse} />
      <LectureCancelWizard open={wizardOpen} onClose={() => setWizardOpen(false)} onDone={() => { setWizardOpen(false); load(); }} />
    </div>
  );
}

/* ============================ عكس استرداد ============================ */
function ReverseDialog({ target, reason, setReason, busy, onCancel, onConfirm }: {
  target: RefundRow | null; reason: string; setReason: (v: string) => void;
  busy: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>عكس استرداد — {target?.student?.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-xs font-bold text-muted-foreground">
            العكس بيسجل قيود مضادة: النقد بيرجع للدرج + رصيد المحفظة بيتخصم — والأصل محفوظ بالتاريخ الكامل.
          </p>
          <Field label="سبب العكس (مطلوب)">
            <input className={inputCls(false)} value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: الاسترداد اتسجل بالغلط — الطالب كمّل الحصة" />
          </Field>
          <div className="flex gap-2 justify-end">
            <button onClick={onCancel} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">رجوع</button>
            <button onClick={onConfirm} disabled={busy || reason.trim().length < 3}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 text-white px-4 py-2.5 text-xs font-extrabold disabled:opacity-50">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Undo2 className="w-4 h-4" />} تأكيد العكس
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ============================ معالج إلغاء المحاضرة ============================ */
type PlanRow = {
  studentId: string; studentName: string; studentCode: string;
  paid: number; charged: number; cash: number; wallet: number; chargeVoid: boolean;
};

function LectureCancelWizard({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [sessions, setSessions] = useState<{ id: string; label: string; status: string }[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [policy, setPolicy] = useState<"A" | "B" | "C" | "D" | "E">("A");
  const [cashPct, setCashPct] = useState("50");
  const [reason, setReason] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [plan, setPlan] = useState<{ rows: PlanRow[]; totals: { cash: number; wallet: number; voids: number } } | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, { cashEgp: string; walletEgp: string }>>({});

  // تحميل الحصص المفتوحة عند فتح المعالج
  useEffect(() => {
    if (!open) return;
    api<{ sessions: { id: string; subject: string; grade: string; startTime: string; date?: string; status: string }[] }>("/api/sessions")
      .then((r) => {
        const openSessions = (r.sessions ?? []).filter((s) => s.status === "OPEN")
          .map((s) => ({ id: s.id, label: `${s.grade} ${s.subject} — ${s.startTime}`, status: s.status }));
        setSessions(openSessions);
      })
      .catch(() => setSessions([]));
  }, [open]);

  // معاينة السياسة — المدير لازم يشوف المبلغ والطريقة لكل طالب قبل التأكيد (spec §2)
  const preview = useCallback(async (p: "A" | "B" | "C" | "D" | "E", pct: string) => {
    if (!sessionId) { setPlan(null); return; }
    setLoadingPlan(true);
    try {
      const q = new URLSearchParams({ sessionId, policy: p, cashSharePercent: pct || "50" });
      const r = await api<{ rows: PlanRow[]; totals: { cash: number; wallet: number; voids: number } }>(`/api/refunds/lecture?${q}`);
      setPlan({ rows: r.rows, totals: r.totals });
    } catch (e) {
      setPlan(null);
      toast.error(e instanceof Error ? e.message : "فشل حساب المعاينة.");
    } finally { setLoadingPlan(false); }
  }, [sessionId]);

  useEffect(() => { if (open && sessionId) preview(policy, cashPct); }, [sessionId, policy, cashPct, open, preview]);

  async function execute() {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { sessionId, policy, reason, cashSharePercent: Number(cashPct) || 50 };
      if (policy === "E") body.confirmText = confirmText;
      if (policy === "D") {
        body.overrides = Object.fromEntries(
          Object.entries(overrides).map(([sid, o]) => [sid, { cashEgp: o.cashEgp || 0, walletEgp: o.walletEgp || 0 }]),
        );
      }
      const r = await api<{ message: string }>("/api/refunds/lecture", { method: "POST", body });
      toast.success(r.message || "الحصة اتلغت والاستردادات اتنفذت.");
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في تنفيذ الإلغاء.");
    } finally { setBusy(false); }
  }

  const noEligible = plan && plan.rows.every((r) => r.cash + r.wallet === 0 && !r.chargeVoid);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>إلغاء محاضرة مع استردادات — السياسات A–E</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <Field label="الحصة المفتوحة">
            <select className={inputCls(false)} value={sessionId} onChange={(e) => { setSessionId(e.target.value); setPlan(null); }}>
              <option value="">اختار الحصة...</option>
              {sessions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="سياسة الاسترداد">
              <select className={inputCls(false)} value={policy} onChange={(e) => setPolicy(e.target.value as "A" | "B" | "C" | "D" | "E")}>
                <option value="A">A — 100% نقدي</option>
                <option value="B">B — 100% محفظة</option>
                <option value="C">C — منقسم (نقد + محفظة)</option>
                <option value="D">D — قرار فردي لكل طالب</option>
                <option value="E">E — بدون استرداد (محمية)</option>
              </select>
            </Field>
            {policy === "C" && (
              <Field label="نسبة النقدي %">
                <input type="number" min={0} max={100} className={inputCls(false)} value={cashPct} onChange={(e) => setCashPct(e.target.value)} />
              </Field>
            )}
          </div>

          {policy === "E" && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 p-3 space-y-2">
              <p className="text-[11px] font-extrabold text-rose-700 dark:text-rose-300">
                سياسة بدون استرداد: مفيش فلوس هترجع لأي حد والخصومات هتفضل زي ما هي — مفعّلة للمسنتر فقط.
              </p>
              <input className={inputCls(false)} value={confirmText} onChange={(e) => setConfirmText(e.target.value)}
                placeholder="اكتب بالحرف: أؤكد الإلغاء بدون استرداد" />
            </div>
          )}

          <Field label="سبب الإلغاء (مطلوب)">
            <input className={inputCls(false)} value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: غياب المدرس — القاعة متاحة" />
          </Field>

          {loadingPlan && <Loading label="جاري حساب المستحقين..." />}
          {plan && !loadingPlan && (
            <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-2">
              <p className="text-[11px] font-extrabold text-muted-foreground">
                المعاينة النهائية — {plan.rows.length} طالب مستحق: نقدًا {fmt(plan.totals.cash)} ج + رصيد {fmt(plan.totals.wallet)} ج
                {plan.totals.voids > 0 && <> + عكس خصم {fmt(plan.totals.voids)} ج</>}
              </p>
              <div className="max-h-48 overflow-y-auto space-y-1.5">
                {plan.rows.filter((r) => r.cash + r.wallet > 0 || r.chargeVoid).map((r) => (
                  <div key={r.studentId} className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-bold">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span>{r.studentName} ({r.studentCode})</span>
                      {r.cash > 0 && <span className="text-amber-600">نقدي {fmt(r.cash)} ج</span>}
                      {r.wallet > 0 && <span className="text-sky-600">رصيد {fmt(r.wallet)} ج</span>}
                      {r.chargeVoid && <span className="text-emerald-600">عكس خصم {fmt(r.charged)} ج</span>}
                    </div>
                    {policy === "D" && (
                      <div className="flex gap-1.5 mt-1">
                        <input type="number" min={0} placeholder="نقدي ج" className={cn(inputCls(false), "py-1 text-[11px]")}
                          value={overrides[r.studentId]?.cashEgp ?? ""}
                          onChange={(e) => setOverrides((o) => ({ ...o, [r.studentId]: { cashEgp: e.target.value, walletEgp: o[r.studentId]?.walletEgp ?? "" } }))} />
                        <input type="number" min={0} placeholder="محفظة ج" className={cn(inputCls(false), "py-1 text-[11px]")}
                          value={overrides[r.studentId]?.walletEgp ?? ""}
                          onChange={(e) => setOverrides((o) => ({ ...o, [r.studentId]: { cashEgp: o[r.studentId]?.cashEgp ?? "", walletEgp: e.target.value } }))} />
                      </div>
                    )}
                  </div>
                ))}
                {noEligible && <p className="text-[11px] font-bold text-muted-foreground">مفيش مستحقين ماليًا بالسياسة دي — الإلغاء هيغير حالة الحصة بس.</p>}
              </div>
            </div>
          )}

          <div className="flex gap-2 justify-end">
            <button onClick={onClose} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">رجوع</button>
            <button onClick={execute} disabled={busy || !sessionId || reason.trim().length < 3 || loadingPlan || (policy === "E" && confirmText !== "أؤكد الإلغاء بدون استرداد") || (policy === "D" && Object.keys(overrides).length === 0)}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 text-white px-4 py-2.5 text-xs font-extrabold disabled:opacity-50">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarX2 className="w-4 h-4" />} تأكيد الإلغاء والتنفيذ
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
