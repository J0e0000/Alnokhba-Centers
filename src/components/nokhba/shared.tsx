"use client";

import { ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { fmt } from "./lib";
import { useTenantBrand } from "./tenant-brand";
import { t, useLang } from "@/lib/lang";
import { EN_PAGE_TITLES, EN_PAGE_SUBTITLES, EN_SECTION_TITLES, EN_STAT_LABELS, enOr } from "@/lib/ui-dict";

/* الطبقة المشتركة بتسأل قاموس الإنجليزي بالعنوان العربي نفسه —
   اللي مش في القاموس بيفضل زي ما هو (فشل صامت آمن)، والتحديث فوري مع useLang. */
export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  useLang();
  const tt = t(title, enOr(title, EN_PAGE_TITLES));
  const ts = subtitle ? t(subtitle, enOr(subtitle, EN_PAGE_SUBTITLES)) : undefined;
  return (
    /* نفس هيرو الرئيسية (لغة نموذج الطوارئ): عنوان أسود ثقيل + بوابة نيفي/تيل + وصف —
       موبايل: العنوان فوق والأزرار تحته، ديسك توب: جنب بعض. */
    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-3 mb-4 md:mb-5">
      <div className="min-w-0">
        <h1 data-tour="view-header" className="text-xl sm:text-2xl font-black tracking-tight leading-snug">{tt}</h1>
        {/* بوابة الطوارئ، قطعتين تيل/نيفي زي الرئيسية */}
        <div className="nk2-gate" aria-hidden />
        {ts && <p className="text-sm font-bold text-muted-foreground mt-1">{ts}</p>}
      </div>
      {action && (
        <div className="nk-page-actions shrink-0 max-w-full">
          {action}
        </div>
      )}
    </div>
  );
}

export function Stat({
  label, value, hint, tone = "default", icon, large,
}: {
  label: string; value: ReactNode; hint?: ReactNode; tone?: "default" | "brand" | "success" | "warning" | "danger" | "muted"; icon?: ReactNode; large?: boolean;
}) {
  useLang();
  const tl = t(label, enOr(label, EN_STAT_LABELS));
  /* بلاطة نيفي (لغة الرئيسية/الطوارئ)، نفس شكل nk2-stat بالظبط */
  if (tone === "brand") {
    return (
      <div className="nk2-stat">
        <div className="flex items-center justify-between gap-2">
          <small>{tl}</small>
          {icon && <span className="text-white/90">{icon}</span>}
        </div>
        <strong className={large ? "!text-2xl md:!text-3xl" : undefined}>{value}</strong>
        {hint && <span className="block text-[11px] md:text-xs font-bold text-white/80 mt-0.5">{hint}</span>}
      </div>
    );
  }
  const tones: Record<string, string> = {
    default: "nk-card",
    success: "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900",
    warning: "bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900",
    danger: "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900",
    muted: "bg-muted/60 border-border",
  };
  return (
    <div className={cn("rounded-2xl border p-4 flex flex-col gap-1", tones[tone])}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs md:text-[13px] font-semibold text-muted-foreground">{tl}</span>
        {icon && <span className="text-muted-foreground/70">{icon}</span>}
      </div>
      <span className={cn("nk-num font-extrabold", large ? "text-2xl md:text-3xl" : "text-lg md:text-xl")}>{value}</span>
      {hint && <span className="text-[11px] md:text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

export function MoneyStat(props: { label: string; piastres: number | null | undefined; hint?: ReactNode; tone?: "default" | "brand" | "success" | "warning" | "danger" | "muted"; icon?: ReactNode }) {
  return <Stat {...props} value={<>{fmt(props.piastres)} <span className="text-xs font-bold opacity-70">جنيه</span></>} />;
}

export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold", className ?? "bg-muted border-border text-muted-foreground")}>
      {children}
    </span>
  );
}

export function BalanceChip({ balance }: { balance: number }) {
  if (balance < 0) return <Chip className="bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">عليه {fmt(-balance)} ج</Chip>;
  if (balance > 0) return <Chip className="bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300">له رصيد {fmt(balance)} ج</Chip>;
  return <Chip className="bg-muted border-border text-muted-foreground">سدّد</Chip>;
}

export function EmptyState({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center gap-2 py-8 md:py-12 px-4">
      {icon && (
        <div className="relative w-12 h-12 md:w-16 md:h-16 rounded-2xl nk-brand-bg-soft nk-brand-text grid place-items-center">
          {icon}
          {/* عتبة البوابة الذهبية، صدى مدخل اللوجو */}
          <span className="absolute bottom-2.5 left-1/2 -translate-x-1/2 w-5 h-1.5 nk-portal-mark" aria-hidden />
        </div>
      )}
      <h3 className="font-bold text-base mt-1">{title}</h3>
      {hint && <p className="text-sm text-muted-foreground max-w-sm">{hint}</p>}
      {action}
    </div>
  );
}

export function Loading({ label = "جاري التحميل..." }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-muted-foreground">
      <span className="w-6 h-6 rounded-full border-[3px] border-[var(--c-primary)] border-t-transparent animate-spin" />
      <span className="text-sm font-semibold">{label}</span>
    </div>
  );
}

/* ===== Skeletons، إحساس فوري بالسرعة بدل الفراغ الفاضي ===== */

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("rounded-xl bg-muted animate-pulse motion-reduce:animate-none", className)} aria-hidden />;
}

export function ChipsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="flex gap-2 overflow-hidden py-1">
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="h-16 min-w-[150px] shrink-0" />
      ))}
    </div>
  );
}

export function CardsSkeleton({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2", className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="nk-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center gap-3">
            <Skeleton className="w-10 h-10 rounded-xl" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 py-3">
          <Skeleton className="w-9 h-9 rounded-xl shrink-0" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="h-6 w-20 rounded-lg shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function SectionCard({ title, icon, action, children, className }: { title?: string; icon?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  useLang();
  const tt = title ? t(title, enOr(title, EN_SECTION_TITLES)) : title;
  /* كارت الطوارئ: شريط علوي متدرج (تيل→نيفي) + عنوان جوه الكارت، نفس لغة الرئيسية.
     nk2-card بيجي padding مدمج فبنلغيه ونتحكم في الفراغ يدويًا. */
  return (
    <section className={cn("nk2-card !p-0 overflow-hidden", className)}>
      {(tt || action) && (
        <header className="flex items-center justify-between gap-2 px-4 pt-4 pb-2.5">
          <h2 className="nk2-sec-title flex items-center gap-2">
            {icon && (
              <span className="w-8 h-8 rounded-xl nk-brand-bg-soft nk-brand-text grid place-items-center shrink-0 [&>svg]:w-4 [&>svg]:h-4">
                {icon}
              </span>
            )}
            <span className="min-w-0">{tt}</span>
          </h2>
          {action}
        </header>
      )}
      <div className={cn("p-4", tt && "pt-2.5")}>{children}</div>
    </section>
  );
}

/** A key-value info row used across student profiles */
export function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b last:border-0">
      <span className="text-xs text-muted-foreground font-semibold">{label}</span>
      <span className="text-sm font-bold text-end">{value}</span>
    </div>
  );
}

/** Brand-mark: AlNokhba logo (official emblem) + wordmark
 *  اللوجو الرسمي، بيظهر في الدخول والبورتال والهيدر والأدمن.
 *  النسخ المباعة: لو الهوست تابع لسنتر مشتري، العلامة بتتحول لهوية السنتر
 *  (لوجو + اسم) تلقائيًا من /api/tenant/branding — المنصة بتفضل هويتها. */
/* الوضع الفاتح/الداكن — خيار المظهر الوحيد (2026-11-30): تخزين محلي لكل جهاز + تطبيق فوري */
export type NkMode = "light" | "dark";
export function setNkMode(mode: NkMode) {
  try {
    localStorage.setItem("nk-mode", mode);
    const d = document.documentElement;
    d.setAttribute("data-mode", mode);
    d.style.colorScheme = mode;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", mode === "dark" ? "#0d131f" : "#0B1F3A");
  } catch { /* ignore */ }
}
export function useNkMode(): { mode: NkMode; setMode: (m: NkMode) => void; toggle: () => void } {
  const [mode, setModeState] = useState<NkMode>("light");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("nk-mode") as NkMode | null;
      const cur = (document.documentElement.getAttribute("data-mode") as NkMode) || "light";
      setModeState(saved ?? cur);
    } catch { /* ignore */ }
  }, []);
  const setMode = (m: NkMode) => { setModeState(m); setNkMode(m); };
  const toggle = () => setMode(mode === "dark" ? "light" : "dark");
  return { mode, setMode, toggle };
}

/* لوجو المنظومة المعتمد (2026-11-30): lockups جاهزة من ملفات البراند — SVG بنص محوّل outlines
   مفيش اعتماد على خطوط مثبتة. النسخة الفاتحة افتراضيًا والداكنة تتفتح مع data-mode="dark". */
export function BrandLockup({ kind = "ar-horizontal", size = 34, label = "النخبة سنتر — AlNokhba Management" }: {
  kind?: "ar-horizontal" | "ar-stacked" | "en-horizontal" | "en-stacked";
  size?: number;
  label?: string;
}) {
  const h = kind.includes("stacked") ? Math.round(size * 1.9) : size;
  return (
    <span role="img" aria-label={label} className="inline-flex select-none">
      <img src={`/brand/alnokhba-mgmt-${kind}-light.svg`} alt="" style={{ height: h }} className="nk-lockup-light w-auto" draggable={false} />
      <img src={`/brand/alnokhba-mgmt-${kind}-dark.svg`} alt="" style={{ height: h }} className="nk-lockup-dark w-auto" draggable={false} />
    </span>
  );
}

export function AlNokhbaMark({ size = 36, showText = true, light = false, full = false }: { size?: number; showText?: boolean; light?: boolean; full?: boolean }) {
  const brand = useTenantBrand();
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span
        className={cn("relative shrink-0 grid place-items-center rounded-xl bg-card border border-border/60 overflow-hidden", light && "border-white/40")}
        style={{ width: size, height: size }}
        aria-hidden
      >
        { }
        <img
          src={brand?.logo || "/brand/alnokhba-mgmt-icon-tile.svg"}
          alt=""
          className="w-full h-full object-contain p-[8%]"
          draggable={false}
        />
      </span>
      {showText && (
        <span className="leading-tight">
          <span className={cn("block font-extrabold text-[15px]", light ? "text-white" : "text-[var(--c-primary-strong)]")}>{brand?.name ?? "AlNokhba Management"}</span>
          {!brand && (
            <span className={cn("block text-[11px] font-bold tracking-normal", light ? "text-white/70" : "text-[var(--gold-deep)]")}>إدارة السنترات التعليمية</span>
          )}
        </span>
      )}
    </span>
  );
}
