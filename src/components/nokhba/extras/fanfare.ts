"use client";

/* ============================================================
   نغمة احتفال النخبة — WebAudio بدون ملفات
   - أربيجيو صاعد قصير «مجد» مختلف عن نغمات feedback العادية
   - بيحترم إعدادات الصوت والفوليوم الموجودة (feedback.ts)
============================================================ */

import { readSoundEnabled, readVolume, unlockAudio } from "../feedback";

let ctx: AudioContext | null = null;

function tone(freq: number, startAt: number, duration: number, gain = 0.1, type: OscillatorType = "sine") {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  const vol = gain * readVolume();
  g.gain.setValueAtTime(0.0001, startAt);
  g.gain.exponentialRampToValueAtTime(Math.max(vol, 0.0002), startAt + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  osc.connect(g).connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.02);
}

/** نغمة احتفال قصيرة: C5 → E5 → G5 → C6 (أربيجيو منتصب) */
export function playFanfare() {
  try {
    if (!readSoundEnabled()) return;
    unlockAudio();
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime;
    tone(523.25, t, 0.14, 0.09);
    tone(659.26, t + 0.11, 0.14, 0.09);
    tone(783.99, t + 0.22, 0.16, 0.09);
    tone(1046.5, t + 0.34, 0.26, 0.1);
  } catch { /* الصوت إضافي — مايكسرش حاجة */ }
}
