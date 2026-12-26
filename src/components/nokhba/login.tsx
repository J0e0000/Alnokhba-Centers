"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { LogIn, ShieldCheck, UserRound, KeyRound, Smartphone, GraduationCap, Briefcase, ArrowRight, UserPlus, Loader2, Languages } from "lucide-react";
import { api, normalizeDigits, type SessionUser } from "./lib";
import { BrandLockup } from "./shared";
import { SelfRegistrationForm } from "./self-registration-form";
import { getLang, initLang, setLang, t, useLang } from "@/lib/lang";
import { ExternalLink, TriangleAlert } from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";

// ملاحظة أمان: اتشالت حسابات الدخول السريع التجريبية وح passwords الافتراضية من الكود
// كلها، كانت بتتشحن جوا باندل المتصفح حتى لو متخبية. الدخول دلوقتي بكتابة
// اسم المستخدم وكلمة السر فقط (وبيانات تجريبية موجودة في prisma/seed.ts للتطوير بس).

export function LoginScreen({ onLogin }: { onLogin: (user: SessionUser) => void }) {
  useLang();
  useEffect(() => { initLang(); }, []);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [signupOpen, setSignupOpen] = useState(false);
  // هوية السنتر حسب الدومين (multi-tenant) — هوست المنصة = null والهوية الرسمية
  const [tenant, setTenant] = useState<{ name: string; slogan: string | null; logo: string | null } | null>(null);
  // الصفحة مفتوحة جوه إطار مدمج (معاينة شات/ويب فيو)؟، سفاري ومتصفحات صارمة بتمنع
  // كوكي الجلسة جوه الإطارات فبيحصل «دخول → خروج فوري»؛ الحل المضمون تبويب مستقل
  const [embedded, setEmbedded] = useState(false);
  // وضع تجريبي مؤقت (Vercel من غير قاعدة بيانات)؟، نحذّر صريح بدل «دخول وخروج» غامض
  const [dbDemo, setDbDemo] = useState(false);
  // تسجيل ذاتي — ?reg=<توكن السنتر> يقلّب نفس الصفحة لفورم تسجيل الطالب
  // (اللينك/الـQR بتاع السنتر بيفتح الفورم هنا — مفيش صفحة منفصلة)
  const [regToken, setRegToken] = useState<string | null>(null);
  useEffect(() => {
    try {
      const v = new URLSearchParams(window.location.search).get("reg") ?? "";
      setRegToken(/^[0-9a-f]{16,64}$/i.test(v) ? v.toLowerCase() : null);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    try { setEmbedded(window.self !== window.top); } catch { setEmbedded(true); }
  }, []);
  useEffect(() => {
    let alive = true;
    fetch("/api/tenant/branding")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { tenant?: { name: string; slogan: string | null; logo: string | null } | null } | null) => {
        if (!alive || !j?.tenant) return;
        setTenant(j.tenant);
        try { document.title = `${j.tenant.name} · ${t("دخول", "Sign in")} — AlNokhba Management`; } catch { /* ignore */ }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    let alive = true;
    fetch("/api/system/db-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { mode?: string } | null) => {
        if (alive && j?.mode === "demo") setDbDemo(true);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const u = normalizeDigits(username).trim().toLowerCase();
    const p = password;
    if (!u || !p) {
      toast.error(t("اكتب اسم المستخدم وكلمة السر.", "Enter your username and password."));
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ user: SessionUser }>("/api/auth", {
        method: "POST",
        body: { username: u, password: p },
      });
      onLogin(res.user);
    } catch {
      // toast already shown by api helper
    } finally {
      setBusy(false);
    }
  }

  // ===== فورم التسجيل الذاتي على نفس الصفحة (?reg=<توكن>) =====
  if (regToken) {
    return (
      <main data-scheme="light" className="min-h-screen flex flex-col items-center justify-center p-4 relative overflow-hidden nk-safe-top">
        <div aria-hidden className="pointer-events-none absolute -top-24 -start-24 w-96 h-96 rounded-full opacity-[0.14] nk-brand-bg blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-32 -end-24 w-[28rem] h-[28rem] rounded-full opacity-[0.10] nk-brand-bg blur-3xl" />
        <div className="w-full max-w-md z-10">
          <SelfRegistrationForm token={regToken} onBackToLogin={() => {
            try { window.location.search = ""; } catch { window.location.href = "/login"; }
          }} />
        </div>
      </main>
    );
  }

  return (
    <main data-scheme="light" className="min-h-screen flex flex-col items-center justify-center p-4 relative overflow-hidden nk-safe-top">
      {/* soft brand blobs، كحلي اللوجو + لمسة ذهبية */}
      <div aria-hidden className="pointer-events-none absolute -top-24 -start-24 w-96 h-96 rounded-full opacity-[0.14] nk-brand-bg blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-32 -end-24 w-[28rem] h-[28rem] rounded-full opacity-[0.10] nk-brand-bg blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute top-1/3 end-[-6rem] w-72 h-72 rounded-full opacity-[0.08] nk-gold-bg blur-3xl" />

      <div className="w-full max-w-md z-10">
        <div className="flex flex-col items-center gap-3 mb-6 text-center">
          {tenant?.logo ? (
            <img src={tenant.logo} alt={"Logo of " + tenant.name} className="h-14 w-auto max-w-[180px] object-contain rounded-lg" />
          ) : (
            <BrandLockup kind="ar-stacked" size={52} />
          )}
          <div>
            <h1 className="text-2xl font-extrabold mt-1 nk-brand-text">{tenant?.name ?? "AlNokhba Management"}</h1>
            <span className="block nk-portal-divider mx-auto mt-2" aria-hidden />
            <p className="text-sm text-muted-foreground mt-1.5">
              {tenant ? (tenant.slogan || t("بوابة دخول فريق السنتر", "Center team sign-in portal")) : t("نظام تشغيل السنترات: حضور وحسابات من غير وجع دماغ", "The centers operating system: attendance and money, zero headache")}
            </p>
          </div>
        </div>

        {/* مبدّل اللغة AR/EN — بيقلب الشاشة فورًا ويحفظ على الجهاز */}
        <div className="flex justify-center mb-4">
          <button
            type="button"
            onClick={() => setLang(getLang() === "en" ? "ar" : "en")}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-4 py-1.5 text-xs font-extrabold text-muted-foreground hover:text-foreground transition active:scale-[0.97]"
            aria-label={getLang() === "en" ? "Switch to Arabic" : "التبديل إلى الإنجليزية"}
          >
            <Languages className="w-3.5 h-3.5" />
            {getLang() === "en" ? "العربية" : "English"}
          </button>
        </div>

        {/* ===== تحذير الإطار المدمج ===== */}
        {/* وضع تجريبي مؤقت، ومفيش قاعدة بيانات مرتبطة (تحذير أحمر صريح بدل فشل غامض) */}
        {dbDemo && (
          <div className="mb-3 rounded-2xl border-2 border-red-300 bg-red-50 p-4 text-red-900">
            <p className="flex items-center gap-2 text-sm font-extrabold">
              <TriangleAlert className="w-4.5 h-4.5 shrink-0" />
              {t("وضع تجريبي مؤقت، ومفيش قاعدة بيانات مرتبطة", "Temporary demo mode — no database connected")}
            </p>
            <p className="mt-1.5 text-xs font-bold leading-relaxed">
              {t("الجلسات والبيانات مش بتتحفظ، وممكن تطلع من الحساب مع أي تحميل. لو صاحب النظام: اربط قاعدة PostgreSQL عبر متغير DATABASE_URL في إعدادات Vercel (Settings ← Environment Variables) وبعدها Redeploy — الخطوات في docs/PRODUCTION-DB.md.", "Sessions and data are not saved, and you may be signed out on any reload. If you own this system: connect a PostgreSQL database via the DATABASE_URL variable in Vercel settings (Settings ← Environment Variables) then Redeploy — steps in docs/PRODUCTION-DB.md.")}
            </p>
          </div>
        )}

        {embedded && (
          <div className="mb-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-900">
            <p className="flex items-center gap-2 text-sm font-extrabold">
              <TriangleAlert className="w-4.5 h-4.5 shrink-0" />
              {t("النظام مفتوح جوه صفحة تانية (إطار مدمج)", "The system is open inside another page (embedded frame)")}
            </p>
            <p className="mt-1.5 text-xs font-bold leading-relaxed">
              {t("بعض المتصفحات بتمنع الجلسة جوه الإطارات المدمجة، فبتحصل «دخول وخروج فوري». لو حصلك كده، افتح النظام في تبويب مستقل وهتشتغل عادي.", "Some browsers block the session inside embedded frames, causing an instant sign-out loop. If that happens, open the system in a standalone tab and it works normally.")}
            </p>
            <button
              type="button"
              onClick={() => window.open(window.location.href, "_blank", "noopener")}
              className="mt-2.5 h-10 w-full rounded-xl bg-amber-500 text-white font-extrabold text-sm flex items-center justify-center gap-2 hover:bg-amber-600 transition active:scale-[0.99]"
            >
              <ExternalLink className="w-4 h-4" />
              {t("افتح في تبويب مستقل", "Open in a standalone tab")}
            </button>
          </div>
        )}

        {/* ===== تسجيل الدخول ===== */}
        <form onSubmit={submit} className="nk-glass rounded-3xl p-6 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="username" className="text-sm font-bold flex items-center gap-1.5">
              <UserRound className="w-4 h-4 text-muted-foreground" /> {t("اسم المستخدم", "Username")}
            </label>
            <input
              id="username"
              dir="ltr"
              className="flex h-12 w-full rounded-xl border border-input bg-card px-4 text-start font-semibold tracking-wide focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="manager"
              value={username}
              autoComplete="username"
              onChange={(e) => setUsername(e.target.value)}
              disabled={busy}
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className="text-sm font-bold flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-muted-foreground" /> {t("كلمة السر", "Password")}
            </label>
            <input
              id="password"
              type="password"
              dir="ltr"
              className="flex h-12 w-full rounded-xl border border-input bg-card px-4 text-start font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="••••••••"
              value={password}
              autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="nk-btn-brand w-full h-12 rounded-xl font-extrabold text-base flex items-center justify-center gap-2 transition active:scale-[0.99] disabled:opacity-60"
          >
            {busy ? <span className="w-5 h-5 rounded-full border-[3px] border-white/60 border-t-white animate-spin" /> : <LogIn className="w-5 h-5" />}
            {busy ? t("جاري الدخول...", "Signing in...") : t("دخول", "Sign in")}
          </button>

          {/* سجل حساب جديد، بيروح للأدمن موافقة وتعيين لسنتر */}
          <button
            type="button"
            onClick={() => setSignupOpen(true)}
            disabled={busy}
            className="w-full h-12 rounded-xl font-extrabold text-sm flex items-center justify-center gap-2 border-2 border-[color-mix(in_srgb,var(--c-primary)_35%,white)] bg-card nk-brand-text hover:border-[color-mix(in_srgb,var(--c-primary)_55%,white)] transition active:scale-[0.99] disabled:opacity-60"
          >
            <UserPlus className="w-4.5 h-4.5" /> {t("مركز جديد؟ سجّل حسابك", "New center? Register your account")}
          </button>

        </form>

        <p className="text-center text-xs text-muted-foreground mt-5 flex items-center justify-center gap-1.5">
          <Smartphone className="w-3.5 h-3.5" />
          {t("AlNokhba Management، منصة إدارة السنترات التعليمية", "AlNokhba Management — the centers management platform")}
        </p>

        <div className="mt-3 grid gap-2 mx-auto w-fit">
          <a
            href="/"
            className="flex items-center gap-1.5 rounded-full border border-border bg-white/70 px-4 py-2 text-xs font-bold text-muted-foreground hover:bg-muted/60 transition"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            {t("رجوع للصفحة الرئيسية", "Back to home")}
          </a>
          <a
            href="/portal"
            className="flex items-center gap-1.5 rounded-full border border-border bg-white/70 px-4 py-2 text-xs font-bold text-muted-foreground hover:bg-muted/60 transition"
          >
            <GraduationCap className="w-3.5 h-3.5" />
            {t("طالب؟ افتح بورتال الطالب من هنا", "Student? Open the student portal here")}
          </a>
          <a
            href="/teacher"
            className="flex items-center justify-center gap-1.5 rounded-full border border-border bg-white/70 px-4 py-2 text-xs font-bold text-muted-foreground hover:bg-muted/60 transition"
          >
            <Briefcase className="w-3.5 h-3.5" />
            {t("مدرس؟ افتح بورتال المدرس من هنا", "Teacher? Open the teacher portal here")}
          </a>
        </div>
        {/* روابط قانونية (brief الإنتاج F8) — صغيرة ومحايدة تحت الكارت */}
        <nav className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 mt-6 text-[11px] font-bold text-muted-foreground" aria-label="روابط قانونية">
          <a href="/terms" className="hover:text-foreground transition">الشروط والأحكام</a>
          <a href="/privacy" className="hover:text-foreground transition">الخصوصية</a>
          <a href="/refund" className="hover:text-foreground transition">الاسترداد</a>
          <a href="/pricing" className="hover:text-foreground transition">الأسعار</a>
        </nav>
      </div>

      {/* ===== تسجيل حساب جديد (طلب انضمام، بيمشي للأدمن موافقة) ===== */}
      <SignupDialog open={signupOpen} onClose={() => setSignupOpen(false)} />
    </main>
  );
}

// ============================= تسجيل حساب جديد =============================

function SignupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ name: "", username: "", password: "", phone: "" });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/auth", {
        method: "POST",
        body: { action: "signup", ...form },
      });
      toast.success(res.message || t("تم استلام طلبك، إدارة AlNokhba Management هتراجعه.", "Request received — AlNokhba Management will review it."), { duration: 7000 });
      setDone(true);
    } catch {
      // toast already shown
    } finally {
      setBusy(false);
    }
  }

  const inputCls = "flex h-11 w-full rounded-xl border border-input bg-card px-4 text-start font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { onClose(); setDone(false); } }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 nk-brand-text" /> {t("تسجيل حساب جديد", "Register a new account")}
          </DialogTitle>
          <DialogDescription>
            {t("سجّل بياناتك، إدارة AlNokhba Management هتوصّلها فورًا، وبتعيينك لسنترك هتقدر تسجل دخول عادي.", "Enter your details — AlNokhba Management receives them instantly. Once assigned to your center you can sign in normally.")}
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="space-y-3 text-center py-2">
            <span className="w-14 h-14 rounded-full bg-emerald-50 border-2 border-emerald-200 text-emerald-600 grid place-items-center mx-auto">
              <ShieldCheck className="w-7 h-7" />
            </span>
            <p className="text-sm font-extrabold">{t("طلبك وصل لإدارة AlNokhba Management ✦", "Your request reached AlNokhba Management ✦")}</p>
            <p className="text-xs text-muted-foreground font-semibold leading-relaxed">
              {t("هيتم مراجعة طلبك وتعيينك لسنتر. بمجرد الموافقة هتقدر تسجل دخول بنفس اسم المستخدم وكلمة السر اللي اخترتهم، وهيوصلك إشعار فور اتخاذ القرار.", "We will review your request and assign you to a center. Once approved you can sign in with the username and password you chose, and you get a notification the moment a decision is made.")}
            </p>
            <button
              onClick={() => { onClose(); setDone(false); }}
              className="nk-btn-brand w-full h-11 rounded-xl font-extrabold text-sm flex items-center justify-center gap-2"
            >
              {t("تمام، فهمت", "Got it")}
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3.5">
            <div className="space-y-1.5">
              <label htmlFor="su-name" className="text-xs font-extrabold">{t("الاسم الكامل", "Full name")}</label>
              <input
                id="su-name"
                className={inputCls}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={t("مثلاً: أ. محمد السيد", "e.g. Mr. Mohamed El-Sayed")}
                disabled={busy}
                required
                minLength={3}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="su-username" className="text-xs font-extrabold">{t("اسم المستخدم (إنجليزي)", "Username (Latin letters)")}</label>
              <input
                id="su-username"
                dir="ltr"
                className={inputCls}
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value.replace(/[^a-zA-Z0-9_.]/g, "").toLowerCase() })}
                placeholder="mohamed_say"
                disabled={busy}
                required
                minLength={3}
                maxLength={20}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="su-password" className="text-xs font-extrabold">{t("كلمة السر", "Password")}</label>
              <input
                id="su-password"
                type="password"
                dir="ltr"
                className={inputCls}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder={t("8 حروف على الأقل", "At least 8 characters")}
                disabled={busy}
                required
                minLength={8}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="su-phone" className="text-xs font-extrabold">{t("رقم الموبايل", "Mobile number")}</label>
              <input
                id="su-phone"
                dir="ltr"
                inputMode="numeric"
                className={inputCls}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: normalizeDigits(e.target.value).replace(/\D/g, "") })}
                placeholder="01xxxxxxxxx"
                disabled={busy}
                required
              />
              <p className="text-xs text-muted-foreground font-bold">{t("عشان نكلّمك لو احتجنا توضيح على الطلب", "So we can reach you if we need to clarify the request")}</p>
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 nk-btn-brand h-12 rounded-xl font-extrabold text-sm flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <UserPlus className="w-4.5 h-4.5" />}
                {busy ? t("جاري الإرسال...", "Sending...") : t("ابعت الطلب", "Send request")}
              </button>
              <button type="button" onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">{t("إلغاء", "Cancel")}</button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
