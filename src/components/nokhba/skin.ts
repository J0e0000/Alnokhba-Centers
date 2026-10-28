"use client";

import { useSyncExternalStore } from "react";

/* =====================================================================
   ALNOKHBA SKINS — نظام التبديل بين التصميمات
   ─ nova: الهوية التنفيذية (كحلي #182436 + مريمي #A8C8B4)
   ─ orbit: الثيم المستقبلي «مركز القيادة المداري» — فضاء داكن + نيون
     سماوي/بنفسجي + زجاجية. بيستخدم نفس شل وداشبورد Nova بالظبط
     (صفر تكرار منطق) — الهوية كلها CSS على نطاق body[data-skin="orbit"].
   ─ classic: التصميم الأصلي بالكامل — محفوظ زي ما هو بدون أي تغيير
   الحالة على <body data-skin="..."> عشان CSS النطاق يشتغل فورًا،
   وبتتحفظ في localStorage («nk-skin») وبتتطبق قبل أول رسم في layout.tsx.
   ===================================================================== */

export type Skin = "nova" | "orbit" | "classic";

const SKIN_KEY = "nk-skin";
const SKIN_EVENT = "nk-skin-changed";

const listeners = new Set<() => void>();

function readDom(): Skin {
  if (typeof document === "undefined") return "nova";
  const v = document.body?.getAttribute("data-skin");
  return v === "classic" || v === "orbit" ? v : "nova";
}

/** قراءة التفضيل المحفوظ (بدون DOM) — للتطبيق قبل الترطيب */
export function storedSkin(): Skin {
  if (typeof window === "undefined") return "nova";
  try {
    const v = localStorage.getItem(SKIN_KEY);
    return v === "classic" || v === "orbit" ? v : "nova";
  } catch {
    return "nova";
  }
}

export function getSkin(): Skin {
  return readDom();
}

export function subscribeSkin(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** تبديل التصميم — بيحدّث الـ DOM والحفظ والـ listeners مرة واحدة */
export function setSkin(skin: Skin): void {
  if (typeof document === "undefined") return;
  if (document.body) document.body.setAttribute("data-skin", skin);
  try {
    localStorage.setItem(SKIN_KEY, skin);
  } catch {
    /* ignore */
  }
  for (const cb of listeners) cb();
  try {
    window.dispatchEvent(new CustomEvent(SKIN_EVENT, { detail: { skin } }));
  } catch {
    /* ignore */
  }
}

/** hook — useSyncExternalStore: الترطيب بيستخدم قيمة السيرفر («nova»)
 *  وبعد الترطيب بيزامن قيمة الـ DOM الفعلية بدون hydration error */
export function useSkin(): Skin {
  return useSyncExternalStore(subscribeSkin, getSkin, () => "nova");
}

/** ثيم Orbit تصميم داكن بطبيعته — بنفعّل الوضع الداكن طالما هو شغال،
 *  وعند الخروج منه بيرجع تفضيل المستخدم المحفوظ (فاتح/غامق/النظام).
 *  بنستدعيها من layout effect في app.tsx وسكربت ما قبل الترطيب. */
export function applySkinTheme(skin: Skin): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (skin === "orbit") {
    root.classList.add("dark");
    root.style.colorScheme = "dark";
    return;
  }
  try {
    const t = localStorage.getItem("nk-theme");
    const dark = t === "dark" || (t !== "light" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    root.classList.toggle("dark", dark);
    root.style.colorScheme = dark ? "dark" : "light";
  } catch {
    /* ignore */
  }
}
