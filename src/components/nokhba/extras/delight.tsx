"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { confettiBurst, confettiRain } from "./confetti";
import { playFanfare } from "./fanfare";
import { readExtras } from "./flags";

/* ============================================================
   لمسات النخبة (NK+ delight) — طبقة عالمية بتتنصّب مرة واحدة
   - أي مكان في السيستم يقدر يستدعي celebrate() في لحظة نجاح كبيرة
   - إيستر إيغ: اكتب «النخبة» (أو nk+nokhba بالإنجليزي) بسرعة في أي
     شاشة → مطر كونفيتي + رسالة. لطيفة للموظفين ومفيش أي تأثير وظيفي.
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
          confettiRain(2200);
          playFanfare();
          toast("🔥 إنت النخبة!", { description: "لقيت الإيستر إيغ السري — عقبال ما سنترك كله يبقى نجم" });
          break;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/** الوِيدجت العالمي — بيتنصّب مرة واحدة في جذر التطبيق */
export function DelightLayer() {
  const enabled = useEasterEggEnabled();
  useEasterEgg(enabled);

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
