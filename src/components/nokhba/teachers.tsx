"use client";

/* ============================================================
   تاب «المدرسين»، تبسيط الرأي: كل مدرس في كارت واحد فيه بس:
   1) حضرتك جاي إمتى، الحصة الجاية (اليوم/بكرة/السبت) بالوقت والقاعة
   2) عدد الطلاب فيها كذا، عداد على كارت الحصة
   3) تواصل، واتساب بضغطة + اتصال
   4) مستحقاته، للمدير: اللي عليه لسه وزرار صرف فوري
   (المدرس نفسه شغلته في بورتال المدرس، ده شاشة الإدارة له)
============================================================ */

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  CalendarClock, Users, Search, Loader2, Banknote, Phone, MessageCircle, Presentation, UserPlus, RotateCcw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, fmt, formatTime12, type SessionUser } from "./lib";
import { PageHeader, Stat, MoneyStat, Chip, EmptyState, CardsSkeleton } from "./shared";
import { t, useLang } from "@/lib/lang";
import { buildWaUrl, openWhatsAppHandoff } from "./wa";
import { TeacherEnrollDialog } from "./teacher-enroll";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Copy, Check as CheckIcon, ExternalLink } from "lucide-react";

type NextSession = {
  dayOfWeek: number; dayName: string; isToday: boolean;
  startTime: string; endTime: string; room: string | null;
  groupName: string; grade: string; subject: string; students: number; inDays: number;
};

type TeacherRow = {
  id: string; name: string; phone: string | null; isActive: boolean;
  /** كود بورتال المدرس — للمدير بس */
  loginCode?: string;
  /** §9: هل للمدرس حساب موظف مربوط؟ (للمدير بس) */
  hasUser?: boolean;
  subjects: string[]; grades: string[]; groups: string[];
  weeklySessions: number; totalStudents: number;
  // بنود المالك 28/12 (بند ١): سطر كارت المدرس «٣ صفوف · سعر من ٨٠ لـ١٥٠ · مواعيد: ...»
  gradeRows?: number;
  priceMin?: number | null;
  priceMax?: number | null;
  schedulesLine?: string | null;
  next: NextSession | null;
  payable?: number;
};

type TeachersData = {
  today: string;
  teachers: TeacherRow[];
  summary: { total: number; active: number; weeklySessions: number; studentsTaught?: number; pendingDues?: number };
};

function nextLabel(n: NextSession): string {
  if (n.isToday) return t("النهاردة", "Today");
  if (n.inDays === 1) return t("بكرة", "Tomorrow");
  if (n.inDays === 7) return `${n.dayName} ${t("الجاي", "next")}`;
  return n.dayName;
}

export function TeachersView({ user, singleTenant = false }: { user: SessionUser; /** نسخة السنتر: زرار تسجيل التلاميذ من كارت المدرس بيبان هنا بس */ singleTenant?: boolean }) {
  useLang();
  const [data, setData] = useState<TeachersData | null>(null);
  const [q, setQ] = useState("");
  const isManager = user.role === "MANAGER";
  // تسجيل التلاميذ من كارت المدرس — نسخ السنترات بس، ونفس صلاحية الإضافة الفردية
  const canEnroll = singleTenant && (user.role === "MANAGER" || (user.role === "RECEPTIONIST" && user.canAddStudents));
  const [enrollFor, setEnrollFor] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(() => {
    api<TeachersData>("/api/teachers").then(setData).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  // تحديث دوري خفيف، الحصة «الجاية» بتتغير مع الوقت من غير ريفرش
  useEffect(() => {
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const s = q.trim();
    if (!s) return data.teachers;
    return data.teachers.filter((t) =>
      t.name.includes(s) || t.subjects.some((x) => x.includes(s)) || t.groups.some((g) => g.includes(s)),
    );
  }, [data, q]);

  if (!data) return <CardsSkeleton count={4} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("المدرسين", "Teachers")}
        subtitle={t("مين جاي إمتى، عدد الطلاب، ومستحقاته، كارت لكل مدرس", "Who comes when, student counts and payables — one card per teacher")}
      />

      {/* أرقام سريعة */}
      <div className={cn("grid gap-3", isManager ? "grid-cols-2 md:grid-cols-4" : "grid-cols-3")}>
        <Stat label={t("مدرس نشط", "Active teachers")} value={`${data.summary.active} ${t("من", "of")} ${data.summary.total}`} />
        <Stat label={t("حصص الأسبوع", "Weekly sessions")} value={data.summary.weeklySessions} />
        <Stat label={t("طالب نشط", "Active students")} value={data.summary.studentsTaught ?? 0} />
        {isManager && (
          <MoneyStat label={t("مستحقات معلقة", "Pending payables")} piastres={data.summary.pendingDues ?? 0} tone={((data.summary.pendingDues ?? 0) > 0) ? "warning" : "muted"} />
        )}
      </div>

      {/* بحث */}
      {data.teachers.length > 3 && (
        <div className="relative">
          <Search className="w-4 h-4 absolute top-1/2 -translate-y-1/2 start-3.5 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("دوّر على مدرس بالاسم أو المادة...", "Search a teacher by name or subject...")}
            className="w-full h-12 rounded-xl border-2 border-input bg-card ps-10 pe-4 font-bold text-sm"
          />
        </div>
      )}

      {/* كروت المدرسين */}
      {data.teachers.length === 0 ? (
        <div className="nk-card rounded-2xl">
          <EmptyState
            icon={<Presentation className="w-8 h-8" />}
            title={t("مفيش مدرسين متسجلين", "No teachers registered")}
            hint={t("ضيف المدرسين من تاب «الحصص» ← «المجموعات» ← «المدرسين»", "Add teachers from the Sessions tab ← Groups ← Teachers")}
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="nk-card rounded-2xl">
          <EmptyState title={`${t("مفيش نتايج لـ", "No results for")} «${q}»`} hint={t("جرب اسم تاني", "Try another name")} />
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((tc) => (
            <TeacherCard key={tc.id} tc={tc} isManager={isManager} centerName={user.center?.name ?? t("السنتر", "the center")} onPaid={load}
              canEnroll={canEnroll} onEnroll={() => setEnrollFor({ id: tc.id, name: tc.name })} />
          ))}
        </div>
      )}

      {/* فورم تسجيل تلاميذ من كارت المدرس — نسخ السنترات بس */}
      {enrollFor && (
        <TeacherEnrollDialog
          open
          teacher={enrollFor}
          user={user}
          onClose={() => setEnrollFor(null)}
          onDone={load}
        />
      )}
    </div>
  );
}

/** دايلوج تفاصيل المدرس — بيتفتح بالضغط على الكارت. كود البورتال للمدير بس (الاستقبال عمره ما يشوفه) */
function TeacherDetailDialog({ tc, open, onClose, isManager, onChanged }: {
  tc: TeacherRow;
  open: boolean;
  onClose: () => void;
  isManager: boolean;
  onChanged: () => void;
}) {
  useLang();
  const [copied, setCopied] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const [createUserBusy, setCreateUserBusy] = useState(false); // §9 إنشاء حساب الموظف
  const code = tc.loginCode ?? "";

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast.success(t("الكود اتنسخ — استخدمه مع موبايل المدرس في تسجيل الدخول", "Code copied — use it with the teacher's mobile at sign-in"));
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error(t("المتصفح منع النسخ، انسخه يدوي", "The browser blocked copying — copy it manually"));
    }
  }

  // إعادة توليد الكود — الكود القديم يبطل فورًا، العملية مسجلة في التدقيق
  async function regen() {
    if (regenBusy) return;
    setRegenBusy(true);
    try {
      const d = await api<{ loginCode?: string }>("/api/academics", {
        method: "PATCH",
        body: { type: "teacher", id: tc.id, regenCode: true },
      });
      if (d?.loginCode) {
        toast.success(`${t("الكود الجديد:", "New code:")} ${d.loginCode}`);
        setCopied(false);
        onChanged();
      }
    } catch { /* toast */ }
    finally { setRegenBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-sm rounded-3xl" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2.5 text-start">
            <span className="w-10 h-10 rounded-xl nk-brand-grad text-white grid place-items-center font-extrabold text-sm shrink-0">
              {tc.name.split(" ").slice(0, 2).map((w) => w[0]).join("")}
            </span>
            <span className="min-w-0">
              <span className="block truncate">{tc.name}</span>
              <span className="block text-[11px] font-bold text-muted-foreground">{t("تفاصيل المدرس", "Teacher details")}</span>
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          {/* معلومات أساسية */}
          <div className="rounded-2xl border border-border bg-muted/30 p-3 grid gap-1.5 text-[12px] font-bold">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("المواد", "Subjects")}</span>
              <span className="truncate">{tc.subjects.length > 0 ? tc.subjects.join(" · ") : t("لسه ملهوش مجموعات", "No groups yet")}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("المجموعات", "Groups")}</span>
              <span className="nk-num">{tc.groups.length}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("حصص الأسبوع", "Weekly sessions")}</span>
              <span className="nk-num">{tc.weeklySessions}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("طالب نشط", "Active students")}</span>
              <span className="nk-num">{tc.totalStudents}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">{t("الموبايل", "Mobile")}</span>
              <span className="nk-num" dir="ltr">{tc.phone ? tc.phone : t("مفيش رقم مسجل", "No number saved")}</span>
            </div>
          </div>

          {/* كود البورتال — للمدير بس */}
          {isManager && (
            <div className="rounded-2xl border-2 border-[var(--c-primary)] bg-card p-3.5 space-y-2.5">
              <p className="text-[11px] font-extrabold text-muted-foreground m-0">
                {t("كود دخول بورتال المدرس (4 أرقام)", "Teacher portal sign-in code (4 digits)")}
              </p>
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xl font-black nk-num tracking-[0.3em]" dir="ltr">{code || "—"}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={copyCode}
                    disabled={!code}
                    className="w-9 h-9 rounded-xl nk-brand-bg text-white grid place-items-center active:scale-95 transition disabled:opacity-40"
                    aria-label={t("نسخ الكود", "Copy code")}
                    title={t("نسخ الكود", "Copy code")}
                  >
                    {copied ? <CheckIcon className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={regen}
                    disabled={regenBusy}
                    className="h-9 rounded-xl border-2 border-border bg-card px-3 text-[11px] font-extrabold flex items-center gap-1.5 active:scale-[0.97] transition disabled:opacity-50"
                    title={t("إعادة التوليد، الكود القديم يبطل فورًا", "Regenerate — the old code stops working immediately")}
                  >
                    {regenBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                    {t("كود جديد", "New code")}
                  </button>
                </div>
              </div>
              <a
                href="/teacher"
                target="_blank"
                rel="noopener"
                className="h-10 rounded-xl border-2 border-[var(--c-primary)] nk-brand-text bg-card text-xs font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition"
              >
                <ExternalLink className="w-4 h-4" /> {t("افتح بورتال المدرس", "Open teacher portal")}
              </a>
              <p className="text-[10px] font-bold text-muted-foreground leading-relaxed m-0">
                {t("المدرس بيسجل دخول من /teacher بموبايله + الكود ده. الكود للمدير بس — الاستقبال مش شايفه.", "The teacher signs in at /teacher with their mobile + this code. Manager-only — reception never sees it.")}
              </p>
              {/* §9: إنشاء حساب موظف مربوط بالمدرس — بيظهر بس لما يكون مفيش حساب */}
              {tc.hasUser === false && (
                <button
                  type="button"
                  onClick={async () => {
                    if (createUserBusy) return;
                    setCreateUserBusy(true);
                    try {
                      const d = await api<{ username: string; initialPassword: string }>("/api/registrations", {
                        method: "PATCH",
                        body: { action: "create-teacher-user", teacherId: tc.id },
                      });
                      await navigator.clipboard?.writeText(`${d.username} / ${d.initialPassword}`).catch(() => {});
                      toast.success(t(
                        `اتعمل الحساب — اسم المستخدم ${d.username} وكلمة السر ${d.initialPassword} — اتنسخوا للكليبورد، سلّمهم للمدرس`,
                        `Account created — username ${d.username} password ${d.initialPassword} (copied — give them to the teacher)`
                      ), { duration: 12000 });
                      onChanged?.();
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : t("فشل إنشاء الحساب", "Failed to create account"));
                    } finally {
                      setCreateUserBusy(false);
                    }
                  }}
                  disabled={createUserBusy}
                  className="h-10 rounded-xl border-2 border-border bg-card text-xs font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-50"
                >
                  {createUserBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                  {t("عمل حساب موظف للمدرس (دخول من /login)", "Create staff account (sign-in at /login)")}
                </button>
              )}
              {tc.hasUser === true && (
                <p className="text-[10px] font-bold text-muted-foreground m-0">{t("المدرس ده ليه حساب موظف مربوط.", "This teacher already has a linked staff account.")}</p>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TeacherCard({ tc, isManager, centerName, onPaid, canEnroll = false, onEnroll }: {
  tc: TeacherRow;
  isManager: boolean;
  centerName: string;
  onPaid: () => void;
  /** نسخة السنتر: زرار تسجيل التلاميذ من الكارت */
  canEnroll?: boolean;
  onEnroll?: () => void;
}) {
  useLang();
  const [detailOpen, setDetailOpen] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const initials = tc.name.split(" ").slice(0, 2).map((w) => w[0]).join("");

  // إعادة توليد كود بورتال المدرس — للمدير بس، السيرفر بيسجّلها في التدقيق
  async function regenCode() {
    if (regenBusy) return;
    setRegenBusy(true);
    try {
      const d = await api<{ loginCode?: string }>("/api/academics", {
        method: "PATCH",
        body: { type: "teacher", id: tc.id, regenCode: true },
      });
      if (d?.loginCode) {
        toast.success(`${t("الكود الجديد:", "New code:")} ${d.loginCode} — ${t("بعته للمدرس على موبايله أو استخدمه في تسجيل الدخول", "send it to the teacher or use it at sign-in")}`);
        onPaid();
      }
    } catch { /* toast */ }
    finally { setRegenBusy(false); }
  }
  const waMessage = `${t("السلام عليكم أ/", "Greetings, ")} ${tc.name}${t("، معاك إدارة", " — management of")} ${centerName}${t(".", "")}`;

  function openWa() {
    if (!tc.phone) return;
    openWhatsAppHandoff(buildWaUrl(tc.phone, waMessage));
  }

  return (
    <div className="nk-card rounded-2xl p-4 space-y-3">
      {/* الاسم + الحالة — الضغط على اسم المدرس بيفتح تسجيل التلاميذ (نسخ السنترات) */}
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => setDetailOpen(true)}
          className="flex items-center gap-3 min-w-0 text-start rounded-xl cursor-pointer hover:bg-muted/40 -mx-1.5 px-1.5 py-1 transition"
          aria-label={`${t("تفاصيل", "Details:")} ${tc.name}`}
        >
          <span className="w-11 h-11 rounded-xl nk-brand-grad text-white grid place-items-center font-extrabold text-sm shrink-0">
            {initials}
          </span>
          <div className="min-w-0">
            <h3 className="font-extrabold truncate">{tc.name}</h3>
            {tc.subjects.length > 1 ? (
              <p className="text-[11px] text-muted-foreground font-bold truncate">{tc.subjects.join(" · ")}</p>
            ) : tc.subjects.length === 0 ? (
              <p className="text-[11px] text-muted-foreground font-bold truncate">{t("لسه ملهوش مجموعات", "No groups yet")}</p>
            ) : null}
          </div>
        </button>
        {!tc.isActive && <Chip className="bg-rose-50 border-rose-200 text-rose-600 shrink-0 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-400">{t("موقوف", "Suspended")}</Chip>}
      </div>

      {/* الحصة الجاية، حضرتك جاي إمتى */}
      {tc.next ? (
        <div className="rounded-xl nk-brand-bg-soft border nk-brand-border px-3.5 py-3 flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-background border border-border grid place-items-center shrink-0 nk-brand-text">
            <CalendarClock className="w-5 h-5" />
          </span>
          <div className="flex-1 min-w-0">
            <p className="font-extrabold text-sm nk-brand-text">
              {nextLabel(tc.next)} · <span className="nk-num" dir="ltr">{formatTime12(tc.next.startTime)}</span>
              {tc.next.endTime ? <>-<span className="nk-num" dir="ltr">{formatTime12(tc.next.endTime)}</span></> : null}
            </p>
            <p className="text-[11px] font-bold text-muted-foreground truncate">
              {tc.next.subject} · {tc.next.grade} {tc.next.groupName}{tc.next.room ? ` · ${tc.next.room}` : ""}
            </p>
          </div>
          {/* عدد الطلاب فيها كذا — لابل صريح عشان ما يتلخبطش مع إجمالي طلابه */}
          <span className="shrink-0 rounded-full bg-background border border-border px-3 py-1.5 text-xs font-extrabold nk-num flex items-center gap-1.5" title="طلاب الحصة الجاية">
            <Users className="w-3.5 h-3.5 text-muted-foreground" />
            {tc.next.students}
            <span className="text-[9px] font-bold text-muted-foreground">طلاب الحصة</span>
          </span>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border px-3.5 py-3 text-sm font-bold text-muted-foreground text-center">
          {t("مفيش حصص مجدولة ليه", "No scheduled sessions")}
        </div>
      )}

      {/* أرقام سريعة */}
      <div className="flex flex-wrap gap-1.5">
        {/* بنود المالك 28/12 (بند ١): «٣ صفوف · سعر من ٨٠ لـ١٥٠ · مواعيد: ...» */}
        {typeof tc.gradeRows === "number" && (
          <Chip className="nk-brand-bg-soft nk-brand-text">{tc.gradeRows} {tc.gradeRows === 1 ? "صف" : "صفوف"}</Chip>
        )}
        {typeof tc.priceMin === "number" && (
          <Chip>
            {t("سعر", "Price")}{" "}
            <b className="nk-num">{(tc.priceMin / 100).toLocaleString("en-EG")}</b>
            {typeof tc.priceMax === "number" && tc.priceMax !== tc.priceMin && (
              <> {t("من", "to")} <b className="nk-num">{(tc.priceMax / 100).toLocaleString("en-EG")}</b></>
            )}
            {" ج"}
          </Chip>
        )}
        <Chip>{t("حصص الأسبوع:", "Weekly sessions:")} <b className="nk-num">{tc.weeklySessions}</b></Chip>
        <Chip>{t("إجمالي طلابه:", "Their total students:")} <b className="nk-num">{tc.totalStudents}</b></Chip>
        {tc.grades.length > 0 && <Chip className="max-w-full truncate">{tc.grades.join(t("، ", ", "))}</Chip>}
      </div>

      {/* بنود المالك 28/12 (بند ١): «مواعيد: السبت 4:00-5:30 · الأربع 6:00-7:30» */}
      {tc.schedulesLine && (
        <p className="text-[11px] font-bold text-muted-foreground m-0 leading-relaxed">
          {t("مواعيد:", "Schedule:")} <span className="nk-num" dir="ltr">{tc.schedulesLine}</span>
        </p>
      )}

      {/* تسجيل تلاميذ جدد مع المدرس — نسخ السنترات بس (نفس صلاحية الإضافة الفردية) */}
      {canEnroll && (
        <button
          onClick={onEnroll}
          className="w-full h-11 rounded-xl nk-brand-bg text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow active:scale-[0.99] transition"
        >
          <UserPlus className="w-4.5 h-4.5" />
          {t("سجّل تلاميذ معه", "Enroll students with them")}
        </button>
      )}

      {/* المستحقات، للمدير بس */}
      {isManager && tc.loginCode ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
          <span className="text-[11.5px] font-bold text-muted-foreground min-w-0">
            {t("كود بورتال المدرس:", "Teacher portal code:")}{" "}
            <b className="nk-num text-foreground tracking-widest">{tc.loginCode}</b>
          </span>
          <button
            type="button"
            onClick={regenCode}
            disabled={regenBusy}
            className="shrink-0 rounded-lg border border-border bg-card px-2.5 py-1 text-[10.5px] font-extrabold flex items-center gap-1 active:scale-[0.97] transition disabled:opacity-50"
            title={t("إعادة توليد الكود، الكود القديم يبطل فورًا", "Regenerate the code — the old one stops working immediately")}
          >
            {regenBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
            {t("كود جديد", "New code")}
          </button>
        </div>
      ) : null}
      {isManager && tc.payable != null && tc.payable > 0 && (
        <PayRow teacherId={tc.id} payable={tc.payable} onDone={onPaid} />
      )}
      {isManager && tc.payable != null && tc.payable <= 0 && (
        <div className="text-[11px] font-bold text-muted-foreground flex items-center gap-1.5">
          <Banknote className="w-3.5 h-3.5" /> {t("مستحقاته مصروفة خلاص", "Payables fully settled")}
        </div>
      )}

      {/* أزرار التواصل، واتساب بضغطة */}
      <div className="flex gap-2 pt-0.5">
        {tc.phone ? (
          <>
            <button
              onClick={openWa}
              className="flex-1 h-11 rounded-xl border font-extrabold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition"
              style={{
                background: "color-mix(in srgb, var(--whatsapp) 13%, transparent)",
                borderColor: "color-mix(in srgb, var(--whatsapp) 38%, transparent)",
                color: "color-mix(in srgb, var(--whatsapp) 82%, white)",
              }}
            >
              <MessageCircle className="w-4.5 h-4.5" /> {t("واتساب", "WhatsApp")}
            </button>
            <a
              href={`tel:${tc.phone}`}
              aria-label={`${t("اتصال بـ", "Call")} ${tc.name}`}
              className="w-11 h-11 rounded-xl border-2 border-border bg-background grid place-items-center text-foreground hover:bg-muted active:scale-[0.98] transition shrink-0"
            >
              <Phone className="w-4.5 h-4.5" />
            </a>
          </>
        ) : (
          <span className="text-[11px] font-bold text-muted-foreground">{t("مفيش رقم موبايل مسجل، ضيفه من المجموعات", "No mobile number saved — add one from groups")}</span>
        )}
      </div>
      <TeacherDetailDialog tc={tc} open={detailOpen} onClose={() => setDetailOpen(false)} isManager={isManager} onChanged={onPaid} />
    </div>
  );
}

/** صرف مستحقات المدرس، المدير بس، والمبلغ متعب مسبقًا بالمستحق */
function PayRow({ teacherId, payable, onDone }: {
  teacherId: string; payable: number; onDone: () => void;
}) {
  const [amount, setAmount] = useState(payable > 0 ? String(payable / 100) : "");
  const [busy, setBusy] = useState(false);

  async function pay() {
    const v = parseFloat(amount);
    if (!isFinite(v) || v <= 0) {
      toast.error(t("اكتب مبلغ صح.", "Enter a valid amount."));
      return;
    }
    setBusy(true);
    try {
      await api("/api/accounting", { method: "POST", body: { action: "pay-teacher", teacherId, amount: v } });
      toast.success(t("تم صرف المستحقات.", "Payables paid out."));
      onDone();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-2.5 flex items-center gap-2 flex-wrap">
      <span className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300 shrink-0">
        {t("له", "Due")} <b className="nk-num">{fmt(payable)}</b> {t("ج", "EGP")}
      </span>
      <input
        dir="ltr" inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
        aria-label={t("مبلغ الصرف بالجنيه", "Payout amount in EGP")}
        className="flex-1 min-w-[5rem] h-9 rounded-lg border-2 border-input bg-card px-2 text-center font-extrabold text-sm nk-num"
      />
      <button
        onClick={pay}
        disabled={busy || !amount}
        className="nk-brand-bg text-white font-extrabold rounded-lg px-3.5 py-2 text-xs shadow disabled:opacity-50 flex items-center gap-1.5 shrink-0 active:scale-[0.98] transition"
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Banknote className="w-3.5 h-3.5" />} {t("صرف", "Pay out")}
      </button>
    </div>
  );
}