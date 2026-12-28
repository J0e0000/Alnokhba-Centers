"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Wallet, Receipt, Users, BookOpen, Plus, Loader2, Scale, Banknote, DoorClosed, DoorOpen, RotateCcw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPhoneIntl } from "@/lib/normalize";
import { api, fmt, fmtE, formatDateAR, EXPENSE_LABEL, PAY_METHOD_LABEL, todayStr, formatTimeISO12 } from "./lib";
import { PageHeader, MoneyStat, Stat, Chip, Loading, SectionCard, EmptyState } from "./shared";
import type { SessionUser } from "./lib";
import { WalletDialog } from "./wallet-dialog";
import { Field, inputCls } from "./students";
import { RefundsSection } from "./refunds";
import { DateInput } from "./date-input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type AccountingData = {
  expenses: { id: string; category: string; amount: number; date: string; note: string | null }[];
  monthTotal: number;
  opening: number; cashIn: number; cashOut: number; expensesTotal: number; teacherPayouts: number;
  refunds: number; expected: number;
  cashDay: { id: string; status: string; countedCash: number | null; openingCash: number; closedAt: string | null } | null;
  movements: { id: string; type: string; amount: number; method: string | null; createdAt: string; student: { name: string; code: string } | null }[];
  settlements: { teacherId: string; name: string; phone: string | null; earned: number; paid: number; payable: number }[];
  recent: { id: string; teacherId: string; type: string; amount: number; date: string; note: string | null }[];
  journal: { id: string; type: string; amount: number; date: string; note: string | null }[];
};

const TABS = [
  { id: "cash", label: "الصندوق", icon: <Wallet className="w-4 h-4" /> },
  { id: "expenses", label: "المصروفات", icon: <Receipt className="w-4 h-4" /> },
  { id: "teachers", label: "مستحقات المدرسين", icon: <Users className="w-4 h-4" /> },
  { id: "journal", label: "اليومية", icon: <BookOpen className="w-4 h-4" /> },
  { id: "refunds", label: "الاستردادات", icon: <RotateCcw className="w-4 h-4" /> },
] as const;

const JOURNAL_LABEL: Record<string, string> = {
  SESSION_REVENUE: "إيراد حصة",
  BOOK_SALE: "بيع كتاب",
  CODE_SALE: "بيع كود",
  EXPENSE: "مصروف",
  TEACHER_SHARE: "نصيب مدرس",
  TEACHER_PAYOUT: "صرف مدرس",
  REFUND: "استرداد",
  ADJUSTMENT: "تسوية",
  SUBSCRIPTION_FEE: "اشتراك",
};

export function AccountingView({ user }: { user: SessionUser }) {
  const [data, setData] = useState<AccountingData | null>(null);
  // بنود المالك 28/12 (بند ٦): تاب «المحافظ» للمدير بس
  const TABS_ALL = user.role === "MANAGER"
    ? [...TABS, { id: "wallets", label: "المحافظ", icon: <Wallet className="w-4 h-4" /> }] as const
    : TABS;
  const [tab, setTab] = useState<(typeof TABS_ALL)[number]["id"]>("cash");
  const [busy, setBusy] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [openingCash, setOpeningCash] = useState("");
  const [countedCash, setCountedCash] = useState("");

  const load = useCallback(() => {
    api<AccountingData>("/api/accounting").then(setData).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) return <Loading />;

  async function action(body: Record<string, unknown>, okMsg: string) {
    setBusy(true);
    try {
      await api("/api/accounting", { method: "POST", body });
      toast.success(okMsg);
      load();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  const cashClosed = data.cashDay?.status === "CLOSED";
  const difference = data.cashDay?.countedCash != null ? data.cashDay.countedCash - data.expected : null;

  return (
    <div className="space-y-4">
      <PageHeader title="الحسابات" subtitle="الصندوق والمصروفات ومستحقات المدرسين" />

      <div className="flex flex-wrap gap-1.5 pb-1">
        {TABS_ALL.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={cn(
              "shrink-0 rounded-2xl border px-4 py-2.5 font-extrabold text-sm transition flex items-center gap-2",
              tab === t.id ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground hover:text-foreground"
            )}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {/* ===== CASH ===== */}
      {tab === "cash" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <MoneyStat label="افتتاحي الصندوق" piastres={data.opening} tone="muted" />
            <MoneyStat label="دخل كاش النهاردة" piastres={data.cashIn} tone="success" icon={<Banknote className="w-4 h-4" />} />
            <MoneyStat label="خرج النهاردة" piastres={data.cashOut} tone="warning" hint={`مصروفات ${fmt(data.expensesTotal)} ج + صرف مدرسين ${fmt(data.teacherPayouts)} ج + استردادات ${fmt(data.refunds)} ج`} />
            <MoneyStat label="المتوقع في الصندوق" piastres={data.expected} tone="brand" />
          </div>

          {difference !== null ? (
            <div className={cn(
              "rounded-2xl border-2 px-5 py-4 font-extrabold text-center text-lg nk-num",
              difference === 0 ? "bg-emerald-50 border-emerald-300 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-700/60 dark:text-emerald-300" :
              difference > 0 ? "bg-sky-50 border-sky-300 text-sky-700 dark:bg-sky-950/40 dark:border-sky-700/60 dark:text-sky-300" : "bg-rose-50 border-rose-300 text-rose-700 dark:bg-rose-950/40 dark:border-rose-700/60 dark:text-rose-300"
            )}>
              فرق الصندوق: {fmt(difference)} جنيه {difference < 0 ? "(ناقص)" : difference > 0 ? "(زيادة)" : "(مظبوط ✧)".replace(" ✧", "")}
              <p className="text-xs font-semibold mt-1 text-muted-foreground">
                المتوقع {fmtE(data.expected)} · المعدود {fmtE(data.cashDay?.countedCash ?? 0)}
              </p>
            </div>
          ) : (
            <div className="nk-card rounded-2xl p-4 space-y-3">
              <h3 className="font-extrabold flex items-center gap-2"><Scale className="w-4.5 h-4.5" /> قفل الصندوق آخر اليوم</h3>
              <p className="text-sm text-muted-foreground font-semibold">عدّ الفلوس اللي في الصندوق واكتبها، هنحسب الفرق لوحدينا.</p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input dir="ltr" inputMode="decimal" placeholder={`المتوقع: ${(data.expected / 100).toLocaleString("en-EG")}`}
                  className="flex-1 h-12 rounded-xl border-2 border-input bg-card px-4 font-extrabold text-center nk-num text-lg"
                  value={countedCash} onChange={(e) => setCountedCash(e.target.value.replace(/[^\d.]/g, ""))} />
                <button disabled={busy || !countedCash}
                  onClick={() => action({ action: "close-day", countedCash: parseFloat(countedCash) }, "تم قفل الصندوق.")}
                  className="nk-brand-bg text-white font-extrabold rounded-xl px-6 py-3 shadow disabled:opacity-50 flex items-center justify-center gap-2">
                  {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <DoorClosed className="w-4.5 h-4.5" />} قفل الصندوق
                </button>
              </div>
            </div>
          )}

          {data.cashDay?.status !== "CLOSED" && (
            <div className="nk-card rounded-2xl p-4 flex flex-col sm:flex-row gap-2 items-end">
              <div className="flex-1 w-full">
                <Field label="رصيد الصندوق الافتتاحي">
                  <input dir="ltr" inputMode="decimal" className={cn(inputCls(false), "nk-num")} value={openingCash}
                    onChange={(e) => setOpeningCash(e.target.value.replace(/[^\d.]/g, ""))} placeholder={data.cashDay ? String(data.cashDay.openingCash / 100) : "500"} />
                </Field>
              </div>
              <button disabled={busy || !openingCash}
                data-tour="acc-open-day"
                onClick={() => action({ action: "open-day", openingCash: parseFloat(openingCash) }, "تم تحديد رصيد الصندوق.")}
                className="rounded-xl border-2 border-border bg-background font-bold px-5 py-2.5 h-11 flex items-center gap-2 disabled:opacity-50">
                <DoorOpen className="w-4 h-4" /> {data.cashDay ? "تحديث الافتتاحي" : "فتح اليوم"}
              </button>
            </div>
          )}

          <SectionCard title="حركة الفلوس النهاردة" icon={<Wallet className="w-4 h-4" />}>
            {data.movements.length === 0 ? (
              <EmptyState title="مفيش حركة فلوس النهاردة" />
            ) : (
              <ul className="divide-y max-h-80 overflow-y-auto nk-scroll">
                {data.movements.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 py-2.5">
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-sm truncate">{m.student?.name ?? "—"}</p>
                      <p className="text-[11px] text-muted-foreground font-semibold">
                        {PAY_METHOD_LABEL[m.method ?? "CASH"] ?? m.method} · {formatTimeISO12(m.createdAt)}
                      </p>
                    </div>
                    <span className={cn("font-extrabold nk-num text-sm shrink-0", m.amount >= 0 ? "text-emerald-600 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300")}>
                      {m.type === "REFUND" ? `−${fmt(Math.abs(m.amount))}` : `+${fmt(m.amount)}`} ج
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
      )}

      {/* ===== EXPENSES ===== */}
      {tab === "expenses" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <MoneyStat label="مصروفات الشهر" piastres={data.monthTotal} tone="warning" icon={<Receipt className="w-4 h-4" />} />
            <Stat label="عدد العمليات" value={data.expenses.length} />
          </div>
          <button onClick={() => setExpenseOpen(true)} className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow flex items-center gap-2">
            <Plus className="w-4.5 h-4.5" /> مصروف جديد
          </button>
          <SectionCard title="سجل المصروفات" icon={<Receipt className="w-4 h-4" />}>
            {data.expenses.length === 0 ? (
              <EmptyState title="مفيش مصروفات" />
            ) : (
              <ul className="divide-y max-h-96 overflow-y-auto nk-scroll">
                {data.expenses.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 py-2.5">
                    <span className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 grid place-items-center shrink-0 dark:bg-amber-950/40 dark:text-amber-300"><Receipt className="w-4.5 h-4.5" /></span>
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-sm">{EXPENSE_LABEL[e.category] ?? e.category}{e.note ? `، ${e.note}` : ""}</p>
                      <p className="text-[11px] text-muted-foreground font-semibold">{formatDateAR(e.date)}</p>
                    </div>
                    <span className="font-extrabold nk-num text-sm text-rose-600 shrink-0 dark:text-rose-400">−{fmt(e.amount)} ج</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          {expenseOpen && (
            <ExpenseDialog onClose={() => setExpenseOpen(false)} onSaved={() => { setExpenseOpen(false); load(); }} />
          )}
        </div>
      )}

      {/* ===== TEACHERS ===== */}
      {tab === "teachers" && (
        <div className="space-y-3">
          {/* مراجعة 28/12 بند ٨: الإجماليات فوق القايمة — المستحق والمصروف والفارق */}
          <div className="grid grid-cols-3 gap-3">
            <MoneyStat label="إجمالي المستحق" piastres={data.settlements.reduce((a, t) => a + (t.earned ?? 0), 0)} tone="muted" />
            <MoneyStat label="إجمالي المصروف" piastres={data.settlements.reduce((a, t) => a + (t.paid ?? 0), 0)} tone="warning" />
            <MoneyStat label="المستحق الحالي" piastres={data.settlements.reduce((a, t) => a + (t.payable ?? 0), 0)} tone="brand" />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {data.settlements.length === 0 ? (
              <div className="md:col-span-2 nk-card rounded-2xl"><EmptyState title="مفيش مدرسين" /></div>
            ) : data.settlements.map((t) => (
              <TeacherSettlementCard key={t.teacherId} teacher={t} recent={data.recent.filter((r) => r.teacherId === t.teacherId)} busy={busy}
                onPay={(amount, method) => action({ action: "pay-teacher", teacherId: t.teacherId, amount, method }, "تم صرف المستحقات.")} />
            ))}
          </div>
        </div>
      )}

      {/* ===== JOURNAL ===== */}
      {tab === "refunds" && <RefundsSection />}
      {tab === "wallets" && <WalletsTab user={user} />}
      {tab === "journal" && (
        <SectionCard title="دفتر اليومية (للتصدير المحاسبي)" icon={<BookOpen className="w-4 h-4" />}>
          {data.journal.length === 0 ? (
            <EmptyState title="الدفتر فاضي" />
          ) : (
            <ul className="divide-y max-h-[28rem] overflow-y-auto nk-scroll">
              {data.journal.map((j) => (
                <li key={j.id} className="flex items-center gap-3 py-2.5">
                  <Chip className={cn("shrink-0", j.amount >= 0 ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" : "bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300")}>
                    {JOURNAL_LABEL[j.type] ?? j.type}
                  </Chip>
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-sm truncate">{j.note ?? "—"}</p>
                    <p className="text-[11px] text-muted-foreground font-semibold">{formatDateAR(j.date)}</p>
                  </div>
                  <span className={cn("font-extrabold nk-num text-sm shrink-0", j.amount >= 0 ? "text-emerald-600 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300")}>
                    {j.amount >= 0 ? "+" : "−"}{fmt(Math.abs(j.amount))} ج
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      )}
    </div>
  );
}

function ExpenseDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ category: "RENT", amount: "", note: "", date: todayStr() });
  const [busy, setBusy] = useState(false);

  async function save() {
    const val = parseFloat(form.amount);
    if (!isFinite(val) || val <= 0) {
      toast.error("اكتب مبلغ المصروف صح.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/accounting", { method: "POST", body: { action: "add-expense", ...form, amount: val } });
      toast.success("تم تسجيل المصروف.");
      onSaved();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>مصروف جديد</DialogTitle></DialogHeader>
        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-sm font-bold">البند</label>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(EXPENSE_LABEL).map(([id, label]) => (
                <button key={id} type="button" onClick={() => setForm({ ...form, category: id })}
                  className={cn("rounded-xl border px-3.5 py-2 text-xs font-extrabold",
                    form.category === id ? "nk-brand-bg text-white border-transparent" : "bg-card border-border")}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="المبلغ (جنيه)" required>
              <input dir="ltr" inputMode="decimal" className={cn(inputCls(false), "text-center nk-num")} value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^\d.]/g, "") })} placeholder="1500" />
            </Field>
            <Field label="التاريخ">
              <DateInput className={inputCls(false)} value={form.date} aria-label="تاريخ المصروف"
                onChange={(d) => setForm({ ...form, date: d })} />
            </Field>
          </div>
          <Field label="ملاحظة">
            <input className={inputCls(false)} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="إيجار شهر كذا..." />
          </Field>
          <div className="flex gap-2">
            <button onClick={save} disabled={busy} className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60 flex items-center justify-center gap-2">
              {busy && <Loader2 className="w-4.5 h-4.5 animate-spin" />} حفظ
            </button>
            <button onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TeacherSettlementCard({ teacher, recent, busy, onPay }: {
  teacher: { teacherId: string; name: string; phone: string | null; earned: number; paid: number; payable: number };
  recent: { id: string; teacherId: string; type: string; amount: number; date: string; note: string | null }[];
  busy: boolean;
  onPay: (amount: number, method: string) => void;
}) {
  const [amount, setAmount] = useState(teacher.payable > 0 ? String(teacher.payable / 100) : "");
  const [method, setMethod] = useState("نقدًا");
  const [openDetails, setOpenDetails] = useState(false);
  // مراجعة 28/12 بند ٨: كل صرف بمبلغه وتاريخه وطريقة الدفع + إجماليات — مش اسم ورقم بس
  const payouts = recent.filter((r) => r.type === "PAID");
  return (
    <div className="nk-card rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-extrabold">{teacher.name}</h3>
          {teacher.phone && <p className="text-xs text-muted-foreground font-semibold nk-num" dir="ltr">{formatPhoneIntl(teacher.phone)}</p>}
        </div>
        <Chip className={teacher.payable > 0 ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" : "bg-muted border-border text-muted-foreground"}>
          {teacher.payable > 0 ? `له ${fmt(teacher.payable)} ج` : `تم الصرف — إجمالي ${fmt(teacher.paid ?? 0)} ج`}
        </Chip>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-muted/50 px-2 py-1.5">
          <p className="text-[10px] font-bold text-muted-foreground">المستحق</p>
          <p className="text-xs font-extrabold nk-num">{fmt(teacher.earned ?? 0)} ج</p>
        </div>
        <div className="rounded-xl bg-muted/50 px-2 py-1.5">
          <p className="text-[10px] font-bold text-muted-foreground">المصروف</p>
          <p className="text-xs font-extrabold nk-num">{fmt(teacher.paid ?? 0)} ج</p>
        </div>
        <div className="rounded-xl bg-muted/50 px-2 py-1.5">
          <p className="text-[10px] font-bold text-muted-foreground">الباقي</p>
          <p className="text-xs font-extrabold nk-num">{fmt(teacher.payable ?? 0)} ج</p>
        </div>
      </div>
      {payouts.length > 0 && (
        <div>
          <button type="button" onClick={() => setOpenDetails(!openDetails)} aria-expanded={openDetails}
            className="text-[11px] font-extrabold text-[color:var(--c-primary)] underline underline-offset-2">
            {openDetails ? "إخفاء تفاصيل الصرف" : `تفاصيل الصرف (${payouts.length})`}
          </button>
          {openDetails && (
            <ul className="mt-1.5 space-y-1">
              {payouts.slice(0, 6).map((r) => (
                <li key={r.id} className="rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px] font-bold flex items-center justify-between gap-2">
                  <span className="nk-num">{fmt(Math.abs(r.amount))} ج</span>
                  <span className="text-muted-foreground font-semibold">{r.date}{r.note ? ` · ${r.note}` : ""}</span>
                </li>
              ))}
              {payouts.length > 6 && <li className="text-[10px] font-bold text-muted-foreground">+{payouts.length - 6} صرف قديم تاني</li>}
            </ul>
          )}
        </div>
      )}
      {teacher.payable > 0 && (
        <div className="flex gap-2">
          <input dir="ltr" inputMode="decimal" className="flex-1 h-11 rounded-xl border-2 border-input bg-card px-3 font-bold text-center nk-num"
            value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} aria-label="مبلغ الصرف" />
          <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="طريقة الدفع"
            className="h-11 rounded-xl border-2 border-input bg-card px-2 font-bold text-xs">
            <option>نقدًا</option>
            <option>تحويل بنكي</option>
            <option>محفظة إلكترونية</option>
          </select>
          <button disabled={busy || !amount}
            onClick={() => onPay(parseFloat(amount), method)}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow disabled:opacity-50 flex items-center gap-1.5 text-sm">
            <Banknote className="w-4 h-4" /> صرف
          </button>
        </div>
      )}
    </div>
  );
}

/* ============================================================
   بنود المالك 28/12 (بند ٦) — تاب «المحافظ»: للمدير بس.
   الإجمالي وعدد الطلاب من groupBy على الليدجر (المحفظة = رصيد الليدجر
   مش حقل مخزّن)، والقايمة ببحث بالاسم/الكود، وكل عملية من التاب ده
   هي «فتح المحفظة» بس (بتفتح على السحب — بند ٤-هـ).
============================================================ */
function WalletsTab({ user }: { user: SessionUser }) {
  const [data, setData] = useState<{ rows: { id: string; name: string; code: string; grade: string | null; balance: number }[]; total: number; withBalance: number } | null>(null);
  const [q, setQ] = useState("");
  const [walletStudent, setWalletStudent] = useState<{ id: string; name: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback((search: string) => {
    setLoading(true);
    api<{ rows: { id: string; name: string; code: string; grade: string | null; balance: number }[]; total: number; withBalance: number }>(
      `/api/wallet?list=1${search.trim() ? `&q=${encodeURIComponent(search.trim())}` : ""}`,
    ).then(setData).catch(() => {}).finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(""); }, [load]);
  // بحث متأخر 300ms
  useEffect(() => {
    const t = setTimeout(() => load(q), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [q, load]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <MoneyStat
          label="إجمالي أرصدة المحافظ"
          piastres={data?.total ?? 0}
          hint="مجموع أرصدة الطلاب اللي ليهم رصيد (موجب وسالب)"
          icon={<Wallet className="w-4 h-4" />}
        />
        <Stat label="طلاب عليهم رصيد" value={String(data?.withBalance ?? 0)} hint="رصيدهم مش صفر — بالكود تلاقيهم فورًا" icon={<Users className="w-4 h-4" />} />
      </div>

      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="ابحث بالاسم أو الكود…"
        className="w-full h-11 rounded-xl border border-input bg-card px-3.5 text-sm font-bold"
        aria-label="بحث في المحافظ"
      />

      {loading && !data ? <Loading /> : !data || data.rows.length === 0 ? (
        <EmptyState icon={<Wallet className="w-8 h-8" />} title="مفيش محافظ برصيد" hint="المحفظة بتتفتح من «تحصيل» أو مسارات الدفع — وأي رصيد بيبان هنا." />
      ) : (
        <div className="rounded-2xl border border-border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs font-extrabold text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5 text-start">الطالب</th>
                <th className="px-3 py-2.5 text-start">الصف</th>
                <th className="px-3 py-2.5 text-center">الرصيد</th>
                <th className="px-3 py-2.5 text-center">المحفظة</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="px-3 py-2">
                    <span className="font-extrabold">{r.name}</span>
                    <span className="nk-num text-xs text-muted-foreground block" dir="ltr">{r.code}</span>
                  </td>
                  <td className="px-3 py-2 text-xs font-bold text-muted-foreground">{r.grade ?? "—"}</td>
                  <td className={cn("px-3 py-2 text-center font-extrabold nk-num", r.balance < 0 ? "text-rose-600" : "text-emerald-600")}>
                    {(r.balance / 100).toLocaleString("en-EG", { maximumFractionDigits: 2 })} ج
                    {r.balance < 0 && <span className="block text-[10px] font-bold text-rose-500">سالب — على السنتر</span>}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <button
                      onClick={() => setWalletStudent({ id: r.id, name: r.name })}
                      className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-extrabold nk-brand-text hover:bg-muted"
                    >
                      فتح المحفظة
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {walletStudent && (
        <WalletDialog
          open
          onOpenChange={(o) => { if (!o) setWalletStudent(null); }}
          studentId={walletStudent.id}
          studentName={walletStudent.name}
          canSettle
          canAdd
          onBalanceChanged={() => load(q)}
        />
      )}
    </div>
  );
}
