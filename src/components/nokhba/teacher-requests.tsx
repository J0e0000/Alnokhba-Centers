"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Inbox, Clock, Users, DoorOpen, AlertTriangle, Flame, CheckCircle2, XCircle,
  History, Loader2, CalendarRange, Plus, RefreshCw, ChevronDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { api, type SessionUser } from "./lib";
import { PageHeader, EmptyState, ListSkeleton } from "./shared";
import { formatTimeRange12, dayNameAR, formatDateAR } from "@/lib/normalize";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";

/* ============================================================
   طلبات المدرسين — صندوق الاستقبال/المدير
   ------------------------------------------------------------
   - بطاقة طلب: النوع/المدرس/الحصة/الوقت/عاجل؟ + فلاتر حالة ونوع وبحث.
   - تفاصيل: الأصل مقابل المقترح + سبب المدرس + تحذير السعة + stale +
     سجل التدقيق. الاعتماد بيفحص التعارض سيرفريًا وبيطبق على الجدول الفعلي.
   - مفيش شات — الطلب نفسه هو سجل التواصل، والرد بيوصله بإشعار.
============================================================ */

type TRPayload = {
  dayOfWeek?: number; startTime?: string; endTime?: string;
  roomId?: string; expectedCount?: number; delayMinutes?: number;
};

type RequestRow = {
  id: string; number: string; type: string; typeLabel: string; status: string;
  urgent: boolean; teacherId: string; teacherName: string;
  slotId: string | null; groupId: string | null;
  payload: TRPayload | null; snapshot: Record<string, unknown> | null;
  reason: string | null; message: string | null;
  reviewedByName: string | null; reviewedAt: string | null; reviewNote: string | null;
  capacityOverride: boolean; conflictOverride: boolean;
  applied: Record<string, unknown> | null;
  createdAt: string; updatedAt: string;
};

type DetailData = {
  request: RequestRow;
  current: {
    exists: boolean; stale?: boolean;
    dayOfWeek?: number; startTime?: string; endTime?: string; room?: string | null;
    expectedStudents?: number; roomCapacity?: number | null;
    message?: string;
  };
  audit: { id: string; userName: string; action: string; before: string | null; after: string | null; reason: string | null; createdAt: string }[];
};

const TYPE_META: Record<string, { icon: React.ReactNode; cls: string }> = {
  TIME_CHANGE: { icon: <Clock className="w-4 h-4" />, cls: "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300" },
  ROOM_CHANGE: { icon: <DoorOpen className="w-4 h-4" />, cls: "bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300" },
  COUNT_CHANGE: { icon: <Users className="w-4 h-4" />, cls: "bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300" },
  DELAY: { icon: <Clock className="w-4 h-4" />, cls: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" },
  EXTRA_CLASS: { icon: <Plus className="w-4 h-4" />, cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" },
  CANCEL: { icon: <XCircle className="w-4 h-4" />, cls: "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" },
};

const STATUS_META: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "مستني قرارك", cls: "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300" },
  APPROVED: { label: "اتفقت", cls: "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" },
  REJECTED: { label: "اترفضت", cls: "bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300" },
};

const TYPE_FILTERS = ["ALL", "TIME_CHANGE", "ROOM_CHANGE", "COUNT_CHANGE", "DELAY", "EXTRA_CLASS", "CANCEL"];
const TYPE_FILTER_LABELS: Record<string, string> = {
  ALL: "كل الأنواع", TIME_CHANGE: "تغيير ميعاد", ROOM_CHANGE: "تغيير قاعة",
  COUNT_CHANGE: "العدد المتوقع", DELAY: "تأخير", EXTRA_CLASS: "حصة إضافية", CANCEL: "إلغاء",
};

function slotLabel(snapshot: Record<string, unknown> | null): string {
  if (!snapshot) return "—";
  const day = dayNameAR(Number(snapshot.dayOfWeek ?? 0));
  const start = String(snapshot.startTime ?? "");
  const end = String(snapshot.endTime ?? "");
  return `${day} ${start ? formatTimeRange12(start, end || start) : ""}${snapshot.room ? ` · ${String(snapshot.room)}` : ""}`;
}

function payloadLabel(r: RequestRow): string {
  const p = r.payload;
  if (!p) return "—";
  switch (r.type) {
    case "TIME_CHANGE": {
      const parts: string[] = [];
      if (p.dayOfWeek !== undefined) parts.push(dayNameAR(p.dayOfWeek));
      if (p.startTime || p.endTime) parts.push(formatTimeRange12(p.startTime ?? String(r.snapshot?.startTime ?? "00:00"), p.endTime ?? p.startTime ?? "00:00"));
      return parts.join(" · ") || "—";
    }
    case "ROOM_CHANGE": return p.roomId ? `قاعة جديدة (${p.roomId.slice(-4)})` : "—";
    case "COUNT_CHANGE": return `متوقع ${p.expectedCount}`;
    case "DELAY": return `تأخير حوالي ${p.delayMinutes} دقيقة`;
    case "EXTRA_CLASS": {
      const parts: string[] = [];
      if (p.dayOfWeek !== undefined) parts.push(dayNameAR(p.dayOfWeek));
      if (p.startTime && p.endTime) parts.push(formatTimeRange12(p.startTime, p.endTime));
      return parts.join(" · ") || "—";
    }
    case "CANCEL": return "إلغاء الحصة من الجدول";
    default: return "—";
  }
}

export function TeacherRequestsView({ user }: { user: SessionUser }) {
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [pending, setPending] = useState(0);
  const [status, setStatus] = useState("PENDING");
  const [type, setType] = useState("ALL");
  const [q, setQ] = useState("");
  const [detail, setDetail] = useState<DetailData | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  // حالة قرار داخل الديالوج
  const [note, setNote] = useState("");
  const [confirmStale, setConfirmStale] = useState(false);
  const [confirmConflict, setConfirmConflict] = useState(false);
  const [conflictReason, setConflictReason] = useState("");
  const [conflicts, setConflicts] = useState<{ type: string; label: string; detail: string }[]>([]);
  const [capacityWarn, setCapacityWarn] = useState<{ room: string; expected: number; capacity: number } | null>(null);
  const [staleFlag, setStaleFlag] = useState(false);

  const load = useCallback(() => {
    const sp = new URLSearchParams({ status, type: type === "ALL" ? "" : type });
    if (q.trim()) sp.set("q", q.trim());
    api<{ requests: RequestRow[]; pending: number }>(`/api/teacher-requests?${sp.toString()}`, { silent: true })
      .then((d) => { setRows(d.requests); setPending(d.pending); })
      .catch(() => setRows([]));
  }, [status, type, q]);
  useEffect(() => { load(); }, [load]);

  // تحديث فوري لما يوصل إشعار طلب جديد (نفس حدث الجرس)
  useEffect(() => {
    const onNotif = () => load();
    window.addEventListener("nk-staff-notifs", onNotif);
    return () => window.removeEventListener("nk-staff-notifs", onNotif);
  }, [load]);

  const openDetail = async (id: string) => {
    setLoadingDetail(true);
    setConflicts([]); setCapacityWarn(null); setStaleFlag(false);
    setNote(""); setConfirmStale(false); setConfirmConflict(false); setConflictReason("");
    try {
      const d = await api<DetailData>(`/api/teacher-requests/${id}`);
      setDetail(d);
      setStaleFlag(d.current.stale === true);
    } catch { toast.error("مش قادر أفتح الطلب."); }
    finally { setLoadingDetail(false); }
  };

  const decide = async (action: "APPROVED" | "REJECTED") => {
    if (!detail) return;
    setBusy(true);
    try {
      const res = await api<Record<string, unknown>>(`/api/teacher-requests/${detail.request.id}/decide`, {
        method: "POST",
        body: { decision: action, note, confirmStale, confirmConflict, conflictReason },
        silent: true,
      });
      if (res.ok === true) {
        const cw = res.capacityWarning as typeof capacityWarn | null;
        if (action === "APPROVED") {
          toast.success(`الطلب ${detail.request.number} اتفق${cw ? " — بس انتبه: تجاوز سعة القاعة، ومسجل في التدقيق" : " — والجدول اتحدث"}`);
        } else {
          toast.success(`الطلب ${detail.request.number} اترفض — ردك هيوصل للمدرس بإشعار`);
        }
        setDetail(null);
        load();
      } else if (res.stale === true) {
        setStaleFlag(true);
        setConfirmStale(false);
        toast.error("الجدول اتعدل بعد ما المدرس بعت الطلب — راجع القيم الحالية وقيد مراجعة.");
      } else if (res.needsConfirm === true) {
        setConflicts((res.conflicts ?? []) as typeof conflicts);
        setConfirmConflict(false);
        toast.error("فيه تعارض في الجدول — راجع التفاصيل تحت قبل ما تعتمد.");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "حصلت مشكلة";
      toast.error(msg);
    } finally { setBusy(false); }
  };

  const pendingRows = rows?.filter((r) => r.status === "PENDING") ?? [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="طلبات المدرسين"
        subtitle="تغييرات مقترحة على الجدول من المدرسين — الاعتماد بيفحص التعارض والسعة وبيحدث الجدول الفعلي"
        action={
          <button onClick={load} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm hover:bg-muted" aria-label="تحديث">
            <RefreshCw className="w-4 h-4" /> تحديث
          </button>
        }
      />

      {/* مؤشر جديد + فلاتر */}
      <div className="flex flex-wrap items-center gap-2">
        {(["PENDING", "APPROVED", "REJECTED"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-bold transition-colors",
              status === s ? STATUS_META[s].cls : "border-border bg-card text-muted-foreground hover:bg-muted",
            )}
          >
            {STATUS_META[s].label}{s === "PENDING" && pending > 0 ? ` (${pending})` : ""}
          </button>
        ))}
        <select value={type} onChange={(e) => setType(e.target.value)} className="ms-auto rounded-lg border border-border bg-background px-3 py-1.5 text-xs">
          {TYPE_FILTERS.map((t) => <option key={t} value={t}>{TYPE_FILTER_LABELS[t]}</option>)}
        </select>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="بحث باسم المدرس..."
          className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs w-44"
        />
      </div>

      {rows === null ? (
        <ListSkeleton rows={4} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Inbox className="w-10 h-10" />}
          title={status === "PENDING" ? "مفيش طلبات مستنية" : "مفيش طلبات في الفلتر ده"}
          hint={status === "PENDING" ? "أول ما مدرس يبعت طلب هيظهر هنا فورًا ويوصلك إشعار." : "غير الفلتر أو استنى طلبات جديدة."}
        />
      ) : (
        <div className="space-y-2.5">
          {rows.map((r) => (
            <button
              key={r.id}
              onClick={() => openDetail(r.id)}
              className={cn(
                "w-full rounded-xl border bg-card p-3.5 text-start transition-colors hover:border-[var(--c-primary)]/50",
                r.urgent && r.status === "PENDING" ? "border-amber-300 dark:border-amber-700/60 shadow-[0_0_0_1px_rgba(251,191,36,.25)]" : "border-border",
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                {r.urgent && (
                  <span className="flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-extrabold text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">
                    <Flame className="w-3 h-3" /> عاجل
                  </span>
                )}
                <span className={cn("flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold", TYPE_META[r.type]?.cls)}>
                  {TYPE_META[r.type]?.icon} {r.typeLabel}
                </span>
                <span className="nk-num text-[11px] text-muted-foreground">{r.number}</span>
                <span className={cn("rounded-md border px-2 py-0.5 text-[11px] font-bold", STATUS_META[r.status]?.cls)}>
                  {STATUS_META[r.status]?.label}
                </span>
                <span className="ms-auto text-[11px] text-muted-foreground" dir="auto">
                  {formatDateAR(r.createdAt.slice(0, 10))} · {r.createdAt.slice(11, 16)}
                </span>
              </div>
              <div className="mt-1.5 text-sm font-bold">{r.teacherName}</div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                <span className="flex items-center gap-1"><CalendarRange className="w-3 h-3" /> من: {slotLabel(r.snapshot)}</span>
                <span className="flex items-center gap-1 font-medium text-foreground/80">إلى: {payloadLabel(r)}</span>
              </div>
              {r.reason && <div className="mt-1 line-clamp-1 text-xs italic text-muted-foreground">«{r.reason}»</div>}
            </button>
          ))}
        </div>
      )}

      {/* ===== ديالوج التفاصيل والقرار ===== */}
      <Dialog open={!!detail || loadingDetail} onOpenChange={(o) => { if (!o && !busy) setDetail(null); }}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-xl">
          {loadingDetail || !detail ? (
            <div className="flex items-center justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  {detail.request.urgent && <Flame className="w-4 h-4 text-amber-500" />}
                  {detail.request.typeLabel} — {detail.request.teacherName}
                  <span className="nk-num text-xs text-muted-foreground">{detail.request.number}</span>
                  <span className={cn("rounded-md border px-2 py-0.5 text-[11px] font-bold", STATUS_META[detail.request.status]?.cls)}>
                    {STATUS_META[detail.request.status]?.label}
                  </span>
                </DialogTitle>
                <DialogDescription>
                  {detail.request.status === "PENDING"
                    ? "راجع المقترح مقابل الجدول الحالي — الاعتماد بيطبق على الجدول الرسمي فورًا."
                    : `اتقرر${detail.request.reviewedAt ? ` ${formatDateAR(detail.request.reviewedAt.slice(0, 10))}` : ""} بواسطة ${detail.request.reviewedByName ?? "—"}.`}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-sm">
                {/* الأصل مقابل المقترح */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-border bg-muted/40 p-2.5">
                    <div className="mb-1 text-[11px] font-bold text-muted-foreground">الجدول الحالي</div>
                    <div className="font-bold">{slotLabel(detail.request.snapshot)}</div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {String(detail.request.snapshot?.subject ?? "—")} · {String(detail.request.snapshot?.grade ?? "—")} · {String(detail.request.snapshot?.groupName ?? "—")}
                    </div>
                    {detail.current.exists && detail.request.type !== "EXTRA_CLASS" && (
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        الآن فعليًا: {dayNameAR(detail.current.dayOfWeek ?? 0)} {detail.current.startTime ? formatTimeRange12(detail.current.startTime, detail.current.endTime ?? detail.current.startTime) : ""} · {detail.current.room ?? "بدون قاعة"}
                      </div>
                    )}
                  </div>
                  <div className="rounded-lg border border-[var(--c-primary)]/30 bg-[var(--c-primary)]/5 p-2.5">
                    <div className="mb-1 text-[11px] font-bold text-[var(--c-primary)]">المقترح</div>
                    <div className="font-bold">{payloadLabel(detail.request)}</div>
                    {detail.request.type === "ROOM_CHANGE" && (
                      <div className="mt-0.5 text-[11px] text-muted-foreground">نفس التوقيت — نقل قاعة فقط</div>
                    )}
                    {detail.request.type === "CANCEL" && (
                      <div className="mt-0.5 text-[11px] text-muted-foreground">الحصة هتتقفل من الجدول الرسمي</div>
                    )}
                  </div>
                </div>

                {/* تحذير stale — الجدول اتعدل بعد الإرسال */}
                {staleFlag && detail.request.status === "PENDING" && (
                  <div className="rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-300">
                    <b>الجدول اتعدل بعد ما المدرس بعت الطلب.</b> القيم الحالية ظاهرة فوق — لو لسه عايز تعتمد على الوضع الجديد، علّم «راجعت الوضع المحدث» تحت.
                  </div>
                )}

                {/* تحذير السعة */}
                {detail.current.exists && detail.current.roomCapacity != null && detail.current.expectedStudents != null && detail.current.expectedStudents > detail.current.roomCapacity && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <b>تجاوز سعة القاعة:</b> المتوقع <b className="nk-num">{detail.current.expectedStudents}</b> وسعة «{detail.current.room}» <b className="nk-num">{detail.current.roomCapacity}</b>.
                      الاعتماد مسموح كقرار إداري — وبيتسجل في سجل التدقيق.
                    </div>
                  </div>
                )}

                {/* سبب المدرس + رسالته */}
                {(detail.request.reason || detail.request.message) && (
                  <div className="rounded-lg border border-border bg-card p-2.5">
                    {detail.request.reason && <div className="text-xs"><b>سبب المدرس:</b> {detail.request.reason}</div>}
                    {detail.request.message && <div className="mt-1 text-xs text-muted-foreground">{detail.request.message}</div>}
                  </div>
                )}

                {/* التعارضات من محاولة اعتماد سابقة */}
                {conflicts.length > 0 && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
                    <div className="mb-1 font-bold">تعارضات الجدول — لازم تأكيد صريح + سبب:</div>
                    <ul className="list-inside list-disc space-y-0.5">
                      {conflicts.map((c, i) => <li key={i}><b>{c.label}:</b> {c.detail}</li>)}
                    </ul>
                    <label className="mt-2 flex items-center gap-2 font-bold">
                      <input type="checkbox" checked={confirmConflict} onChange={(e) => setConfirmConflict(e.target.checked)} />
                      هعتمد رغم التعارض (مقرر إداري مسجل)
                    </label>
                    {confirmConflict && (
                      <input
                        value={conflictReason}
                        onChange={(e) => setConflictReason(e.target.value)}
                        placeholder="اكتب سبب التجاوز (إلزامي)"
                        className="mt-1.5 w-full rounded-md border border-rose-300 bg-background px-2 py-1.5 text-xs"
                      />
                    )}
                  </div>
                )}

                {/* أزرار القرار */}
                {detail.request.status === "PENDING" && (
                  <div className="space-y-2 rounded-lg border border-border p-2.5">
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="رد للمدرس — يوصله بإشعار مع القرار (سبب الرفض إلزامي)"
                      className="w-full rounded-md border border-border bg-background px-2.5 py-2 text-xs"
                    />
                    {staleFlag && (
                      <label className="flex items-center gap-2 text-xs font-bold text-sky-700 dark:text-sky-300">
                        <input type="checkbox" checked={confirmStale} onChange={(e) => setConfirmStale(e.target.checked)} />
                        راجعت الوضع المحدث للجدول وأوافق على الاعتماد
                      </label>
                    )}
                    <div className="flex gap-2">
                      <button
                        onClick={() => decide("APPROVED")}
                        disabled={busy || (staleFlag && !confirmStale) || (conflicts.length > 0 && (!confirmConflict || !conflictReason.trim()))}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} اعتماد وتحديث الجدول
                      </button>
                      <button
                        onClick={() => decide("REJECTED")}
                        disabled={busy || !note.trim()}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-rose-300 px-3 py-2 text-sm font-bold text-rose-700 hover:bg-rose-50 dark:border-rose-800/60 dark:text-rose-300 dark:hover:bg-rose-950/40 disabled:opacity-50"
                      >
                        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <XCircle className="w-4 h-4" />} رفض
                      </button>
                    </div>
                  </div>
                )}

                {/* الأثر المطبق + سجل التدقيق */}
                {detail.request.applied && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                    <b>الاتطبق فعلًا على الجدول:</b> <code dir="ltr" className="text-[10px]">{JSON.stringify((detail.request.applied as Record<string, unknown>).slot ?? detail.request.applied)}</code>
                  </div>
                )}
                {detail.request.capacityOverride && (
                  <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300">⚠️ اتقرر رغم تجاوز سعة القاعة — مسجل في التدقيق باسم {detail.request.reviewedByName}</div>
                )}
                {detail.request.conflictOverride && (
                  <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300">⚠️ اتقرر رغم تعارض جدول — مسجل في التدقيق باسم {detail.request.reviewedByName}</div>
                )}

                {detail.audit.length > 0 && (
                  <details className="rounded-lg border border-border">
                    <summary className="flex cursor-pointer items-center gap-1.5 p-2.5 text-xs font-bold text-muted-foreground">
                      <History className="w-3.5 h-3.5" /> سجل التدقيق ({detail.audit.length})
                      <ChevronDown className="w-3.5 h-3.5" />
                    </summary>
                    <div className="divide-y divide-border border-t border-border">
                      {detail.audit.map((a) => (
                        <div key={a.id} className="p-2.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <b>{a.action}</b>
                            <span className="text-muted-foreground" dir="auto">{formatDateAR(a.createdAt.slice(0, 10))} {a.createdAt.slice(11, 16)}</span>
                          </div>
                          <div className="text-muted-foreground">{a.userName}{a.reason ? ` — ${a.reason}` : ""}</div>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
