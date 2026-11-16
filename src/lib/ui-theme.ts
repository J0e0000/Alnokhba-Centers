import "server-only";
import { db } from "@/lib/db";
import { isSingleTenantMode } from "@/lib/tenant";

/* ============================================================
   ثيمات ألوان الواجهة — للنسخ المفردة بس (NK_SINGLE_TENANT=1)
   ------------------------------------------------------------
   Orbit هو أساس التصميم الوحيد (هندسة/زجاج/تايبوجرافي) — الثيمات
   هنا بتغيّر عائلة الألوان بس فوق نفس التصميم (data-color على <html>).
   - المنصة الأساسية: ثابتة على المداري — الملف ده بيرجع "orbit" فورًا
     من غير أي لمسة داتابيز (صفر تكلفة، صفر تغيير).
   - نسخة السنتر: مصدر الحقيقة = قاعدة السنتر (Center.uiTheme من
     مبدّل الثيم في الإعدادات)، ولو فاضية → NK_UI_THEME من البيئة،
     ولو مفيش → البنفسجي (الثيم الرئيسي للنسخ — عايلة لوجو تيتشرز).
   - كاش داخلي 60ث زي tenant.ts — التبديل من الإعدادات بيلغى أثره
     مع أول طلب بعد أقل من دقيقة (والعميل بيطبّق فورًا على جهازه).
============================================================ */

export const UI_THEMES = ["orbit", "purple", "yellow", "white", "emerald"] as const;
export type UiTheme = (typeof UI_THEMES)[number];

/** لون status-bar/شريط المتصفح لكل ثيم — نفس قيم الخلفية في globals.css */
export const UI_THEME_META: Record<UiTheme, string> = {
  orbit: "#060a13",
  purple: "#0b0716",
  yellow: "#0e0b05",
  white: "#f4f6fb",
  emerald: "#04120e",
};

const isUiTheme = (v: unknown): v is UiTheme =>
  typeof v === "string" && (UI_THEMES as readonly string[]).includes(v);

let cache: { at: number; theme: UiTheme } | null = null;
const CACHE_MS = 60_000;

/** إبطال الكاش بعد تغيير الثيم من الإعدادات — نفس نمط invalidateTenantCache */
export function invalidateUiThemeCache(): void {
  cache = null;
}

/** الثيم الفعّال للنشر الحالي — آمنة 100%: أي فشل بيرجع للرئيسي */
export async function getActiveUiTheme(): Promise<UiTheme> {
  // المنصة الأساسية: هوية ثابتة — مفيش قراءة داتابيز خالص
  if (!isSingleTenantMode()) return "orbit";
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache.theme;
  // الثيم الرئيسي لنسخ السنترات = البنفسجي (عايلة لوجو تيتشرز)
  let theme: UiTheme = "purple";
  try {
    const center = await db.center.findFirst({
      select: { uiTheme: true },
      orderBy: { createdAt: "asc" },
    });
    // اختيار المدير من الإعدادات (غير المداري) بيتفوق على افتراضي البيئة
    if (isUiTheme(center?.uiTheme) && center.uiTheme !== "orbit") {
      theme = center.uiTheme;
    } else {
      // افتراضي النشر من البيئة (اختياري) — فاضي = المداري
      const envTheme = process.env.NK_UI_THEME;
      if (isUiTheme(envTheme)) theme = envTheme;
    }
  } catch {
    // داتابيز مش متاحة حاليًا → الافتراضي بدل ما نكسر الرندر
    const envTheme = process.env.NK_UI_THEME;
    if (isUiTheme(envTheme)) theme = envTheme;
  }
  cache = { at: now, theme };
  return theme;
}
