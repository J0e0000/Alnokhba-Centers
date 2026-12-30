"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  UserPlus, Users, Phone, ChevronLeft, X, Loader2, GraduationCap, BookOpen,
  CheckSquare, Square, Printer, XCircle, Layers, MessageSquareText,
  Plus, Trash2, ClipboardPaste, Copy, Check, Download, MessageCircle,
  QrCode, PartyPopper, ShieldCheck, RotateCcw, Info, Link2, Wallet, CheckCircle2, MoreVertical, SlidersHorizontal, Banknote,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPhoneIntl, smartPhoneDigits } from "@/lib/normalize";
import { api, fmt, normalizeDigits, prefetchApi, STUDENT_STATUS, userCan, type SessionUser } from "./lib";
import { PageHeader, Chip, BalanceChip, EmptyState, Loading, CardsSkeleton } from "./shared";
import { ContactActions } from "./contact-actions";
import { t, useLang } from "@/lib/lang";
import { StudentSearchBar } from "./student-search";
import { StudentCardPrint } from "./cards";
import { StudentQrLinkModal } from "./student-qr-link";
import { SmartPhoneInput } from "./smart-phone-input";
import { buildWaUrl, openWhatsAppHandoff } from "./wa";
import { SendQueueModal, type ReportStudent } from "./session-report";
import { WalletDialog } from "./wallet-dialog";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type StudentRow = {
  id: string; code: string; externalCode?: string | null; name: string; phone: string | null; parentPhone: string | null;
  grade: string | null; status: string; subjects: string[]; balance: number;
  /** توكن بورتال الطالب — اللينك بيفتح البورتال من غير تسجيل دخول */
  qrToken?: string;
};

/** ليفل حالة الطالب بالعربي من lib + إنجليزي هنا — تقييم وقت الرسم */
function statusLabel(status: string): string {
  const en: Record<string, string> = { ACTIVE: t("شغال", "Active"), PAUSED: t("متوقف", "Paused"), ARCHIVED: t("مؤرشف", "Archived") };
  const ar = STUDENT_STATUS[status]?.label ?? status;
  return t(ar, en[ar] ?? ar);
}

export function StudentsView({ user, openNew, onOpenNewConsumed, onOpenProfile }: {
  user: SessionUser;
  openNew?: boolean;
  onOpenNewConsumed: () => void;
  onOpenProfile: (id: string) => void;
}) {
  useLang();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  // فلاتر المرحلة والمجموعة (فكرة الريبو المرجعي، مدموجة مع مجموعات النخبة)
  const [gradeId, setGradeId] = useState("");
  // brief الإنتاج A1 — فلتر المرحلة (السنة) الأول: بيضيّف شيبس الصفوف تحته
  const [stageFilter, setStageFilter] = useState("");
  const [groupId, setGroupId] = useState("");
  const academics = useAcademics();
  const [data, setData] = useState<{ students: StudentRow[]; total: number; activeCount?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectMode, setSelectMode] = useState(false);
  // مفتاح «فلاتر» الموبايل — الفلاتر ظاهرة على الكومبيوتر، متطوية على الموبايل (13:05)
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cardIds, setCardIds] = useState<string[] | null>(null);
  // بوابة الطالب: مودال QR/اللينك من كارت الطالب مباشرة
  const [qrStudent, setQrStudent] = useState<StudentRow | null>(null);
  // تحصيل من كارت القايمة — المحفظة بتفتح بالاختيار (إضافة/سحب) مش فورم مباشر
  const [walletStudent, setWalletStudent] = useState<StudentRow | null>(null);

  // open the add-dialog when the parent signals (render-time adjustment)
  const [prevOpenNew, setPrevOpenNew] = useState(openNew);
  if (openNew !== prevOpenNew) {
    setPrevOpenNew(openNew);
    if (openNew) setShowAdd(true);
  }

  useEffect(() => {
    const t = setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (status) params.set("status", status);
      if (gradeId) params.set("gradeId", gradeId);
      if (groupId) params.set("groupId", groupId);
      api<{ students: StudentRow[]; total: number }>(`/api/students?${params}`)
        .then(setData)
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [q, status, gradeId, groupId, reloadKey]);

  const canAdd = user.role === "MANAGER" || user.canAddStudents;
  // تدقيق المرحلة 2 #6: القراءة نفسها صلاحية، من غيرها بنعرض حالة قفل وديعة (السيرفر بيفضل الحارس الحقيقي)
  const canView = userCan(user, "VIEW_STUDENTS");
  const rows = data?.students ?? [];

  const toggleSel = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allSelected = data ? data.students.length > 0 && selected.size === data.students.length : false;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set((data?.students ?? []).map((s) => s.id)));
  const exitSelect = () => { setSelectMode(false); setSelected(new Set()); };
  const printSelected = () => {
    if (selected.size === 0) { toast.error(t("اختار طالب على الأقل.", "Pick at least one student.")); return; }
    setCardIds([...selected]);
  };
  // نسخ أرقام المحددين، للواتساب/البرودكاست بإجراء صريح من المستخدم
  const copySelectedPhones = async () => {
    const phones = rows.filter((s) => selected.has(s.id)).map((s) => s.phone).filter(Boolean) as string[];
    if (phones.length === 0) { toast.error(t("مفيش أرقام موبايل للمحددين دول.", "No mobile numbers among the selected students.")); return; }
    try {
      await navigator.clipboard.writeText(phones.join(", "));
      toast.success(`${phones.length} ${t("رقم اتنسخوا، الصقهم في واتساب أو أي مكان.", "numbers copied — paste them into WhatsApp or anywhere.")}`);
    } catch {
      toast.error(t("المتصفح منع النسخ، انسخ الأرقام يدوي من كارت الطالب.", "The browser blocked copying — copy the numbers manually from the student card."));
    }
  };
  // رسالة واتساب للمحددين (نقل من المنصة الأساسية: اكتب مرة → تخصص لكل طالب → إرسال يدوي)
  const [bulkMsgOpen, setBulkMsgOpen] = useState(false);
  const shownIds = useMemo(() => new Set(data?.students.map((s) => s.id) ?? []), [data]);
  // لو الفلتر اتغير واختار طلاب مش موجودين → نظّف
  useEffect(() => {
    if (selected.size === 0) return;
    const t = setTimeout(() => {
      setSelected((prev) => {
        const next = [...prev].filter((id) => shownIds.has(id));
        if (next.length === prev.size) return prev;
        return new Set(next);
      });
    }, 0);
    return () => clearTimeout(t);
  }, [shownIds, selected.size]);

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("الطلاب", "Students")}
        action={
          <div className="flex gap-2">
            {canAdd ? (
              <button
                onClick={() => setShowAdd(true)}
                data-tour="stu-add"
                className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow flex items-center gap-2 active:scale-[0.98]"
              >
                <UserPlus className="w-4.5 h-4.5" /> {t("إضافة طالب", "Add student")}
              </button>
            ) : null}
            {/* مراجعة 28/12 13:05: زرار أساسي واحد + الباقي في قائمة ⋯ —
                «إضافة دفعية» و«تحديد الكروت» بيزاحموا الإضافة اليومية */}
            <DropdownMenu dir="rtl">
              <DropdownMenuTrigger asChild>
                <button
                  title="خيارات إضافية"
                  aria-label="خيارات إضافية للطلاب"
                  className="bg-card border-border border font-extrabold rounded-xl px-3 py-2.5 active:scale-[0.98]"
                >
                  <MoreVertical className="w-4.5 h-4.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {canAdd && (
                  <DropdownMenuItem onClick={() => setShowBulk(true)} className="cursor-pointer">
                    <Layers className="w-4 h-4 me-1 nk-brand-text" />
                    <span>
                      إضافة دفعية
                      <span className="block text-[10px] font-bold text-muted-foreground">تاب واحدة سريعة: صف لكل طالب</span>
                    </span>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => setSelectMode((v) => !v)} className="cursor-pointer">
                  <CheckSquare className="w-4 h-4 me-1" />
                  {selectMode ? t("خروج من التحديد", "Exit selection") : t("تحديد الكروت", "Select cards")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />

      {/* مراجعة 28/12 13:05: بحث واحد + سطر فلاتر واحد (العدد + الحالة + المرحلة) —
          صف واحد على الكومبيوتر، ومفتاح «فلاتر» واحد على الموبايل */}
      <div className="flex items-center gap-2">
        <StudentSearchBar
          value={q}
          onChange={setQ}
          onPick={(s) => onOpenProfile(s.id)}
          placeholder={t("ابحث بالاسم أو الكود أو الموبايل، اختار من النتايج على طول...", "Search by name, code or mobile — pick straight from results...")}
          className="flex-1"
        />
        <button
          onClick={() => setFiltersOpen((v) => !v)}
          className={cn(
            "sm:hidden shrink-0 h-10 rounded-xl border px-3 text-xs font-extrabold flex items-center gap-1.5 transition",
            filtersOpen ? "nk-brand-bg text-white border-transparent" : "bg-card border-border text-muted-foreground",
          )}
          aria-expanded={filtersOpen}
        >
          <SlidersHorizontal className="w-4 h-4" /> فلاتر
        </button>
      </div>

      <div className={cn("flex flex-wrap items-center gap-1.5", filtersOpen ? "flex" : "hidden sm:flex")}>
        {/* سطر واحد: العدد + فلتر الحالة + فلتر المرحلة (الكومبيوتر) */}
        <span className="text-[11px] font-extrabold text-muted-foreground whitespace-nowrap">
          {data ? `${data.activeCount ?? "—"} ${t("نشط", "active")} · ${data.total} ${t("مسجل", "registered")}` : ""}
        </span>
        {[
          { id: "", label: t("الكل", "All") },
          { id: "ACTIVE", label: t("شغال", "Active") },
          { id: "PAUSED", label: t("متوقف", "Paused") },
          { id: "ARCHIVED", label: t("مؤرشف", "Archived") },
        ].map((f) => (
          <button
            key={f.id}
            onClick={() => setStatus(f.id)}
            className={cn(
              "shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition",
              status === f.id ? "nk-brand-bg text-white border-transparent" : "bg-card border-border text-muted-foreground"
            )}
          >
            {f.label}
          </button>
        ))}
        <span aria-hidden className="w-px h-6 bg-border mx-0.5 shrink-0 hidden sm:inline-block" />
        {(academics?.grades.length ?? 0) > 0 && (
          <>
            {(() => {
              const stages = [...new Set(academics!.grades.map((g) => g.stage).filter(Boolean))] as string[];
              if (stages.length < 2) return null;
              return (
                <>
                  <button
                    onClick={() => setStageFilter("")}
                    className={cn(
                      "shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition",
                      !stageFilter ? "nk-brand-grad text-white border-transparent" : "bg-card border-border text-muted-foreground"
                    )}
                  >
                    {t("كل السنوات", "All stages")}
                  </button>
                  {stages.map((s) => (
                    <button
                      key={s}
                      onClick={() => {
                        setStageFilter(s === stageFilter ? "" : s);
                        if (s !== stageFilter) {
                          const inStage = new Set(academics!.grades.filter((g) => g.stage === s).map((g) => g.id));
                          if (gradeId && !inStage.has(gradeId)) { setGradeId(""); setGroupId(""); }
                        }
                      }}
                      className={cn(
                        "shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition",
                        stageFilter === s ? "nk-brand-grad text-white border-transparent" : "bg-card border-border text-muted-foreground"
                      )}
                    >
                      {s}
                    </button>
                  ))}
                </>
              );
            })()}
            <button
              onClick={() => { setGradeId(""); setGroupId(""); }}
              className={cn(
                "shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition flex items-center gap-1.5",
                !gradeId ? "nk-brand-bg text-white border-transparent" : "bg-card border-border text-muted-foreground"
              )}
            >
              <GraduationCap className="w-3.5 h-3.5" /> {t("كل المراحل", "All grades")}
            </button>
            {academics!.grades.filter((g) => !stageFilter || g.stage === stageFilter).map((g) => (
              <button
                key={g.id}
                onClick={() => { setGradeId(g.id === gradeId ? "" : g.id); setGroupId(""); if (g.id !== gradeId && g.stage) setStageFilter(g.stage); }}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition",
                  gradeId === g.id ? "nk-brand-bg text-white border-transparent" : "bg-card border-border text-muted-foreground"
                )}
              >
                {g.name}
              </button>
            ))}
            {(academics?.groups.length ?? 0) > 0 && (
              <select
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="h-9 shrink-0 rounded-full border border-border bg-card px-3.5 text-xs font-bold text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-56"
              >
                <option value="">{t("كل المجموعات", "All groups")}</option>
                {academics!.groups.filter((g) => !gradeId || g.gradeId === gradeId).map((g) => (
                  <option key={g.id} value={g.id}>{g.subject}، {g.name}</option>
                ))}
              </select>
            )}
          </>
        )}
      </div>

      {loading && !data ? (
        <CardsSkeleton count={6} />
      ) : !canView ? (
        <div className="nk-card rounded-2xl">
          <EmptyState
            icon={<ShieldCheck className="w-8 h-8" />}
            title={t("عرض الطلاب مقفول لحسابك", "Student list is locked for your account")}
            hint={t("الحساب ده مش معاه صلاحية «عرض الطلاب»، كلّم المدير يوزّها من إدارة الموظفين.", "This account lacks the «view students» permission — ask the manager to grant it from staff management.")}
          />
        </div>
      ) : !data || data.students.length === 0 ? (
        <div className="nk-card rounded-2xl">
          <EmptyState
            icon={<Users className="w-8 h-8" />}
            title={t("مفيش طلاب بالمواصفات دي", "No students match")}
            hint={q ? `${t("مفيش نتيجة للبحث:", "No results for:")} "${q}"${t("، جرب الاسم الأول بس أو الكود.", " — try the first name or the code.")}` : t("ابدأ بإضافة أول طالب في السنتر.", "Start by adding the center's first student.")}
          />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.students.map((s) => {
            const isSel = selected.has(s.id);
            return (
              <div
                key={s.id}
                onClick={() => selectMode ? toggleSel(s.id) : onOpenProfile(s.id)}
                onPointerEnter={() => void prefetchApi(`/api/students/${s.id}`)}
                className={cn(
                  "nk-card rounded-2xl p-4 text-start transition flex flex-col gap-2.5 cursor-pointer relative",
                  selectMode && isSel ? "ring-2 ring-[var(--c-primary)] shadow-md" : "hover:shadow-md active:scale-[0.99]"
                )}
              >
                {selectMode && (
                  <span className={cn(
                    "absolute top-3 end-3 z-10 w-6 h-6 rounded-md border-2 grid place-items-center transition",
                    isSel ? "nk-brand-bg text-white border-transparent" : "bg-background border-border text-transparent"
                  )}>
                    {isSel ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-muted-foreground" />}
                  </span>
                )}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-10 h-10 rounded-xl nk-brand-bg-soft nk-brand-text grid place-items-center font-extrabold shrink-0">
                      {s.name.trim()[0]}
                    </span>
                    <div className="min-w-0">
                      <h3 className="font-extrabold text-sm truncate">{s.name}</h3>
                      <p className="text-xs text-muted-foreground font-semibold">
                        {t("كود", "Code")} <span className="nk-num">{s.code}</span>
                        {/* بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي جنب الداخلي */}
                        {s.externalCode ? <> · {t("خارجي", "Ext.")} <span className="nk-num">{s.externalCode}</span></> : ""}
                        {s.grade ? ` · ${s.grade}` : ""}
                      </p>
                    </div>
                  </div>
                  <span className={cn("text-[10px] font-bold rounded-full border px-2 py-0.5 shrink-0", STUDENT_STATUS[s.status]?.cls)}>{statusLabel(s.status)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <BalanceChip balance={s.balance} />
                  {s.phone && (
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground font-semibold">
                      <Phone className="w-3 h-3" /> <span className="nk-num" dir="ltr">{formatPhoneIntl(s.phone)}</span>
                    </span>
                  )}
                </div>
                {/* صف الأدوات: تحصيل (الأساسي) + تواصل زرار واحد بيفتح اختيار + بوابة الطالب زرار واحد
                    (مراجعة 28/12 13:05 — بدل «تواصل مباشر» بأربع أزرار وقسمين منفصلين) */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-between gap-2 border-t border-border/50 pt-2"
                >
                  <button
                    onClick={() => setWalletStudent(s)}
                    title={user.role === "MANAGER" ? "تحصيل من الطالب — كاش أو محفظة" : "تحصيل من الطالب — نقدي"}
                    className="nk-brand-bg text-white font-extrabold rounded-lg px-3.5 py-2 text-xs flex items-center gap-1.5 active:scale-[0.97] transition"
                  >
                    <Wallet className="w-3.5 h-3.5" /> تحصيل
                  </button>
                  <div className="flex items-center gap-1.5">
                    {(s.phone || s.parentPhone) && <ContactActions target={s} compact />}
                    {s.qrToken && (
                      <button
                        onClick={() => setQrStudent(s)}
                        title="بوابة الطالب — QR ولينك ونسخ"
                        aria-label="بوابة الطالب — فتح QR واللينك والنسخ"
                        className="h-9 rounded-lg border border-border bg-card px-2.5 grid place-items-center text-muted-foreground hover:nk-brand-text active:scale-95 transition"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                {s.subjects.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {s.subjects.slice(0, 3).map((sub, i) => (
                      <Chip key={i} className="bg-muted/70 border-border text-muted-foreground">{sub}</Chip>
                    ))}
                    {s.subjects.length > 3 && <Chip className="bg-muted/70 border-border text-muted-foreground">+{s.subjects.length - 3}</Chip>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ===== تحديد الكروت: شريط سفلي ===== */}
      {selectMode && data && data.students.length > 0 && (
        <div className="sticky bottom-3 z-30 mx-auto max-w-2xl">
          <div className="nk-glass rounded-2xl border border-border shadow-lg p-3 flex items-center gap-2">
            <button onClick={toggleAll} className="flex items-center gap-2 font-bold text-sm px-2.5 py-2 rounded-xl hover:bg-muted/50">
              {allSelected ? <CheckSquare className="w-4.5 h-4.5 nk-brand-text" /> : <Square className="w-4.5 h-4.5 text-muted-foreground" />}
              {allSelected ? t("إلغاء الكل", "Clear all") : t("الكل", "All")}
            </button>
            <span className="font-extrabold text-sm flex-1 text-center">
              {selected.size > 0 ? `${selected.size} ${t("طالب محدد", "students selected")}` : t("اختار الطلاب", "Select students")}
            </span>
            {user.role === "ADMIN" && (
              <button
                onClick={printSelected}
                disabled={selected.size === 0}
                className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow flex items-center gap-2 active:scale-[0.98] disabled:opacity-50"
              >
                <Printer className="w-4.5 h-4.5" /> {t("طباعة الكروت", "Print cards")}
              </button>
            )}
            <button
              onClick={copySelectedPhones}
              disabled={selected.size === 0}
              title={t("انسخ أرقام المحددين للواتساب/البرودكاست، الإرسال بإيدك انت", "Copy selected numbers for WhatsApp/broadcast — you send them yourself")}
              className="rounded-xl px-4 py-2.5 font-extrabold text-sm border border-[color-mix(in_srgb,var(--c-primary)_35%,white)] dark:border-[color-mix(in_srgb,var(--c-primary)_57%,var(--dark-mix-base))] bg-card nk-brand-text flex items-center gap-2 active:scale-[0.98] disabled:opacity-50"
            >
              <MessageSquareText className="w-4.5 h-4.5" /> {t("نسخ الأرقام", "Copy numbers")}
            </button>
            <button
              onClick={() => { if (selected.size === 0) { toast.error("اختار طالب على الأقل."); return; } setBulkMsgOpen(true); }}
              disabled={selected.size === 0}
              title={t("اكتب الرسالة مرة واحدة، بتتخصص باسم كل طالب", "Write the message once — it personalises with each student's name")}
              className="rounded-xl px-4 py-2.5 font-extrabold text-sm border border-[color-mix(in_srgb,var(--c-primary)_35%,white)] dark:border-[color-mix(in_srgb,var(--c-primary)_57%,var(--dark-mix-base))] bg-card nk-brand-text flex items-center gap-2 active:scale-[0.98] disabled:opacity-50"
            >
              <MessageCircle className="w-4.5 h-4.5" /> {t("رسالة", "Message")}
            </button>
            <button onClick={exitSelect} className="rounded-xl border border-border bg-card p-2.5 text-muted-foreground hover:bg-muted/50" title={t("إلغاء", "Cancel")}>
              <XCircle className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}

      <BulkMessageDialog
        open={bulkMsgOpen}
        onClose={() => setBulkMsgOpen(false)}
        rows={rows.filter((s) => selected.has(s.id)).map((s) => ({
          id: s.id, name: s.name, code: s.code, phone: s.phone ?? s.parentPhone,
        }))}
        centerName={user.center?.name ?? ""}
      />

      <StudentCardPrint open={!!cardIds} onClose={() => setCardIds(null)} studentIds={cardIds ?? []} center={user.center} />

      {/* مودال بوابة الطالب من كارت القايمة */}
      {qrStudent && (
        <StudentQrLinkModal
          open
          onOpenChange={(v) => { if (!v) setQrStudent(null); }}
          student={{
            name: qrStudent.name, code: qrStudent.code,
            phone: qrStudent.phone, parentPhone: qrStudent.parentPhone,
            qrToken: qrStudent.qrToken ?? "",
          }}
          centerName={user.center?.name ?? ""}
        />
      )}

      {/* تحصيل من كارت القايمة (بند ١٣:٠٥) — بنود المالك 28/12 بند ٥:
          المحفظة للمدير بس، ولغير المدير تحصيل نقدي مباشر من /api/payments (مش المحفظة) */}
      {walletStudent && (
        user.role === "MANAGER" ? (
          <WalletDialog
            open
            onOpenChange={(v) => { if (!v) setWalletStudent(null); }}
            studentId={walletStudent.id}
            studentName={walletStudent.name}
            canSettle={userCan(user, "ADJUST_BALANCE")}
            canAdd
            onBalanceChanged={() => setReloadKey((k) => k + 1)}
            // بند ٦: «كل العمليات» — بفتح كشف حساب الطالب من البانل مباشرة
            onViewAll={() => { setWalletStudent(null); onOpenProfile(walletStudent.id); }}
          />
        ) : (
          <CashCollectDialog
            studentId={walletStudent.id}
            studentName={walletStudent.name}
            onClose={() => setWalletStudent(null)}
            onSaved={() => { setWalletStudent(null); setReloadKey((k) => k + 1); }}
          />
        )
      )}

      <StudentFormDialog
        open={showAdd}
        onClose={() => { setShowAdd(false); onOpenNewConsumed(); }}
        onCreated={(s) => {
          setReloadKey((k) => k + 1);
          toast.success(`${t("تم تسجيل", "Registered")} ${s.name}${t("، كود", ", code")} ${s.code} · ${t("لينك البورتال جاهز تحت 👇", "portal link ready below 👇")}`);
        }}
        onOpenProfile={(id) => { setShowAdd(false); onOpenNewConsumed(); onOpenProfile(id); }}
        user={user}
      />

      <BulkAddDialog
        open={showBulk}
        centerName={user.center?.name ?? null}
        onClose={() => setShowBulk(false)}
        onSaved={(count) => {
          setShowBulk(false);
          setReloadKey((k) => k + 1);
          toast.success(`${t("تم تسجيل", "Registered")} ${count} ${t("طالب في دفعة واحدة، اطبع كروتهم من وضع التحديد.", "students in one batch — print their cards from selection mode.")}`);
        }}
      />
    </div>
  );
}

// =====================================================================

/** بنود المالك 28/12 بند ٥: تحصيل نقدي مباشر لغير المدير — بيمشي على /api/payments
    (نفس مسار الاستقبال العادي) ومش بيلمس شاشة المحفظة المقفولة عليه */
function CashCollectDialog({ studentId, studentName, onClose, onSaved }: {
  studentId: string; studentName: string; onClose: () => void; onSaved: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"CASH" | "VODAFONE" | "INSTAPAY">("CASH");
  const [busy, setBusy] = useState(false);
  const amt = parseFloat(amount) || 0;
  async function save() {
    if (busy || !(amt > 0)) return;
    setBusy(true);
    try {
      const res = await api<{ receipt: { number: string | number } | null; balance: number }>("/api/payments", {
        method: "POST",
        body: { studentId, amount: amt, method, type: "PAYMENT", idemKey: `cash-collect:${studentId}:${Date.now()}` },
      });
      toast.success(`اتحصّل ${amt.toLocaleString("en-EG")} ج من ${studentName}${res.receipt ? ` — إيصال #${res.receipt.number}` : ""}`);
      window.dispatchEvent(new CustomEvent("nk-payments-changed"));
      onSaved();
    } catch { /* toast */ } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm" dir="rtl">
        <DialogHeader>
          <DialogTitle>تحصيل من {studentName}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <input dir="ltr" inputMode="decimal" className="w-full h-12 rounded-xl border-2 border-input bg-card px-3.5 text-center font-extrabold nk-num"
            placeholder="المبلغ بالجنيه" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} autoFocus />
          <div className="flex gap-1.5">
            {(["CASH", "VODAFONE", "INSTAPAY"] as const).map((m) => (
              <button key={m} onClick={() => setMethod(m)}
                className={cn("flex-1 rounded-lg px-2 py-2.5 text-xs font-extrabold transition", method === m ? "nk-brand-bg text-white" : "border border-border hover:bg-muted")}>
                {m === "CASH" ? "كاش" : m === "VODAFONE" ? "فودافون" : "انستاباي"}
              </button>
            ))}
          </div>
          <button onClick={save} disabled={busy || !(amt > 0)}
            className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 disabled:opacity-50 flex items-center justify-center gap-2">
            {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <Banknote className="w-4.5 h-4.5" />}
            سجّل التحصيل {amt > 0 ? `(${amt.toLocaleString("en-EG")} ج)` : ""}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type Academics = {
  grades: { id: string; name: string; stage?: string | null }[];
  subjects: { id: string; name: string }[];
  groups: { id: string; name: string; subject: string; subjectId: string; grade: string; gradeId: string; teacher: string | null; price: number; teacherPercent: number }[];
  // بند ٢ (المالك 28/12): مصفوفة المواد لكل صف — المواد = مواد الصف المختار بس
  subjectGrades?: { gradeId: string; subjectId: string; isOffered: boolean }[];
};

export function useAcademics() {
  const [data, setData] = useState<Academics | null>(null);
  useEffect(() => {
    api<Academics>("/api/academics").then(setData).catch(() => {});
  }, []);
  return data;
}

export function StudentFormDialog({ open, onClose, onCreated, onOpenProfile, user }: {
  open: boolean; onClose: () => void;
  /** بينادي أول ما الطالب يتسجل، القائمة بتتحدث في الخلفية والدايلوج يفضل مفتوح على شاشة النجاح */
  onCreated: (s: { id: string; code: string; name: string }) => void;
  onOpenProfile: (id: string) => void;
  user: SessionUser;
}) {
  useLang();
  const academics = useAcademics();
  const [step, setStep] = useState<"form" | "done">("form");
  const [saved, setSaved] = useState<{ id: string; code: string; name: string; qrToken: string; phone: string; parentPhone: string } | null>(null);
  const [form, setForm] = useState({
    name: "", phone: "", parentName: "", parentPhone: "", gradeId: "",
    school: "", groupIds: [] as string[], status: "ACTIVE", notes: "",
    subjects: [] as string[],
    // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي — مدير بس، اختياري
    externalCode: "",
  });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrBusy, setQrBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  // §5 دفع كاش تلقائي عند التسجيل + فتحة محفظة الطالب
  const [autoPaid, setAutoPaid] = useState<{ pi: number; receipt: string | null } | null>(null);
  const [walletOpen, setWalletOpen] = useState(false);
  // فكرة الريبو المرجعي: المجموعة هي المرجع لمرحلة الطالب + تحذير لما المرحلة تغيّر وتبیل مجموعات
  const [gradeInherited, setGradeInherited] = useState(false);
  // بند ٢ (المالك 28/12): المرحلة تتحدد من الصف تلقائي — متسألنيش عنها تاني.
  // قايمة الصفوف بتتقسم بـoptgroup لكل مرحلة عشان تفضل مرتبة وسهلة من غير سؤال زيادة.
  const formStageList = [...new Set((academics?.grades ?? []).map((g) => g.stage).filter(Boolean))] as string[];
  const [droppedGroups, setDroppedGroups] = useState(0);
  const firstErrorRef = useRef<HTMLDivElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  // هل المستخدم عدّل اسم ولي الأمر بإيده؟ (لولا بنستنتجه من اسم الطالب)
  const parentTouched = useRef(false);

  // فتح الفورم = فورم نضيف + تركيز على اسم الطالب على طول (فكرة الريبو المرجعي)
  useEffect(() => {
    if (open) {
      setErrors({}); setStep("form"); setSaved(null); setQrDataUrl(null); setCopied(false);
      setGradeInherited(false); setDroppedGroups(0); setGroupSearch("");
      setAutoPaid(null); setWalletOpen(false);
      setForm({ name: "", phone: "", parentName: "", parentPhone: "", gradeId: "", school: "", groupIds: [], status: "ACTIVE", notes: "", subjects: [], externalCode: "" });
      parentTouched.current = false;
      setTimeout(() => nameRef.current?.focus(), 150);
    }
  }, [open]);

  // المرحلة الافتراضية أول ما المراحل توصل، توفير خطوة (فلسفة «السريعة») من غير ما نمسح اختيار المستخدم
  useEffect(() => {
    if (open) setForm((f) => ({ ...f, gradeId: f.gradeId || defaultGradeId(academics) }));
  }, [open, academics]);

  const gradeGroups = useMemo(
    () => academics?.groups.filter((g) => !form.gradeId || g.gradeId === form.gradeId) ?? [],
    [academics, form.gradeId]
  );
  // بحث جوّه اختيار المجموعات (طلب المالك 2026-11-30 — سنترات بـ50+ مجموعة)
  const [groupSearch, setGroupSearch] = useState("");
  const groupSearchN = groupSearch.trim().toLowerCase();
  const visibleGroups = groupSearchN
    ? gradeGroups.filter((g) => `${g.subject} ${g.name} ${g.teacher ?? ""}`.toLowerCase().includes(groupSearchN))
    : gradeGroups;

  function set(k: keyof typeof form, v: unknown) {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: "" }));
  }

  // فكرة الريبو المرجعي: اختيار مجموعة والمرحلة فاضية → المرحلة بتتورّث من المجموعة
  // (المجموعة هي المرجع)، والإضافة تتم من غير مرحلة غلط خالص.
  function toggleGroup(id: string) {
    const g = academics?.groups.find((x) => x.id === id);
    if (!g) return;
    const checked = form.groupIds.includes(id);
    if (!checked && !form.gradeId && g.gradeId) {
      setForm((f) => ({ ...f, gradeId: g.gradeId, groupIds: [...f.groupIds, id] }));
      setGradeInherited(true);
      setDroppedGroups(0);
      setErrors((e) => ({ ...e, gradeId: "" }));
      return;
    }
    set("groupIds", checked ? form.groupIds.filter((x) => x !== id) : [...form.groupIds, id]);
  }

  // فكرة الريبو المرجعي: تغيير المرحلة بيفصل المجموعات غير المتوافقة قبل الحفظ، مع تحذير واضح
  function changeGrade(v: string) {
    setGradeInherited(false);
    const compatible = new Set((academics?.groups ?? []).filter((g) => !v || g.gradeId === v).map((g) => g.id));
    const kept = form.groupIds.filter((id) => compatible.has(id));
    setDroppedGroups(form.groupIds.length - kept.length);
    // بند ٢ (المالك 28/12): المواد = مواد الصف المختار بس — تغيير الصف بيشيل مواد صف تاني
    const allowedIds = new Set((academics?.subjectGrades ?? []).filter((r) => r.gradeId === v && r.isOffered).map((r) => r.subjectId));
    const keptSubjects = allowedIds.size === 0
      ? form.subjects // صف من غير مصفوفة (سنتر قديم) — كل المواد متاحة
      : form.subjects.filter((n) => (academics?.subjects ?? []).some((s) => s.id && allowedIds.has(s.id) && s.name === n));
    setForm((f) => ({ ...f, gradeId: v, groupIds: kept, subjects: keptSubjects }));
    setErrors((e) => ({ ...e, gradeId: "" }));
  }

  // بند ٢: قايمة المواد المعروضة للطالب = مواد الصف المختار بس (من مصفوفة المنهج)
  const gradeSubjectIds = new Set((academics?.subjectGrades ?? []).filter((r) => r.gradeId === form.gradeId && r.isOffered).map((r) => r.subjectId));
  const formSubjects = gradeSubjectIds.size > 0
    ? (academics?.subjects ?? []).filter((s) => gradeSubjectIds.has(s.id))
    : (academics?.subjects ?? []);

  async function save(next = false) {
    const errs: Record<string, string> = {};
    const name = form.name.trim();
    if (!name) errs.name = t("اكتب اسم الطالب.", "Enter the student's name.");
    else if (name.replace(/\s/g, "").length < 6) errs.name = t("الاسم قصير، اكتب الاسم كامل (3 أسماء زي: أحمد محمد علي).", "Name too short — write the full name (3 names, e.g. Ahmed Mohamed Ali).");
    const phone = normalizeDigits(form.phone);
    if (!phone) errs.phone = t("اكتب موبايل الطالب.", "Enter the student's mobile.");
    else if (!/^01[0125]\d{8}$/.test(phone)) errs.phone = t("الموبايل لازم 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015.", "Mobile must be 11 digits starting with 010, 011, 012 or 015.");
    if (!form.parentName.trim()) errs.parentName = t("اكتب اسم ولي الأمر.", "Enter the guardian's name.");
    const pphone = normalizeDigits(form.parentPhone);
    if (!pphone) errs.parentPhone = t("اكتب موبايل ولي الأمر.", "Enter the guardian's mobile.");
    else if (!/^01[0125]\d{8}$/.test(pphone)) errs.parentPhone = t("موبايل ولي الأمر لازم 11 رقم ويبدأ بـ 010/011/012/015.", "Guardian mobile must be 11 digits starting with 010/011/012/015.");
    if (!form.gradeId) errs.gradeId = t("اختار مرحلة الطالب.", "Pick the student's grade.");

    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error(t("في بيانات ناقصة أو غلط، بص على اللي بالأحمر.", "Some fields are missing or wrong — check the red ones."));
      firstErrorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    setBusy(true);
    try {
      // بنود المالك 28/12 (الجزء التاني بند ١-٢): مفيش حساب فلوس في الواجهة —
      // السيرفر هو اللي بيحسب ويكتب، والشاشة بتعرض الأرقام اللي رجعت منه
      const res = await api<{ student: { id: string; code: string; externalCode?: string | null; name: string; qrToken: string }; warnings?: string[]; totals?: { due: number; paidNowPi: number } }>("/api/students", {
        method: "POST",
        // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي بيتخزن في عمود منفصل —
        // الكود الداخلي بيتولد أوتوماتيك زي ما هو، ومفيش تعديل عليه من الفورم
        body: { ...form, phone, parentPhone: pphone, paidNow: 0, externalCode: form.externalCode.trim() || undefined },
      });
      // Smart detection: تكرار رقم → تحذير فوري للموظف قبل ما يقفل الشاشة
      for (const w of res.warnings ?? []) toast.warning(w, { duration: 9000 });
      const s = {
        id: res.student.id, code: res.student.code, name: res.student.name,
        qrToken: res.student.qrToken, phone, parentPhone: pphone,
      };
      setSaved(s);
      setStep("done");
      onCreated(s);
      setAutoPaid(null);
      // «حفظ وتسجيل تالي» (طلب المالك 2026-11-30): المرحلة والمجموعات (والمدرسة) تبقى زي ما هي،
      // الاسم والموبايلات بس بتتظبط للطالب الجديد — تسجيل ورقة كاملة بيبقى ضغطة واحدة
      if (next) {
        setForm((f) => ({ ...f, name: "", phone: "", parentName: "", parentPhone: "" }));
        parentTouched.current = false;
        setErrors({}); setSaved(null); setQrDataUrl(null); setCopied(false);
        setGradeInherited(false); setDroppedGroups(0);
        setStep("form");
        toast.success(`${t("اتسجّل", "Saved")} ${s.name} — ${t("كود", "code")} ${s.code}${t("، جاهز للتالي", ", ready for the next")}`);
        setTimeout(() => nameRef.current?.focus(), 100);
      }
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  // «إضافة طالب تاني»، فورم نضيف من غير ما نقفل الدايلوج
  function addAnother() {
    setForm({ name: "", phone: "", parentName: "", parentPhone: "", gradeId: defaultGradeId(academics), school: "", groupIds: [], status: "ACTIVE", notes: "", subjects: [], externalCode: "" });
    parentTouched.current = false;
    setErrors({}); setSaved(null); setQrDataUrl(null); setCopied(false);
    setAutoPaid(null); setWalletOpen(false);
    setGradeInherited(false); setDroppedGroups(0);
    setStep("form");
    setTimeout(() => nameRef.current?.focus(), 100);
  }

  // ===== شاشة النجاح، لينك البورتال + الرسالة (نفس صياغة StudentQrLinkModal) =====
  const portalLink = typeof window !== "undefined" && saved?.qrToken
    ? `${window.location.origin}/portal?qr=${saved.qrToken}`
    : "";

  useEffect(() => {
    if (step !== "done" || !portalLink) { setQrDataUrl(null); return; }
    let cancelled = false;
    setQrBusy(true);
    import("qrcode")
      .then((QR) => QR.toDataURL(portalLink, {
        width: 560,
        margin: 4, // هامش واسع، السكرين شوت يتقري من أي كاميرا (نفس إصلاح الريبو المرجعي)
        errorCorrectionLevel: "M",
        color: { dark: "#0f172a", light: "#ffffff" },
      }))
      .then((url) => { if (!cancelled) setQrDataUrl(url); })
      .catch(() => { if (!cancelled) setQrDataUrl(null); })
      .finally(() => { if (!cancelled) setQrBusy(false); });
    return () => { cancelled = true; };
  }, [step, portalLink]);

  async function copyLink(silent = false) {
    if (!portalLink) return;
    try {
      await navigator.clipboard.writeText(portalLink);
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = portalLink;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        if (!silent) toast.error(t("انسخ اللينك يدويًا من الصندوق", "Copy the link manually from the box"));
        return;
      }
    }
    setCopied(true);
    if (!silent) toast.success(t("لينك الطالب اتنسخ، ابعتله في أي مكان", "Student link copied — send it anywhere"));
    setTimeout(() => setCopied(false), 2500);
  }

  function sendWhatsApp() {
    if (!portalLink || !saved || sending) return;
    const firstName = saved.name.trim().split(/\s+/)[0] ?? saved.name;
    const msg = [
      `${t("أهلًا", "Hello")} ${firstName},`,
      `${t("ده لينك بورتالك في", "Here is your portal link at")} ${user.center?.name || t("السنتر", "the center")}${t("، بيفتح من غير تسجيل دخول:", " — it opens without signing in:")}`,
      portalLink,
      t("احتفظ باللينك ده، رصيدك وجدولك كلهم فيه في أي وقت.", "Keep this link — your balance and schedule are always in it."),
    ].join("\n");
    const target = saved.phone || saved.parentPhone || "";
    setSending(true);
    try {
      const ok = target
        ? openWhatsAppHandoff(buildWaUrl(target, msg))
        : openWhatsAppHandoff(`https://wa.me/?text=${encodeURIComponent(msg)}`);
      if (!ok) {
        void copyLink(true);
        toast.info(t("واتساب اتقفل من المتصفح، نسخنا اللينك، الصقه في الشات", "WhatsApp was blocked by the browser — we copied the link, paste it in the chat"));
      }
    } finally { setSending(false); }
  }

  function downloadQr() {
    if (!qrDataUrl || !saved) return;
    const a = document.createElement("a");
    a.href = qrDataUrl;
    a.download = `QR-portal-${saved.name.replace(/[\\/:*?"<>|\s]+/g, "_")}.png`;
    a.click();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto nk-scroll">
        {step === "form" ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2"><UserPlus className="w-5 h-5 nk-brand-text" /> {t("إضافة طالب جديد", "Add a new student")}</DialogTitle>
            </DialogHeader>

            {!academics ? <Loading label={t("جاري تحميل المراحل والمجموعات...", "Loading grades and groups...")} /> : (
              <div className="space-y-3.5">
                <Field label={t("اسم الطالب بالكامل", "Student full name")} required error={errors.name} ref={errors.name ? firstErrorRef : undefined}>
                  <input
                    ref={nameRef}
                    className={inputCls(!!errors.name)}
                    value={form.name}
                    onChange={(e) => {
                      const v = e.target.value;
                      // استنتاج اسم ولي الأمر (أول اسم بعد اسم الطالب) ما دام المستخدم ما كتبش اسم بإيده
                      if (!parentTouched.current) {
                        const parts = v.trim().split(/\s+/).filter(Boolean);
                        const dad = parts.length >= 2 ? parts[1] : "";
                        setForm((f) => ({ ...f, name: v, parentName: dad }));
                      } else {
                        setForm((f) => ({ ...f, name: v }));
                      }
                      setErrors((e) => ({ ...e, name: "" }));
                    }}
                    placeholder={t("أحمد محمد عبد العزيز", "Ahmed Mohamed Abdelaziz")}
                  />
                </Field>

                <div className="grid grid-cols-2 gap-3">
                  <Field label={t("موبايل الطالب", "Student mobile")} required error={errors.phone} ref={errors.phone ? firstErrorRef : undefined}>
                    <>
                      <SmartPhoneInput value={form.phone} hasError={!!errors.phone} onChange={(v) => set("phone", v)} />
                      <WaHint phone={form.phone} error={!!errors.phone} />
                    </>
                  </Field>
                  <Field
                    label={t("اسم ولي الأمر", "Guardian name")}
                    required
                    error={errors.parentName}
                    ref={errors.parentName ? firstErrorRef : undefined}
                    hint={!parentTouched.current && form.parentName ? t("استنتجناه من اسم الطالب، عدّله لو مختلف", "Inferred from the student's name — edit it if different") : undefined}
                  >
                    <input
                      className={inputCls(!!errors.parentName)}
                      value={form.parentName}
                      onChange={(e) => {
                        const v = e.target.value;
                        // مسح الاسم بيفضّل الاستنتاج التاني تلقائيًا، لو كتب الاسم بإيده بنسيب تعديله
                        parentTouched.current = v.trim().length > 0;
                        set("parentName", v);
                      }}
                      placeholder={t("محمد عبد العزيز", "Mohamed Abdelaziz")}
                    />
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <Field label={t("موبايل ولي الأمر", "Guardian mobile")} required error={errors.parentPhone} ref={errors.parentPhone ? firstErrorRef : undefined}>
                    <>
                      <SmartPhoneInput value={form.parentPhone} hasError={!!errors.parentPhone} onChange={(v) => set("parentPhone", v)} />
                      <WaHint phone={form.parentPhone} error={!!errors.parentPhone} />
                    </>
                  </Field>
                  {/* بند ٢ (المالك 28/12): سؤال واحد بس — الصف. المرحلة واضحة من اسمه وتتقسم بـoptgroup */}
                  <Field label={t("المرحلة الدراسية", "Grade")} required error={errors.gradeId} ref={errors.gradeId ? firstErrorRef : undefined}>
                    <select className={inputCls(!!errors.gradeId)} value={form.gradeId} onChange={(e) => changeGrade(e.target.value)}>
                      <option value="">{t("اختار المرحلة...", "Pick a grade...")}</option>
                      {formStageList.map((st) => (
                        <optgroup key={st} label={st}>
                          {academics.grades.filter((g) => g.stage === st).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                        </optgroup>
                      ))}
                      {academics.grades.filter((g) => !g.stage).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                  </Field>
                </div>

                {gradeInherited && (
                  <p className="text-[11px] font-bold rounded-xl px-3 py-2 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300 flex items-start gap-1.5">
                    <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    {t("المرحلة اتحددت أوتوماتيك من المجموعة، المجموعة هي المرجع (فكرة الريبو المرجعي). عدّلها لو محتاج.", "The grade was set automatically from the group — the group is the reference. Edit it if needed.")}
                  </p>
                )}
                {droppedGroups > 0 && (
                  <p className="text-[11px] font-bold rounded-xl px-3 py-2 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300 flex items-start gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    {droppedGroups} {t("مجموعة من اللي اخترتهم لا ينتموا للمرحلة الجديدة، فاترفضوا تلقائيًا عشان مرحلة الطالب تفضل سليمة.", "selected group(s) don't belong to the new grade and were dropped automatically to keep the student's grade clean.")}
                  </p>
                )}

                <Field label={t("المدرسة (اختياري)", "School (optional)")}>
                  <input className={inputCls(false)} value={form.school} onChange={(e) => set("school", e.target.value)} placeholder={t("مدرسة السلام الثانوية", "Al-Salam Secondary School")} />
                </Field>

                {/* بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي — المدير بس.
                    الكود الداخلي بيتولد أوتوماتيك وبيفضل زي ما هو، وده الكود اللي الطالب جاي بيه من سنتر تاني أو من الورق */}
                {user.role === "MANAGER" && (
                  <Field
                    label={t("كود خارجي (اختياري — للمدير)", "External code (optional — manager only)")}
                    hint={t("الكود اللي الطالب جاي بيه من سنتر تاني أو من الورق — الكود الداخلي بيتولد أوتوماتيك ومبيتغيرش", "The code from the student's previous center or paperwork — the internal code is auto-generated and never changes")}
                  >
                    <input
                      className={inputCls(false)}
                      value={form.externalCode}
                      onChange={(e) => set("externalCode", e.target.value)}
                      placeholder={t("مثال: 2024-078", "e.g. 2024-078")}
                      dir="ltr"
                    />
                  </Field>
                )}

                {/* §1: مواد الطالب — مواد الصف المختار بس (بند ٢، المالك 28/12) */}
                {formSubjects.length > 0 && (
                  <Field
                    label={t("مواد الطالب (اختياري)", "Student subjects (optional)")}
                    hint={gradeSubjectIds.size > 0 ? t("مواد الصف ده بس — من مصفوفة المنهج", "Only this grade's subjects — from the curriculum matrix") : t("اختار المواد اللي الطالب عايز يسجلها", "Pick the subjects the student wants")}
                  >
                    <div className="flex flex-wrap gap-1.5">
                      {formSubjects.map((sub) => {
                        const on = form.subjects.includes(sub.name);
                        return (
                          <button key={sub.id} type="button"
                            onClick={() => set("subjects", on ? form.subjects.filter((x) => x !== sub.name) : [...form.subjects, sub.name])}
                            className={cn(
                              "rounded-full px-3 py-1.5 text-xs font-extrabold transition border",
                              on ? "nk-brand-bg text-white border-transparent" : "border-border hover:bg-muted",
                            )}>
                            {sub.name}
                          </button>
                        );
                      })}
                    </div>
                  </Field>
                )}

                <Field
                  label={t("المجموعات والمواد", "Groups & subjects")}
                  hint={form.gradeId ? t("اختار المجموعات اللي الطالب هيحضرها، ممكن أكتر من واحدة", "Pick the groups this student attends — more than one is fine") : t("اختار المرحلة الأول عشان تشوف المجموعات المتوافقة، أو اختار أي مجموعة وهنحدد مرحلتها تلقائي", "Pick a grade first to see compatible groups — or pick any group and we set the grade automatically")}
                >
                  {gradeGroups.length === 0 ? (
                    <p className="text-xs text-muted-foreground font-semibold bg-muted/50 rounded-xl px-3 py-2.5">{t("مفيش مجموعات للمرحلة دي، تسجل الطالب وتضيفه لمجموعة بعدين.", "No groups for this grade — register the student and add them to a group later.")}</p>
                  ) : (
                    <div className="space-y-2">
                      {gradeGroups.length > 8 && (
                        <input
                          dir="rtl"
                          className={cn(inputCls(false), "h-10 text-sm")}
                          value={groupSearch}
                          onChange={(e) => setGroupSearch(e.target.value)}
                          placeholder={t("ابحث في المجموعات: مادة، اسم مجموعة، أو مدرس...", "Search groups: subject, group name, or teacher...")}
                          aria-label={t("بحث في المجموعات", "Search groups")}
                        />
                      )}
                      {visibleGroups.length === 0 ? (
                        <p className="text-xs text-muted-foreground font-semibold bg-muted/50 rounded-xl px-3 py-2.5">{t("مفيش مجموعة مطابقة للبحث", "No group matches")} «{groupSearch.trim()}».</p>
                      ) : (
                        <div className="grid sm:grid-cols-2 gap-2">
                          {visibleGroups.map((g) => {
                        const checked = form.groupIds.includes(g.id);
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => toggleGroup(g.id)}
                            className={cn(
                              "rounded-xl border-2 p-3 text-start transition",
                              checked ? "border-transparent nk-brand-bg-soft ring-2 ring-[var(--c-primary)]" : "border-border bg-card hover:border-muted-foreground/30"
                            )}
                          >
                            <span className="flex items-center justify-between gap-2">
                              <span className="font-extrabold text-sm flex items-center gap-1.5"><BookOpen className="w-4 h-4 nk-brand-text" /> {g.subject}، {g.name}</span>
                              {checked && <span className="nk-brand-bg text-white w-5 h-5 rounded-full grid place-items-center text-xs shrink-0">✓</span>}
                            </span>
                            <span className="block text-[11px] text-muted-foreground font-bold mt-1">
                              {g.teacher ?? t("بدون مدرس", "No teacher")}{t("، الحصة", ", session")} {fmt(g.price)} {t("ج", "EGP")}{t("، للمدرس", ", teacher")} {g.teacherPercent}%
                            </span>
                          </button>
                        );
                      })}
                        </div>
                      )}
                    </div>
                  )}
                </Field>

                <Field label={t("ملاحظات (اختياري)", "Notes (optional)")}>
                  <textarea className={cn(inputCls(false), "min-h-[64px] resize-none")} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder={t("أي ملاحظة عن الطالب...", "Any note about the student...")} />
                </Field>

                <div className="flex gap-2 pt-1">
                  <button onClick={() => save()} disabled={busy}
                    className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 shadow active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2">
                    {busy && <Loader2 className="w-4.5 h-4.5 animate-spin" />}
                    {t("حفظ الطالب", "Save student")}
                  </button>
                  <button onClick={() => save(true)} disabled={busy} title={t("نفس المرحلة والمجموعات، الاسم والموبايلات بس للطالب الجديد", "Same grade and groups — only the name and mobiles change for the next student")}
                    className="rounded-xl border-2 border-[color:var(--c-primary)]/40 bg-card font-extrabold text-sm px-4 active:scale-[0.99] disabled:opacity-60 flex items-center gap-1.5 hover:border-[color:var(--c-primary)]/70 transition">
                    <RotateCcw className="w-4 h-4 nk-brand-text" />
                    {t("حفظ وتسجيل تالي", "Save & add next")}
                  </button>
                  <button onClick={onClose} disabled={busy} className="rounded-xl border border-border bg-card font-bold px-5">{t("إلغاء", "Cancel")}</button>
                </div>
                <p className="text-[11px] text-muted-foreground font-semibold text-center">
                  {t("الكود (5 أرقام) بيتولد أوتوماتيك، وبعد الحفظ لينك البورتال و QR بيبقوا جاهزين بضغطة", "The 5-digit code is generated automatically — after saving, the portal link and QR are one tap away")}
                </p>
              </div>
            )}
          </>
        ) : saved ? (
          /* ============================================================
             شاشة النجاح (فكرة الريبو المرجعي: نتيجة بعد الحفظ) مدموجة مع
             ميزة «الـ QR يبقى بضغطة» (طلب المالك)، كل حاجة في شاشة واحدة
             ============================================================ */
          <div className="space-y-4">
            <div className="text-center space-y-1 pt-1">
              <span className="inline-grid place-items-center w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
                <PartyPopper className="w-7 h-7" />
              </span>
              <h3 className="font-black text-base m-0">{t("اتسجّل", "Saved")} {saved.name.split(/\s+/)[0]} {t("بنجاح!", "successfully!")}</h3>
              <p className="text-xs text-muted-foreground font-bold m-0">
                {t("كود", "Code")} <span className="nk-num">{saved.code}</span> · {t("لينك البورتال والـ QR جاهزين دلوقتي، ابعتهم في أي وقت", "portal link and QR are ready now — send them anytime")}
              </p>
            </div>

            {/* §5 الدفعة الكاش التلقائية + زرار محفظة الطالب (شحن يدوي / صرف تمن الحصة الجاهز) */}
            {autoPaid && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-900 px-3 py-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-300 flex-1 min-w-0">
                  {t("اتسجل دفع كاش تلقائي", "Auto cash payment recorded")}{" "}
                  <span className="nk-num">{fmt(autoPaid.pi)}</span> {t("ج", "EGP")}
                  {autoPaid.receipt ? <> — {t("إيصال", "receipt")} <span className="nk-num">#{autoPaid.receipt}</span></> : null}
                </p>
                <button onClick={() => setWalletOpen(true)} title={t("محفظة الطالب — شحن بمبلغ يدوي أو صرف تمن الحصة", "Student wallet — manual deposit or ready session-price withdrawal")}
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-extrabold hover:bg-muted transition">
                  <Wallet className="w-3.5 h-3.5" /> {t("المحفظة", "Wallet")}
                </button>
              </div>
            )}

            {/* QR، بيشفّر لينك البورتال الكامل (نفس StudentQrLinkModal) */}
            <div className="rounded-2xl border border-border bg-card p-3 grid place-items-center">
              {qrBusy ? (
                <div className="h-52 grid place-items-center text-muted-foreground">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
              ) : qrDataUrl ? (
                <img src={qrDataUrl} alt={`Portal QR, ${saved.name}`} className="w-52 h-52 rounded-xl" />
              ) : (
                <div className="h-52 grid place-items-center text-muted-foreground">
                  <QrCode className="w-10 h-10" />
                </div>
              )}
              <p className="text-[10px] font-bold text-muted-foreground mt-2">
                {t("الطالب أو ولي الأمر يمسح الكود بكاميرا الموبايل، البورتال بيفتح مسجّل على طول", "The student or guardian scans the code with a phone camera — the portal opens signed-in")}
              </p>
            </div>

            {/* اللينك */}
            <div className="flex items-center gap-2 rounded-xl border border-input bg-muted/40 px-3 py-2">
              <input
                readOnly
                value={portalLink}
                dir="ltr"
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 bg-transparent text-[11px] font-bold nk-num outline-none min-w-0"
              />
              <button
                onClick={() => copyLink()}
                aria-label={t("نسخ اللينك", "Copy link")}
                className="shrink-0 w-9 h-9 rounded-lg nk-brand-bg text-white grid place-items-center active:scale-95 transition"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={sendWhatsApp}
                disabled={sending}
                className="h-11 rounded-xl bg-[var(--whatsapp)] text-white font-extrabold text-xs flex flex-col items-center justify-center gap-0.5 active:scale-[0.98] transition disabled:opacity-50"
              >
                <MessageCircle className="w-4 h-4" /> {t("ابعت واتساب", "Send on WhatsApp")}
              </button>
              <button
                onClick={downloadQr}
                disabled={!qrDataUrl}
                className="h-11 rounded-xl border-2 border-border bg-card font-extrabold text-xs flex flex-col items-center justify-center gap-0.5 active:scale-[0.98] transition disabled:opacity-40"
              >
                <Download className="w-4 h-4" /> {t("حفظ الكود", "Save QR")}
              </button>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                onClick={() => onOpenProfile(saved.id)}
                className="w-full nk-brand-bg text-white font-extrabold rounded-xl py-3 shadow active:scale-[0.99] flex items-center justify-center gap-2"
              >
                <ChevronLeft className="w-4.5 h-4.5" /> {t("افتح صفحة الطالب، اطبع كارته", "Open the student page — print their card")}
              </button>
              <button
                onClick={addAnother}
                className="w-full rounded-xl border border-border bg-card font-extrabold py-3 flex items-center justify-center gap-2 active:scale-[0.99] hover:bg-muted/50 transition"
              >
                <RotateCcw className="w-4 h-4 nk-brand-text" /> {t("إضافة طالب تاني", "Add another student")}
              </button>
            </div>

            <p className="text-[10px] font-bold text-muted-foreground flex items-start gap-1.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2 leading-relaxed">
              <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              {t("اللينك ده هو دخول الطالب للبورتال، سيبه معاه هو أو ولي أمره بس، زي كارته بالظبط.", "This link is the student's portal access — give it only to them or their guardian, exactly like their card.")}
            </p>
          </div>
        ) : null}
      </DialogContent>
      {/* §5 محفظة الطالب بعد التسجيل — للمدير بس (بند ٥، المالك 28/12) */}
      {saved && walletOpen && user.role === "MANAGER" && (
        <WalletDialog
          open={walletOpen}
          onOpenChange={setWalletOpen}
          studentId={saved.id}
          studentName={saved.name}
          defaultWithdrawPi={autoPaid?.pi ?? null}
          canSettle={userCan(user, "ADJUST_BALANCE")}
          canAdd
          onViewAll={() => { setWalletOpen(false); onOpenProfile(saved.id); }}
        />
      )}
    </Dialog>
  );
}

/** معاينة واتساب لايف تحت خانة الموبايل (فكرة الريبو المرجعي)، بالصيغة الدولية الصح */
function WaHint({ phone, error }: { phone: string; error?: boolean }) {
  const digits = normalizeDigits(phone);
  if (!digits || error || !/^01[0125]\d{8}$/.test(digits)) return null;
  return (
    <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 mt-1" dir="ltr">
      <MessageCircle className="w-3 h-3" /> WhatsApp: +20 {digits.slice(1)}
    </p>
  );
}

export function Field({ label, required, error, hint, children, ref }: {
  label: string; required?: boolean; error?: string; hint?: string; children: React.ReactNode; ref?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div className="space-y-1.5" ref={ref}>
      <label className="text-sm font-bold flex items-center gap-1">
        {label} {required && <span className="text-rose-500 dark:text-rose-300">*</span>}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-400">{error}</p>
      ) : hint ? (
        <p className="text-[11px] text-muted-foreground font-semibold">{hint}</p>
      ) : null}
    </div>
  );
}

export function inputCls(hasError: boolean): string {
  return cn(
    "w-full h-11 rounded-xl border-2 bg-card px-3.5 font-semibold text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition",
    hasError ? "border-rose-300 focus-visible:ring-rose-400 dark:border-rose-700/60" : "border-input"
  );
}

/* ============================================================
   إضافة دفعة سريعة، workflow موحّد (دمج الريبو المرجعي + مميزات النخبة):
   ١) اكتب الصفوف (أو الصق قايمة جاهزة)، نفس سرعة «السريعة»
   ٢) تحقق من الكل → مراجعة سريعة للدفعة قبل الحفظ (فكرة الريبو المرجعي)
   ٣) احفظ الجميع مرة واحدة (all-or-nothing على السيرفر)
   ٤) 🎉 شاشة النتيجة: لينك بورتال جاهز لكل طالب + واتساب/نسخ بالمحدد
     ، مفيش حاجة بتتبعت تلقائي أبدًا (فكرة الريبو المرجعي spec 5-7)
   ============================================================ */
type QuickRow = { key: number; name: string; phone: string; parentName: string; parentPhone: string; parentTouched: boolean };
type BulkResultStudent = { id: string; name: string; code: string; qrToken: string; phone: string };
let quickRowKey = 0;
const emptyQuickRow = (): QuickRow => ({ key: ++quickRowKey, name: "", phone: "", parentName: "", parentPhone: "", parentTouched: false });
const digitsOnly = (s: string) => smartPhoneDigits(s);
const isEgyptianMobile = (s: string) => /^01[0125]\d{8}$/.test(s);

/* المرحلة الافتراضية الموحدة للفورمين (فردي + دفعة) — قاعدة واحدة في مكان واحد:
   تاني مرحلة في القائمة (وسط السنتر عادةً) أو الأولى لو مفيش تانية. */
function defaultGradeId(a: { grades: { id: string }[] } | null | undefined): string {
  return a?.grades[1]?.id ?? a?.grades[0]?.id ?? "";
}

// لينك بورتال الطالب (بيشفّر اللينك الكامل مش التوكن الخام، زي StudentQrLinkModal)
function buildPortalLink(qrToken: string): string {
  return typeof window === "undefined" ? "" : `${window.location.origin}/portal?qr=${qrToken}`;
}
// رسالة الدخول، نفس صياغة StudentQrLinkModal عشان الرسايل تبقى موحّدة في التطبيق كله
function buildPortalMessage(name: string, link: string, centerName: string | null): string {
  const first = name.trim().split(/\s+/)[0] ?? name;
  return [
    `${t("أهلًا", "Hello")} ${first},`,
    `${t("ده لينك بورتالك في", "Here is your portal link at")} ${centerName || t("السنتر", "the center")}${t("، بيفتح من غير تسجيل دخول:", " — it opens without signing in:")}`,
    link,
    t("احتفظ باللينك ده، رصيدك وجدولك كلهم فيه في أي وقت.", "Keep this link — your balance and schedule are always in it."),
  ].join("\n");
}
// نسخ احتياطي (المتصفحات القديمة)، نفس fallback StudentQrLinkModal
async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand("copy"); ta.remove(); return ok;
    } catch { return false; }
  }
}

function BulkAddDialog({ open, onClose, onSaved, centerName }: {
  open: boolean;
  onClose: () => void;
  onSaved: (count: number) => void;
  centerName: string | null;
}) {
  useLang();
  const academics = useAcademics();
  // wizard: edit → review → saving → result (فكرة الريبو المرجعي)
  const [step, setStep] = useState<"edit" | "review" | "saving" | "result">("edit");
  const [gradeId, setGradeId] = useState("");
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [rows, setRows] = useState<QuickRow[]>([]);
  const [pasteMode, setPasteMode] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [errs, setErrs] = useState<Record<number, string>>({});
  // شاشة النتيجة
  const [created, setCreated] = useState<BulkResultStudent[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [linkFilter, setLinkFilter] = useState<"all" | "phone" | "nophone">("all");
  const finishedRef = useRef(false);

  // لما يتفتح: صفوف فاضية جاهزة للكتابة فورًا
  useEffect(() => {
    if (!open) return;
    finishedRef.current = false;
    setErrs({}); setPasteMode(false); setText(""); setGroupIds([]);
    setRows(Array.from({ length: 4 }, emptyQuickRow));
    setStep("edit"); setCreated([]); setPicked(new Set()); setLinkFilter("all");
  }, [open]);

  // المرحلة الافتراضية أول ما المراحل توصل، من غير ما نمسح اختيار المستخدم (نفس قاعدة الفورم الفردي)
  useEffect(() => {
    if (!open || !academics) return;
    setGradeId((g) => g || defaultGradeId(academics));
  }, [open, academics]);

  // brief الإنتاج A1 — فلتر السنة للدفعة: بضيّف قايمة الصفوف تحت (اختياري)
  const [bulkStage, setBulkStage] = useState("");
  const bulkStageList = [...new Set((academics?.grades ?? []).map((g) => g.stage).filter(Boolean))] as string[];
  useEffect(() => {
    if (bulkStage && gradeId) {
      const inStage = new Set((academics?.grades ?? []).filter((g) => g.stage === bulkStage).map((g) => g.id));
      if (!inStage.has(gradeId)) { setGradeId(""); setGroupIds([]); }
    }
  }, [bulkStage]); // eslint-disable-line react-hooks/exhaustive-deps

  const gradeGroups = useMemo(
    () => academics?.groups.filter((g) => !gradeId || g.gradeId === gradeId) ?? [],
    [academics, gradeId]
  );
  const gradeName = academics?.grades.find((g) => g.id === gradeId)?.name ?? "";

  function patch(key: number, changes: Partial<QuickRow>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...changes } : r)));
    setErrs((e) => {
      if (!e[key]) return e;
      const { [key]: _drop, ...rest } = e;
      return rest;
    });
  }

  const addRow = () => setRows((rs) => (rs.length >= 100 ? rs : [...rs, emptyQuickRow()]));
  const removeRow = (key: number) => setRows((rs) => {
    const next = rs.filter((r) => r.key !== key);
    return next.length ? next : Array.from({ length: 2 }, emptyQuickRow);
  });

  // استنتاج اسم ولي الأمر من اسم الطالب (نفس استنتاج الإضافة الفردية)
  function setName(r: QuickRow, v: string) {
    if (!r.parentTouched) {
      const parts = v.trim().split(/\s+/).filter(Boolean);
      const dad = parts.length >= 2 ? parts[1] : "";
      patch(r.key, { name: v, parentName: dad });
    } else {
      patch(r.key, { name: v });
    }
  }

  const filled = rows.filter((r) => r.name.trim() || digitsOnly(r.phone) || digitsOnly(r.parentPhone));

  function validate(): boolean {
    const e: Record<number, string> = {};
    filled.forEach((r, i) => {
      const no = i + 1;
      const name = r.name.trim();
      if (name.replace(/\s/g, "").length < 6) { e[r.key] = `${t("صف", "Row")} ${no}: ${t("الاسم قصير، اكتب الاسم كامل (3 أسماء زي: أحمد محمد علي).", "name too short — write the full name (3 names, e.g. Ahmed Mohamed Ali).")}`; return; }
      const ph = digitsOnly(r.phone);
      const pp = digitsOnly(r.parentPhone);
      if (!ph && !pp) { e[r.key] = `${t("صف", "Row")} ${no}: ${t("اكتب رقم موبايل واحد على الأقل (طالب أو ولي أمر).", "enter at least one mobile number (student or guardian).")}`; return; }
      if (ph && !isEgyptianMobile(ph)) { e[r.key] = `${t("صف", "Row")} ${no}: ${t("موبايل الطالب لازم 11 رقم يبدأ بـ 010/011/012/015.", "student mobile must be 11 digits starting with 010/011/012/015.")}`; return; }
      if (pp && !isEgyptianMobile(pp)) { e[r.key] = `${t("صف", "Row")} ${no}: ${t("موبايل ولي الأمر لازم 11 رقم يبدأ بـ 010/011/012/015.", "guardian mobile must be 11 digits starting with 010/011/012/015.")}`; return; }
    });
    setErrs(e);
    return Object.keys(e).length === 0;
  }

  // خطوة ٢: تحقق من الكل → مراجعة (التحقق قبل الحفظ، فكرة الريبو المرجعي)
  function goReview() {
    if (filled.length === 0) { toast.error(t("اكتب طالب واحد على الأقل، صف لكل طالب.", "Write at least one student — a row per student.")); return; }
    if (!validate()) { toast.error(t("في صفوف فيها بيانات ناقصة أو غلط، اتصححها الأول.", "Some rows have missing or wrong data — fix them first.")); return; }
    setStep("review");
  }

  // خطوة ٣: حفظ الجميع، all-or-nothing على السيرفر
  async function save() {
    // بنحتفظ بمفتاح كل صف بالترتيب عشان أخطاء السيرفر (أرقام الصفوف) ترجع للصف الصح
    const payload = filled.map((r) => ({
      key: r.key,
      data: {
        name: r.name.trim(),
        phone: digitsOnly(r.phone),
        parentName: r.parentName.trim(),
        parentPhone: digitsOnly(r.parentPhone),
        gradeId: gradeId || undefined,
        groupIds,
      },
    }));
    setBusy(true);
    try {
      const res = await api<{ created: number; students: BulkResultStudent[] }>("/api/students/bulk", {
        method: "POST",
        body: { students: payload.map((p) => p.data) },
      });
      const list = res.students ?? [];
      setCreated(list);
      setPicked(new Set(list.filter((s) => s.phone).map((s) => s.id)));
      setLinkFilter("all");
      setStep("result");
    } catch (err) {
      // أخطاء الصفوف من السيرفر (422) → رجوع للتعديل مع تمييز الصفوف نفسها بالأحمر
      const data = (err as Error & { data?: { errors?: { row: number; message: string }[] } }).data;
      if (data?.errors?.length) {
        const e: Record<number, string> = {};
        for (const re of data.errors) {
          const target = payload[re.row - 1];
          if (target) e[target.key] = `${t("صف", "Row")} ${re.row}: ${re.message}`;
        }
        setErrs(e);
      }
      setStep("edit");
    } finally { setBusy(false); }
  }

  // ===== شاشة النتيجة، إجراءات لينك البورتال لكل طالب =====
  const visibleCreated = created.filter((s) => {
    if (linkFilter === "phone") return !!s.phone;
    if (linkFilter === "nophone") return !s.phone;
    return true;
  });
  const phoneCount = created.filter((s) => !!s.phone).length;
  const pickedReady = created.filter((s) => picked.has(s.id) && s.phone);

  function togglePicked(id: string) {
    setPicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  // واتساب لطالب واحد، handoff بيفهم iOS والديسكتوب، ولو الـ popup اتقفل بنسخ الرسالة
  function sendOne(s: BulkResultStudent) {
    const link = buildPortalLink(s.qrToken);
    const msg = buildPortalMessage(s.name, link, centerName);
    const ok = openWhatsAppHandoff(buildWaUrl(s.phone, msg));
    if (!ok) {
      void copyText(`${s.name}\n${msg}`);
      toast.info(t("واتساب اتقفل من المتصفح، نسخنا رسالة الطالب، الصقها في الشات", "WhatsApp was blocked by the browser — we copied the student's message, paste it in the chat"));
    }
  }

  // نسخ رسائل المحددين، الإرسال بإيدك انت، مفيش حاجة بتتبعت تلقائي أبدًا
  async function copyPickedMessages() {
    if (!pickedReady.length) { toast.error(t("اختار طلاب عندهم رقم موبايل الأول.", "Select students that have a mobile number first.")); return; }
    const allText = pickedReady
      .map((s) => `${s.name}\n${buildPortalMessage(s.name, buildPortalLink(s.qrToken), centerName)}`)
      .join("\n\n———\n\n");
    const ok = await copyText(allText);
    if (ok) toast.success(`${t("رسايل", "Messages for")} ${pickedReady.length} ${t("طالب اتنسخت، الصقها في واتساب.", "students copied — paste them into WhatsApp.")}`);
    else toast.error(t("المتصفح منع النسخ، انسخ كل رسالة لوحدها.", "The browser blocked copying — copy each message separately."));
  }

  // خلاص → onSaved بيقفل وبيحدّث القائمة (شغّال من زرار خلاص وX برضه)
  function finish() {
    if (finishedRef.current) { onClose(); return; }
    finishedRef.current = true;
    onSaved(created.length);
  }
  function handleClose() {
    if (step === "result" && created.length > 0) { finish(); return; }
    onClose();
  }

  // لصق قايمة جاهزة، بيفهم الصيغتين:
  // الجديدة:  اسم ، موبايل الطالب ، موبايل ولي الأمر
  // القديمة:  اسم ، موبايل الطالب ، اسم ولي الأمر ، موبايل ولي الأمر
  function applyPaste() {
    const isPhone = (s: string) => { const d = digitsOnly(s); return d.length >= 9 && d.length <= 14 && /^\d+$/.test(d); };
    const parsed = text.split("\n").map((l) => l.trim()).filter(Boolean).map((line) => {
      const parts = line.split(/\t|,|،|\||;/).map((p) => p.trim()).filter(Boolean);
      const r = emptyQuickRow();
      r.name = parts[0] ?? "";
      if (parts[1] && isPhone(parts[1])) r.phone = digitsOnly(parts[1]);
      if (parts.length >= 4) {
        if (parts[2] && !isPhone(parts[2])) { r.parentName = parts[2]; r.parentTouched = true; }
        if (parts[3] && isPhone(parts[3])) r.parentPhone = digitsOnly(parts[3]);
        else if (parts[2] && isPhone(parts[2])) r.parentPhone = digitsOnly(parts[2]);
      } else if (parts.length === 3) {
        if (isPhone(parts[2])) r.parentPhone = digitsOnly(parts[2]);
        else { r.parentName = parts[2]; r.parentTouched = true; }
      }
      return r;
    }).filter((r) => r.name.length > 0);
    if (parsed.length === 0) { toast.error(t("مفيش سطور مفهومة، اتأكد إن كل سطر فيه اسم على الأقل.", "No readable lines — make sure each line has at least a name.")); return; }
    setRows(parsed.slice(0, 100));
    setErrs({});
    setPasteMode(false);
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      {/* العرض بـstyle مباشر (بيتغلب على max-w-[calc(100%-2rem)] الأساسي بشكل مضمون):
          48rem على الديسكتوب عشان صفوف الدفعة (اسم + موبايلين) تتنفس، وcalc(100%-2rem) للموبايل */}
      <DialogContent
        className="max-h-[90vh] overflow-y-auto nk-scroll"
        style={{ maxWidth: "min(48rem, calc(100% - 2rem))" }}
      >
        {step === "result" ? (
          /* ============================================================
             شاشة النتيجة 🎉 (فكرة الريبو المرجعي spec 5-7 مدموجة مع لينك
             بورتال النخبة): اختيار لكل طالب + فلاتر + واتساب/نسخ + معاينة
             ============================================================ */
          <div className="space-y-3">
            <div className="text-center space-y-1 pt-1">
              <span className="inline-grid place-items-center w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 mx-auto">
                <PartyPopper className="w-7 h-7" />
              </span>
              <h3 className="text-base font-black m-0">{t("تم تسجيل", "Registered")} {created.length} {t("طالب بنجاح!", "students successfully!")}</h3>
              <p className="text-xs text-muted-foreground font-bold m-0 mt-1">
                {t("لينك بورتال جاهز لكل طالب تحت، اختار مين يستلمه. مفيش حاجة اتبعتت تلقائي أبدًا.", "A ready portal link for every student below — pick who receives it. Nothing was sent automatically.")}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {([
                ["all", `${t("الكل", "All")} (${created.length})`],
                ["phone", `${t("عندهم رقم", "With number")} (${phoneCount})`],
                ["nophone", `${t("من غير رقم", "Without number")} (${created.length - phoneCount})`],
              ] as const).map(([key, label]) => (
                <button key={key} onClick={() => setLinkFilter(key)}
                  className={cn("rounded-full border px-3 py-1.5 text-xs font-bold transition",
                    linkFilter === key ? "nk-brand-bg text-white border-transparent" : "bg-card border-border text-muted-foreground")}>
                  {label}
                </button>
              ))}
              <button onClick={() => setPicked(new Set(visibleCreated.filter((s) => s.phone).map((s) => s.id)))}
                className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-bold text-muted-foreground">
                <CheckSquare className="w-3.5 h-3.5 inline me-1" /> {t("تحديد الظاهرين", "Select visible")}
              </button>
            </div>

            <div className="grid gap-1.5 max-h-64 overflow-y-auto nk-scroll">
              {visibleCreated.map((s) => {
                const isPicked = picked.has(s.id) && !!s.phone;
                return (
                  <div key={s.id} className={cn(
                    "flex items-center gap-2 rounded-xl border-2 p-2.5 transition",
                    isPicked ? "border-transparent nk-brand-bg-soft ring-2 ring-[var(--c-primary)]" : "border-border bg-card"
                  )}>
                    <input type="checkbox" className="w-4.5 h-4.5 accent-[var(--c-primary)] cursor-pointer shrink-0"
                      checked={isPicked} disabled={!s.phone} onChange={() => togglePicked(s.id)} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-extrabold truncate m-0">{s.name}</p>
                      <p className="text-[11px] font-bold text-muted-foreground m-0">
                        {t("كود", "Code")} <span className="nk-num">{s.code}</span>
                        {s.phone ? <> · <span className="nk-num" dir="ltr">{formatPhoneIntl(s.phone)}</span></> : ` · ${t("مفيش رقم واتساب صحيح", "no valid WhatsApp number")}`}
                      </p>
                    </div>
                    {s.phone ? (
                      <span className="flex items-center gap-1 shrink-0">
                        <button onClick={() => sendOne(s)} title={t("ابعت لينك البورتال واتساب", "Send the portal link on WhatsApp")}
                          className="w-9 h-9 rounded-lg bg-[var(--whatsapp)] text-white grid place-items-center active:scale-95 transition">
                          <MessageCircle className="w-4 h-4" />
                        </button>
                        <button
                          onClick={async () => {
                            const ok = await copyText(`${s.name}\n${buildPortalMessage(s.name, buildPortalLink(s.qrToken), centerName)}`);
                            if (ok) toast.success(`${t("رسالة", "Message for")} ${s.name.split(/\s+/)[0]} ${t("اتنسخت", "copied")}`);
                            else toast.error(t("المتصفح منع النسخ", "The browser blocked copying"));
                          }}
                          title={t("نسخ رسالة الطالب", "Copy the student's message")}
                          className="w-9 h-9 rounded-lg border border-border bg-background grid place-items-center text-muted-foreground active:scale-95 transition">
                          <Copy className="w-4 h-4" />
                        </button>
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-muted-foreground border border-border rounded-full px-2 py-1 shrink-0">{t("بلا رقم", "No number")}</span>
                    )}
                  </div>
                );
              })}
            </div>

            {/* معاينة رسالة أول طالب محدد (سياق قبل النسخ، فكرة الريبو المرجعي) */}
            {pickedReady[0] && (
              <div className="rounded-xl p-3 text-[11px] leading-6 whitespace-pre-line bg-muted/50 border border-border">
                <b className="block mb-1 text-[10px] text-muted-foreground">{t("معاينة رسالة", "Message preview for")} {pickedReady[0].name.split(/\s+/)[0]}:</b>
                {buildPortalMessage(pickedReady[0].name, buildPortalLink(pickedReady[0].qrToken), centerName)}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
              <button onClick={() => void copyPickedMessages()} disabled={pickedReady.length === 0}
                className="flex-1 min-w-36 rounded-xl border-2 border-[color-mix(in_srgb,var(--c-primary)_35%,white)] dark:border-[color-mix(in_srgb,var(--c-primary)_57%,var(--dark-mix-base))] bg-card nk-brand-text font-extrabold py-3 flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50">
                <Copy className="w-4.5 h-4.5" /> {t("نسخ رسائل المحدد", "Copy selected messages")} ({pickedReady.length})
              </button>
              <button onClick={() => finish()}
                className="flex-1 min-w-36 nk-brand-bg text-white rounded-xl py-3 font-extrabold flex items-center justify-center gap-2 shadow active:scale-[0.98]">
                <Check className="w-4.5 h-4.5" /> {t("خلاص، تمام", "Done")}
              </button>
            </div>
            <p className="text-[10px] font-bold text-muted-foreground m-0 flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              {t("الإرسال بإيدك انت: زرار الواتساب بيفتح شات الطالب والرسالة جاهزة، ولينك كل طالب بيتفتح من غير تسجيل دخول.", "You send everything yourself: the WhatsApp button opens the student's chat with the message ready, and every link opens without signing in.")}
            </p>
          </div>
        ) : (
          /* ============================================================
             edit / review / saving، نفس فورم «السريعة» بس بخطوة مراجعة
             ============================================================ */
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2"><Layers className="w-5 h-5 nk-brand-text" /> {t("إضافة دفعة سريعة", "Quick batch add")}</DialogTitle>
            </DialogHeader>

            <p className="text-[12px] font-bold text-muted-foreground leading-relaxed">
              {step === "edit" && t("صف لكل طالب: الاسم + موبايل الطالب + موبايل ولي الأمر، رقم واحد كفاية لو التاني فاضي. وبعد التعبئة اضغط «تحقق من الكل» تراجع قبل الحفظ.", "A row per student: name + student mobile + guardian mobile — one number is enough if the other is empty. When done, press «Check all» to review before saving.")}
              {step === "review" && t("كل الصفوف سليمة ✓، بص على الملخص واضغط «احفظ الجميع». أي خطأ على السيرفر هيرجعك للتعديل من غير ما حاجة تتسجل.", "All rows are valid ✓ — review the summary and press «Save all». Any server error brings you back to editing without saving anything.")}
            </p>

            {step === "edit" && (
              <>
                {/* المرحلة والمجموعات، مرة واحدة للدفعة كلها بدل سؤال كل صف */}
                <div className="grid sm:grid-cols-2 gap-3">
                  {bulkStageList.length > 1 && (
                    <Field label={t("السنة الدراسية", "Stage")}>
                      <select className={inputCls(false)} value={bulkStage} onChange={(e) => setBulkStage(e.target.value)}>
                        <option value="">{t("كل السنوات", "All stages")}</option>
                        {bulkStageList.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </Field>
                  )}
                  <Field label={t("المرحلة الدراسية (للدفعة كلها)", "Grade (for the whole batch)")}>
                    <select className={inputCls(false)} value={gradeId} onChange={(e) => { setGradeId(e.target.value); setGroupIds([]); }}>
                      <option value="">{t("بدون مرحلة، تقدر تضيفها بعدين", "No grade — you can add it later")}</option>
                      {(academics?.grades ?? []).filter((g) => !bulkStage || g.stage === bulkStage).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                  </Field>
                </div>
                {gradeId && gradeGroups.length > 0 && (
                  <Field label={t("المجموعات (اختياري، كل الطلبة هيتسجلوا فيها)", "Groups (optional — all students join them)")}>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto nk-scroll">
                      {gradeGroups.map((g) => {
                        const on = groupIds.includes(g.id);
                        return (
                          <button key={g.id} type="button"
                            onClick={() => setGroupIds(on ? groupIds.filter((x) => x !== g.id) : [...groupIds, g.id])}
                            className={cn(
                              "rounded-full border px-3 py-1.5 text-xs font-bold transition",
                              on ? "nk-brand-bg text-white border-transparent" : "bg-card border-border text-muted-foreground"
                            )}>
                            {g.subject}، {g.name}
                          </button>
                        );
                      })}
                    </div>
                  </Field>
                )}
              </>
            )}

            {step === "review" && (
              <div className="rounded-2xl border-2 border-dashed border-border bg-muted/30 p-3 space-y-2">
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-bold">
                  <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5 nk-brand-text" /> {filled.length} {t("طالب", "students")}</span>
                  <span className="flex items-center gap-1"><GraduationCap className="w-3.5 h-3.5 nk-brand-text" /> {gradeName || t("من غير مرحلة", "no grade")}</span>
                  {groupIds.length > 0 && <span className="flex items-center gap-1"><BookOpen className="w-3.5 h-3.5 nk-brand-text" /> {groupIds.length} {t("مجموعة", "groups")}</span>}
                  <span className="flex items-center gap-1"><MessageCircle className="w-3.5 h-3.5 nk-brand-text" /> {filled.filter((r) => digitsOnly(r.phone)).length} {t("عندهم رقم طالب", "have student number")}</span>
                </div>
                <div className="max-h-40 overflow-y-auto nk-scroll grid gap-1">
                  {filled.map((r, i) => (
                    <div key={r.key} className="flex items-center justify-between gap-2 text-xs font-bold bg-card rounded-lg px-2.5 py-1.5 border border-border/60">
                      <span className="truncate">{i + 1}. {r.name.trim()}</span>
                      <span className="text-muted-foreground nk-num" dir="ltr">{formatPhoneIntl(digitsOnly(r.phone) || digitsOnly(r.parentPhone))}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {step === "saving" && (
              <div className="py-10 grid place-items-center gap-2 text-muted-foreground">
                <Loader2 className="w-7 h-7 animate-spin nk-brand-text" />
                <p className="text-sm font-extrabold">{t("جاري حفظ الجميع، ثواني...", "Saving everyone, a few seconds...")}</p>
              </div>
            )}

            {step === "edit" && (pasteMode ? (
              <div className="space-y-2">
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={8}
                  dir="rtl"
                  placeholder={"يوسف السيد إبراهيم، 01012345678، 01555555555\nمريم أحمد علي، 01198765432\nمصطفى كامل، 01234567890، أحمد كامل، 01098765432"}
                  className="w-full rounded-xl border border-border bg-card p-3 font-bold text-[13px] leading-relaxed focus:outline-none focus:ring-2 nk-focus"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-muted-foreground">
                    {t("سطر لكل طالب، الفواصل: فاصلة / تاب / |، والصيغة القديمة (باسم ولي الأمر) بتتفهم لوحدها.", "One line per student — separators: comma / tab / |. The old format (with guardian name) is understood automatically.")}
                  </span>
                  <button onClick={applyPaste} className="nk-brand-bg text-white rounded-xl px-4 py-2.5 font-extrabold text-sm shrink-0 active:scale-[0.98]">
                    {t("املأ الصفوف", "Fill rows")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="hidden sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(160px,1.2fr)_minmax(160px,1.2fr)_minmax(0,1fr)_32px] gap-2 px-1 text-[11px] font-bold text-muted-foreground">
                  <span>{t("اسم الطالب", "Student name")}</span><span>{t("موبايل الطالب", "Student mobile")}</span><span>{t("موبايل ولي الأمر", "Guardian mobile")}</span><span>{t("اسم ولي الأمر (أوتوماتيك)", "Guardian name (automatic)")}</span><span />
                </div>
                {rows.map((r, i) => {
                  const err = errs[r.key];
                  return (
                    <div key={r.key} className={cn(
                      "grid gap-2 rounded-xl border-2 p-2 sm:grid-cols-[minmax(0,2fr)_minmax(160px,1.2fr)_minmax(160px,1.2fr)_minmax(0,1fr)_32px] sm:items-center transition",
                      err ? "border-rose-300 bg-rose-50/40 dark:bg-rose-950/40 dark:border-rose-700/60" : "border-border bg-card"
                    )}>
                      <input dir="rtl" className={cn(inputCls(false), "h-10 text-sm")} value={r.name}
                        onChange={(e) => setName(r, e.target.value)}
                        placeholder={`${t("صف", "Row")} ${i + 1}${t("، اسم الطالب بالكامل", ", student full name")}`} />
                      <SmartPhoneInput className="h-10 [&>input]:h-10 [&>input]:text-sm" value={r.phone}
                        onChange={(v) => patch(r.key, { phone: v })} placeholder="01xxxxxxxxx" />
                      <SmartPhoneInput className="h-10 [&>input]:h-10 [&>input]:text-sm" value={r.parentPhone}
                        onChange={(v) => patch(r.key, { parentPhone: v })} placeholder="01xxxxxxxxx" />
                      <input dir="rtl" className={cn(inputCls(false), "h-10 text-sm hidden sm:block", !r.parentTouched && r.parentName && "text-muted-foreground")}
                        value={r.parentName}
                        onChange={(e) => patch(r.key, { parentName: e.target.value, parentTouched: e.target.value.trim().length > 0 })}
                        placeholder={t("بيتكتب لوحده", "Filled automatically")} />
                      <button onClick={() => removeRow(r.key)} title={t("شيل الصف", "Remove row")}
                        className="justify-self-end sm:justify-self-center rounded-lg p-1.5 text-muted-foreground hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 transition">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button onClick={addRow} disabled={rows.length >= 100}
                    className="rounded-xl border border-border bg-card px-3.5 py-2.5 font-extrabold text-sm flex items-center gap-1.5 active:scale-[0.98] disabled:opacity-50">
                    <Plus className="w-4 h-4 nk-brand-text" /> {t("صف جديد", "New row")}
                  </button>
                  <button onClick={() => { setPasteMode(true); }}
                    className="text-[12px] font-extrabold text-muted-foreground underline underline-offset-4 flex items-center gap-1 hover:text-foreground transition">
                    <ClipboardPaste className="w-3.5 h-3.5" /> {t("عندك قايمة جاهزة؟ الصقها هنا", "Have a ready list? Paste it here")}
                  </button>
                </div>
              </div>
            ))}

            {/* أخطاء الصفوف، من العميل أو من السيرفر */}
            {step === "edit" && Object.values(errs).some(Boolean) && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-900 dark:bg-rose-950/30 p-3 space-y-1 max-h-28 overflow-y-auto nk-scroll">
                {Object.values(errs).filter(Boolean).map((m, i) => (
                  <p key={i} className="text-xs font-bold text-rose-700 dark:text-rose-300">{m}</p>
                ))}
              </div>
            )}

            {step !== "saving" && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[12px] font-extrabold text-muted-foreground nk-num">
                  {step === "edit" && `${filled.length} ${t("طالب جاهزين للتسجيل", "students ready to register")}${rows.length > filled.length ? ` (${rows.length - filled.length} ${t("فاضيين", "empty")})` : ""}`}
                  {step === "review" && `${t("جاهزين للحفظ:", "Ready to save:")} ${filled.length} ${t("طالب", "students")}`}
                </span>
                <div className="flex items-center gap-2">
                  {step === "edit" ? (
                    <button onClick={onClose} disabled={busy} className="rounded-xl border border-border bg-card px-4 py-2.5 font-extrabold text-sm">
                      {t("إلغاء", "Cancel")}
                    </button>
                  ) : (
                    <button onClick={() => setStep("edit")} disabled={busy} className="rounded-xl border border-border bg-card px-4 py-2.5 font-extrabold text-sm">
                      {t("رجوع للتعديل", "Back to editing")}
                    </button>
                  )}
                  {step === "edit" ? (
                    <button
                      onClick={goReview}
                      disabled={busy || filled.length === 0}
                      className="nk-brand-bg text-white rounded-xl px-5 py-2.5 font-extrabold text-sm shadow active:scale-[0.98] disabled:opacity-50 flex items-center gap-2"
                    >
                      <CheckSquare className="w-4 h-4" /> {t("تحقق من الكل", "Check all")} ({filled.length})
                    </button>
                  ) : (
                    <button
                      onClick={() => { void save(); }}
                      disabled={busy}
                      className="nk-brand-bg text-white rounded-xl px-5 py-2.5 font-extrabold text-sm shadow active:scale-[0.98] disabled:opacity-50 flex items-center gap-2"
                    >
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />} {t("احفظ الجميع", "Save all")} ({filled.length})
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================
   رسالة واتساب للمحددين (نقل من المنصة الأساسية، CustomMessageModal):
   اكتب الرسالة مرة واحدة → بتتخصص لكل طالب ({studentName} {code} {center})
   → طابور إرسال يدوي (wa.me واحد واحد، مفيش حاجة بتتبعت تلقائيًا).
============================================================ */
function BulkMessageDialog({ open, onClose, rows, centerName }: {
  open: boolean;
  onClose: () => void;
  rows: { id: string; name: string; code: string; phone: string | null }[];
  centerName: string;
}) {
  useLang();
  const [text, setText] = useState("");
  const [queue, setQueue] = useState<ReportStudent[] | null>(null);

  const withPhone = rows.filter((r) => r.phone && r.phone.trim());
  const preview = text
    .replaceAll("{studentName}", withPhone[0]?.name ?? t("اسم الطالب", "Student name"))
    .replaceAll("{code}", withPhone[0]?.code ?? t("الكود", "Code"))
    .replaceAll("{center}", centerName);

  const start = () => {
    if (text.trim().length < 2) { toast.error(t("اكتب الرسالة الأول.", "Write the message first.")); return; }
    if (withPhone.length === 0) { toast.error(t("المحددين دول مفيش فيهم رقم موبايل.", "None of the selected students has a mobile number.")); return; }
    const items: ReportStudent[] = withPhone.map((r) => ({
      studentId: r.id, name: r.name, code: r.code,
      statusType: "present", statusLabel: t("محدد", "Selected"),
      phone: r.phone,
    }));
    setQueue(items);
  };

  if (queue) {
    return (
      <SendQueueModal
        items={queue}
        customMessage={(s) => text
          .replaceAll("{studentName}", s.name)
          .replaceAll("{code}", s.code)
          .replaceAll("{center}", centerName)}
        onClose={() => { setQueue(null); onClose(); }}
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={(v) => (!v ? onClose() : undefined)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><MessageCircle className="w-5 h-5 nk-brand-text" /> {t("رسالة واتساب", "WhatsApp message")}{t("،", " — ")}{rows.length} {t("طالب", "students")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="bulk-msg" className="text-sm font-bold">
              {t("الرسالة، بتتخصص لكل طالب تلقائيًا", "The message — personalised for each student automatically")}
            </label>
            <textarea
              id="bulk-msg"
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="w-full min-h-[110px] rounded-xl border-2 border-input bg-card px-3.5 py-2.5 font-semibold text-sm resize-none"
              placeholder={t("مثلاً:\nتنبيه لـ {studentName}، الحصة بكرة الساعة 5. 🌟\n{center}", "e.g.:\nReminder for {studentName}, tomorrow's session at 5. 🌟\n{center}")}
            />
            <div className="flex flex-wrap gap-1.5">
              {["{studentName}", "{code}", "{center}"].map((v) => (
                <button key={v} onClick={() => setText((t) => `${t}${v}`)} className="nk-wf-ghost nk-num" dir="ltr">{v}</button>
              ))}
            </div>
          </div>
          {text.trim() && (
            <div>
              <p className="text-[11px] font-extrabold text-muted-foreground mb-1.5">{t("معاينة (لأول طالب عنده رقم):", "Preview (first student with a number):")}</p>
              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20 p-3.5 whitespace-pre-wrap text-[13px] leading-relaxed font-semibold">
                {preview}
              </div>
            </div>
          )}
          <p className="text-[11px] font-bold text-muted-foreground">
            {withPhone.length} {t("من", "of")} {rows.length} {t("عندهم رقم، الإرسال يدوي واحد واحد عبر واتساب، ومفيش حاجة بتتبعت تلقائيًا.", "have numbers — sending is manual, one by one via WhatsApp. Nothing is sent automatically.")}
          </p>
          <div className="flex gap-2">
            <button onClick={start} className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3 shadow active:scale-[0.99]">
              {t("متابعة، تجهيز", "Continue — prepare")} {withPhone.length} {t("رسالة", "messages")}
            </button>
            <button onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">{t("إلغاء", "Cancel")}</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}