"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Link2, QrCode, Plus, RefreshCw, Copy, Check, XCircle, Loader2,
  PowerOff, Power, Inbox, RotateCcw, UserPlus, CloudUpload, Wallet, MoreHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, formatDateAR, userCan, type SessionUser } from "./lib";
import { PageHeader, SectionCard, Stat, Chip, Loading, EmptyState } from "./shared";
import { Field, inputCls } from "./students";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlNokhbaMark } from "./shared";
import { WalletDialog } from "./wallet-dialog";

/* ============================================================
   التسجيل الذاتي — إدارة الروابط + صندوق التسجيلات الواردة (المدير)
   ------------------------------------------------------------
   الروابط: إنشاء/تجديد (قفل القديم)/إيقاف وتشغيل + QR جاهز للطباعة.
   اللينك بيفتح فورم التسجيل على نفس صفحة الدخول (/login?reg=token) —
   شغال 24/7 من السحابة حتى لو جهاز السنتر مقفول، والتسجيلات بتنزل
   في الطابور وهنا أول ما الشاشة تتفتح بتحصل مزامنة تلقائية idempotent.
============================================================ */

type RegLink = {
  id: string; token: string; label: string; isActive: boolean;
  useCount: number; submissions: number; createdAt: string; revokedAt: string | null;
  createdByName: string;
};

type Submission = {
  id: string; name: string; studentPhone: string | null; parentName: string | null;
  parentPhone: string; gradeName: string | null; school: string | null; note: string | null;
  entityType?: string; phone?: string | null; subjectName?: string | null;
  subjects?: string | null; teachers?: string | null; // §5 JSON arrays — اختيار الطالب في الفورم
  autoCashPi?: number | null; enrolledGroups?: number | null; // §5 إثراء للصفوف المتزامنة
  status: string; submittedAt: string; reservedCode: string; studentCode: string | null;
  studentId: string | null; syncAttempts: number; lastError: string | null;
  syncedAt: string | null; submitIp: string | null; link: { label: string } | null;
};

/** قراءة JSON array أسماء من حقول التسجيل (subjects/teachers) — آمنة على النص الباظ */
function parseNames(json: string | null | undefined): string[] {
  if (!json) return [];
  try { const a = JSON.parse(json); return Array.isArray(a) ? a.map(String).filter(Boolean) : []; } catch { return []; }
}

function fmtEgp(pi: number): string {
  const v = pi / 100;
  return v.toLocaleString("en-EG", { minimumFractionDigits: v % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

type SyncOutcome = {
  processed: number; created: number; duplicates: number; failed: number;
  enrolledGroups?: number; autoCashPi?: number | null;
};

const STATUS_CHIP: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "في الانتظار", cls: "bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-300" },
  SYNCED: { label: "اتزامن — طالب جديد", cls: "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300" },
  SKIPPED_DUPLICATE: { label: "موجود بالفعل", cls: "bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300" },
  REJECTED: { label: "مرفوض", cls: "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300" },
  SYNCING: { label: "جاري المزامنة", cls: "bg-muted border-border text-muted-foreground" },
};

function linkUrl(token: string): string {
  try {
    return `${window.location.origin}/login?reg=${token}`;
  } catch {
    return `/login?reg=${token}`;
  }
}

export function RegistrationManagerView({ user }: { user: SessionUser }) {
  const [links, setLinks] = useState<RegLink[] | null>(null);
  const [subs, setSubs] = useState<Submission[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [lastSync, setLastSync] = useState<SyncOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [qrLink, setQrLink] = useState<RegLink | null>(null);
  const [qrData, setQrData] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<Submission | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [walletSub, setWalletSub] = useState<Submission | null>(null);

  const load = useCallback(async (withSync = true) => {
    setBusy(true);
    try {
      const [l, r] = await Promise.all([
        api<{ links: RegLink[] }>("/api/registration-links"),
        api<{ submissions: Submission[]; counts: Record<string, number>; lastSync: SyncOutcome | null }>(
          `/api/registrations${withSync ? "" : "?nosync=1"}`,
        ),
      ]);
      setLinks(l.links);
      setSubs(r.submissions);
      setCounts(r.counts);
      setLastSync(r.lastSync);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في تحميل بيانات التسجيل.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(true); }, [load]); // أول فتح = مزامنة تلقائية للطابور السحابي

  async function createLink(regenerate: boolean) {
    setCreating(true);
    try {
      await api("/api/registration-links", { method: "POST", body: { action: regenerate ? "regenerate" : "create", label: newLabel || undefined } });
      toast.success(regenerate ? "اتعمل لينك جديد والقديم اتقفل — ابعت الجديد مكان القديم." : "اتعمل لينك التسجيل — انسخه أواطبعه QR.");
      setNewLabel("");
      load(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    } finally {
      setCreating(false);
    }
  }

  async function toggleLink(l: RegLink) {
    try {
      await api("/api/registration-links", { method: "PATCH", body: { id: l.id, isActive: !l.isActive } });
      toast.success(l.isActive ? "اللينك اتقفل — أي تسجيل جديد هيرفض فورًا." : "اللينك اتفتح تاني.");
      load(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    }
  }

  async function syncOne(id: string) {
    try {
      const r = await api<{ result: SyncOutcome }>("/api/registrations", { method: "POST", body: { id } });
      const extra = r.result.enrolledGroups ? ` — اتسجل في ${r.result.enrolledGroups} ${r.result.enrolledGroups === 1 ? "مجموعة" : "مجموعات"}` : "";
      const cash = r.result.autoCashPi ? ` — دفعة كاش تلقائية ${fmtEgp(r.result.autoCashPi)} ج` : "";
      toast.success(`اتزامن: طالب جديد ${r.result.created}${extra}${cash}${r.result.duplicates ? ` — موجود مسبقًا ${r.result.duplicates}` : ""}${r.result.failed ? ` — فشل ${r.result.failed}` : ""}`);
      load(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "المزامنة فشلت — هتتعاد تلقائيًا.");
    }
  }

  async function rejectSub() {
    if (!rejectTarget) return;
    try {
      await api("/api/registrations", { method: "PATCH", body: { id: rejectTarget.id, reason: rejectReason } });
      toast.success("التسجيل اترفض ومفيش طالب اتعمل منه.");
      setRejectTarget(null);
      setRejectReason("");
      load(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ.");
    }
  }

  function openQr(l: RegLink) {
    setQrLink(l);
    setCopied(false);
    import("qrcode")
      .then((QR) => QR.toDataURL(linkUrl(l.token), {
        width: 640, margin: 4, errorCorrectionLevel: "M",
        color: { dark: "#0B1B4F", light: "#ffffff" },
      }))
      .then(setQrData)
      .catch(() => setQrData(null));
  }

  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(linkUrl(token));
      setCopied(true);
      toast.success("لينك التسجيل اتنسخ — ابعتله في أي مكان.");
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error("انسخ اللينك يدويًا.");
    }
  }

  if (links === null || subs === null) return <Loading label="جاري تحميل التسجيلات الواردة..." />;

  const activeLink = links.find((l) => l.isActive);

  return (
    <div className="space-y-4">
      <PageHeader
        title="التسجيل الذاتي"
        subtitle="لينك + QR للسنتر — الطالب يسجّل من موبايله 24/7 حتى لو جهاز السنتر مقفول، والتسجيلات بتنزل هنا وتتزامن بضغطة أو تلقائيًا."
        action={
          <div className="flex items-center gap-1.5">
            {/* الزرار الأساسي — اللي بيتعمل كل يوم (مراجعة 28/12 بند ١٢) */}
            <button onClick={() => load(true)} disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl nk-brand-bg text-white px-3.5 py-2.5 text-xs font-extrabold shadow transition disabled:opacity-50">
              <RefreshCw className={busy ? "w-4 h-4 animate-spin" : "w-4 h-4"} /> مزامنة الآن
            </button>
            {/* «تجديد اللينك» خطر — في قائمة ⋯ مش زر بارز */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button disabled={creating}
                  className="inline-flex items-center rounded-xl border border-border bg-card p-2.5 text-xs font-extrabold hover:bg-muted transition disabled:opacity-50"
                  aria-label="المزيد">
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => { if (confirm("«تجديد اللينك» بيقفل كل اللينكات النشطة ويعمل واحد جديد — أي لينك قديم مش هيفتح تاني. متأكد؟")) void createLink(true); }} className="text-amber-700 font-extrabold">
                  <RotateCcw className="w-4 h-4" /> تجديد اللينك (يقفل القديم)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />

      {/* ===== ملخص الطابور — سطر واحد بدل ٤ كروت (مراجعة 28/12 بند ١٢) ===== */}
      <div className="rounded-xl border border-border bg-card px-4 py-3 text-xs font-bold text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1">
        <span>في الانتظار <b className={cn(counts.PENDING ? "text-amber-600 dark:text-amber-400" : "text-foreground")}>{counts.PENDING ?? 0}</b></span>
        <span>طلاب جدد اتعملوا <b className="text-emerald-600 dark:text-emerald-400">{counts.SYNCED ?? 0}</b></span>
        <span>مسجلين بالفعل <b className="text-foreground">{counts.SKIPPED_DUPLICATE ?? 0}</b></span>
        <span>مرفوضين <b className="text-foreground">{counts.REJECTED ?? 0}</b></span>
      </div>
      {lastSync && (lastSync.processed > 0 || lastSync.failed > 0) && (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-xs font-bold text-muted-foreground flex items-center gap-2">
          <CloudUpload className="w-4 h-4 nk-brand-text" />
          آخر مزامنة: طالب جديد {lastSync.created} — تكرار اتخطى {lastSync.duplicates}{lastSync.failed ? ` — فشل ${lastSync.failed} (هيتعاد)` : ""}
        </div>
      )}

      {/* ===== الروابط ===== */}
      <SectionCard title="روابط التسجيل" icon={<Link2 className="w-4 h-4" />}
        action={
          <button onClick={() => createLink(false)} disabled={creating}
            className="inline-flex items-center gap-1.5 rounded-lg nk-brand-bg text-white px-3 py-2 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50">
            <Plus className="w-4 h-4" /> لينك جديد
          </button>
        }>
        <p className="text-[11px] font-bold text-muted-foreground mb-3 flex items-center gap-1.5">
          <Plus className="w-3.5 h-3.5" /> «لينك جديد» بيضيف لينك تاني — ولو اللينك المنتشر اتسرّب، «تجديد» من قائمة ⋯ فوق.
        </p>
        {links.length === 0 ? (
          <EmptyState icon={<Link2 className="w-6 h-6" />} title="مفيش لينكات لسه"
            hint="اعمل لينك التسجيل، اطبعه QR وعلّقه على السنتر أو ابعته في جروب الطلاب." />
        ) : (
          <div className="space-y-2.5">
            {links.map((l) => (
              <div key={l.id} className="rounded-xl border border-border bg-card px-3.5 py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-extrabold text-sm truncate">{l.label}</span>
                    {l.isActive
                      ? <Chip className="bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300">شغال</Chip>
                      : <Chip>مقفول</Chip>}
                  </div>
                  <p className="text-[11px] font-semibold text-muted-foreground mt-0.5 truncate" dir="ltr">
                    {linkUrl(l.token)}
                  </p>
                  <p className="text-[11px] font-semibold text-muted-foreground mt-0.5">
                    {l.useCount} تسجيل عبر اللينك — عمله {l.createdByName} · {formatDateAR(l.createdAt)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => copy(l.token)} title="نسخ اللينك"
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-2 text-xs font-extrabold hover:bg-muted transition">
                    {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  </button>
                  <button onClick={() => openQr(l)} title="QR للطباعة"
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-2 text-xs font-extrabold hover:bg-muted transition">
                    <QrCode className="w-4 h-4" />
                  </button>
                  <button onClick={() => toggleLink(l)} title={l.isActive ? "إيقاف" : "تشغيل"}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-2 text-xs font-extrabold hover:bg-muted transition">
                    {l.isActive ? <PowerOff className="w-4 h-4 text-rose-600" /> : <Power className="w-4 h-4 text-emerald-600" />}
                  </button>
                </div>
              </div>
            ))}
            {links.length > 0 && !activeLink && (
              <p className="text-xs font-bold text-amber-600 dark:text-amber-400 px-1">
                مفيش لينك شغال حاليًا — الطالب اللي هيفتح أي لينك قديم هيشوف «التسجيل مقفول».
              </p>
            )}
          </div>
        )}
      </SectionCard>

      {/* ===== صندوق التسجيلات الواردة ===== */}
      <SectionCard title="التسجيلات الواردة" icon={<Inbox className="w-4 h-4" />}>
        {subs.length === 0 ? (
          <EmptyState icon={<Inbox className="w-6 h-6" />} title="مفيش تسجيلات واردة"
            hint="أول ما حد يسجّل من اللينك هيظهر هنا فورًا ويتم عمل الطالب أول مزامنة." />
        ) : (
          <div className="space-y-2.5">
            {subs.map((s) => {
              const chip = STATUS_CHIP[s.status] ?? STATUS_CHIP.PENDING;
              return (
                <div key={s.id} className="rounded-xl border border-border bg-card px-3.5 py-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="font-extrabold text-sm">{s.name}</span>
                    {s.entityType === "TEACHER" && (
                      <Chip className="bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300">مدرس — يحتاج اعتماد الإدارة</Chip>
                    )}
                    <Chip className={chip.cls}>{chip.label}</Chip>
                    <span className="text-xs font-bold text-muted-foreground" dir="ltr">{s.entityType === "TEACHER" ? (s.phone ?? s.parentPhone) : s.parentPhone}</span>
                    {s.studentPhone && s.studentPhone !== s.parentPhone && (
                      <span className="text-xs font-bold text-muted-foreground" dir="ltr">طالب: {s.studentPhone}</span>
                    )}
                    <span className="ms-auto text-[11px] font-semibold text-muted-foreground">{formatDateAR(s.submittedAt)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11px] font-semibold text-muted-foreground">
                    {s.entityType === "TEACHER" && s.subjectName && <span>مادة: {s.subjectName}</span>}
                    {s.entityType !== "TEACHER" && parseNames(s.subjects).length > 0 && <span>مواد: {parseNames(s.subjects).join("، ")}</span>}
                    {s.entityType !== "TEACHER" && parseNames(s.teachers).length > 0 && <span>مدرسين: {parseNames(s.teachers).join("، ")}</span>}
                    {s.gradeName && <span>{s.gradeName}</span>}
                    {s.school && <span>مدرسة {s.school}</span>}
                    {s.note && <span>ملاحظة: {s.note}</span>}
                    <span>لينك: {s.link?.label ?? "—"}</span>
                    <span>كود مبدئي: {s.reservedCode}</span>
                    {s.studentId && <span className="nk-brand-text font-extrabold">كود الطالب النهائي: {s.studentCode}</span>}
                    {s.syncAttempts > 0 && <span>محاولات مزامنة: {s.syncAttempts}</span>}
                    {s.lastError && s.status === "PENDING" && <span className="text-rose-600 dark:text-rose-400">آخر خطأ: {s.lastError}</span>}
                  </div>
                  {s.status === "SYNCED" && s.entityType !== "TEACHER" && s.studentId && (
                    <div className="flex flex-wrap items-center gap-2 mt-2.5">
                      {(s.enrolledGroups ?? 0) > 0 && (
                        <Chip className="bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300">
                          اتسجل في {s.enrolledGroups} {(s.enrolledGroups ?? 0) === 1 ? "مجموعة" : "مجموعات"}
                        </Chip>
                      )}
                      {(s.autoCashPi ?? 0) > 0 && (
                        <Chip className="bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300">
                          ✓ دفع كاش تلقائي {fmtEgp(s.autoCashPi ?? 0)} ج
                        </Chip>
                      )}
                      {/* بنود المالك 28/12 بند ٥: زرار المحفظة للمدير بس */}
                      {user.role === "MANAGER" && (
                        <button onClick={() => setWalletSub(s)} title="محفظة الطالب — شحن يدوي أو صرف تمن الحصة"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-extrabold hover:bg-muted transition">
                          <Wallet className="w-3.5 h-3.5" /> المحفظة
                        </button>
                      )}
                    </div>
                  )}
                  {(s.status === "PENDING" || s.status === "REJECTED") && (
                    <div className="flex items-center gap-2 mt-2.5">
                      {s.status === "PENDING" && s.entityType === "TEACHER" && (
                        <button onClick={async () => {
                          try {
                            await api("/api/registrations", { method: "PATCH", body: { id: s.id, action: "approve-teacher" } });
                            toast.success(`اتعتمد تسجيل المدرس ${s.name} — كود البورتال اتولد وابعتله بنفسك. حساب موظف قرار منفصل.`);
                            load(false);
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : "الاعتماد فشل.");
                          }
                        }} disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-lg nk-brand-bg text-white px-3 py-1.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50">
                          <CloudUpload className="w-3.5 h-3.5" /> اعتماد المدرس (كود بورتال)
                        </button>
                      )}
                      {s.status === "PENDING" && s.entityType !== "TEACHER" && (
                        <button onClick={() => syncOne(s.id)} disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-lg nk-brand-bg text-white px-3 py-1.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50">
                          <CloudUpload className="w-3.5 h-3.5" /> اعتماده كطالب الآن
                        </button>
                      )}
                      {s.status !== "REJECTED" && (
                        <button onClick={() => { setRejectTarget(s); setRejectReason(""); }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 px-3 py-1.5 text-xs font-extrabold hover:bg-rose-100 dark:hover:bg-rose-900 transition">
                          <XCircle className="w-3.5 h-3.5" /> رفض
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      {/* ===== دايلوج محفظة الطالب (شحن يدوي / صرف تمن الحصة الجاهز) ===== */}
      {walletSub?.studentId && (
        <WalletDialog
          open={!!walletSub}
          onOpenChange={(o) => { if (!o) setWalletSub(null); }}
          studentId={walletSub.studentId}
          studentName={walletSub.name}
          defaultWithdrawPi={walletSub.autoCashPi}
          canSettle={userCan(user, "ADJUST_BALANCE")}
          canAdd={user.role === "MANAGER"} /* بنود المالك 28/12: الشحن للمدير بس */
        />
      )}

      {/* ===== دايلوج QR ===== */}
      <Dialog open={!!qrLink} onOpenChange={(o) => { if (!o) { setQrLink(null); setQrData(null); } }}>
        <DialogContent className="max-w-sm grid-cols-1" style={{ maxWidth: "24rem" }}>
          <DialogHeader>
            <DialogTitle>QR لينك التسجيل — {qrLink?.label}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3">
            <div className="rounded-2xl border border-border bg-white p-3 w-full grid place-items-center min-h-[260px]">
              {qrData
                ? <img src={qrData} alt="QR لينك التسجيل" className="w-[280px] max-w-full h-auto rounded-lg" />
                : <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />}
            </div>
            <div className="flex items-center gap-2 w-full">
              <AlNokhbaMark size={22} />
              <code className="flex-1 text-[11px] font-bold bg-muted rounded-lg px-2.5 py-2 truncate" dir="ltr">
                {qrLink ? linkUrl(qrLink.token) : ""}
              </code>
            </div>
            <div className="flex gap-2 w-full">
              <button onClick={() => qrLink && copy(qrLink.token)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl nk-brand-bg text-white px-3 py-2.5 text-xs font-extrabold">
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} نسخ اللينك
              </button>
              {qrData && (
                <a href={qrData} download={`alnokhba-registration-${qrLink?.id}.png`}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-extrabold hover:bg-muted transition">
                  <QrCode className="w-4 h-4" /> نزّل الصورة
                </a>
              )}
            </div>
            <p className="text-[11px] font-semibold text-muted-foreground text-center">
              الطالب بيمسح الكود بكاميرا موبايله أو يفتح اللينك — يسجّل على طول من غير جهاز السنتر.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* ===== دايلوج الرفض ===== */}
      <Dialog open={!!rejectTarget} onOpenChange={(o) => { if (!o) setRejectTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>رفض تسجيل وارد — {rejectTarget?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Field label="سبب الرفض (بيتسجل في التدقيق)">
              <input className={inputCls(false)} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)}
                placeholder="مثال: بيانات ناقصة / تسجيل وهمي" />
            </Field>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setRejectTarget(null)} className="rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-extrabold hover:bg-muted transition">
                إلغاء
              </button>
              <button onClick={rejectSub} disabled={!rejectReason.trim()}
                className="rounded-xl bg-rose-600 text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97] disabled:opacity-50">
                تأكيد الرفض
              </button>
            </div>
            <p className="text-[11px] font-semibold text-muted-foreground">
              الرفض بيمنع عمل طالب من التسجيل ده، والصف بيتقفل نهائيًا في الطابور.
            </p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
