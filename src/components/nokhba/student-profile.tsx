"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ChevronRight, Phone, User, Printer, School, StickyNote, BookOpen, Clock, QrCode,
  Wallet, TrendingDown, TrendingUp, MessageCircle, Pencil, Loader2, Scale, Undo2, ClipboardCheck, Award, Check, XCircle, Bell,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPhoneIntl } from "@/lib/normalize";
import {
  api, fmt, fmtE, formatDateAR, formatTime12, balanceLabel, STUDENT_STATUS, TXN_LABEL,
  ATTENDANCE_LABEL, PAY_METHOD_LABEL, userCan, userCanRequest, type SessionUser, formatDateTimeAR } from "./lib";
import { PageHeader, Chip, BalanceChip, SectionCard, Loading, EmptyState, Stat, MoneyStat, InfoRow } from "./shared";
import { ContactActions } from "./contact-actions";
import { SmartPhoneInput } from "./smart-phone-input";
import { StudentQrLinkModal } from "./student-qr-link";
import { PaymentPanel } from "./scan";
import { TransactionPrintButton } from "./receipt-actions";
import { StudentFormDialog } from "./students";
import { StudentCardPrint } from "./cards";
import { CertificateDialog } from "./extras/certificate"; /* NK+ */
import { useExtras } from "./extras/flags"; /* NK+ */
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";

type Profile = {
  student: {
    id: string; code: string; externalCode: string | null; qrToken: string; name: string; phone: string | null; parentName: string | null;
    parentPhone: string | null; grade: string | null; school: string | null; status: string;
    notes: string | null; createdAt: string;
  };
  balance: number;
  totalPaid: number;
  totalCharged: number;
  subjectStats: {
    groupId: string; subject: string; groupName: string; teacher: string | null;
    price: number; isOverride: boolean; status: string; attended: number;
    weeklyTimes: { day: number; start: string; end: string; room: string | null }[]; classmates: number;
  }[];
  attendance: { id: string; date: string; startTime: string; status: string; subject: string; charged: number | null }[];
  transactions: { id: string; type: string; amount: number; method: string | null; reason: string | null; createdAt: string; byName?: string | null }[];
  attendancePct?: number | null; // §11 نسبة الحضور آخر 30 يوم (null = مفيش حصص)
  notifications?: { id: string; type: string; title: string; body: string; createdAt: string; readAt: string | null }[]; // §11 آخر إشعارات وصلت للطالب
};

/** شكل مجموعات /api/academics (نفس Academics في students.tsx) — لدايلوج تعديل الطالب */
type AcademicsGroups = { id: string; name: string; subject: string; subjectId: string; grade: string; gradeId: string; teacher: string | null; price: number; teacherPercent: number }[];

/** §11 تسميات أنواع إشعارات الطالب (نفس قائمة السكيما) */
const NOTIF_TYPE_LABEL: Record<string, string> = {
  ANNOUNCEMENT: "إعلان",
  SCHEDULE_CHANGE: "تغيير جدول",
  TIME_CHANGE: "تغيير ميعاد",
  LOCATION_CHANGE: "تغيير مكان",
  PAYMENT: "دفع",
  REFUND: "استرداد",
  ADJUSTMENT: "تسوية",
  ATTENDANCE: "حضور",
  WALLET: "محفظة",
  QUIZ: "اختبار",
};

export function StudentProfileView({ user, studentId, onBack }: {
  user: SessionUser; studentId: string; onBack: () => void;
}) {
  const [data, setData] = useState<Profile | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [qrLinkOpen, setQrLinkOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [certOpen, setCertOpen] = useState(false); /* NK+ */
  const { flags: extras } = useExtras(); /* NK+ */
  const [reload, setReload] = useState(0);

  useEffect(() => {
    api<Profile>(`/api/students/${studentId}`).then(setData).catch(() => {});
  }, [studentId, reload]);

  if (!data) return <Loading />;
  const s = data.student;
  const bal = balanceLabel(data.balance);

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="flex items-center gap-1 text-sm font-bold text-muted-foreground hover:text-foreground transition">
        <ChevronRight className="w-4 h-4" /> رجوع للطلاب
      </button>

      <PageHeader
        title={s.name}
        subtitle={s.externalCode
          ? `كود داخلي: ${s.code} · كود خارجي: ${s.externalCode} · ${s.grade ?? "بدون مرحلة"}`
          : `كود داخلي: ${s.code} · ${s.grade ?? "بدون مرحلة"}`}
        action={
          <div className="flex items-center gap-2 flex-wrap justify-end">
            <ContactActions target={s} size="md" showLabels />
            {/* «خليني اقدر ابعت qr link زرار واضح»، طلب المالك: زرار واحد واضح يفتح اللينك والـ QR والإرسال */}
            <button onClick={() => setQrLinkOpen(true)} title="لينك بورتال الطالب، QR + إرسال واتساب + نسخ"
              className="nk-brand-bg text-white font-extrabold rounded-xl px-3.5 py-2.5 shadow flex items-center gap-1.5 text-sm active:scale-[0.98]">
              <QrCode className="w-4 h-4" /> لينك بورتال الطالب
            </button>
            <button onClick={() => setCardOpen(true)} className="border border-border bg-card font-extrabold rounded-xl px-3.5 py-2.5 flex items-center gap-1.5 text-sm active:scale-[0.98]">
              <Printer className="w-4 h-4" /> الكارت
            </button>
            {/* NK+ شهادة تفوق — بتختفي من قفل الإضافات */}
            {extras.certificates && (
              <button onClick={() => setCertOpen(true)} title="شهادة A4 بهوية السنتر جاهزة للطباعة"
                className="border border-border bg-card font-extrabold rounded-xl px-3.5 py-2.5 flex items-center gap-1.5 text-sm active:scale-[0.98] nk-brand-text">
                <Award className="w-4 h-4" /> شهادة
              </button>
            )}
            <button onClick={() => setEditOpen(true)} className="border border-border bg-card font-bold rounded-xl px-3.5 py-2.5 flex items-center gap-1.5 text-sm">
              <Pencil className="w-4 h-4" /> تعديل
            </button>
          </div>
        }
      />

      {/* ===== summary ===== */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <MoneyStat label="الرصيد الحالي" piastres={Math.abs(data.balance)} tone={bal.tone === "owe" ? "danger" : bal.tone === "credit" ? "success" : "muted"} hint={bal.text} />
        <MoneyStat label="إجمالي المدفوع" piastres={data.totalPaid} icon={<TrendingUp className="w-4 h-4" />} />
        <MoneyStat label="رسوم الحصص" piastres={data.totalCharged} icon={<TrendingDown className="w-4 h-4" />} hint="إجمالي قيمة الحصص المسجلة على رصيده — عدد الحصص اللي حضرها في الكارت اللي بعده" />
        <Stat label="حصص حضرها" value={data.attendance.length} hint={`من ${(data.subjectStats.reduce((a, x) => a + x.attended, 0))} تسجيل`} icon={<Clock className="w-4 h-4" />} />
        {/* §11 نسبة الحضور آخر 30 يوم — نفس رقم البورتال بالظبط */}
        <Stat label="حضور 30 يوم" value={data.attendancePct == null ? "—" : `${data.attendancePct}%`} hint="نسبة الحضور آخر 30 يوم (نفس رقم البورتال)" icon={<TrendingUp className="w-4 h-4" />} />
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        {/* ===== info ===== */}
        <SectionCard title="بيانات الطالب" icon={<User className="w-4 h-4" />}>
          {/* موبايل: بيانات الطالب فوق و QR تحتها في النص، قبل كده كانوا جنب بعض وعمود البيانات بيتضغط لحرفين في السطر */}
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
            <div className="flex-1 min-w-0 w-full">
              <InfoRow label="موبايل الطالب" value={s.phone ? <a href={`tel:${s.phone}`} className="nk-brand-text nk-num" dir="ltr">{formatPhoneIntl(s.phone)}</a> : "—"} />
              <InfoRow label="ولي الأمر" value={s.parentName ?? "—"} />
              <InfoRow label="موبايل ولي الأمر" value={s.parentPhone ? <a href={`tel:${s.parentPhone}`} className="nk-brand-text nk-num" dir="ltr">{formatPhoneIntl(s.parentPhone)}</a> : "—"} />
              <InfoRow label="المدرسة" value={s.school ?? "—"} />
              {/* بنود المالك 28/12 الجزء التاني بند ١٠: الكودين مع بعض — الداخلي المتسلسل والخارجي */}
              <InfoRow label="كود داخلي" value={<span className="nk-num">{s.code}</span>} />
              <InfoRow label="كود خارجي" value={s.externalCode ? <span className="nk-num" dir="ltr">{s.externalCode}</span> : "—"} />
              <InfoRow label="الحالة" value={<span className={cn("text-xs font-bold rounded-full border px-2 py-0.5", STUDENT_STATUS[s.status]?.cls)}>{STUDENT_STATUS[s.status]?.label}</span>} />
              <InfoRow label="مسجل من" value={formatDateAR(s.createdAt.slice(0, 10))} />
            </div>
            <div className="text-center space-y-1.5 shrink-0">
              <div className="w-24 h-24 rounded-2xl border-2 nk-brand-border bg-card grid place-items-center overflow-hidden">
                <CardQr studentId={s.id} />
              </div>
              <Chip className="bg-muted border-border">كود <span className="nk-num">{s.code}</span></Chip>
            </div>
          </div>
          {s.notes && (
            <p className="mt-3 flex items-start gap-2 text-sm bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 font-semibold text-amber-800 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-200">
              <StickyNote className="w-4 h-4 mt-0.5 shrink-0" /> {s.notes}
            </p>
          )}
        </SectionCard>

        {/* ===== subjects ===== */}
        <SectionCard title="المواد والمجموعات" icon={<BookOpen className="w-4 h-4" />}>
          {data.subjectStats.length === 0 ? (
            <EmptyState title="الطالب مش مسجل في أي مجموعة" hint="عدّل بيانات الطالب وضيفه لمجموعة." />
          ) : (
            <div className="space-y-2.5">
              {data.subjectStats.map((g) => (
                <div key={g.groupId} className="rounded-xl border border-border bg-card p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-sm">{g.subject}: مجموعة {g.groupName}</span>
                    <Chip className={g.isOverride ? "bg-sky-50 border-sky-200 text-sky-700 dark:bg-sky-950/40 dark:border-sky-800/60 dark:text-sky-300" : "bg-muted border-border text-muted-foreground"}>
                      الحصة {fmt(g.price)} ج{g.isOverride ? " (سعر خاص)" : ""}
                    </Chip>
                  </div>
                  <p className="text-xs text-muted-foreground font-semibold mt-1">
                    {g.teacher ?? "بدون مدرس"} · حضر {g.attended} حصة · {g.classmates} طالب في المجموعة
                  </p>
                  {g.weeklyTimes.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {g.weeklyTimes.map((t, i) => (
                        <Chip key={i} className="bg-muted/60 border-border text-muted-foreground">
                          <Clock className="w-3 h-3" /> {["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"][t.day]} {formatTime12(t.start)}
                        </Chip>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {/* ===== payment + whatsapp ===== */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="space-y-3">
          <PaymentPanel
            studentId={s.id}
            studentName={s.name}
            suggestedDue={Math.max(-data.balance, 0)}
            onPaid={() => setReload((k) => k + 1)}
            user={user}
          />
          {/* تسوية/استرداد: صلاحية مباشرة → تنفيذ فوري · من غيرها → طلب موافقة للمدير */}
          {(userCan(user, "REFUND_PAYMENT") || userCan(user, "ADJUST_BALANCE")) ? (
            <div className="flex gap-2">
              <button onClick={() => setAdjustOpen(true)} className="flex-1 rounded-xl border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 font-bold px-4 py-3 flex items-center justify-center gap-2 text-sm transition dark:bg-sky-950/40 dark:border-sky-800/60 dark:text-sky-300">
                <Scale className="w-4 h-4" /> تسوية / استرداد
              </button>
            </div>
          ) : (userCanRequest(user, "REQUEST_REFUND") || userCanRequest(user, "REQUEST_ADJUSTMENT")) ? (
            <div className="flex gap-2">
              <button onClick={() => setRequestOpen(true)} className="flex-1 rounded-xl border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 font-bold px-4 py-3 flex items-center justify-center gap-2 text-sm transition dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300">
                <ClipboardCheck className="w-4 h-4" /> طلب استرداد / تسوية
              </button>
            </div>
          ) : null}
        </div>

        <WhatsAppPanel studentId={s.id} studentName={s.name} parentPhone={s.parentPhone} />
      </div>

      {/* ===== transactions ===== */}
      <SectionCard title="كشف الحساب (الليدجر)" icon={<Wallet className="w-4 h-4" />}>
        {data.transactions.length === 0 ? (
          <EmptyState title="مفيش حركات لسه" />
        ) : (
          <ul className="divide-y max-h-96 overflow-y-auto nk-scroll">
            {data.transactions.map((t) => {
              const meta = TXN_LABEL[t.type] ?? { label: t.type, cls: "" };
              const printable = t.type === "PAYMENT" || t.type === "REFUND" || t.type === "ADJUSTMENT";
              return (
                <li key={t.id} className="flex items-center gap-3 py-2.5">
                  <span className={cn("text-[11px] font-bold rounded-full border px-2 py-0.5 shrink-0", meta.cls)}>{meta.label}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold truncate">{t.reason ?? PAY_METHOD_LABEL[t.method ?? "CASH"] ?? "—"}{t.byName ? <span className="text-muted-foreground font-semibold"> · {t.byName}</span> : null}</p>
                    <p className="text-[11px] text-muted-foreground font-semibold">
                      {formatDateTimeAR(t.createdAt)}
                    </p>
                  </div>
                  <span className={cn("font-extrabold nk-num text-sm shrink-0", t.amount >= 0 ? "text-emerald-600 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300")}>
                    {t.amount >= 0 ? "+" : "−"}{fmt(Math.abs(t.amount))} ج
                  </span>
                  {printable && <TransactionPrintButton txnId={t.id} center={user.center} title="طباعة إيصال المعاملة" />}
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      {/* ===== attendance ===== */}
      <SectionCard title="سجل الحضور" icon={<Clock className="w-4 h-4" />}>
        {data.attendance.length === 0 ? (
          <EmptyState title="لسه مفيش حضور" />
        ) : (
          <ul className="divide-y max-h-72 overflow-y-auto nk-scroll">
            {data.attendance.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-bold">{a.subject} · {formatDateAR(a.date)}</p>
                  <p className="text-[11px] text-muted-foreground font-semibold">{formatTime12(a.startTime)}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-bold text-muted-foreground nk-num">{a.charged ? `${fmt(a.charged)} ج` : "—"}</span>
                  <span className={cn(
                    "text-[11px] font-bold rounded-full border px-2 py-0.5",
                    a.status === "PRESENT" ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" :
                    a.status === "LATE" ? "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300" :
                    "bg-sky-50 border-sky-200 text-sky-700 dark:bg-sky-950/40 dark:border-sky-800/60 dark:text-sky-300"
                  )}>{ATTENDANCE_LABEL[a.status]}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* ===== §11 الإشعارات اللي وصلت للطالب (نفس أعلاف البورتال) ===== */}
      {Array.isArray(data.notifications) && data.notifications.length > 0 && (
        <SectionCard title={`الإشعارات اللي وصلت للطالب (${data.notifications.length})`} icon={<Bell className="w-4 h-4" />}>
          <ul className="divide-y max-h-56 overflow-y-auto nk-scroll">
            {data.notifications.map((n) => (
              <li key={n.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">{n.title}</p>
                  <p className="text-xs text-muted-foreground line-clamp-2">{n.body}</p>
                  <p className="text-[11px] text-muted-foreground font-semibold mt-0.5">
                    {NOTIF_TYPE_LABEL[n.type] ?? n.type} · {formatDateAR(n.createdAt.slice(0, 10))}
                  </p>
                </div>
                <span className={cn("text-[10px] font-bold rounded-full border px-2 py-0.5 shrink-0",
                  n.readAt ? "bg-muted border-border text-muted-foreground" : "bg-sky-50 border-sky-200 text-sky-700 dark:bg-sky-950/40 dark:border-sky-800/60 dark:text-sky-300")}>
                  {n.readAt ? "متقري" : "جديدة"}
                </span>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      {/* dialogs */}
      <StudentQrLinkModal
        open={qrLinkOpen}
        onOpenChange={setQrLinkOpen}
        student={{ name: s.name, code: s.code, phone: s.phone, parentPhone: s.parentPhone, qrToken: s.qrToken }}
        centerName={user.center?.name}
      />

      <StudentCardPrint open={cardOpen} onClose={() => setCardOpen(false)} studentIds={[s.id]} center={user.center} />
      {/* NK+ استوديو شهادات التفوق */}
      <CertificateDialog
        open={certOpen}
        onOpenChange={setCertOpen}
        student={{ id: s.id, name: s.name, code: s.code, grade: s.grade }}
        center={user.center}
      />

      <StudentEditDialog open={editOpen} onClose={() => setEditOpen(false)} profile={data} user={user} onSaved={() => { setEditOpen(false); setReload((k) => k + 1); }} />

      <AdjustDialog open={adjustOpen} onClose={() => setAdjustOpen(false)} student={s} balance={data.balance} onSaved={() => { setAdjustOpen(false); setReload((k) => k + 1); }} />

      <RequestAdjustDialog open={requestOpen} onClose={() => setRequestOpen(false)} student={s} balance={data.balance} onSent={() => setRequestOpen(false)} />
    </div>
  );
}

// =====================================================================

function CardQr({ studentId }: { studentId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    api<{ cards: { qrDataUrl: string }[] }>(`/api/students/${studentId}/card`)
      .then((d) => setSrc(d.cards[0]?.qrDataUrl ?? null))
      .catch(() => {});
  }, [studentId]);
  if (!src) return <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />;
   
  return <img src={src} alt="QR" className="w-full h-full object-contain p-1" />;
}

function WhatsAppPanel({ studentId, studentName, parentPhone }: { studentId: string; studentName: string; parentPhone: string | null }) {
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [rendered, setRendered] = useState<{ text: string; link: string | null; phone: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ templates: { id: string; name: string }[] }>("/api/templates").then((d) => setTemplates(d.templates)).catch(() => {});
  }, []);

  async function render(id: string) {
    setBusy(true);
    try {
      const res = await api<{ text: string; link: string | null; phone: string }>("/api/templates", {
        method: "POST",
        body: { action: "render", id, studentId },
      });
      setRendered(res);
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <SectionCard title="واتساب" icon={<MessageCircle className="w-4 h-4" />}>
      {templates.length === 0 ? (
        <EmptyState title="مفيش قوالب واتساب" hint="المدير يقدر يعمل قوالب من الإعدادات." />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {templates.map((t) => (
              <button key={t.id} onClick={() => render(t.id)} disabled={busy}
                className="rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 px-3.5 py-2 text-xs font-extrabold hover:bg-emerald-100 transition disabled:opacity-60 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300">
                {t.name}
              </button>
            ))}
          </div>
          {rendered && (
            <div className="space-y-2.5">
              <div className="rounded-2xl bg-[var(--ok-wash-mint)] border border-emerald-200 p-3.5 text-sm font-semibold whitespace-pre-wrap leading-relaxed dark:border-emerald-800/60">
                {rendered.text}
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                {rendered.link ? (
                  <a href={rendered.link} target="_blank" rel="noreferrer"
                    className="flex-1 min-w-[180px] text-center bg-[var(--whatsapp)] text-white font-extrabold rounded-xl px-4 py-3 shadow flex items-center justify-center gap-2 active:scale-[0.99]">
                    <MessageCircle className="w-5 h-5" /> ابعت واتساب {rendered.phone ? `(${rendered.phone})` : ""}
                  </a>
                ) : (
                  <p className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex-1 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300">
                    {studentName} ماليهوش رقم موبايل مسجل، ضيف الرقم من تعديل البيانات.
                  </p>
                )}
                <button onClick={() => setRendered(null)} className="rounded-xl border border-border bg-card font-bold px-4 py-3 text-sm">مسح</button>
              </div>
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}

function AdjustDialog({ open, onClose, student, balance, onSaved }: {
  open: boolean; onClose: () => void; student: Profile["student"]; balance: number; onSaved: () => void;
}) {
  const [type, setType] = useState<"REFUND" | "ADJUSTMENT">("REFUND");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    const val = parseFloat(amount);
    if (!isFinite(val) || (type === "REFUND" && val <= 0) || (type === "ADJUSTMENT" && val === 0)) {
      toast.error("اكتب مبلغ صحيح.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/payments", {
        method: "POST",
        body: { studentId: student.id, amount: val, type, method: "CASH", note: note || undefined },
      });
      toast.success(type === "REFUND" ? "تم عمل الاسترداد." : "تمت التسوية.");
      setAmount(""); setNote("");
      onSaved();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Undo2 className="w-5 h-5 text-sky-600" /> تسوية / استرداد، {student.name}</DialogTitle></DialogHeader>
        <div className="space-y-3.5">
          <p className="text-sm font-bold bg-muted rounded-xl px-3.5 py-2.5">{balanceLabel(balance).text}</p>
          <div className="flex rounded-xl border border-input overflow-hidden">
            {[
              { id: "REFUND" as const, label: "استرداد فلوس (−)" },
              { id: "ADJUSTMENT" as const, label: "تسوية رصيد (+/−)" },
            ].map((t) => (
              <button key={t.id} onClick={() => setType(t.id)}
                className={cn("flex-1 py-2.5 text-xs font-extrabold", type === t.id ? "nk-brand-bg text-white" : "bg-card text-muted-foreground")}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-sm font-bold">المبلغ (جنيه)</label>
              <input dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.\-]/g, ""))}
                className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 font-bold nk-num text-center" placeholder="50" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-bold">ملاحظة</label>
              <input value={note} onChange={(e) => setNote(e.target.value)}
                className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 font-semibold text-sm" placeholder="سبب التسوية..." />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground font-semibold">
            الاسترداد بيقلل رصيد الطالب، التسوية بتعدّل الرصيد بالزيادة أو النقصان. كل حركة بتتحفظ في السجل.
          </p>
          <div className="flex gap-2">
            <button onClick={save} disabled={busy} className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60">{busy ? "جاري..." : "تنفيذ"}</button>
            <button onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ============================= طلب استرداد / تسوية (موافقة المدير) =============================
// الموظف اللي معندهوش صلاحية مباشرة، بيبعت طلب سبب + مبلغ، والمدير يقرر.

// ============================= طلب استرداد / تسوية (موافقة المدير) =============================
// الموظف اللي معندهوش صلاحية مباشرة، بيبعت طلب سبب + مبلغ، والمدير يقرر.

// ============================= طلب استرداد / تسوية (موافقة المدير) =============================
// الموظف اللي معندهوش صلاحية مباشرة، بيبعت طلب سبب + مبلغ، والمدير يقرر.

// ============================= طلب استرداد / تسوية (موافقة المدير) =============================
// الموظف اللي معندهوش صلاحية مباشرة، بيبعت طلب سبب + مبلغ، والمدير يقرر.

// ============================= طلب استرداد / تسوية (موافقة المدير) =============================
// الموظف اللي معندهوش صلاحية مباشرة، بيبعت طلب سبب + مبلغ، والمدير يقرر.

function RequestAdjustDialog({ open, onClose, student, balance, onSent }: {
  open: boolean; onClose: () => void; student: Profile["student"]; balance: number; onSent: () => void;
}) {
  const [type, setType] = useState<"REFUND" | "ADJUSTMENT">("REFUND");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function send() {
    const val = parseFloat(amount);
    if (!isFinite(val) || (type === "REFUND" && val <= 0) || (type === "ADJUSTMENT" && val === 0)) {
      toast.error("اكتب مبلغ صحيح.");
      return;
    }
    if (reason.trim().length < 3) {
      toast.error("اكتب سبب الطلب، المدير محتاجه يقرر.");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ request: { number: string }; message: string }>("/api/approvals", {
        method: "POST",
        body: { type, studentId: student.id, amount: val, reason: reason.trim() },
      });
      toast.success(res.message ?? `تم إرسال الطلب للمدير (${res.request.number})، هتوصلك النتيجة فور اتخاذ القرار.`, { duration: 6000 });
      setAmount(""); setReason("");
      onSent();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-amber-600" /> طلب موافقة، {student.name}
          </DialogTitle>
          <DialogDescription>
            العملية دي محتاجة موافقة المدير، الطلب بيوصله فورًا مع إشعار، والفلوس مبتتغيرش غير بعد الاعتماد.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3.5">
          <p className="text-sm font-bold bg-muted rounded-xl px-3.5 py-2.5">{balanceLabel(balance).text}</p>
          <div className="flex rounded-xl border border-input overflow-hidden">
            {[
              { id: "REFUND" as const, label: "استرداد فلوس (−)" },
              { id: "ADJUSTMENT" as const, label: "تسوية رصيد (+/−)" },
            ].map((t) => (
              <button key={t.id} onClick={() => setType(t.id)}
                className={cn("flex-1 py-2.5 text-xs font-extrabold", type === t.id ? "nk-brand-bg text-white" : "bg-card text-muted-foreground")}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-bold">المبلغ (جنيه)</label>
            <input dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.\-]/g, ""))}
              className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 font-bold nk-num text-center" placeholder="50" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="req-reason" className="text-sm font-bold">سبب الطلب (إجباري)</label>
            <textarea
              id="req-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={300}
              placeholder="مثلاً: الطالب دفع مرتين بالغلط في نفس اليوم، محتاج استرداد المبلغ"
              className="w-full rounded-xl border-2 border-input bg-card px-3.5 py-2.5 font-semibold text-sm resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <p className="text-[11px] text-muted-foreground font-semibold leading-relaxed">
            مفيش أي تغيير مالي بيحصل دلوقتي، المدير بيراجع الطلب ولو اعتمده العملية اتنفذ فورًا وبتوصلك إشعار بالنتيجة.
          </p>
          <div className="flex gap-2">
            <button onClick={send} disabled={busy} className="flex-1 bg-amber-600 hover:bg-amber-700 text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60 flex items-center justify-center gap-2">
              {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <ClipboardCheck className="w-4.5 h-4.5" />}
              {busy ? "جاري الإرسال..." : "ابعت الطلب للمدير"}
            </button>
            <button onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function StudentEditDialog({ open, onClose, profile, user, onSaved }: {
  open: boolean; onClose: () => void; profile: Profile; user: SessionUser; onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: "", phone: "", parentName: "", parentPhone: "", school: "", notes: "", status: "ACTIVE",
    // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي — مدير بس
    externalCode: "",
  });
  // ===== §5 مجموعات الطالب: إضافة/إزالة من نفس الدايلوج (إعدادات الطلاب) =====
  // PATCH /api/students/[id] بيدعم addGroupIds/removeGroupIds أصلاً — الفيص في الواجهة كان الناقص.
  const canRemoveGroups = userCan(user, "CANCEL_SUBSCRIPTION");
  const [allGroups, setAllGroups] = useState<AcademicsGroups | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [groupSearch, setGroupSearch] = useState("");
  const baseGroupIds = useMemo(
    () => profile.subjectStats.filter((g) => g.status === "ACTIVE").map((g) => g.groupId),
    [profile],
  );

  useEffect(() => {
    if (!open) return;
    setForm({
      name: profile.student.name,
      phone: profile.student.phone ?? "",
      parentName: profile.student.parentName ?? "",
      parentPhone: profile.student.parentPhone ?? "",
      school: profile.student.school ?? "",
      notes: profile.student.notes ?? "",
      status: profile.student.status,
      externalCode: profile.student.externalCode ?? "",
    });
    setPicked(new Set(baseGroupIds));
    setGroupSearch("");
    api<{ groups: AcademicsGroups }>("/api/academics")
      .then((d) => setAllGroups(d.groups))
      .catch(() => setAllGroups(null));
  }, [open, profile, baseGroupIds]);

  const added = [...picked].filter((id) => !baseGroupIds.includes(id));
  const removed = baseGroupIds.filter((id) => !picked.has(id));
  const gs = groupSearch.trim().toLowerCase();
  const visibleGroups = (allGroups ?? []).filter(
    (g) => !gs || `${g.subject} ${g.name} ${g.teacher ?? ""}`.toLowerCase().includes(gs),
  );

  async function save() {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { ...form };
      // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي مدير بس — بيتتبعت دايمًا عشان المسح يعمل لو فاضي
      if (user.role !== "MANAGER") delete body.externalCode;
      if (added.length) body.addGroupIds = added;
      if (removed.length) body.removeGroupIds = removed;
      await api(`/api/students/${profile.student.id}`, { method: "PATCH", body });
      toast.success(added.length || removed.length
        ? `تم حفظ التعديلات${added.length ? ` — التحق في ${added.length} مجموعة` : ""}${removed.length ? ` — الخروج من ${removed.length} مجموعة` : ""}.`
        : "تم حفظ التعديلات.");
      onSaved();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onClose()}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto nk-scroll">
        <DialogHeader><DialogTitle>تعديل بيانات الطالب</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <input className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 font-semibold text-sm" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="الاسم" />
          <div className="grid grid-cols-2 gap-3">
            <SmartPhoneInput value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} placeholder="موبايل الطالب" />
            <input className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 font-semibold text-sm" value={form.parentName} onChange={(e) => setForm({ ...form, parentName: e.target.value })} placeholder="ولي الأمر" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <SmartPhoneInput value={form.parentPhone} onChange={(v) => setForm({ ...form, parentPhone: v })} placeholder="موبايل ولي الأمر" />
            <input className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 font-semibold text-sm" value={form.school} onChange={(e) => setForm({ ...form, school: e.target.value })} placeholder="المدرسة" />
          </div>
          {user.role === "MANAGER" && (
            <div>
              <label className="text-sm font-bold">كود خارجي (اختياري)</label>
              <input
                className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 font-semibold text-sm mt-1"
                value={form.externalCode}
                onChange={(e) => setForm({ ...form, externalCode: e.target.value })}
                placeholder="مثال: 2024-078 — الكود اللي جاي من سنتر تاني (فاضي = مسح)"
                dir="ltr"
              />
            </div>
          )}
          <select className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 font-semibold text-sm" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="ACTIVE">شغال</option>
            <option value="PAUSED">متوقف مؤقتاً</option>
            <option value="ARCHIVED">مؤرشف</option>
          </select>

          {/* §5 المجموعات — اختيار متعدد بالبحث؛ الشيل من غير صلاحية بيتعطل */}
          <div className="space-y-1.5">
            <label className="text-sm font-bold">مجموعات الطالب ({picked.size})</label>
            {!allGroups ? (
              <p className="text-xs font-bold text-muted-foreground bg-muted/50 rounded-xl px-3 py-2">جاري تحميل قايمة المجموعات...</p>
            ) : (
              <>
                {visibleGroups.length > 8 && (
                  <input className="w-full h-10 rounded-xl border border-input bg-card px-3 text-sm font-bold" value={groupSearch}
                    onChange={(e) => setGroupSearch(e.target.value)} placeholder="ابحث: مادة، اسم، مدرس..." />
                )}
                <div className="max-h-44 overflow-y-auto nk-scroll rounded-xl border border-border p-1.5 space-y-0.5">
                  {visibleGroups.length === 0 ? (
                    <p className="text-xs font-bold text-muted-foreground px-2 py-2">مفيش مجموعة مطابقة.</p>
                  ) : visibleGroups.map((g) => {
                    const on = picked.has(g.id);
                    const wasIn = baseGroupIds.includes(g.id);
                    const lockOut = wasIn && !on && !canRemoveGroups;
                    return (
                      <button key={g.id} type="button"
                        onClick={() => {
                          if (lockOut) return;
                          setPicked((p) => { const n = new Set(p); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; });
                        }}
                        className={cn(
                          "w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-start text-xs font-bold transition",
                          on ? "nk-brand-bg text-white" : "hover:bg-muted",
                          lockOut && "opacity-50 cursor-not-allowed",
                        )}>
                        <span className="truncate">{g.subject}: {g.name} <span className="opacity-70">· {g.teacher ?? "بدون مدرس"} · الحصة {fmt(g.price)} ج</span></span>
                        <span className="shrink-0 flex items-center gap-1">
                          {wasIn && <span className={cn("text-[10px] font-extrabold", on ? "text-white/80" : "text-muted-foreground")}>حالي</span>}
                          {lockOut && <XCircle className="w-3.5 h-3.5" />}
                          {on && <Check className="w-3.5 h-3.5" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {!canRemoveGroups && removed.length > 0 && (
                  <p className="text-[10px] font-bold text-amber-600">إخراج الطالب من مجموعة محتاج صلاحية إلغاء اشتراك — هيتعطل لحد ما تتوفر.</p>
                )}
              </>
            )}
          </div>

          <textarea className="w-full min-h-[64px] rounded-xl border-2 border-input bg-card px-3.5 py-2.5 font-semibold text-sm resize-none" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="ملاحظات" />
          <div className="flex gap-2">
            <button onClick={save} disabled={busy} className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60">{busy ? "جاري..." : "حفظ"}</button>
            <button onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
