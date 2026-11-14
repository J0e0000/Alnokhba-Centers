"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarRange, ChevronRight, ChevronLeft, CalendarDays, List, Users, DoorOpen,
  AlertTriangle, Clock, Loader2, Search,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, type SessionUser } from "./lib";
import { PageHeader, EmptyState, SectionCard, ListSkeleton, ChipsSkeleton } from "./shared";
import { formatTimeRange12, dayNameAR, formatDateAR } from "@/lib/normalize";

/* ============================================================
   جدول المدرسين — شاشة الاستقبال/المدير
   اختار مدرس → شوف أسبوعه كامل: اليوم/التاريخ/الوقت/الصف/المجموعة/
   القاعة/العدد المتوقع. تنقل بين الأسابيع + عرض شبكي أو قائمة.
   البيانات من الجدول الفعلي — مفيش بيانات وهمية.
============================================================ */

type TeacherOpt = {
  id: string; name: string; phone: string | null;
  subjects: string[]; grades: string[];
};

type SlotRow = {
  id: string; startTime: string; endTime: string; room: string | null;
  roomCapacity: number | null; roomNote: string | null;
  groupId: string; groupName: string;
  subject: string; grade: string; teacherName: string | null;
  enrolled: number; expectedStudents: number; overCapacity: boolean;
};

type WeekData = {
  teacher: { id: string; name: string; phone: string | null };
  days: { dayOfWeek: number; slots: SlotRow[] }[];
};

const DAY_ORDER = [6, 0, 1, 2, 3, 4, 5]; // الأسبوع المصري السبت-أولاً

/** تاريخ يوم معين داخل الأسبوع اللي فيه reference — السبت أول الأسبوع */
function dateOfDayInWeek(reference: Date, dayOfWeek: number): string {
  const d = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate());
  const offset = (d.getDay() + 1) % 7; // السبت=0 … الجمعة=6
  d.setDate(d.getDate() - offset + ((dayOfWeek + 1) % 7));
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function TeacherSchedulesView({ user }: { user: SessionUser }) {
  const [teachers, setTeachers] = useState<TeacherOpt[] | null>(null);
  const [teacherId, setTeacherId] = useState("");
  const [gradeFilter, setGradeFilter] = useState("ALL");
  const [weekRef, setWeekRef] = useState(() => new Date());
  const [week, setWeek] = useState<WeekData | null>(null);
  const [loading, setLoading] = useState(false);
  const [listMode, setListMode] = useState(false);
  const [search, setSearch] = useState("");
  const isTeacher = user.role === "TEACHER";

  useEffect(() => {
    api<{ teachers: TeacherOpt[] }>("/api/teacher-schedule", { silent: true })
      .then((d) => setTeachers(d.teachers))
      .catch(() => setTeachers([]));
  }, []);

  const load = useCallback(async () => {
    // فصل setState عن المسار المتزامن للإيفكت (قاعدة react-hooks)
    await Promise.resolve();
    if (!teacherId) { setWeek(null); setLoading(false); return; }
    setLoading(true);
    api<WeekData>(`/api/teacher-schedule?teacherId=${encodeURIComponent(teacherId)}`, { silent: true })
      .then((d) => setWeek(d))
      .catch(() => setWeek(null))
      .finally(() => setLoading(false));
  }, [teacherId]);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const grades = useMemo(() => {
    if (!week) return [];
    const all = new Set<string>();
    for (const d of week.days) for (const s of d.slots) all.add(s.grade);
    return [...all];
  }, [week]);

  const shiftWeek = (dir: 1 | -1) => {
    const d = new Date(weekRef);
    d.setDate(d.getDate() + dir * 7);
    setWeekRef(d);
  };

  const filteredSlots = (s: SlotRow) => gradeFilter === "ALL" || s.grade === gradeFilter;

  const weekLabel = useMemo(() => {
    const sat = dateOfDayInWeek(weekRef, 6);
    const fri = dateOfDayInWeek(weekRef, 5);
    return `${formatDateAR(sat)} — ${formatDateAR(fri)}`;
  }, [weekRef]);

  const shownTeachers = useMemo(() => {
    if (!teachers) return [];
    const q = search.trim();
    if (!q) return teachers;
    return teachers.filter((t) => t.name.includes(q) || t.subjects.some((s) => s.includes(q)));
  }, [teachers, search]);

  const flatSlots = useMemo(() => {
    if (!week) return [];
    return DAY_ORDER.flatMap((dow) =>
      (week.days.find((d) => d.dayOfWeek === dow)?.slots ?? [])
        .filter((s) => gradeFilter === "ALL" || s.grade === gradeFilter)
        .map((s) => ({ ...s, dow })),
    );
  }, [week, gradeFilter]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="جدول المدرسين"
        subtitle={isTeacher ? "جدولك الأسبوعي كامل — بدون ما تفتح كل مجموعة" : "جدول أي مدرس أسبوع بكامل تفاصيله — من غير فتح كل مجموعة"}
        action={
          <div className="flex items-center gap-1 rounded-lg border border-border bg-card p-1">
            <button
              onClick={() => setListMode(false)}
              className={cn("rounded-md p-1.5", !listMode ? "bg-[var(--c-primary)]/10 text-[var(--c-primary)]" : "text-muted-foreground")}
              title="عرض أسبوعي"
              aria-label="عرض أسبوعي"
            >
              <CalendarDays className="w-4 h-4" />
            </button>
            <button
              onClick={() => setListMode(true)}
              className={cn("rounded-md p-1.5", listMode ? "bg-[var(--c-primary)]/10 text-[var(--c-primary)]" : "text-muted-foreground")}
              title="عرض قائمة"
              aria-label="عرض قائمة"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        }
      />

      {/* اختيار المدرس + فلتر الصف */}
      <SectionCard>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          {!isTeacher && (
            <div className="relative flex-1">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث باسم المدرس أو المادة..."
                className="w-full rounded-lg border border-border bg-background py-2 ps-9 pe-3 text-sm outline-none focus:border-[var(--c-primary)]"
              />
            </div>
          )}
          {!isTeacher ? (
            <select
              value={teacherId}
              onChange={(e) => setTeacherId(e.target.value)}
              className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-[var(--c-primary)] min-w-[180px]"
            >
              <option value="">اختار المدرس...</option>
              {shownTeachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}{t.subjects.length ? ` — ${t.subjects.slice(0, 2).join("، ")}` : ""}
                </option>
              ))}
            </select>
          ) : null}
          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            disabled={grades.length === 0}
            className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-[var(--c-primary)] disabled:opacity-50"
          >
            <option value="ALL">كل الصفوف</option>
            {grades.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>
      </SectionCard>

      {/* تنقل الأسابيع */}
      <div className="flex items-center justify-between rounded-xl border border-border bg-card px-3 py-2">
        <button onClick={() => shiftWeek(-1)} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm hover:bg-muted" aria-label="الأسبوع السابق">
          <ChevronRight className="w-4 h-4" /> الأسبوع السابق
        </button>
        <div className="text-center">
          <div className="text-sm font-bold">{weekLabel}</div>
          <div className="text-[11px] text-muted-foreground">الجدول أسبوعي متكرر — التواريخ للعرض</div>
        </div>
        <button onClick={() => shiftWeek(1)} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm hover:bg-muted" aria-label="الأسبوع الجاي">
          الأسبوع الجاي <ChevronLeft className="w-4 h-4" />
        </button>
      </div>
      <div className="flex justify-center">
        <button onClick={() => setWeekRef(new Date())} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
          رجوع للأسبوع الحالي
        </button>
      </div>

      {!teacherId && !isTeacher ? (
        <EmptyState icon={<CalendarRange className="w-10 h-10" />} title="اختار مدرس يعرض جدوله" hint="البحث بالاسم أو المادة — وبعدين هتشوف أسبوعه كامل بضغطة." />
      ) : !teacherId && isTeacher ? (
        <EmptyState icon={<CalendarRange className="w-10 h-10" />} title="جاري تحميل جدولك..." />
      ) : loading ? (
        <ListSkeleton rows={5} />
      ) : !week ? (
        <EmptyState icon={<CalendarRange className="w-10 h-10" />} title="مفيش جدول" hint="المدرس ده مالوش حصص مجدولة حاليًا." />
      ) : listMode ? (
        /* ===== عرض قائمة ===== */
        <SectionCard title={`قائمة الحصص (${flatSlots.length})`} icon={<List className="w-4 h-4" />}>
          {flatSlots.length === 0 ? (
            <EmptyState title="مفيش حصص في الفلتر ده" />
          ) : (
            <div className="divide-y divide-border">
              {flatSlots.map((s) => <SlotLine key={s.id} slot={s} date={dateOfDayInWeek(weekRef, s.dow)} />)}
            </div>
          )}
        </SectionCard>
      ) : (
        /* ===== عرض أسبوعي ===== */
        teachers === null ? <ChipsSkeleton count={4} /> : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {DAY_ORDER.map((dow) => {
              const slots = (week.days.find((d) => d.dayOfWeek === dow)?.slots ?? []).filter(filteredSlots);
              return (
                <div key={dow} className={cn("rounded-xl border p-3", slots.length ? "border-border bg-card" : "border-dashed border-border/60 bg-muted/30")}>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-bold">{dayNameAR(dow)}</span>
                    <span className="text-[11px] text-muted-foreground" dir="ltr">{formatDateAR(dateOfDayInWeek(weekRef, dow))}</span>
                  </div>
                  {slots.length === 0 ? (
                    <div className="py-3 text-center text-xs text-muted-foreground">مفيش حصص</div>
                  ) : (
                    <div className="space-y-2">
                      {slots.map((s) => <SlotChip key={s.id} slot={s} />)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}

function SlotChip({ slot }: { slot: SlotRow }) {
  return (
    <div className="rounded-lg border border-border bg-background p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="nk-num text-xs font-extrabold text-muted-foreground">{formatTimeRange12(slot.startTime, slot.endTime)}</span>
        {slot.overCapacity && (
          <span className="flex items-center gap-0.5 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" title={`المتوقع ${slot.expectedStudents} وأكبر من سعة القاعة (${slot.roomCapacity ?? "—"})`}>
            <AlertTriangle className="w-3 h-3" /> سعة
          </span>
        )}
      </div>
      <div className="mt-0.5 text-sm font-bold leading-tight">{slot.subject}</div>
      <div className="text-[11px] text-muted-foreground">{slot.groupName} · {slot.grade}</div>
      <div className="mt-1 flex items-center gap-2 text-[11px]">
        <span className="flex items-center gap-1 text-muted-foreground">
          <DoorOpen className="w-3 h-3" /> {slot.room ?? "بدون قاعة"}
        </span>
        <span className="flex items-center gap-1 text-muted-foreground nk-num">
          <Users className="w-3 h-3" /> {slot.expectedStudents}{slot.roomCapacity != null ? `/${slot.roomCapacity}` : ""}
        </span>
      </div>
    </div>
  );
}

function SlotLine({ slot, date }: { slot: SlotRow & { dow: number }; date: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
      <span className="w-16 text-xs font-bold text-muted-foreground">{dayNameAR(slot.dow)}</span>
      <span className="text-[11px] text-muted-foreground" dir="ltr">{formatDateAR(date)}</span>
      <span className="nk-num flex items-center gap-1 text-xs font-extrabold text-muted-foreground">
        <Clock className="w-3.5 h-3.5" /> {formatTimeRange12(slot.startTime, slot.endTime)}
      </span>
      <span className="font-bold">{slot.subject}</span>
      <span className="text-xs text-muted-foreground">{slot.groupName} · {slot.grade}</span>
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <DoorOpen className="w-3.5 h-3.5" /> {slot.room ?? "بدون قاعة"}
        {slot.roomCapacity == null && slot.room ? <span className="text-[10px] opacity-70">(سعة غير محددة)</span> : null}
      </span>
      <span className="nk-num flex items-center gap-1 text-xs text-muted-foreground">
        <Users className="w-3.5 h-3.5" /> متوقع {slot.expectedStudents}{slot.roomCapacity != null ? ` من ${slot.roomCapacity}` : ""}
      </span>
      {slot.overCapacity && (
        <span className="flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
          <AlertTriangle className="w-3 h-3" /> أكبر من سعة القاعة
        </span>
      )}
    </div>
  );
}
