"use client";

/* =====================================================================
   ALNOKHBA ORBIT — أساس التصميم الوحيد في السيستم
   =====================================================================
   قرار صاحب الموقع: «Orbit — المستقبلي (فضاء داكن + نيون)» هو الشكل
   المستقر للموقع — اتشالت Nova والكلاسيكي من السيستم تمامًا (مفيش
   مبدّل تصميم خالص). الثيم داكن بطبيعته فبنفعّل الوضع الداكن دايمًا
   قبل أول رسم (سكربت layout.tsx) وهنا بعد الترطيب احتياطًا.

   البوابات المقفولة فاتح أصلًا ([data-scheme="light"] — لاندنج/دخول/بورتال
   طالب ومدرس) بتستقبل هوية Orbit جوه CSS نطاق
   html[data-theme="orbit"] — شوف globals.css.

   ثيمات الألوان (نسخ السنترات بس): data-color فوق Orbit — بنفسجي/
   أصفر/أبيض. الأبيض بيرفع الوضع الفاتح معاه لأنه ورق بطبيعته،
   والباقي بيفضل داكن. نفس الدالة بتطبع كل حاجة (mode + colorScheme
   + meta theme-color) فمفيش إنفصام بين السكربت الأولي والترطيب.
/* ===================================================================== */

/** ثيمات الألوان المتاحة — لازم تطابق UI_THEMES في src/lib/ui-theme.ts */
export const UI_COLOR_THEMES = ["orbit", "purple", "yellow", "white", "emerald"] as const;
export type UiColorTheme = (typeof UI_COLOR_THEMES)[number];

/** لون شريط المتصفح/status bar لكل ثيم — نفس قيم UI_THEME_META سيرفر سايد */
const COLOR_META: Record<UiColorTheme, string> = {
  orbit: "#060a13",
  purple: "#0b0716",
  yellow: "#0e0b05",
  white: "#f4f6fb",
  emerald: "#04120e",
};

export function normalizeUiColorTheme(v: string | null | undefined): UiColorTheme {
  return (UI_COLOR_THEMES as readonly string[]).includes(v ?? "") ? (v as UiColorTheme) : "orbit";
}

/** طباعة ثيم اللون على <html> — idempotent وبتشتغل قبل وبعد الترطيب */
export function applyUiColorTheme(theme: UiColorTheme): void {
  if (typeof document === "undefined") return;
  const t = normalizeUiColorTheme(theme);
  const root = document.documentElement;
  const light = t === "white";
  root.setAttribute("data-color", t);
  root.setAttribute("data-mode", light ? "light" : "dark");
  root.style.colorScheme = light ? "light" : "dark";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", COLOR_META[t]);
}

/** تفعيل الوضع حسب ثيم اللون الحالي — Orbit داكن بطبيعته، الأبيض فاتح */
export function applySkinTheme(): void {
  if (typeof document === "undefined") return;
  applyUiColorTheme(normalizeUiColorTheme(document.documentElement.getAttribute("data-color")));
}
