"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Inbox, CheckCheck, XCircle, Loader2, RefreshCw, MessageSquareText, User, Users2,
} from "lucide-react";
import { toast } from "sonner";
import { api, formatDateAR, type SessionUser } from "./lib";
import { SectionCard, Stat, Chip, Loading, EmptyState } from "./shared";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/* ============================================================
   رسائل المدرسين — طابور موافقة المدير (قسم داخل تاب الرسائل)
   ------------------------------------------------------------
   المدرس بيجهّز رسالة لطالب أو مجموعة من بورتاله → بتفضل هنا
   PENDING لحد ما المدير يعتمدها (بتتحول لطابور واتساب الحالي) أو
   يرفضها بسبب يوصله للمدرس. مفيش إرسال مباشر من المدرس نهائيًا،
   ومفيش إرسال مزدوج (قفل حالة + dedupeKey على مستوى الداتابيز).
   الطالب مفيش عنده أي قناة مراسلة — ده مخرج واحد بس للإدارة.
============================================================ */

type TeacherMessageRow = {
  id: string; number: string; teacherName: string; teacherId: string;
  target: { type: string; label: string };
  text: string; status: string; recipientCount: number; deliveredCount: number;
  requestedAt: string; reviewedAt: string | null; reviewedByName: string | null;
  reviewNote: string | null;
};

const STATUS_CHIP: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "بانتظار موافقتك", cls: "bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300" },
  APPROVED: { label: "معتمدة — في طابور الإرسال", cls: "bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300" },
  REJECTED: { label: "مرفوضة", cls: "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300" },
  DELIVERED: { label: "اتسلمت للطابور", cls: "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300" },
  PARTIAL: { label: "مسلّمة جزئيًا", cls: "bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300" },
  FAILED: { label: "فشل التسليم", cls: "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300" },
  APPROVING: { label: "جاري الاعتماد", cls: "bg-muted border-border text-muted-foreground" },
};

export function TeacherMessagesSection(_props: { user: SessionUser }) {
  const [messages, setMessages] = useState<TeacherMessageRow[] | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [decide, setDecide] = useState<{ msg: TeacherMessageRow; action: "approve" | "reject" } | null>(null);
  const [note, setNote] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const r = await api<{ pendingCount: number; messages: TeacherMessageRow[] }>("/api/teacher-messages");
      // أ-٤: ترتيب صريح بالحالة ثم الأحدث جوه كل حالة:
      // المستني → جاري الاعتماد → المعتمدة والمسلّمة → المرفوضة → الفاشلة وأي حالة تانية
      const rank = (s: string) =>
        s === "PENDING" ? 0
        : s === "APPROVING" ? 1
        : s === "APPROVED" || s === "DELIVERED" || s === "PARTIAL" ? 2
        : s === "REJECTED" ? 3
        : 4; // FAILED وأي حالة تانية
      const sorted = [...r.messages].sort((a, b) => {
        const d = rank(a.status) - rank(b.status);
        if (d !== 0) return d;
        return b.requestedAt.localeCompare(a.requestedAt);
      });
      setMessages(sorted);
      setPendingCount(r.pendingCount);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في تحميل رسائل المدرسين.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // تحديث حي: حدث الإشعارات بعد أي قرار + عدّاد 15 ثانية زي الجرس —
  // رسالة جديدة من بورتال المدرس تظهر في الطابور والعدّاد من غير ضغطة «تحديث الحالات»
  useEffect(() => {
    const onEvt = () => load();
    window.addEventListener("nk-staff-notifs", onEvt);
    const t = setInterval(() => load(), 15_000);
    return () => {
      window.removeEventListener("nk-staff-notifs", onEvt);
      clearInterval(t);
    };
  }, [load]);

  async function submitDecision() {
    if (!decide) return;
    setSaveBusy(true);
    try {
      await api("/api/teacher-messages", {
        method: "PATCH",
        body: { id: decide.msg.id, action: decide.action, note: note || undefined },
      });
      toast.success(
        decide.action === "approve"
          ? "الرسالة اتاعتمدت واتحطت في طابور واتساب أولياء الأمور."
          : "الرسالة اترفض — السبب هيوصّل للمدرس في بورتاله.",
      );
      // ب-٣: حدث فوري للجرس والعدّاد بعد القرار — من غير ما نستنى البولينج ١٥ ثانية
      window.dispatchEvent(new CustomEvent("nk-staff-notifs"));
      setDecide(null);
      setNote("");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    } finally {
      setSaveBusy(false);
    }
  }

  if (messages === null) return <Loading label="جاري تحميل رسائل المدرسين..." />;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="بانتظار الموافقة" value={pendingCount} tone={pendingCount > 0 ? "warning" : "default"} icon={<Inbox className="w-4 h-4" />} />
        <Stat label="معتمدة" value={messages.filter((m) => ["APPROVED", "DELIVERED", "PARTIAL"].includes(m.status)).length} tone="success" icon={<CheckCheck className="w-4 h-4" />} />
        <Stat label="مرفوضة" value={messages.filter((m) => m.status === "REJECTED").length} tone="muted" icon={<XCircle className="w-4 h-4" />} />
        <button onClick={load} disabled={busy}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-extrabold hover:bg-muted transition disabled:opacity-50">
          <RefreshCw className={busy ? "w-4 h-4 animate-spin" : "w-4 h-4"} /> تحديث الحالات
        </button>
      </div>

      <SectionCard title="طابور رسائل المدرسين" icon={<MessageSquareText className="w-4 h-4" />}>
        {messages.length === 0 ? (
          <EmptyState icon={<MessageSquareText className="w-6 h-6" />} title="مفيش رسائل من المدرسين"
            hint="المدرس بيجهّز الرسالة من بورتاله، وبتيجي هنا للموافقة قبل ما توصل لأولياء الأمور." />
        ) : (
          <div className="space-y-2.5">
            {messages.map((m) => {
              const chip = STATUS_CHIP[m.status] ?? STATUS_CHIP.PENDING;
              return (
                <div key={m.id} className="rounded-xl border border-border bg-card px-3.5 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="font-extrabold text-sm">{m.teacherName}</span>
                    <Chip className={chip.cls}>{chip.label}</Chip>
                    {m.target.type === "student"
                      ? <Chip><User className="w-3 h-3" /> {m.target.label}</Chip>
                      : <Chip><Users2 className="w-3 h-3" /> {m.target.label}</Chip>}
                    {m.recipientCount > 0 && <span className="text-[11px] font-bold text-muted-foreground">{m.recipientCount} مستلم</span>}
                    {m.deliveredCount > 0 && <span className="text-[11px] font-bold nk-brand-text">اتسلم {m.deliveredCount}</span>}
                    <span className="ms-auto text-[11px] font-semibold text-muted-foreground">{m.number} · {formatDateAR(m.requestedAt)}</span>
                  </div>
                  <p className="text-sm font-semibold mt-2 rounded-lg bg-muted/50 px-3 py-2 whitespace-pre-wrap">{m.text}</p>
                  {m.reviewNote && (
                    <p className="text-[11px] font-bold text-muted-foreground mt-1.5">
                      قرار {m.reviewedByName}{m.status === "REJECTED" ? " — سبب الرفض" : " — ملاحظة"}: {m.reviewNote}
                    </p>
                  )}
                  {m.status === "PENDING" && (
                    <div className="flex items-center gap-2 mt-2.5">
                      <button onClick={() => { setDecide({ msg: m, action: "approve" }); setNote(""); }}
                        className="inline-flex items-center gap-1.5 rounded-lg nk-brand-bg text-white px-3 py-1.5 text-xs font-extrabold transition active:scale-[0.97]">
                        <CheckCheck className="w-3.5 h-3.5" /> اعتماد وإرسال للطابور
                      </button>
                      <button onClick={() => { setDecide({ msg: m, action: "reject" }); setNote(""); }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 px-3 py-1.5 text-xs font-extrabold hover:bg-rose-100 dark:hover:bg-rose-900 transition">
                        <XCircle className="w-3.5 h-3.5" /> رفض
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      {/* ===== قرار الاعتماد/الرفض ===== */}
      <Dialog open={!!decide} onOpenChange={(o) => { if (!o) setDecide(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {decide?.action === "approve" ? `اعتماد رسالة ${decide.msg.teacherName}` : `رفض رسالة ${decide?.msg.teacherName ?? ""}`}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {decide && (
              <p className="text-sm font-semibold rounded-lg bg-muted/50 px-3 py-2 whitespace-pre-wrap">{decide.msg.text}</p>
            )}
            {decide?.action === "approve" && (
              <p className="text-xs font-bold text-muted-foreground">
                الاعتماد هيحول الرسالة لطابور واتساب لكل أولياء أمور المستلمين ({decide.msg.target.label}) — من غير أرقام ظاهرة هنا.
              </p>
            )}
            {decide?.action === "reject" && (
              <label className="block space-y-1.5">
                <span className="text-xs font-extrabold">سبب الرفض (إجباري — المدرس هيشوفه)</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
                  className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--c-primary)]"
                  placeholder="مثال: الرسالة فيها مواعيد مش مظبوطة — ظبطها وابعت تاني" />
              </label>
            )}
            {decide?.action === "approve" && (
              <label className="block space-y-1.5">
                <span className="text-xs font-extrabold">ملاحظة للاعتماد (اختياري)</span>
                <input value={note} onChange={(e) => setNote(e.target.value)}
                  className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--c-primary)]" />
              </label>
            )}
            <div className="flex gap-2 justify-end">
              <button onClick={() => setDecide(null)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">
                رجوع
              </button>
              <button
                onClick={submitDecision}
                disabled={saveBusy || (decide?.action === "reject" && !note.trim())}
                className={
                  decide?.action === "reject"
                    ? "inline-flex items-center gap-2 rounded-xl bg-rose-600 text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50"
                    : "inline-flex items-center gap-2 rounded-xl nk-brand-bg text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50"
                }>
                {saveBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {decide?.action === "approve" ? "اعتماد وإضافة للطابور" : "تأكيد الرفض"}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
