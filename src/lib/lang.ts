"use client";

/* ============================================================
   طبقة اللغة (2026-11-30) — عربي/إنجليزي
   - t(عربي, english): السلسلة في مكانها — مفيش مفاتيح مفقودة
   - المخزن: localStorage nk-lang (لكل جهاز) + مزامنة مع /api/preferences
   - التطبيق: lang/dir على html قبل أول رسم (سكربت layout) وبعد التبديل
   - القاعدة: نصوص المستخدم المكتوبة (أسماء، ملاحظات) ما بتترجمش أبدًا
============================================================ */

import { useSyncExternalStore } from "react";

export type Lang = "ar" | "en";
const LS_KEY = "nk-lang";
const EVENT = "nk-lang-change";

let current: Lang = "ar";

function readStored(): Lang {
  try {
    const v = localStorage.getItem(LS_KEY);
    return v === "en" ? "en" : "ar";
  } catch { return "ar"; }
}

/* تطبّق اللغة على html: الاتجاه قبل أول رسم وبعد كل تبديل */
export function applyLangDom(lang: Lang) {
  try {
    const d = document.documentElement;
    d.setAttribute("lang", lang);
    d.setAttribute("dir", lang === "en" ? "ltr" : "rtl");
  } catch { /* ignore */ }
}

export function getLang(): Lang { return current; }

export function setLang(lang: Lang, opts?: { persistServer?: boolean }) {
  current = lang;
  try { localStorage.setItem(LS_KEY, lang); } catch { /* ignore */ }
  applyLangDom(lang);
  try { window.dispatchEvent(new CustomEvent(EVENT, { detail: { lang } })); } catch { /* ignore */ }
  if (opts?.persistServer) {
    // مزامنة مع تفضيلات الحساب (فشلها صامت — الجهاز هو المصدر الفوري)
    void fetch("/api/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ language: lang }),
    }).catch(() => {});
  }
}

/* تهيئة من المخزن — بتتندّى من كل جذر عميل مرة واحدة */
export function initLang() {
  const stored = readStored();
  const changed = stored !== current;
  current = stored;
  applyLangDom(current);
  if (changed) {
    try { window.dispatchEvent(new CustomEvent(EVENT, { detail: { lang: current } })); } catch { /* ignore */ }
  }
  return current;
}

const listeners = new Set<() => void>();
try { window.addEventListener(EVENT, () => listeners.forEach((l) => l())); } catch { /* SSR */ }
function subscribe(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); }

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, () => current, () => "ar" as Lang);
}

/** السلسلة في مكانها: t("الطلاب", "Students") */
export function t(ar: string, en: string): string {
  return current === "en" ? en : ar;
}

/** أرقام وأوقات — 12h ص/م بالعربي، 12h AM/PM بالإنجليزي (نفس الصيغة المدة) */
export function tMeridiem(h: number): string {
  return current === "en" ? (h >= 12 ? "PM" : "AM") : (h >= 12 ? "م" : "ص");
}
