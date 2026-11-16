"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarCheck2, ChevronRight, ChevronLeft, Users, DoorOpen,
  Send, Loader2, AlertTriangle, Flame, CheckCircle2, XCircle, Hourglass,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { api, type SessionUser } from "./lib";
import { PageHeader, EmptyState, SectionCard, ListSkeleton } from "./shared";
import { formatTimeRange12, dayNameAR, formatDateAR } from "@/lib/normalize";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";

/* ============================================================
   جدولي — شاشة المدرس في التطبيق الرئيسي
   ------------------------------------------------------------
   - الجدول الأسبوعي الشخصي (سيرفريًا محصور بحصصه — الهوية من الجلسة).
   - فتح أي حصة → طلب منظم (ميعاد/قاعة/عدد متوقع/تأخير/حصة إضافية/إلغاء)
     بحقول تظهر حسب النوع المختار بس.
   - طلباتي: المعلق/المقبول/المرفوض + رد الموظف.
   - المدرس عمره ما يعدل الجدول الرسمي — الطلب بيجيب قرار الموظف.
============================================================ */

type SlotRow = {
  id: string; startTime: string; endTime: string; room: string | null;
  roomCapacity: number | null; roomNote: string | null;
  groupId: string; groupName: string;
  subject: string; grade: string;
  enrolled: number; expectedStudents: number; overCapacity: boolean;
};

type WeekData = {
  teacher: { id: string; name: string; phone: string | null };
  days: { dayOfWeek: number; slots: SlotRow[] }[];
};

type MyRequest = {
  id: string; number: string; type: string; typeLabel: string; status: string;
  urgent: boolean;
  payload: Record<string, unknown> | null; snapshot: Record<string, unknown> | null;
  reason: string | null; message: string | null;
  reviewedByName: string | null; reviewedAt: string | null; reviewNote: string | null;
  createdAt: string;
};

type RoomOpt = { id: string; name: string; capacity: number | null; note: string | null };

const DAY_ORDER = [6, 0, 1, 2, 3, 4, 5];

const REQ_TYPES = ["TIME_CHANGE", "ROOM_CHANGE", "COUNT_CHANGE", "DELAY", "EXTRA_CLASS", "CANCEL"] as const;
type ReqType = (typeof REQ_TYPES)[number];
const REQ_TYPE_LABELS: Record<ReqType, string> = {
  TIME_CHANGE: "تغيير الميعاد",
  ROOM_CHANGE: "تغيير القاعة",
  COUNT_CHANGE: "العدد المتوقع",
  DELAY: "هوصل متأخر",
  EXTRA_CLASS: "حصة إضافية",
  CANCEL: "إلغاء الحصة",
};

const MY_STATUS_META: Record<string, { label: string; icon: React.ReactNode; cls: string }> = {
  PENDING: { label: "مستني مراجعة", icon: <Hourglass className="w-3.5 h-3.5" />, cls: "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300" },
  APPROVED: { label: "اتفقت", icon: <CheckCircle2 className="w-3.5 h-3.5" />, cls: "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" },
  REJECTED: { label: "اترفض", icon: <XCircle className="w-3.5 h-3.5" />, cls: "bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300" },
};

function dateOfDayInWeek(reference: Date, dayOfWeek: number): string {
  const d = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate());
  const offset = (d.getDay() + 1) % 7; // السبت=0 … الجمعة=6
  d.setDate(d.getDate() - offset + ((dayOfWeek + 1) % 7));
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

type ReqFor = { slot: SlotRow | null; slotDay: number };

export function TeacherMyScheduleView({ user }: { user: SessionUser }) {
  const [weekRef, setWeekRef] = useState(() => new Date());
  const [week, setWeek] = useState<WeekData | null>(null);
  const [loading, setLoading] = useState(true);
  const [myRequests, setMyRequests] = useState<MyRequest[] | null>(null);
  const [rooms, setRooms] = useState<RoomOpt[]>([]);
  const [requestFor, setRequestFor] = useState<ReqFor | null>(null);

  const loadWeek = useCallback(() => {
    setLoading(true);
    api<WeekData>("/api/teacher-schedule?teacherId=self", { silent: true })
      .then((d) => setWeek(d))
      .catch(() => setWeek(null))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    const t = setTimeout(loadWeek, 0);
    return () => clearTimeout(t);
  }, [loadWeek]);

  const loadRequests = useCallback(() => {
    api<{ requests: MyRequest[] }>("/api/teacher-requests", { silent: true })
      .then((d) => setMyRequests(d.requests))
      .catch(() => setMyRequests([]));
  }, []);
  useEffect(() => { loadRequests(); }, [loadRequests]);

  useEffect(() => {
    api<{ rooms: RoomOpt[] }>("/api/rooms", { silent: true })
      .then((d) => setRooms(d.rooms))
      .catch(() => {});
  }, []);

  // تحديث طلباتي فورًا لما يوصل إشعار قرار من الموظف
  useEffect(() => {
    const onNotif = () => loadRequests();
    window.addEventListener("nk-staff-notifs", onNotif);
    return () => window.removeEventListener("nk-staff-notifs", onNotif);
  }, [loadRequests]);

  const myGroups = useMemo(() => {
    if (!week) return [];
    const map = new Map<string, { id: string; label: string }>();
    for (const d of week.days) for (const s of d.slots) {
      if (!map.has(s.groupId)) map.set(s.groupId, { id: s.groupId, label: `${s.subject} — ${s.groupName} (${s.grade})` });
    }
    return [...map.values()];
  }, [week]);

  const shiftWeek = (dir: 1 | -1) => {
    const d = new Date(weekRef);
    d.setDate(d.getDate() + dir * 7);
    setWeekRef(d);
  };

  const weekLabel = useMemo(() => `${formatDateAR(dateOfDayInWeek(weekRef, 6))} — ${formatDateAR(dateOfDayInWeek(weekRef, 5))}`, [weekRef]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="جدولي"
        subtitle={week ? `جدولك الأسبوعي يا ${week.teacher.name} — تطلب تعديل أي حصة من هنا والقرار يوصلك برسالة` : "جدولك الأسبوعي وطلباتك على الحصص"}
        action={
          <span className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-bold text-muted-foreground nk-num">
            {myRequests?.filter((r) => r.status === "PENDING").length ?? 0} طلب معلق
          </span>
        }
      />

      {/* تنقل الأسابيع */}
      <div className="flex items-center justify-between rounded-xl border border-border bg-card px-3 py-2">
        <button onClick={() => shiftWeek(-1)} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm hover:bg-muted" aria-label="الأسبوع السابق">
          <ChevronRight className="w-4 h-4" /> السابق
        </button>
        <div className="text-center text-sm font-bold">{weekLabel}</div>
        <button onClick={() => shiftWeek(1)} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm hover:bg-muted" aria-label="الأسبوع الجاي">
          الجاي <ChevronLeft className="w-4 h-4" />
        </button>
      </div>
      <div className="flex justify-center">
        <button onClick={() => setWeekRef(new Date())} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
          رجوع للأسبوع الحالي
        </button>
      </div>

      {loading ? (
        <ListSkeleton rows={4} />
      ) : !week || week.days.every((d) => d.slots.length === 0) ? (
        <EmptyState icon={<CalendarCheck2 className="w-10 h-10" />} title="مفيش حصص مجدولة ليكي" hint="لو المفروض عندك حصص، كلّم الاستقبال يضيفها في الجدول." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {DAY_ORDER.map((dow) => {
            const slots = week.days.find((d) => d.dayOfWeek === dow)?.slots ?? [];
            return (
              <div key={dow} className={cn("rounded-xl border p-3", slots.length ? "border-border bg-card" : "border-dashed border-border/60 bg-muted/30")}>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-bold">{dayNameAR(dow)}</span>
                  <span className="text-[11px] text-muted-foreground" dir="ltr">{formatDateAR(dateOfDayInWeek(weekRef, dow))}</span>
                </div>
                {slots.length === 0 ? (
                  <div className="py-3 text-center text-xs text-muted-foreground">راحة</div>
                ) : (
                  <div className="space-y-2">
                    {slots.map((s) => (
                      <MySlotChip key={s.id} slot={s} onOpen={() => setRequestFor({ slot: s, slotDay: dow })} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* طلباتي */}
      <SectionCard title="طلباتي" icon={<Send className="w-4 h-4" />}>
        {myRequests === null ? (
          <ListSkeleton rows={2} />
        ) : myRequests.length === 0 ? (
          <EmptyState title="لسه مفيش طلبات" hint="افتح أي حصة من جدولك واضغط «طلب تعديل على الحصة»." />
        ) : (
          <div className="space-y-2">
            {myRequests.map((r) => (
              <div key={r.id} className={cn("rounded-lg border p-3", r.status === "PENDING" ? "border-amber-200 dark:border-amber-800/60" : "border-border")}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold", MY_STATUS_META[r.status]?.cls)}>
                    {MY_STATUS_META[r.status]?.icon} {MY_STATUS_META[r.status]?.label}
                  </span>
                  {r.urgent && r.status === "PENDING" && <Flame className="w-3.5 h-3.5 text-amber-500" />}
                  <span className="text-xs font-bold">{r.typeLabel}</span>
                  <span className="nk-num text-[11px] text-muted-foreground">{r.number}</span>
                  <span className="ms-auto text-[11px] text-muted-foreground">{formatDateAR(r.createdAt.slice(0, 10))}</span>
                </div>
                {r.snapshot?.subject ? (
                  <div className="mt-1 text-xs text-muted-foreground">
                    {String(r.snapshot.subject)} — {dayNameAR(Number(r.snapshot.dayOfWeek ?? 0))} {String(r.snapshot.startTime ?? "")}
                  </div>
                ) : null}
                {r.reviewNote && (
                  <div className="mt-1.5 rounded-md bg-muted px-2 py-1.5 text-xs">
                    <b>رد {r.reviewedByName ?? "الموظف"}:</b> {r.reviewNote}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {requestFor && (
        <RequestDialog
          reqFor={requestFor}
          rooms={rooms}
          groups={myGroups}
          onClose={() => setRequestFor(null)}
          onDone={() => { setRequestFor(null); loadRequests(); }}
        />
      )}
    </div>
  );
}

function MySlotChip({ slot, onOpen }: { slot: SlotRow; onOpen: () => void }) {
  return (
    <div className="rounded-lg border border-border bg-background p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="nk-num text-xs font-extrabold text-muted-foreground">{formatTimeRange12(slot.startTime, slot.endTime)}</span>
        {slot.overCapacity && (
          <span className="flex items-center gap-0.5 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" title={`المتوقع ${slot.expectedStudents} أكبر من سعة القاعة`}>
            <AlertTriangle className="w-3 h-3" /> أكبر من السعة
          </span>
        )}
      </div>
      <div className="mt-0.5 text-sm font-bold leading-tight">{slot.subject}</div>
      <div className="text-[11px] text-muted-foreground">{slot.groupName} · {slot.grade}</div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1"><DoorOpen className="w-3 h-3" /> {slot.room ?? "بدون قاعة"}</span>
        <span className="flex items-center gap-1 nk-num"><Users className="w-3 h-3" /> {slot.expectedStudents}{slot.roomCapacity != null ? `/${slot.roomCapacity}` : ""}</span>
      </div>
      <button
        onClick={onOpen}
        className="mt-1.5 w-full rounded-md border border-[var(--c-primary)]/40 bg-[var(--c-primary)]/5 py-1 text-[11px] font-bold text-[var(--c-primary)] hover:bg-[var(--c-primary)]/10"
      >
        طلب تعديل على الحصة
      </button>
    </div>
  );
}

// ============================= ديالوج الطلب المنظم — حقول حسب النوع =============================

const DELAY_OPTIONS = [10, 15, 20, 30, 45, 60, 90];

function RequestDialog({ reqFor, rooms, groups, onClose, onDone }: {
  reqFor: ReqFor;
  rooms: RoomOpt[];
  groups: { id: string; label: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [type, setType] = useState<ReqType>("TIME_CHANGE");
  const [day, setDay] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [roomId, setRoomId] = useState("");
  const [expectedCount, setExpectedCount] = useState("");
  const [delayMinutes, setDelayMinutes] = useState("15");
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [busy, setBusy] = useState(false);

  const slot = reqFor.slot;

  const submit = async () => {
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {};
      if (type === "TIME_CHANGE") {
        if (day !== "") payload.dayOfWeek = Number(day);
        if (start) payload.startTime = start;
        if (end) payload.endTime = end;
        if (payload.dayOfWeek === undefined && !payload.startTime && !payload.endTime) {
          throw new Error("حدد التعديل المقترح: اليوم أو الميعاد على الأقل.");
        }
        if (payload.startTime && !payload.endTime) payload.endTime = slot?.endTime ?? "";
        if (!payload.startTime && payload.endTime) payload.startTime = slot?.startTime ?? "";
      }
      if (type === "ROOM_CHANGE") {
        if (!roomId) throw new Error("اختار القاعة الجديدة.");
        payload.roomId = roomId;
      }
      if (type === "EXTRA_CLASS") {
        if (!groupId) throw new Error("اختار المجموعة.");
        if (!start || !end) throw new Error("اكتب وقت الحصة الإضافية.");
        payload.dayOfWeek = Number(day === "" ? "6" : day);
        payload.startTime = start;
        payload.endTime = end;
        if (roomId) payload.roomId = roomId;
      }
      if (type === "COUNT_CHANGE") {
        const c = Number(expectedCount);
        if (!Number.isInteger(c) || c < 1 || c > 500) throw new Error("اكتب عدد متوقع صحيح (1-500).");
        payload.expectedCount = c;
      }
      if (type === "DELAY") payload.delayMinutes = Number(delayMinutes);

      await api("/api/teacher-requests", {
        method: "POST",
        body: {
          type,
          slotId: slot?.id,
          groupId: type === "EXTRA_CLASS" ? groupId : undefined,
          payload,
          reason: reason || undefined,
          message: message || undefined,
          urgent,
        },
      });
      toast.success("طلبك اتبعت — الاستقبال استلم إشعار فوري، وقرارهم هيوصلك برسالة هنا");
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "مش قادر أرسل الطلب.");
    } finally { setBusy(false); }
  };

  const selectedRoom = rooms.find((r) => r.id === roomId);

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>طلب تعديل — {slot ? `${slot.subject} (${slot.groupName})` : "حصة إضافية"}</DialogTitle>
          <DialogDescription>
            الطلب بيروح للاستقبال بإشعار فوري — القرار هيوصلك برسالة هنا. مفيش تعديل مباشر على الجدول الرسمي.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          {/* الحصة الأساسية + قيمها الحالية */}
          {slot && (
            <div className="rounded-lg border border-border bg-muted/40 p-2.5 text-xs">
              <div className="font-bold">{slot.subject} · {slot.groupName} · {slot.grade}</div>
              <div className="mt-0.5 text-muted-foreground">
                {dayNameAR(reqFor.slotDay)} · {formatTimeRange12(slot.startTime, slot.endTime)} · القاعة: {slot.room ?? "بدون قاعة"} · متوقع {slot.expectedStudents}{slot.roomCapacity != null ? ` من سعة ${slot.roomCapacity}` : " (سعة القاعة غير محددة)"}
              </div>
            </div>
          )}

          {/* نوع الطلب */}
          <div className="grid grid-cols-2 gap-1.5">
            {REQ_TYPES.map((t) => (
              <button
                key={t}
                onClick={() => setType(t)}
                disabled={t === "EXTRA_CLASS" && groups.length === 0}
                className={cn(
                  "rounded-lg border px-2 py-1.5 text-xs font-bold transition-colors disabled:opacity-40",
                  type === t ? "border-[var(--c-primary)] bg-[var(--c-primary)]/10 text-[var(--c-primary)]" : "border-border bg-card hover:bg-muted",
                )}
              >
                {REQ_TYPE_LABELS[t]}
              </button>
            ))}
          </div>

          {/* الحقول المنظمة حسب النوع */}
          {type === "TIME_CHANGE" && (
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs font-bold">اليوم الجديد
                <select value={day} onChange={(e) => setDay(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs">
                  <option value="">زي ما هو</option>
                  {DAY_ORDER.map((d) => <option key={d} value={d}>{dayNameAR(d)}</option>)}
                </select>
              </label>
              <label className="text-xs font-bold">من الساعة
                <input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs" />
              </label>
              <label className="text-xs font-bold">للساعة
                <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs" />
              </label>
            </div>
          )}
          {(type === "ROOM_CHANGE" || type === "EXTRA_CLASS") && (
            <label className="block text-xs font-bold">القاعة
              <select value={roomId} onChange={(e) => setRoomId(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs">
                <option value="">{type === "ROOM_CHANGE" ? "اختار القاعة الجديدة..." : "بدون قاعة"}</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}{r.capacity != null ? ` (سعة ${r.capacity})` : " (سعة غير محددة)"}</option>)}
              </select>
              {selectedRoom?.note && <span className="mt-0.5 block text-[10px] text-muted-foreground">{selectedRoom.note}</span>}
            </label>
          )}
          {type === "EXTRA_CLASS" && (
            <>
              <label className="block text-xs font-bold">المجموعة
                <select value={groupId} onChange={(e) => setGroupId(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs">
                  {groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className="text-xs font-bold">اليوم
                  <select value={day} onChange={(e) => setDay(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs">
                    {DAY_ORDER.map((d) => <option key={d} value={d}>{dayNameAR(d)}</option>)}
                  </select>
                </label>
                <label className="text-xs font-bold">من
                  <input type="time" value={start} onChange={(e) => setStart(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs" />
                </label>
                <label className="text-xs font-bold">لـ
                  <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs" />
                </label>
              </div>
            </>
          )}
          {type === "COUNT_CHANGE" && (
            <label className="block text-xs font-bold">العدد المتوقع الجديد
              <input
                type="number" min={1} max={500} value={expectedCount} onChange={(e) => setExpectedCount(e.target.value)}
                placeholder={slot ? String(slot.expectedStudents) : ""}
                className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs nk-num"
              />
              {slot?.overCapacity && (
                <span className="mt-1 flex items-center gap-1 text-[10px] font-bold text-amber-600">
                  <AlertTriangle className="w-3 h-3" /> الحصة حاليًا أكبر من سعة القاعة — الطلب هيخلي الاستقبال ياخد القرار الصح
                </span>
              )}
            </label>
          )}
          {type === "DELAY" && (
            <label className="block text-xs font-bold">التأخير المتوقع
              <select value={delayMinutes} onChange={(e) => setDelayMinutes(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs nk-num">
                {DELAY_OPTIONS.map((d) => <option key={d} value={d}>{d} دقيقة</option>)}
              </select>
            </label>
          )}

          {/* السبب والرسالة */}
          <label className="block text-xs font-bold">
            {type === "CANCEL" ? "سبب الإلغاء (إلزامي)" : "السبب"}
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              placeholder={type === "CANCEL" ? "اكتب ليه عايز تلغي الحصة..." : "اختصار للسبب يوصل مع الطلب"}
              className="mt-1 w-full rounded-md border border-border bg-background px-2.5 py-2 text-xs"
            />
          </label>
          <label className="block text-xs font-bold">
            تفاصيل إضافية (اختياري)
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={2}
              className="mt-1 w-full rounded-md border border-border bg-background px-2.5 py-2 text-xs"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-bold">
            <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
            <Flame className="w-3.5 h-3.5 text-amber-500" /> عاجل (تأخير فوري/تغيير ضروري دلوقتي)
          </label>

          <button
            onClick={submit}
            disabled={busy || (type === "CANCEL" && !reason.trim())}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--c-primary)] px-3 py-2.5 text-sm font-bold text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} إرسال الطلب للاستقبال
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
