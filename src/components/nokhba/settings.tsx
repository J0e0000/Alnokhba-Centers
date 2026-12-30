"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Palette, MessageCircle, Users, ScrollText, Loader2, Save, Plus, Pencil, Trash2,
  ShieldCheck, Eye, Upload, Variable, Smartphone, SlidersHorizontal, ScanLine,
  Sparkles, PlugZap, KeyRound, Trash, Grid3x3, Paintbrush, Check, Sun, Moon, Copy, Download,
  Banknote,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, applyCenterBranding, BRAND_DEFAULTS, type SessionUser, formatDateTimeAR } from "./lib";
import { applyUiColorTheme, normalizeUiColorTheme, type UiColorTheme } from "./skin";
import { PasswordInput } from "./password-input";
import { PageHeader, Chip, Loading, SectionCard, EmptyState, useNkMode, type NkMode } from "./shared";
import { setLang } from "@/lib/lang";
import { LEGAL } from "@/config/legal";
import { AttendanceTab } from "./settings-attendance";
import { ModulesTab } from "./settings-modules";
import { Field, inputCls } from "./students";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  PERMISSION_IDS, buildGrantsFromResolved,
} from "@/lib/permission-catalog";
import { PermissionsEditorDialog, StaffModulesEditorDialog, type EditorStaff } from "./user-editors";
import { EXTRAS_META, EXTRAS_KEYS } from "@/config/extras"; /* NK+ */
import { useExtras } from "./extras/flags"; /* NK+ */
import { openWhatsNew } from "./extras/whats-new"; /* NK+ */

/* ============================================================
   تنبيهات الواتساب (opt-in)، المدير بيفعّل نوع التنبيه وحد الرصيد
   ويسجّل ملاحظة الموافقة (الوالد وافق يستقبل رسايل).
   بدون التفعيل ده، أزرار الواتساب في النظام كله مقفولة، ده شرط الأمانة.
============================================================ */
function WhatsAppAlertsCard() {
  const [cfg, setCfg] = useState<{
    waPaymentsEnabled: boolean; waLowBalanceEnabled: boolean;
    waLowBalanceThreshold: number; waConsentNote: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState("");

  const load = useCallback(() => {
    api<{ whatsappAlerts: typeof cfg }>("/api/settings", { silent: true })
      .then((d) => { setCfg(d.whatsappAlerts); setConsent(d.whatsappAlerts?.waConsentNote ?? ""); })
      .catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await api("/api/settings", { method: "PATCH", body });
      await load();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  if (!cfg) return null;
  const thresholdEGP = (cfg.waLowBalanceThreshold / 100).toLocaleString("en-EG");

  return (
    <SectionCard title="تنبيهات الواتساب، تفعيل من المدير" icon={<MessageCircle className="w-4 h-4" />}>
      <div className="space-y-3">
        <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-3">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span>
              <span className="block text-sm font-extrabold">تأكيد الدفعات</span>
              <span className="block text-[11px] text-muted-foreground font-semibold">زرار «واتساب للوالد» يظهر بعد كل دفعة ناجحة</span>
            </span>
            <StateSwitch checked={cfg.waPaymentsEnabled} disabled={busy}
              onCheckedChange={(v) => patch({ waPaymentsEnabled: v })}
              label="تفعيل تنبيهات الدفع" />
          </label>

          <div className="border-t border-border/60" />

          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span>
              <span className="block text-sm font-extrabold">تنبيه الرصيد المنخفض</span>
              <span className="block text-[11px] text-muted-foreground font-semibold">
                طابور رسايل للطلاب اللي عليهم فلوس، الحد الحالي: {thresholdEGP} ج
              </span>
            </span>
            <StateSwitch checked={cfg.waLowBalanceEnabled} disabled={busy}
              onCheckedChange={(v) => patch({ waLowBalanceEnabled: v })}
              label="تفعيل تنبيهات الرصيد" />
          </label>

          {cfg.waLowBalanceEnabled && (
            <div className="space-y-1.5 pt-1">
              <label htmlFor="wa-threshold" className="text-xs font-bold text-muted-foreground">
                حد التنبيه بالجنيه (التنبيه لما المدينون يتخطوه)
              </label>
              <input id="wa-threshold" dir="ltr" inputMode="decimal" disabled={busy}
                className={inputCls(false)}
                defaultValue={cfg.waLowBalanceThreshold / 100}
                onBlur={(e) => {
                  const egp = parseFloat(e.target.value);
                  if (isFinite(egp) && egp >= 0 && Math.round(egp * 100) !== cfg.waLowBalanceThreshold) {
                    patch({ waLowBalanceThreshold: Math.round(egp * 100) });
                  }
                }}
                placeholder="50" />
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="wa-consent" className="text-xs font-bold text-muted-foreground">
            ملاحظة موافقة ولي الأمر — اكتب هنا مين من الأولياء وافق يستقبل الرسايل ومتى
          </label>
          <textarea id="wa-consent" rows={2} disabled={busy}
            className="w-full rounded-xl border border-input bg-card px-3 py-2.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={consent} onChange={(e) => setConsent(e.target.value)}
            placeholder="مثلاً: أولياء أمور المجموعة A وافقوا في اجتماع أول الشهر" />
          <button onClick={() => patch({ waConsentNote: consent })} disabled={busy}
            className="text-xs font-extrabold nk-brand-text hover:underline disabled:opacity-50">
            حفظ الملاحظة
          </button>
        </div>

        <p className="text-[11px] text-muted-foreground font-semibold leading-relaxed">
          التسليم يدوي في كل الأحوال: النظام بيجهّز الرسالة ويفتح محادثة واتساب لولي الأمر،
          والإرسال الفعلي بيبقى بضغطة منك. مفيش إرسال أوتوماتيك بدون موافقة صريحة.
        </p>
      </div>
    </SectionCard>
  );
}

/* ============================================================
   زكي، العقل الذكي: توصيل أي موديل متوافق مع OpenAI (اختياري).
   من غير موديل → المخ الحتمي المدمج شغال بنفس الأدوات والصلاحيات.
   المفتاح بيتخزن سيرفري ومش بيرجع للعرض، الذيل بس.
============================================================ */
function AgentBrainTab() {
  const [cfg, setCfg] = useState<{ baseUrl: string; model: string; hasKey: boolean; keyTail: string; envConfigured: boolean; zaiKeyConfigured?: boolean } | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    api<{ agentLlm: typeof cfg }>("/api/settings", { silent: true })
      .then((d) => {
        if (!d.agentLlm) return;
        setCfg(d.agentLlm);
        setBaseUrl(d.agentLlm.baseUrl ?? "");
        setModel(d.agentLlm.model ?? "");
      })
      .catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save(clearKey = false) {
    setBusy(true);
    setTestResult(null);
    try {
      const body: Record<string, unknown> = { agentLlmBaseUrl: baseUrl, agentLlmModel: model };
      if (apiKey.trim()) body.agentLlmApiKey = apiKey.trim();
      if (clearKey) body.agentLlmClearKey = true;
      await api("/api/settings", { method: "PATCH", body });
      setApiKey("");
      toast.success("إعدادات العقل الذكي اتحفظت، زكي هيستخدمها من أول محادثة جديدة.");
      await load();
    } catch { /* toast من api */ } finally { setBusy(false); }
  }

  // مسح الإعداد الخارجي بالكامل (رابط + موديل + مفتاح) — «حفظ الإعداد» متقفل لما الحقول فاضية،
  // فالمسح محتاج نداء صريح: الـAPI بيتعامل مع الحقل الفاضي كـnull وبيفصل الموديل الخارجي
  // وبيرجّع زكي لعقل السيرفر (GLM المدمج) فورًا.
  async function clearExternalModel() {
    setBusy(true);
    setTestResult(null);
    try {
      await api("/api/settings", { method: "PATCH", body: { agentLlmBaseUrl: "", agentLlmModel: "", agentLlmClearKey: true } });
      setBaseUrl(""); setModel(""); setApiKey("");
      toast.success("اتمسح الإعداد الخارجي — زكي هيشتغل بعقل السيرفر (GLM المدمج) من أول محادثة جديدة.");
      await load();
    } catch { /* toast من api */ } finally { setBusy(false); }
  }

  async function test() {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api<{ ok: boolean; error?: string; latencyMs?: number; sample?: string }>("/api/agent/llm-test", {
        method: "POST",
        body: { baseUrl, model, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) },
      });
      setTestResult(r.ok
        ? { ok: true, text: `الموديل رد في ${r.latencyMs}ms، «${r.sample ?? "تمام"}»` }
        : { ok: false, text: r.error ?? "فشل الاتصال." });
    } catch { setTestResult({ ok: false, text: "فشل الاختبار، جرب تاني." }); } finally { setTesting(false); }
  }

  if (!cfg) return <Loading />;
  const filled = baseUrl.trim() && model.trim();

  return (
    <div className="space-y-4">
      <PageHeader title="زكي، العقل الذكي" subtitle="وصّل زكي بأي موديل ذكي متوافق مع OpenAI، أو خلّيه بالمخ المدمج" />
      <SectionCard title="موديل زكي اللغوي (اختياري)" icon={<Sparkles className="w-4 h-4" />}>
        <div className="space-y-3">
          <div className="rounded-xl border nk-brand-border nk-brand-bg-soft p-3.5 text-xs font-bold leading-relaxed space-y-1">
            <p className="font-black text-sm">زكي شغال دلوقتي بـ: {cfg.envConfigured ? "موديل من إعدادات السيرفر" : cfg.baseUrl && cfg.model ? "الموديل الموصّل من هنا" : cfg.zaiKeyConfigured ? "عقل GLM المدمج بمفتاح ZAI من إعدادات السيرفر" : "المخ المدمج (بدون موديل خارجي)"}</p>
            <p className="text-muted-foreground">
              المخ المدمج بيفهم الطلبات الشائعة وينفذها بنفس الأدوات والصلاحيات والتأكيد.
              لو توصّلت موديل ذكي (OpenAI أو OpenRouter أو Groq أو أي خدمة متوافقة، أو سيرفر محلي زي Ollama)، زكي هيفهم أي صيغة وتلقائية أكتر.
            </p>
            <p className="text-muted-foreground">
              موديلات مفتوحة المصدر قوية في العربي (كلها تشتغل من OpenRouter أو Groq أو Ollama):
              <span dir="ltr" className="font-extrabold nk-brand-text inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5 align-middle">
                <span>Qwen3</span>
                <span>Llama 3.3 70B</span>
                <span>ALLaM 7B/13B</span>
                <span>Jais 30B</span>
                <span>Falcon-H1-Arabic</span>
              </span>
              كلها بتدعم function calling، فتقدر تشغّل أدوات زكي كاملة.
            </p>
            {cfg.envConfigured && <p className="text-amber-600 dark:text-amber-400">ملحوظة: إعدادات السيرفر (ENV) عندها الأولوية، الإعداد من هنا بيتجاهل لحد ما تتشال من الـ ENV.</p>}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="llm-url" className="text-xs font-bold text-muted-foreground">رابط الخدمة (Base URL)</label>
              <input id="llm-url" dir="ltr" disabled={busy} className={inputCls(false)} value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" autoComplete="off" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="llm-model" className="text-xs font-bold text-muted-foreground">اسم الموديل</label>
              <input id="llm-model" dir="ltr" disabled={busy} className={inputCls(false)} value={model}
                onChange={(e) => setModel(e.target.value)} placeholder="gpt-4o-mini" autoComplete="off" />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="llm-key" className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5" /> مفتاح الـ API
              {cfg.hasKey && <span className="nk-brand-text">مخزّن (ينتهي بـ ••••{cfg.keyTail})</span>}
            </label>
            <input id="llm-key" dir="ltr" type="password" disabled={busy} className={inputCls(false)} value={apiKey}
              onChange={(e) => setApiKey(e.target.value)} placeholder={cfg.hasKey ? "اتركه فاضي لو مش هتغيّره" : "sk-..."} autoComplete="new-password" />
            <p className="text-[10.5px] text-muted-foreground font-semibold">المفتاح بيتخزن على السيرفر بس ومش بيظهر لأي حد تاني، حتى في سجل العمليات بيتسجل مقنّع.</p>
          </div>

          {testResult && (
            <div className={cn("rounded-xl border px-3.5 py-2.5 text-xs font-extrabold",
              testResult.ok ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300")}>
              {testResult.ok ? "✓ " : "✕ "}{testResult.text}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <button onClick={() => save()} disabled={busy || !filled}
              className="rounded-xl nk-brand-bg text-white px-4 py-2.5 text-sm font-black flex items-center gap-1.5 disabled:opacity-40 active:scale-[0.98] transition">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} حفظ الإعداد
            </button>
            <button onClick={test} disabled={testing || !filled}
              className="rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-extrabold text-muted-foreground flex items-center gap-1.5 disabled:opacity-40 active:scale-[0.98] transition">
              {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />} جرب الاتصال
            </button>
            {cfg.hasKey && (
              <button onClick={() => save(true)} disabled={busy}
                className="rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-extrabold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 disabled:opacity-40">
                <Trash className="w-4 h-4" /> شيل المفتاح
              </button>
            )}
            {(cfg.baseUrl || cfg.model) && (
              <button onClick={clearExternalModel} disabled={busy}
                className="rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-extrabold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 disabled:opacity-40">
                <Trash2 className="w-4 h-4" /> مسح الإعداد الخارجي
              </button>
            )}
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

/* مراجعة 28/12 13:05: من ٨ تابات لـ٤ + «إعدادات متقدمة» في الآخر —
   «هوية ورسايل» (الهوية + قوالب واتساب) · «الفريق» (الموظفين) · «الحضور» · «سجل العمليات»،
   و«تفضيلاتي» خرجت من الإعدادات لقائمة حساب المستخدم جنب «تسجيل الخروج»،
   و«أقسام المنتج» و«زكي» بقوا في صفحة «إعدادات متقدمة» واحدة في الآخر */
const TABS = [
  { id: "identity", label: "هوية ورسايل", icon: <Palette className="w-4 h-4" /> },
  // بند ٨ (برومبت الإصلاح): تاب المالية — «حد السالب المسموح للطالب» — للمدير بس
  { id: "finance", label: "المالية", icon: <Banknote className="w-4 h-4" /> },
  { id: "attendance", label: "الحضور", icon: <ScanLine className="w-4 h-4" /> },
  { id: "staff", label: "الفريق", icon: <Users className="w-4 h-4" /> },
  { id: "audit", label: "سجل العمليات", icon: <ScrollText className="w-4 h-4" /> },
  { id: "advanced", label: "إعدادات متقدمة", icon: <Grid3x3 className="w-4 h-4" /> },
] as const;

export function SettingsView({ user, userModules, singleTenant = false, onBrandingChanged }: {
  user: SessionUser;
  /** حالة أقسام المنتج *للحساب ده* — تاب زكي بيتخفي لو القسم مقفول */
  userModules?: Record<string, { enabled: boolean }> | null;
  /** نسخة السنتر (NK_SINGLE_TENANT=1): أقسام المنتج لأدمن المنصة بس — التاب بيتخفي عن المدير */
  singleTenant?: boolean;
  onBrandingChanged: (c: SessionUser["center"]) => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("identity");
  // زكي مقفول للحساب/النسخة → قسم زكي بيتخفي جوه «إعدادات متقدمة» (والسيرفر بيرفض الـ API كمان)
  const zakiOn = userModules?.ai_agent?.enabled !== false;
  // نسخة السنتر: أقسام المنتج مش للمدير — بيتحكم فيه أدمن المنصة من لوحة الأدمن
  const modulesTabVisible = user.role === "MANAGER" && !singleTenant;

  return (
    <div className="space-y-4">
      <PageHeader title="الإعدادات" subtitle="هوية ورسايل · الفريق · الحضور · سجل العمليات" />

      <div className="flex flex-wrap gap-1.5 pb-1">
        {TABS.filter((t) => {
          if (user.role !== "MANAGER" && (t.id === "finance" || t.id === "attendance" || t.id === "advanced")) return false;
          if (t.id === "advanced" && !modulesTabVisible && !(user.role === "MANAGER" && zakiOn)) return false;
          return true;
        }).map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={cn(
              "shrink-0 rounded-2xl border px-4 py-2.5 font-extrabold text-sm transition flex items-center gap-2",
              tab === t.id ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground hover:text-foreground"
            )}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === "identity" && (
        <>
          <BrandingTab user={user} singleTenant={singleTenant} onBrandingChanged={onBrandingChanged} />
          <WhatsAppTab user={user} />
        </>
      )}
      {/* المالية (بند ٨) والحضور (قدرات المركز) للمدير بس، السيرفر بيرفض أي تعديل من غيره فالتاب مالوش لازمة للموظف */}
      {tab === "finance" && user.role === "MANAGER" && <FinanceTab />}
      {tab === "attendance" && user.role === "MANAGER" && <AttendanceTab />}
      {tab === "staff" && <StaffTab />}
      {tab === "audit" && <AuditTab />}
      {/* إعدادات متقدمة — صفحة واحدة في الآخر: أقسام المنتج + زكي (مراجعة 28/12 13:05) */}
      {tab === "advanced" && (
        <>
          {modulesTabVisible && <ModulesTab />}
          {user.role === "MANAGER" && zakiOn && <AgentBrainTab />}
          {!modulesTabVisible && !(user.role === "MANAGER" && zakiOn) && (
            <div className="nk-card rounded-2xl"><EmptyState title="مفيش إعدادات متقدمة لحسابك" hint="أقسام المنتج بتتحكم منها لو كانت مفعولة لحسابك." /></div>
          )}
        </>
      )}

      {/* بصمة الإصدار، المدير بيقارنها بآخر commit عشان يتأكد إن التحديث وصل لجهازه */}
      <p className="text-center text-[10.5px] font-bold text-muted-foreground/60 pt-1" dir="ltr">
        AlNokhba Management · build {process.env.NEXT_PUBLIC_BUILD_ID ?? "—"}
      </p>
    </div>
  );
}

// ============================= FINANCE (بند ٨ — برومبت الإصلاح) =============================

/** تاب المالية — «حد السالب المسموح للطالب»: افتراضي ٥٠٠ ج.م وقابل للتعديل.
 *  بند ٢ (٣٠ ديسمبر): الحضور مايتوقفش أبدًا — اللي بيتوقف هو الخصم بس، والفرق
 *  بيظهر «مستحق فوق الحد» أحمر في كشف الطالب وبيتقاص أول ما الرصيد يتشحن.
 *  السحب النقدي مقفول عند الرصيد المتاح — وده سلوك مقصود. */
function FinanceTab() {
  const [limitEgp, setLimitEgp] = useState<number | null>(null);
  const [isDefault, setIsDefault] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api<{ negativeLimit: { limitEgp: number; defaultEgp: number; isDefault: boolean } }>("/api/settings/finance", { silent: true });
      setLimitEgp(d.negativeLimit.limitEgp);
      setIsDefault(d.negativeLimit.isDefault);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "تعذر تحميل إعدادات المالية.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (saving) return;
    const v = Number(limitEgp);
    if (!Number.isFinite(v) || v < 0 || v > 100000) {
      toast.error("اكتب قيمة صحيحة بين 0 و 100,000 ج.م.");
      return;
    }
    setSaving(true);
    try {
      await api("/api/settings/finance", { method: "PATCH", body: { limitEgp: v } });
      toast.success(`اتحفظ — حد السالب المسموح بقى ${v.toLocaleString("en-EG")} ج.م`);
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "الحفظ ماعملش، جرب تاني.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SectionCard title="الإعدادات المالية" icon={<Banknote className="w-4 h-4" />}>
      {loading ? (
        <Loading label="جاري تحميل إعدادات المالية…" />
      ) : (
        <div className="space-y-4">
          <div>
            <label className="text-[14px] font-extrabold block">حد السالب المسموح للطالب</label>
            <p className="text-[12px] font-bold text-muted-foreground mt-1 mb-3 leading-relaxed">
              لو وصل للحد، أي خصم زيادة بيتوقف — والفرق بيظهر على المحفظة «مستحق فوق الحد»
              ويبتقاص أول ما الرصيد يتشحن. تسجيل الحضور مايتوقفش أبدًا عشان الفلوس،
              والسحب النقدي مقفول عند الرصيد المتاح (سلوك مقصود).
            </p>
            <div className="flex items-end gap-2 flex-wrap">
              <div className="relative w-44">
                <input
                  inputMode="decimal"
                  value={limitEgp ?? ""}
                  onChange={(e) => setLimitEgp(Number(e.target.value) || 0)}
                  className="w-full rounded-xl border-2 border-input bg-card px-4 pe-14 py-3 text-[16px] font-extrabold nk-num outline-none focus:border-[color:var(--c-primary)]"
                  dir="ltr"
                  data-testid="finance-negative-limit"
                />
                <span className="absolute end-4 top-1/2 -translate-y-1/2 text-[13px] font-extrabold text-muted-foreground pointer-events-none">ج.م</span>
              </div>
              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="rounded-xl nk-brand-bg text-white font-extrabold px-5 py-3 text-[13px] disabled:opacity-60 flex items-center gap-2 active:scale-[0.98] transition"
                data-testid="finance-negative-limit-save"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} حفظ
              </button>
              {isDefault && limitEgp != null && (
                <span className="rounded-full bg-muted px-3 py-1.5 text-[11px] font-extrabold text-muted-foreground">
                  الافتراضي 500 ج.م — عدّل الرقم لو حابب
                </span>
              )}
            </div>
          </div>
          <p className="text-[12px] font-bold text-muted-foreground bg-muted/50 rounded-xl px-3.5 py-2.5 leading-relaxed m-0">
            مثال: حد 500 ج.م → طالب عليه 500 ج.م مش هيتحمل عليه حصة جديدة ولا هتتسحب من محفظته
            فلوس تزيد الدين، لحد ما يتسدد جزء.
          </p>
        </div>
      )}
    </SectionCard>
  );
}

// ============================= BRANDING =============================

type Branding = {
  name: string; logo: string | null; primaryColor: string; secondaryColor: string;
  accentColor: string | null; phone: string; whatsapp: string; address: string;
  slogan: string; signature: string;
};

function BrandingTab({ user, singleTenant = false, onBrandingChanged }: { user: SessionUser; /** نسخة السنتر: مبدّل ثيم الألوان بيتظهر هنا بس */ singleTenant?: boolean; onBrandingChanged: (c: SessionUser["center"]) => void }) {
  const [form, setForm] = useState<Branding | null>(null);
  const [uiTheme, setUiTheme] = useState<UiColorTheme>("orbit");
  const [themeBusy, setThemeBusy] = useState<UiColorTheme | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ branding: Branding; uiTheme?: string }>("/api/settings").then((d) => {
      setForm(d.branding);
      setUiTheme(normalizeUiColorTheme(d.uiTheme));
    }).catch(() => {});
  }, []);

  if (!form) return <Loading />;

  function set<K extends keyof Branding>(k: K, v: Branding[K]) {
    setForm((f) => (f ? { ...f, [k]: v } : f));
  }

  /** تبديل ثيم الألوان — بيظهر فورًا على الجهاز وبيتحفظ في قاعدة السنتر */
  async function pickTheme(t: UiColorTheme) {
    if (t === uiTheme || themeBusy) return;
    const prev = uiTheme;
    setUiTheme(t);
    applyUiColorTheme(t); // معاينة فورية — قبل ما السيرفر يرد
    setThemeBusy(t);
    try {
      await api("/api/settings", { method: "PATCH", body: { uiTheme: t === "classic" ? null : t } });
      toast.success(t === "classic" ? "رجعنا للكلاسيكي الفاتح." : t === "orbit" ? "رجعنا للمداري الداكن." : "الثيم اتغيّر واتحفظ — هيبقى على كل الأجهزة.");
    } catch {
      setUiTheme(prev);
      applyUiColorTheme(prev); // رجّع الشكل القديم لو الحفظ فشل
    } finally {
      setThemeBusy(null);
    }
  }

  async function save() {
    setBusy(true);
    try {
      const res = await api<{ branding: Branding }>("/api/settings", { method: "PATCH", body: form });
      toast.success("تم حفظ هوية السنتر، بتظهر في كل حتة.");
      applyCenterBranding(res.branding as unknown as SessionUser["center"]);
      onBrandingChanged({ ...user.center!, ...res.branding } as SessionUser["center"]);
    } catch { /* toast */ } finally { setBusy(false); }
  }

  function onLogoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 400 * 1024) {
      toast.error("اللوجو كبير، ارفع صورة أقل من 400KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => set("logo", String(reader.result));
    reader.readAsDataURL(file);
  }

  const preview = form;

  return (
    <div className="space-y-4">
      {/* ثيم الألوان — نسخ السنترات بس (المنصة الأساسية بهوية Orbit الثابتة) */}
      {singleTenant && <UiThemeCard current={uiTheme} busy={themeBusy} onPick={pickTheme} />}
      <div className="grid lg:grid-cols-2 gap-4">
      <SectionCard title="بيانات الهوية" icon={<Palette className="w-4 h-4" />} action={
        <button onClick={save} disabled={busy} className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2 shadow flex items-center gap-1.5 text-sm disabled:opacity-60">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} حفظ
        </button>
      }>
        <div className="space-y-3.5">
          <Field label="اسم السنتر" required>
            <input className={inputCls(false)} value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>

          <div className="flex items-end gap-3">
            <div className="flex-1">
              <Field label="اللوجو" hint="PNG أو JPG، صغير وأنيق">
                <button onClick={() => fileRef.current?.click()} className="w-full h-11 rounded-xl border-2 border-dashed border-input bg-card font-bold text-sm flex items-center justify-center gap-2 hover:bg-muted/40">
                  <Upload className="w-4 h-4" /> {form.logo ? "غيّر اللوجو" : "ارفع لوجو"}
                </button>
              </Field>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={onLogoFile} />
            </div>
            {form.logo && (
              <button onClick={() => set("logo", null)} className="text-rose-600 text-xs font-bold pb-3 dark:text-rose-400">مسح</button>
            )}
          </div>

          {/* الألوان ثابتة من البراند الرسمي (كحلي/دهبي/كريمي) — طلب المالك 2026-11-30: مفيش أدوات لون للسنتر */}
          <p className="text-xs font-bold text-muted-foreground bg-muted/60 border border-border rounded-xl px-3 py-2.5">
            ألوان المنظومة ثابتة (كحلي ودهبي وكريمي) وبتظهر في الإيصالات ورسايل الواتساب والمطبوعات — تعديل الهوية بيكون بالاسم واللوجو والتليفون والعنوان.
          </p>

          <div className="grid grid-cols-2 gap-3">
            <Field label="تليفون السنتر">
              <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "nk-num")} value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value.replace(/[^\d]/g, ""))} placeholder="010xxxxxxxx" />
            </Field>
            <Field label="رقم الواتساب">
              <input dir="ltr" inputMode="numeric" className={cn(inputCls(false), "nk-num")} value={form.whatsapp ?? ""} onChange={(e) => set("whatsapp", e.target.value.replace(/[^\d]/g, ""))} placeholder="010xxxxxxxx" />
            </Field>
          </div>

          <Field label="العنوان">
            <input className={inputCls(false)} value={form.address ?? ""} onChange={(e) => set("address", e.target.value)} placeholder="15 شارع الجامعة، المعادي" />
          </Field>
          <Field label="الشعار / الجملة (اختياري)">
            <input className={inputCls(false)} value={form.slogan ?? ""} onChange={(e) => set("slogan", e.target.value)} placeholder="نخبة التلاميذ… نخبة المستقبل" />
          </Field>
          <Field label="توقيع الواتساب" hint="بيتزاد أوتوماتيك آخر كل رسالة">
            <input className={inputCls(false)} value={form.signature ?? ""} onChange={(e) => set("signature", e.target.value)} placeholder="مع تحيات فريق السنتر" />
          </Field>
        </div>
      </SectionCard>

      {/* live preview */}
      <div className="space-y-4">
        <SectionCard title="معاينة حية" icon={<Eye className="w-4 h-4" />}>
          <div className="space-y-3">
            {/* dashboard card preview — بنفس لغة بلاطات Orbit الحقيقية في الرئيسية */}
            <div className="nk2-stat" style={{ minHeight: 0 }}>
              <div className="flex items-center gap-2.5">
                {preview.logo ? (
                  <img src={preview.logo} alt="" className="w-9 h-9 rounded-lg object-cover bg-white/90" />
                ) : (
                  <span className="w-9 h-9 rounded-lg bg-black/25 grid place-items-center font-extrabold text-white">{preview.name.trim()[0] ?? "ن"}</span>
                )}
                <div className="leading-tight">
                  <p className="font-extrabold text-sm text-white">{preview.name || "اسم السنتر"}</p>
                  <p className="text-[10px] font-bold opacity-80 text-white/85">{preview.slogan || "شعار السنتر"}</p>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                {["تحصيل اليوم", "الحضور", "الحصص"].map((l, i) => (
                  <div key={l} className="rounded-lg bg-white/12 py-2">
                    <p className="text-[9px] font-bold opacity-80 text-white/85">{l}</p>
                    <p className="font-extrabold nk-num text-sm text-white">{[128, 34, 6][i]}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* scan result preview — سطح داكن بنفس نتيجة المسح الحقيقية */}
            <div className="rounded-2xl border p-3.5 bg-card" style={{ borderColor: "color-mix(in srgb, var(--nk-ok-strong) 36%, transparent)", background: "var(--nk-ok-bg)" }}>
              <p className="text-xs font-bold" style={{ color: "var(--nk-ok-strong)" }}>الطالب مسجل في المجموعة دي</p>
              <div className="flex gap-2 mt-2 flex-wrap">
                <span className="rounded-lg px-2.5 py-1.5 text-xs font-extrabold nk-btn-gold">الحصة 65 ج</span>
                <span className="rounded-lg px-2.5 py-1.5 text-xs font-extrabold border" style={{ borderColor: "var(--orb-line-strong)", color: "var(--orb-cyan-soft)" }}>المطلوب اليوم 30 ج</span>
                <span className="rounded-lg px-2.5 py-1.5 text-xs font-extrabold" style={{ background: "var(--nk-ok-strong)", color: "var(--orb-on-accent)" }}>رصيد 35 ج</span>
              </div>
            </div>

            <p className="text-[11px] text-muted-foreground font-semibold text-center leading-relaxed">
              واجهة المنصة بهوية النخبة الموحدة (كحلي ودهبي وكريمي)، والوضع الفاتح أو الداكن من «تفضيلاتي» فوق.
            </p>
          </div>
        </SectionCard>

        {/* مراجعة 28/12 بند ٥: بذر/إكمال المنهج — زر واضح للمدير: فحص مبدئي ثم تأكيد ثم تقرير */}
        {user.role === "MANAGER" && <CurriculumSeedCard />}

        {/* identity note */}
        <div className="nk-card rounded-2xl p-4 flex items-start gap-3">
          <ShieldCheck className="w-8 h-8 nk-brand-text shrink-0" />
          <div>
            <p className="font-bold text-sm">هوية AlNokhba Management محفوظة</p>
            <p className="text-xs text-muted-foreground font-semibold mt-0.5 leading-relaxed">
              AlNokhba Management بتظهر كهوية تقنية للمنصة، وهوية السنتر هي اللي بتظهر لعملاءك في كل التعاملات اليومية.
            </p>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}

/** بذر/إكمال المنهج المصري الكاني — فحص مبدئي (dry run) → تأكيد بأرقام → تنفيذ → تقرير بالعدد.
 *  idempotent: بيضيف الناقص بس، وبيرفض برسالة واضحة لو المنهج مكتمل خلاص (مراجعة 28/12 بند ٥). */
function CurriculumSeedCard() {
  const [busy, setBusy] = useState(false);
  const [precheck, setPrecheck] = useState<{ stages: number; grades: number; streams: number; subjects: number; subjectGrades: number; skippedCount: number } | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function run(dryRun: boolean) {
    setBusy(true); setErr(null);
    try {
      const res = await api<{ ok: boolean; dryRun: boolean; created: { stages: number; grades: number; streams: number; subjects: number; subjectGrades: number }; skipped: string[]; error?: string }>(
        "/api/center/seed-curriculum", { method: "POST", body: { dryRun } },
      );
      if (dryRun) {
        setPrecheck({ ...res.created, skippedCount: res.skipped.length });
      } else {
        const c = res.created;
        setReport(`اتضاف: ${c.stages} مرحلة · ${c.grades} صف · ${c.streams} شعبة · ${c.subjects} مادة · ${c.subjectGrades} ربط صف→مادة${res.skipped.length ? ` — و${res.skipped.length} عنصر كان موجود بالفعل واتسجل بدون تكرار` : ""}.`);
        setPrecheck(null);
        toast.success("المنهج جاهز — الصفوف والمواد ظهروا في التسجيل والمجموعات.");
      }
    } catch (e) {
      const msg = (e as Error & { data?: { error?: string } })?.data?.error || "فشل البذر — جرب تاني.";
      setErr(msg);
      setPrecheck(null);
    } finally { setBusy(false); }
  }

  return (
    <SectionCard title="المنهج الدراسي — الصفوف والمواد" icon={<Grid3x3 className="w-4 h-4" />}>
      <div className="space-y-3">
        <p className="text-xs font-bold text-muted-foreground leading-relaxed">
          المنهج المصري الكامل: 3 مراحل · 12 صف (من KG لثالثة ثانوي) · الشعب والمسارات · المواد ومصفوفة الصف→مادة.
          البذر بيضيف الناقص بس — اللي موجود ما بيتكررش وبيتفعل لو كان موقوف. مفيش أي طلاب أو مدرسين بيتعملوا من هنا.
        </p>
        {report && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 px-3 py-2.5 text-xs font-extrabold dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">
            {report}
          </div>
        )}
        {err && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 text-amber-800 px-3 py-2.5 text-xs font-extrabold dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
            {err}
          </div>
        )}
        {precheck ? (
          <div className="rounded-xl border border-border bg-muted/40 px-3 py-3 space-y-2">
            <p className="text-xs font-extrabold">فحص مبدئي — هيضاف بالظبط:</p>
            <div className="flex flex-wrap gap-2 text-[11px] font-extrabold">
              <span className="rounded-lg bg-card border px-2.5 py-1.5 nk-num">{precheck.stages} مرحلة</span>
              <span className="rounded-lg bg-card border px-2.5 py-1.5 nk-num">{precheck.grades} صف</span>
              <span className="rounded-lg bg-card border px-2.5 py-1.5 nk-num">{precheck.streams} شعبة</span>
              <span className="rounded-lg bg-card border px-2.5 py-1.5 nk-num">{precheck.subjects} مادة</span>
              <span className="rounded-lg bg-card border px-2.5 py-1.5 nk-num">{precheck.subjectGrades} ربط</span>
              {precheck.skippedCount > 0 && <span className="rounded-lg bg-card border px-2.5 py-1.5 nk-num text-muted-foreground">{precheck.skippedCount} موجود بالفعل (يتخطى)</span>}
            </div>
            <div className="flex gap-2 pt-1">
              <button onClick={() => run(false)} disabled={busy} className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-xs shadow disabled:opacity-60">
                {busy ? "جاري..." : "تأكيد البذر"}
              </button>
              <button onClick={() => setPrecheck(null)} disabled={busy} className="rounded-xl border border-border bg-card font-bold px-4 py-2.5 text-xs">إلغاء</button>
            </div>
          </div>
        ) : (
          <button onClick={() => run(true)} disabled={busy} className="rounded-xl border border-border bg-card font-extrabold px-4 py-2.5 text-xs flex items-center gap-2 disabled:opacity-60">
            <Grid3x3 className="w-3.5 h-3.5" /> {busy ? "جاري الفحص..." : "فحص مبدئي للبذر"}
          </button>
        )}
      </div>
    </SectionCard>
  );
}

/* ============================================================
   ثيم ألوان الواجهة — نسخ السنترات بس (NK_SINGLE_TENANT=1)
   تلات عائلات ألوان فوق نفس تصميم Orbit: بنفسجي (الرئيسي —
   عائلة لوجو تيتشرز) + أصفر + أبيض. المداري بقى للمنصة الأساسية بس. الاختيار بيطبّق فورًا على الجهاز وبيتحفظ
   في قاعدة السنتر فكل الأجهزة والبوابات تستقبل الثيم من السيرفر.
============================================================ */
const UI_THEME_OPTIONS: { id: UiColorTheme; label: string; hint: string; swatch: [string, string, string] }[] = [
  { id: "classic", label: "كلاسيكي", hint: "الافتراضي — ورق وكحلي فاتح بسيط", swatch: ["#0b1b4f", "#0d9488", "#f5f6f8"] },
  { id: "orbit", label: "المداري", hint: "فضاء داكن بنيون سماوي", swatch: ["#22d3ee", "#1d4ed8", "#060a13"] },
  { id: "emerald", label: "زمردي", hint: "زمردي ونعناعي على فضاء غابة داكن", swatch: ["#34d399", "#059669", "#04120e"] },
  { id: "yellow", label: "أصفر", hint: "عنبر ذهبي على فضاء دافئ", swatch: ["#fbbf24", "#b45309", "#0e0b05"] },
  { id: "white", label: "أبيض", hint: "ورق فاتح بالكامل", swatch: ["#7c3aed", "#ea580c", "#f4f6fb"] },
];

function UiThemeCard({ current, busy, onPick }: {
  current: UiColorTheme;
  busy: UiColorTheme | null;
  onPick: (t: UiColorTheme) => void;
}) {
  return (
    <SectionCard title="ثيم الألوان" icon={<Paintbrush className="w-4 h-4" />}>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
        {UI_THEME_OPTIONS.map((opt) => {
          const active = current === opt.id;
          return (
            <button
              key={opt.id}
              onClick={() => onPick(opt.id)}
              disabled={!!busy && !active}
              className={cn(
                "relative rounded-2xl border-2 p-3 text-start transition hover:-translate-y-0.5 disabled:opacity-60",
                active ? "border-transparent ring-2 ring-offset-2 ring-offset-background" : "border-border hover:border-foreground/25",
              )}
              style={active ? { boxShadow: "0 0 0 2px " + opt.swatch[0], borderColor: "transparent" } : undefined}
              aria-pressed={active}
            >
              {/* عيّنة الألوان الثلاثة للثيم */}
              <span className="flex h-7 rounded-lg overflow-hidden mb-2 border border-black/10" aria-hidden>
                {opt.swatch.map((c, i) => (
                  <span key={i} className="flex-1" style={{ background: c }} />
                ))}
              </span>
              <span className="flex items-center gap-1.5 font-extrabold text-sm">
                {opt.label}
                {busy === opt.id ? <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" /> : active ? <Check className="w-3.5 h-3.5 nk-brand-text" /> : null}
              </span>
              <span className="block text-[10.5px] font-semibold text-muted-foreground mt-0.5 leading-snug">{opt.hint}</span>
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-muted-foreground font-semibold mt-3 leading-relaxed">
        الثيم بيغيّر ألوان المنصة كلها (شاشة + بوابة الطالب والمدرس + شريط المتصفح) من غير أي تغيير في الشكل أو الوظايف، وبيتحفظ لكل الأجهزة.
      </p>
    </SectionCard>
  );
}

function ColorField({ label, value, onChange, optional }: {
  label: string; value: string; onChange: (v: string) => void; optional?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-bold block">{label}</label>
      <div className="flex rounded-xl border-2 border-input overflow-hidden bg-card h-11">
        <input type="color" value={value || BRAND_DEFAULTS.primary} onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="w-11 h-full border-e-2 border-input cursor-pointer bg-transparent" aria-label={label} />
        <input dir="ltr" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="flex-1 px-2 text-xs font-bold nk-num text-center" placeholder={optional ? "اختياري" : BRAND_DEFAULTS.primary} />
      </div>
    </div>
  );
}

// ============================= WHATSAPP =============================

const VARIABLES = [
  "{student_name}", "{parent_name}", "{subject}", "{group_name}", "{amount}",
  "{balance}", "{amount_due}", "{date}", "{session_time}", "{center_name}",
  "{teacher_name}", "{student_code}", "{center_phone}",
];

/* ============================================================
   رسايل النظام التلاتة (بند ٢٨) — النظام بيبني رسايل أولياء الأمور
   من القالب اللي اسمه بالظبط واحد من دول (مصدر الحقيقة: /api/notify
   و src/lib/messages.ts). لو مفيش قالب محفوظ بالاسم ده، بيتبعت
   النص الافتراضي المكتوب تحت. أي قالب باسم تاني = نص حر للنسخ اليدوي.
============================================================ */
const SYSTEM_MESSAGES: {
  name: string; trigger: string; switchRef: string | null;
  defaultText: string; vars: string[];
}[] = [
  {
    name: "تأكيد دفعة",
    trigger: "بيتبعت بعد كل تحصيل من طالب — الموظف يدوس «واتساب للوالد» بعد عملية ناجحة، والإرسال الفعلي بضغطة منه",
    switchRef: "المفتاح اللي بيقفل وبيفتحها: «تأكيد الدفعات» فوق — لو مقفول، زرار الواتساب مش هيظهر بعد الدفعات أصلًا",
    defaultText: "وصلنا مبلغ {amount} جنيه من {student_name} ({method}). {balance_state} الحالي: {balance} جنيه. شكراً لثقتكم.",
    vars: ["{student_name}", "{parent_name}", "{amount}", "{method}", "{balance}", "{balance_state}", "{date}", "{center_name}", "{center_phone}", "{student_code}"],
  },
  {
    name: "تنبيه رصيد",
    trigger: "بيتبعت للطلاب اللي عليهم فلوس — من طابور «تنبيه الرصيد المنخفض» لما تشغّل المفتاح وتحدد الحد، والموظف بيفتح كل واتساب بنفسه",
    switchRef: "المفتاح اللي بيقفل وبيفتحها: «تنبيه الرصيد المنخفض» فوق — لو مقفول، الطابور مش هيشتغل",
    defaultText: "نود التنبيه بأن المتبقي على {student_name} مبلغ {amount_due} جنيه. نرجو السداد عند أقرب فرصة. شكراً لتعاونكم.",
    vars: ["{student_name}", "{parent_name}", "{amount_due}", "{center_name}", "{center_phone}", "{student_code}"],
  },
  {
    name: "رسالة عامة",
    trigger: "بتتستخدم في الحملات الجماعية — إعلان أو تذكير لمجموعة أو مستوى كامل من شاشة الرسائل، وكل رسالة بتفتح واتساب لوحدها",
    switchRef: null,
    defaultText: "تحية طيبة من {center_name} — رسالة لولي أمر الطالب {student_name}.",
    vars: ["{student_name}", "{parent_name}", "{center_name}", "{center_phone}", "{student_code}", "{date}"],
  },
];

/** عينة قيم لمعاينة الرسالة زي ما هيوصلت لولي الأمر فعلاً */
const SAMPLE_VARS: Record<string, string> = {
  "{student_name}": "أحمد محمد",
  "{parent_name}": "ولي الأمر",
  "{amount}": "50",
  "{method}": "كاش",
  "{balance}": "25",
  "{balance_state}": "رصيد",
  "{amount_due}": "75",
  "{date}": "28 ديسمبر 2026",
  "{session_time}": "4:00 م",
  "{subject}": "رياضيات",
  "{group_name}": "أ",
  "{teacher_name}": "أ/ حسين",
};

function fillVars(text: string, centerName: string, centerPhone: string): string {
  let m = text;
  const vars = { ...SAMPLE_VARS, "{center_name}": centerName || "السنتر", "{center_phone}": centerPhone || "—" };
  for (const [k, v] of Object.entries(vars)) m = m.split(k).join(v);
  return m;
}

/** كارت رسالة نظام واحدة — المحتوى الحقيقي اللي هيتبعت + معاينة + حفظ بالاسم اللي النظام بيقراه */
function SystemMessageCard({ msg, tpl, centerName, centerPhone, onSaved }: {
  msg: typeof SYSTEM_MESSAGES[number];
  tpl: { id: string; name: string; body: string } | undefined;
  centerName: string; centerPhone: string;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(tpl?.body ?? msg.defaultText);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  useEffect(() => { setDraft(tpl?.body ?? msg.defaultText); }, [tpl?.body, msg.defaultText]);
  const custom = !!tpl;

  async function save() {
    setBusy(true);
    try {
      if (custom) await api("/api/templates", { method: "PATCH", body: { id: tpl!.id, name: msg.name, body: draft } });
      else await api("/api/templates", { method: "POST", body: { name: msg.name, body: draft } });
      toast.success("اتحفظ نص الرسالة — ده اللي هيتبعت من غير تعديل.");
      setEditing(false);
      onSaved();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <div className="nk-card rounded-2xl p-4 space-y-2.5">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <h3 className="font-extrabold m-0">{msg.name}</h3>
        <span className={cn("text-[10.5px] font-extrabold rounded-full border px-2 py-0.5 shrink-0", custom ? "bg-sky-50 border-sky-200 text-sky-700 dark:bg-sky-950/40 dark:border-sky-800/60 dark:text-sky-300" : "bg-muted border-border text-muted-foreground")}>
          {custom ? "نص مخصص منك" : "النص الافتراضي — عدّله لو حابب"}
        </span>
      </div>
      <p className="text-xs font-bold text-muted-foreground m-0 leading-relaxed">{msg.trigger}</p>
      {msg.switchRef && <p className="text-[11px] font-extrabold nk-brand-text m-0">{msg.switchRef}</p>}

      {!editing ? (
        <>
          <p className="text-sm font-semibold leading-relaxed whitespace-pre-wrap rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-[var(--ok-wash-mint)] dark:bg-emerald-950/30 p-3 m-0">{draft}</p>
          <div className="flex gap-2 flex-wrap">
            <button onClick={() => setEditing(true)} className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 active:scale-[0.98]">
              <Pencil className="w-3.5 h-3.5" /> تعديل النص
            </button>
            <button onClick={() => setShowPreview((v) => !v)} className="rounded-xl border border-border bg-card font-extrabold px-4 py-2 text-xs hover:bg-muted active:scale-[0.98]">
              {showPreview ? "إخفاء المعاينة" : "معاينة كأنها بتوصل لولي الأمر"}
            </button>
          </div>
          {showPreview && (
            <div className="rounded-xl border border-border bg-muted/30 p-3">
              <p className="text-[10.5px] font-extrabold text-muted-foreground m-0 mb-1.5">معاينة بقيم تجريبية — المتغيرات بتبدل ببيانات حقيقية وقت الإرسال:</p>
              <p className="text-sm font-semibold leading-relaxed whitespace-pre-wrap m-0">{fillVars(draft, centerName, centerPhone)}</p>
              <p className="text-[10.5px] font-bold text-muted-foreground m-0 mt-1.5">وفي آخر الرسالة بيضاف توقيع السنتر لو مكتوب في «هوية السنتر».</p>
            </div>
          )}
        </>
      ) : (
        <>
          <textarea
            rows={4}
            className="w-full rounded-xl border-2 border-input bg-card px-3 py-2.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring leading-relaxed"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label={`نص رسالة ${msg.name}`}
          />
          <p className="text-[11px] font-bold text-muted-foreground m-0">دوس على أي متغير تحطه في النص:</p>
          <div className="flex flex-wrap gap-1.5">
            {msg.vars.map((v) => (
              <button key={v} type="button" dir="ltr"
                onClick={() => setDraft((d) => `${d} ${v}`)}
                className="rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 px-2.5 py-1 text-[11px] font-bold hover:bg-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300">
                {v}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button onClick={save} disabled={busy} className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2 text-xs flex items-center gap-1.5 disabled:opacity-50 active:scale-[0.98]">
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} حفظ
            </button>
            <button onClick={() => { setEditing(false); setDraft(tpl?.body ?? msg.defaultText); }} className="rounded-xl border border-border bg-card font-bold px-4 py-2 text-xs hover:bg-muted">
              إلغاء
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function WhatsAppTab({ user }: { user: SessionUser }) {
  const [templates, setTemplates] = useState<{ id: string; name: string; body: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<{ id?: string; name: string; body: string } | null>(null);

  const load = () => api<{ templates: typeof templates }>("/api/templates").then((d) => { setTemplates(d.templates); setLoading(false); }).catch(() => setLoading(false));
  useEffect(() => { load(); }, []);

  async function save() {
    if (!edit) return;
    try {
      if (edit.id) {
        await api("/api/templates", { method: "PATCH", body: edit });
      } else {
        await api("/api/templates", { method: "POST", body: { name: edit.name, body: edit.body } });
      }
      toast.success("تم حفظ القالب.");
      setEdit(null);
      load();
    } catch { /* toast */ }
  }

  const systemNames = new Set(SYSTEM_MESSAGES.map((m) => m.name));
  const extraTemplates = templates.filter((t) => !systemNames.has(t.name));
  const centerName = user.center?.name ?? "";
  const centerPhone = user.center?.phone ?? "";

  return (
    <div className="space-y-4">
      {/* المفاتيح — إيه الشغال وإيه المقفول */}
      <WhatsAppAlertsCard />

      {/* الرسايل التلاتة اللي النظام بيتبعها فعلًا — المحتوى الحقيقي لكل واحدة */}
      <SectionCard title="الرسايل اللي النظام بيجهزها لولي الأمر" icon={<MessageCircle className="w-4 h-4" />}>
        <p className="text-xs font-bold text-muted-foreground m-0 mb-3 leading-relaxed">
          دول التلات أنواع الوحيدين اللي النظام بيجهزهم أوتوماتيك — كل واحد بنصه ومفتاحه. التسليم دايمًا يدوي: النظام يجهز ويفتح واتساب، وانت بتدوس إرسال.
        </p>
        {loading ? <Loading /> : (
          <div className="space-y-3">
            {SYSTEM_MESSAGES.map((m) => (
              <SystemMessageCard
                key={m.name}
                msg={m}
                tpl={templates.find((t) => t.name === m.name)}
                centerName={centerName}
                centerPhone={centerPhone}
                onSaved={load}
              />
            ))}
          </div>
        )}
      </SectionCard>

      {/* قوالب إضافية — نصوص حرّة للنسخ والإرسال اليدوي */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="font-extrabold m-0 text-sm">قوالب إضافية</h2>
          <p className="text-[11px] font-bold text-muted-foreground m-0">نصوص حرّة تنسخها وتبعتها يدوي — النظام مش بيستخدمها أوتوماتيك، ده استخدام التلات رسايل اللي فوق بس.</p>
        </div>
        <button onClick={() => setEdit({ name: "", body: "" })} className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow flex items-center gap-2">
          <Plus className="w-4.5 h-4.5" /> قالب جديد
        </button>
      </div>

      {loading ? null : extraTemplates.length === 0 ? (
        <div className="nk-card rounded-2xl"><EmptyState title="مفيش قوالب إضافية" hint="دي اختيارية — الرسايل الأساسية شغالة من اللي فوق من غيرها." /></div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {extraTemplates.map((t) => (
            <div key={t.id} className="nk-card rounded-2xl p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-extrabold">{t.name}</h3>
                <div className="flex gap-1">
                  <button onClick={() => setEdit({ ...t })} className="text-muted-foreground hover:text-foreground p-1" aria-label="تعديل"><Pencil className="w-4 h-4" /></button>
                  <button onClick={async () => {
                    if (!confirm(`تمسح قالب "${t.name}"؟`)) return;
                    try { await api(`/api/templates?id=${t.id}`, { method: "DELETE" }); toast.success("تم الحذف."); load(); } catch { /* toast */ }
                  }} className="text-rose-500 hover:text-rose-600 p-1 dark:text-rose-400" aria-label="حذف"><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
              <p className="mt-2 text-sm font-semibold leading-relaxed whitespace-pre-wrap bg-[var(--ok-wash-mint)] dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-xl p-3">{t.body}</p>
            </div>
          ))}
        </div>
      )}

      {edit && (
        <Dialog open onOpenChange={(o) => !o && setEdit(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader><DialogTitle>{edit.id ? "تعديل قالب" : "قالب واتساب جديد"}</DialogTitle></DialogHeader>
            <div className="space-y-3.5">
              <Field label="اسم القالب" required>
                <input className={inputCls(false)} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="تذكير بدوام الغد" />
              </Field>
              <Field label="نص الرسالة" required hint="دي قالب يدوي للنسخ — الرسايل الأوتوماتيكيتها في «الرسايل اللي النظام بيجهزها» فوق">
                <textarea className={cn(inputCls(false), "min-h-[120px] resize-none leading-relaxed")} value={edit.body}
                  onChange={(e) => setEdit({ ...edit, body: e.target.value })}
                  placeholder="تذكير: دوام الغد {session_time} في {center_name}." />
              </Field>
              <div>
                <p className="text-xs font-bold mb-1.5 flex items-center gap-1.5"><Variable className="w-3.5 h-3.5" /> المتغيرات المتاحة</p>
                <div className="flex flex-wrap gap-1.5">
                  {VARIABLES.map((v) => (
                    <button key={v} type="button" dir="ltr"
                      onClick={() => setEdit({ ...edit, body: edit.body + " " + v })}
                      className="rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 px-2.5 py-1 text-[11px] font-bold hover:bg-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300">
                      {v}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground font-semibold">
                توقيع السنتر بيتراسل أوتوماتيك في آخر الرسالة، اتأكد من هوية السنتر في تاب "هوية السنتر".
              </p>
              <div className="flex gap-2">
                <button onClick={save} className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5">حفظ</button>
                <button onClick={() => setEdit(null)} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

// ============================= STAFF =============================

function StaffTab() {
  const [staff, setStaff] = useState<{
    id: string; name: string; username: string; role: string; canAddStudents: boolean; isActive: boolean;
    permissions?: string[]; phone?: string | null;
    teacherRefId?: string | null; teacherRefName?: string | null;
    modules?: Record<string, { enabled: boolean; lockedBy?: string }>;
    moduleGrants?: Record<string, boolean>;
  }[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [permFor, setPermFor] = useState<EditorStaff | null>(null);
  const [modsFor, setModsFor] = useState<EditorStaff | null>(null);
  const [linkFor, setLinkFor] = useState<(typeof staff)[number] | null>(null);
  const [pwFor, setPwFor] = useState<{ id: string; name: string } | null>(null);
  const [newPw, setNewPw] = useState("");

  const toEditor = (s: (typeof staff)[number]): EditorStaff => ({
    id: s.id, name: s.name, role: s.role,
    permissions: s.permissions ?? [],
    moduleGrants: s.moduleGrants ?? {},
    centerModules: Object.fromEntries(Object.entries(s.modules ?? {}).map(([k, v]) => [k, { enabled: v.enabled }])),
  });

  const load = () => api<{ staff: typeof staff; centerModules: Record<string, { enabled: boolean }> }>("/api/staff").then((d) => { setStaff(d.staff); setLoading(false); }).catch(() => setLoading(false));
  useEffect(() => { load(); }, []);

  async function patch(id: string, body: Record<string, unknown>) {
    try {
      await api("/api/staff", { method: "PATCH", body: { id, ...body } });
      toast.success("تم التحديث.");
      load();
    } catch { /* toast */ }
  }

  return (
    <div className="space-y-4">
      <button onClick={() => setAddOpen(true)} className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 shadow flex items-center gap-2">
        <Plus className="w-4.5 h-4.5" /> موظف جديد
      </button>

      {loading ? <Loading /> : (
        <div className="grid gap-3 md:grid-cols-2">
          {staff.map((s) => (
            <div key={s.id} className="nk-card rounded-2xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-extrabold">{s.name}</h3>
                  <p className="text-xs text-muted-foreground font-semibold" dir="ltr">@{s.username}</p>
                </div>
                <Chip className={s.role === "MANAGER" ? "nk-brand-bg-soft nk-brand-text border-transparent" : s.role === "TEACHER" ? "bg-violet-50 border-violet-200 text-violet-700" : s.isActive ? "bg-muted border-border" : "bg-rose-50 border-rose-200 text-rose-600 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-400"}>
                  {s.role === "MANAGER" ? "مدير" : s.role === "TEACHER" ? "مدرس" : s.isActive ? "موظف استقبال" : "موقوف"}
                </Chip>
              </div>
              {s.role !== "MANAGER" && (
                <>
                  {/* الصلاحيات الممنوحة زيادة عن الافتراضي (ملخص سريع) */}
                  {s.permissions && s.permissions.length > 0 && (
                    <p className="text-[11px] font-bold text-muted-foreground">
                      صلاحياته: {s.permissions.length} صلاحية من {PERMISSION_IDS.length}
                    </p>
                  )}
                  {/* ربط حساب المدرس بكيانه في الجدول، الداشبورد بيفلتر حصصه بيه */}
                  {s.role === "TEACHER" && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5">
                      <span className="text-xs font-bold min-w-0 truncate">
                        {s.teacherRefName ? `مربوط بـ: ${s.teacherRefName}` : "مش مربوط بمدرس في الجدول"}
                      </span>
                      <button onClick={() => setLinkFor(s)}
                        className="shrink-0 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-muted/50 transition">
                        {s.teacherRefName ? "تغيير" : "ربط"}
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => setPermFor(toEditor(s))}
                      className="rounded-xl border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 font-extrabold px-3 py-2 text-xs flex items-center justify-center gap-1.5 transition dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300">
                      <ShieldCheck className="w-3.5 h-3.5" /> الصلاحيات
                    </button>
                    <button onClick={() => setModsFor(toEditor(s))}
                      className="rounded-xl border border-border bg-background hover:bg-muted/50 font-extrabold px-3 py-2 text-xs flex items-center justify-center gap-1.5 transition">
                      <Grid3x3 className="w-3.5 h-3.5" /> الأقسام والميزات
                    </button>
                  </div>
                  {s.role === "RECEPTIONIST" && (
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 cursor-pointer">
                      <span className="text-xs font-bold">يسمح له يضيف طلاب جدد</span>
                      <input type="checkbox" className="w-5 h-5 accent-[var(--c-primary)]" checked={s.canAddStudents}
                        onChange={(e) => patch(s.id, { permissions: { ...grantsPlusAdd(s.permissions), ADD_STUDENT: e.target.checked } })} />
                    </label>
                  )}
                  <div className="flex gap-2">
                    <button onClick={() => patch(s.id, { isActive: !s.isActive })}
                      className={cn("flex-1 rounded-xl border px-3 py-2 text-xs font-extrabold",
                        s.isActive ? "border-rose-200 bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300" : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300")}>
                      {s.isActive ? "إيقاف الحساب" : "تشغيل الحساب"}
                    </button>
                    <button onClick={() => { setNewPw(""); setPwFor({ id: s.id, name: s.name }); }} className="rounded-xl border border-border bg-background px-3 py-2 text-xs font-bold">
                      تغيير الباسورد
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {addOpen && (
        <AddStaffDialog onClose={() => setAddOpen(false)} onSaved={() => { setAddOpen(false); load(); }} />
      )}

      {linkFor && (
        <LinkTeacherDialog
          staff={linkFor}
          onClose={() => setLinkFor(null)}
          onSaved={() => { setLinkFor(null); load(); }}
        />
      )}

      {permFor && (
        <PermissionsEditorDialog
          staff={permFor}
          onClose={() => setPermFor(null)}
          onSaved={async (grants) => {
            await patch(permFor.id, { permissions: grants });
            setPermFor(null);
          }}
        />
      )}

      {modsFor && (
        <StaffModulesEditorDialog
          staff={modsFor}
          onClose={() => setModsFor(null)}
          onSaved={async (modules) => {
            await patch(modsFor.id, { modules });
            setModsFor(null);
          }}
        />
      )}

      {pwFor && (
        <Dialog open onOpenChange={(o) => !o && setPwFor(null)}>
          <DialogContent className="max-w-sm">
            <DialogHeader><DialogTitle>تغيير كلمة السر — {pwFor.name}</DialogTitle></DialogHeader>
            <div className="space-y-3.5">
              <Field label="كلمة السر الجديدة" required hint="8 حروف على الأقل — الأطول أقوى">
                <PasswordInput showStrength generate minLength={8} className={inputCls(false)} value={newPw} onChange={setNewPw} />
              </Field>
              <button
                onClick={async () => { await patch(pwFor.id, { password: newPw }); setPwFor(null); }}
                disabled={newPw.length < 8}
                className="w-full nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60">
                حفظ كلمة السر
              </button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/** grants قايمة صريحة للصلاحيات كلها + ADD_STUDENT منفصلة */
function grantsPlusAdd(resolved?: string[]): Record<string, boolean> {
  return buildGrantsFromResolved(resolved ?? [], "RECEPTIONIST");
}

function AddStaffDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: "", username: "", password: "", canAddStudents: true, role: "RECEPTIONIST", teacherRefId: "" });
  // مراجعة 28/12 بند ٤: كلمة سر مؤقتة بتتعرض مرة واحدة + إجبار تغييرها عند أول دخول (اختيار المدير)
  const [forcePasswordChange, setForcePasswordChange] = useState(true);
  const [done, setDone] = useState<{ username: string; password: string } | null>(null);
  const [copiedPw, setCopiedPw] = useState(false);
  const [teachers, setTeachers] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);

  // منتقي المدرس: محتاجين مدرسين السنتر الشغالين لما الوظيفة تبقى مدرس
  useEffect(() => {
    if (form.role !== "TEACHER" || teachers.length > 0) return;
    api<{ teachers: { id: string; name: string; isActive: boolean }[] }>("/api/teachers", { silent: true })
      .then((d) => setTeachers(d.teachers.filter((t) => t.isActive).map((t) => ({ id: t.id, name: t.name }))))
      .catch(() => {});
  }, [form.role, teachers.length]);

  async function save() {
    // مراجعة 28/12 بند ٤: حساب مدرس مش مربوط بمدرس ممنوع — رسالة واضحة قبل الوصول للسيرفر
    if (form.role === "TEACHER" && !form.teacherRefId) {
      toast.error("حساب المدرس لازم يتربط بمدرس من الجدول — اختار المدرس أو غيّر الوظيفة.");
      return;
    }
    if (!forcePasswordChange && form.password.length < 8) {
      toast.error("كلمة السر لازم 8 حروف على الأقل — أو سيب «كلمة سر مؤقتة» مفعّلة وسيبها للنظام.");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ staff: { id: string }; oneTimePassword?: string }>("/api/staff", {
        method: "POST",
        body: { ...form, password: forcePasswordChange ? "" : form.password, forcePasswordChange, teacherRefId: form.role === "TEACHER" && form.teacherRefId ? form.teacherRefId : null },
      });
      if (res.oneTimePassword) {
        setDone({ username: form.username, password: res.oneTimePassword });
      } else {
        toast.success("تم إضافة الموظف.");
        onSaved();
      }
    } catch { /* toast */ } finally { setBusy(false); }
  }

  const roleLabels: Record<string, string> = { MANAGER: "مدير (صلاحيات كاملة)", TEACHER: "مدرس (جدول الحصص بس)", RECEPTIONIST: "موظف استقبال (عمليات يومية)" };

  if (done) {
    // الكلمة المؤقتة بتتعرض مرة واحدة دي بس — زي شاشة الحسابات في لوحة الأدمن بالظبط
    return (
      <Dialog open onOpenChange={(o) => { if (!o) { onSaved(); onClose(); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>حساب جاهز — انقل كلمة السر دلوقتي</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-sm font-bold">
              <span className="text-muted-foreground">اسم الدخول: </span>
              <span dir="ltr" className="nk-num">{done.username}</span>
            </div>
            <div className="flex items-center gap-2 rounded-xl border-2 border-dashed border-[var(--brand)]/50 bg-muted/40 px-3 py-3">
              <code dir="ltr" className="flex-1 text-lg font-extrabold tracking-wider text-left nk-num break-all">{done.password}</code>
              <button onClick={async () => {
                try { await navigator.clipboard.writeText(done.password); setCopiedPw(true); toast.success("اتنسخت."); } catch { /* ignore */ }
              }}
                className={cn("shrink-0 inline-flex items-center gap-1.5 text-xs font-extrabold rounded-lg px-3 py-2 border",
                  copiedPw ? "bg-emerald-50 border-emerald-200 text-emerald-700" : "nk-brand-bg-soft nk-brand-text border-transparent")}>
                {copiedPw ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedPw ? "اتنسخت" : "نسخ"}
              </button>
            </div>
            <p className="text-xs font-bold text-muted-foreground leading-relaxed">
              الكلمة بتتعرض مرة واحدة دي بس ومش هتتخزن في أي مكان — أول دخول هيطلب منه يغيّرها، ولحد ما يغيّرها مش هيوصل لأي شاشة.
            </p>
            <button onClick={() => { onSaved(); onClose(); }}
              className="w-full nk-brand-bg text-white font-extrabold rounded-xl px-4 py-2.5 text-sm shadow">تم — اقفل</button>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>موظف جديد</DialogTitle></DialogHeader>
        <div className="space-y-3.5">
          <Field label="الوظيفة" required>
            <select className={inputCls(false)} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="RECEPTIONIST">{roleLabels.RECEPTIONIST}</option>
              <option value="TEACHER">{roleLabels.TEACHER}</option>
            </select>
          </Field>
          <Field label="اسم الموظف" required>
            <input className={inputCls(false)} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="سارة محمد" />
          </Field>
          <Field label="اسم المستخدم (إنجليزي)" required hint="بحروف إنجليزية وأرقام بس">
            <input dir="ltr" className={inputCls(false)} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value.replace(/[^a-zA-Z0-9_.]/g, "").toLowerCase() })} placeholder="sara" />
          </Field>
          {!forcePasswordChange && (
            <Field label="كلمة السر" required hint="8 حروف على الأقل — الأطول أقوى">
              <PasswordInput showStrength generate minLength={8} className={inputCls(false)} value={form.password} onChange={(v) => setForm({ ...form, password: v })} />
            </Field>
          )}
          <label className={cn("flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5")}>
            <span className="text-xs font-bold leading-relaxed">
              كلمة سر مؤقتة بتتعرض مرة واحدة + إجبار تغييرها عند أول دخول
              <span className="block text-[10px] font-bold text-muted-foreground">النظام يولّد كلمة قوية — الموظف يغيّرها بنفسه من أول دخول</span>
            </span>
            <input type="checkbox" className="w-5 h-5 accent-[var(--c-primary)] shrink-0" checked={forcePasswordChange}
              onChange={(e) => setForcePasswordChange(e.target.checked)} />
          </label>
          <label className={cn("flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5", form.role !== "RECEPTIONIST" && "opacity-40 pointer-events-none")}>
            <span className="text-xs font-bold">يسمح له يضيف طلاب جدد</span>
            <input type="checkbox" className="w-5 h-5 accent-[var(--c-primary)]" checked={form.canAddStudents} disabled={form.role !== "RECEPTIONIST"}
              onChange={(e) => setForm({ ...form, canAddStudents: e.target.checked })} />
          </label>
          {form.role === "TEACHER" && (
            <Field label="ربطه بمدرس من الجدول" required hint="ممنوع حفظ حساب مدرس مش مربوط بمدرس — داشبورده بيعرض حصصه هو بس">
              <select className={inputCls(false)} value={form.teacherRefId} onChange={(e) => setForm({ ...form, teacherRefId: e.target.value })}>
                <option value="">— اختار المدرس —</option>
                {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          )}
          <div className="flex gap-2">
            <button onClick={save} disabled={busy} className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60">{busy ? "جاري..." : "إضافة"}</button>
            <button onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ============================= AUDIT =============================

/** حوار ربط حساب مدرس (موظف) بكيان مدرس من الجدول، الداشبورد بيفلتر حصصه بيه */
function LinkTeacherDialog({ staff, onClose, onSaved }: {
  staff: { id: string; name: string; role?: string; teacherRefId?: string | null };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [teachers, setTeachers] = useState<{ id: string; name: string }[]>([]);
  const [val, setVal] = useState(staff.teacherRefId ?? "");
  const [busy, setBusy] = useState(false);
  // مراجعة 28/12 بند ٤: حساب مدرس لازم يفضل مربوط — مش بيفك الربط
  const mustStayLinked = staff.role === "TEACHER";

  useEffect(() => {
    api<{ teachers: { id: string; name: string; isActive: boolean }[] }>("/api/teachers", { silent: true })
      .then((d) => setTeachers(d.teachers.filter((t) => t.isActive).map((t) => ({ id: t.id, name: t.name }))))
      .catch(() => {});
  }, []);

  async function save() {
    if (mustStayLinked && !val) {
      toast.error("حساب المدرس لازم يفضل مربوط بمدرس — اختار المدرس أو غيّر وظيفة الحساب.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/staff", { method: "PATCH", body: { id: staff.id, teacherRefId: val || null } });
      toast.success(val ? "اتربط بالمدرس، داشبورده هيعرض حصصه بس." : "اتفك الربط، هيشوف جدول السنتر كله.");
      onSaved();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>ربط {staff.name} بمدرس</DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5">
          <Field label="المدرس في الجدول" required={mustStayLinked}>
            <select className={inputCls(false)} value={val} onChange={(e) => setVal(e.target.value)}>
              {!mustStayLinked && <option value="">من غير ربط (بيشوف جدول السنتر كله)</option>}
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <p className="text-[11px] text-muted-foreground font-semibold leading-relaxed bg-muted/50 rounded-xl p-3">
            الحساب المربوط ببيشوف في الرئيسية حصصه هو بس (المفتوحة والمخططة)، وعدد طلابه.
            المدرس الواحد مينفعش يتربط بحسابين.
            {mustStayLinked && " حسابات المدرس لازم تفضل مربطة بمدرس — مش بتفك الربط."}
          </p>
          <div className="flex gap-2">
            <button onClick={save} disabled={busy} className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 disabled:opacity-60">{busy ? "جاري..." : "حفظ"}</button>
            <button onClick={onClose} disabled={busy} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AuditTab() {
  const [data, setData] = useState<{
    total: number;
    actions: { action: string; count: number }[];
    staff: { name: string; count: number }[];
    logs: { id: string; userName: string; action: string; reason: string | null; createdAt: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }[];
  } | null>(null);
  const [page, setPage] = useState(1);
  // فلتر واحد فوق (مراجعة 28/12 بند ١٣): نوع العملية · الموظف · اليوم
  const [fAction, setFAction] = useState("");
  const [fStaff, setFStaff] = useState("");
  const [fDay, setFDay] = useState("");

  const qs = useMemo(() => {
    const p = new URLSearchParams({ page: String(page) });
    if (fAction) p.set("action", fAction);
    if (fStaff) p.set("user", fStaff);
    if (fDay) p.set("day", fDay);
    return p.toString();
  }, [page, fAction, fStaff, fDay]);

  useEffect(() => {
    api<typeof data>(`/api/audit?${qs}`).then(setData).catch(() => {});
  }, [qs]);

  // السطر التاني المكرر (بند ١٣): التفاصيل اللي بتعيد نص العملية متتعرضش
  const reasonIsDup = (action: string, reason: string | null): boolean => {
    if (!reason) return false;
    const a = action.replace(/\s+/g, " ").trim();
    const r = reason.replace(/\s+/g, " ").trim();
    return a.includes(r) || r.includes(a);
  };

  if (!data) return <Loading />;

  return (
    <SectionCard title={`سجل العمليات (${data.total} عملية)`} icon={<ScrollText className="w-4 h-4" />}>
      {/* سطر الفلتر الواحد + التصدير */}
      <div className="flex flex-wrap items-end gap-2 mb-3">
        <label className="text-[11px] font-bold text-muted-foreground">
          نوع العملية
          <select value={fAction} onChange={(e) => { setFAction(e.target.value); setPage(1); }} className="block mt-1 h-10 rounded-xl border border-input bg-card px-3 text-sm font-bold max-w-52">
            <option value="">الكل</option>
            {data.actions.map((a) => <option key={a.action} value={a.action}>{a.action} ({a.count})</option>)}
          </select>
        </label>
        <label className="text-[11px] font-bold text-muted-foreground">
          الموظف
          <select value={fStaff} onChange={(e) => { setFStaff(e.target.value); setPage(1); }} className="block mt-1 h-10 rounded-xl border border-input bg-card px-3 text-sm font-bold max-w-44">
            <option value="">الكل</option>
            {data.staff.map((s) => <option key={s.name} value={s.name}>{s.name} ({s.count})</option>)}
          </select>
        </label>
        <label className="text-[11px] font-bold text-muted-foreground">
          اليوم
          <input type="date" dir="ltr" value={fDay} onChange={(e) => { setFDay(e.target.value); setPage(1); }} className="block mt-1 h-10 rounded-xl border border-input bg-card px-3 text-sm font-bold" />
        </label>
        <a href={`/api/audit?${qs}&export=csv`}
          className="h-10 rounded-xl nk-brand-bg text-white px-3.5 py-2.5 text-sm font-extrabold inline-flex items-center gap-1.5 shadow"
          title="تصدير الفلتر الحالي — CSV يفتح في Excel بالعربي">
          <Download className="w-4 h-4" /> تصدير
        </a>
        {(fAction || fStaff || fDay) && (
          <button onClick={() => { setFAction(""); setFStaff(""); setFDay(""); setPage(1); }}
            className="h-10 rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-extrabold text-muted-foreground hover:bg-muted">
            إلغاء الفلتر
          </button>
        )}
      </div>
      {data.logs.length === 0 ? (
        <EmptyState title="مفيش عمليات في الفلتر ده" hint="غير الفلتر أو الفترة." />
      ) : (
        <>
          <ul className="divide-y max-h-[32rem] overflow-y-auto nk-scroll">
            {data.logs.map((l) => (
              <li key={l.id} className="py-3">
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-full nk-brand-bg-soft nk-brand-text grid place-items-center text-[11px] font-extrabold shrink-0">
                    {l.userName.slice(0, 2)}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold">
                      <span className="text-muted-foreground font-semibold">{l.userName}</span>، {l.action}
                    </p>
                    <p className="text-[11px] text-muted-foreground font-semibold">
                      {formatDateTimeAR(l.createdAt)}
                      {!reasonIsDup(l.action, l.reason) && l.reason ? ` · ${l.reason}` : ""}
                    </p>
                  </div>
                </div>
                {(l.before || l.after) && (
                  <details className="mt-1.5 ms-11">
                    <summary className="text-[11px] font-bold text-muted-foreground cursor-pointer">التفاصيل</summary>
                    <div className="text-[11px] font-mono bg-muted/50 rounded-lg p-2 mt-1 overflow-x-auto" dir="ltr">
                      {l.before ? <p className="text-rose-600 dark:text-rose-400">- {JSON.stringify(l.before)}</p> : null}
                      {l.after ? <p className="text-emerald-700 dark:text-emerald-300">+ {JSON.stringify(l.after)}</p> : null}
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between pt-3">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-xl border border-border bg-card px-4 py-2 text-xs font-bold disabled:opacity-40">السابق</button>
            <span className="text-xs font-bold text-muted-foreground">صفحة {page}</span>
            <button disabled={page * 40 >= data.total} onClick={() => setPage((p) => p + 1)} className="rounded-xl border border-border bg-card px-4 py-2 text-xs font-bold disabled:opacity-40">الجاي</button>
          </div>
        </>
      )}
    </SectionCard>
  );
}

// ============================= تفضيلاتي (spec §11) =============================

/** مفتاح بحالة ظاهرة — «شغال/مقفول» جنبه (مراجعة 28/12 بند ٤: كومبوننت واحد بنص واضح في كل المنصة) */
function StateSwitch({ checked, disabled, onCheckedChange, label }: {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <span className="flex items-center gap-2 shrink-0">
      <span className={cn(
        "text-[10.5px] font-extrabold",
        checked ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground",
      )}>{checked ? "شغال" : "مقفول"}</span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} aria-label={label} />
    </span>
  );
}

export function PersonalPrefsTab({ isAdmin = false }: { isAdmin?: boolean }) {
  const { mode, setMode: modeSetter } = useNkMode();
  const [language, setLanguage] = useState("ar");
  const [prefs, setPrefs] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api<{ preferences: { theme: string | null; language: string; prefs: Record<string, unknown> } }>("/api/preferences", { silent: true })
      .then((d) => {
        setLanguage(d.preferences.language);
        setPrefs(d.preferences.prefs ?? {});
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);

  async function save() {
    setBusy(true);
    try {
      await api("/api/preferences", {
        method: "PUT",
        body: { theme: "dark", language, prefs },
      });
      toast.success("تم حفظ تفضيلاتك، بتتطبق مع كل دخول.");
    } catch { /* toast */ } finally { setBusy(false); }
  }

  if (!loaded) return <Loading label="جاري التحميل..." />;

  return (
    <div className="space-y-4">
      <SectionCard title="تفضيلاتي الشخصية" icon={<SlidersHorizontal className="w-4 h-4" />}>

        <div className="space-y-3.5">
          <div>
            <label className="text-xs font-bold block mb-1.5">المظهر — فاتح أو داكن (لكل جهاز)</label>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="اختيار المظهر">
              {([["light", "فاتح", <Sun className="w-4 h-4" key="s" />], ["dark", "داكن", <Moon className="w-4 h-4" key="m" />]] as const).map(([m, label, icon]) => (
                <button
                  key={m}
                  onClick={() => modeSetter(m as NkMode)}
                  aria-pressed={mode === m}
                  className={cn(
                    "rounded-xl border-2 py-3 px-3 flex items-center justify-center gap-2 text-sm font-extrabold transition",
                    mode === m ? "nk-brand-bg text-white border-transparent shadow" : "border-border bg-card hover:border-[var(--c-primary)]",
                  )}
                >
                  {icon}
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[10.5px] font-bold text-muted-foreground mt-1.5">
              الهوية واحدة للجميع: كحلي ودهبي وكريمي من البراند الرسمي — والاختيار بين الفاتح والداكن بس، بيتحفظ على جهازك.
            </p>
          </div>

          {/* مبدّل اللغة مخفي مؤقتًا لحد اكتمال ترجمة باقي الشاشات الأساسية (القبول: إنجليزي كامل أو بدون مبدّل) */}

          <div className="rounded-xl border border-border bg-muted/30 p-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span>
                <span className="block text-sm font-extrabold">صوت وشاشة التنبيهات للطالب</span>
                <span className="block text-[11px] text-muted-foreground font-semibold">تنبيه منبثق وصوت لما وصل إشعار جديد</span>
              </span>
              <StateSwitch
                checked={(prefs.portalChime as boolean) ?? true}
                onCheckedChange={(v) => { const next = { ...prefs, portalChime: v }; setPrefs(next); void save(); }}
                label="تفعيل صوت التنبيهات"
              />
            </label>
          </div>

          <p className="text-[11px] font-bold text-muted-foreground">
            المظهر بيتحفظ على الجهاز ده، وإعداد صوت التنبيهات محفوظ على حسابك وبيتبعك على أي جهاز — ومفيش فيهم حاجة بتأثر على هوية السنتر.
          </p>

          <a
            href={`https://wa.me/2${LEGAL.contactWhatsApp}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-emerald-900 hover:bg-emerald-100/80 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200 transition"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <MessageCircle className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
              <span>
                <span className="block text-sm font-extrabold">محتاج مساعدة؟</span>
                <span className="block text-[11px] font-bold opacity-80">تواصل مع دعم منصة النخبة على واتساب</span>
              </span>
            </span>
            <span className="text-xs font-extrabold shrink-0" dir="ltr">{LEGAL.contactWhatsApp}</span>
          </a>
        </div>
      </SectionCard>

      {/* NK+ إضافات النخبة — أدمن المنصة بس (مراجعة 28/12 بند ٣: النصوص الداخلية مش في وش مدير السنتر) */}
      {isAdmin && <ExtrasCard />}
    </div>
  );
}

/* ============================================================
   NK+ إضافات النخبة — للأدمن بس (مراجعة 28/12 بند ٣)
   كل إضافة سويتش مستقل محفوظ على الجهاز وبيشتغل فورًا.
   الإزالة النهائية من الكود: src/config/extras.ts
============================================================ */
function ExtrasCard() {
  const { flags, setExtra } = useExtras();
  return (
    <SectionCard title="إضافات النخبة+" icon={<Sparkles className="w-4 h-4 nk-brand-text" />}>
      <div className="space-y-3">
        <p className="text-[11px] font-bold text-muted-foreground">
          إضافات اختيارية بتفعّل على الجهاز الحالي — مش بتظهر لمديري السنترات ولا للموظفين.
        </p>
        {EXTRAS_KEYS.map((k) => (
          <div key={k} className="rounded-xl border border-border bg-muted/30 p-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="min-w-0">
                <span className="block text-sm font-extrabold">{EXTRAS_META[k].label}</span>
                <span className="block text-[11px] text-muted-foreground font-semibold mt-0.5">{EXTRAS_META[k].desc}</span>
              </span>
              <StateSwitch
                checked={flags[k]}
                onCheckedChange={(v) => setExtra(k, v)}
                label={`تشغيل ${EXTRAS_META[k].label}`}
              />
            </label>
          </div>
        ))}
        <button
          onClick={openWhatsNew}
          className="w-full rounded-xl border-2 border-border bg-card font-extrabold text-xs py-2.5 hover:bg-muted/60 active:scale-[0.99] transition"
        >
          شوف آخر التحديثات
        </button>
      </div>
    </SectionCard>
  );
}