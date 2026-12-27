"use client";

import { useCallback, useEffect, useState } from "react";
import {
  DoorOpen, DoorClosed, Plus, Loader2, Users, Ban, X, CalendarDays,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, formatTimeRange12, formatDateDMY, todayStr, fmt } from "./lib";
import { DateInput } from "./date-input";
import { PageHeader, SectionCard, Chip, Loading, EmptyState } from "./shared";
import { Field, inputCls } from "./students";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/* ============================================================
   الجلسات الخاصة (قاعات مستأجرة) — شاشة الإدارة
   ------------------------------------------------------------
   الكاشير يفتح جلسة (مدرس + قاعة + وقت) ويقفلها أو يلغيها، والمدرس
   بيسجل عدد الحضور الكلي من بورتاله (مش من هنا).
   المواصفة: ممنوع تسجيل طلاب فرديين — مفيش أسماء ولا أكواد ولا
   تليفونات، الرقم الوحيد هو عدد الحضور، والجلسة بره نظام الحضور
   الفردي تمامًا وبتظهر في التقارير التشغيلية منفصلة.
============================================================ */

type PrivateSessionRow = {
  id: string; teacherName: string; room: string | null; date: string;
  startTime: string; endTime: string | null; status: string;
  attendanceCount: number | null; countUpdatedAt: string | null;
  openedByName: string; closedByName: string | null; notes: string | null;
  feeAmount: number | null; feeStatus: string | null; feeMethod: string | null;
  roomCapacity: number | null;
};

type PrivateData = {
  sessions: PrivateSessionRow[];
  teachers: { id: string; name: string }[];
  rooms: { id: string; name: string }[];
  date: string;
};

const STATUS_CHIP: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: "شغالة", cls: "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300" },
  CLOSED: { label: "مقفولة", cls: "bg-muted border-border text-muted-foreground" },
  CANCELLED: { label: "ملغاة", cls: "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300" },
};

export function PrivateSessionsView() {
  const [data, setData] = useState<PrivateData | null>(null);
  const [busy, setBusy] = useState(false);
  const [openDialog, setOpenDialog] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<PrivateSessionRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);
  const [form, setForm] = useState({ teacherId: "", roomId: "", date: todayStr(), startTime: "", endTime: "", notes: "", feeEgp: "", feeMethod: "CASH" });
  const [countEditId, setCountEditId] = useState<string | null>(null);
  const [countValue, setCountValue] = useState("");

  const load = useCallback(async (d: string) => {
    setBusy(true);
    try {
      const r = await api<PrivateData>(`/api/private-sessions?date=${d}&days=14`);
      setData(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في تحميل الجلسات الخاصة.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(form.date); }, [load, form.date]);

  async function openSession() {
    setSaveBusy(true);
    try {
      await api("/api/private-sessions", {
        method: "POST",
        body: {
          teacherId: form.teacherId, roomId: form.roomId || undefined, date: form.date,
          startTime: form.startTime, endTime: form.endTime || undefined, notes: form.notes || undefined,
          feeEgp: form.feeEgp || undefined, feeMethod: form.feeMethod,
        },
      });
      toast.success("الجلسة الخاصة اتفتحت — المدرس هيلاقيها في بورتاله عشان يسجل عدد الحضور.");
      setOpenDialog(false);
      load(form.date);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    } finally {
      setSaveBusy(false);
    }
  }

  async function closeSession(s: PrivateSessionRow) {
    try {
      await api("/api/private-sessions", { method: "PATCH", body: { id: s.id, action: "close" } });
      toast.success("الجلسة اتقفلت واتسجلت في التقارير.");
      load(form.date);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    }
  }

  async function doCancel() {
    if (!cancelTarget) return;
    setSaveBusy(true);
    try {
      await api("/api/private-sessions", {
        method: "PATCH",
        body: { id: cancelTarget.id, action: "cancel", reason: cancelReason },
      });
      toast.success("الجلسة اتلغت ومسجلة بالسبب.");
      setCancelTarget(null);
      setCancelReason("");
      load(form.date);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    } finally {
      setSaveBusy(false);
    }
  }

  async function collectFee(s: PrivateSessionRow) {
    try {
      await api("/api/private-sessions", { method: "PATCH", body: { id: s.id, action: "collect-fee" } });
      toast.success(`أجرة القاعة اتحصلت (${fmt(s.feeAmount ?? 0)} ج) واتسجلت كإيراد مركزي.`);
      load(form.date);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    }
  }

  async function saveCount(s: PrivateSessionRow) {
    const n = parseInt(countValue, 10);
    if (!Number.isFinite(n) || n < 0) { toast.error("اكتب عدد صحيح."); return; }
    try {
      await api("/api/private-sessions", { method: "PATCH", body: { id: s.id, action: "set-count", attendanceCount: n } });
      toast.success("عدد الحضور اتحدّث (تصحيح إداري مسجل بالتدقيق).");
      setCountEditId(null); setCountValue("");
      load(form.date);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    }
  }

  if (data === null) return <Loading label="جاري تحميل الجلسات الخاصة..." />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="الجلسات الخاصة"
        subtitle="قاعات مستأجرة: افتح الجلسة بالمدرس والقاعة، والمدرس يسجل عدد الحضور الكلي من بورتاله — بدون تسجيل أي طلاب بالاسم."
        action={
          <button onClick={() => {
            setForm({ teacherId: "", roomId: "", date: form.date, startTime: "", endTime: "", notes: "" });
            setOpenDialog(true);
          }}
            className="inline-flex items-center gap-2 rounded-xl nk-brand-bg text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97]">
            <Plus className="w-4 h-4" /> جلسة خاصة جديدة
          </button>
        }
      />

      <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs font-bold text-muted-foreground flex items-start gap-2">
        <Users className="w-4 h-4 shrink-0 mt-0.5 nk-brand-text" />
        الجلسات الخاصة بتتسجل بعدد الحضور الكلي فقط — مفيش حضور فردي ولا أسماء ولا رسوم على الطلاب، وبتظهر في التقارير اليومية/الشهرية كعمود مستقل.
      </div>

      <SectionCard
        title={`الجلسات من ${formatDateDMY(data.date)}`}
        icon={<CalendarDays className="w-4 h-4" />}
        action={
          <DateInput value={form.date} max={todayStr()} aria-label="تاريخ الجلسات الخاصة"
            onChange={(d) => { if (d) setForm((f) => ({ ...f, date: d })); }}
            className="w-36 rounded-lg border border-border bg-card px-3 py-2 text-xs font-bold" />
        }>
        {busy && data.sessions.length === 0 ? (
          <Loading label="..." />
        ) : data.sessions.length === 0 ? (
          <EmptyState icon={<DoorOpen className="w-6 h-6" />} title="مفيش جلسات خاصة"
            hint="افتح أول جلسة: اختار المدرس والقاعة المستأجرة ووقت البداية." />
        ) : (
          <div className="space-y-2.5">
            {data.sessions.map((s) => {
              const chip = STATUS_CHIP[s.status] ?? STATUS_CHIP.ACTIVE;
              return (
                <div key={s.id} className="rounded-xl border border-border bg-card px-3.5 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="font-extrabold text-sm">{s.teacherName}</span>
                    <Chip className={chip.cls}>{chip.label}</Chip>
                    {s.room && <Chip><DoorClosed className="w-3 h-3" /> {s.room}</Chip>}
                    <span className="text-xs font-bold text-muted-foreground">
                      {formatTimeRange12(s.startTime, s.endTime ?? "")}
                    </span>
                    {s.attendanceCount !== null && (
                      <Chip className={cn(
                        "border",
                        s.roomCapacity !== null && s.attendanceCount > s.roomCapacity
                          ? "bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300"
                          : "bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300",
                      )}>
                        <Users className="w-3 h-3" /> حضور: {s.attendanceCount}
                        {s.roomCapacity !== null && <span> / سعة {s.roomCapacity}</span>}
                        {s.roomCapacity !== null && s.attendanceCount > s.roomCapacity && " ⚠ فوق السعة"}
                      </Chip>
                    )}
                    {s.feeAmount !== null && s.feeAmount > 0 && (
                      <Chip className={s.feeStatus === "PAID"
                        ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300"
                        : "bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300"}>
                        أجرة: {fmt(s.feeAmount)} ج {s.feeStatus === "PAID" ? "— محصلة ✓" : "— غير محصلة"}
                      </Chip>
                    )}
                    <span className="ms-auto text-[11px] font-semibold text-muted-foreground">{s.date}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11px] font-semibold text-muted-foreground">
                    <span>فاتحه: {s.openedByName}</span>
                    {s.closedByName && <span>قافلها: {s.closedByName}</span>}
                    {s.notes && <span>ملاحظة: {s.notes}</span>}
                    {s.status === "ACTIVE" && s.attendanceCount === null && (
                      <span className="text-amber-600 dark:text-amber-400">المدرس لسه ماسجلش عدد الحضور</span>
                    )}
                  </div>
                  {s.status === "ACTIVE" && (
                    <div className="flex flex-wrap items-center gap-2 mt-2.5">
                      <button onClick={() => closeSession(s)}
                        className="inline-flex items-center gap-1.5 rounded-lg nk-brand-bg text-white px-3 py-1.5 text-xs font-extrabold transition active:scale-[0.97]">
                        <DoorClosed className="w-3.5 h-3.5" /> قفل الجلسة
                      </button>
                      <button onClick={() => { setCancelTarget(s); setCancelReason(""); }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 px-3 py-1.5 text-xs font-extrabold hover:bg-rose-100 dark:hover:bg-rose-900 transition">
                        <Ban className="w-3.5 h-3.5" /> إلغاء
                      </button>
                      {s.feeAmount !== null && s.feeAmount > 0 && s.feeStatus !== "PAID" && (
                        <button onClick={() => collectFee(s)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 px-3 py-1.5 text-xs font-extrabold hover:bg-emerald-100 dark:hover:bg-emerald-900 transition">
                          تحصيل الأجرة
                        </button>
                      )}
                      <button onClick={() => { setCountEditId(countEditId === s.id ? null : s.id); setCountValue(s.attendanceCount !== null ? String(s.attendanceCount) : ""); }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-extrabold hover:bg-muted transition">
                        <Users className="w-3.5 h-3.5" /> تصحيح العدد
                      </button>
                      {countEditId === s.id && (
                        <span className="inline-flex items-center gap-1.5">
                          <input type="number" min={0} max={500} value={countValue}
                            onChange={(e) => setCountValue(e.target.value)}
                            className="rounded-lg border border-border bg-card px-2 py-1.5 text-xs font-bold w-20" />
                          <button onClick={() => saveCount(s)}
                            className="rounded-lg nk-brand-bg text-white px-3 py-1.5 text-xs font-extrabold">حفظ</button>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      {/* ===== دايلوج الفتح ===== */}
      <Dialog open={openDialog} onOpenChange={(o) => { if (!o) setOpenDialog(false); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>فتح جلسة خاصة</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Field label="المدرس المستأجر">
              {data.teachers.length === 0 ? (
                <p className="text-xs font-bold text-amber-600 dark:text-amber-400">مفيش مدرسين نشطين — ضيف المدرس الأول.</p>
              ) : (
                <select className={inputCls(false)} value={form.teacherId} onChange={(e) => setForm((f) => ({ ...f, teacherId: e.target.value }))}>
                  <option value="">اختار المدرس...</option>
                  {data.teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              )}
            </Field>
            <Field label="القاعة (اختياري)">
              <select className={inputCls(false)} value={form.roomId} onChange={(e) => setForm((f) => ({ ...f, roomId: e.target.value }))}>
                <option value="">من غير قاعة محددة</option>
                {data.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="التاريخ">
                <DateInput className={inputCls(false)} max={todayStr()} value={form.date} aria-label="تاريخ الجلسة"
                  onChange={(d) => setForm((f) => ({ ...f, date: d }))} />
              </Field>
              <Field label="وقت البداية">
                <input type="time" className={inputCls(false)} value={form.startTime}
                  onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))} />
              </Field>
            </div>
            <Field label="وقت النهاية (اختياري — ينفع وقت القفل)">
              <input type="time" className={inputCls(false)} value={form.endTime}
                onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))} />
            </Field>
            <Field label="ملاحظة (اختياري)">
              <input className={inputCls(false)} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="مثال: تأجير قاعة 2 — مراجعة فيزياء" />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="أجرة القاعة (اختياري — جنيه)">
                <input type="number" min={0} step="0.01" className={inputCls(false)} value={form.feeEgp}
                  onChange={(e) => setForm((f) => ({ ...f, feeEgp: e.target.value }))}
                  placeholder="مثال: 300" />
              </Field>
              <Field label="طريقة التحصيل">
                <select className={inputCls(false)} value={form.feeMethod} onChange={(e) => setForm((f) => ({ ...f, feeMethod: e.target.value }))}>
                  <option value="CASH">كاش</option>
                  <option value="VODAFONE">فودافون كاش</option>
                  <option value="INSTAPAY">انستا باي</option>
                </select>
              </Field>
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setOpenDialog(false)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">
                إلغاء
              </button>
              <button onClick={openSession} disabled={saveBusy || !form.teacherId || !form.startTime}
                className="inline-flex items-center gap-2 rounded-xl nk-brand-bg text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50">
                {saveBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <DoorOpen className="w-4 h-4" />} فتح الجلسة
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ===== تأكيد الإلغاء ===== */}
      <Dialog open={!!cancelTarget} onOpenChange={(o) => { if (!o) setCancelTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>إلغاء جلسة خاصة — {cancelTarget?.teacherName}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Field label="سبب الإلغاء (مطلوب وبيتسجل في التدقيق)">
              <input className={inputCls(false)} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)}
                placeholder="مثال: المدرس أنسح — القاعة محتاجة صيانة" />
            </Field>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setCancelTarget(null)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">
                رجوع
              </button>
              <button onClick={doCancel} disabled={saveBusy || !cancelReason.trim()}
                className={cn("inline-flex items-center gap-2 rounded-xl bg-rose-600 text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50")}>
                {saveBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />} تأكيد الإلغاء
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
