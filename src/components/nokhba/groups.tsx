"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Layers, Plus, Pencil, BookOpen, GraduationCap, Users, Loader2, Trash2, Banknote, KeyRound, MessageCircle, Search, GripVertical, Hash, Wand2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toWaNumber } from "@/lib/wa-number";
import { api, fmt } from "./lib";
import { PageHeader, Chip, Loading, EmptyState, SectionCard } from "./shared";
import { Field, inputCls } from "./students";
import { CURRICULUM_GRADES, CURRICULUM_STAGES } from "@/config/egypt-curriculum";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

/** الجزء التاني بند ٢: بذر المنهج بضغطة من جوه الفورم — نفس الدالة الموجودة (idempotent) */
function SeedInlineButton({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={busy}
      onClick={async () => {
        if (!confirm("جهّز المنهج الكامل؟ بضيف المراحل والصفوف والمواد الناقصة بس — مفيش مسح ولا استبدال.")) return;
        setBusy(true);
        try {
          const res = await api<{ created?: { grades: number; subjects: number; stages: number } }>("/api/center/seed-curriculum", { method: "POST", body: {} });
          toast.success(`المنهج جاهز — ${res.created?.grades ?? 0} صف و${res.created?.subjects ?? 0} مادة.`);
          onDone();
        } catch { /* toast */ } finally { setBusy(false); }
      }}
      className="ms-1 inline-flex items-center rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-extrabold nk-brand-text hover:bg-muted disabled:opacity-60">
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} جهّز المنهج
    </button>
  );
}

/** بند ٢ (المالك 28/12): المرحلة بتتحدد من الصف تلقائي — أولى/تانية/ثالثة ابتدائي ← ابتدائي وهكذا.
 *  أسماء المنهج الرسمية الأول (الصف الأول الابتدائي…) وبعدها الكلمة المفتاحية جوه الاسم. */
function deriveStageFromName(name: string): string {
  const n = name.replace(/\s+/g, " ").trim();
  if (!n) return "";
  const hit = CURRICULUM_GRADES.find((g) => n === g.name || n.includes(g.name) || g.name.includes(n));
  if (hit) return CURRICULUM_STAGES.find((s) => s.code === hit.stageCode)?.name ?? "";
  if (n.includes("ابتدائي")) return "ابتدائي";
  if (n.includes("إعدادي") || n.includes("اعدادي")) return "إعدادي";
  if (n.includes("ثانوي") || n.includes("ثانويه") || n.includes("ثانوية")) return "ثانوي";
  return "";
}

type Academics = {
  grades: { id: string; name: string; code: string | null; stage: string | null; order: number }[];
  counters?: Record<string, number>; // عدّاد الأكواد الهرمية — الرقم الجاي لكل صف
  subjects: { id: string; name: string; key?: string | null; isActive?: boolean; order?: number }[];
  teachers: { id: string; name: string; phone: string | null; isActive: boolean; loginCode: string | null }[];
  // ===== Batch 2 — النموذج المترابط =====
  stages?: { id: string; name: string; code: string | null; order: number }[];
  streamsByGrade?: Record<string, { id: string; key: string; name: string; system: string | null; isActive: boolean }[]>;
  subjectGrades?: { id: string; gradeId: string; subjectId: string; streamId: string | null; isOffered: boolean; electiveGroup: string | null }[];
  teacherScopes?: Record<string, string[]>; // teacherId → gradeIds
  teacherSubjectScopes?: Record<string, string[]>; // teacherId → subjectIds
  rooms?: { id: string; name: string; capacity: number | null }[];
  groups: {
    id: string; name: string; subject: string; subjectId: string; grade: string; gradeId: string;
    teacher: string | null; teacherId: string | null; price: number; teacherPercent: number;
    room: string | null; whatsapp: string | null; students: number; schedules: number;
    order: number; studentsCount: number; isActive: boolean;
    capacity?: number | null; seatsFree?: number | null; // §8 السعة + المقاعد المتاحة (null = بدون حد)
    installments?: number | null; // بنود المالك 28/12 — عدد أقساط سعر الحصة
  }[];
};

const TABS = [
  { id: "groups", label: "المجموعات", icon: <Layers className="w-4 h-4" /> },
  { id: "subjects", label: "المواد", icon: <BookOpen className="w-4 h-4" /> },
  { id: "grades", label: "المراحل", icon: <GraduationCap className="w-4 h-4" /> },
  { id: "teachers", label: "المدرسين", icon: <Users className="w-4 h-4" /> },
] as const;

// فلاتر تاب المجموعات — الشغالة هي الافتراضي (نفس سلوك القايمة القديمة)
const GROUP_STATUS_TABS = [
  { id: "all", label: "الكل" },
  { id: "active", label: "شغالة" },
  { id: "inactive", label: "موقوفة" },
] as const;

const GROUP_SORT_OPTIONS = [
  { id: "order", label: "الترتيب المحفوظ" },
  { id: "name", label: "الاسم" },
  { id: "price", label: "السعر" },
  { id: "students", label: "عدد الطلاب" },
] as const;

export function GroupsView() {
  const [data, setData] = useState<Academics | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("groups");
  const [dialog, setDialog] = useState<{ mode: "group" | "subject" | "grade" | "teacher"; editId?: string } | null>(null);

  // فلاتر تاب المجموعات — بتأثر على قايمة المجموعات المعروضة بس،
  // باقي التابات (المدرسين) والحوار بيفضلوا على اللستة الكاملة غير مفلترة
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<(typeof GROUP_STATUS_TABS)[number]["id"]>("active");
  const [sort, setSort] = useState<(typeof GROUP_SORT_OPTIONS)[number]["id"]>("order");
  const [groups, setGroups] = useState<Academics["groups"]>([]);
  const [savedTick, setSavedTick] = useState(0); // بيزيد بعد أي حفظ عشان يعيد تحميل اللستتين

  // ب-٢: عدّاد الحاجة المستنية لكل مدرس (رسايل مستنية + طلبات مفتوحة) — للمدير
  // (شاشة المجموعات للمدير بس — /api/teacher-messages محمية بـrequireManager)
  const [teacherPending, setTeacherPending] = useState<Record<string, { msgs: number; reqs: number }>>({});

  const loadPendingCounts = useCallback(async () => {
    try {
      const [tm, tr] = await Promise.all([
        api<{ messages: { teacherId: string; status: string }[] }>("/api/teacher-messages", { silent: true }),
        api<{ requests: { teacherId: string }[] }>("/api/teacher-requests?status=PENDING&take=200", { silent: true }),
      ]);
      const map: Record<string, { msgs: number; reqs: number }> = {};
      for (const m of tm.messages) {
        if (m.status !== "PENDING") continue;
        const e = map[m.teacherId] ?? { msgs: 0, reqs: 0 };
        e.msgs += 1;
        map[m.teacherId] = e;
      }
      for (const r of tr.requests ?? []) {
        const e = map[r.teacherId] ?? { msgs: 0, reqs: 0 };
        e.reqs += 1;
        map[r.teacherId] = e;
      }
      setTeacherPending(map);
    } catch { /* silent */ }
  }, []);

  useEffect(() => { void loadPendingCounts(); }, [loadPendingCounts]);
  // التحديث لحظي مع أي حدث إشعارات — نفس نمط الجرس والعدّاد
  useEffect(() => {
    const onEvt = () => void loadPendingCounts();
    window.addEventListener("nk-staff-notifs", onEvt);
    window.addEventListener("focus", onEvt);
    return () => {
      window.removeEventListener("nk-staff-notifs", onEvt);
      window.removeEventListener("focus", onEvt);
    };
  }, [loadPendingCounts]);

  // ب-٢: الضغط على اسم المدرس في الكارت: رسايل مستنية → طابور رسائل المدرسين،
  // طلبات مفتوحة → طلبات المدرسين، مفيش حاجة → حوار تعديل المجموعة (تعيين مدرس)
  function openTeacherPending(g: Academics["groups"][number]) {
    const p = g.teacherId ? teacherPending[g.teacherId] : undefined;
    if (p && p.msgs > 0) {
      try { sessionStorage.setItem("nk-msg-section", "teachers"); } catch { /* private mode */ }
      window.dispatchEvent(new CustomEvent("nk-navigate", { detail: { view: "messages" } }));
      return;
    }
    if (p && p.reqs > 0) {
      window.dispatchEvent(new CustomEvent("nk-navigate", { detail: { view: "teachrequests" } }));
      return;
    }
    setDialog({ mode: "group", editId: g.id });
  }

  // السحب والإفلات — نفس نمط الجدول (HTML5 نايتف: dragId + dropTarget)
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  // بارامترات القايمة المفلترة — الافتراضي مش بيتبعت عشان الرابط يفضل زي الأول
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set("q", q.trim());
    if (status !== "active") p.set("status", status);
    if (sort !== "order") p.set("sort", sort);
    const s = p.toString();
    return s ? `?${s}` : "";
  }, [q, status, sort]);

  const load = () => api<Academics>("/api/academics").then(setData).catch(() => {});
  useEffect(() => { load(); }, [savedTick]);

  // القايمة المعروضة: افتراضيًا نفس التحميل الأصلي (شغالة + الترتيب المحفوظ) من غير نداء إضافي،
  // ومع أي فلتر — بحث متأخر 300ms زي بحث الطلاب بالظبط
  const seqRef = useRef(0);
  useEffect(() => {
    if (!data) return;
    if (!qs) { setGroups(data.groups); return; }
    const t = setTimeout(() => {
      const seq = ++seqRef.current;
      api<Academics>(`/api/academics${qs}`, { silent: true })
        .then((d) => { if (seqRef.current === seq) setGroups(d.groups); }) // آخر نتيجة بس بتعدي
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [qs, data, savedTick]);

  /** إسقاط كارت مجموعة على كارت تاني: إعادة ترتيب متفائلة + حفظ في القاعدة + تراجع عند الفشل */
  function handleDrop(targetId: string) {
    setDropTarget(null);
    if (!dragId || dragId === targetId) return;
    const from = groups.findIndex((g) => g.id === dragId);
    const to = groups.findIndex((g) => g.id === targetId);
    setDragId(null);
    if (from < 0 || to < 0) return;
    const next = groups.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const prev = groups;
    setGroups(next);
    api("/api/academics", { method: "POST", body: { type: "reorder", orderedIds: next.map((g) => g.id) } })
      .then(() => {
        load(); // تحديث اللستة الكاملة كمان عشان رجوع الفلتر للافتراضي ميترجعش للترتيب القديم
        toast.success("اتحفظ الترتيب.");
      })
      .catch(() => setGroups(prev)); // رسالة الخطأ بتظهر من api() لوحدها — بنرجّع الترتيب القديم بس
  }

  const [prefixBusy, setPrefixBusy] = useState(false);
  /** بادئات مقترحة: ابتدائي 10+ · إعدادي 15+ · ثانوي 20+ — ترتيب الصفوف داخل كل مرحلة، والباقي أرقام حرة */
  function applySuggestedPrefixes() {
    if (prefixBusy || !data) return;
    const grades = data.grades;
    const used = new Set<string>();
    const result: Record<string, string> = {};
    for (const [stage, start] of [["ابتدائي", 10], ["إعدادي", 15], ["ثانوي", 20]] as const) {
      grades
        .filter((g) => g.stage === stage)
        .sort((a, b) => a.order - b.order)
        .forEach((g, i) => {
          const p = String(start + i);
          if (p.length <= 4 && !used.has(p)) { result[g.id] = p; used.add(p); }
        });
    }
    let free = 30;
    for (const g of grades) {
      if (result[g.id]) continue;
      while (used.has(String(free)) && free < 10000) free++;
      result[g.id] = String(free); used.add(String(free));
    }
    setPrefixBusy(true);
    const ids = grades.map((g) => g.id);
    (async () => {
      try {
        for (const id of ids) {
          await api("/api/academics", { method: "PATCH", body: { type: "grade", id, code: result[id] } });
        }
        toast.success("اتوزعت البادئات المقترحة — راجعها وعدّل اللي محتاج، وفعّل الميزة من الإعدادات.");
        load();
      } catch { /* توست الخطأ من api() */ } finally { setPrefixBusy(false); }
    })();
  }

  if (!data) return <Loading />;

  return (
    <div className="space-y-4">
      <PageHeader title="المجموعات" subtitle="المجموعات والمواد والمراحل والمدرسين" />

      <div className="flex flex-wrap gap-1.5 pb-1">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={cn(
              "shrink-0 rounded-2xl border px-4 py-2.5 font-extrabold text-sm transition flex items-center gap-2",
              tab === t.id ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground hover:text-foreground"
            )}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === "groups" && (
        <>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setDialog({ mode: "group" })}
              data-tour="grp-add"
              className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow flex items-center gap-2 active:scale-[0.98]">
              <Plus className="w-4.5 h-4.5" /> مجموعة جديدة
            </button>
            {/* ب-٢: إنشاء مدرس جديد كامل من شاشة المجموعات — نفس حوار المدرس بتاع تاب المدرسين بالحرف */}
            <button onClick={() => setDialog({ mode: "teacher" })}
              className="rounded-xl border-2 border-border bg-card font-extrabold text-sm px-4 py-2.5 flex items-center gap-2 hover:bg-muted transition active:scale-[0.98]">
              <Plus className="w-4.5 h-4.5" /> مدرس جديد
            </button>
          </div>

          {/* بحث + فلاتر الحالة + الترتيب */}
          <div className="nk-card rounded-2xl p-3 space-y-3">
            <div className="relative">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-muted-foreground pointer-events-none" aria-hidden />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="ابحث بالمجموعة / المادة / المدرس / الصف"
                aria-label="البحث في المجموعات"
                className={cn(inputCls(false), "ps-10")}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1.5">
                {GROUP_STATUS_TABS.map((s) => (
                  <button key={s.id} onClick={() => setStatus(s.id)}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs font-extrabold transition active:scale-[0.98]",
                      status === s.id ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground hover:text-foreground"
                    )}>
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="w-40 sm:w-44 ms-auto">
                <select aria-label="ترتيب المجموعات" className={cn(inputCls(false), "text-xs font-extrabold")}
                  value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                  {GROUP_SORT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
              </div>
            </div>
            {sort === "order" && groups.length > 1 && (
              <p className="text-[11px] font-bold text-muted-foreground flex items-center gap-1.5">
                <GripVertical className="w-3.5 h-3.5" aria-hidden /> اسحب المجموعات لترتيبها
              </p>
            )}
          </div>

          {groups.length === 0 ? (
            data.groups.length === 0 ? (
              <div className="nk-card rounded-2xl"><EmptyState title="مفيش مجموعات" hint="اعمل أول مجموعة، مثلاً: فيزياء للأول الثانوي مجموعة A." /></div>
            ) : (
              <div className="nk-card rounded-2xl"><EmptyState icon={<Search className="w-8 h-8" />} title="مفيش نتايج مطابقة" hint="جرب كلمة تانية، أو بدّل فلتر الحالة من «شغالة» لـ «الكل»." /></div>
            )
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {groups.map((g) => (
                <div key={g.id}
                  draggable={sort === "order"}
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", g.id); e.dataTransfer.effectAllowed = "move"; setDragId(g.id); }}
                  onDragEnd={() => { setDragId(null); setDropTarget(null); }}
                  onDragOver={(e) => { if (dragId && dragId !== g.id) { e.preventDefault(); setDropTarget(g.id); } }}
                  onDragLeave={() => setDropTarget((cur) => (cur === g.id ? null : cur))}
                  onDrop={(e) => { e.preventDefault(); handleDrop(g.id); }}
                  className={cn(
                    "nk-card rounded-2xl p-4 transition",
                    sort === "order" && groups.length > 1 && "cursor-grab active:cursor-grabbing select-none",
                    dragId === g.id && "opacity-40 scale-[0.98]",
                    dropTarget === g.id && "ring-2 ring-inset ring-amber-400 bg-amber-50/60 dark:bg-amber-500/10",
                  )}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-extrabold">{g.subject}، {g.grade}</h3>
                      <p className="text-xs text-muted-foreground font-semibold mt-0.5">
                        مجموعة {g.name}
                        {g.teacher && g.teacherId ? (
                          <> · <button
                            onClick={() => openTeacherPending(g)}
                            className="inline-flex items-center gap-1 font-extrabold nk-brand-text hover:underline align-baseline"
                            title="المدرس — رسايل وطلبات مستنية أو تعيين مدرس تاني"
                            aria-label={`إجراءات المدرس ${g.teacher}`}
                          >
                            {g.teacher}
                            {((teacherPending[g.teacherId]?.msgs ?? 0) + (teacherPending[g.teacherId]?.reqs ?? 0)) > 0 && (
                              <span className="inline-grid place-items-center w-4 h-4 rounded-full bg-amber-500 text-white text-[9px] font-black"
                                aria-label="فيه حاجة مستنية من المدرس ده">!</span>
                            )}
                          </button></>
                        ) : " · بدون مدرس"}
                      </p>
                    </div>
                    <Chip className="bg-muted border-border shrink-0"><Banknote className="w-3 h-3" /> {fmt(g.price)} ج</Chip>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-2.5">
                    <Chip className="bg-card border-border"><Users className="w-3 h-3" /> {g.studentsCount} طالب</Chip>
                    {/* بنود المالك 28/12 — عدد أقساط سعر الحصة */}
                    {g.installments != null && (
                      <Chip className="bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300">{g.installments} قسط</Chip>
                    )}
                    {/* §8 سعة المجموعة — أخضر لما فيه أماكن، أحمر لما اتملت */}
                    {typeof g.capacity === "number" && (
                      <Chip className={g.seatsFree === 0
                        ? "bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300"
                        : "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300"}>
                        {g.seatsFree === 0 ? "مكتملة —" : "متاح"} {g.seatsFree}/{g.capacity} مقعد
                      </Chip>
                    )}
                    <Chip className="bg-card border-border">{g.schedules} حصة/أسبوع</Chip>
                    <Chip className="bg-card border-border">للمدرس {g.teacherPercent}% · للسنتر {100 - g.teacherPercent}%</Chip>
                    {g.room && <Chip className="bg-card border-border">{g.room}</Chip>}
                    {status === "all" && !g.isActive && (
                      <Chip className="bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300">موقوفة</Chip>
                    )}
                    {g.whatsapp && (
                      <a href={g.whatsapp} target="_blank" rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-xs font-bold text-emerald-600 hover:bg-emerald-500/10 transition">
                        <MessageCircle className="w-3 h-3" /> جروب الواتساب
                      </a>
                    )}
                  </div>
                  <div className="flex gap-1.5 mt-3 pt-3 border-t">
                    <button onClick={() => setDialog({ mode: "group", editId: g.id })}
                      className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold text-muted-foreground hover:bg-muted transition">
                      <Pencil className="w-4 h-4" /> تعديل
                    </button>
                    {/* ب-٢: تعيين المدرس من الكارت — نفس حوار تعديل المجموعة (خانة المدرس) */}
                    <button onClick={() => setDialog({ mode: "group", editId: g.id })}
                      className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold text-muted-foreground hover:bg-muted transition">
                      <Users className="w-4 h-4" /> عيّن مدرس
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "subjects" && (
        <>
          <button onClick={() => setDialog({ mode: "subject" })}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow flex items-center gap-2">
            <Plus className="w-4.5 h-4.5" /> مادة جديدة
          </button>
          <div className="flex flex-wrap gap-2">
            {data.subjects.map((s) => (
              <div key={s.id} className="nk-card rounded-2xl px-4 py-3 flex items-center gap-3">
                <BookOpen className="w-4.5 h-4.5 nk-brand-text" />
                <span className="font-extrabold">{s.name}</span>
                <button onClick={() => setDialog({ mode: "subject", editId: s.id })} className="text-muted-foreground hover:text-foreground" aria-label="تعديل">
                  <Pencil className="w-4 h-4" />
                </button>
              </div>
            ))}
            {data.subjects.length === 0 && <div className="nk-card rounded-2xl flex-1"><EmptyState title="مفيش مواد" /></div>}
          </div>
        </>
      )}

      {tab === "grades" && (
        <>
          <button onClick={() => setDialog({ mode: "grade" })}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow flex items-center gap-2">
            <Plus className="w-4.5 h-4.5" /> مرحلة جديدة
          </button>
          {/* نظام الأكواد الهرمية — بادئة الصف + رقم تسلسلي (الأكواد الجديدة من تسجيل طالب جديد) */}
          <div className="nk-card rounded-2xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-extrabold flex items-center gap-1.5">
                <Hash className="w-3.5 h-3.5 nk-brand-text" /> أكواد الطلاب الهرمية: بادئة الصف + رقم تسلسلي
              </p>
              <button
                onClick={applySuggestedPrefixes}
                disabled={prefixBusy || data.grades.length === 0}
                className="rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-muted disabled:opacity-50 flex items-center gap-1"
                title="يوزع بادئات مقترحة على كل الصفوف: ابتدائي 10+، إعدادي 15+، ثانوي 20+ — وتقدر تعدّلها بعدين"
              >
                {prefixBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />} املأ البادئات المقترحة
              </button>
            </div>
            <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
              مثال: الأول الثانوي بادئة <b dir="ltr">20</b> → الطلاب: <b dir="ltr">200001، 200002…</b> وبعد 9999 طالب بيتوسّع تلقائيًا لـ<b dir="ltr">2010000</b> من غير تغيير البادئة.
              بعد الضبط فعّل الميزة من <b>الإعدادات ← الحضور والقدرات ← «أكواد الطلاب الهرمية»</b> — لحد ما تفعّلها الأكواد بتفضل تتولد بالطريقة العادية.
              الأكواد الموجودة عند الطلاب الحاليين مش بيتغير خالص، والعدّاد بيبدأ من بعد آخر كود موجود.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {data.grades.map((g) => {
              const counter = data.counters?.[g.id];
              const nextCode = g.code ? `${g.code}${String(counter ?? 1).padStart(4, "0")}` : null;
              return (
                <div key={g.id} className="nk-card rounded-2xl px-4 py-3 flex flex-wrap items-center gap-2.5">
                  <GraduationCap className="w-4.5 h-4.5 nk-brand-text shrink-0" />
                  <span className="font-extrabold">{g.name}</span>
                  {g.stage && <Chip className="bg-muted border-border text-muted-foreground">{g.stage}</Chip>}
                  {g.code ? (
                    <div title="بادئة كود الصف">
                      <Chip className="bg-card border-border">
                        <Hash className="w-3 h-3" /> بادئة <b dir="ltr" className="nk-num">{g.code}</b>
                      </Chip>
                    </div>
                  ) : (
                    <Chip className="bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300">من غير بادئة</Chip>
                  )}
                  {nextCode && (
                    <div title="الكود اللي هيتولد للطالب الجاي في الصف ده">
                      <Chip className="bg-card border-border">
                        الكود الجاي: <b dir="ltr" className="nk-num">{nextCode}</b>
                      </Chip>
                    </div>
                  )}
                  <button onClick={() => setDialog({ mode: "grade", editId: g.id })} className="text-muted-foreground hover:text-foreground" aria-label="تعديل">
                    <Pencil className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
            {data.grades.length === 0 && <div className="nk-card rounded-2xl flex-1"><EmptyState title="مفيش مراحل" /></div>}
          </div>
        </>
      )}

      {tab === "teachers" && (
        <>
          <button onClick={() => setDialog({ mode: "teacher" })}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow flex items-center gap-2">
            <Plus className="w-4.5 h-4.5" /> مدرس جديد
          </button>
          {data.teachers.length === 0 ? (
            <div className="nk-card rounded-2xl"><EmptyState title="مفيش مدرسين" /></div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {data.teachers.map((t) => {
                const groups = data.groups.filter((g) => g.teacherId === t.id);
                // التحويل الموحّد (كود مصر 20 مش 2)، البناء اليدوي القديم كان بيطلع 21014996636 وواتساب بيرفضه
                const waNum = t.phone ? toWaNumber(t.phone) : null;
                const waLink = waNum
                  ? `https://wa.me/${waNum}?text=${encodeURIComponent(
                      `مرحبًا ${t.name} 👋\nدي بيانات دخول بورتال المدرس:\n📍 الرابط: ${window.location.origin}/teacher\n📱 الموبايل: ${t.phone}\n🔑 الكود: ${t.loginCode ?? "—"}\n\nجوا هتلاقي جدولك وطلابك ومستحقاتك.`,
                    )}`
                  : null;
                return (
                  <div key={t.id} className="nk-card rounded-2xl p-4">
                    <div className="flex items-start justify-between">
                      <div className="min-w-0">
                        <h3 className="font-extrabold">{t.name}</h3>
                        {t.phone && <p className="text-xs text-muted-foreground font-semibold nk-num mt-0.5" dir="ltr">{t.phone}</p>}
                        {/* كود بورتال المدرس */}
                        <div className="mt-2 flex items-center gap-2 flex-wrap">
                          <span className="text-[10px] font-extrabold text-muted-foreground">بورتال المدرس:</span>
                          <code dir="ltr" className="text-xs font-extrabold nk-num rounded-lg bg-muted px-2 py-1 tracking-widest">{t.loginCode ?? "—"}</code>
                          {!t.phone && <span className="text-[10px] font-bold text-orange-600">محتاج موبايل</span>}
                          {waLink && (
                            <a href={waLink} target="_blank" rel="noreferrer"
                              className="text-[10px] font-extrabold rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-1 hover:bg-emerald-100 transition dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300">
                              ابعتله على واتساب
                            </a>
                          )}
                        </div>
                      </div>
                      <button onClick={() => setDialog({ mode: "teacher", editId: t.id })} className="text-muted-foreground hover:text-foreground" aria-label="تعديل">
                        <Pencil className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5 mt-2.5">
                      {groups.length === 0 ? (
                        <Chip className="bg-muted border-border text-muted-foreground">مربوطش بمجموعات</Chip>
                      ) : groups.map((g) => (
                        <Chip key={g.id} className="bg-card border-border">{g.subject} {g.name} · {g.teacherPercent}%</Chip>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {dialog && (
        <AcademicDialog
          mode={dialog.mode}
          editId={dialog.editId}
          data={data}
          groupsList={groups}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); setSavedTick((t) => t + 1); toast.success("تم الحفظ."); }}
        />
      )}
    </div>
  );
}

function AcademicDialog({ mode, editId, data, groupsList, onClose, onSaved }: {
  mode: "group" | "subject" | "grade" | "teacher"; editId?: string; data: Academics;
  groupsList: Academics["groups"]; // القايمة المعروضة (ممكن تكون مفلترة/بتشمل موقوفة) — للتعديل منها
  onClose: () => void; onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  // بنود المالك 28/12 (بند ١): رسالة الخطأ لكل صف في «مدرس جديد" (سعر/مواعيد ناقصة)
  const [teacherGroupErrors, setTeacherGroupErrors] = useState<Record<string, string>>({});
  // إنشاء المجموعة في خطوتين (brief الإنتاج ٤.٣): ١ الأساسيات (اسم/صف/مادة/سعر) ثم ٢ الموعد والمدرس والقاعة
  const [step, setStep] = useState(0);
  // مراجعة 28/12 بند ٩: سعر الحصة الفاضي يطلع رسالة واضحة تحت الحقل + تحديد الحقل — مش زرار ساكت
  const [priceError, setPriceError] = useState(false);
  const priceRef = useRef<HTMLInputElement>(null);
  // مراجعة 28/12 بند ٣: السعة الافتراضية = سعة القاعة المختارة، والحفظ فوق سعة القاعة محتاج تأكيد صريح
  const [capacityOverride, setCapacityOverride] = useState(false);
  // بند ٢ (المالك 28/12): مرحلة الصف بتتشتق من الاسم تلقائيًا — ولو المستخدم عدلها بإيده بنسيب تعديله
  const stageManual = useRef(false);
  const existing = useMemoExisting(mode, editId, data, groupsList);
  // أ-١: المدرس الحالي للمجموعة اللي بنتعدّل — الحفظ من غير تغييره بيمشي فيه زي ما هو،
  // ومفيش null بيتبعت لمجموعة عندها مدرس (القايمة الفاضية كانت بتوفّق المجموعة من مدرسها بالغلط)
  const origGroupTeacherId = mode === "group" && editId && existing
    ? ((existing as Academics["groups"][number]).teacherId ?? "")
    : "";
  // initial state computed once on mount، dialog is conditionally rendered so it remounts
  const [form, setForm] = useState(() => {
    const base = {
      name: "", gradeId: data.grades[0]?.id ?? "", subjectId: data.subjects[0]?.id ?? "",
      teacherId: "", price: "", teacherPercent: "70", room: "", phone: "", whatsapp: "",
      capacity: "", // §8 السعة — فاضية = بدون حد
      installments: "", // بنود المالك 28/12 — متقسمة على كام قسط (فاضي = بدون)
      codes: "", // §7 أكواد المجموعة — مفصولة بفواصل/مسافات
      gradeCode: "", // بادئة الكود الهرمي للمرحلة
      gradeStage: "", // المرحلة التعليمية
      gradeNext: "", // إزاحة عدّاد الأكواد للأمام (اختياري — للتعديل فقط)
      // ===== بنود المالك 28/12 (بند ١): تفاصيل لكل صف في «مدرس جديد" =====
      gradeGroups: {} as Record<string, { price: string; teacherRate: string; installments: string; slots: { day: string; start: string; end: string }[] }>,
      // ===== Batch 2 =====
      roomId: "", // القاعة من جدول القاعات (اختياري)
      day: "6", start: "16:00", end: "17:30", // موعد المجموعة الإجباري (الافتراضي: السبت 4:00-5:30)
      streamId: "", // شعبة المجموعة (للصفوف المقيدة بالشعب)
      // نطاق المدرس (الإنشاء الجديد)
      teacherGrades: [] as string[], teacherSubjects: [] as string[], teacherStreams: [] as string[],
      teacherSection: "ARABIC",
      // بنود المالك 28/12 (الجزء التاني بند ٣): تفاصيل المادة الجديدة
      subjectGrades: [] as string[], subjectCounted: true, subjectMarks: "", subjectPeriods: "", subjectOffered: true,
    };
    if (mode === "group" && existing) {
      const g = existing as Academics["groups"][number];
      return {
        ...base, name: g.name, gradeId: g.gradeId, subjectId: g.subjectId,
        teacherId: g.teacherId ?? "", price: String(g.price / 100),
        teacherPercent: String(g.teacherPercent), room: g.room ?? "", whatsapp: g.whatsapp ?? "",
        capacity: g.capacity == null ? "" : String(g.capacity),
        installments: g.installments == null ? "" : String(g.installments),
        codes: ((g as { codes?: string[] }).codes ?? []).join("، "),
      };
    }
    if (mode === "teacher" && existing) {
      const t = existing as Academics["teachers"][number];
      return { ...base, name: t.name, phone: t.phone ?? "" };
    }
    if (mode === "grade" && existing) {
      const g = existing as Academics["grades"][number];
      return { ...base, name: g.name, gradeCode: g.code ?? "", gradeStage: g.stage ?? "" };
    }
    if (existing) return { ...base, name: existing.name };
    return base;
  });

  // القاعة المختارة وسعتها — لتحذير السعة جوه الفورم (مراجعة 28/12 بند ٣)
  const selectedRoom = (data.rooms ?? []).find((r) => r.id === form.roomId) ?? null;
  const capacityNum = form.capacity.trim() === "" ? null : parseInt(form.capacity, 10);
  const overRoomCap = !!(selectedRoom?.capacity != null && capacityNum != null && capacityNum > selectedRoom.capacity);

  async function save() {
    if (busy) return; // حماية من الضغطة المزدوجة قبل ما الـdisabled يلحق يمسك — duplicate سهل يتعمل (طلب 3/12)
    // الحفظ فوق سعة القاعة ممنوع غير بتأكيد صريح من المدير (مراجعة 28/12 بند ٣) — التحذير ظاهر جوه الفورم
    if (mode === "group" && overRoomCap && !capacityOverride) return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = { type: mode, name: form.name.trim() };
      if (mode === "group") {
        Object.assign(body, {
          gradeId: form.gradeId, subjectId: form.subjectId,
          // أ-١: التعديل من غير تغيير المدرس بيمشي بالمدرس الأصلي — مفيش null بيوفّق مجموعة عندها مدرس
          teacherId: form.teacherId || origGroupTeacherId || null,
          price: parseFloat(form.price), teacherPercent: parseInt(form.teacherPercent, 10), room: form.room,
          whatsapp: form.whatsapp.trim(),
          // §8 السعة — فاضية = بدون حد (null)، رقم = حد
          capacity: form.capacity.trim() === "" ? null : parseInt(form.capacity, 10),
          // بنود المالك 28/12 — عدد أقساط سعر الحصة (فاضي = بدون)
          installments: form.installments.trim() === "" ? null : parseInt(form.installments, 10),
          // §7 أكواد المجموعة — مفصولة بفواصل عربية/إنجليزية/مسافات
          codes: form.codes.split(/[،,؛;\s]+/).map((c) => c.trim()).filter(Boolean),
        });
        // Batch 2: المجموعة بتتولد بموعدها في نفس النبضة — إنشاء بدون وقت بيرفضه
        // السيرفر («لازم وقت للمجموعة»). التعديل الزمني بيفضل من شاشة الجدول.
        if (!editId) {
          body.slots = [{ dayOfWeek: parseInt(form.day, 10), start: form.start, end: form.end }];
          if (form.roomId) body.roomId = form.roomId;
          if (form.streamId) body.streamId = form.streamId;
        }
      }
      if (mode === "teacher") {
        Object.assign(body, { phone: form.phone });
        // Batch 2: نطاق المدرس — إنشاء دايمًا بيبعته (إجباري)، تعديل بيبعته
        // بس لما يكون فيه نطاق مكتمل عشان ما يمسحش نطاق موجود بالغلط
        const fullScope = form.teacherGrades.length > 0 && form.teacherSubjects.length > 0;
        if (!editId || fullScope) {
          body.grades = form.teacherGrades;
          body.subjectIds = form.teacherSubjects;
          body.streamKeys = form.teacherStreams;
          body.languageSection = form.teacherSection;
        }
        // بنود المالك 28/12 (بند ١): إنشاء مدرس = مجموعة لكل صف بسعرها وأقساطها ومواعيدها —
        // مفيش حفظ ناقص: صف من غير سعر أو موعد بيبان غلط تحت الكارت وبيمنع الحفظ.
        if (!editId) {
          const errors: Record<string, string> = {};
          const gradeGroups = form.teacherGrades.map((gid) => {
            const gg = form.gradeGroups[gid] ?? { price: "", installments: "", slots: [] };
            const price = parseFloat(gg.price);
            if (!Number.isFinite(price) || price <= 0) errors[gid] = "لازم سعر الحصة للصف ده عشان تكمل.";
            else if (price > 2000) errors[gid] = "سعر الحصة كبير بشكل غير منطقي — راجعه.";
            const validSlots = gg.slots.filter((s) => s.start && s.end);
            if (errors[gid]) return null;
            if (validSlots.length === 0) { errors[gid] = "لازم موعد واحد على الأقل للصف ده (يوم + من + إلى)."; return null; }
            const rate = gg.teacherRate.trim() === "" ? null : parseFloat(gg.teacherRate);
            return {
              gradeId: gid,
              price,
              teacherRatePerSession: rate != null && rate > 0 ? Math.round(rate * 100) : null,
              installments: gg.installments.trim() === "" ? null : parseInt(gg.installments, 10),
              slots: validSlots.map((s) => ({ dayOfWeek: parseInt(s.day, 10), start: s.start, end: s.end })),
            };
          }).filter(Boolean);
          setTeacherGroupErrors(errors);
          if (Object.keys(errors).length > 0) { toast.error("كمّل سعر ومواعيد كل صف — الحقول الناقصة متعلمة بالأحمر."); return; }
          body.gradeGroups = gradeGroups;
        }
      }
      if (mode === "subject") {
        Object.assign(body, {
          gradeIds: form.subjectGrades,
          counted: form.subjectCounted,
          marks: form.subjectMarks.trim() === "" ? null : parseInt(form.subjectMarks, 10),
          periods: form.subjectPeriods.trim() === "" ? null : parseInt(form.subjectPeriods, 10),
          isOffered: form.subjectOffered,
        });
        if (form.subjectGrades.length === 0) {
          toast.error("المادة لازم صف واحد على الأقل — اختار الصفوف اللي بتتدرّس فيها.");
          return;
        }
      }
      if (mode === "grade") {
        Object.assign(body, {
          code: form.gradeCode.trim(), // فاضي = مسح البادئة (الصف يرجع للنظام العادي)
          stage: form.gradeStage,
          ...(editId && form.gradeNext.trim() ? { nextSeq: parseInt(form.gradeNext, 10) } : {}),
        });
      }
      if (editId) body.id = editId;
      await api("/api/academics", { method: editId ? "PATCH" : "POST", body });
      onSaved();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  async function regenCode() {
    if (!editId || regenBusy) return;
    if (!confirm("هيتولّد كود جديد للمدرس، الكود القديم مش هيعبّر بعد كده. متأكد؟")) return;
    setRegenBusy(true);
    try {
      const res = await api<{ loginCode: string | null }>("/api/academics", {
        method: "PATCH", body: { type: "teacher", id: editId, regenCode: true },
      });
      toast.success(`الكود الجديد: ${res.loginCode}`);
      onSaved();
    } catch { /* toast */ } finally { setRegenBusy(false); }
  }

  const title = mode === "group" ? "مجموعة" : mode === "subject" ? "مادة" : mode === "grade" ? "مرحلة" : "مدرس";

  // ===== Batch 2 — القوايم المقيدة (النموذج المترابط) =====
  // المواد: لو الصف عنده مصفوفة منهج → المواد المعروضة فيه بس؛ الصف القديم
  // من غير مصفوفة → كل المواد (زي السلوك القديم — والسيرفر بيتصرف)
  const gradeMatrix = (data.subjectGrades ?? []).filter((r) => r.gradeId === form.gradeId && r.isOffered);
  const subjectOptions = gradeMatrix.length > 0
    ? data.subjects.filter((s) => gradeMatrix.some((r) => r.subjectId === s.id))
    : data.subjects;
  // المدرسين: أ-١ — القايمة كل المدرسين النشطين مش بيتقفلعو عند نطاق ضيق.
  // الترتيب: اللي في نطاق المادة/الصف الأول، وبعدهم اللي بره النطاق بعلامة توضيحية في نفس الـoption،
  // والمدرس الحالي بتاع المجموعة بيفضل موجود حتى لو غير نشط عشان التعديل ما يفكّهوش بالغلط.
  const effectiveSubjectId = subjectOptions.some((s) => s.id === form.subjectId) ? form.subjectId : (subjectOptions[0]?.id ?? "");
  const anyScope = data.teacherScopes && Object.keys(data.teacherScopes).length > 0;
  const scopedMode = !!(anyScope && effectiveSubjectId);
  const teacherInScope = (id: string) =>
    !scopedMode
    || ((data.teacherScopes?.[id]?.includes(form.gradeId) ?? false)
      && (data.teacherSubjectScopes?.[id]?.includes(effectiveSubjectId) ?? false));
  const activeTeachers = data.teachers.filter((t) => t.isActive);
  const teacherOptions = [
    ...activeTeachers.filter((t) => teacherInScope(t.id)),
    ...activeTeachers.filter((t) => !teacherInScope(t.id)),
  ];
  const currentTeacherRow = data.teachers.find((t) => t.id === form.teacherId) ?? null;
  if (currentTeacherRow && !currentTeacherRow.isActive && !teacherOptions.some((t) => t.id === currentTeacherRow.id)) {
    teacherOptions.unshift(currentTeacherRow);
  }
  // التحذير عند اختيار مدرس جديد بره النطاق (السيرفر بيرفض للمجموعة الجديدة) —
  // تعديل من غير تغيير المدرس بيتقبل من السيرفر حتى لو بره النطاق فمش بنحذّر عليه
  const selectedTeacherOutOfScope = !!form.teacherId && !teacherInScope(form.teacherId);
  const teacherChangedToOutOfScope = selectedTeacherOutOfScope && (!editId || form.teacherId !== origGroupTeacherId);
  // شعب الصفوف الثانوية المختارة في نطاق المدرس — قايمة الشيبس
  const teacherStreamOptions = (data.streamsByGrade ?? {});
  const chosenSecondaryStreams = Object.fromEntries(
    Object.entries(teacherStreamOptions).filter(([gradeId, list]) =>
      form.teacherGrades.includes(gradeId) && list.length > 1),
  );
  const streamChips = [...new Map(
    Object.values(chosenSecondaryStreams).flat().filter((s) => s.isActive).map((s) => [s.key, s]),
  ).values()];
  // شعب الصف المختار — للمجموعات: الصف المقيد بالشعب لازم يشيل شعبة المجموعة
  const gradeStreams = (data.streamsByGrade ?? {})[form.gradeId]?.filter((s) => s.isActive) ?? [];
  const subjectRowsForGrade = gradeMatrix.filter((r) => r.subjectId === effectiveSubjectId);
  const hasAllStreamRow = subjectRowsForGrade.some((r) => !r.streamId);
  const streamValue = gradeStreams.some((s) => s.id === form.streamId) ? form.streamId : "";
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto nk-scroll">
        <DialogHeader><DialogTitle>{editId ? `تعديل ${title}` : `${title} جديد`}</DialogTitle></DialogHeader>
        {mode === "group" && (
          <div className="flex items-center gap-2 text-[11px] font-extrabold" aria-label="خطوات إنشاء المجموعة">
            <span className={cn("rounded-full px-3 py-1 transition", step === 0 ? "nk-brand-bg text-white" : "bg-muted text-muted-foreground")}>١ — الأساسيات</span>
            <span className="text-muted-foreground">←</span>
            <span className={cn("rounded-full px-3 py-1 transition", step === 1 ? "nk-brand-bg text-white" : "bg-muted text-muted-foreground")}>٢ — الموعد والمدرس</span>
          </div>
        )}
        {mode === "teacher" && !editId && (
          <div className="flex items-center gap-2 text-[11px] font-extrabold" aria-label="خطوات تسجيل المدرس">
            <span className={cn("rounded-full px-3 py-1 transition", step === 0 ? "nk-brand-bg text-white" : "bg-muted text-muted-foreground")}>١ — الاسم والمرحلة والمواد</span>
            <span className="text-muted-foreground">←</span>
            <span className={cn("rounded-full px-3 py-1 transition", step === 1 ? "nk-brand-bg text-white" : "bg-muted text-muted-foreground")}>٢ — سعر وقسط ومواعيد كل صف</span>
          </div>
        )}
        <div className="space-y-3.5">
          {mode === "group" ? (
            <>
              <Field label="اسم المجموعة" required hint="مثلاً: A أو B أو الأول الثانوي A">
                <input className={inputCls(false)} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="اسم المجموعة" />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="الصف" required>
                  <select className={inputCls(false)} value={form.gradeId} onChange={(e) => setForm({ ...form, gradeId: e.target.value, subjectId: "", teacherId: "", streamId: "" })}>
                    {data.grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                </Field>
                <Field label="المادة" required hint={gradeMatrix.length > 0 ? "مواد الصف ده المعروضة بس — من المنهج المسجل" : undefined}>
                  <select className={inputCls(false)} value={subjectOptions.some((s) => s.id === form.subjectId) ? form.subjectId : (subjectOptions[0]?.id ?? "")}
                    onChange={(e) => setForm({ ...form, subjectId: e.target.value, teacherId: "" })}>
                    {subjectOptions.length === 0 && <option value="">المواد لسه متسجلة للصف ده</option>}
                    {subjectOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </Field>
              </div>
              {step === 0 && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="سعر الحصة (ج)" required>
                      <input ref={priceRef} dir="ltr" inputMode="decimal" className={cn(inputCls(false), "text-center nk-num", priceError && !form.price && "border-red-400 ring-2 ring-red-200")} value={form.price}
                        onChange={(e) => { setForm({ ...form, price: e.target.value.replace(/[^\d.]/g, "") }); if (e.target.value) setPriceError(false); }} placeholder="65" />
                      {priceError && !form.price && (
                        <p className="mt-1 text-[11px] font-extrabold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2 py-1 dark:text-red-300 dark:bg-red-500/10 dark:border-red-500/40">
                          لازم سعر الحصة — اكتب السعر عشان تكمل
                        </p>
                      )}
                    </Field>
                    {/* بنود المالك 28/12: متقسمة على كام قسط — اختياري (null = من غير تقسيم) */}
                    <Field label="متقسمة على كام قسط (اختياري)" hint="السعر بيتقسم على العدد ده — فاضي = من غير أقساط">
                      <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "text-center nk-num")} value={form.installments}
                        onChange={(e) => setForm({ ...form, installments: e.target.value.replace(/[^\d]/g, "").slice(0, 2) })} placeholder="2" />
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="% المدرس" required hint="الباقي للسنتر">
                      <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "text-center nk-num")} value={form.teacherPercent}
                        onChange={(e) => setForm({ ...form, teacherPercent: e.target.value.replace(/[^\d]/g, "").slice(0, 3) })} placeholder="70" />
                    </Field>
                  </div>
                  <button type="button" onClick={() => {
                    // مراجعة 28/12 بند ٩: رسالة واضحة تحت الحقل + تحديد الحقل — الزرار مش بيسكت
                    if (!form.price.trim()) { setPriceError(true); priceRef.current?.focus(); return; }
                    setPriceError(false); setStep(1);
                  }}
                    disabled={!form.name.trim() || !form.gradeId || !form.subjectId}
                    className="w-full nk-brand-bg text-white font-extrabold rounded-xl py-3 text-sm shadow disabled:opacity-60">
                    التالي: الموعد والمدرس
                  </button>
                </>
              )}
              {step === 1 && (
              <>
              <Field label="المدرس" required hint={scopedMode ? "كل المدرسين النشطين — اللي بره نطاق المادة معلّم عليهم" : undefined}>
                <select className={inputCls(false)} value={teacherOptions.some((t) => t.id === form.teacherId) ? form.teacherId : ""}
                  onChange={(e) => setForm({ ...form, teacherId: e.target.value })}>
                  <option value="">— اختار المدرس —</option>
                  {teacherOptions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}{t.isActive && !teacherInScope(t.id) ? " — مش في نطاق المادة" : !t.isActive ? " — موقوف حاليًا" : ""}
                    </option>
                  ))}
                </select>
                {/* أ-١: مدرس جديد بره نطاق المادة — السيرفر بيرفض الحفظ للمجموعة الجديدة، بنوجّه لنطاقه */}
                {teacherChangedToOutOfScope && (
                  <div className="mt-1 text-[11px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 dark:text-amber-300 dark:bg-amber-500/10 dark:border-amber-500/40 flex items-center justify-between gap-2">
                    <span>المدرس ده مش في نطاق المادة، السيرفر هيرفض الحفظ. عدّل نطاقه من تاب المدرسين</span>
                    <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("nk-navigate", { detail: { view: "teachers" } }))} className="underline underline-offset-2 shrink-0">
                      افتح تاب المدرسين
                    </button>
                  </div>
                )}
                {activeTeachers.length === 0 && (
                  <div className="mt-1 text-[11px] font-extrabold text-muted-foreground bg-muted/60 border border-border rounded-lg px-2 py-1.5 flex items-center justify-between gap-2">
                    <span>مفيش مدرسين نشطين في السنتر</span>
                    <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("nk-navigate", { detail: { view: "teachers" } }))} className="underline underline-offset-2 shrink-0 nk-brand-text">
                      روح لتاب المدرسين
                    </button>
                  </div>
                )}
              </Field>
              {/* شعبة المجموعة — بتظهر بس للصفوف المقيدة بالشعب/المسارات */}
              {gradeStreams.length > 1 && (
                <Field label="الشعبة / المسار" required={!hasAllStreamRow}
                  hint={hasAllStreamRow ? "«كل الشعب» متاحة للمادة دي — أو قيّد المجموعة بشعبة واحدة" : "المادة دي مقيدة بشعب محددة — اختار شعبة المجموعة"}>
                  <select className={inputCls(false)} value={streamValue}
                    onChange={(e) => setForm({ ...form, streamId: e.target.value })}>
                    {hasAllStreamRow && <option value="">كل الشعب</option>}
                    {gradeStreams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </Field>
              )}
              {/* Batch 2: موعد المجموعة الإجباري — المجموعة من غير وقت مش بتتحفظ أصلًا.
                  أ-٧ (مراجعة اللايف 29/12 22:05): في التعديل الخانة دي مش بتتحفظ أصلًا
                  (المواعيد بتتعدل من شاشة الجداول بس) — فبتتعرض مقفولة عشان ما تضلّلش. */}
              <Field label="موعد الحصة" required={!editId}
                hint={editId
                  ? "مواعيد الحصص بتتعدل من تاب «الجداول» (بلوك الحصة في الجدول) — التعديل هنا للبيانات والسعر والمدرس بس"
                  : "الجدول بيتحدث لوحده بمجرد الحفظ — لو المدرس أو القاعة محجوزين بنفس الوقت هيترد عليك باسم المجموعة المتعارضة"}>
                <div className="grid grid-cols-3 gap-2">
                  <select className={inputCls(false)} value={form.day} disabled={!!editId} onChange={(e) => setForm({ ...form, day: e.target.value })}>
                    {[["0", "الأحد"], ["1", "الإتنين"], ["2", "التلات"], ["3", "الأربع"], ["4", "الخميس"], ["5", "الجمعة"], ["6", "السبت"]].map(([v, l]) => (
                      <option key={v} value={v}>{l}</option>
                    ))}
                  </select>
                  <input dir="ltr" type="time" className={cn(inputCls(false), "text-center nk-num")} value={form.start} disabled={!!editId}
                    onChange={(e) => setForm({ ...form, start: e.target.value })} />
                  <input dir="ltr" type="time" className={cn(inputCls(false), "text-center nk-num")} value={form.end} disabled={!!editId}
                    onChange={(e) => setForm({ ...form, end: e.target.value })} />
                </div>
              </Field>
              <div className="grid grid-cols-3 gap-3">
                <Field label="القاعة" hint={editId ? "للاجازي — القاعة الفعلية من جدول القاعات بتبقى موجودة في المجموعة" : "من جدول القاعات — بتتحجز في فحص التعارض تلقائيًا"}>
                  {editId ? (
                    <input className={inputCls(false)} value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })} placeholder="قاعة 2" />
                  ) : (data.rooms ?? []).length > 0 ? (
                    <select className={inputCls(false)} value={form.roomId} onChange={(e) => {
                      // مراجعة 28/12 بند ٣: السعة الافتراضية = سعة القاعة المختارة (والمدير يقدر يعدلها بعدها)
                      const rid = e.target.value;
                      const r = (data.rooms ?? []).find((x) => x.id === rid);
                      setForm({ ...form, roomId: rid, capacity: r?.capacity != null ? String(r.capacity) : form.capacity });
                      setCapacityOverride(false);
                    }}>
                      <option value="">بدون قاعة</option>
                      {(data.rooms ?? []).map((r) => (
                        <option key={r.id} value={r.id}>{r.name}{r.capacity != null ? ` (${r.capacity} مقعد)` : ""}</option>
                      ))}
                    </select>
                  ) : (
                    <input className={inputCls(false)} value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })} placeholder="قاعة 2" />
                  )}
                </Field>
                {/* §8 سعة المجموعة — عدد المقاعد، فاضية = بدون حد */}
                <Field label="السعة (اختياري)" hint="افتراضيًا سعة القاعة المختارة — الفاضي = بدون حد. التسجيل بيتمنع تلقائيًا لما المجموعة تكتمل">
                  <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "text-center nk-num", overRoomCap && !capacityOverride && "border-amber-400 ring-2 ring-amber-200")} value={form.capacity}
                    onChange={(e) => { setForm({ ...form, capacity: e.target.value.replace(/[^\d]/g, "").slice(0, 5) }); setCapacityOverride(false); }} placeholder="بدون حد" />
                  {overRoomCap && !capacityOverride && selectedRoom && (
                    <div className="mt-1 text-[11px] font-extrabold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 dark:text-amber-300 dark:bg-amber-500/10 dark:border-amber-500/40">
                      السعة المدخلة ({capacityNum}) أكبر من سعة «{selectedRoom.name}» ({selectedRoom.capacity} مقعد).
                      <button type="button" onClick={() => setCapacityOverride(true)} className="underline underline-offset-2 ms-1">
                        أكّد الحفظ رغم السعة
                      </button>
                    </div>
                  )}
                </Field>
                <Field label="أكواد المجموعة (اختياري)" hint="أكواد سريعة للبحث والتحديد — مثال: 111 أو 91A2 — فريدة داخل السنتر وبتقدر تضيف أكتر من كود مفصولة بفواصل">
                  <input className={inputCls(false)} value={form.codes} onChange={(e) => setForm({ ...form, codes: e.target.value })} placeholder="مثال: 111، 91A2" dir="ltr" />
                </Field>
              </div>
              <Field label="جروب واتساب أولياء الأمور" hint="لينك الدعوة، اختياري، وبيظهر للي مهمّم بإدارة المجموعة">
                <input dir="ltr" className={cn(inputCls(false), "text-xs")} value={form.whatsapp}
                  onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="https://chat.whatsapp.com/AbCdEf..." />
              </Field>
              </>
              )}
            </>
          ) : mode === "teacher" ? (
            <>
              {step === 0 ? (
              <>
              <Field label="اسم المدرس" required>
                <input className={inputCls(false)} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="أ. محمد حسن" />
              </Field>
              <Field label="الموبايل" hint="لازم عشان يدخل بورتال المدرس">
                <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "nk-num")} value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[^\d]/g, "").slice(0, 11) })} placeholder="01xxxxxxxxx" />
              </Field>
              {/* ===== بنود المالك 28/12: المرحلة بصفوفها — الصفوف متقسمة بالمرحلة، واختيار الصف بيقيد المواد ===== */}
              <Field label="المرحلة والصفوف اللي بيدرّسها" required hint="اختار المرحلة وتظهر صفوفها — المرحلة بتتشتق من الصفوف تلقائيًا">
                <div className="space-y-2">
                  {[...new Set(data.grades.map((g) => g.stage ?? ""))].map((st) => (
                    <div key={st || "بدون"} className="rounded-xl border border-border bg-muted/30 px-2.5 py-2">
                      <p className="text-[10.5px] font-extrabold text-muted-foreground m-0 mb-1.5">{st || "صفوف بدون مرحلة"}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {data.grades.filter((g) => (g.stage ?? "") === st).map((g) => {
                          const on = form.teacherGrades.includes(g.id);
                          return (
                            <button key={g.id} type="button"
                              onClick={() => {
                                const nextGrades = toggle(form.teacherGrades, g.id);
                                const nextGroups = { ...form.gradeGroups };
                                if (on) delete nextGroups[g.id];
                                else nextGroups[g.id] = { price: "", teacherRate: "", installments: "", slots: [{ day: "6", start: "16:00", end: "17:30" }] };
                                setForm({ ...form, teacherGrades: nextGrades, teacherStreams: [], gradeGroups: nextGroups });
                              }}
                              className={cn("rounded-full border px-2.5 py-1 text-xs font-bold transition",
                                on ? "nk-brand-bg text-white border-transparent shadow" : "border-border text-muted-foreground hover:bg-muted/60")}>
                              {g.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </Field>
              <Field label="المواد اللي بيدرّسها" required hint="ممنوع مادة مش بتُدرَّس في صفوفه — السيرفر بيرفض الزوج الغلط">
                <div className="flex flex-wrap gap-1.5">
                  {(form.teacherGrades.length === 0
                    ? data.subjects
                    : data.subjects.filter((s) => {
                        const matrix = (data.subjectGrades ?? []).filter((r) => form.teacherGrades.includes(r.gradeId));
                        return matrix.length === 0 ? true : matrix.some((r) => r.subjectId === s.id && r.isOffered);
                      })
                  ).map((s) => (
                    <button key={s.id} type="button" onClick={() => setForm({ ...form, teacherSubjects: toggle(form.teacherSubjects, s.id) })}
                      className={cn("rounded-full border px-2.5 py-1 text-xs font-bold transition",
                        form.teacherSubjects.includes(s.id)
                          ? "nk-brand-bg text-white border-transparent shadow"
                          : "border-border text-muted-foreground hover:bg-muted/60")}>
                      {s.name}
                    </button>
                  ))}
                </div>
              </Field>
              {Object.keys(chosenSecondaryStreams).length > 0 && (
                <Field label="الشعب (للصفوف الثانوية)" required hint="«عام» معناها بيدرّس كل الشعب">
                  <div className="flex flex-wrap gap-1.5">
                    {streamChips.map((s) => (
                      <button key={s.key} type="button" onClick={() => setForm({ ...form, teacherStreams: toggle(form.teacherStreams, s.key) })}
                        className={cn("rounded-full border px-2.5 py-1 text-xs font-bold transition",
                          form.teacherStreams.includes(s.key)
                            ? "nk-brand-bg text-white border-transparent shadow"
                            : "border-border text-muted-foreground hover:bg-muted/60")}>
                        {s.name}
                      </button>
                    ))}
                  </div>
                </Field>
              )}
              <Field label="القسم اللغوي" required hint="عربي/إنجليزي بيحدد مين يظهر لمن في التسجيل — منفصلة تمامًا عن شعبة الصف">
                <select className={inputCls(false)} value={form.teacherSection} onChange={(e) => setForm({ ...form, teacherSection: e.target.value })}>
                  <option value="ARABIC">عربي</option>
                  <option value="ENGLISH">إنجليزي</option>
                  <option value="BOTH">الاثنين</option>
                </select>
              </Field>
              {data.grades.length === 0 && (
                <div className="rounded-xl border border-dashed border-border bg-muted/40 px-3 py-2.5 text-[11px] font-bold text-muted-foreground leading-relaxed">
                  السنتر لسه من غير صفوف ومواد — جهّز المنهج الأول (بذر إضافي بس، بيضيف الناقص بدون مسح) من
                  الإعدادات ← «هوية ورسايل» ← كارت المنهج الدراسي، أو من هنا مباشرة:
                  <SeedInlineButton onDone={() => onSaved()} />
                </div>
              )}
              <button type="button" onClick={() => setStep(1)}
                disabled={!form.name.trim() || form.teacherGrades.length === 0 || form.teacherSubjects.length === 0}
                className="w-full nk-brand-bg text-white font-extrabold rounded-xl py-3 text-sm shadow disabled:opacity-60">
                التالي: سعر ومواعيد كل صف
              </button>
              </>
              ) : (
              <>
              {/* ===== الخطوة ٢: لكل صف مختار — سعر + أقساط + مواعيد المحاضرات (مفيش حفظ ناقص) ===== */}
              {form.teacherGrades.map((gid) => {
                const gg = form.gradeGroups[gid] ?? { price: "", teacherRate: "", installments: "", slots: [{ day: "6", start: "16:00", end: "17:30" }] };
                const gName = data.grades.find((g) => g.id === gid)?.name ?? "";
                const err = teacherGroupErrors[gid];
                const missingSlot = gg.slots.some((s) => !s.start || !s.end);
                return (
                  <div key={gid} className={cn("rounded-xl border p-3 space-y-2.5", err ? "border-red-300 bg-red-50/40 dark:border-red-800 dark:bg-red-950/20" : "border-border bg-muted/30")}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-extrabold m-0">{gName}</p>
                      {gg.slots.length > 1 && <span className="text-[10px] font-bold text-muted-foreground">{gg.slots.length} مواعيد</span>}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <Field label="سعر الحصة (ج)" required>
                        <input dir="ltr" inputMode="decimal" className={cn(inputCls(false), "text-center nk-num")} value={gg.price}
                          onChange={(e) => setForm({ ...form, gradeGroups: { ...form.gradeGroups, [gid]: { ...gg, price: e.target.value.replace(/[^\d.]/g, "") } } })}
                          placeholder="100" />
                      </Field>
                      {/* الجزء التاني بند ٥ (المالك 28/12): أجر المدرس بالحصة بالجنيه — مبلغ ثابت مش نسبة */}
                      <Field label="أجر المدرس (ج/حصة)" hint="مبلغ ثابت للحصة مهما كان عدد الحضور">
                        <input dir="ltr" inputMode="decimal" className={cn(inputCls(false), "text-center nk-num")} value={gg.teacherRate}
                          onChange={(e) => setForm({ ...form, gradeGroups: { ...form.gradeGroups, [gid]: { ...gg, teacherRate: e.target.value.replace(/[^\d.]/g, "") } } })}
                          placeholder="80" />
                      </Field>
                      <Field label="متقسمة على كام قسط" hint="اختياري — فاضي = من غير أقساط">
                        <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "text-center nk-num")} value={gg.installments}
                          onChange={(e) => setForm({ ...form, gradeGroups: { ...form.gradeGroups, [gid]: { ...gg, installments: e.target.value.replace(/[^\d]/g, "").slice(0, 2) } } })}
                          placeholder="2" />
                      </Field>
                    </div>
                    <Field label="مواعيد المحاضرات" required hint="يوم + من + إلى — وضيف أكتر من موعد لو محتاج">
                      <div className="space-y-1.5">
                        {gg.slots.map((s, i) => (
                          <div key={i} className="grid grid-cols-[1fr_auto_auto_auto] gap-1.5 items-center">
                            <select className={cn(inputCls(false), "h-10 text-xs")} value={s.day}
                              onChange={(e) => { const slots = gg.slots.slice(); slots[i] = { ...s, day: e.target.value }; setForm({ ...form, gradeGroups: { ...form.gradeGroups, [gid]: { ...gg, slots } } }); }}>
                              {[["0", "الأحد"], ["1", "الإتنين"], ["2", "التلات"], ["3", "الأربع"], ["4", "الخميس"], ["5", "الجمعة"], ["6", "السبت"]].map(([v, l]) => (
                                <option key={v} value={v}>{l}</option>
                              ))}
                            </select>
                            <input dir="ltr" type="time" className={cn(inputCls(false), "h-10 text-xs w-28")} value={s.start}
                              onChange={(e) => { const slots = gg.slots.slice(); slots[i] = { ...s, start: e.target.value }; setForm({ ...form, gradeGroups: { ...form.gradeGroups, [gid]: { ...gg, slots } } }); }} />
                            <input dir="ltr" type="time" className={cn(inputCls(false), "h-10 text-xs w-28")} value={s.end}
                              onChange={(e) => { const slots = gg.slots.slice(); slots[i] = { ...s, end: e.target.value }; setForm({ ...form, gradeGroups: { ...form.gradeGroups, [gid]: { ...gg, slots } } }); }} />
                            <button type="button" disabled={gg.slots.length === 1}
                              onClick={() => { const slots = gg.slots.filter((_, x) => x !== i); setForm({ ...form, gradeGroups: { ...form.gradeGroups, [gid]: { ...gg, slots } } }); }}
                              className="rounded-lg border border-border bg-card px-2 py-2 text-xs font-bold text-rose-600 disabled:opacity-40" aria-label="امسح الموعد">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                        <button type="button"
                          onClick={() => setForm({ ...form, gradeGroups: { ...form.gradeGroups, [gid]: { ...gg, slots: [...gg.slots, { day: "6", start: "16:00", end: "17:30" }] } } })}
                          className="w-full rounded-lg border border-dashed border-border bg-card py-2 text-xs font-extrabold text-muted-foreground hover:bg-muted">
                          + ضيف موعد تاني
                        </button>
                      </div>
                    </Field>
                    {(err || missingSlot) && (
                      <p className="text-[11px] font-extrabold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2 py-1 m-0 dark:text-red-300 dark:bg-red-500/10 dark:border-red-500/40">
                        {err || (missingSlot ? "كل موعد لازم وقت بداية ونهاية." : "")}
                      </p>
                    )}
                  </div>
                );
              })}
              </>
              )}
              {editId && (
                <div className="rounded-xl border border-dashed border-border bg-muted/40 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-extrabold text-muted-foreground">كود بورتال المدرس</p>
                      <code dir="ltr" className="text-lg font-extrabold nk-num tracking-[0.25em]">{(existing as Academics["teachers"][number] | null)?.loginCode ?? "—"}</code>
                    </div>
                    <button
                      onClick={regenCode}
                      disabled={regenBusy}
                      className="rounded-xl border border-border bg-card font-bold text-xs px-3 py-2 flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {regenBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                      كود جديد
                    </button>
                  </div>
                  <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
                    المدرس بيدخل من <span dir="ltr" className="nk-num">/teacher</span> بموبايله + الكود ده، بيشوف جدوله وطلابه ومستحقاته.
                  </p>
                </div>
              )}
            </>
          ) : mode === "grade" ? (
            <>
              <Field label="اسم المرحلة" required>
                <input className={inputCls(false)} value={form.name} onChange={(e) => {
                  const v = e.target.value;
                  // بند ٢ (المالك 28/12): المرحلة بتتحدد من اسم الصف تلقائي — متسألنيش عنها تاني
                  // (المستخدم لسه يقدر يعدلها يدويًا لو الاسم مش قياسي — stageManual)
                  setForm((f) => ({ ...f, name: v, gradeStage: stageManual.current ? f.gradeStage : deriveStageFromName(v) }));
                }}
                  placeholder="الأول الثانوي" />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="المرحلة التعليمية" hint="بتتحدد من اسم الصف تلقائي — عدّلها لو الاسم مش قياسي">
                  <select className={inputCls(false)} value={form.gradeStage} onChange={(e) => { stageManual.current = true; setForm({ ...form, gradeStage: e.target.value }); }}>
                    <option value="">—</option>
                    <option value="ابتدائي">ابتدائي</option>
                    <option value="إعدادي">إعدادي</option>
                    <option value="ثانوي">ثانوي</option>
                    <option value="أخرى">أخرى</option>
                  </select>
                </Field>
                <Field label="بادئة الكود (اختياري)" hint="أرقام 1-4 خانات، مختلفة لكل صف — مثال: 20">
                  <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "nk-num text-center")}
                    value={form.gradeCode}
                    onChange={(e) => setForm({ ...form, gradeCode: e.target.value.replace(/[^\d]/g, "").slice(0, 4) })}
                    placeholder="20" />
                </Field>
              </div>
              {form.gradeCode && (
                <div className="rounded-xl border border-dashed border-border bg-muted/40 px-3 py-2.5 text-[11px] font-bold text-muted-foreground leading-relaxed">
                  شكل الكود: <b dir="ltr" className="nk-num text-foreground">{form.gradeCode}{String(form.gradeNext.trim() ? Math.max(parseInt(form.gradeNext, 10) || 1, 1) : (data.counters?.[editId ?? ""] ?? 1)).padStart(4, "0")}</b>
                  {" "}— وبعد الطالب رقم 9999 بيتوسّع تلقائيًا (مثال: <span dir="ltr" className="nk-num">{form.gradeCode}10000</span>) من غير تغيير البادئة.
                </div>
              )}
              {editId && form.gradeCode && (
                <Field label="الرقم التسلسلي الجاي (متقدم)" hint="بيتحرك للأمام بس — الرجوع لورا بيرفضه النظام عشان مفيش كود يتستخدم تاني">
                  <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "nk-num text-center")}
                    value={form.gradeNext}
                    onChange={(e) => setForm({ ...form, gradeNext: e.target.value.replace(/[^\d]/g, "").slice(0, 6) })}
                    placeholder={String(data.counters?.[editId] ?? 1)} />
                </Field>
              )}
            </>
          ) : (
            <>
              <Field label="اسم المادة" required>
                <input className={inputCls(false)} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="فيزياء" />
              </Field>
              {/* بنود المالك 28/12 (الجزء التاني بند ٣): المادة بتتكريت بمرحلتها وصفوفها وتفاصيلها — مفيش مادة معلّقة */}
              <Field label="الصفوف اللي بتتدرّس فيها" required hint="مفيش مادة من غير صف — والصف الموجود بيحدّث تفاصيله بدل التكرار">
                <div className="flex flex-wrap gap-1.5">
                  {data.grades.map((g) => (
                    <button key={g.id} type="button" onClick={() => setForm({ ...form, subjectGrades: toggle(form.subjectGrades, g.id) })}
                      className={cn("rounded-full border px-2.5 py-1 text-xs font-bold transition",
                        form.subjectGrades.includes(g.id)
                          ? "nk-brand-bg text-white border-transparent shadow"
                          : "border-border text-muted-foreground hover:bg-muted/60")}>
                      {g.name}
                    </button>
                  ))}
                </div>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="بتحمل درجات؟" hint="مادة أساسية محسوبة ولا نشاط">
                  <select className={inputCls(false)} value={form.subjectCounted ? "1" : "0"} onChange={(e) => setForm({ ...form, subjectCounted: e.target.value === "1" })}>
                    <option value="1">محسوبة</option>
                    <option value="0">غير محسوبة</option>
                  </select>
                </Field>
                <Field label="مجموع الدرجات (اختياري)" hint="مثال: تالتة ثانوي 80/60">
                  <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "nk-num text-center")} value={form.subjectMarks}
                    onChange={(e) => setForm({ ...form, subjectMarks: e.target.value.replace(/[^\d]/g, "").slice(0, 3) })} placeholder="60" />
                </Field>
                <Field label="الحصص في الأسبوع (اختياري)">
                  <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "nk-num text-center")} value={form.subjectPeriods}
                    onChange={(e) => setForm({ ...form, subjectPeriods: e.target.value.replace(/[^\d]/g, "").slice(0, 2) })} placeholder="3" />
                </Field>
                <Field label="حالة العرض" hint="المسحوق مخفي عن التسجيل لكن موجود في السنتر">
                  <select className={inputCls(false)} value={form.subjectOffered ? "1" : "0"} onChange={(e) => setForm({ ...form, subjectOffered: e.target.value === "1" })}>
                    <option value="1">معروضة</option>
                    <option value="0">مسحوقة (مخفية)</option>
                  </select>
                </Field>
              </div>
            </>
          )}

          {mode === "group" && step === 0 ? (
            <div className="flex gap-2">
              <button onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
            </div>
          ) : (
          <div className="flex gap-2">
            {(mode === "group" && step === 1) || (mode === "teacher" && step === 1 && !editId) ? (
              <button onClick={() => setStep(0)} className="rounded-xl border border-border bg-card font-bold px-5">رجوع</button>
            ) : null}
            <button onClick={save} disabled={busy || (mode === "group" && overRoomCap && !capacityOverride) || (mode === "teacher" && !editId && step === 0) || (mode === "subject" && form.subjectGrades.length === 0)} className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60 flex items-center justify-center gap-2">
              {busy && <Loader2 className="w-4.5 h-4.5 animate-spin" />} حفظ
            </button>
            <button onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
          </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function useMemoExisting(mode: string, editId: string | undefined, data: Academics, groupsList: Academics["groups"]) {
  if (!editId) return null;
  if (mode === "group") return groupsList.find((g) => g.id === editId) ?? data.groups.find((g) => g.id === editId) ?? null;
  if (mode === "teacher") return data.teachers.find((t) => t.id === editId) ?? null;
  if (mode === "subject") return data.subjects.find((s) => s.id === editId) ?? null;
  if (mode === "grade") return data.grades.find((g) => g.id === editId) ?? null;
  return null;
}