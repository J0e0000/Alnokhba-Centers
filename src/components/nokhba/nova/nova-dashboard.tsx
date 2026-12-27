"use client";

/* =====================================================================
   ALNOKHBA NOVA DASHBOARD، الرئيسية الجديدة «لوحة تشغيل اليوم»
   هوية تعليمية/إدارية تنفيذية:
   ─ هيرو كحلي (nv-hero) بسطر ترحيب + شارة الحصص الشغالة + الإجراءات مرتبة بالأهمية:
     تسجيل طالب جديد (دايلوج بضغطتين) → مسح الحضور → تحصيل دفعة
   ─ شريط KPI واحد (nv-kpi): حصص/طلاب/رصد معلق/تحصيل، أرقام tabular
   ─ «يحتاج انتباه» للمدير: موافقات + مشاكل دفع + تنبيهات ذكية
   ─ حصص اليوم: صفوف nv-row بوقت وحالة وتقدم رصد وإجراء فتح/مسح مباشر
   نفس مصادر البيانات والـ endpoints بتاعة الرئيسية الكلاسيكية بالظبط
   (/api/sessions?date= + /api/dashboard)، صفر تغيير في الـ API.
   ===================================================================== */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ScanLine, CalendarClock, Loader2, Users, UserPlus, Wallet,
  AlertTriangle, ClipboardCheck, CheckCircle2, BookOpen,
  ChevronDown, PlayCircle, Presentation, Inbox } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, fmt, type SessionUser } from "../lib";
import { Voyage } from "./voyage";
import { QuickRegisterDialog } from "../quick-register";
import type { ViewId } from "../shell";

// ─── أنواع البيانات (نفس shapes الرئيسية الكلاسيكية) ───
type DaySession = {
  id: string;
  startTime: string; endTime: string; room: string | null; status: "OPEN" | "CLOSED" | "CANCELLED";
  subject: string; grade: string; groupName: string; teacher: string; teacherId: string | null;
  price: number; teacherPercent: number;
  studentSource: "ROSTER" | "OPEN"; studentCodeLength: number | null; allowUnregistered: boolean;
  openedAt: string | null; attendanceCount: number; rosterTotal: number | null;
  presentCount: number; closed: boolean;
  aggregates: { totalRevenue: number; teacherShare: number; centerShare: number; presentCount: number } | null;
};
type Suggestion = {
  scheduleId: string; startTime: string; endTime: string; room: string | null;
  subject: string; grade: string; groupName: string; teacher: string;
  price: number; teacherPercent: number; students: number;
};
type SessionsRes = { date: string; sessions: DaySession[]; suggestions: Suggestion[] };

type LegacyDash = {
  opsSummary?: {
    activeSessions: number;
    attention: { id: string; subject: string; groupName: string; endTime: string }[];
    pendingApprovals: number;
    paymentIssues: { id: string }[];
    pendingTeacherRequests?: number;
    urgentTeacherRequests?: number;
  };
  stats?: { attendanceToday: number; collectedToday: number; monthRevenue: number; monthTeacherShare: number; monthCenterShare: number; monthExpenses: number; monthNet: number; totalOwed: number; totalCredit: number; activeStudents: number };
  alerts?: { level: string; text: string }[];
};

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function statusPill(status: DaySession["status"] | "PLANNED") {
  switch (status) {
    case "OPEN":
      return <span className="nk-pill-live"><span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden />شغالة</span>;
    case "PLANNED":
      return <span className="nk-pill-pending">مخططة</span>;
    case "CLOSED":
      return <span className="nk-pill-done">انتهت</span>;
    case "CANCELLED":
      return <span className="nk-pill-danger">ملغاة</span>;
  }
}

function hm12(hm: string): string {
  const [h, m] = hm.split(":").map(Number);
  const period = h < 12 ? "ص" : "م";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

export function NovaDashboard({ user, setView, openSession, goScanForSession }: {
  user: SessionUser;
  setView: (v: ViewId) => void;
  openSession: (id: string, opts?: { tab?: "overview" | "attendance" | "operations" | "review"; qrFullscreen?: boolean }) => void;
  goScanForSession: (id: string) => void;
}) {
  const [data, setData] = useState<SessionsRes | null>(null);
  const [legacy, setLegacy] = useState<LegacyDash | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const isManager = user.role === "MANAGER";
  const isTeacher = user.role === "TEACHER";
  const dayIsToday = true; // لوحة اليوم، باسمها

  /* تسجيل سريع من الرئيسية — ضغطة تفتح الدايلوج الخفيف وضغطة حفظ
     (بدون انتقال لشاشة الطلاب والفورم الكامل — الكود بيتولد ويظهر في التوست) */
  const [quickRegOpen, setQuickRegOpen] = useState(false);
  const onQuickCreated = useCallback((st: { id: string; code: string; name: string }) => {
    setQuickRegOpen(false);
    toast.success(`اتسجل ${st.name} — كوده ${st.code}، جاهز يحضر.`);
    window.dispatchEvent(new CustomEvent("nk-data-changed"));
    window.dispatchEvent(new CustomEvent("nk-sessions-changed"));
  }, []);

  const load = useCallback(() => {
    api<SessionsRes>(`/api/sessions?date=${todayISO()}`)
      .then((d) => setData(d))
      .catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 25000);
    const onChange = () => load();
    window.addEventListener("nk-sessions-changed", onChange);
    return () => { clearInterval(t); window.removeEventListener("nk-sessions-changed", onChange); };
  }, [load]);

  useEffect(() => {
    if (!isManager) return;
    let alive = true;
    const loadDash = () => api<LegacyDash>("/api/dashboard", { silent: true }).then((d) => { if (alive) setLegacy(d); }).catch(() => {});
    loadDash();
    const t = setInterval(loadDash, 60000);
    return () => { alive = false; clearInterval(t); };
  }, [isManager]);

  /* صفوف اليوم: حصص حقيقية + اقتراحات الجدول */
  const rows = useMemo(() => {
    if (!data) return [];
    type Row = {
      key: string; kind: "session" | "planned";
      id?: string; scheduleId?: string;
      startTime: string; endTime: string; room: string | null;
      subject: string; grade: string; groupName: string; teacher: string;
      status: "OPEN" | "CLOSED" | "CANCELLED" | "PLANNED";
      studentSource?: "ROSTER" | "OPEN";
      attendanceCount?: number; rosterTotal?: number | null; presentCount?: number;
      students?: number;
    };
    const list: Row[] = data.sessions.map((s) => ({
      key: `s-${s.id}`, kind: "session" as const, id: s.id,
      startTime: s.startTime, endTime: s.endTime, room: s.room,
      subject: s.subject, grade: s.grade, groupName: s.groupName, teacher: s.teacher,
      status: s.status, studentSource: s.studentSource,
      attendanceCount: s.attendanceCount, rosterTotal: s.rosterTotal, presentCount: s.presentCount,
    }));
    for (const p of data.suggestions) {
      list.push({
        key: `p-${p.scheduleId}`, kind: "planned" as const, scheduleId: p.scheduleId,
        startTime: p.startTime, endTime: p.endTime, room: p.room,
        subject: p.subject, grade: p.grade, groupName: p.groupName, teacher: p.teacher,
        status: "PLANNED", students: p.students,
      });
    }
    const order: Record<string, number> = { OPEN: 0, PLANNED: 1, CLOSED: 2, CANCELLED: 3 };
    return list.sort((a, b) => {
      if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
      return a.startTime.localeCompare(b.startTime);
    });
  }, [data]);

  const stats = useMemo(() => {
    let studentsToday = 0;
    let pending = 0;
    for (const r of rows) {
      if (r.status === "CANCELLED") continue;
      const total = r.kind === "planned" ? (r.students ?? 0)
        : r.studentSource === "OPEN" ? (r.attendanceCount ?? 0)
        : (r.rosterTotal ?? r.attendanceCount ?? 0);
      studentsToday += total;
      if (r.status === "OPEN") pending += Math.max(0, (r.rosterTotal ?? r.attendanceCount ?? 0) - (r.attendanceCount ?? 0));
      else if (r.status === "PLANNED") pending += r.students ?? 0;
    }
    return { sessionsCount: rows.length, studentsToday, pending };
  }, [rows]);

  const pendingSession = rows.find((r) => r.status === "OPEN" && (r.rosterTotal ?? 0) > (r.attendanceCount ?? 0));
  const liveCount = rows.filter((r) => r.status === "OPEN").length;

  async function openPlanned(scheduleId: string) {
    setOpening(scheduleId);
    try {
      const res = await api<{ session: { id: string } }>("/api/sessions", { method: "POST", body: { scheduleId } });
      toast.success("اتفتحت الحصة، سجّل الحضور وابعط لحد ما تقفلها.");
      window.dispatchEvent(new CustomEvent("nk-sessions-changed"));
      openSession(res.session.id);
    } catch { /* toast */ } finally { setOpening(null); }
  }

  function openRow(r: (typeof rows)[number]) {
    if (r.kind === "planned") void openPlanned(r.scheduleId!);
    else if (r.id) openSession(r.id);
  }

  const h = new Date().getHours();
  const greeting = h < 12 ? "صباح الخير" : h < 17 ? "نهار سعيد" : "مساء الخير";
  const dateLabel = new Date().toLocaleDateString("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long" });

  const attentionItems = useMemo(() => {
    if (!isManager || !legacy) return [];
    const items: { key: string; icon: React.ReactNode; text: string; sub?: string; action: () => void; tone: "warn" | "info" | "danger" }[] = [];
    const ops = legacy.opsSummary;
    if (ops?.pendingApprovals) {
      items.push({
        key: "approvals", tone: "warn",
        icon: <ClipboardCheck className="w-4 h-4" />,
        text: `${ops.pendingApprovals} موافقات معلقة`,
        sub: "طلبات الصلاحيات والموافقات",
        action: () => setView("approvals"),
      });
    }
    if (ops?.pendingTeacherRequests) {
      items.push({
        key: "teachreq", tone: ops.urgentTeacherRequests ? "danger" : "warn",
        icon: <Inbox className="w-4 h-4" />,
        text: `${ops.pendingTeacherRequests} طلبات مدرسين معلقة${ops.urgentTeacherRequests ? ` (${ops.urgentTeacherRequests} عاجل)` : ""}`,
        sub: "تغييرات مقترحة على الجدول من المدرسين",
        action: () => setView("teachrequests"),
      });
    }
    if (ops?.paymentIssues?.length) {
      items.push({
        key: "pay", tone: "danger",
        icon: <Wallet className="w-4 h-4" />,
        text: `${ops.paymentIssues.length} حالات دفع محتاجة مراجعة`,
        sub: "مدفوعات غير مؤكدة أو مشاكل تحصيل",
        action: () => setView("payments"),
      });
    }
    for (const a of legacy.alerts ?? []) {
      items.push({
        key: `al-${a.text}`, tone: a.level === "danger" ? "danger" : a.level === "warn" ? "warn" : "info",
        icon: <AlertTriangle className="w-4 h-4" />,
        text: a.text,
        action: () => setView("today"),
      });
    }
    return items.slice(0, 4);
  }, [isManager, legacy, setView]);

  if (!data) {
    return (
      <div className="flex items-center justify-center gap-3 py-20 text-muted-foreground">
        <span className="w-6 h-6 rounded-full border-[3px] border-[var(--nv-navy)] border-t-transparent animate-spin" />
        <span className="text-sm font-semibold">جاري تحضير لوحة اليوم...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4 nk-anim-stagger">
      {/* ═══ 1. الهيرو ═══ */}
      <section className="nv-hero px-5 py-6 md:px-7 md:py-7">
        <div className="flex flex-col md:flex-row md:items-center gap-4 md:gap-6">
          <div className="flex-1 min-w-0">
            <p className="nv-label mb-1.5">{dateLabel}</p>
            <h1 className="text-xl md:text-[1.45rem] font-black leading-snug m-0">
              {greeting}، {user.name.split(" ")[0]}
            </h1>
            <p className="text-[12.5px] font-bold mt-1" style={{ color: "var(--nv-hero-sub, rgba(255,255,255,.72))" }}>
              {isTeacher
                ? "جدولك وتعليقات مجموعاتك في مكان واحد"
                : "كل حاجة في يومك التعليمي، حضور، تحصيل، ومتابعة"}
            </p>
            {liveCount > 0 && (
              <span className="nv-live-pill mt-3">
                <span className="nv-live-dot animate-pulse" aria-hidden />
                {liveCount === 1 ? "حصة شغالة دلوقتي" : `${liveCount} حصص شغالة دلوقتي`}
              </span>
            )}
          </div>
          <div className="flex flex-col sm:flex-row md:flex-col gap-2 shrink-0">
            {/* الأهم أولاً: التسجيل هو الإجراء الأساسي في اليوم */}
            <button
              onClick={() => setQuickRegOpen(true)}
              data-tour="quick-register"
              className="inline-flex items-center justify-center gap-2 rounded-xl h-12 px-5 text-sm font-extrabold transition active:scale-[0.98] shadow-lg"
              style={{ background: "var(--pure)", color: "var(--nv-navy)" }}
            >
              <UserPlus className="w-4.5 h-4.5" />
              تسجيل طالب جديد
            </button>
            <button
              onClick={() => goScan()}
              className="inline-flex items-center justify-center gap-2 rounded-xl h-12 px-5 text-sm font-extrabold transition active:scale-[0.98]"
              style={{ background: "var(--nv-sage)", color: "var(--nv-hero-scan-ink, var(--nv-navy-deep))" }}
              data-tour="hero-scan"
            >
              <ScanLine className="w-4.5 h-4.5" />
              مسح الحضور
            </button>
            <button
              onClick={() => setView("payments")}
              className="inline-flex items-center justify-center gap-2 rounded-xl h-12 px-5 text-sm font-extrabold transition active:scale-[0.98] border"
              style={{ borderColor: "color-mix(in srgb, var(--nv-hero-line, var(--pure)) 28%, transparent)", color: "var(--nv-hero-ink, var(--pure))", background: "color-mix(in srgb, var(--nv-hero-line, var(--pure)) 6%, transparent)" }}
            >
              <Wallet className="w-4.5 h-4.5" />
              تحصيل دفعة
            </button>
          </div>
        </div>

        {/* ═══ رحلة اليوم، أنيميشن مداري (Moorly voyage) بأسلوب الثيم ═══ */}
        <Voyage />
      </section>

      {/* ═══ 2. شريط KPI ═══ */}
      <section className={cn("grid gap-2", isManager ? "grid-cols-2 lg:grid-cols-4" : "grid-cols-3")}>
        <Kpi label="حصص اليوم" value={stats.sessionsCount} icon={<CalendarClock className="w-3.5 h-3.5" />} />
        <Kpi
          label="مقاعد اليوم"
          value={stats.studentsToday}
          icon={<Users className="w-3.5 h-3.5" />}
          tone="brand"
          hint={legacy?.stats ? `إجمالي النشطين: ${legacy.stats.activeStudents.toLocaleString("en-EG")} طالب` : undefined}
        />
        {stats.pending > 0 && pendingSession?.id ? (
          <Kpi
            label="رصد معلق"
            value={stats.pending}
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            tone="warn"
            onClick={() => openSession(pendingSession.id!)}
            hint="مقعد لم يُرصد — اضغط للفتح"
          />
        ) : (
          <Kpi
            label="رصد معلق"
            value={stats.pending}
            icon={<CheckCircle2 className="w-3.5 h-3.5" />}
            tone={stats.pending > 0 ? "warn" : "mut"}
            hint={stats.pending > 0 ? "مقعد لم يُرصد بعد" : "كل الحضور مرصود"}
          />
        )}
        {isManager && (
          <Kpi
            label="تحصيل اليوم"
            value={legacy?.stats ? fmt(legacy.stats.collectedToday) : "—"}
            suffix="ج"
            icon={<Wallet className="w-3.5 h-3.5" />}
            tone="sage"
          />
        )}
      </section>

      {/* ═══ 3. يحتاج انتباه (مدير) ═══ */}
      {isManager && attentionItems.length > 0 && (
        <section className="nv-kpi p-3.5">
          <h2 className="nv-label mb-2.5">يحتاج انتباهك</h2>
          <div className="grid gap-1.5">
            {attentionItems.map((it) => (
              <button
                key={it.key}
                onClick={it.action}
                className="nv-row !py-2.5 items-center gap-3"
              >
                <span
                  className="w-8 h-8 rounded-lg grid place-items-center shrink-0"
                  style={{
                    background: it.tone === "danger" ? "var(--nk-danger-bg)" : it.tone === "warn" ? "var(--nk-warn-bg)" : "var(--nk-info-bg)",
                    color: it.tone === "danger" ? "var(--nk-danger-strong)" : it.tone === "warn" ? "var(--nk-warn-strong)" : "var(--nk-info-strong)",
                  }}
                >
                  {it.icon}
                </span>
                <span className="flex-1 min-w-0 text-start">
                  <b className="block text-[13px] font-extrabold truncate">{it.text}</b>
                  {it.sub && <small className="block text-[11px] font-bold text-muted-foreground truncate">{it.sub}</small>}
                </span>
                <ChevronDown className="w-4 h-4 text-muted-foreground rotate-180 shrink-0" aria-hidden />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ═══ 4. حصص اليوم ═══ */}
      <section className="nv-kpi p-3.5 md:p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-[15px] font-black m-0 flex items-center gap-2">
            <Presentation className="w-4 h-4 nk-brand-text" aria-hidden />
            حصص اليوم
            {rows.length > 0 && <span className="text-[11px] font-extrabold text-muted-foreground nk-num">({rows.length})</span>}
          </h2>
          {!isTeacher && (
            <button
              onClick={() => setView("schedule")}
              className="text-[11.5px] font-extrabold nk-brand-text hover:underline underline-offset-4"
            >
              الجداول الكاملة
            </button>
          )}
        </div>

        {rows.length === 0 ? (
          <div className="nv-empty">
            <span className="nv-empty-icon"><BookOpen className="w-6 h-6" /></span>
            <b className="text-sm font-extrabold">مفيش حصص متسجلة النهاردة</b>
            <p className="text-xs font-bold text-muted-foreground max-w-xs">
              {isTeacher ? "لما الجدول يتحط هتلاقي حصصك هنا." : "ضيف حصص من الجداول، أو استمتع بيوم راحة."}
            </p>
            {!isTeacher && (
              <button onClick={() => setView("schedule")} className="nv-nav-item !w-fit !min-h-0 px-4 py-2 text-xs" data-active="false">
                افتح الجداول
              </button>
            )}
          </div>
        ) : (
          <div className="grid gap-1.5">
            {rows.map((r) => {
              const marked = r.attendanceCount ?? 0;
              const total = r.kind === "planned" ? (r.students ?? 0) : (r.rosterTotal ?? marked);
              const present = r.presentCount ?? marked;
              const pct = total > 0 ? Math.min(100, Math.round((present / total) * 100)) : 0;
              const isLive = r.status === "OPEN";
              return (
                <div key={r.key} className={cn("nv-row flex-wrap md:flex-nowrap", r.status === "CANCELLED" && "nv-row--muted")}>
                  <div className={cn("nv-time", isLive && "nv-row--live")}>
                    <b>{hm12(r.startTime)}</b>
                    <small>{hm12(r.endTime)}</small>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <b className="text-[13.5px] font-extrabold truncate">
                        {r.subject} · {r.grade} {r.groupName}
                      </b>
                      {statusPill(r.status)}
                      {r.room && (
                        <span className="text-[10.5px] font-bold text-muted-foreground border border-border rounded-full px-2 py-0.5">
                          {r.room}
                        </span>
                      )}
                    </div>
                    <small className="block text-[11px] font-bold text-muted-foreground mt-0.5 truncate">
                      {r.teacher}
                      {r.kind === "planned" ? ` · مخططة لـ ${r.students ?? 0} طالب` : ` · حضور ${present}/${total || "—"}`}
                    </small>
                    {r.kind === "session" && total > 0 && (
                      <span className="nk-bar mt-1.5 w-full max-w-[220px]" aria-hidden>
                        <span style={{ width: `${pct}%`, background: "var(--nv-sage-deep)" }} />
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 ms-auto">
                    {r.kind === "planned" ? (
                      <button
                        onClick={() => openRow(r)}
                        disabled={opening === r.scheduleId}
                        className="inline-flex items-center gap-1.5 rounded-lg h-9 px-3.5 text-xs font-extrabold text-white transition active:scale-[0.97] disabled:opacity-60"
                        style={{ background: "var(--nv-navy)" }}
                      >
                        {opening === r.scheduleId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlayCircle className="w-3.5 h-3.5" />}
                        ابدأ الحصة
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={() => r.id && openSession(r.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg h-9 px-3.5 text-xs font-extrabold border border-border bg-card transition active:scale-[0.97] hover:border-[color-mix(in_srgb,var(--nv-sage)_60%,var(--nv-line))]"
                        >
                          تفاصيل
                        </button>
                        {isLive && (
                          <button
                            onClick={() => r.id && goScanForSession(r.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg h-9 px-3.5 text-xs font-extrabold text-white transition active:scale-[0.97]"
                            style={{ background: "var(--nv-navy)" }}
                            aria-label={`مسح حضور حصة ${r.subject}`}
                          >
                            <ScanLine className="w-3.5 h-3.5" />
                            مسح
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ═══ 5. أرقام الشهر (مدير، قابل للطي) ═══ */}
      {isManager && legacy?.stats && (
        <details className="nv-kpi p-3.5 group">
          <summary className="flex items-center justify-between gap-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
            <h2 className="nv-label !text-[11px]">أرقام الشهر ({new Date().toLocaleDateString("ar-EG-u-nu-latn", { month: "long" })})</h2>
            <ChevronDown className="w-4 h-4 text-muted-foreground transition group-open:rotate-180" aria-hidden />
          </summary>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
            <MiniNum label="إيراد الشهر" value={`${fmt(legacy.stats.monthRevenue)} ج`} />
            <MiniNum label="صافي الشهر" value={`${fmt(legacy.stats.monthNet)} ج`} tone={legacy.stats.monthNet >= 0 ? "ok" : "danger"} />
            <MiniNum label="مستحقات على الطلاب" value={`${fmt(legacy.stats.totalOwed)} ج`} tone="warn" />
            <MiniNum label="طلاب نشطون" value={String(legacy.stats.activeStudents)} />
          </div>
        </details>
      )}

      {/* ═══ 6. تسجيل سريع — دايلوج مباشر بدون انتقال شاشة ═══ */}
      {quickRegOpen && (
        <QuickRegisterDialog
          onClose={() => setQuickRegOpen(false)}
          onCreated={onQuickCreated}
        />
      )}
    </div>
  );

  function goScan() {
    setView("scan");
  }
}

/* ─── خلية KPI ─── */
function Kpi({ label, value, suffix, icon, tone, onClick, hint }: {
  label: string; value: string | number; suffix?: string;
  icon?: React.ReactNode; tone?: "brand" | "warn" | "sage" | "mut";
  onClick?: () => void; hint?: string;
}) {
  const Tag = (onClick ? "button" : "div") as "button";
  return (
    <Tag
      onClick={onClick}
      title={hint}
      className={cn(
        "nv-kpi px-3.5 py-3 text-start min-w-0 transition",
        onClick && "cursor-pointer active:scale-[0.98]",
      )}
    >
      <small className="nv-label flex items-center gap-1.5">
        {icon}
        <span className="truncate">{label}</span>
      </small>
      <b
        className={cn(
          "block text-[1.35rem] font-black leading-tight mt-1",
          tone === "warn" && "text-[color:var(--nk-warn-strong)]",
          tone === "brand" && "nk-brand-text",
          tone === "sage" && "text-[color:var(--nv-sage-deep)]",
          tone === "mut" && "text-muted-foreground",
        )}
      >
        {value}
        {suffix && <span className="text-[11px] font-extrabold text-muted-foreground ms-1">{suffix}</span>}
      </b>
    </Tag>
  );
}

/* ─── رقم صغير في تفاصيل الشهر ─── */
function MiniNum({ label, value, tone }: { label: string; value: string; tone?: "ok" | "warn" | "danger" }) {
  return (
    <div className="py-1 min-w-0">
      <small className="nv-label block truncate">{label}</small>
      <b
        className={cn(
          "block text-[14px] font-black nk-num mt-1 truncate",
          tone === "ok" && "text-[color:var(--nk-ok-strong)]",
          tone === "warn" && "text-[color:var(--nk-warn-strong)]",
          tone === "danger" && "text-[color:var(--nk-danger-strong)]",
        )}
      >
        {value}
      </b>
    </div>
  );
}
