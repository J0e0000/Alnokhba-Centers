"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { confettiBurst, confettiRain } from "./confetti";
import { playFanfare } from "./fanfare";
import { readExtras } from "./flags";

/* ============================================================
   لمسات النخبة (NK+ delight) — طبقة عالمية بتتنصّب مرة واحدة
   - أي مكان في السيستم يقدر يستدعي celebrate() في لحظة نجاح كبيرة
   - إيستر إيغ (طريقتين):
     ١) كيبورد: اكتب «النخبة» (أو nokhba) بسرعة في أي مكان فاضي
        (خارج حقول الإدخال) → مطر كونفيتي + رسالة
     ٢) موبايل/تابلت: دوس على لوجو السنتر فوق (العنصر اللي عليه
        data-nk-secret) ٥ دسات في أقل من ٢.٥ ثانية → نفس الاحتفال
   لطيفة للموظفين ومفيش أي تأثير وظيفي.
============================================================ */

export type CelebrateDetail = { /** مطر بدل انفجار */ rain?: boolean; /** نقطة الانفجار */ x?: number; y?: number };

export const NK_CELEBRATE_EVENT = "nk-celebrate";

/** استدعِ دي في أي لحظة نجاح تستاهل احتفال — بتحترم قفل delight */
export function celebrate(detail: CelebrateDetail = {}) {
  try {
    if (typeof window === "undefined" || !readExtras().delight) return;
    window.dispatchEvent(new CustomEvent<CelebrateDetail>(NK_CELEBRATE_EVENT, { detail }));
  } catch { /* إضافي — مايكسرش حاجة */ }
}

/** الإشعار الموحد للإيستر إيغ — كونفيتي + نغمة + توست */
function fireEasterEgg() {
  confettiRain(2200);
  playFanfare();
  toast("🔥 إنت النخبة!", { description: "لقيت الإيستر إيغ السري — عقبال ما سنترك كله يبقى نجم" });
}

/** إيستر إيغ: بافر آخر حروف مكتوبة — «النخبة» أو «nokhba» */
function useEasterEgg(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    let buffer = "";
    let lastFire = 0;
    const TARGETS = ["النخبة", "nokhba"];
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // مايتفعلش جوه حقول إدخال — المستخدم ممكن بيكتب اسم طالب اسمه قريب
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key.length !== 1) return;
      buffer = (buffer + e.key.toLowerCase()).slice(-16);
      for (const t of TARGETS) {
        if (buffer.endsWith(t)) {
          const now = Date.now();
          if (now - lastFire < 30_000) { buffer = ""; return; }
          lastFire = now;
          buffer = "";
          fireEasterEgg();
          break;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/** إيستر إيغ الموبايل: ٥ دسات على العنصر اللي عليه data-nk-secret (اللوجو) في أقل من ٢.٥ ثانية */
function useSecretTaps(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    let taps = 0;
    let windowUntil = 0;
    let lastFire = 0;
    const onClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el || !el.closest("[data-nk-secret]")) return;
      const now = Date.now();
      if (now > windowUntil) taps = 0;
      taps += 1;
      windowUntil = now + 2_500;
      if (taps >= 5) {
        taps = 0;
        if (now - lastFire < 30_000) return;
        lastFire = now;
        fireEasterEgg();
      }
    };
    window.addEventListener("click", onClick);
    return () => window.removeEventListener("click", onClick);
  }, [enabled]);
}

/** الوِيدجت العالمي — بيتنصّب مرة واحدة في جذر التطبيق */
export function DelightLayer() {
  const enabled = useEasterEggEnabled();
  useEasterEgg(enabled);
  useSecretTaps(enabled);

  useEffect(() => {
    if (!enabled) return;
    const onCelebrate = (e: Event) => {
      const d = (e as CustomEvent<CelebrateDetail>).detail ?? {};
      if (d.rain) confettiRain(1800);
      else confettiBurst({ x: d.x, y: d.y });
      playFanfare();
    };
    window.addEventListener(NK_CELEBRATE_EVENT, onCelebrate);
    return () => window.removeEventListener(NK_CELEBRATE_EVENT, onCelebrate);
  }, [enabled]);

  return null;
}

function useEasterEggEnabled(): boolean {
  // قراءة بعد التركيب — نفس نمط flags (مفيش hydration mismatch)
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(readExtras().delight), 0);
    return () => clearTimeout(t);
  }, []);
  return on;
}
