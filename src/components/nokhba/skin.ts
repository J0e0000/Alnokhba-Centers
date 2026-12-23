"use client";

/* =====================================================================
   ALNOKHBA CLASSIC — التصميم العام «ورق وكحلي» الفاتح البسيط
   =====================================================================
   قرار صاحب الموقع: رجوع الكلاسيكي أساسًا للتصميم العام — تحويل كامل فاتح
   بسيط (ورق + كحلي البراند + حدود شعرية، صفر نيون/شبكة/زجاج). المداري الداكن
   بقي خيارًا مع ثيمات الألوان (أصفر/زمردي/أبيض). الكلاسيكي والأبيض بيرفعوا
   الوضع الفاتح، والباقي داكن. نفس الدالة بتطبع كل حاجة (mode + colorScheme
   + meta theme-color) فمفيش إنفصام بين السكربت الأولي والترطيب.
/* ===================================================================== */

/** ثيمات الألوان المتاحة — لازم تطابق UI_THEMES في src/lib/ui-theme.ts */
export const UI_COLOR_THEMES = ["classic", "orbit", "yellow", "emerald", "white"] as const;
export type UiColorTheme = (typeof UI_COLOR_THEMES)[number];

/** لون شريط المتصفح/status bar لكل ثيم — نفس قيم UI_THEME_META سيرفر سايد */
const COLOR_META: Record<UiColorTheme, string> = {
  classic: "#f5f6f8",
  orbit: "#060a13",
  yellow: "#0e0b05",
  emerald: "#04120e",
  white: "#f4f6fb",
};

export function normalizeUiColorTheme(v: string | null | undefined): UiColorTheme {
  return (UI_COLOR_THEMES as readonly string[]).includes(v ?? "") ? (v as UiColorTheme) : "classic";
}

/** اختيار المستخدم المحفوظ للوضع (فاتح/داكن) — هو الفيصل لو موجود.
 *  قبل إصلاح الدارك (2026-12): applySkinTheme كان بيكتب data-mode من نوع الثيم بس
 *  وبيتجاهل التخزين المحلي — فكل تحميل صفحة بيرجّع الكلاسيكي لفاتح قسرًا والدارك «بايظ».
 *  دلوقتي: الاختيار الصريح للمستخدم بيكسب، ولو مفيش اختيار نرجع لطبيعة الثيم. */
function savedNkMode(): "light" | "dark" | null {
  try {
    const m = localStorage.getItem("nk-mode");
    return m === "light" || m === "dark" ? m : null;
  } catch { /* متصفح بلا تخزين */ return null; }
}

/** طباعة ثيم اللون على <html> — idempotent وبتشتغل قبل وبعد الترطيب */
export function applyUiColorTheme(theme: UiColorTheme): void {
  if (typeof document === "undefined") return;
  const t = normalizeUiColorTheme(theme);
  const root = document.documentElement;
  const themeDefaultLight = t === "white" || t === "classic";
  const light = savedNkMode() ? savedNkMode() === "light" : themeDefaultLight;
  root.setAttribute("data-theme", t === "classic" ? "classic" : "orbit");
  root.setAttribute("data-color", t);
  root.setAttribute("data-mode", light ? "light" : "dark");
  root.style.colorScheme = light ? "light" : "dark";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", light ? COLOR_META[t] : "#0d131f");
}

/** تفعيل الوضع حسب ثيم اللون الحالي — الكلاسيكي فاتح بطبيعته، المداري داكن */
export function applySkinTheme(): void {
  if (typeof document === "undefined") return;
  applyUiColorTheme(normalizeUiColorTheme(document.documentElement.getAttribute("data-color")));
}
