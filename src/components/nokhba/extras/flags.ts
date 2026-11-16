"use client";

import { useEffect, useState } from "react";
import { NK_EXTRAS, EXTRAS_KEYS, type ExtrasKey } from "@/config/extras";

/* ============================================================
   أقفال NK+ على مستوى الجهاز (localStorage)
   - الافتراضي دايمًا من src/config/extras.ts (القفل الرئيسي).
   - المستخدم يقدر يوقّف/ يشغّل أي إضافة من الإعدادات ← تفضيلاتي،
     والتغيير فوري على الجهاز ده من غير إعادة نشر.
   - نفس نمط feedback.ts: القراءة بعد أول تيك عشان مفيش hydration mismatch.
============================================================ */

const LS_KEY = "nk_extras_flags_v1";

type Overrides = Partial<Record<ExtrasKey, boolean>>;

function readOverrides(): Overrides {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Overrides;
    const out: Overrides = {};
    for (const k of EXTRAS_KEYS) {
      if (typeof parsed[k] === "boolean") out[k] = parsed[k];
    }
    return out;
  } catch {
    return {};
  }
}

export function readExtras(): Record<ExtrasKey, boolean> {
  const base: Record<ExtrasKey, boolean> = { ...NK_EXTRAS };
  try {
    const ov = readOverrides();
    // القفل الرئيسي (config) أعلى من أي أوفررايد — لو متقفل من الكود يفضل مقفل
    for (const k of EXTRAS_KEYS) {
      if (NK_EXTRAS[k] && typeof ov[k] === "boolean") base[k] = ov[k] as boolean;
    }
  } catch { /* SSR/بدون localStorage — القيم الافتراضية */ }
  return base;
}

function writeOverride(key: ExtrasKey, on: boolean) {
  try {
    const ov = readOverrides();
    ov[key] = on;
    localStorage.setItem(LS_KEY, JSON.stringify(ov));
  } catch { /* ignore */ }
}

/** حالة الإضافات على الجهاز + توقيف/تشغيل فوري */
export function useExtras() {
  const [flags, setFlags] = useState<Record<ExtrasKey, boolean>>({ ...NK_EXTRAS });

  useEffect(() => {
    const t = setTimeout(() => setFlags(readExtras()), 0);
    return () => clearTimeout(t);
  }, []);

  const setExtra = (key: ExtrasKey, on: boolean) => {
    writeOverride(key, on);
    setFlags((f) => ({ ...f, [key]: on }));
  };

  return { flags, setExtra };
}
