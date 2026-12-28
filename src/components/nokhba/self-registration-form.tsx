"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Loader2, ShieldCheck, UserPlus, School, XCircle, Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { normalizeDigits } from "./lib";
import { BrandLockup } from "./shared";

/* ============================================================
   فورم التسجيل الذاتي — يظهر جوه صفحة الدخول نفسها لما اللينك
   يحمل توكن السنتر (/login?reg=<token>) — نفس الصفحة، مش صفحة منفصلة.
   ------------------------------------------------------------
   - بيشتغل 24/7 من السحابة حتى لو جهاز السنتر مقفول: التسجيل بيتخزن
     في طابور التسجيل السحابي والمزامنة بتتم أول ما الإدارة تتاح.
   - لازم موبايل ولي الأمر (موبايل الطالب اختياري) — نفس قواعد
     تسجيل الموظفين على السيرفر.
   - honeypot مخفي ضد البوتات + rate limit على السيرفر لكل IP.
   - بعد الإرسال الطالب يشوف كوده المبدئي في نفس اللحظة.
============================================================ */

type SubjectTeachers = { subject: string; teachers: string[] };
type GroupOffer = { grade: string; subject: string; teacher: string; room: string; schedule: string; price?: number; streamName?: string | null };
type StreamOffer = { id: string; name: string };

type CenterInfo = {
  isActive: boolean;
  center: {
    name: string; slogan: string | null; status: string;
    primaryColor: string; secondaryColor: string; accentColor: string | null;
    logo: string | null;
  };
  grades: string[];
  subjects?: string[]; // §1 مواد السنتر لاختيارها في الفورم
  subjectTeachers?: SubjectTeachers[]; // §5 مدرسين كل مادة — لاختيار المدرس بعد المادة
  teacherSchedules?: { teacher: string; schedule: string[] }[]; // بند ٣: مواعيد كل مدرس — بتظهر أول ما يختار
  groups?: GroupOffer[]; // مجموعات الصف بمواعيدها — والسعر رجع بقرار المالك 28/12 (بند ٤-ب)
  streamsByGrade?: Record<string, StreamOffer[]>; // بند ٤-أ: شعب الصفوف للتخصص
  phone?: string | null; // بند ٤-د: زرار «كلم الإدارة»
  whatsapp?: string | null; // بند ١٠
};

type SubmitResult = { status: string; name: string; code: string; state: string; centerName: string; pendingUrl?: string };

/** بنود المالك 28/12 (بند ١٠): زرار واتساب السنتر — اسم السنتر ورقمه، يفتح wa.me
    برسالة جاهزة، ويختفي بهدوء لو مفيش رقم */
function CenterWhatsAppButton({ whatsapp, centerName, full = false }: { whatsapp: string | null | undefined; centerName: string; full?: boolean }) {
  if (!whatsapp || !String(whatsapp).trim()) return null;
  const intl = (() => {
    let p = String(whatsapp).replace(/\D/g, "");
    if (p.startsWith("0")) p = "20" + p.slice(1);
    return p;
  })();
  const msg = encodeURIComponent(`عايز أسأل على التسجيل في ${centerName}`);
  return (
    <a
      href={`https://wa.me/${intl}?text=${msg}`}
      target="_blank" rel="noreferrer"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-extrabold text-emerald-700 hover:bg-emerald-100 transition dark:bg-emerald-950/40 dark:border-emerald-900 dark:text-emerald-300",
        full && "w-full justify-center",
      )}
    >
      <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" fill="currentColor" aria-hidden="true">
        <path d="M12.04 2a9.9 9.9 0 0 0-8.51 14.93L2 22l5.2-1.5A9.9 9.9 0 1 0 12.04 2Zm0 1.8a8.1 8.1 0 1 1-4.13 15.06l-.3-.18-3.06.88.9-2.98-.2-.31A8.1 8.1 0 0 1 12.04 3.8Zm-3.1 3.4c-.2 0-.5.06-.75.34-.27.3-.95 1-.95 2.4 0 1.4 1.02 2.77 1.16 2.96.14.2 2 3.06 4.85 4.17 2.4.94 2.9.76 3.42.71.52-.05 1.68-.68 1.92-1.35.24-.67.24-1.24.17-1.36-.07-.12-.26-.2-.54-.33-.28-.15-1.68-.83-1.94-.92-.26-.1-.45-.15-.64.14-.19.3-.73.96-.9 1.15-.16.2-.33.22-.6.08-.28-.15-1.2-.44-2.29-1.4-.85-.75-1.42-1.68-1.58-1.96-.17-.28-.02-.43.12-.57.12-.13.28-.33.42-.5.14-.17.19-.3.28-.5.1-.19.05-.36-.02-.5-.07-.15-.64-1.55-.88-2.12-.23-.56-.47-.5-.64-.5h-.55Z"/>
      </svg>
      واتساب السنتر — {String(whatsapp)}
    </a>
  );
}

const inputBase =
  "w-full h-12 rounded-xl border border-input bg-card px-4 font-semibold text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition";

export function SelfRegistrationForm({ token, onBackToLogin }: { token: string; onBackToLogin: () => void }) {
  const [info, setInfo] = useState<CenterInfo | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState({ name: "", studentPhone: "", parentName: "", parentPhone: "", gradeName: "", streamId: "", school: "", note: "", website: "", phone: "", subjectName: "" });
  const [entityType, setEntityType] = useState<"STUDENT" | "TEACHER">("STUDENT");
  const [pickedSubjects, setPickedSubjects] = useState<string[]>([]);
  const [pickedTeachers, setPickedTeachers] = useState<string[]>([]); // §5 المدرس المختار لكل مادة (أسماء فريدة)
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);
  // بنود المالك 28/12 (بند ٢): لينك البورتال يظهر من أول تسجيل + QR له
  const [pendingQr, setPendingQr] = useState<string | null>(null);
  const [copiedPending, setCopiedPending] = useState(false);
  // مراجعة 28/12 13:40-٦: رسائل عربية تحت الحقول — كلها مرة واحدة بدل tooltip المتصفح
  const [errors, setErrors] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/public/registration?t=${encodeURIComponent(token)}`);
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.center) {
        setLoadState("error");
        setLoadError(j?.error ?? "رابط التسجيل مش صحيح — اطلب اللينك من السنتر تاني.");
        return;
      }
      setInfo(j as CenterInfo);
      setLoadState("ready");
    } catch {
      setLoadState("error");
      setLoadError("مفيش اتصال — اتأكد من النت وجرب تاني.");
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    // مراجعة 28/12 13:40-٦: تحقق يدوي — كل الأخطاء تظهر مرة واحدة بالعربي، مفيش required
    const errs: Record<string, string> = {};
    const name = form.name.replace(/\s+/g, " ").trim();
    if (name.length < 5) errs.name = entityType === "TEACHER" ? "اكتب اسم المدرس الكامل (حرفين على الأقل واسم مرتب)." : "اكتب اسم الطالب الكامل — 3 أسماء على الأقل.";
    if (entityType === "TEACHER") {
      if (!/^01[0125]\d{8}$/.test(normalizeDigits(form.phone).replace(/\D/g, ""))) errs.phone = "اكتب موبايل المدرس صح — 11 رقم بادي بـ 01.";
    } else {
      if (!/^01[0125]\d{8}$/.test(normalizeDigits(form.parentPhone).replace(/\D/g, ""))) errs.parentPhone = "اكتب موبايل ولي الأمر صح — 11 رقم بادي بـ 01.";
      if (info!.grades.length > 0 && !form.gradeName) errs.gradeName = "اختار المرحلة الدراسية — منها بنحدد المواد والمجموعات.";
      if ((info!.groups?.length ?? 0) > 0 && pickedSubjects.length === 0) errs.subjects = "اختار مادة واحدة على الأقل من مواد المرحلة.";
    }
    if (Object.keys(errs).length) { setErrors(errs); window.scrollTo({ top: 200, behavior: "smooth" }); return; }
    setErrors({});
    setBusy(true);
    try {
      const res = await fetch("/api/public/registration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token, ...form, name, entityType,
          ...(entityType === "STUDENT" && pickedSubjects.length ? { subjects: pickedSubjects } : {}),
          ...(entityType === "STUDENT" && pickedTeachers.length ? { teachers: pickedTeachers } : {}),
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(j?.error ?? "التسجيل ماعجّش — جرب تاني.");
        return;
      }
      setResult(j as SubmitResult);
      // بند ٢: QR لينك البورتال المؤقت — بيفتح بيانات التسجيل وحالتها بس
      if (j?.pendingUrl) {
        import("qrcode")
          .then((QR) => QR.toDataURL(j.pendingUrl, { width: 480, margin: 4, errorCorrectionLevel: "M", color: { dark: "#0B1B4F", light: "#ffffff" } }))
          .then(setPendingQr)
          .catch(() => setPendingQr(null));
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      toast.error("مفيش اتصال — اتأكد من النت وجرب تاني، وبياناتك مش هتضيع.");
    } finally {
      setBusy(false);
    }
  }

  // ============================= الحالات =============================
  if (loadState === "loading") {
    return (
      <div className="nk-glass rounded-3xl p-8 flex flex-col items-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        <p className="text-sm font-bold text-muted-foreground">جاري فتح رابط التسجيل...</p>
      </div>
    );
  }

  if (loadState === "error") {
    return (
      <div className="nk-glass rounded-3xl p-8 text-center space-y-4">
        <XCircle className="w-10 h-10 text-rose-500 mx-auto" />
        <h1 className="text-lg font-extrabold">الرابط مش شغال</h1>
        <p className="text-sm font-bold text-muted-foreground leading-relaxed">{loadError}</p>
        <button onClick={() => void load()} className="nk-btn-brand w-full h-11 rounded-xl font-extrabold text-sm">
          جرب تاني
        </button>
        <button onClick={onBackToLogin} className="text-xs font-bold text-muted-foreground underline">
          دخول فريق السنتر
        </button>
      </div>
    );
  }

  // ============================= نتيجة التسجيل =============================
  if (result) {
    const existing = result.status === "existing";
    return (
      <div className="nk-glass rounded-3xl p-6 text-center space-y-4">
        <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
        <div>
          <h1 className="text-xl font-extrabold nk-brand-text">
            {existing ? "الطالب ده مسجل عندنا بالفعل ✅" : "التسجيل وصل للسنتر ✅"}
          </h1>
          <p className="text-sm font-bold text-muted-foreground mt-1 leading-relaxed">
            {existing
              ? "ده نفس التسجيل اللي اتبعت قبل كده — ده كوده، ومفيش تسجيل مكرر."
              : `أهلاً بـ${result.name} في ${result.centerName}! التسجيل اتسجل في طابور السنتر، والإدارة هتأكده أول ما تفتح النظام.`}
          </p>
        </div>
        <div className="rounded-2xl border-2 border-dashed border-[color-mix(in_srgb,var(--c-primary)_40%,white)] bg-card px-4 py-4">
          <p className="text-[11px] font-extrabold text-muted-foreground">كود الطالب</p>
          <p className="text-4xl font-black tracking-widest nk-brand-text nk-num mt-1" dir="ltr">{result.code}</p>
          <p className="text-[10px] font-bold text-muted-foreground mt-2 leading-relaxed">
            احفظ الكود ده — هتحتاجه في بورتال الطالب وبطاقة الحضور. (الكود مبدئي وبيتأكد مع الإدارة)
          </p>
        </div>

        {/* بند ٢ (المالك 28/12): لينك البورتال يظهر من أول تسجيل — بيفتح بيانات التسجيل وحالتها بس */}
        {result.pendingUrl && (
          <div className="rounded-2xl border border-border bg-card px-4 py-4 space-y-3">
            <p className="text-xs font-extrabold m-0">لينك بورتالك — احتفظ بيه زي الكود</p>
            {pendingQr && (
              <img src={pendingQr} alt="QR لينك البورتال" className="mx-auto rounded-xl border border-border" width={168} height={168} />
            )}
            <p className="text-[11px] font-bold text-muted-foreground break-all text-start m-0" dir="ltr">{result.pendingUrl}</p>
            <button
              onClick={async () => {
                try { await navigator.clipboard.writeText(result.pendingUrl!); setCopiedPending(true); setTimeout(() => setCopiedPending(false), 2500); }
                catch { toast.error("انسخ اللينك يدويًا من الصندوق."); }
              }}
              className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-extrabold nk-brand-text hover:bg-muted transition inline-flex items-center justify-center gap-1.5"
            >
              {copiedPending ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copiedPending ? "اتنسخ" : "نسخ اللينك"}
            </button>
            <p className="text-[10px] font-bold text-muted-foreground leading-relaxed m-0">
              البورتال الكامل (الرصيد والجدول والحضور) بيفتح بعد اعتماد الإدارة — بنفس اللينك ده، ومفيش أي فلوس أو حضور في اللينك الحالي.
            </p>
          </div>
        )}

        <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
          أي مشكلة أو تعديل؟ كلّم إدارة السنتر مباشرة — بيانات التسجيل موجودة عندهم.
        </p>
        <CenterWhatsAppButton whatsapp={info?.whatsapp} centerName={info?.center.name ?? ""} full />
        <button
          onClick={() => {
            setResult(null);
            setForm({ name: "", studentPhone: "", parentName: "", parentPhone: "", gradeName: "", streamId: "", school: "", note: "", website: "", phone: "", subjectName: "" });
            setPickedSubjects([]);
            setPickedTeachers([]);
          }}
          className="text-xs font-bold text-muted-foreground underline"
        >
          تسجيل طالب تاني
        </button>
      </div>
    );
  }

  // ============================= الفورم =============================
  const c = info!.center;
  const closed = !info!.isActive || c.status !== "ACTIVE";
  // بند ٢ (المالك 28/12): مواد مرحلة المدرس — من مجموعات الصف الفعلي، وبfallback لمواد السنتر
  const teacherGradeSubjects = (() => {
    const gg = (info?.groups ?? []).filter((g) => g.grade === form.gradeName);
    return gg.length ? [...new Set(gg.map((g) => g.subject))] : (info?.subjects ?? []);
  })();

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center gap-2 text-center">
        <CenterWhatsAppButton whatsapp={info?.whatsapp} centerName={c.name} />
        {c.logo ? (
          <img src={c.logo} alt={"شعار " + c.name} className="h-12 w-auto max-w-[160px] object-contain rounded-lg" />
        ) : (
          <BrandLockup kind="ar-stacked" size={44} />
        )}
        <h1 className="text-xl font-extrabold nk-brand-text">{c.name}</h1>
        <p className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
          <School className="w-3.5 h-3.5" /> {c.slogan || "تسجيل طالب جديد"}
        </p>
      </div>

      {closed ? (
        <div className="nk-glass rounded-3xl p-8 text-center space-y-3">
          <XCircle className="w-10 h-10 text-amber-500 mx-auto" />
          <h2 className="text-lg font-extrabold">التسجيل مقفول حاليًا</h2>
          <p className="text-sm font-bold text-muted-foreground leading-relaxed">
            إدارة السنتر قفلت التسجيل من الرابط ده مؤقتًا — كلّمهم لو محتاج تسجيل.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="nk-glass rounded-3xl p-6 space-y-4">
          {Object.keys(errors).length > 0 && (
            <div className="rounded-xl border-2 border-rose-300 bg-rose-50 p-3 space-y-1" role="alert">
              <p className="text-xs font-extrabold text-rose-800">كمّل الحاجات دي الأول:</p>
              {Object.values(errors).map((msg, i) => (
                <p key={i} className="text-[11px] font-bold text-rose-700">• {msg}</p>
              ))}
            </div>
          )}
          <div className="rounded-xl bg-muted/50 px-3.5 py-2.5 flex items-start gap-2 text-[11px] font-bold text-muted-foreground leading-relaxed">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 nk-brand-text" />
            بيانات التسجيل بتوصل إدارة السنتر مباشرة — ومش بتتشارك مع أي حد تاني.
          </div>

          {/* §8: نوع التسجيل — طالب (افتراضي) أو مدرس */}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setEntityType("STUDENT")}
              className={cn("rounded-xl px-3 py-2.5 text-sm font-extrabold transition", entityType === "STUDENT" ? "nk-brand-bg text-white" : "border border-border hover:bg-muted")}>
              تسجيل طالب
            </button>
            <button type="button" onClick={() => setEntityType("TEACHER")}
              className={cn("rounded-xl px-3 py-2.5 text-sm font-extrabold transition", entityType === "TEACHER" ? "nk-brand-bg text-white" : "border border-border hover:bg-muted")}>
              تسجيل مدرس
            </button>
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-bold">{entityType === "TEACHER" ? "اسم المدرس الكامل" : "اسم الطالب الكامل"} <span className="text-rose-500">*</span></span>
            <input className={inputBase} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder={entityType === "TEACHER" ? "مثال: أ. محمد عبد الرحمن" : "مثال: أحمد محمد علي"} maxLength={120} />
            {errors.name && <span className="block text-[11px] font-bold text-rose-600">{errors.name}</span>}
          </label>

          {entityType === "TEACHER" ? (
            <>
              <label className="block space-y-1.5">
                <span className="text-sm font-bold">موبايل المدرس <span className="text-rose-500">*</span></span>
                <input className={cn(inputBase, "text-start")} dir="ltr" inputMode="numeric" value={form.phone}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="01xxxxxxxxx" maxLength={15} />
              {errors.phone && <span className="block text-[11px] font-bold text-rose-600">{errors.phone}</span>}
              </label>
              {/* بند ٢ (المالك 28/12): نفس منطق الطالب — المدرس يختار مرحلته، والمواد اللي تظهرله مواد المرحلة دي بس */}
              {info!.grades.length > 0 && (
                <label className="block space-y-1.5">
                  <span className="text-sm font-bold">المرحلة اللي بتدرّسها (اختياري)</span>
                  <select className={inputBase} value={form.gradeName} onChange={(e) => setForm((f) => ({ ...f, gradeName: e.target.value, subjectName: "" }))}>
                    <option value="">اختار المرحلة...</option>
                    {info!.grades.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </label>
              )}
              <label className="block space-y-1.5">
                <span className="text-sm font-bold">المادة (اختياري){form.gradeName && teacherGradeSubjects.length > 0 ? " — مواد المرحلة دي بس" : ""}</span>
                {form.gradeName && teacherGradeSubjects.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {teacherGradeSubjects.map((s) => {
                      const on = form.subjectName === s;
                      return (
                        <button key={s} type="button"
                          onClick={() => setForm((f) => ({ ...f, subjectName: on ? "" : s }))}
                          className={cn("rounded-full px-3 py-1.5 text-xs font-extrabold transition border", on ? "nk-brand-bg text-white border-transparent" : "border-border hover:bg-muted")}>
                          {s}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <input className={inputBase} value={form.subjectName} onChange={(e) => setForm((f) => ({ ...f, subjectName: e.target.value }))}
                    placeholder="مثال: رياضيات" maxLength={60} />
                )}
              </label>
              <p className="rounded-xl bg-muted/50 px-3.5 py-2.5 text-[11px] font-bold text-muted-foreground leading-relaxed">
                الطلب هيوصل الإدارة للمراجعة والاعتماد — ومفيش أي صلاحيات إدارية بتتمنح تلقائيًا.
              </p>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-sm font-bold">موبايل ولي الأمر <span className="text-rose-500">*</span></span>
                  <input className={cn(inputBase, "text-start")} dir="ltr" inputMode="numeric" value={form.parentPhone}
                    onChange={(e) => setForm((f) => ({ ...f, parentPhone: e.target.value }))}
                    placeholder="01xxxxxxxxx" maxLength={15} />
                {errors.parentPhone && <span className="block text-[11px] font-bold text-rose-600">{errors.parentPhone}</span>}
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-bold">موبايل الطالب (اختياري)</span>
                  <input className={cn(inputBase, "text-start")} dir="ltr" inputMode="numeric" value={form.studentPhone}
                    onChange={(e) => setForm((f) => ({ ...f, studentPhone: e.target.value }))}
                    placeholder="01xxxxxxxxx" maxLength={15} />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-sm font-bold">اسم ولي الأمر (اختياري)</span>
                  <input className={inputBase} value={form.parentName}
                    onChange={(e) => setForm((f) => ({ ...f, parentName: e.target.value }))} maxLength={80} />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-bold">المرحلة الدراسية {info!.grades.length > 0 ? <span className="text-rose-500">*</span> : "(اختياري)"}</span>
                  {info!.grades.length > 0 ? (
                    <select className={inputBase} value={form.gradeName} onChange={(e) => {
                      setForm((f) => ({ ...f, gradeName: e.target.value, streamId: "" }));
                      // المرحلة بتغير → المواد والمدرسين والمجموعات تتظبط من الأول (13:40-١)
                      setPickedSubjects([]); setPickedTeachers([]);
                    }}>
                      <option value="">اختار المرحلة...</option>
                      {info!.grades.map((g) => <option key={g} value={g}>{g}</option>)}
                    </select>
                  ) : (
                    <input className={inputBase} value={form.gradeName} onChange={(e) => setForm((f) => ({ ...f, gradeName: e.target.value }))}
                      placeholder="مثال: الصف الثالث الإعدادي" maxLength={60} />
                  )}
                  {errors.gradeName && <span className="block text-[11px] font-bold text-rose-600">{errors.gradeName}</span>}
                </label>
              </div>

              {/* بند ٤-أ (المالك 28/12): التخصص/الشعبة — للصف اللي ليه شعب بس */}
              {(() => {
                const gradeStreams = form.gradeName ? (info!.streamsByGrade?.[form.gradeName] ?? []) : [];
                if (gradeStreams.length === 0) return null;
                return (
                  <label className="block space-y-1.5">
                    <span className="text-sm font-bold">التخصص / الشعبة (اختياري)</span>
                    <select className={inputBase} value={form.streamId} onChange={(e) => setForm((f) => ({ ...f, streamId: e.target.value }))}>
                      <option value="">اختار التخصص...</option>
                      {gradeStreams.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                );
              })()}

              {/* مراجعة 28/12 13:40-١ + بند ٤-د (المالك 28/12): مواد الصف المختار بس —
                  مفيش fallback لمواد السنتر ولا مدرس من صف تاني، والصف الفاضي له رسالة وزرار كلم الإدارة */}
              {(() => {
                const gradeGroups = (info!.groups ?? []).filter((g) => g.grade === form.gradeName);
                const gradeSubjects = [...new Set(gradeGroups.map((g) => g.subject))];
                if (gradeSubjects.length === 0) {
                  if (!form.gradeName) return null;
                  return (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 space-y-2 dark:bg-amber-950/30 dark:border-amber-900">
                      <p className="text-sm font-extrabold text-amber-800 dark:text-amber-300 m-0">مفيش مجموعات للصف ده دلوقتي</p>
                      <p className="text-[11px] font-bold text-muted-foreground m-0">سجّل بياناته وهيتكلمك الإدارة أول ما المجموعات تتحدد، أو كلّم الإدارة على طول.</p>
                      {(info!.whatsapp || info!.phone) && (
                        <a
                          href={info!.whatsapp
                            ? `https://wa.me/${String(info!.whatsapp).replace(/\D/g, "")}?text=${encodeURIComponent("عايز أسأل على التسجيل")}`
                            : `tel:${String(info!.phone).replace(/\D/g, "")}`}
                          target="_blank" rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs font-extrabold nk-brand-text hover:bg-muted"
                        >
                          كلم الإدارة
                        </a>
                      )}
                    </div>
                  );
                }
                return (
                  <>
                    <div className="block space-y-1.5">
                      <span className="text-sm font-bold">المواد اللي عايز يسجلها {gradeGroups.length ? "(مواد المرحلة دي بس)" : "(اختياري)"}</span>
                      <div className="flex flex-wrap gap-1.5">
                        {gradeSubjects.map((s) => {
                          const on = pickedSubjects.includes(s);
                          return (
                            <button key={s} type="button"
                              onClick={() => {
                                const next = on ? pickedSubjects.filter((x) => x !== s) : [...pickedSubjects, s];
                                setPickedSubjects(next);
                                const allowed = new Set((info?.subjectTeachers ?? []).filter((st) => next.includes(st.subject)).flatMap((st) => st.teachers));
                                setPickedTeachers((pt) => pt.filter((x) => allowed.has(x)));
                              }}
                              className={cn("rounded-full px-3 py-1.5 text-xs font-extrabold transition border", on ? "nk-brand-bg text-white border-transparent" : "border-border hover:bg-muted")}>
                              {s}
                            </button>
                          );
                        })}
                      </div>
                      {errors.subjects && <span className="block text-[11px] font-bold text-rose-600">{errors.subjects}</span>}
                    </div>

                    {/* المدرس من مجموعات المرحلة + المادة */}
                    {(() => {
                      const options = [...new Set(gradeGroups.filter((g) => pickedSubjects.includes(g.subject) && g.teacher).map((g) => g.teacher))];
                      if (options.length === 0) return null;
                      // بنود المالك 28/12 (بند ٣): مواعيد المدرس تظهر أول ما يختار — من السيرفر مباشرة
                      const teacherSchedules = new Map<string, string[]>((info!.teacherSchedules ?? []).map((ts) => [ts.teacher, ts.schedule]));
                      return (
                        <div className="block space-y-1.5">
                          <span className="text-sm font-bold">المدرس اللي عايزه يدرّسه (اختياري)</span>
                          <div className="flex flex-wrap gap-1.5">
                            {options.map((tch) => {
                              const on = pickedTeachers.includes(tch);
                              return (
                                <button key={tch} type="button" onClick={() => setPickedTeachers((p) => on ? p.filter((x) => x !== tch) : [...p, tch])}
                                  className={cn("rounded-full px-3 py-1.5 text-xs font-extrabold transition border", on ? "nk-brand-bg text-white border-transparent" : "border-border hover:bg-muted")}>
                                  {tch}
                                </button>
                              );
                            })}
                          </div>
                          {pickedTeachers.map((tch) => {
                            const lines = (teacherSchedules.get(tch) ?? []).slice(0, 6);
                            return (
                              <div key={tch} className="rounded-xl border border-border bg-card px-3.5 py-2.5 mt-1">
                                <p className="text-xs font-extrabold m-0">{tch}</p>
                                {lines.length > 0 ? (
                                  <ul className="m-0 mt-1 space-y-0.5">
                                    {lines.map((s, i) => (
                                      <li key={i} className="text-[11px] font-bold text-muted-foreground">مواعيده: {s}</li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className="text-[11px] font-bold text-muted-foreground m-0 mt-1">مواعيد المدرس لسه متحددتش، الإدارة هتكلمك.</p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {/* المجموعة والمواعيد والسعر — بند ٤-ب (السعر يظهر) و٤-ج (القاعة تتشال) — قرار المالك 28/12 */}
                    {(() => {
                      const norm = (v: string) => v.replace(/\s+/g, " ").trim().toLowerCase();
                      const matching = gradeGroups.filter((g) =>
                        pickedSubjects.some((s) => norm(s) === norm(g.subject))
                        && (pickedTeachers.length === 0 || pickedTeachers.some((t) => norm(t) === norm(g.teacher))));
                      if (matching.length === 0) return null;
                      const seen = new Set<string>();
                      return (
                        <div className="space-y-1.5">
                          <span className="text-sm font-bold">المجموعة والمواعيد والسعر</span>
                          {matching.map((g) => {
                            const key = `${g.subject}|${g.teacher}|${g.schedule}|${g.streamName ?? ""}`;
                            const dup = seen.has(key); seen.add(key);
                            if (dup) return null;
                            return (
                              <div key={key} className="rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs font-bold">
                                <p className="font-extrabold text-sm m-0">
                                  {g.subject}{g.teacher ? ` — ${g.teacher}` : ""}{g.streamName ? ` · ${g.streamName}` : ""}
                                </p>
                                <p className="text-muted-foreground m-0 mt-0.5">
                                  {g.schedule || "المواعيد بتتأكدها الإدارة"}{typeof g.price === "number" ? ` · ${g.price.toLocaleString("en-EG")} ج للحصة` : ""}
                                </p>
                              </div>
                            );
                          })}
                          <p className="text-[10px] font-bold text-muted-foreground m-0">التحاق بالمجموعة بيتم بعد اعتماد الإدارة، ومفيش أي فلوس بتتسجل عند التسجيل.</p>
                        </div>
                      );
                    })()}
                  </>
                );
              })()}

              <label className="block space-y-1.5">
                <span className="text-sm font-bold">المدرسة (اختياري)</span>
                <input className={inputBase} value={form.school} onChange={(e) => setForm((f) => ({ ...f, school: e.target.value }))}
                  maxLength={80} placeholder="مدرسة السلام الثانوية" />
              </label>
            </>
          )}

          <label className="block space-y-1.5">
            <span className="text-sm font-bold">ملاحظة للإدارة (اختياري)</span>
            <textarea className="w-full min-h-[70px] rounded-xl border border-input bg-card px-4 py-3 font-semibold text-sm resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              maxLength={200} placeholder="مثال: محتاجين مجموعة يوم السبت" />
          </label>

          {/* honeypot — مخفي تمامًا عن البشر؛ أي قيمة = بوت والسيرفر يتجاهله */}
          <input type="text" name="website" value={form.website} onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))}
            tabIndex={-1} autoComplete="off" aria-hidden="true"
            className="absolute opacity-0 pointer-events-none h-0 w-0" />

          <button type="submit" disabled={busy}
            className="nk-btn-brand w-full h-13 min-h-12 rounded-xl font-extrabold text-base flex items-center justify-center gap-2 transition active:scale-[0.99] disabled:opacity-60">
            {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <UserPlus className="w-5 h-5" />}
            {busy ? "جاري التسجيل..." : entityType === "TEACHER" ? "إرسال طلب تسجيل المدرس" : "تسجيل الطالب"}
          </button>
          <p className="text-[10px] font-bold text-muted-foreground text-center leading-relaxed">
            بعد التسجيل هتشوف كود الطالب فورًا — التأكيد النهائي من إدارة السنتر.
          </p>
        </form>
      )}

      <button onClick={onBackToLogin} className="mx-auto flex items-center gap-1.5 text-xs font-bold text-muted-foreground underline">
        دخول فريق السنتر
      </button>
    </div>
  );
}
