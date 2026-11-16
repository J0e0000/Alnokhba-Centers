"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarDays, MoonStar, Lightbulb, Clock3 } from "lucide-react";

/* ============================================================
   🕌 يومية النخبة (NK+ dailyBrief) — شريط رفيع تحت الترحيب
   - التاريخ الميلادي + الهجري (تقويم أم القرى)
   - حكمة اليوم (تتغير كل يوم، ثابتة لكل الجهازات في نفس اليوم)
   - مواقيت الصلاة القادمة: AlAdhan API مجاني بدون مفتاح، كاش يوم
     على الجهاز، ولو فشل بيوصل بقاله واختفى بصمت (مفيش ضجيج)
   - عدّاد لأقرب حصة (اختياري من بيانات /api/today)
============================================================ */

const QUOTES = [
  "التعليم مش ملء دلو… إنه إشعال شمعة.",
  "الطالب اللي بيسأل بيتعلم مرتين: مرة من الإجابة ومرة من السؤال.",
  "الانتظام أحسن من الحماس المؤقت — الحضور أول خطوة التفوق.",
  "كل حصة حضرها الطالب هي لبنة في بيت مستقبله.",
  "المعلم بيبني ناس… والناس بتبني أمصار.",
  "النجاح مجموع مجهودات صغيرة بتتكرر كل يوم.",
  "أحسن استثمار: وقتك في التعلم.",
  "العلوم بتنسى بسرعة، أما عادة الانتظام فبتبقى معاه العمر كله.",
  "خلّي كل يوم في السنتر أحسن من اللي قبله بشيء صغير.",
  "القراءة هواية صغيرة بنتيجة كبير — عاشش يومك بصفحة.",
  "الفارق بين القوي والضعيف مش الذكاء… الانتظام والاستمرار.",
  "امرح الطالب بالمسؤولية يكبر فيه الاعتماد على النفس.",
  "الامتحان مش نهاية الدنيا، هو بس محطة قياس لمشوار جميل.",
  "من جدّ وجد، ومن زرع حصد.",
  "الأساتذة اللي بتحبهم أصواتهم — خلي صوتك تشجيع مش توبيخ.",
  "رسالة لأولياء الأمور: متابعتكم اليوم بتوفر عليهم كتير بكرة.",
  "التنظيم مش وقت إضافي… التنظيم هو الوقت اللي بترجعه لنفسك.",
  "خلي الهدف واضح للطالب: ليه بذاكر؟ إحنا بنذاكر عشان نفهم مش عشان ننجح بس.",
];

const PRAYER_NAMES: Record<string, string> = {
  Fajr: "الفجر", Dhuhr: "الظهر", Asr: "العصر", Maghrib: "المغرب", Isha: "العشاء",
  Sunrise: "الشروق", Sunset: "الغروب",
};
const PRAYER_ORDER = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Sunset", "Maghrib", "Isha"];

type Timings = Record<string, string>;

function todayKeyCairo(): string {
  // مفتاح يوم القاهرة عشان كاش المواقيت يتغير منتصف الليل بتوقيت مصر
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  } catch { return new Date().toISOString().slice(0, 10); }
}

function gregorianAr(): string {
  try {
    return new Intl.DateTimeFormat("ar-EG", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  } catch { return todayKeyCairo(); }
}

function hijriAr(): string | null {
  try {
    return new Intl.DateTimeFormat("ar-EG-u-ca-islamic-umalqura", { day: "numeric", month: "long", year: "numeric" }).format(new Date());
  } catch { return null; }
}

function hmToMinutes(hm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** الوقت الحالي بدقايق بتوقيت القاهرة (بدون ثواني) */
function cairoNowMinutes(): number | null {
  try {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
    return hmToMinutes(f.format(new Date()));
  } catch { return null; }
}

function nextPrayer(t: Timings): { key: string; name: string; hm: string; inMin: number } | null {
  const now = cairoNowMinutes();
  if (now == null) return null;
  const candidates = PRAYER_ORDER
    .filter((k) => t[k] && PRAYER_NAMES[k])
    .map((k) => ({ key: k, name: PRAYER_NAMES[k], min: hmToMinutes(t[k]) ?? -1, hm: t[k].slice(0, 5) }))
    .filter((x) => x.min >= 0);
  const next = candidates.find((c) => c.min > now);
  if (next) return { key: next.key, name: next.name, hm: next.hm, inMin: next.min - now };
  // بعد العشاء → الفجر بكرة (تقريبًا أول صلاة + 24 ساعة)
  const fajr = candidates.find((c) => c.key === "Fajr");
  if (fajr) return { key: "Fajr", name: "الفجر", hm: fajr.hm, inMin: 24 * 60 - now + fajr.min };
  return null;
}

function relTime(min: number): string {
  if (min <= 0) return "دلوقتي";
  if (min < 60) return `بعد ${min} دقيقة`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `بعد ${h} س و${m} د` : `بعد ${h} ساعة`;
}

/** تنسيق "14:30" إلى 12 ساعة بالعربي */
function fmt12(hm: string): string {
  const min = hmToMinutes(hm);
  if (min == null) return hm;
  const h24 = Math.floor(min / 60), m = min % 60;
  const period = h24 < 12 ? "ص" : "م";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function fmt12FromMinutes(min: number): string {
  return fmt12(`${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`);
}

export type NextSessionHint = { subject: string; startTime: string } | null;

export function DailyBrief({ nextSession }: { nextSession?: NextSessionHint }) {
  const [timings, setTimings] = useState<Timings | null>(null);
  const [tick, setTick] = useState(0);
  const dayKey = useMemo(() => todayKeyCairo(), []);
  const quote = useMemo(() => {
    // حكمة ثابتة لكل اليوم — من فهرس اليوم في السنة
    const d = new Date();
    const start = new Date(d.getFullYear(), 0, 0);
    const dayOfYear = Math.floor((d.getTime() - start.getTime()) / 86400000);
    return QUOTES[dayOfYear % QUOTES.length];
  }, []);
  const hijri = useMemo(() => hijriAr(), []);

  // مواقيت الصلاة: كاش يوم على الجهاز → fetch صامت (5 ثواني مهلة) → فشل = اختفاء
  useEffect(() => {
    const cacheKey = `nk_prayer_${dayKey}`;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) { setTimings(JSON.parse(raw) as Timings); return; }
    } catch { /* ignore */ }
    let alive = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    fetch("https://api.aladhan.com/v1/timingsByCity?city=Cairo&country=Egypt&method=5", { signal: ctrl.signal })
      .then((r) => r.ok ? r.json() : null)
      .then((j) => {
        const t = (j?.data?.timings ?? null) as Timings | null;
        if (!alive || !t) return;
        setTimings(t);
        try { localStorage.setItem(cacheKey, JSON.stringify(t)); } catch { /* ignore */ }
      })
      .catch(() => { /* صامت — الشريط يشتغل من غير مواقيت */ })
      .finally(() => clearTimeout(timer));
    return () => { alive = false; ctrl.abort(); clearTimeout(timer); };
  }, [dayKey]);

  // نبض كل دقيقة عشان العدادات
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 60_000);
    return () => clearInterval(t);
  }, []);

  const prayer = timings ? nextPrayer(timings) : null;

  // أقرب حصة: نص مقارن بوقت القاهرة النهاردة (بدون دقائق دقيقة — تكفي دقة الحصة)
  const sessionInMin = useMemoForSession(nextSession ?? null, tick);

  return (
    <div data-tour="daily-brief" className="nk-card rounded-2xl px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] font-bold text-muted-foreground">
      <span className="flex items-center gap-1.5 text-foreground">
        <CalendarDays className="w-4 h-4 nk-brand-text" />
        {gregorianAr()}
      </span>
      {hijri && (
        <span className="flex items-center gap-1.5">
          <MoonStar className="w-4 h-4 nk-brand-text" />
          {hijri} هـ
        </span>
      )}
      {prayer && (
        <span className="flex items-center gap-1.5">
          🕌 الصلاة القادمة: <b className="text-foreground">{prayer.name}</b>
          <span className="nk-num" dir="ltr">{fmt12(prayer.hm)}</span>
          <span className="nk-brand-text font-extrabold">({relTime(prayer.inMin)})</span>
        </span>
      )}
      {sessionInMin != null && nextSession && (
        <span className="flex items-center gap-1.5">
          <Clock3 className="w-4 h-4 nk-brand-text" />
          {nextSession.subject}: <b className="text-foreground nk-num" dir="ltr">{fmt12(nextSession.startTime)}</b>
          {sessionInMin > 0 && <span className="nk-brand-text font-extrabold">({relTime(sessionInMin)})</span>}
        </span>
      )}
      <span className="flex items-center gap-1.5 flex-1 min-w-[220px] basis-full sm:basis-auto">
        <Lightbulb className="w-4 h-4 text-amber-500 shrink-0" />
        <span className="text-foreground/90">{quote}</span>
      </span>
    </div>
  );
}

/** فرق دقايق لأقرب حصة — نص مقارن بسيط HH:MM بتوقيت القاهرة */
function useMemoForSession(next: NextSessionHint, tick: number): number | null {
  return useMemo(() => {
    void tick;
    if (!next?.startTime) return null;
    const now = cairoNowMinutes();
    const target = hmToMinutes(next.startTime);
    if (now == null || target == null) return null;
    return target - now;
  }, [next?.startTime, next?.subject, tick]);
}
