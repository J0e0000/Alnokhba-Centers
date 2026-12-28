"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Receipt, Plus, Pencil, Trash2, Loader2, CalendarDays, CalendarRange, X, Lock,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, fmt, fmtE, formatDateAR, todayStr, EXPENSE_LABEL, type SessionUser, userCan } from "./lib";
import { PageHeader, SectionCard, MoneyStat, Stat, Chip, Loading, EmptyState } from "./shared";
import { Field, inputCls } from "./students";
import { DateInput } from "./date-input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/* ============================================================
   المصروفات — إضافة للكاشير (ADD_EXPENSE)، تعديل/حذف للمدير
   (EDIT_EXPENSE)، وتقرير يومي/شهري بالتوزيع على الأنواع.
   كل عمليات التعديل والحذف بتتسجل في مسار التدقيق (AuditLog + حقول
   على الصف نفسه) — مفيش حذف نهائي، الحذف ناعم بس التقرير بيتصفّى منه.
============================================================ */

type ExpenseRow = {
  id: string; category: string; amount: number; date: string; note: string | null;
  createdByName: string | null; createdAt: string; updatedAt: string;
  updatedByName: string | null; deletedAt: string | null;
};

type ExpensesData = {
  date: string; from: string; to: string;
  expenses: ExpenseRow[];
  dayTotal: number; dayCount: number;
  monthTotal: number;
  monthByCategory: { category: string; amount: number; count: number }[];
};

const CATEGORIES = ["ELECTRICITY", "WATER", "MAINTENANCE", "CLEANING", "RENT", "SALARIES", "SUPPLIES", "OTHER"] as const;

/* تسمية الفلوس (مراجعة 28/12 13:05): الفلوس الخارجة اسمها «تسجيل مصروفات» بنوع
   إجباري من تلاتة — مفيش مصروف من غير نوع. التفصيل الكهربا/إيجار/… بيبقى تحت
   «مصروفات تشغيل»، وصرف المدرسين بيتسجل SALARIES فيظهر جوه «صرف مرتبات». */
const EXPENSE_GROUPS = [
  { id: "SALARIES", label: "صرف مرتبات", hint: "رواتب المدرسين والموظفين" },
  { id: "OPS", label: "مصروفات تشغيل", hint: "كهربا · إيجار · مياه · صيانة · نظافة" },
  { id: "OTHER", label: "أخرى", hint: "أي مصروف مش من اللي فوق" },
] as const;
type ExpenseGroupId = (typeof EXPENSE_GROUPS)[number]["id"];
const OPS_CATEGORIES = ["RENT", "ELECTRICITY", "WATER", "CLEANING", "MAINTENANCE", "SUPPLIES"] as const;

function groupOf(category: string): ExpenseGroupId {
  if (category === "SALARIES") return "SALARIES";
  if (category === "OTHER") return "OTHER";
  return "OPS";
}
const GROUP_LABEL: Record<ExpenseGroupId, string> = { SALARIES: "صرف مرتبات", OPS: "مصروفات تشغيل", OTHER: "أخرى" };

type EditState = { id: string; category: string; amount: string; date: string; note: string };

export function ExpensesView({ user }: { user: SessionUser }) {
  const [data, setData] = useState<ExpensesData | null>(null);
  const [date, setDate] = useState(todayStr());
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRow | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);

  // صلاحيات — السيرفر بيفحص دايمًا، دي بس للشكل
  const canAdd = userCan(user, "ADD_EXPENSE");
  const canEdit = user.role === "MANAGER" || userCan(user, "EDIT_EXPENSE");

  const [form, setForm] = useState<{ group: ExpenseGroupId; category: string; amount: string; note: string; date: string }>({ group: "OPS", category: "ELECTRICITY", amount: "", note: "", date: todayStr() });

  function pickGroup(g: ExpenseGroupId) {
    setForm((f) => ({
      ...f,
      group: g,
      category: g === "SALARIES" ? "SALARIES" : g === "OTHER" ? "OTHER" : "ELECTRICITY",
    }));
  }

  const load = useCallback(async (d: string) => {
    setBusy(true);
    try {
      const r = await api<ExpensesData>(`/api/expenses?date=${d}`);
      setData(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في تحميل المصروفات.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(date); }, [load, date]);

  const monthSorted = useMemo(
    () => (data ? [...data.monthByCategory].sort((a, b) => b.amount - a.amount) : []),
    [data],
  );

  async function addExpense() {
    setSaveBusy(true);
    try {
      await api("/api/expenses", {
        method: "POST",
        body: { category: form.category, amount: form.amount, note: form.note, date: form.date },
      });
      toast.success(`المصروف اتسجل بنوعه (${GROUP_LABEL[form.group]}) في القايمة والتقارير.`);
      setAddOpen(false);
      setForm({ group: "OPS", category: "ELECTRICITY", amount: "", note: "", date: date });
      load(date);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    } finally {
      setSaveBusy(false);
    }
  }

  async function saveEdit() {
    if (!edit) return;
    setSaveBusy(true);
    try {
      await api("/api/expenses", {
        method: "PATCH",
        body: { id: edit.id, category: edit.category, amount: edit.amount, date: edit.date, note: edit.note },
      });
      toast.success("التعديل اتسجل ومسار التدقيق محفوظ.");
      setEdit(null);
      load(date);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    } finally {
      setSaveBusy(false);
    }
  }

  async function doDelete() {
    if (!deleteTarget) return;
    setSaveBusy(true);
    try {
      await api("/api/expenses", { method: "PATCH", body: { id: deleteTarget.id, action: "delete" } });
      toast.success("المصروف اتحذف من التقارير — السجل التعريفي محفوظ في سجل العمليات.");
      setDeleteTarget(null);
      load(date);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    } finally {
      setSaveBusy(false);
    }
  }

  if (data === null) return <Loading label="جاري تحميل المصروفات..." />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="مصروفات السنتر"
        subtitle="تسجيل مصروفات بنوعها الإجباري — مرتبات · تشغيل · أخرى — وتعديل بحماية صلاحيات."
        action={
          canAdd ? (
            <button onClick={() => { setForm({ group: "OPS", category: "ELECTRICITY", amount: "", note: "", date }); setAddOpen(true); }}
              className="inline-flex items-center gap-2 rounded-xl nk-brand-bg text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97]">
              <Plus className="w-4 h-4" /> إضافة مصروف
            </button>
          ) : (
            <Chip><Lock className="w-3 h-3" /> إضافة المصروفات للمدير أو الموظفين بصلاحية خاصة</Chip>
          )
        }
      />

      {/* ===== تقرير يومي/شهري ===== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MoneyStat label="مصروف اليوم" piastres={data.dayTotal} tone={data.dayTotal > 0 ? "warning" : "default"} icon={<CalendarDays className="w-4 h-4" />} hint={`${data.dayCount} بند`} />
        <MoneyStat label="مصروف الشهر (لحد اليوم)" piastres={data.monthTotal} tone="brand" icon={<CalendarRange className="w-4 h-4" />} />
        <Stat label="عدد بنود الشهر" value={monthSorted.reduce((a, c) => a + c.count, 0)} icon={<Receipt className="w-4 h-4" />} />
        <div className="nk2-stat">
          <div className="flex items-center justify-between gap-2">
            <small>أعلى بند في الشهر</small>
            <Receipt className="w-4 h-4 opacity-70" />
          </div>
          <div className="font-black text-lg leading-tight mt-1">
            {monthSorted.length > 0 ? EXPENSE_LABEL[monthSorted[0].category] ?? monthSorted[0].category : "—"}
          </div>
          <small className="opacity-80">{monthSorted.length > 0 ? `${fmt(monthSorted[0].amount)} ج · ${monthSorted[0].count} بند` : "مفيش مصروفات الشهر ده"}</small>
        </div>
      </div>

      {monthSorted.length > 0 && (
        <SectionCard title="توزيع مصروفات الشهر" icon={<CalendarRange className="w-4 h-4" />}>
          <div className="space-y-2">
            {monthSorted.map((c) => {
              const pct = data.monthTotal > 0 ? Math.round((c.amount / data.monthTotal) * 100) : 0;
              return (
                <div key={c.category} className="flex items-center gap-3">
                  <span className="text-xs font-extrabold w-20 shrink-0">{EXPENSE_LABEL[c.category] ?? c.category}</span>
                  <div className="flex-1 h-2.5 rounded-full bg-muted overflow-hidden">
                    <div className="h-full nk-brand-bg rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-xs font-bold text-muted-foreground w-28 text-end shrink-0">{fmtE(c.amount)} · {pct}%</span>
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      {/* ===== قايمة يومية ===== */}
      <SectionCard
        title="مصروفات اليوم"
        icon={<Receipt className="w-4 h-4" />}
        action={
          <DateInput value={date} max={todayStr()} aria-label="تاريخ المصروفات" onChange={(d) => d && setDate(d)}
            className="w-36 rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold" />
        }>
        {busy && data.expenses.length === 0 ? (
          <Loading label="..." />
        ) : data.expenses.length === 0 ? (
          <EmptyState icon={<Receipt className="w-6 h-6" />} title="مفيش مصروفات مسجلة اليوم"
            hint={canAdd ? "دوس «إضافة مصروف» وسجّل أول بند — كهرباء، مياه، نضافة، أي حاجة." : "لما الإدارة تسجل مصروفات هتظهر هنا."} />
        ) : (
          <div className="space-y-2.5">
            {data.expenses.map((e) => (
              <div key={e.id} className="rounded-xl border border-border bg-card px-3.5 py-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Chip className="bg-muted border-border text-foreground font-extrabold">{GROUP_LABEL[groupOf(e.category)]}{groupOf(e.category) === "OPS" ? ` · ${EXPENSE_LABEL[e.category] ?? e.category}` : ""}</Chip>
                    <span className="font-black text-base">{fmtE(e.amount)}</span>
                    {e.note && <span className="text-xs font-semibold text-muted-foreground">{e.note}</span>}
                  </div>
                  <p className="text-[11px] font-semibold text-muted-foreground mt-1">
                    {formatDateAR(e.date)} — سجّله {e.createdByName ?? "—"}
                    {e.updatedByName && e.updatedByName !== e.createdByName ? ` · عُدّل بواسطة ${e.updatedByName}` : ""}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-1.5">
                    <button onClick={() => setEdit({ id: e.id, category: e.category, amount: String(e.amount / 100), date: e.date, note: e.note ?? "" })}
                      title="تعديل" className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-2 text-xs font-extrabold hover:bg-muted transition">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button onClick={() => setDeleteTarget(e)} title="حذف"
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 px-2.5 py-2 text-xs font-extrabold hover:bg-rose-100 dark:hover:bg-rose-900 transition">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* ===== دايلوج الإضافة ===== */}
      <Dialog open={addOpen} onOpenChange={(o) => { if (!o) setAddOpen(false); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>تسجيل مصروفات — النوع إجباري</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Field label="النوع — مفيش مصروف من غير نوع">
              <div className="grid grid-cols-3 gap-1.5">
                {EXPENSE_GROUPS.map((g) => (
                  <button key={g.id} onClick={() => pickGroup(g.id)}
                    className={cn(
                      "rounded-lg border px-2 py-2 text-[11px] font-extrabold transition",
                      form.group === g.id
                        ? "nk-brand-bg text-white border-transparent"
                        : "border-border bg-card text-muted-foreground hover:bg-muted",
                    )}
                    aria-pressed={form.group === g.id}>
                    {g.label}
                    <span className={cn("block text-[9.5px] font-bold mt-0.5 leading-tight", form.group === g.id ? "text-white/80" : "text-muted-foreground")}>{g.hint}</span>
                  </button>
                ))}
              </div>
            </Field>
            {form.group === "OPS" && (
              <Field label="نوع التشغيل">
                <div className="grid grid-cols-3 gap-1.5">
                  {OPS_CATEGORIES.map((c) => (
                    <button key={c} onClick={() => setForm((f) => ({ ...f, category: c }))}
                      className={cn(
                        "rounded-lg border px-2 py-2 text-[11px] font-extrabold transition",
                        form.category === c
                          ? "nk-brand-bg text-white border-transparent"
                          : "border-border bg-card text-muted-foreground hover:bg-muted",
                      )}>
                      {EXPENSE_LABEL[c]}
                    </button>
                  ))}
                </div>
              </Field>
            )}
            <Field label="المبلغ (جنيه)">
              <input className={inputCls(false)} inputMode="decimal" value={form.amount}
                onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} placeholder="مثال: 350 أو 350.75" />
            </Field>
            <Field label="التاريخ">
              <DateInput className={inputCls(false)} max={todayStr()} value={form.date} aria-label="تاريخ المصروف"
                onChange={(d) => setForm((f) => ({ ...f, date: d }))} />
            </Field>
            <Field label="ملاحظة (اختياري)">
              <input className={inputCls(false)} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                placeholder="مثال: فاتورة كهرباء ديسمبر" />
            </Field>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setAddOpen(false)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">
                إلغاء
              </button>
              <button onClick={addExpense} disabled={saveBusy || !form.amount.trim()}
                className="inline-flex items-center gap-2 rounded-xl nk-brand-bg text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50">
                {saveBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} حفظ المصروف
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ===== دايلوج التعديل ===== */}
      <Dialog open={!!edit} onOpenChange={(o) => { if (!o) setEdit(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>تعديل مصروف — النوع إجباري</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Field label="النوع — مفيش مصروف من غير نوع">
              <div className="grid grid-cols-3 gap-1.5">
                {EXPENSE_GROUPS.map((g) => (
                  <button key={g.id}
                    onClick={() => setEdit((f) => f && {
                      ...f,
                      category: g.id === "SALARIES" ? "SALARIES" : g.id === "OTHER" ? "OTHER" : f.category === "SALARIES" || f.category === "OTHER" ? "ELECTRICITY" : f.category,
                    })}
                    className={cn(
                      "rounded-lg border px-2 py-2 text-[11px] font-extrabold transition",
                      edit && groupOf(edit.category) === g.id
                        ? "nk-brand-bg text-white border-transparent"
                        : "border-border bg-card text-muted-foreground hover:bg-muted",
                    )}
                    aria-pressed={!!edit && groupOf(edit.category) === g.id}>
                    {g.label}
                    <span className={cn("block text-[9.5px] font-bold mt-0.5 leading-tight", edit && groupOf(edit.category) === g.id ? "text-white/80" : "text-muted-foreground")}>{g.hint}</span>
                  </button>
                ))}
              </div>
            </Field>
            {edit && groupOf(edit.category) === "OPS" && (
              <Field label="نوع التشغيل">
                <div className="grid grid-cols-3 gap-1.5">
                  {OPS_CATEGORIES.map((c) => (
                    <button key={c} onClick={() => setEdit((f) => f && { ...f, category: c })}
                      className={cn(
                        "rounded-lg border px-2 py-2 text-[11px] font-extrabold transition",
                        edit?.category === c
                          ? "nk-brand-bg text-white border-transparent"
                          : "border-border bg-card text-muted-foreground hover:bg-muted",
                      )}>
                      {EXPENSE_LABEL[c]}
                    </button>
                  ))}
                </div>
              </Field>
            )}
            <Field label="المبلغ (جنيه)">
              <input className={inputCls(false)} inputMode="decimal" value={edit?.amount ?? ""}
                onChange={(e) => setEdit((f) => f && { ...f, amount: e.target.value })} />
            </Field>
            <Field label="التاريخ">
              <DateInput className={inputCls(false)} max={todayStr()} value={edit?.date ?? ""} aria-label="تاريخ المصروف"
                onChange={(d) => setEdit((f) => f && { ...f, date: d })} />
            </Field>
            <Field label="ملاحظة">
              <input className={inputCls(false)} value={edit?.note ?? ""}
                onChange={(e) => setEdit((f) => f && { ...f, note: e.target.value })} />
            </Field>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setEdit(null)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">
                إلغاء
              </button>
              <button onClick={saveEdit} disabled={saveBusy}
                className="inline-flex items-center gap-2 rounded-xl nk-brand-bg text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50">
                {saveBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} حفظ التعديل
              </button>
            </div>
            <p className="text-[11px] font-semibold text-muted-foreground flex items-start gap-1.5">
              <X className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              التعديل بيتسجل في سجل العمليات بالقيمة قبل وبعد — ماينفعش يتتمسح.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* ===== تأكيد الحذف ===== */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>حذف مصروف</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm font-bold">
              هتحذف بند «{deleteTarget ? EXPENSE_LABEL[deleteTarget.category] ?? deleteTarget.category : ""}»
              بمبلغ {deleteTarget ? fmtE(deleteTarget.amount) : ""} — بيتشال من التقارير والصندوق فورًا.
            </p>
            <p className="text-[11px] font-semibold text-muted-foreground">
              الحذف ناعم: العملية بتتسجل في سجل العمليات باسمك مع كل تفاصيل البند المحذوف.
            </p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setDeleteTarget(null)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">
                إلغاء
              </button>
              <button onClick={doDelete} disabled={saveBusy}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50">
                {saveBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />} تأكيد الحذف
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
