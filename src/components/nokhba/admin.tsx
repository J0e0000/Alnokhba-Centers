"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Building2, BadgeCheck, GraduationCap, Receipt, MonitorCog, Activity,
  MoreHorizontal, RefreshCcw, AlertTriangle, Users, CalendarDays, Wallet, Loader2, Check,
  UserCog, HardDriveDownload, DatabaseBackup, ShieldCheck, LifeBuoy, UserPlus, UserMinus, ArchiveRestore, FileSpreadsheet, Download, Eye,
  Grid3x3, Presentation, Copy, AtSign, ArrowLeftRight, Link2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, fmt, fmtE, formatDateAR, darkenForAA, STUDENT_STATUS, formatDateTimeAR, formatDateOf } from "./lib";
import { PageHeader, MoneyStat, Stat, Chip, Loading, SectionCard, EmptyState } from "./shared";
import { PRICING, pricingBreakdown } from "@/lib/pricing";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { PermissionsEditorDialog, StaffModulesEditorDialog, type EditorStaff } from "./user-editors";

type PricingInfo = {
  students: number; baseMonthly: number; baseIncludedStudents: number;
  tiers: { label: string; count: number; unit: number; subtotal: number }[];
  total: number; avgPerStudent: number; nextStudentUnit: number;
  usageRatio: number; warnLevel: "NONE" | "WARN_80" | "WARN_95" | "LIMIT";
};

type SubEvent = {
  id: string; type: string; fromStatus: string | null; toStatus: string | null;
  amount: number | null; note: string | null; createdByName: string | null; createdAt: string;
};

const SUB_EVENT_LABEL: Record<string, string> = {
  CREATED: "إنشاء", TRIAL_START: "بدء تجربة", RENEWED: "تجديد", STATUS_CHANGE: "تغيير حالة",
  GRACE_APPLIED: "فترة سماح", PAYMENT: "دفعة", CANCELLED: "إلغاء", REACTIVATED: "إعادة تنشيط", PLAN_CHANGE: "تغيير خطة",
};

export type AdminData = {
  totals: { centers: number; activeCenters: number; totalActiveStudents: number; platformRevenue: number; expiringSoon: number };
  unreadNotifs?: number;
  joinRequests: { id: string; name: string; username: string; phone: string | null; createdAt: string }[];
  plans: { id: string; name: string; pricePerStudent: number; maxStudents: number | null; features: string[] | null }[];
  moduleCatalog: { key: string; label: string; desc: string; group: string }[];
  moduleOverrides: Record<string, Record<string, boolean>>;
  pricingRules: {
    baseMonthly: number; baseIncludedStudents: number; hardLimitStudents: number;
    tiers: { from: number; to: number; unit: number; label: string }[];
  };
  centers: {
    id: string; name: string; slug: string; status: string; primaryColor: string; phone: string | null;
    address?: string | null; slogan?: string | null;
    createdAt: string; activeStudents: number; totalStudents: number; staff: number; todaySessions: number;
    monthRevenue: number; teachers: number; groups: number;
    pricing: PricingInfo;
    subscription: {
      id: string; plan: string; planId: string; status: string; pricePerStudent: number;
      renewalDate: string; paymentStatus: string; billingPeriod: string;
      currentAmount: number; maxStudents: number | null; overLimit: boolean;
      // lifecycle (spec §7)
      effectiveStatus?: string; daysLeft?: number; expiringSoon?: boolean; renewalDue?: boolean;
      trialEndsAt?: string | null; graceUntil?: string | null;
      lastRenewedAt?: string | null; cancelledAt?: string | null; warningDays?: number;
      planFeatures?: string[] | null;
    } | null;
  }[];
  billings: { id: string; centerName: string; students: number; pricePerStudent: number; amount: number; periodStart: string; periodEnd: string; status: string; createdAt: string }[];
  recentLogs: { id: string; userName: string; action: string; reason: string | null; createdAt: string; centerId: string | null }[];
  users: {
    id: string; name: string; username: string; role: string; isActive: boolean; centerId: string; centerName: string;
    permissions?: string[];
    // كلمة سر مؤقتة معلّقة — إجبار تغييرها عند أول دخول (brief الإنتاج ١.٢)
    mustChangePassword?: boolean;
    modules?: Record<string, { enabled: boolean; lockedBy?: string }> | null;
    moduleGrants?: Record<string, boolean>;
    // شاشة الحسابات — المدرس المرتبط (role=TEACHER) + تاريخ الإنشاء (أدمن المنصة بيجي بدونها فnull)
    teacherRefId?: string | null;
    teacherRefName?: string | null;
    createdAt?: string | null;
  }[];
  // شاشة الحسابات — مدرسو السنترات (بورتال المدرس)
  teachers: {
    id: string; name: string; phone: string | null; loginCode: string | null;
    isActive: boolean; centerId: string; centerName: string;
    staffUsername: string | null; staffActive: boolean | null;
  }[];
  teams: {
    id: string; name: string; description: string | null; isActive: boolean; createdAt: string;
    members: { id: string; userId: string; name: string; username: string; role: string; centerName: string }[];
  }[];
};

/* ============================================================
   Batch 2 — طلبات المالك:
   1) إضافة سنتر مباشر من اللوحة (سنتر + سلّم قياسي أو منهج كامل + مدير اختياري)
   2) إدارة حسابات الأدمن (إنشاء جديد / إزالة القديم — بحماية آخر أدمن وممنوع نفسك)
============================================================ */
function AdminCreateCenterCard({ reload }: { reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [fullCurriculum, setFullCurriculum] = useState(true);
  const [mgrUser, setMgrUser] = useState("");
  const [mgrPass, setMgrPass] = useState("");

  async function submit() {
    if (busy) return;
    if (name.trim().length < 3) { toast.error("اسم السنتر 3 حروف على الأقل."); return; }
    setBusy(true);
    try {
      const res = await api<{ center: { name: string; slug: string }; seedSummary: Record<string, number>; managerCreated: boolean }>("/api/admin", {
        method: "POST",
        body: {
          action: "center-create",
          name: name.trim(),
          slug: slug.trim(),
          fullCurriculum,
          ...(mgrUser.trim() && mgrPass ? { managerUsername: mgrUser.trim(), managerPassword: mgrPass } : {}),
        },
      });
      const s = res.seedSummary;
      toast.success(
        `اتعمل سنتر «${res.center.name}»: ${s.stages ?? 0} مراحل · ${s.grades ?? 0} صف · ${s.subjects ?? 0} مادة` +
        (s.streams ? ` · ${s.streams} شعب` : "") + (res.managerCreated ? " — وحساب المدير جاهز" : ""),
        { duration: 8000 },
      );
      setName(""); setSlug(""); setMgrUser(""); setMgrPass("");
      setOpen(false);
      reload();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)}
        className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center gap-2 shadow hover:brightness-95">
        <Building2 className="w-4 h-4" /> إضافة سنتر جديد
      </button>
    );
  }
  const inputCls2 = "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-bold outline-none focus:ring-2 focus:ring-[var(--brand)]/40";
  return (
    <SectionCard title="إضافة سنتر جديد" icon={<Building2 className="w-4 h-4" />}>
      <div className="space-y-3">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1.5">
            <span className="text-xs font-extrabold text-muted-foreground">اسم السنتر *</span>
            <input className={inputCls2} value={name} onChange={(e) => setName(e.target.value)} placeholder="سنتر النور" />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-extrabold text-muted-foreground">المعرف (اختياري — لينكات اللوج)</span>
            <input dir="ltr" className={cn(inputCls2, "text-left nk-num")} value={slug} onChange={(e) => setSlug(e.target.value.replace(/[^a-zA-Z0-9-]/g, ""))} placeholder="al-nour" />
          </label>
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          <button type="button" onClick={() => setFullCurriculum(true)}
            className={cn("rounded-xl border px-3 py-2.5 text-start text-xs font-bold transition",
              fullCurriculum ? "nk-brand-bg text-white border-transparent shadow" : "border-border hover:bg-muted/60")}>
            المنهج المصري الكاني (Batch 2)
            <span className={cn("block mt-0.5 font-bold", fullCurriculum ? "text-white/85" : "text-muted-foreground")}>
              3 مراحل · 12 صف · شعب/مسارات · 37 مادة بالمصفوفة الكاملة
            </span>
          </button>
          <button type="button" onClick={() => setFullCurriculum(false)}
            className={cn("rounded-xl border px-3 py-2.5 text-start text-xs font-bold transition",
              !fullCurriculum ? "nk-brand-bg text-white border-transparent shadow" : "border-border hover:bg-muted/60")}>
            السلّم القياسي المبسط
            <span className={cn("block mt-0.5 font-bold", !fullCurriculum ? "text-white/85" : "text-muted-foreground")}>
              3 مراحل · 12 صف · مواد أساسية — للمجموعات العادية
            </span>
          </button>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1.5">
            <span className="text-xs font-extrabold text-muted-foreground">مدير للسنتر (اختياري — اسم المستخدم)</span>
            <input dir="ltr" className={cn(inputCls2, "text-left nk-num")} value={mgrUser} onChange={(e) => setMgrUser(e.target.value.trim().toLowerCase())} placeholder="nour-manager" />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-extrabold text-muted-foreground">كلمة سر المدير (8+ حروف وأرقام — لو كتبت اسم مستخدم)</span>
            <input dir="ltr" type="password" className={cn(inputCls2, "text-left nk-num")} value={mgrPass} onChange={(e) => setMgrPass(e.target.value)} placeholder="••••••••" />
          </label>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={submit} disabled={busy}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center gap-2 shadow disabled:opacity-60">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Building2 className="w-4 h-4" />}
            اعمل السنتر
          </button>
          <button onClick={() => setOpen(false)} disabled={busy}
            className="text-sm font-bold text-muted-foreground hover:text-foreground px-3 py-2.5">إلغاء</button>
        </div>
      </div>
    </SectionCard>
  );
}

function AdminAccountsCard({ data, reload }: { data: AdminData; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const admins = data.users.filter((u) => u.role === "ADMIN" && u.centerId === null);

  async function createAdmin() {
    if (busy) return;
    setBusy(true);
    try {
      await api("/api/admin", { method: "POST", body: { action: "admin-create", newUsername: username.trim(), newName: displayName.trim(), newPassword: password } });
      toast.success(`اتعمل حساب الأدمن «${username.trim()}» — ادخل بيه وامسح القديم.`);
      setUsername(""); setDisplayName(""); setPassword("");
      reload();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  async function removeAdmin(id: string, uname: string) {
    if (!confirm(`هتتمسح حساب الأدمن «${uname}» نهائيًا — وسجل العمليات بيفضل باسمه. متأكد؟`)) return;
    try {
      await api("/api/admin", { method: "POST", body: { action: "admin-remove", targetUserId: id } });
      toast.success("الحساب اتمسح، والجلسات اتقفلت.");
      reload();
    } catch { /* toast */ }
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 text-sm font-extrabold border border-border rounded-xl px-4 py-2.5 hover:bg-muted/60">
        <ShieldCheck className="w-4 h-4" /> حسابات الأدمن ({admins.filter((a) => a.isActive).length})
      </button>
    );
  }
  const inputCls2 = "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-bold outline-none focus:ring-2 focus:ring-[var(--brand)]/40";
  return (
    <SectionCard title="حسابات أدمن المنصة" icon={<ShieldCheck className="w-4 h-4" />}>
      <div className="space-y-3">
        <div className="space-y-2">
          {admins.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
              <div>
                <p className="text-sm font-extrabold">{a.name} {!a.isActive && <span className="text-xs font-bold text-rose-600">(غير نشط)</span>}</p>
                <p dir="ltr" className="text-xs font-bold text-muted-foreground nk-num">{a.username}</p>
              </div>
              <button onClick={() => removeAdmin(a.id, a.username)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-600 border border-rose-200 rounded-lg px-2.5 py-1.5 hover:bg-rose-50 dark:border-rose-800 dark:hover:bg-rose-950/40">
                <UserMinus className="w-3.5 h-3.5" /> إزالة
              </button>
            </div>
          ))}
        </div>
        <div className="border-t border-border pt-3 space-y-3">
          <p className="text-xs font-extrabold text-muted-foreground">حساب أدمن جديد — كلمة السر معاك انت بس، مش بتتولد ولا تتخزن في أي لوج:</p>
          <div className="grid gap-3 md:grid-cols-3">
            <input dir="ltr" className={cn(inputCls2, "text-left nk-num")} value={username} onChange={(e) => setUsername(e.target.value.trim().toLowerCase())} placeholder="اسم المستخدم الجديد" />
            <input className={inputCls2} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="اسم صاحب الحساب" />
            <input dir="ltr" type="password" className={cn(inputCls2, "text-left nk-num")} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="كلمة سر (8+ حروف وأرقام)" />
          </div>
          <div className="flex items-center gap-2">
            <button onClick={createAdmin} disabled={busy || !username || !displayName || !password}
              className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center gap-2 shadow disabled:opacity-60">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              أنشئ الحساب
            </button>
            <button onClick={() => setOpen(false)} disabled={busy}
              className="text-sm font-bold text-muted-foreground hover:text-foreground px-3 py-2.5">إقفال</button>
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

// ============================= الحسابات — كل حسابات المنصة في شاشة واحدة =============================
// أدمن المنصة + موظفو كل سنتر (مدير/استقبال/حساب مدرس) + مدرسو بورتال المدرس.
// كلمات السر متخزنة scrypt — مش ممكن تتعرض، البديل: تعيين كلمة سر جديدة (توليد قوي أو يدوي).

const ACCOUNT_ROLE_LABEL: Record<string, string> = {
  ADMIN: "أدمن المنصة", MANAGER: "مدير", RECEPTIONIST: "استقبال", TEACHER: "مدرس",
};

function PasswordSetDialog({ target, onClose, onSaved }: {
  target: AdminData["users"][number];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [mode, setMode] = useState<"generate" | "manual">("generate");
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [generated, setGenerated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // إجبار تغيير الكلمة المؤقتة عند أول دخول (brief الإنتاج ١.٢) — افتراضيًا مفعّل
  const [mustChange, setMustChange] = useState(true);

  async function save() {
    if (busy) return;
    if (mode === "manual" && manual.length < 8) { toast.error("كلمة السر لازم 8 حروف على الأقل (حروف وأرقام)."); return; }
    if (mode === "manual" && (!/[A-Za-z]/.test(manual) || !/\d/.test(manual))) { toast.error("كلمة السر لازم فيها حروف وأرقام."); return; }
    setBusy(true);
    try {
      const res = await api<{ ok: boolean; password?: string }>("/api/admin", {
        method: "POST",
        body: { action: "admin-set-password", targetUserId: target.id, mustChange, ...(mode === "generate" ? { generate: true } : { newPassword: manual }) },
      });
      if (mode === "generate" && res.password) {
        setGenerated(res.password);
        toast.success(`كلمة سر «${target.username}» اتغيرت — انقلها دلوقتي، مش هتتعرض تاني.`);
      } else {
        toast.success(`كلمة سر «${target.username}» اتحدثت، وجلساته القديمة اتقفلت.`);
        onSaved(); onClose();
      }
    } catch { /* toast */ } finally { setBusy(false); }
  }

  async function copyPw() {
    if (!generated) return;
    try { await navigator.clipboard.writeText(generated); setCopied(true); toast.success("اتنسخت."); } catch { /* ignore */ }
  }

  if (generated) {
    return (
      <Dialog open onOpenChange={(o) => { if (!o) { onSaved(); onClose(); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>كلمة السر الجديدة لـ {target.name}</DialogTitle>
            <DialogDescription>انقلها أو اكتبها دلوقتي — دي آخر مرة بتتعرض، ومش هتتخزن في أي لوج.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-xl border-2 border-dashed border-[var(--brand)]/50 bg-muted/40 px-3 py-3">
              <code dir="ltr" className="flex-1 text-lg font-extrabold tracking-wider text-left nk-num break-all">{generated}</code>
              <button onClick={copyPw}
                className={cn("shrink-0 inline-flex items-center gap-1.5 text-xs font-extrabold rounded-lg px-3 py-2 border",
                  copied ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "nk-brand-bg-soft nk-brand-text border-transparent")}>
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "اتنسخت" : "نسخ"}
              </button>
            </div>
            <p className="text-xs font-bold text-muted-foreground">المستخدم هيدخل بيها من صفحة الدخول باسم المستخدم <span dir="ltr" className="nk-num">{target.username}</span>. الجلسات القديمة بتاعته اتقفلت فورًا{mustChange ? " — وأول دخول هيعترضه ويطلب كلمة سر جديدة من عنده." : "."}</p>
            <button onClick={() => { onSaved(); onClose(); }}
              className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm shadow">تم — اقفل</button>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const inputCls2 = "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-bold outline-none focus:ring-2 focus:ring-[var(--brand)]/40";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>تعيين كلمة سر — {target.name}</DialogTitle>
          <DialogDescription>
            كلمة السر الحالية مشفّرة (scrypt) ومش ممكن تتقرأ أو تتعرض — إعادة التعيين هي الطريقة الوحيدة.
            الحساب: <span dir="ltr" className="nk-num">{target.username}</span> ({ACCOUNT_ROLE_LABEL[target.role] ?? target.role} · {target.centerName}).
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setMode("generate")}
              className={cn("rounded-xl border px-3 py-2.5 text-sm font-extrabold transition",
                mode === "generate" ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground hover:bg-muted/60")}>
              توليد قوي تلقائي
            </button>
            <button onClick={() => setMode("manual")}
              className={cn("rounded-xl border px-3 py-2.5 text-sm font-extrabold transition",
                mode === "manual" ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground hover:bg-muted/60")}>
              اكتبها بنفسك
            </button>
          </div>
          {mode === "generate"
            ? <p className="text-xs font-bold text-muted-foreground">هيتولد 16 خانة (حروف وأرقام بدون أحرف متشابهة) — هيتعرض لك مرة واحدة بزر نسخ.</p>
            : <input dir="ltr" type="text" autoComplete="off" className={cn(inputCls2, "text-left nk-num")} value={manual}
                onChange={(e) => setManual(e.target.value)} placeholder="كلمة سر (8+ حروف وأرقام)" />}
          <label className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/30 px-3 py-2.5 cursor-pointer">
            <input type="checkbox" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[var(--brand)]" />
            <span className="text-xs font-bold leading-relaxed">
              إجبار تغييرها عند أول دخول
              <span className="block text-[11px] font-bold text-muted-foreground">المستخدم مش هيوصل لأي شاشة قبل ما يكتب كلمة سر جديدة من عنده.</span>
            </span>
          </label>
          <div className="flex items-center gap-2">
            <button onClick={save} disabled={busy || (mode === "manual" && !manual)}
              className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center justify-center gap-2 shadow disabled:opacity-60">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
              تعيين كلمة السر
            </button>
            <button onClick={onClose} disabled={busy}
              className="text-sm font-bold text-muted-foreground hover:text-foreground px-3 py-2.5">إلغاء</button>
          </div>
          <p className="text-[11px] font-bold text-muted-foreground">بمجرد التعيين: كل جلسات الحساب المفتوحة بتتقفل فورًا، والعملية بتتسجل في سجل العمليات (بدون كلمة السر نفسها).</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** إنشاء حساب مدير/موظف لسنتر من لوحة الأدمن — كلمة سر مؤقتة تظهر مرة واحدة + إجبار تغييرها عند أول دخول */
function CreateStaffDialog({ center, onClose, onSaved }: {
  center: { id: string; name: string };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<"MANAGER" | "RECEPTIONIST">("MANAGER");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ username: string; password: string; role: string } | null>(null);
  const [copiedPw, setCopiedPw] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const loginUrl = `${window.location.origin}/login`;

  async function create() {
    if (busy) return;
    if (name.trim().length < 3) { toast.error("اكتب اسم صاحب الحساب (3 حروف على الأقل)."); return; }
    if (!/^[a-z0-9_.]{3,20}$/.test(username)) { toast.error("اسم المستخدم: حروف إنجليزية أو أرقام (3-20 حرف) من غير مسافات."); return; }
    setBusy(true);
    try {
      const res = await api<{ ok: boolean; password: string; staff: { username: string; role: string } }>("/api/admin", {
        method: "POST",
        body: { action: "center-create-staff", centerId: center.id, name: name.trim(), username, role, generate: true },
      });
      setDone({ username: res.staff.username, password: res.password, role: res.staff.role });
      toast.success(`حساب «${username}» اتأنشى لـ${center.name} — انقل كلمة السر المؤقتة دلوقتي.`);
    } catch { /* toast */ } finally { setBusy(false); }
  }

  async function copyText(text: string, which: "pw" | "link") {
    try {
      await navigator.clipboard.writeText(text);
      if (which === "pw") setCopiedPw(true); else setCopiedLink(true);
      toast.success("اتنسخت.");
    } catch { /* ignore */ }
  }

  if (done) {
    return (
      <Dialog open onOpenChange={(o) => { if (!o) { onSaved(); onClose(); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>حساب جاهز — {center.name}</DialogTitle>
            <DialogDescription>الكلمة المؤقتة بتتعرض مرة واحدة دي بس — انقلها أو اكتبها دلوقتي، ومش هتتخزن في أي لوج.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-sm font-bold">
              <span className="text-muted-foreground">اسم الدخول: </span>
              <span dir="ltr" className="nk-num">{done.username}</span>
              <span className="text-muted-foreground"> — الدور: </span>{ACCOUNT_ROLE_LABEL[done.role] ?? done.role}
            </div>
            <div className="flex items-center gap-2 rounded-xl border-2 border-dashed border-[var(--brand)]/50 bg-muted/40 px-3 py-3">
              <code dir="ltr" className="flex-1 text-lg font-extrabold tracking-wider text-left nk-num break-all">{done.password}</code>
              <button onClick={() => copyText(done.password, "pw")}
                className={cn("shrink-0 inline-flex items-center gap-1.5 text-xs font-extrabold rounded-lg px-3 py-2 border",
                  copiedPw ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "nk-brand-bg-soft nk-brand-text border-transparent")}>
                {copiedPw ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedPw ? "اتنسخت" : "نسخ"}
              </button>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-border px-3 py-2.5">
              <code dir="ltr" className="flex-1 text-xs font-bold text-left nk-num truncate">{loginUrl}</code>
              <button onClick={() => copyText(loginUrl, "link")}
                className={cn("shrink-0 inline-flex items-center gap-1.5 text-xs font-extrabold rounded-lg px-3 py-2 border",
                  copiedLink ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "border-border text-muted-foreground hover:bg-muted/60")}>
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                نسخ رابط الدخول
              </button>
            </div>
            <p className="text-xs font-bold text-muted-foreground leading-relaxed">
              أول دخول هيعترضه بورتال النظام ويطلب منه كلمة سر جديدة من عنده — لحد ما يغيّرها مش هيوصل لأي شاشة.
            </p>
            <button onClick={() => { onSaved(); onClose(); }}
              className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm shadow">تم — اقفل</button>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const inputCls3 = "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-bold outline-none focus:ring-2 focus:ring-[var(--brand)]/40";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>إنشاء حساب موظف — {center.name}</DialogTitle>
          <DialogDescription>
            حساب مدير أو استقبال يدخل من <span dir="ltr" className="nk-num">/login</span>. كلمة سر قوية هتتولد وبتتعرض لك مرة واحدة، والمستخدم مُجبر يغيّرها عند أول دخول.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-2">
            <input className={inputCls3} value={name} onChange={(e) => setName(e.target.value)} placeholder="اسم صاحب الحساب (اسم شخص حقيقي)" />
            <input dir="ltr" className={cn(inputCls3, "text-left nk-num")} value={username}
              onChange={(e) => setUsername(e.target.value.trim().toLowerCase())} placeholder="اسم الدخول (username)" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setRole("MANAGER")}
              className={cn("rounded-xl border px-3 py-2.5 text-sm font-extrabold transition",
                role === "MANAGER" ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground hover:bg-muted/60")}>
              مدير السنتر
            </button>
            <button onClick={() => setRole("RECEPTIONIST")}
              className={cn("rounded-xl border px-3 py-2.5 text-sm font-extrabold transition",
                role === "RECEPTIONIST" ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground hover:bg-muted/60")}>
              موظف استقبال
            </button>
          </div>
          {role === "MANAGER" && (
            <p className="text-[11px] font-bold text-muted-foreground">السنتر الواحد عليه مدير نشط واحد بس — لو موجود، استخدم «تعيين كلمة سر» من قايمة الحسابات بدل إنشاء جديد.</p>
          )}
          <div className="flex items-center gap-2">
            <button onClick={create} disabled={busy || !name || !username}
              className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center justify-center gap-2 shadow disabled:opacity-60">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              أنشئ الحساب وولّد الكلمة
            </button>
            <button onClick={onClose} disabled={busy}
              className="text-sm font-bold text-muted-foreground hover:text-foreground px-3 py-2.5">إلغاء</button>
          </div>
          <p className="text-[11px] font-bold text-muted-foreground">العملية بتتسجل في سجل العمليات باسمك (بدون أي كلمة سر) — والحساب الجديد يقدر يتوقف أو يتفتح من نفس الشاشة.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AccountRow({ u, onSetPw, onSupport, onToggle, onRemove, onRename, onEditUsername, onTransfer, onLinkTeacher, busyId }: {
  u: AdminData["users"][number];
  onSetPw: () => void;
  onSupport: (() => void) | null;
  onToggle: (() => void) | null;
  onRemove: (() => void) | null;
  onRename?: (() => void) | null;
  onEditUsername?: (() => void) | null;
  onTransfer?: (() => void) | null;
  onLinkTeacher?: (() => void) | null;
  busyId: string | null;
}) {
  const busy = busyId === u.id;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-sm font-extrabold flex items-center gap-1.5 flex-wrap">
          {u.name}
          <Chip className="nk-brand-bg-soft nk-brand-text">{ACCOUNT_ROLE_LABEL[u.role] ?? u.role}</Chip>
          {!u.isActive && <Chip className="bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300">موقوف</Chip>}
          {u.mustChangePassword && <Chip className="bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300">كلمة سر مؤقتة</Chip>}
          {u.role === "TEACHER" && u.teacherRefName && <span className="text-[11px] font-bold text-muted-foreground">مرتبط بالمدرس: {u.teacherRefName}</span>}
        </p>
        <p dir="ltr" className="text-xs font-bold text-muted-foreground nk-num text-left">{u.username}</p>
      </div>
      <div className="flex items-center gap-1.5 flex-wrap">
        <button onClick={onSetPw} disabled={busy}
          className="inline-flex items-center gap-1.5 text-xs font-extrabold nk-brand-text border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted/60">
          <ShieldCheck className="w-3.5 h-3.5" /> تعيين كلمة سر
        </button>
        {onRename && (
          <button onClick={onRename} disabled={busy}
            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted/60">
            تعديل الاسم
          </button>
        )}
        {onEditUsername && (
          <button onClick={onEditUsername} disabled={busy}
            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted/60">
            <AtSign className="w-3.5 h-3.5" /> اسم الدخول
          </button>
        )}
        {onTransfer && (
          <button onClick={onTransfer} disabled={busy}
            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted/60">
            <ArrowLeftRight className="w-3.5 h-3.5" /> نقل لسنتر
          </button>
        )}
        {onLinkTeacher && (
          <button onClick={onLinkTeacher} disabled={busy}
            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted/60">
            <Link2 className="w-3.5 h-3.5" /> {u.teacherRefName ? "تبديل/فك ربط المدرس" : "ربط بمدرس"}
          </button>
        )}
        {onSupport && (
          <button onClick={onSupport} disabled={busy}
            className="inline-flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted/60">
            <LifeBuoy className="w-3.5 h-3.5" /> دخول دعم
          </button>
        )}
        {onToggle && (
          <button onClick={onToggle} disabled={busy}
            className={cn("inline-flex items-center gap-1.5 text-xs font-extrabold border rounded-lg px-2.5 py-1.5",
              u.isActive ? "text-amber-700 border-amber-200 hover:bg-amber-50 dark:text-amber-300 dark:border-amber-800/60 dark:hover:bg-amber-950/40" : "text-emerald-700 border-emerald-200 hover:bg-emerald-50 dark:text-emerald-300 dark:border-emerald-800/60 dark:hover:bg-emerald-950/40")}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCog className="w-3.5 h-3.5" />}
            {u.isActive ? "إيقاف" : "تفعيل"}
          </button>
        )}
        {onRemove && (
          <button onClick={onRemove} disabled={busy}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-600 border border-rose-200 rounded-lg px-2.5 py-1.5 hover:bg-rose-50 dark:border-rose-800 dark:hover:bg-rose-950/40">
            <UserMinus className="w-3.5 h-3.5" /> إزالة
          </button>
        )}
      </div>
    </div>
  );
}

export function AdminAccountsView({ data, reload }: { data: AdminData | null; reload: () => void }) {
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState<"ALL" | "ADMIN" | "MANAGER" | "RECEPTIONIST" | "TEACHER">("ALL");
  const [pwFor, setPwFor] = useState<AdminData["users"][number] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [supportFor, setSupportFor] = useState<AdminData["users"][number] | null>(null);
  const [supportReason, setSupportReason] = useState("");
  const [supportBusy, setSupportBusy] = useState(false);
  // إنشاء حساب مدير/موظف لسنتر من نفس الشاشة (brief الإنتاج ١.٢)
  const [staffFor, setStaffFor] = useState<{ id: string; name: string } | null>(null);

  const norm = (s: string) => s.trim().toLowerCase();
  const matchQ = (name: string, username: string) => !norm(q) || name.includes(norm(q)) || username.includes(norm(q));
  const roleOk = (r: string) => roleFilter === "ALL" || r === roleFilter;

  const admins = data?.users.filter((u) => u.role === "ADMIN" && u.centerId === null && matchQ(u.name, u.username) && roleOk("ADMIN")) ?? [];
  const staffAll = data?.users.filter((u) => u.centerId !== null && matchQ(u.name, u.username) && roleOk(u.role)) ?? [];
  const staffByCenter = new Map<string, AdminData["users"]>();
  for (const u of staffAll) { (staffByCenter.get(u.centerId) ?? staffByCenter.set(u.centerId, []).get(u.centerId))!.push(u); }
  const teachersAll = data?.teachers.filter((tc) => matchQ(tc.name, tc.staffUsername ?? "") && (roleFilter === "ALL" || roleFilter === "TEACHER")) ?? [];
  const teachersByCenter = new Map<string, AdminData["teachers"]>();
  for (const tc of teachersAll) { (teachersByCenter.get(tc.centerId) ?? teachersByCenter.set(tc.centerId, []).get(tc.centerId))!.push(tc); }

  async function startSupport() {
    if (!supportFor) return;
    setSupportBusy(true);
    try {
      await api("/api/admin", { method: "POST", body: { action: "support-start", targetUserId: supportFor.id, reason: supportReason } });
      toast.success(`دخلت باسم ${supportFor.name}، جلسة دعم 30 دقيقة. اضغط «خروج من الدعم» فوق للرجوع.`);
      window.location.reload();
    } catch { /* toast */ } finally { setSupportBusy(false); }
  }

  async function toggleActive(u: AdminData["users"][number]) {
    if (!confirm(`${u.isActive ? "إيقاف" : "تفعيل"} حساب «${u.username}»؟ ${u.isActive ? "مش هيعرف يسجل دخول." : "هيرجع يقدر يدخل."}`)) return;
    setBusyId(u.id);
    try {
      await api("/api/admin", { method: "POST", body: { action: "set-user-status", targetUserId: u.id, userStatus: !u.isActive } });
      toast.success("تم، ومسجل في سجل العمليات.");
      reload();
    } catch { /* toast */ } finally { setBusyId(null); }
  }

  async function removeAdmin(id: string, uname: string) {
    if (!confirm(`هتتمسح حساب الأدمن «${uname}» نهائيًا — وسجل العمليات بيفضل باسمه. متأكد؟`)) return;
    setBusyId(id);
    try {
      await api("/api/admin", { method: "POST", body: { action: "admin-remove", targetUserId: id } });
      toast.success("الحساب اتمسح، والجلسات اتقفلت.");
      reload();
    } catch { /* toast */ } finally { setBusyId(null); }
  }

  async function renameUser(u: AdminData["users"][number]) {
    const newName = window.prompt(`الاسم المعروض الجديد لـ ${u.username} (دلوقتي: ${u.name})`, u.name);
    if (!newName || newName.trim().length < 3) return;
    setBusyId(u.id);
    try {
      await api("/api/admin", { method: "POST", body: { action: "set-user-name", targetUserId: u.id, newName: newName.trim() } });
      toast.success("الاسم اتحدث ومسجل في سجل العمليات.");
      reload();
    } catch { /* toast */ } finally { setBusyId(null); }
  }

  // مراجعة 28/12 13:20 — تغيير اسم الدخول
  async function editUsername(u: AdminData["users"][number]) {
    const nu = window.prompt(`اسم الدخول الجديد لـ ${u.name} (دلوقتي: ${u.username}) — حروف إنجليزية/أرقام من غير مسافات`, u.username);
    if (!nu || !nu.trim() || nu.trim() === u.username) return;
    setBusyId(u.id);
    try {
      await api("/api/admin", { method: "POST", body: { action: "set-user-username", targetUserId: u.id, newUsername: nu.trim() } });
      toast.success("اسم الدخول اتغير — الدخول الجاي بالاسم الجديد، ومسجل في سجل العمليات.");
      reload();
    } catch { /* toast */ } finally { setBusyId(null); }
  }

  // نقل حساب بين سنترات — دايلوج اختيار السنتر الهدف
  const [transferFor, setTransferFor] = useState<AdminData["users"][number] | null>(null);
  const [transferTo, setTransferTo] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);
  async function doTransfer() {
    if (!transferFor || !transferTo) return;
    const toName = data?.centers.find((c) => c.id === transferTo)?.name ?? "";
    if (!confirm(`نقل حساب «${transferFor.username}» لـ«${toName}»؟\nالحساب (اسم الدخول والكلمة والصلاحيات) بينتقل، وارتباطات البيانات في السنتر القديم بتفضل مكانها — والنقل بيتسجل في سجل العمليات.`)) return;
    setTransferBusy(true);
    try {
      await api("/api/admin", { method: "POST", body: { action: "transfer-user-center", targetUserId: transferFor.id, toCenterId: transferTo } });
      toast.success(`الحساب اتنقل لـ${toName} — ومدوّن في سجل العمليات.`);
      setTransferFor(null); setTransferTo("");
      reload();
    } catch { /* toast */ } finally { setTransferBusy(false); }
  }

  // ربط/فك ربط حساب مدرس بمدرس من الجدول
  const [linkFor, setLinkFor] = useState<AdminData["users"][number] | null>(null);
  const [linkTo, setLinkTo] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);
  const linkTeachers = linkFor ? (data?.teachers ?? []).filter((tc) => tc.centerId === linkFor.centerId) : [];
  async function doLink(unlinkOnly = false) {
    if (!linkFor) return;
    const ref = unlinkOnly || !linkTo ? "" : linkTo;
    setLinkBusy(true);
    try {
      const res = await api<{ teacherName?: string }>("/api/admin", { method: "POST", body: { action: "link-teacher-ref", targetUserId: linkFor.id, teacherRefId: ref } });
      toast.success(ref ? `الحساب اتربط بالمدرس ${res.teacherName ?? ""} — ومسجل في سجل العمليات.` : "الربط اتفك — الحساب هيشوف جدول السنتر كله.");
      setLinkFor(null); setLinkTo("");
      reload();
    } catch { /* toast */ } finally { setLinkBusy(false); }
  }

  if (!data) return <Loading />;
  const totalAccounts = data.users.length;

  return (
    <div className="space-y-4">
      <PageHeader title="الحسابات" subtitle="كل حسابات المنصة: أدمن المنصة، موظفو السنترات، وحسابات المدرسين — بأسماء الدخول وكلمات السر" />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="كل الحسابات" value={totalAccounts} tone="brand" icon={<Users className="w-4 h-4" />} />
        <Stat label="أدمن المنصة" value={data.users.filter((u) => u.role === "ADMIN" && u.centerId === null).length} icon={<ShieldCheck className="w-4 h-4" />} />
        <Stat label="موظفو السنترات" value={data.users.filter((u) => u.centerId !== null).length} icon={<UserCog className="w-4 h-4" />} />
        <Stat label="مدرسو البورتال" value={data.teachers.length} icon={<Presentation className="w-4 h-4" />} />
      </div>

      <SectionCard title="بحث وفلترة" icon={<MoreHorizontal className="w-4 h-4" />}>
        <div className="space-y-3">
          <input className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-bold outline-none focus:ring-2 focus:ring-[var(--brand)]/40"
            value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بالاسم أو اسم المستخدم…" />
          <div className="flex gap-2 flex-wrap">
            {([["ALL", "الكل"], ["ADMIN", "أدمن المنصة"], ["MANAGER", "مدير"], ["RECEPTIONIST", "استقبال"], ["TEACHER", "مدرس"]] as const).map(([k, label]) => (
              <button key={k} onClick={() => setRoleFilter(k)}
                className={cn("rounded-full border px-3.5 py-1.5 text-xs font-extrabold transition",
                  roleFilter === k ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground hover:bg-muted/60")}>
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs font-bold text-muted-foreground leading-relaxed">
            كلمات السر متخزنة مشفّرة (scrypt) — الحساب بيتخزن عنده بصمة مش النص، فمفيش طريقة تقنية تعرض الكلمة الحالية.
            البديل الآمن: زر «تعيين كلمة سر» بيولّد كلمة قوية ويعرضها لك مرة واحدة، أو اكتبها بنفسك — والجلسات القديمة بتتقفل فورًا.
          </p>
        </div>
      </SectionCard>

      <SectionCard title={`أدمن المنصة (${admins.length})`} icon={<ShieldCheck className="w-4 h-4" />}>
        <div className="space-y-2">
          {admins.length === 0 && <EmptyState icon={<ShieldCheck className="w-8 h-8" />} title="مفيش نتائج" hint="غير الفلتر أو البحث." />}
          {admins.map((u) => (
            <AccountRow key={u.id} u={u} busyId={busyId}
              onSetPw={() => setPwFor(u)}
              onRename={() => renameUser(u)}
              onSupport={null}
              onToggle={null}
              onRemove={() => removeAdmin(u.id, u.username)} />
          ))}
        </div>
      </SectionCard>

      <SectionCard title={`موظفو السنترات (${staffAll.length})`} icon={<UserCog className="w-4 h-4" />}>
        <div className="space-y-4">
          {staffAll.length === 0 && <EmptyState icon={<UserCog className="w-8 h-8" />} title="مفيش نتائج" hint="غير الفلتر أو البحث." />}
          {[...staffByCenter.entries()].map(([centerId, list]) => {
            const centerName = list[0]?.centerName ?? data.centers.find((c) => c.id === centerId)?.name ?? "—";
            return (
              <div key={centerId} className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-extrabold">{centerName}</h4>
                  <Chip className="bg-muted text-muted-foreground">{list.length} {list.length === 1 ? "حساب" : "حسابات"}</Chip>
                  <span className="flex-1" />
                  <button onClick={() => setStaffFor({ id: centerId, name: centerName })}
                    className="inline-flex items-center gap-1.5 text-xs font-extrabold nk-brand-text border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted/60">
                    <UserPlus className="w-3.5 h-3.5" /> إنشاء حساب
                  </button>
                  <button onClick={async () => {
                    try { await navigator.clipboard.writeText(`${window.location.origin}/login`); toast.success("رابط الدخول اتنسخ — ابعتّه لصاحب الحساب."); }
                    catch { toast.error("النسخة من المتصفح مرفوضة — انسخ الرابط يدويًا: /login"); }
                  }}
                    className="inline-flex items-center gap-1.5 text-xs font-extrabold text-muted-foreground border border-border rounded-lg px-2.5 py-1.5 hover:bg-muted/60">
                    <Copy className="w-3.5 h-3.5" /> نسخ رابط الدخول
                  </button>
                </div>
                {list.map((u) => (
                  <AccountRow key={u.id} u={u} busyId={busyId}
                    onSetPw={() => setPwFor(u)}
                    onRename={() => renameUser(u)}
                    onEditUsername={() => editUsername(u)}
                    onTransfer={() => { setTransferFor(u); setTransferTo(""); }}
                    onLinkTeacher={u.role === "TEACHER" ? () => { setLinkFor(u); setLinkTo(u.teacherRefId ?? ""); } : null}
                    onSupport={u.isActive ? () => { setSupportFor(u); setSupportReason(`مساعدة ${u.name} — ${centerName}`); } : null}
                    onToggle={() => toggleActive(u)}
                    onRemove={null} />
                ))}
              </div>
            );
          })}
        </div>
      </SectionCard>

      <SectionCard title={`مدرسو بورتال المدرس (${teachersAll.length})`} icon={<Presentation className="w-4 h-4" />}>
        <div className="space-y-4">
          <p className="text-xs font-bold text-muted-foreground">المدرس بيدخل البورتال بكود 4 أرقام جوه سنتره — من غير إيميل ولا كلمة سر. لو المدرس ليه حساب موظف مربوط، بيدخل التطبيق باسم المستخدم وكلمة سر.</p>
          {teachersAll.length === 0 && <EmptyState icon={<Presentation className="w-8 h-8" />} title="مفيش نتائج" hint="غير الفلتر أو البحث." />}
          {[...teachersByCenter.entries()].map(([centerId, list]) => {
            const centerName = list[0]?.centerName ?? data.centers.find((c) => c.id === centerId)?.name ?? "—";
            return (
              <div key={centerId} className="space-y-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-extrabold">{centerName}</h4>
                  <Chip className="bg-muted text-muted-foreground">{list.length} {list.length === 1 ? "مدرس" : "مدرسين"}</Chip>
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  {list.map((tc) => (
                    <div key={tc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold flex items-center gap-1.5 flex-wrap">
                          {tc.name}
                          {!tc.isActive && <Chip className="bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300">موقوف</Chip>}
                        </p>
                        <p className="text-xs font-bold text-muted-foreground">
                          كود الدخول: <span dir="ltr" className="nk-num font-extrabold">{tc.loginCode ?? "—"}</span>
                          {tc.staffUsername ? <> · حساب موظف: <span dir="ltr" className="nk-num font-extrabold">{tc.staffUsername}</span>{tc.staffActive === false ? " (موقوف)" : ""}</> : " · مفيش حساب موظف مربوط"}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>

      {pwFor && <PasswordSetDialog target={pwFor} onClose={() => setPwFor(null)} onSaved={reload} />}

      {/* نقل حساب بين سنترات (مراجعة 28/12 13:20-٤) */}
      <Dialog open={!!transferFor} onOpenChange={(o) => { if (!o) setTransferFor(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>نقل حساب — {transferFor?.name}</DialogTitle>
            <DialogDescription>
              اسم الدخول وكلمة السر والصلاحيات والأقسام بينتقلوا مع الحساب. ارتباطات البيانات (مجموعات المدرس وتسجيلاته ومستحقاته في السنتر القديم) بتفضل مكانها — ولو حساب مدرس مربوط، الربط بيفك وتقدر تربطه بمدرس في السنتر الجديد من زر «ربط بمدرس».
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-extrabold text-muted-foreground">السنتر الهدف</span>
              <select
                className="w-full h-11 rounded-xl border border-input bg-card px-3 text-sm font-bold"
                value={transferTo}
                onChange={(e) => setTransferTo(e.target.value)}>
                <option value="">اختار السنتر…</option>
                {(data?.centers ?? []).filter((c) => c.id !== transferFor?.centerId).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              {transferFor?.role === "MANAGER" && <span className="block text-[11px] font-bold text-muted-foreground">السنتر الهدف لازم يكون من غير مدير نشط — لو عليه مدير النقل هيترد.</span>}
            </label>
            <div className="flex items-center gap-2">
              <button onClick={doTransfer} disabled={transferBusy || !transferTo}
                className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center justify-center gap-2 shadow disabled:opacity-60">
                {transferBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowLeftRight className="w-4 h-4" />} انقل الحساب
              </button>
              <button onClick={() => setTransferFor(null)} disabled={transferBusy} className="text-sm font-bold text-muted-foreground hover:text-foreground px-3 py-2.5">إلغاء</button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ربط/فك ربط حساب مدرس بمدرس (مراجعة 28/12 13:20-٥) */}
      <Dialog open={!!linkFor} onOpenChange={(o) => { if (!o) setLinkFor(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>ربط حساب مدرس — {linkFor?.name}</DialogTitle>
            <DialogDescription>الحساب بيشوف جدول المدرس المرتبط به بس. كل مدرس مربوط بحساب واحد — والربط بيتمسح لو الحساب اتنقل لسنتر تاني.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-extrabold text-muted-foreground">المدرس من جدول السنتر</span>
              <select
                className="w-full h-11 rounded-xl border border-input bg-card px-3 text-sm font-bold"
                value={linkTo}
                onChange={(e) => setLinkTo(e.target.value)}>
                <option value="">— من غير ربط —</option>
                {linkTeachers.map((tc) => (
                  <option key={tc.id} value={tc.id}>{tc.name}{tc.staffUsername && tc.staffUsername !== linkFor?.username ? " (مربوط بحساب تاني)" : ""}</option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <button onClick={() => doLink(false)} disabled={linkBusy}
                className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center justify-center gap-2 shadow disabled:opacity-60">
                {linkBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />} {linkTo ? "اربط" : "سيبه من غير ربط"}
              </button>
              {linkFor?.teacherRefId && (
                <button onClick={() => doLink(true)} disabled={linkBusy}
                  className="text-sm font-extrabold text-amber-700 border border-amber-200 rounded-xl px-3.5 py-2.5 hover:bg-amber-50 disabled:opacity-60">
                  فك الربط
                </button>
              )}
              <button onClick={() => setLinkFor(null)} disabled={linkBusy} className="text-sm font-bold text-muted-foreground hover:text-foreground px-3 py-2.5">إلغاء</button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {staffFor && <CreateStaffDialog center={staffFor} onClose={() => setStaffFor(null)} onSaved={reload} />}

      <Dialog open={!!supportFor} onOpenChange={(o) => { if (!o) setSupportFor(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>دخول دعم باسم {supportFor?.name}</DialogTitle>
            <DialogDescription>هتفتح جلسة 30 دقيقة داخل حساب الموظف من غير ما تشوف كلمة سره — كل حاجة بتتسجل في سجل العمليات.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <input className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-bold outline-none focus:ring-2 focus:ring-[var(--brand)]/40"
              value={supportReason} onChange={(e) => setSupportReason(e.target.value)} placeholder="سبب الجلسة (مثال: مشكلة في الدفع)" />
            <div className="flex items-center gap-2">
              <button onClick={startSupport} disabled={supportBusy || !supportReason.trim()}
                className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm inline-flex items-center justify-center gap-2 shadow disabled:opacity-60">
                {supportBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LifeBuoy className="w-4 h-4" />} ابدأ الجلسة
              </button>
              <button onClick={() => setSupportFor(null)} disabled={supportBusy}
                className="text-sm font-bold text-muted-foreground hover:text-foreground px-3 py-2.5">إلغاء</button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}


/* ============================================================
   Batch 2 Phase 2c+2d — صفحة الانتشار (الـ16 بند قبل/بعد)
   + شاشة صحة البيانات لكل سنتر — فحص بالعين من لوحة الأدمن
============================================================ */
type PropagationData = {
  items: { key: string; name: string; before: string; after: string; stats: { total: number; linked: number; missing: number } }[];
  health: { centerId: string; centerName: string; status: string; clean: boolean; checks: { key: string; label: string; value: number; ok: boolean }[] }[];
};

function AdminPropagationCard() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<PropagationData | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    try {
      setData(await api<PropagationData>("/api/admin/propagation"));
    } catch { /* toast */ }
    setBusy(false);
  }

  if (!open) {
    return (
      <button onClick={() => { setOpen(true); if (!data) load(); }}
        className="inline-flex items-center gap-2 text-sm font-extrabold border border-border rounded-xl px-4 py-2.5 hover:bg-muted/60">
        <Grid3x3 className="w-4 h-4" /> النموذج المترابط وصحة البيانات
      </button>
    );
  }
  return (
    <SectionCard title="النموذج المترابط — الانتشار والصحة" icon={<Grid3x3 className="w-4 h-4" />}>
      {busy && !data ? (
        <Loading />
      ) : !data ? (
        <EmptyState icon={<Grid3x3 className="w-6 h-6" />} title="مفيش بيانات" />
      ) : (
        <div className="space-y-5">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-start text-muted-foreground">
                  <th className="text-start font-extrabold px-2 py-2">البند</th>
                  <th className="text-start font-extrabold px-2 py-2">قبل (القديم)</th>
                  <th className="text-start font-extrabold px-2 py-2">بعد (مصدر الحقيقة)</th>
                  <th className="text-center font-extrabold px-2 py-2">متصل / الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((it) => (
                  <tr key={it.key} className="border-t border-border">
                    <td className="px-2 py-2 font-extrabold">{it.name}</td>
                    <td className="px-2 py-2 text-muted-foreground font-bold">{it.before}</td>
                    <td className="px-2 py-2 font-bold">{it.after}</td>
                    <td className={`px-2 py-2 text-center nk-num font-black ${it.stats.missing > 0 ? "text-amber-600" : "text-emerald-600"}`}>
                      {it.stats.linked} / {it.stats.total}{it.stats.missing > 0 ? ` (ناقص ${it.stats.missing})` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="border-t border-border pt-4">
            <p className="text-sm font-black mb-2">صحة البيانات لكل سنتر</p>
            <div className="space-y-2">
              {data.health.map((h) => (
                <div key={h.centerId} className="rounded-xl border border-border px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-extrabold">
                      {h.centerName}
                      {h.status !== "ACTIVE" && <span className="text-[10px] font-bold text-muted-foreground"> ({h.status})</span>}
                    </p>
                    {h.clean
                      ? <span className="text-[11px] font-black text-emerald-600 inline-flex items-center gap-1"><Check className="w-3.5 h-3.5" /> سليم بالكامل</span>
                      : <span className="text-[11px] font-black text-amber-600">فيه فجوات</span>}
                  </div>
                  {!h.clean && (
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {h.checks.filter((x) => !x.ok).map((x) => (
                        <span key={x.key} className="rounded-full border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 px-2 py-0.5 text-[10.5px] font-extrabold nk-num">
                          {x.label}: {x.value}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <button onClick={() => setOpen(false)} className="text-sm font-bold text-muted-foreground hover:text-foreground px-3 py-1">إقفال</button>
        </div>
      )}
    </SectionCard>
  );
}

/** محرر هوية السنتر من لوحة الأدمن — الاسم/العنوان/التليفون/الوصف (brief العرض ٤.١/٤.٢) */
function IdentityEditor({ detail }: { detail: AdminData["centers"][number] }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: detail.name, address: detail.address ?? "", phone: detail.phone ?? "", slogan: detail.slogan ?? "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setForm({ name: detail.name, address: detail.address ?? "", phone: detail.phone ?? "", slogan: detail.slogan ?? "" });
  }, [detail.id, detail.name, detail.address, detail.phone, detail.slogan]);

  async function save() {
    if (busy) return;
    if (form.name.trim().length < 3) { toast.error("اسم السنتر قصير — 3 حروف على الأقل."); return; }
    setBusy(true);
    try {
      await api("/api/admin", { method: "POST", body: { action: "center-update-info", centerId: detail.id, ...form } });
      toast.success("هوية السنتر اتحدثت ومسجلة في سجل العمليات.");
      setOpen(false);
      setTimeout(() => window.location.reload(), 800);
    } catch { /* toast */ } finally { setBusy(false); }
  }

  const inputCls = "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-bold outline-none focus:ring-2 focus:ring-[var(--brand)]/40";
  if (!open) {
    return (
      <button onClick={() => setOpen(true)}
        className="w-full rounded-xl border border-border px-3.5 py-2.5 text-xs font-extrabold text-muted-foreground hover:bg-muted/60 inline-flex items-center justify-center gap-1.5">
        تعديل هوية السنتر (الاسم والعنوان والوصف)
      </button>
    );
  }
  return (
    <div className="rounded-xl border border-border px-3.5 py-3 space-y-2">
      <p className="text-xs font-extrabold">هوية السنتر</p>
      <input className={inputCls} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="اسم السنتر" />
      <input className={inputCls} value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} placeholder="العنوان" />
      <input dir="ltr" className={cn(inputCls, "text-left nk-num")} value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="التليفون" />
      <input className={inputCls} value={form.slogan} onChange={(e) => setForm((f) => ({ ...f, slogan: e.target.value }))} placeholder="وصف قصير (سطر واحد)" />
      <div className="flex items-center gap-2">
        <button onClick={save} disabled={busy}
          className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl px-3 py-2.5 text-xs shadow disabled:opacity-60 inline-flex items-center justify-center gap-1.5">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} حفظ
        </button>
        <button onClick={() => setOpen(false)} disabled={busy}
          className="text-xs font-bold text-muted-foreground hover:text-foreground px-3 py-2.5">إلغاء</button>
      </div>
    </div>
  );
}

export function AdminCentersView({ data, reload }: { data: AdminData | null; reload: () => void }) {
  const [detail, setDetail] = useState<AdminData["centers"][number] | null>(null);
  const [supportFor, setSupportFor] = useState<AdminData["users"][number] | null>(null);
  const [supportReason, setSupportReason] = useState("");
  const [supportBusy, setSupportBusy] = useState(false);
  const [permFor, setPermFor] = useState<EditorStaff | null>(null);
  const [modsFor, setModsFor] = useState<EditorStaff | null>(null);
  // بذر المنهج المصري الكامل للسنتر (brief الإنتاج ٢.٤) — dry-run ثم تنفيذ، والسيرفر بيرفض لو فيه صفوف
  const [seedBusy, setSeedBusy] = useState(false);

  async function seedCurriculum() {
    if (!detail || seedBusy) return;
    setSeedBusy(true);
    try {
      const dry = await api<{ created: { stages: number; grades: number; streams: number; subjects: number; subjectGrades: number }; skipped: string[] }>(
        "/api/admin", { method: "POST", body: { action: "center-seed-curriculum", centerId: detail.id, dryRun: true } });
      const c = dry.created;
      if (!confirm(
        `الفحص المبدئي لـ«${detail.name}»: هيتضاف ${c.stages} مراحل و${c.grades} صف و${c.streams} شعبة و${c.subjects} مادة و${c.subjectGrades} ربط صف-مادة.\n` +
        `من غير أي طلاب أو مدرسين أو مجموعات. تنفيذ فعلي؟`
      )) return;
      const res = await api<{ created: { stages: number; grades: number; streams: number; subjects: number; subjectGrades: number } }>(
        "/api/admin", { method: "POST", body: { action: "center-seed-curriculum", centerId: detail.id } });
      const r = res.created;
      toast.success(`تم البذر: ${r.grades} صف و${r.subjects} مادة و${r.subjectGrades} ربط — الهيكل الدراسي جاهز.`);
      reload();
    } catch { /* toast */ } finally { setSeedBusy(false); }
  }

  // تنظيف بيانات الاختبار (brief العرض ٢ + الإنتاج ٣.٢/٣.٣): dry-run يطبع القايمة، ثم تنفيذ بالتأكيد
  const [cleanupBusy, setCleanupBusy] = useState(false);
  async function cleanupDemo() {
    if (!detail || cleanupBusy) return;
    setCleanupBusy(true);
    try {
      const dry = await api<{
        plan: { archiveGroups: number; archiveStudents: number; archiveTeachers: number; deleteAnnouncements: number; markNotifs: number; manualReview: number };
        list: {
          groups: { id: string; name: string; students: number; sessions: number }[];
          studentsSafe: { id: string; name: string }[];
          studentsRisky: { id: string; name: string; transactions: number; attendances: number }[];
          teachersSafe: { id: string; name: string }[];
          teachersRisky: { id: string; name: string }[];
          announcements: { id: string; title: string }[];
        };
      }>("/api/admin", { method: "POST", body: { action: "center-cleanup-demo", centerId: detail.id, dryRun: true } });
      const p = dry.plan;
      const l = dry.list;
      const listText = [
        l.groups.length ? `مجموعات هتتعمل أرشيف: ${l.groups.map((g) => `«${g.name}» (${g.students} طالب، ${g.sessions} حصة)`).join("، ")}` : "",
        l.studentsSafe.length ? `طلاب هيتأرشفوا (بدون حركات): ${l.studentsSafe.map((s) => s.name).join("، ")}` : "",
        l.studentsRisky.length ? `طلاب عليهم حركات — قرار يدوي (مش هيتلمسوا أوتوماتيك): ${l.studentsRisky.map((s) => `${s.name} (${s.transactions} حركة مالية، ${s.attendances} حضور)`).join("، ")}` : "",
        l.teachersSafe.length ? `مدرسون هيتأرشفوا: ${l.teachersSafe.map((t) => t.name).join("، ")}` : "",
        l.teachersRisky.length ? `مدرسون لهم ارتباط — قرار يدوي: ${l.teachersRisky.map((t) => t.name).join("، ")}` : "",
        l.announcements.length ? `إعلانات تالفة هتتمسح: ${l.announcements.map((a) => `«${a.title}»`).join("، ")}` : "",
        p.markNotifs ? `${p.markNotifs} إشعار غير مقروء هيُعلّم مقروء` : "",
      ].filter(Boolean).join("\n");
      if (!confirm(`قايمة التنظيف لـ«${detail.name}» (الحذف محصور بالسنتر ده بس):\n\n${listText || "مفيش أي بيانات اختبار — السنتر نضيف."}\n\nتنفيذ؟`)) return;
      const res = await api<{ archivedGroups: number; archivedStudents: number; archivedTeachers: number; deletedAnnouncements: number; markedNotifs: number }>(
        "/api/admin", { method: "POST", body: { action: "center-cleanup-demo", centerId: detail.id } });
      toast.success(`تم التنظيف: ${res.archivedGroups} مجموعة و${res.archivedStudents} طالب و${res.archivedTeachers} مدرس اتأرشفوا، ${res.deletedAnnouncements} إعلان اتمسح، ${res.markedNotifs} إشعار اتقفل.`);
      reload();
    } catch { /* toast */ } finally { setCleanupBusy(false); }
  }


  // تحرير حساب من لوحة المنصة، نفس قواعد المدير بالظبط (مُدفوع في سجل العمليات)
  async function adminUserEdit(action: "set-user-permissions" | "set-user-modules", payload: Record<string, boolean>) {
    const target = action === "set-user-permissions" ? permFor : modsFor;
    if (!target) return;
    try {
      await api("/api/admin", {
        method: "POST",
        body: { action, targetUserId: target.id, ...(action === "set-user-permissions" ? { permissions: payload } : { modules: payload }) },
      });
      toast.success("تم حفظ التعديل، ومسجل في سجل العمليات.");
      setPermFor(null); setModsFor(null);
      reload();
    } catch { /* toast */ }
  }

  async function startSupport() {
    if (!supportFor) return;
    setSupportBusy(true);
    try {
      await api("/api/admin", {
        method: "POST",
        body: { action: "support-start", targetUserId: supportFor.id, reason: supportReason },
      });
      toast.success(`دخلت باسم ${supportFor.name}، جلسة دعم 30 دقيقة. اضغط «خروج من الدعم» فوق للرجوع.`);
      // الجلسة اتبدلت باسم المستخدم → إعادة تحميل التطبيق بتجيب بيانات الجلسة الجديدة
      window.location.reload();
    } catch { /* toast */ } finally { setSupportBusy(false); }
  }

  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <PageHeader title="السناتر" subtitle={`${data.totals.activeCenters} سنتر شغال من ${data.totals.centers}`} />

      {/* ===== Batch 2 — طلبات المالك: إضافة سنتر مباشر + إدارة حسابات الأدمن ===== */}
      <AdminCreateCenterCard reload={reload} />
      <AdminAccountsCard data={data} reload={reload} />
      <AdminPropagationCard />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="عدد السنترات" value={data.totals.centers} tone="brand" icon={<Building2 className="w-4 h-4" />} />
        <Stat label="طلاب فعالين" value={data.totals.totalActiveStudents} icon={<GraduationCap className="w-4 h-4" />} />
        <MoneyStat label="إيراد المنصة" piastres={data.totals.platformRevenue} icon={<Wallet className="w-4 h-4" />} />
        <Stat label="اشتراكات قريبة" value={data.totals.expiringSoon} tone={data.totals.expiringSoon > 0 ? "warning" : "default"} icon={<AlertTriangle className="w-4 h-4" />} />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {data.centers.map((c) => {
          const daysLeft = c.subscription ? Math.ceil((new Date(c.subscription.renewalDate).getTime() - Date.now()) / 86400000) : null;
          return (
            <div key={c.id} className="nk-card rounded-2xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-11 h-11 rounded-2xl grid place-items-center font-extrabold text-white shrink-0"
                    style={{ background: `linear-gradient(135deg, ${darkenForAA(c.primaryColor)}, ${darkenForAA(c.primaryColor)}cc)` }}>
                    {c.name.trim()[0]}
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-extrabold truncate">{c.name}</h3>
                    <p className="text-[11px] text-muted-foreground font-semibold" dir="ltr">@{c.slug}</p>
                  </div>
                </div>
                <Chip className={c.status === "ACTIVE" ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" : "bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300"}>
                  {c.status === "ACTIVE" ? "شغال" : "موقوف"}
                </Chip>
              </div>

              <div className="grid grid-cols-4 gap-2 text-center">
                <MiniStat label="طلاب" value={c.activeStudents} />
                <MiniStat label="مدرسين" value={c.teachers} />
                <MiniStat label="مجموعات" value={c.groups} />
                <MiniStat label="حصص النهاردة" value={c.todaySessions} />
              </div>

              {c.subscription ? (
                <div className="rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-xs font-bold space-y-1">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">الخطة</span>
                    <span>{c.subscription.plan} · {fmt(c.subscription.pricePerStudent)} ج/طالب</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">الفاتورة الشهرية</span>
                    <span className="nk-num">{fmt(c.subscription.currentAmount)} ج ({c.activeStudents} طالب)</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">التجديد</span>
                    <span className={cn(daysLeft !== null && daysLeft <= 10 && "text-amber-700 dark:text-amber-300")}>
                      {formatDateAR(c.subscription.renewalDate)} {daysLeft !== null ? `(${daysLeft} يوم)` : ""}
                    </span>
                  </div>
                  {c.subscription.overLimit && (
                    <p className="text-amber-700 flex items-center gap-1 dark:text-amber-300"><AlertTriangle className="w-3.5 h-3.5" /> عدّى حد الخطة ({c.subscription.maxStudents} طالب)</p>
                  )}
                </div>
              ) : (
                <p className="text-xs font-bold text-rose-600 dark:text-rose-400">ملوش اشتراك</p>
              )}

              <div className="flex gap-2">
                <button onClick={() => setDetail(c)} className="flex-1 rounded-xl border border-border bg-background py-2 text-xs font-extrabold hover:bg-muted/50">
                  التفاصيل
                </button>
                <button
                  onClick={async () => {
                    if (!confirm(c.status === "ACTIVE" ? `توقيف سنتر ${c.name}؟ الستاف مش هيعرف يسجل دخول.` : `تشغيل سنتر ${c.name}؟`)) return;
                    try {
                      await api("/api/admin", { method: "POST", body: { action: "set-status", centerId: c.id, status: c.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" } });
                      toast.success("تم تحديث حالة السنتر.");
                      reload();
                    } catch { /* toast */ }
                  }}
                  className={cn("rounded-xl border py-2 px-3 text-xs font-extrabold",
                    c.status === "ACTIVE" ? "border-rose-200 bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300" : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300")}>
                  {c.status === "ACTIVE" ? "إيقاف" : "تشغيل"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {detail && (
        <Dialog open onOpenChange={() => setDetail(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>{detail.name}، التفاصيل</DialogTitle></DialogHeader>
            <div className="grid grid-cols-2 gap-3">
              <Stat label="طلاب فعالين" value={detail.activeStudents} />
              <Stat label="إجمالي الطلاب (غير مؤرشف)" value={detail.totalStudents} />
              <Stat label="طاقم العمل" value={detail.staff} />
              <MoneyStat label="إيراد الشهر (السنتر)" piastres={detail.monthRevenue} />
            </div>
            <p className="text-xs text-muted-foreground font-semibold">
              مسجل من {formatDateAR(detail.createdAt.slice(0, 10))}{detail.phone ? ` · ${detail.phone}` : ""}
            </p>

            {/* موظفو السنتر + دخول الدعم الفني */}
            <div className="rounded-xl border border-border overflow-hidden">
              <div className="bg-muted/60 px-3.5 py-2.5 text-xs font-extrabold flex items-center gap-1.5">
                <UserCog className="w-3.5 h-3.5" /> موظفو السنتر ({data.users.filter((u) => u.centerId === detail.id).length})
              </div>
              <ul className="divide-y max-h-56 overflow-y-auto nk-scroll">
                {data.users.filter((u) => u.centerId === detail.id).map((u) => (
                  <li key={u.id} className="flex items-center gap-2.5 px-3.5 py-2.5">
                    <span className={cn("w-8 h-8 rounded-full grid place-items-center text-[11px] font-extrabold shrink-0",
                      u.role === "MANAGER" ? "nk-brand-bg-soft nk-brand-text" : "bg-muted text-muted-foreground")}>
                      {u.name.slice(0, 2)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold truncate">{u.name}</p>
                      <p className="text-[11px] text-muted-foreground font-semibold">
                        {u.role === "MANAGER" ? "مدير" : u.role === "TEACHER" ? "مدرس" : "استقبال"} · @{u.username} {!u.isActive && "· موقوف"}
                      </p>
                    </div>
                    {u.role !== "MANAGER" && (
                      <>
                        <button
                          onClick={() => setPermFor({
                            id: u.id, name: u.name, role: u.role,
                            permissions: u.permissions ?? [],
                            moduleGrants: u.moduleGrants ?? {},
                            centerModules: Object.fromEntries(Object.entries(u.modules ?? {}).map(([k, v]) => [k, { enabled: v.enabled }])),
                          })}
                          title="تعديل صلاحيات الحساب"
                          className="shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold bg-amber-50 border border-amber-200 text-amber-700 hover:bg-amber-100 flex items-center gap-1 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" /> صلاحيات
                        </button>
                        <button
                          onClick={() => setModsFor({
                            id: u.id, name: u.name, role: u.role,
                            permissions: u.permissions ?? [],
                            moduleGrants: u.moduleGrants ?? {},
                            centerModules: Object.fromEntries(Object.entries(u.modules ?? {}).map(([k, v]) => [k, { enabled: v.enabled }])),
                          })}
                          title="تعديل الأقسام والميزات للحساب"
                          className="shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold bg-muted border border-border text-muted-foreground hover:bg-muted/70 flex items-center gap-1"
                        >
                          <Grid3x3 className="w-3.5 h-3.5" /> أقسام
                        </button>
                      </>
                    )}
                    {u.isActive && (
                      <button
                        onClick={() => { setSupportFor(u); setSupportReason(""); }}
                        title="دخول باسم المستخدم لمساعدته (30 دقيقة)"
                        className="shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold bg-sky-50 border border-sky-200 text-sky-700 hover:bg-sky-100 flex items-center gap-1 dark:bg-sky-950/40 dark:border-sky-800/60 dark:text-sky-300"
                      >
                        <LifeBuoy className="w-3.5 h-3.5" /> دعم
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            {/* تعديل هوية السنتر + تنظيف بيانات الاختبار + بذر المنهج — كلها من لوحة الأدمن */}
            <IdentityEditor detail={detail} />
            <div className="grid grid-cols-2 gap-2">
              <button onClick={cleanupDemo} disabled={cleanupBusy}
                className="rounded-xl border border-amber-300 bg-amber-50 text-amber-800 font-extrabold rounded-xl px-3 py-2.5 text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-60 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300">
                {cleanupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                تنظيف بيانات الاختبار
              </button>
              <button onClick={seedCurriculum} disabled={seedBusy}
                className="nk-brand-bg text-white font-extrabold rounded-xl px-3 py-2.5 text-xs inline-flex items-center justify-center gap-1.5 shadow disabled:opacity-60">
                {seedBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GraduationCap className="w-3.5 h-3.5" />}
                بذر المنهج الكامل
              </button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {supportFor && (
        <Dialog open onOpenChange={() => !supportBusy && setSupportFor(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-sky-600" /> دخول دعم فني: {supportFor.name}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-3.5">
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs font-bold text-amber-800 leading-relaxed dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-200">
                هتدخل باسم <b>{supportFor.name}</b> (@{supportFor.username}) في سنتر {supportFor.centerName}.
                الجلسة مؤقتة (٣٠ دقيقة) وبانر واضح فوق الشاشة طول الوقت، وكل عملية هتتسجل في سجل التدقيق باسمك وبالسبب ده.
                <b> مفيش أي كلمة سر بتظهر أو بتتخزن.</b>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-bold">سبب الدعم (إجباري)</label>
                <textarea
                  value={supportReason}
                  onChange={(e) => setSupportReason(e.target.value)}
                  rows={2}
                  className="w-full rounded-xl border border-input bg-card px-3.5 py-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder="مثال: العميل بلغ إن الحصص مش بتظهر في الرئيسية، بتحقق من حسابه"
                />
              </div>
              <div className="flex gap-2">
                <button onClick={startSupport} disabled={supportBusy || supportReason.trim().length < 3}
                  className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60 flex items-center justify-center gap-2 text-sm">
                  {supportBusy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <LifeBuoy className="w-4.5 h-4.5" />} ابدأ جلسة الدعم
                </button>
                <button onClick={() => setSupportFor(null)} disabled={supportBusy}
                  className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {permFor && (
        <PermissionsEditorDialog
          staff={permFor}
          onClose={() => setPermFor(null)}
          onSaved={(grants) => adminUserEdit("set-user-permissions", grants)}
        />
      )}

      {modsFor && (
        <StaffModulesEditorDialog
          staff={modsFor}
          onClose={() => setModsFor(null)}
          onSaved={(modules) => adminUserEdit("set-user-modules", modules)}
        />
      )}
    </div>
  );
}

export function AdminSubscriptionsView({ data, reload }: { data: AdminData | null; reload: () => void }) {
  const [renewFor, setRenewFor] = useState<AdminData["centers"][number] | null>(null);
  const [months, setMonths] = useState(1);
  const [busy, setBusy] = useState(false);
  const [historyFor, setHistoryFor] = useState<AdminData["centers"][number] | null>(null);
  const [events, setEvents] = useState<SubEvent[] | null>(null);

  if (!data) return <Loading />;

  async function lifecycle(centerId: string, op: string) {
    if (op === "cancel" && !confirm("متأكد من إلغاء الاشتراك؟ البيانات مش هتتحذف، والقرار بيتسجل.")) return;
    setBusy(true);
    try {
      await api("/api/admin", { method: "POST", body: { action: "sub-lifecycle", centerId, op } });
      toast.success(op === "start-trial" ? "بدأت تجربة 14 يوم" : op === "apply-grace" ? "فترة سماح 7 أيام" : op === "cancel" ? "اتلغى الاشتراك، البيانات محفوظة" : "تم");
      reload();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  async function renew() {
    if (!renewFor?.subscription) return;
    setBusy(true);
    try {
      const res = await api<{ renewalDate: string; amount: number; students: number }>("/api/admin", {
        method: "POST", body: { action: "renew", centerId: renewFor.id, months },
      });
      toast.success(`تم التجديد لحد ${formatDateAR(res.renewalDate)}، فاتورة ${fmt(res.amount)} ج عن ${res.students} طالب.`);
      setRenewFor(null);
      reload();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="الاشتراكات" subtitle="تسعير شرائح AlNokhba Management، 600 ج أساسي (أول 100 طالب) + شرائح تنازلية، والفوترة على كل الطلاب المسجلين غير الأرشيف" />

      {/* قواعد التسعير الثابتة */}
      <div className="nk-card rounded-2xl p-4">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-center">
          <div className="rounded-xl bg-[var(--c-primary)]/10 p-3">
            <div className="nk-num text-lg font-extrabold nk-brand-text">{fmtE(60000)}</div>
            <div className="text-[10px] font-bold text-muted-foreground mt-0.5">أساسي/شهر، أول 100 طالب</div>
          </div>
          {[
            ["101 – 1,000", 4],
            ["1,001 – 2,000", 3],
            ["2,001 – 3,000", 2.5],
            ["3,001 – 10,000", 1.75],
          ].map(([label, unit]) => (
            <div key={label} className="rounded-xl bg-muted/50 p-3">
              <div className="nk-num text-lg font-extrabold">{unit} <span className="text-[10px]">ج/طالب</span></div>
              <div className="text-[10px] font-bold text-muted-foreground mt-0.5 nk-num">{label} طالب</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {data.centers.map((c) => {
          const p = c.pricing;
          const pct = Math.min(100, Math.round(p.usageRatio * 100));
          const sub = c.subscription;
          const eff = sub?.effectiveStatus ?? "NONE";
          const EFF_STYLE: Record<string, { label: string; cls: string }> = {
            TRIAL: { label: "تجريبي", cls: "bg-sky-50 border-sky-200 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300" },
            ACTIVE: { label: "نشط", cls: "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300" },
            GRACE: { label: "فترة سماح", cls: "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300" },
            EXPIRED: { label: "منتهي", cls: "bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300" },
            CANCELLED: { label: "ملغي", cls: "bg-muted border-border text-muted-foreground dark:bg-white/5 dark:border-white/10" },
            NONE: { label: "بدون", cls: "bg-muted border-border text-muted-foreground" },
          };
          const effStyle = EFF_STYLE[eff] ?? EFF_STYLE.NONE;
          return (
            <div key={c.id} className="nk-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-extrabold">{c.name}</h3>
                <span className={cn("text-[10px] font-bold rounded-full border px-2 py-0.5", effStyle.cls)}>{effStyle.label}</span>
              </div>

              {/* تحذير الانتهاء (spec §7) */}
              {sub?.expiringSoon && sub.daysLeft != null && (
                <div className={cn("rounded-xl p-2.5 text-xs font-bold flex items-center gap-2",
                  sub.daysLeft <= 3 ? "bg-rose-100 text-rose-700 dark:text-rose-300" : "bg-amber-100 text-amber-800 dark:text-amber-200")}>
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {sub.daysLeft < 0
                    ? "الاشتراك تجاوز تاريخ التجديد، بيانات السنتر محفوظة، القرار ليك"
                    : `بينتهي بعد ${sub.daysLeft} يوم (${formatDateAR(sub.renewalDate)})`}
                </div>
              )}

              {/* تحذيرات السعة 80% / 95% / الحد */}
              {p.warnLevel !== "NONE" && (
                <div className={`rounded-xl p-2.5 text-xs font-bold flex items-center gap-2 ${
                  p.warnLevel === "LIMIT" ? "bg-red-100 text-red-700"
                  : p.warnLevel === "WARN_95" ? "bg-orange-100 text-orange-700 dark:text-orange-300"
                  : "bg-amber-100 text-amber-800 dark:text-amber-200"
                }`}>
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {p.warnLevel === "LIMIT"
                    ? `وصل الحد الأقصى، ${p.students.toLocaleString("en-EG")} من ${PRICING.hardLimitStudents.toLocaleString("en-EG")} طالب`
                    : p.warnLevel === "WARN_95"
                      ? `قربت توصل الحد الأقصى، ${pct}% من ${PRICING.hardLimitStudents.toLocaleString("en-EG")}`
                      : `استهلاك ${pct}% من حد الـ ${PRICING.hardLimitStudents.toLocaleString("en-EG")} طالب`}
                </div>
              )}

              <div className="rounded-xl bg-muted/40 border border-border p-3.5 space-y-1.5 text-sm">
                <SubRow label="الطلاب المفوترين" value={`${p.students.toLocaleString("en-EG")} طالب (غير الأرشيف)`} />
                {/* تفصيل الفاتورة صف-بصف */}
                <div className="border-t border-border/60 my-1.5" />
                <SubRow label={`أساسي، أول ${p.baseIncludedStudents} طالب`} value={fmtE(p.baseMonthly)} />
                {p.tiers.filter((t) => t.count > 0).map((t) => (
                  <SubRow key={t.label} label={`${t.label} (${t.count.toLocaleString("en-EG")} × ${fmt(t.unit)} ج)`} value={fmtE(t.subtotal)} />
                ))}
                <div className="border-t border-border/60 my-1.5" />
                <SubRow label="الفاتورة الشهرية" value={fmtE(p.total)} highlight />
                <SubRow label="متوسط للطالب" value={`${fmtE(p.avgPerStudent)} / طالب`} />
                <SubRow
                  label="الطالب الجاي هيكلف"
                  value={p.nextStudentUnit === 0 ? "مجاني (جوه الباقة)" : `${fmt(p.nextStudentUnit)} ج`}
                />
              </div>

              {/* شريط الاستهلاك */}
              <div>
                <div className="flex justify-between text-[10px] font-bold text-muted-foreground mb-1">
                  <span>السعة</span><span className="nk-num">{p.students.toLocaleString("en-EG")} / {PRICING.hardLimitStudents.toLocaleString("en-EG")}</span>
                </div>
                <div className="h-2 rounded-full bg-muted overflow-hidden">
                  <div className={`h-full transition ${pct >= 95 ? "bg-red-500" : pct >= 80 ? "bg-orange-400" : "nk-brand-bg"}`} style={{ width: `${pct}%` }} />
                </div>
              </div>

              {c.subscription && <SubRow label="التجديد" value={formatDateAR(c.subscription.renewalDate)} />}

              {/* أدوات دورة الحياة (spec §7)، مفيش أي حذف بيانات */}
              <div className="flex flex-wrap gap-1.5">
                <button onClick={() => { setRenewFor(c); setMonths(1); }}
                  className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-2.5 shadow flex items-center justify-center gap-1.5 text-xs">
                  <RefreshCcw className="w-3.5 h-3.5" /> تجديد
                </button>
                <button onClick={() => lifecycle(c.id, "start-trial")} disabled={busy}
                  className="rounded-xl border border-border bg-background px-3 py-2.5 text-[11px] font-extrabold hover:bg-muted/60 disabled:opacity-50">
                  تجربة
                </button>
                <button onClick={() => lifecycle(c.id, "apply-grace")} disabled={busy}
                  className="rounded-xl border border-border bg-background px-3 py-2.5 text-[11px] font-extrabold hover:bg-muted/60 disabled:opacity-50">
                  سماح
                </button>
                <button onClick={() => lifecycle(c.id, "cancel")} disabled={busy}
                  className="rounded-xl border border-rose-200 bg-background px-3 py-2.5 text-[11px] font-extrabold text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-400">
                  إلغاء
                </button>
                <button onClick={() => setHistoryFor(c)}
                  className="rounded-xl border border-border bg-background px-3 py-2.5 text-[11px] font-extrabold hover:bg-muted/60">
                  السجل
                </button>
              </div>
              <p className="text-[10px] font-bold text-muted-foreground">
                انتهاء/إلغاء الاشتراك عمره ما بيحذف بيانات السنتر، القرار النهائي بتاعك بمسؤولية وتسجيل.
              </p>
            </div>
          );
        })}
      </div>

      {renewFor && (
        <Dialog open onOpenChange={() => setRenewFor(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle className="flex items-center gap-2"><BadgeCheck className="w-5 h-5 nk-brand-text" /> تجديد اشتراك، {renewFor.name}</DialogTitle></DialogHeader>
            <div className="space-y-3.5">
              {/* حساب شفاف من نفس محرك التسعير */}
              {(() => {
                const p = pricingBreakdown(renewFor.totalStudents);
                return (
                  <div className="rounded-xl bg-muted/50 border border-border p-3.5 space-y-1.5 text-sm">
                    <p className="text-xs font-bold text-muted-foreground mb-1">
                      فاتورة الشهر الواحد، {p.students.toLocaleString("en-EG")} طالب (غير الأرشيف):
                    </p>
                    <SubRow label={`أساسي، أول ${p.baseIncludedStudents} طالب`} value={fmtE(p.baseMonthly)} />
                    {p.tiers.filter((t) => t.count > 0).map((t) => (
                      <SubRow key={t.label} label={t.label} value={`${t.count.toLocaleString("en-EG")} × ${fmt(t.unit)} ج = ${fmtE(t.subtotal)}`} />
                    ))}
                    <div className="border-t border-border/60 my-1" />
                    <SubRow label={`الإجمالي × ${months} ${months === 1 ? "شهر" : "شهور"}`} value={fmtE(p.total * months)} highlight />
                  </div>
                );
              })()}
              <div className="space-y-1.5">
                <label className="text-sm font-bold">عدد الشهور</label>
                <div className="flex gap-2">
                  {[1, 3, 6, 12].map((m) => (
                    <button key={m} onClick={() => setMonths(m)}
                      className={cn("flex-1 rounded-xl border-2 py-2.5 text-sm font-extrabold nk-num",
                        months === m ? "nk-brand-bg text-white border-transparent" : "border-input bg-card")}>
                      {m}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={renew} disabled={busy} className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60 flex items-center justify-center gap-2">
                  {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <RefreshCcw className="w-4.5 h-4.5" />} تأكيد التجديد
                </button>
                <button onClick={() => setRenewFor(null)} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* سجل حياة الاشتراك (spec §7) */}
      {historyFor && (() => {
        const loadEvents = async () => {
          setEvents(null);
          try {
            const d = await api<{ events: SubEvent[] }>("/api/admin", {
              method: "POST", body: { action: "sub-events", centerId: historyFor.id },
            });
            setEvents(d.events);
          } catch { setEvents([]); }
        };
        if (events === null) setTimeout(loadEvents, 0);
        return (
          <Dialog open onOpenChange={() => { setHistoryFor(null); setEvents(null); }}>
            <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto nk-scroll">
              <DialogHeader><DialogTitle>سجل الاشتراك، {historyFor.name}</DialogTitle></DialogHeader>
              {!events ? (
                <div className="py-6 text-center"><Loader2 className="w-5 h-5 animate-spin mx-auto" /></div>
              ) : events.length === 0 ? (
                <p className="text-sm font-bold text-muted-foreground text-center py-4">مفيش أحداث مسجلة لسه.</p>
              ) : (
                <div className="space-y-2">
                  {events.map((e) => (
                    <div key={e.id} className="rounded-xl border border-border bg-card p-3 text-sm space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold">{SUB_EVENT_LABEL[e.type] ?? e.type}</span>
                        <span className="text-[10px] font-bold text-muted-foreground nk-num">
                          {formatDateTimeAR(e.createdAt)}
                        </span>
                      </div>
                      {e.amount != null && <p className="text-xs font-bold nk-brand-text">المبلغ: {fmt(e.amount)} ج</p>}
                      {e.note && <p className="text-xs font-bold text-muted-foreground">{e.note}</p>}
                      {e.createdByName && <p className="text-[10px] font-bold text-muted-foreground/70">بواسطة: {e.createdByName}</p>}
                    </div>
                  ))}
                </div>
              )}
            </DialogContent>
          </Dialog>
        );
      })()}
    </div>
  );
}

export function AdminStudentsView({ data }: { data: AdminData | null }) {
  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <PageHeader title="الطلاب" subtitle="عدد الطلاب النشطين في كل سنتر (أساس الفوترة)" />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="إجمالي الطلاب النشطين" value={data.totals.totalActiveStudents} tone="brand" icon={<GraduationCap className="w-4 h-4" />} />
      </div>
      <SectionCard title="الطلاب حسب السنتر" icon={<Users className="w-4 h-4" />}>
        <div className="overflow-x-auto nk-scroll">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="bg-muted/60 border-b">
                <th className="px-3.5 py-3 text-start font-extrabold text-xs">السنتر</th>
                <th className="px-3.5 py-3 text-start font-extrabold text-xs">طلاب نشطين</th>
                <th className="px-3.5 py-3 text-start font-extrabold text-xs">غير مؤرشف</th>
                <th className="px-3.5 py-3 text-start font-extrabold text-xs">مجموعات</th>
                <th className="px-3.5 py-3 text-start font-extrabold text-xs">مدرسين</th>
              </tr>
            </thead>
            <tbody>
              {data.centers.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="px-3.5 py-3 font-bold">{c.name}</td>
                  <td className="px-3.5 py-3 font-extrabold nk-num">{c.activeStudents}</td>
                  <td className="px-3.5 py-3 nk-num text-muted-foreground">{c.totalStudents}</td>
                  <td className="px-3.5 py-3 nk-num">{c.groups}</td>
                  <td className="px-3.5 py-3 nk-num">{c.teachers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-muted-foreground font-semibold mt-3">
          الطالب النشط = حالته "شغال" في السنتر، المؤرشف والمتوقف مبيتحسبوش في الفوترة.
        </p>
      </SectionCard>
    </div>
  );
}

export function AdminBillingView({ data }: { data: AdminData | null }) {
  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <PageHeader title="الفوترة" subtitle="فواتير اشتراكات السنترات" />
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <MoneyStat label="إجمالي المحصّل" piastres={data.totals.platformRevenue} tone="brand" icon={<Receipt className="w-4 h-4" />} />
        <Stat label="عدد الفواتير" value={data.billings.length} />
      </div>
      <SectionCard title="سجل الفواتير" icon={<Receipt className="w-4 h-4" />}>
        {data.billings.length === 0 ? (
          <EmptyState title="مفيش فواتير لسه" hint="الفواتير بتتولد لما تجدد اشتراك سنتر." />
        ) : (
          <ul className="divide-y">
            {data.billings.map((b) => (
              <li key={b.id} className="flex items-center gap-3 py-3">
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm">{b.centerName}</p>
                  <p className="text-[11px] text-muted-foreground font-semibold">
                    {b.students} طالب × {fmt(b.pricePerStudent)} ج · {formatDateAR(b.periodStart)} → {formatDateAR(b.periodEnd)}
                  </p>
                </div>
                <div className="text-end shrink-0">
                  <p className="font-extrabold nk-num text-sm">{fmtE(b.amount)}</p>
                  <Chip className={b.status === "PAID" ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" : "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300"}>
                    {b.status === "PAID" ? "مدفوعة" : "معلّقة"}
                  </Chip>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

/* ============================================================
   لوحة الأقسام والميزات (Platform Control Center، Master Prompt §3/§8)
   - الخطة = قالب ميزات (features)، بنعدّلها من هنا (مدقّق + مُسجّل في التدقيق)
   - ماتريكس السنترات: الحالة الفعلية لكل قسم + override السنتر
   - السيرفر هو الحكم، الشاشة دي عرض/إدارة، التقييم في entitlements.ts
============================================================ */
const LOCK_WHY: Record<string, string> = {
  platform: "المركز مش مفعّل",
  subscription: "الاشتراك منتهي",
  plan: "مش مشمول في الخطة",
  center: "متقفل من السنتر",
};

function PlanFeaturesEditor({ plan, catalog, reload }: { plan: AdminData["plans"][number]; catalog: AdminData["moduleCatalog"]; reload: () => void }) {
  const [sel, setSel] = useState<Set<string>>(() => new Set(plan.features ?? catalog.map((c) => c.key)));
  const [busy, setBusy] = useState(false);
  const isFull = plan.features === null;

  async function save(clear: boolean) {
    setBusy(true);
    try {
      await api("/api/admin", {
        method: "POST",
        body: clear
          ? { action: "set-plan-features", planId: plan.id, clearFeatures: true, reason: "إرجاع الخطة الكاملة" }
          : { action: "set-plan-features", planId: plan.id, features: [...sel], reason: "تعديل ميزات الخطة" },
      });
      toast.success(clear ? `«${plan.name}» بقت خطة كاملة، كل الأقسام مفتوحة.` : `اتحفظت ميزات «${plan.name}».`);
      reload();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <div className={cn("rounded-2xl border-2 p-4", isFull ? "nk-brand-border nk-brand-bg-soft" : "border-border bg-card")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-extrabold text-lg">{plan.name}</h3>
          <p className="nk-num font-extrabold text-2xl mt-0.5">{fmt(plan.pricePerStudent)} <span className="text-xs font-bold opacity-70">ج / طالب / شهر</span></p>
          <p className="text-xs text-muted-foreground font-bold mt-0.5">
            {plan.maxStudents ? `حد أقصى ${plan.maxStudents} طالب` : "بدون حد للطلاب"}
            {" · "}{isFull ? "الخطة الكاملة" : `${plan.features?.length ?? 0} قسم مشمول`}
          </p>
        </div>
      </div>
      <div className="grid gap-2 mt-3 sm:grid-cols-2">
        {catalog.map((m) => {
          const checked = isFull || sel.has(m.key);
          return (
            <label key={m.key} className={cn("flex items-start gap-2 rounded-xl border p-2.5 cursor-pointer transition-colors",
              checked ? "border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/30" : "border-border opacity-70")}>
              <Checkbox
                checked={checked}
                disabled={isFull || busy}
                onCheckedChange={(v) => {
                  const next = new Set(sel);
                  if (v) next.add(m.key); else next.delete(m.key);
                  setSel(next);
                }}
                className="mt-0.5"
              />
              <span className="text-xs leading-tight">
                <span className="font-extrabold block">{m.label}</span>
                <span className="text-muted-foreground font-semibold line-clamp-2">{m.desc}</span>
              </span>
            </label>
          );
        })}
      </div>
      <div className="flex gap-2 mt-3">
        <Button size="sm" disabled={busy || isFull || sel.size === 0} onClick={() => save(false)}>حفظ الميزات</Button>
        <Button size="sm" variant="outline" disabled={busy || isFull} onClick={() => save(true)}>الخطة الكاملة</Button>
        {isFull && <span className="text-[11px] text-muted-foreground font-bold self-center">كل الأقسام مفتوحة، قالب غير محدود</span>}
      </div>
    </div>
  );
}

export function AdminEntitlementsView({ data, reload }: { data: AdminData | null; reload: () => void }) {
  if (!data) return <Loading />;

  // الحالة الفعلية للعرض (التقييم الرسمي سيرفري)، نفس ترتيب الأسبقية
  function effectiveModule(center: AdminData["centers"][number], mkey: string): { on: boolean; why: string } {
    if (center.status !== "ACTIVE") return { on: false, why: LOCK_WHY.platform };
    const sub = center.subscription;
    if (sub && (sub.effectiveStatus === "EXPIRED" || sub.effectiveStatus === "CANCELLED")) {
      if (mkey !== "reports" && mkey !== "settings") return { on: false, why: LOCK_WHY.subscription };
    }
    if (sub?.planFeatures && !sub.planFeatures.includes(mkey)) return { on: false, why: LOCK_WHY.plan };
    const ov = data?.moduleOverrides?.[center.id]?.[mkey];
    if (ov === false) return { on: false, why: LOCK_WHY.center };
    return { on: true, why: "" };
  }

  async function toggleCenterModule(centerId: string, mkey: string, enable: boolean) {
    try {
      await api("/api/admin", {
        method: "POST",
        body: { action: "set-center-modules", centerId, modules: [{ key: mkey, enabled: enable }], reason: enable ? "إزالة قفل القسم" : "قفل قسم من لوحة المنصة" },
      });
      toast.success(enable ? "القسم رجع لحكم الخطة." : "اتقفل القسم للسنتر ده.");
      reload();
    } catch { /* toast */ }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="الأقسام والميزات" subtitle="تحكم المنصة الكامل: ميزات كل خطة تجارياً، وقفل أقسام سنتر معين، والسيرفر هو اللي بيفرض كل قرار" />
      <SectionCard title="ميزات الخطط (قوالب تجارية)" icon={<MonitorCog className="w-4 h-4" />}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.plans.map((p) => <PlanFeaturesEditor key={p.id} plan={p} catalog={data.moduleCatalog} reload={reload} />)}
        </div>
        <p className="text-[11px] text-muted-foreground font-semibold mt-3">
          الخطة سقف، مدير السنتر يقدر يقفل قسم مشمول بس، وميقدرش يفتح قسم مستثنى. التغيير بيتسجل في سجل التدقيق باسمك.
        </p>
      </SectionCard>

      <SectionCard title="ماتريكس السنترات × الأقسام" icon={<Grid3x3 className="w-4 h-4" />}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs min-w-[720px]">
            <thead>
              <tr className="text-muted-foreground">
                <th className="text-right font-extrabold p-2">السنتر</th>
                {data.moduleCatalog.map((m) => (
                  <th key={m.key} className="p-2 font-extrabold text-center whitespace-nowrap">{m.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.centers.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="p-2 font-extrabold whitespace-nowrap">
                    {c.name}
                    {c.status !== "ACTIVE" && <span className="text-rose-600 font-black dark:text-rose-400"> (موقوف)</span>}
                  </td>
                  {data.moduleCatalog.map((m) => {
                    const st = effectiveModule(c, m.key);
                    const isCenterLock = st.why === LOCK_WHY.center;
                    return (
                      <td key={m.key} className="p-1.5 text-center">
                        {st.on ? (
                          <span className="inline-block rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300 px-2 py-0.5 font-extrabold">مفتوح</span>
                        ) : (
                          <button
                            className={cn("inline-block rounded-full px-2 py-0.5 font-extrabold",
                              isCenterLock ? "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 cursor-pointer hover:opacity-80" : "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300 cursor-help")}
                            title={isCenterLock ? "اضغط لفك القفل (يرجع لحكم الخطة)" : st.why}
                            onClick={isCenterLock ? () => toggleCenterModule(c.id, m.key, true) : undefined}
                          >
                            {st.why}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-muted-foreground font-semibold mt-2">
          مفتوح = القسم شغال للسنتر، وقفل سنتر (أصفر) = اضغط لفكّه، والأقفال الحمراء من الخطة/الاشتراك/المنصة ومش بتتعدي من هنا.
        </p>
      </SectionCard>
    </div>
  );
}

export function AdminSystemView({ data }: { data: AdminData | null }) {
  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <PageHeader title="النظام" subtitle="خطط الاشتراك وإعدادات المنصة" />
      <SectionCard title="خطط الاشتراك" icon={<MonitorCog className="w-4 h-4" />}>
        <div className="grid gap-3 md:grid-cols-3">
          {data.plans.map((p, i) => (
            <div key={p.id} className={cn("rounded-2xl border-2 p-4", i === 1 ? "nk-brand-border nk-brand-bg-soft" : "border-border bg-card")}>
              <h3 className="font-extrabold text-lg">{p.name}</h3>
              <p className="nk-num font-extrabold text-2xl mt-1">{fmt(p.pricePerStudent)} <span className="text-xs font-bold opacity-70">ج / طالب / شهر</span></p>
              <p className="text-xs text-muted-foreground font-bold mt-1">
                {p.maxStudents ? `حد أقصى ${p.maxStudents} طالب` : "بدون حد للطلاب"}
              </p>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground font-semibold mt-3">
          الفوترة على عدد الطلاب النشطين، الطالب المؤرشف مش بيتحسب.
        </p>
      </SectionCard>
      <SectionCard title="معلومات المنصة" icon={<Activity className="w-4 h-4" />}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="عدد السنترات" value={data.totals.centers} />
          <Stat label="سنترات شغالة" value={data.totals.activeCenters} />
          <Stat label="طلاب على المنصة" value={data.totals.totalActiveStudents} />
          <Stat label="اشتراكات تنتهي قريب" value={data.totals.expiringSoon} tone={data.totals.expiringSoon > 0 ? "warning" : "default"} />
        </div>
      </SectionCard>
    </div>
  );
}

export function AdminMonitorView({ data, reload }: { data: AdminData | null; reload: () => void }) {
  const load = useCallback(() => reload(), [reload]);
  useEffect(() => {
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <PageHeader title="المراقبة" subtitle="آخر العمليات على المنصة، بتتحدث تلقائياً" />
      <SectionCard title="نشاط مباشر" icon={<Activity className="w-4 h-4" />} action={
        <button onClick={reload} className="text-xs font-bold text-muted-foreground hover:text-foreground flex items-center gap-1">
          <RefreshCcw className="w-3.5 h-3.5" /> تحديث
        </button>
      }>
        {data.recentLogs.length === 0 ? (
          <EmptyState title="مفيش نشاط لسه" />
        ) : (
          <ul className="divide-y">
            {data.recentLogs.map((l) => {
              const center = data.centers.find((c) => c.id === l.centerId);
              return (
                <li key={l.id} className="flex items-center gap-3 py-2.5">
                  <span className="w-8 h-8 rounded-full nk-brand-bg-soft nk-brand-text grid place-items-center text-[11px] font-extrabold shrink-0">{l.userName.slice(0, 2)}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold truncate">
                      <span className="text-muted-foreground font-semibold">{l.userName}</span>، {l.action}
                      {center && <span className="text-muted-foreground"> · {center.name}</span>}
                    </p>
                    <p className="text-[11px] text-muted-foreground font-semibold">
                      {formatDateTimeAR(l.createdAt)}
                      {l.reason ? ` · ${l.reason}` : ""}
                    </p>
                  </div>
                  <MoreHorizontal className="w-4 h-4 text-muted-foreground shrink-0" />
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

function SubRow({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("nk-num", highlight ? "font-extrabold text-base" : "font-bold")}>{value}</span>
    </div>
  );
}

// ============================= الفرق (Teams) =============================

export function AdminTeamsView({ data, reload }: { data: AdminData | null; reload: () => void }) {
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<AdminData["teams"][number] | null>(null);
  const [addUserId, setAddUserId] = useState("");
  const [renameFor, setRenameFor] = useState<AdminData["teams"][number] | null>(null);
  const [renameValue, setRenameValue] = useState("");

  if (!data) return <Loading />;

  async function create() {
    setBusy(true);
    try {
      await api("/api/admin", { method: "POST", body: { action: "team-create", name, description: description || undefined } });
      toast.success(`تم إنشاء فريق «${name}».`);
      setName(""); setDescription(""); setCreateOpen(false);
      reload();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  async function teamAction(body: Record<string, unknown>, msg: string) {
    setBusy(true);
    try {
      await api("/api/admin", { method: "POST", body });
      toast.success(msg);
      reload();
      return true;
    } catch { return false; } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="الفرق" subtitle="فرق العمل، للتنظيم والمتابعة. عضوية الفريق مش بتدي أي صلاحيات إضافية." />

      <div className="flex items-center justify-between gap-2">
        <Stat label="عدد الفرق" value={data.teams.length} tone="brand" icon={<UserCog className="w-4 h-4" />} />
        <button onClick={() => setCreateOpen(true)}
          className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 shadow flex items-center gap-2 text-sm">
          <UserPlus className="w-4.5 h-4.5" /> فريق جديد
        </button>
      </div>

      {data.teams.length === 0 ? (
        <EmptyState icon={<UserCog className="w-8 h-8" />} title="مفيش فرق لسه" hint="اعمل فريق، مثال: فريق الدعم الفني أو فريق المبيعات." />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {data.teams.map((t) => (
            <div key={t.id} className={cn("nk-card rounded-2xl p-4 space-y-3", !t.isActive && "opacity-60")}>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-extrabold truncate">{t.name}</h3>
                  {t.description && <p className="text-[11px] text-muted-foreground font-semibold truncate">{t.description}</p>}
                </div>
                <Chip className={t.isActive ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" : "bg-muted"}>
                  {t.isActive ? "نشط" : "متوقف"}
                </Chip>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {t.members.length === 0 ? (
                  <p className="text-xs font-bold text-muted-foreground">مفيش أعضاء</p>
                ) : t.members.slice(0, 6).map((m) => (
                  <span key={m.id} className="rounded-full bg-muted/70 border border-border px-2.5 py-1 text-[11px] font-bold">
                    {m.name} <span className="text-muted-foreground">· {m.centerName}</span>
                  </span>
                ))}
                {t.members.length > 6 && (
                  <span className="rounded-full bg-muted/70 border border-border px-2.5 py-1 text-[11px] font-bold nk-num">+{t.members.length - 6}</span>
                )}
              </div>

              <div className="flex gap-2">
                <button onClick={() => { setDetail(t); setAddUserId(""); }}
                  className="flex-1 rounded-xl border border-border bg-background py-2 text-xs font-extrabold hover:bg-muted/50">
                  الأعضاء ({t.members.length})
                </button>
                <button onClick={() => { setRenameFor(t); setRenameValue(t.name); }}
                  className="rounded-xl border border-border bg-background py-2 px-3 text-xs font-extrabold hover:bg-muted/50">
                  تعديل الاسم
                </button>
                <button
                  onClick={() => {
                    if (!confirm(t.isActive ? `توقيف فريق «${t.name}»؟` : `تشغيل فريق «${t.name}»؟`)) return;
                    void teamAction({ action: "team-set-status", teamId: t.id, status: t.isActive ? "SUSPENDED" : "ACTIVE" }, "تم تحديث حالة الفريق.");
                  }}
                  className={cn("rounded-xl border py-2 px-3 text-xs font-extrabold",
                    t.isActive ? "border-rose-200 bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300" : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300")}>
                  {t.isActive ? "إيقاف" : "تشغيل"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* إنشاء فريق */}
      {createOpen && (
        <Dialog open onOpenChange={() => !busy && setCreateOpen(false)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle className="flex items-center gap-2"><UserPlus className="w-5 h-5 nk-brand-text" /> فريق جديد</DialogTitle></DialogHeader>
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <label className="text-sm font-bold">اسم الفريق</label>
                <input value={name} onChange={(e) => setName(e.target.value)} autoFocus
                  className="w-full h-12 rounded-xl border border-input bg-card px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder="مثال: فريق الدعم الفني" />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-bold">الوصف (اختياري)</label>
                <input value={description} onChange={(e) => setDescription(e.target.value)}
                  className="w-full h-12 rounded-xl border border-input bg-card px-4 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder="مثال: مساعدة عملاء السنترات" />
              </div>
              <p className="text-[11px] text-muted-foreground font-bold bg-muted/50 rounded-xl px-3 py-2 leading-relaxed">
                الفرق للتنظيم بس، عضوية الفريق مش بتأثر على صلاحيات أي مستخدم.
              </p>
              <div className="flex gap-2">
                <button onClick={create} disabled={busy || name.trim().length < 2}
                  className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60 flex items-center justify-center gap-2 text-sm">
                  {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <UserPlus className="w-4.5 h-4.5" />} إنشاء
                </button>
                <button onClick={() => setCreateOpen(false)} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* إدارة الأعضاء */}
      {detail && (
        <Dialog open onOpenChange={() => setDetail(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle>أعضاء، {detail.name}</DialogTitle></DialogHeader>
            <div className="space-y-3">
              {detail.members.length === 0 ? (
                <p className="text-sm font-bold text-muted-foreground text-center py-2">مفيش أعضاء لسه.</p>
              ) : (
                <ul className="divide-y rounded-xl border border-border overflow-hidden max-h-64 overflow-y-auto nk-scroll">
                  {detail.members.map((m) => (
                    <li key={m.id} className="flex items-center gap-2.5 px-3.5 py-2.5">
                      <span className="w-8 h-8 rounded-full bg-muted grid place-items-center text-[11px] font-extrabold shrink-0">{m.name.slice(0, 2)}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold truncate">{m.name}</p>
                        <p className="text-[11px] text-muted-foreground font-semibold">
                          {m.role === "MANAGER" ? "مدير" : "استقبال"} · {m.centerName}
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          if (!confirm(`إزالة ${m.name} من الفريق؟`)) return;
                          void teamAction({ action: "team-remove-member", teamId: detail.id, userId: m.userId }, `تم إزالة ${m.name}.`);
                          setDetail((cur) => cur ? { ...cur, members: cur.members.filter((x) => x.id !== m.id) } : cur);
                        }}
                        className="shrink-0 rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:bg-rose-950/40 dark:text-rose-400" title="إزالة من الفريق">
                        <UserMinus className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="rounded-xl border border-border p-3 space-y-2">
                <label className="text-xs font-extrabold text-muted-foreground">ضيف عضو جديد</label>
                <div className="flex gap-2">
                  <select value={addUserId} onChange={(e) => setAddUserId(e.target.value)}
                    className="flex-1 h-11 rounded-xl border border-input bg-card px-3 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <option value="">اختار مستخدم…</option>
                    {data.users.filter((u) => u.isActive && !detail.members.some((m) => m.userId === u.id)).map((u) => (
                      <option key={u.id} value={u.id}>{u.name}، {u.centerName} ({u.role === "MANAGER" ? "مدير" : "استقبال"})</option>
                    ))}
                  </select>
                  <button
                    onClick={async () => {
                      if (!addUserId) return;
                      const ok = await teamAction({ action: "team-add-member", teamId: detail.id, userId: addUserId }, "تمت الإضافة للفريق.");
                      if (ok) {
                        const u = data.users.find((x) => x.id === addUserId);
                        setDetail((cur) => cur && u ? {
                          ...cur,
                          members: [...cur.members, { id: `tmp-${u.id}`, userId: u.id, name: u.name, username: u.username, role: u.role, centerName: u.centerName }],
                        } : cur);
                        setAddUserId("");
                      }
                    }}
                    disabled={!addUserId || busy}
                    className="nk-brand-bg text-white font-extrabold rounded-xl px-4 disabled:opacity-60 flex items-center gap-1.5 text-sm">
                    <UserPlus className="w-4 h-4" /> ضيف
                  </button>
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* تعديل الاسم */}
      {renameFor && (
        <Dialog open onOpenChange={() => setRenameFor(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader><DialogTitle>تعديل اسم الفريق</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <input value={renameValue} onChange={(e) => setRenameValue(e.target.value)} autoFocus
                className="w-full h-12 rounded-xl border border-input bg-card px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
              <div className="flex gap-2">
                <button
                  onClick={async () => {
                    const ok = await teamAction({ action: "team-rename", teamId: renameFor.id, name: renameValue }, "تم تعديل الاسم.");
                    if (ok) setRenameFor(null);
                  }}
                  disabled={busy || renameValue.trim().length < 2}
                  className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3 disabled:opacity-60 text-sm">
                  حفظ
                </button>
                <button onClick={() => setRenameFor(null)} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

// ============================= النسخ الاحتياطية والاستعادة =============================

type BackupData = {
  status: {
    lastSuccessAt: string | null; lastFailureAt: string | null; lastError: string | null;
    lastWeeklyAt: string | null; lastWeeklyTrigger: string | null; nextScheduledAt: string | null; scheduleLabel: string;
  };
  dbBackups: { file: string; size: number; createdAt: string }[];
  excelBackups: { file: string; centerName: string; size: number; createdAt: string; validated: boolean; validationError: string | null; checksum: string; sheets: number }[];
  restoreTables: { table: string; label: string }[];
};

export function AdminBackupsView({ data }: { data: AdminData | null }) {
  const [backups, setBackups] = useState<BackupData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewFor, setPreviewFor] = useState<{ file: string; centerName: string | null; createdAt: string; tables: { table: string; label: string; rows: number }[] } | null>(null);
  const [restoreTables, setRestoreTables] = useState<string[]>([]);
  const [restoreResult, setRestoreResult] = useState<{ table: string; label: string; inserted: number; existing: number; failed?: number }[] | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    api<BackupData>("/api/admin/backup", { silent: true })
      .then(setBackups)
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : "حصل خطأ"));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (loadError) {
    return (
      <div className="space-y-4">
        <PageHeader title="النسخ الاحتياطية والاستعادة" subtitle="نسخ تلقائية كل جمعة 10 مساءً بتوقيت القاهرة + نسخة يومية خفيفة، والتنزيل اليدوي هو الضمان الحقيقي" />
        <div className="nk-card rounded-2xl p-6 text-center space-y-3">
          <span className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 grid place-items-center mx-auto dark:bg-rose-950/40 dark:text-rose-400">
            <DatabaseBackup className="w-6 h-6" />
          </span>
          <p className="font-extrabold text-sm">النسخ الاحتياطية مش بتحمل دلوقتي</p>
          <p className="text-xs text-muted-foreground font-semibold leading-relaxed">{loadError}</p>
          <button onClick={load}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-5 py-3 shadow flex items-center gap-2 text-sm mx-auto">
            <RefreshCcw className="w-4 h-4" /> جرب تحميل تاني
          </button>
        </div>
      </div>
    );
  }

  if (!backups) return <Loading />;

  const fmtSize = (b: number) => b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;

  async function createFull() {
    setBusy(true);
    try {
      const res = await api<{ dbFile: string; excelFiles: { centerName: string; validated: boolean }[] }>("/api/admin/backup", {
        method: "POST", body: { action: "create" },
      });
      const okCount = res.excelFiles.filter((f) => f.validated).length;
      toast.success(`نسخة كاملة اتعملت: ${res.dbFile} + Excel لـ ${okCount} سنتر (متتحقق منها).`);
      load();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  async function openPreview(file: string) {
    try {
      const res = await api<{ file: string; centerName: string | null; createdAt: string; tables: { table: string; label: string; rows: number }[] }>(
        `/api/admin/backup?preview=${encodeURIComponent(file)}`, { silent: true },
      );
      setPreviewFor(res);
      setRestoreTables(["Student", "StudentTransaction", "Attendance"]);
      setRestoreResult(null);
    } catch { /* toast */ }
  }

  async function doRestore() {
    if (!previewFor) return;
    if (!confirm(`استعادة الصفوف الناقصة من ${previewFor.file}؟\nمفيش أي حاجة هتتمسح أو تتعدل، بس إضافات للصفوف الناقصة.`)) return;
    setBusy(true);
    try {
      const res = await api<{ results: { table: string; label: string; inserted: number; existing: number; failed?: number }[] }>("/api/admin/backup", {
        method: "POST",
        body: { action: "restore", file: previewFor.file, tables: restoreTables },
      });
      setRestoreResult(res.results);
      const total = res.results.reduce((a, r) => a + r.inserted, 0);
      const failed = res.results.reduce((a, r) => a + (r.failed ?? 0), 0);
      if (failed > 0) toast.error(`تمت استعادة ${total} صف، لكن ${failed} صف فشلوا (مرجع ناقص). شوف التفاصيل تحت.`);
      else toast.success(total > 0 ? `تمت استعادة ${total} صف ناقص.` : "مفيش صفوف ناقصة، الداتا كاملة خلاص.");
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="النسخ الاحتياطية والاستعادة" subtitle="نسخ تلقائية كل جمعة 10 مساءً بتوقيت القاهرة + نسخة يومية خفيفة، والتنزيل اليدوي هو الضمان الحقيقي" />

      {/* حالة الجدولة */}
      <div className="nk-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5">
            <span className="w-10 h-10 rounded-xl nk-brand-bg-soft nk-brand-text grid place-items-center shrink-0">
              <DatabaseBackup className="w-5 h-5" />
            </span>
            <div>
              <p className="font-extrabold text-sm">{backups.status.scheduleLabel}</p>
              <p className="text-[11px] text-muted-foreground font-semibold">
                {backups.status.nextScheduledAt
                  ? `النسخة الجاية: ${formatDateTimeAR(backups.status.nextScheduledAt)}`
                  : "هتتحدد بعد أول تشغيل"}
              </p>
            </div>
          </div>
          <button onClick={createFull} disabled={busy}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 shadow flex items-center gap-2 text-sm disabled:opacity-60">
            {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <DatabaseBackup className="w-4.5 h-4.5" />} نسخة كاملة دلوقتي
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-[11px] font-bold">
          <div className="rounded-xl bg-muted/50 px-3 py-2">
            <span className="text-muted-foreground">آخر نسخة أسبوعية: </span>
            {backups.status.lastWeeklyAt ? formatDateOf(backups.status.lastWeeklyAt) : "—"}
          </div>
          <div className="rounded-xl bg-muted/50 px-3 py-2">
            <span className="text-muted-foreground">آخر لقطة: </span>
            {backups.status.lastSuccessAt ? formatDateTimeAR(backups.status.lastSuccessAt) : "—"}
          </div>
          <div className={cn("rounded-xl px-3 py-2", backups.status.lastError ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300")}>
            {backups.status.lastError ? `آخر خطأ: ${backups.status.lastError.slice(0, 60)}` : "مفيش أخطاء ✓"}
          </div>
        </div>
      </div>

      {/* سجل النسخ والاستعادة (spec §9) */}
      <BackupRunsPanel />

      {/* مصنفات Excel */}
      <SectionCard title="مصنفات Excel (ملف لكل سنتر)" icon={<FileSpreadsheet className="w-4 h-4" />}>
        {backups.excelBackups.length === 0 ? (
          <EmptyState title="مفيش مصنفات لسه" hint="اضغط «نسخة كاملة دلوقتي» أو هتتعمل تلقائيًا كل جمعة." />
        ) : (
          <ul className="divide-y">
            {backups.excelBackups.map((e) => (
              <li key={e.file} className="flex items-center gap-3 py-3">
                <span className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 grid place-items-center shrink-0 dark:bg-emerald-950/40 dark:text-emerald-300">
                  <FileSpreadsheet className="w-4.5 h-4.5" />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm truncate">{e.centerName}</p>
                  <p className="text-[11px] text-muted-foreground font-semibold truncate" dir="ltr">{e.file}</p>
                  <p className="text-[11px] text-muted-foreground font-semibold">
                    {formatDateTimeAR(e.createdAt)}، {fmtSize(e.size)}، {e.sheets} شيت
                    {e.validated
                      ? <span className="text-emerald-700 font-extrabold dark:text-emerald-300">، متتحقق منها ✓</span>
                      : <span className="text-rose-600 font-extrabold dark:text-rose-400">، فشل التحقق: {e.validationError}</span>}
                  </p>
                </div>
                <a
                  href={`/api/admin/backup?download=${encodeURIComponent(e.file)}`}
                  className="shrink-0 rounded-xl border border-border bg-card px-3 py-2 text-xs font-extrabold flex items-center gap-1.5 hover:bg-muted/50"
                  download
                >
                  <Download className="w-3.5 h-3.5" /> تنزيل
                </a>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-muted-foreground font-semibold mt-3 leading-relaxed">
          المصنف فيه كل حاجة (الطلاب، الدفعات، الحضور، الحصص، المصروفات…) بالجنيه، ومفيش أي كلمات سر أو بيانات سرية. بعد التنزيل افتحه بأي برنامج Excel.
        </p>
      </SectionCard>

      {/* لقطات قاعدة البيانات + الاستعادة */}
      <SectionCard title="لقطات قاعدة البيانات (للاستعادة)" icon={<HardDriveDownload className="w-4 h-4" />}>
        {backups.dbBackups.length === 0 ? (
          <EmptyState title="مفيش لقطات لسه" />
        ) : (
          <ul className="divide-y">
            {backups.dbBackups.map((b) => (
              <li key={b.file} className="flex items-center gap-3 py-3">
                <span className="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 grid place-items-center shrink-0 dark:bg-sky-950/40 dark:text-sky-300">
                  <HardDriveDownload className="w-4.5 h-4.5" />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm nk-num" dir="ltr">{b.file}</p>
                  <p className="text-[11px] text-muted-foreground font-semibold">
                    {new Date(b.createdAt).toLocaleString("en-EG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}، {fmtSize(b.size)}
                  </p>
                </div>
                <button onClick={() => openPreview(b.file)}
                  className="shrink-0 rounded-xl border border-border bg-card px-3 py-2 text-xs font-extrabold flex items-center gap-1.5 hover:bg-muted/50">
                  <Eye className="w-3.5 h-3.5" /> معاينة واستعادة
                </button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* معاينة + استعادة موجّهة */}
      {previewFor && (
        <Dialog open onOpenChange={() => setPreviewFor(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader><DialogTitle className="flex items-center gap-2"><ArchiveRestore className="w-5 h-5 nk-brand-text" /> معاينة النسخة واستعادة موجّهة</DialogTitle></DialogHeader>
            <div className="space-y-3.5">
              <div className="rounded-xl bg-muted/50 border border-border p-3 text-xs font-bold space-y-1">
                <p className="nk-num" dir="ltr">{previewFor.file}</p>
                <p className="text-muted-foreground">
                  {previewFor.centerName ? `سنتر: ${previewFor.centerName} · ` : ""}
                  اتعملت {formatDateOf(previewFor.createdAt)}
                </p>
              </div>

              <div className="rounded-xl border border-border overflow-hidden">
                <div className="bg-muted/60 px-3.5 py-2.5 text-xs font-extrabold flex items-center justify-between">
                  <span>اختار الجداول اللي عايز تستعيدها</span>
                  <button
                    onClick={() => setRestoreTables(restoreTables.length === previewFor.tables.length ? [] : previewFor.tables.map((t) => t.table))}
                    className="nk-brand-text font-extrabold text-[11px]"
                  >
                    {restoreTables.length === previewFor.tables.length ? "إلغاء الكل" : "تحديد الكل"}
                  </button>
                </div>
                <div className="max-h-64 overflow-y-auto nk-scroll divide-y">
                  {previewFor.tables.map((t) => {
                    const checked = restoreTables.includes(t.table);
                    return (
                      <button
                        key={t.table}
                        onClick={() => setRestoreTables((cur) => checked ? cur.filter((x) => x !== t.table) : [...cur, t.table])}
                        className={cn("w-full flex items-center gap-3 px-3.5 py-2.5 text-start transition", checked ? "nk-brand-bg-soft" : "hover:bg-muted/40")}
                      >
                        <span className={cn("w-5 h-5 rounded-md border-2 grid place-items-center shrink-0 text-[11px] font-black",
                          checked ? "nk-brand-bg text-white border-transparent" : "border-input bg-card")}>
                          {checked ? "✓" : ""}
                        </span>
                        <span className="flex-1 text-sm font-bold">{t.label}</span>
                        <span className="nk-num text-xs font-extrabold text-muted-foreground">{t.rows} صف</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] font-bold text-amber-800 leading-relaxed dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-200">
                الاستعادة بتضيف الصفوف الناقصة في الإنتاج بس، أي صف موجود خلاص بيفضل زي ما هو.
                <b> مفيش أي حاجة بتتمسح أو تتعدل.</b> كل عملية استعادة بتتسجل في سجل التدقيق.
              </div>

              {restoreResult && (
                <div className="rounded-xl border border-border overflow-hidden">
                  <div className="bg-muted/60 px-3.5 py-2 text-xs font-extrabold">نتيجة الاستعادة</div>
                  <ul className="divide-y text-sm">
                    {restoreResult.map((r) => (
                      <li key={r.table} className="flex items-center justify-between px-3.5 py-2.5">
                        <span className="font-bold">{r.label}</span>
                        <span className="nk-num font-extrabold text-xs">
                          <span className={r.inserted > 0 ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}>+{r.inserted} مستعاد</span>
                          <span className="text-muted-foreground">، {r.existing} موجود خلاص</span>
                          {!!r.failed && r.failed > 0 && (
                            <span className="text-rose-600 font-bold dark:text-rose-400">، {r.failed} فشلوا (مرجع ناقص)</span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex gap-2">
                <button onClick={doRestore} disabled={busy || restoreTables.length === 0}
                  className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60 flex items-center justify-center gap-2 text-sm">
                  {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <ArchiveRestore className="w-4.5 h-4.5" />}
                  استعادة الصفوف الناقصة
                </button>
                <button onClick={() => setPreviewFor(null)} className="rounded-xl border border-border bg-card font-bold px-5">إغلاق</button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-muted/50 py-2">
      <p className="text-[10px] font-bold text-muted-foreground">{label}</p>
      <p className="nk-num font-extrabold">{value}</p>
    </div>
  );
}

// ============================= طلبات الانضمام =============================
// الحسابات الجديدة اللي بتسجل من صفحة الدخول، الأدمن بيعيّنها لسنتر أو يرفضها.

export function AdminRequestsView({ data, reload }: { data: AdminData | null; reload: () => void }) {
  // إعادة تحميل فورية لما يوصل إشعار طلب انضمام جديد
  useEffect(() => {
    const onEvt = () => reload();
    window.addEventListener("nk-staff-notifs", onEvt);
    return () => window.removeEventListener("nk-staff-notifs", onEvt);
  }, [reload]);

  const [assignFor, setAssignFor] = useState<AdminData["joinRequests"][number] | null>(null);
  const [assignCenter, setAssignCenter] = useState("");
  const [assignRole, setAssignRole] = useState<"RECEPTIONIST" | "MANAGER">("RECEPTIONIST");
  const [busy, setBusy] = useState(false);
  const [rejectFor, setRejectFor] = useState<AdminData["joinRequests"][number] | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const requests = data?.joinRequests ?? [];

  async function assign() {
    if (!assignFor || !assignCenter) return;
    setBusy(true);
    try {
      const res = await api<{ centerName: string; role: string }>("/api/admin", {
        method: "POST",
        body: { action: "request-assign", targetUserId: assignFor.id, centerId: assignCenter, requestRole: assignRole },
      });
      toast.success(`تم تعيين ${assignFor.name} لـ ${res.centerName}، دلوقتي يقدر يسجل دخول عادي.`, { duration: 5000 });
      setAssignFor(null);
      setAssignCenter("");
      reload();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  async function reject() {
    if (!rejectFor) return;
    setBusy(true);
    try {
      await api("/api/admin", {
        method: "POST",
        body: { action: "request-reject", targetUserId: rejectFor.id, reason: rejectReason },
      });
      toast.info(`تم رفض طلب ${rejectFor.name}، القرار اتسجل في سجل العمليات.`);
      setRejectFor(null);
      setRejectReason("");
      reload();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="طلبات الانضمام"
        subtitle="حسابات جديدة سجلت من صفحة الدخول، عيّنها لسنتر أو ارفضها"
        action={
          <Chip className={requests.length > 0 ? "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300" : "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300"}>
            <UserPlus className="w-3.5 h-3.5" /> {requests.length} مستني
          </Chip>
        }
      />

      {!data ? (
        <Loading />
      ) : requests.length === 0 ? (
        <SectionCard title="مفيش طلبات مستنية" icon={<UserPlus className="w-4 h-4" />}>
          <EmptyState
            title="مفيش حد مستني تعيين"
            hint="لما حد يسجل حساب جديد من صفحة الدخول هيظهر هنا فورًا + هيوصلك إشعار بالجرس."
          />
        </SectionCard>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {requests.map((r) => (
            <div key={r.id} className="nk-card rounded-2xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-11 h-11 rounded-2xl nk-brand-grad text-white grid place-items-center font-extrabold shrink-0">
                    {r.name.trim().slice(0, 2)}
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-extrabold truncate">{r.name}</h3>
                    <p className="text-xs text-muted-foreground font-semibold" dir="ltr">@{r.username}</p>
                  </div>
                </div>
                <Chip className="bg-amber-50 border-amber-200 text-amber-700 shrink-0 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300">
                  <CalendarDays className="w-3.5 h-3.5" />
                  {formatDateAR(r.createdAt)}
                </Chip>
              </div>

              {r.phone && (
                <p className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
                  <Receipt className="w-3.5 h-3.5" /> رقم التواصل: <span className="nk-num" dir="ltr">{r.phone}</span>
                </p>
              )}

              <div className="flex gap-2">
                <button
                  onClick={() => { setAssignFor(r); setAssignCenter(""); setAssignRole("RECEPTIONIST"); }}
                  className="flex-1 rounded-xl nk-brand-bg text-white font-extrabold px-3 py-2.5 flex items-center justify-center gap-1.5 text-sm shadow transition active:scale-[0.98]"
                >
                  <UserPlus className="w-4.5 h-4.5" /> عيّن لسنتر
                </button>
                <button
                  onClick={() => { setRejectFor(r); setRejectReason(""); }}
                  className="rounded-xl border-2 border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 font-extrabold px-3.5 py-2.5 flex items-center justify-center gap-1.5 text-sm transition active:scale-[0.98] dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300"
                >
                  <UserMinus className="w-4.5 h-4.5" /> ارفض
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ===== ديالوج التعيين لسنتر ===== */}
      <Dialog open={!!assignFor} onOpenChange={(o) => { if (!o) setAssignFor(null); }}>
        <DialogContent className="max-w-md">
          {assignFor && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <UserPlus className="w-5 h-5 nk-brand-text" />
                  تعيين {assignFor.name} لسنتر
                </DialogTitle>
                <DialogDescription>
                  اختار السنتر والدور، الحساب هيتفعّل فورًا وه يقدر يسجل دخول بنفس البيانات.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3.5">
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold">السنتر</label>
                  <select
                    value={assignCenter}
                    onChange={(e) => setAssignCenter(e.target.value)}
                    className="w-full h-11 rounded-xl border border-input bg-card px-3 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">اختار السنتر</option>
                    {(data?.centers ?? []).filter((c) => c.status === "ACTIVE").map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.activeStudents} طالب نشط)</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-extrabold">الدور</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: "RECEPTIONIST" as const, label: "موظف استقبال", desc: "عمليات يومية + صلاحيات المدير اللي يحددها" },
                      { id: "MANAGER" as const, label: "مدير السنتر", desc: "لو السنتر مالوش مدير خلاص" },
                    ].map((role) => (
                      <button
                        key={role.id}
                        onClick={() => setAssignRole(role.id)}
                        className={cn(
                          "rounded-xl border-2 p-3 text-start transition",
                          assignRole === role.id ? "border-[var(--c-primary)] nk-brand-bg-soft" : "border-border bg-card hover:bg-muted/50",
                        )}
                      >
                        <span className="block text-sm font-extrabold">{role.label}</span>
                        <span className="block text-[10px] font-bold text-muted-foreground mt-0.5 leading-relaxed">{role.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={assign}
                    disabled={busy || !assignCenter}
                    className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60 flex items-center justify-center gap-2 text-sm"
                  >
                    {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <ShieldCheck className="w-4.5 h-4.5" />}
                    تأكيد التعيين
                  </button>
                  <button onClick={() => setAssignFor(null)} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ===== ديالوج الرفض ===== */}
      <Dialog open={!!rejectFor} onOpenChange={(o) => { if (!o) setRejectFor(null); }}>
        <DialogContent className="max-w-md">
          {rejectFor && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <UserMinus className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                  رفض طلب {rejectFor.name}
                </DialogTitle>
                <DialogDescription>
                  الحساب مش هيقدر يسجل دخول، والقرار بيتسجل في سجل العمليات.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3.5">
                <div className="space-y-1.5">
                  <label htmlFor="reject-reason" className="text-xs font-extrabold">سبب الرفض (إجباري)</label>
                  <textarea
                    id="reject-reason"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    rows={2}
                    maxLength={300}
                    placeholder="مثلاً: مفيش سنتر متاح في منطقتك حاليًا"
                    className="w-full rounded-xl border border-input bg-card px-3 py-2.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={reject}
                    disabled={busy || rejectReason.trim().length < 3}
                    className="flex-1 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60 flex items-center justify-center gap-2 text-sm"
                  >
                    {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <UserMinus className="w-4.5 h-4.5" />}
                    تأكيد الرفض
                  </button>
                  <button onClick={() => setRejectFor(null)} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ============================= تحليلات المنصة (spec §8) =============================

type AnalyticsData = {
  months: string[];
  revenueByMonth: { month: string; amount: number }[];
  centersGrowth: { month: string; count: number }[];
  renewalsByMonth: { month: string; count: number }[];
  renewalRevenueByMonth: { month: string; amount: number }[];
  subCounts: { TRIAL: number; ACTIVE: number; GRACE: number; EXPIRED: number; CANCELLED: number };
  totals: {
    centers: number; activeCenters: number; suspendedCenters: number; studentsTotal: number;
    revenueTotal12m: number; outstandingCount: number; outstandingTotal: number;
  };
  expiringSoon: { centerId: string; centerName: string; status: string; renewalDate: string; daysLeft: number }[];
  topCenters: { id: string; name: string; students: number; staff: number }[];
};

export function AdminAnalyticsView() {
  const [d, setD] = useState<AnalyticsData | null>(null);

  useEffect(() => {
    api<AnalyticsData>("/api/admin/analytics", { silent: true }).then(setD).catch(() => {});
  }, []);

  if (!d) return <Loading />;
  const fmtM = (m: string) => {
    const [y, mo] = m.split("-");
    const names = ["ينا", "فبر", "مار", "أبر", "ماي", "يون", "يول", "أغس", "سبت", "أكت", "نوف", "ديس"];
    return `${names[Number(mo) - 1]} ${y.slice(2)}`;
  };
  const maxRev = Math.max(...d.revenueByMonth.map((x) => x.amount), 1);
  const maxC = Math.max(...d.centersGrowth.map((x) => x.count), 1);

  return (
    <div className="space-y-4">
      <PageHeader title="تحليلات المنصة" subtitle="فهم البيزنس: نمو السناتر، الإيراد، التجديدات، والاشتراكات المستحقة، مش مجرد عدّادات" />

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <Stat label="إجمالي السناتر" value={d.totals.centers} />
        <Stat label="سناتر شغالة" value={d.totals.activeCenters} />
        <Stat label="موقوفة" value={d.totals.suspendedCenters} />
        <Stat label="إجمالي الطلاب" value={d.totals.studentsTotal} />
        <Stat label="إيراد 12 شهر" value={fmt(d.totals.revenueTotal12m)} hint="جنيه" />
        <Stat label="مستحقات معلّقة" value={fmt(d.totals.outstandingTotal)} hint={`${d.totals.outstandingCount} فاتورة`} />
      </div>

      {/* حالات الاشتراكات */}
      <div className="nk-card rounded-2xl p-4">
        <h3 className="font-extrabold text-sm mb-3">حالات الاشتراكات (محسوبة)</h3>
        <div className="grid grid-cols-5 gap-2 text-center">
          {([["TRIAL", "تجريبي", "bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300"], ["ACTIVE", "نشط", "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"], ["GRACE", "سماح", "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"], ["EXPIRED", "منتهي", "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"], ["CANCELLED", "ملغي", "bg-muted text-muted-foreground dark:bg-white/5 dark:text-muted-foreground"]] as const).map(([k, label, cls]) => (
            <div key={k} className={cn("rounded-xl p-3", cls)}>
              <p className="nk-num text-xl font-black">{d.subCounts[k]}</p>
              <p className="text-[10px] font-bold mt-0.5">{label}</p>
            </div>
          ))}
        </div>
      </div>

      {/* إيراد شهري */}
      <div className="nk-card rounded-2xl p-4">
        <h3 className="font-extrabold text-sm mb-3">إيراد الاشتراكات آخر 12 شهر (جنيه)</h3>
        <div className="flex items-end gap-1.5 h-36">
          {d.revenueByMonth.map((r) => (
            <div key={r.month} className="flex-1 flex flex-col items-center gap-1 group">
              <span className="text-[9px] font-bold text-muted-foreground nk-num opacity-0 group-hover:opacity-100 transition">{fmt(r.amount)}</span>
              <div
                className="w-full rounded-t-lg nk-brand-grad min-h-[3px] transition"
                style={{ height: `${Math.max(2, (r.amount / maxRev) * 100)}%` }}
                title={`${fmtM(r.month)}: ${fmt(r.amount)} ج`}
              />
              <span className="text-[9px] font-bold text-muted-foreground whitespace-nowrap">{fmtM(r.month)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {/* نمو السناتر */}
        <div className="nk-card rounded-2xl p-4">
          <h3 className="font-extrabold text-sm mb-3">نمو السناتر الجديدة شهريًا</h3>
          <div className="flex items-end gap-1.5 h-28">
            {d.centersGrowth.map((g) => (
              <div key={g.month} className="flex-1 flex flex-col items-center gap-1">
                <div className="w-full rounded-t-lg bg-sky-500/70 min-h-[2px]" style={{ height: `${Math.max(3, (g.count / maxC) * 100)}%` }} title={`${fmtM(g.month)}: ${g.count}`} />
                <span className="text-[8px] font-bold text-muted-foreground">{fmtM(g.month).split(" ")[0]}</span>
              </div>
            ))}
          </div>
        </div>

        {/* تجديدات */}
        <div className="nk-card rounded-2xl p-4">
          <h3 className="font-extrabold text-sm mb-3">عدد التجديدات شهريًا</h3>
          <div className="space-y-1.5 max-h-32 overflow-y-auto nk-scroll">
            {d.renewalsByMonth.slice().reverse().filter((r) => r.count > 0).slice(0, 8).map((r) => (
              <div key={r.month} className="flex items-center justify-between text-xs font-bold">
                <span className="text-muted-foreground">{fmtM(r.month)}</span>
                <span className="nk-num font-extrabold">{r.count} تجديد · {fmt(d.renewalRevenueByMonth.find((x) => x.month === r.month)?.amount ?? 0)} ج</span>
              </div>
            ))}
            {d.renewalsByMonth.every((r) => r.count === 0) && (
              <p className="text-xs font-bold text-muted-foreground text-center py-3">مفيش تجديدات مسجلة بعد.</p>
            )}
          </div>
        </div>
      </div>

      {/* قريبة الانتهاء */}
      <div className="nk-card rounded-2xl p-4">
        <h3 className="font-extrabold text-sm mb-3">اشتراكات قريبة من الانتهاء (30 يوم)</h3>
        {d.expiringSoon.length === 0 ? (
          <p className="text-xs font-bold text-muted-foreground">مفيش اشتراكات على وشك الانتهاء، كله تحت السيطرة.</p>
        ) : (
          <div className="space-y-1.5">
            {d.expiringSoon.map((s) => (
              <div key={s.centerId} className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2 text-xs font-bold">
                <span className="font-extrabold">{s.centerName}</span>
                <span className={cn("nk-num", s.daysLeft <= 7 ? "text-rose-600 dark:text-rose-400" : "text-amber-600")}>
                  {s.daysLeft <= 0 ? "تجاوز الموعد" : `باقي ${s.daysLeft} يوم`} · {formatDateAR(s.renewalDate)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* أكبر السناتر */}
      <div className="nk-card rounded-2xl p-4">
        <h3 className="font-extrabold text-sm mb-3">أكبر السناتر في حجم الطلاب</h3>
        <div className="space-y-1.5">
          {d.topCenters.map((c, i) => {
            const max = d.topCenters[0]?.students || 1;
            return (
              <div key={c.id} className="flex items-center gap-2 text-xs font-bold">
                <span className="w-5 h-5 rounded-full bg-muted grid place-items-center text-[10px] nk-num shrink-0">{i + 1}</span>
                <span className="w-32 truncate font-extrabold">{c.name}</span>
                <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
                  <div className="h-full nk-brand-bg rounded-full" style={{ width: `${(c.students / max) * 100}%` }} />
                </div>
                <span className="nk-num w-16 text-end">{c.students.toLocaleString("en-EG")} طالب</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ============================= سجل النسخ والاستعادة (spec §9) =============================

type BackupRunRow = {
  id: string; type: string; target: string; status: string;
  fileName: string | null; sizeBytes: number | null; integrity: string | null;
  error: string | null; startedByName: string; startedAt: string; finishedAt: string | null;
  restoredAt: string | null; restoredByName: string | null; notes: string | null;
};

export function BackupRunsPanel() {
  const [runs, setRuns] = useState<BackupRunRow[] | null>(null);
  useEffect(() => {
    api<{ runs: BackupRunRow[] }>("/api/admin/backup?runs=1", { silent: true })
      .then((d) => setRuns(d.runs))
      .catch(() => setRuns([]));
  }, []);

  if (!runs) return null;
  if (runs.length === 0) {
    return (
      <div className="nk-card rounded-2xl p-4 text-xs font-bold text-muted-foreground">
        سجل النسخ فاضي، أول نسخة هيتسجل هنا بحالتها وفحص السلامة.
      </div>
    );
  }
  return (
    <SectionCard title="سجل النسخ والاستعادة (آخر 30 عملية)" icon={<DatabaseBackup className="w-4 h-4" />}>
      <div className="space-y-1.5 max-h-80 overflow-y-auto nk-scroll">
        {runs.map((r) => (
          <div key={r.id} className="rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-bold flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <span className={cn(
                "w-2 h-2 rounded-full shrink-0",
                r.status === "SUCCESS" ? "bg-emerald-500" : r.status === "FAILED" ? "bg-rose-500" : "bg-amber-400 animate-pulse",
              )} />
              <span className="truncate">
                {r.type === "SCHEDULED" ? "مجدولة" : r.type === "PRE_RESTORE" ? "أمان قبل استعادة" : "يدوية"}
                {r.restoredAt ? " · استعادة" : ""} · {r.fileName ?? "—"}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[10px] text-muted-foreground">
              {r.integrity && (
                <span className={cn("rounded-full px-1.5 py-0.5",
                  r.integrity === "OK" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" : r.integrity === "FAILED" ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" : "bg-muted")}>
                  سلامة: {r.integrity === "OK" ? "تمام" : r.integrity === "FAILED" ? "فشل" : "—"}
                </span>
              )}
              {r.sizeBytes != null && <span className="nk-num">{(r.sizeBytes / 1048576).toFixed(1)}MB</span>}
              <span className="nk-num">{formatDateTimeAR(r.startedAt)}</span>
            </div>
            {r.error && <p className="w-full text-rose-600 text-[11px] dark:text-rose-400">{r.error}</p>}
            {r.notes && <p className="w-full text-muted-foreground text-[11px]">{r.notes}</p>}
          </div>
        ))}
      </div>
    </SectionCard>
  );
}