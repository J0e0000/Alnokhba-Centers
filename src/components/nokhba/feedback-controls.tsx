"use client";

import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX, Vibrate, VibrateOff, SlidersHorizontal, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useFeedbackSettings } from "./feedback";

/* ============================================================
   FeedbackControls — التحكم في الصوت والاهتزاز ومستوى الصوت
   ------------------------------------------------------------
   كومبوننت واحد مشترك (لوحة الحضور الموحدة + الوضع المتقدم)
   بدل الزراير المكررة: زرار صوت + زرار اهتزاز + منسدل صغير
   فيه سلايدر مستوى الصوت (محفوظ على الجهاز) مع نغمة معاينة.
   حجم اللمس 36px للثانوية — والأولوية للسكان السريع مش للإعدادات.
============================================================ */

export function FeedbackControls({ className }: { className?: string }) {
  const { sound, vibrateOn, volume, toggleSound, toggleVibrate, setVolume, previewVolume } = useFeedbackSettings();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // قفل المنسدل بالضغط بره — والهروب بالكيبورد (وصولية)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div ref={wrapRef} className={cn("relative inline-flex items-center gap-1.5", className)}>
      <button
        type="button"
        onClick={toggleSound}
        title={sound ? "الأصوات شغالة — دوس للإسكات" : "الأصوات مقفولة — دوس للتشغيل"}
        aria-label="تبديل الأصوات"
        aria-pressed={sound}
        className={cn(
          "w-9 h-9 rounded-xl border grid place-items-center transition active:scale-95",
          sound ? "nk-brand-bg-soft nk-brand-text border-transparent" : "bg-card border-border text-muted-foreground",
        )}
      >
        {sound ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 opacity-60" />}
      </button>
      <button
        type="button"
        onClick={toggleVibrate}
        title={vibrateOn ? "الاهتزاز شغال — دوس لإيقافه" : "الاهتزاز مقفول — دوس لتشغيله"}
        aria-label="تبديل الاهتزاز"
        aria-pressed={vibrateOn}
        className={cn(
          "w-9 h-9 rounded-xl border grid place-items-center transition active:scale-95",
          vibrateOn ? "nk-brand-bg-soft nk-brand-text border-transparent" : "bg-card border-border text-muted-foreground",
        )}
      >
        {vibrateOn ? <Vibrate className="w-4 h-4" /> : <VibrateOff className="w-4 h-4 opacity-60" />}
      </button>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="مستوى الصوت"
        aria-label="مستوى الصوت"
        aria-expanded={open}
        className={cn(
          "w-9 h-9 rounded-xl border grid place-items-center transition active:scale-95",
          open ? "nk-brand-bg-soft nk-brand-text border-transparent" : "bg-card border-border text-muted-foreground",
        )}
      >
        <SlidersHorizontal className="w-4 h-4" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="إعدادات الصوت"
          className="absolute z-40 top-[calc(100%+8px)] end-0 w-64 rounded-2xl border border-border bg-card p-3.5 shadow-lg nk-animate-pop"
        >
          <div className="flex items-center justify-between mb-2.5">
            <b className="text-[12.5px] font-extrabold">مستوى الأصوات</b>
            <button type="button" onClick={() => setOpen(false)} aria-label="إغلاق"
              className="rounded-lg p-1 text-muted-foreground hover:text-foreground transition">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center gap-2.5">
            <VolumeX className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <input
              type="range" min={0.1} max={1} step={0.05} value={volume}
              onChange={(e) => setVolume(parseFloat(e.target.value))}
              onPointerUp={previewVolume}
              onKeyUp={previewVolume}
              aria-label="مستوى الصوت — من ١٠٪ لـ ١٠٠٪"
              className="flex-1 accent-[color:var(--c-primary)] h-6 cursor-pointer"
            />
            <Volume2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <b className="nk-num text-[11px] font-extrabold text-muted-foreground w-9 text-center" dir="ltr">
              {Math.round(volume * 100)}%
            </b>
          </div>
          <p className="text-[10.5px] font-bold text-muted-foreground mt-2 mb-0 leading-relaxed">
            الإعدادات محفوظة على الجهاز ده — والأصوات بتفضل هادية ومش بتتكرر لو المسح بسرعة.
          </p>
        </div>
      )}
    </div>
  );
}
