"use client";

/* =====================================================================
   ALNOKHBA VOYAGE — «رحلة اليوم التعليمية»
   أنيميشن Moorly (Voyage) بمقاس تعليمي: كبسولة طالب بتشرع على مسار
   مداري مغلق بين ٤ محطات (حضور → حصص → تحصيل → تقدّم) وبتلفّ دورة كاملة.

   نفس تقنية المرجع بالظبط، بدون أي مكتبة جديدة:
   ─ path.getPointAtLength() لتحريك الكبسولة على المسار
   ─ Math.atan2() لميلان الكبسولة مع انحناء المسار (بسقف ميلان ±16°)
   ─ easing power2.inOut مُعاد بناؤه رياضيًا (easeInOutQuad) على rAF
   ─ دورة طور: توقّف عند المحطة ١.٨ث → انطلاق ١.٣ث → المحطة التالية
     (نفس «how long the route stage sits: 1.3s» من المرجع بمزاج أهدأ)

   ضمانات المواصفة:
   ─ صفر تبعيات جديدة (rAF خالص) — مش هيأثر على سرعة المسح أو الحضور
   ─ prefers-reduced-motion: الحركة بتفضل واقفة (حالة ساكنة أنيقة)
   ─ التبويب المخفي بيوقف الحركة أوتوماتيك (توفير بطارية)
   ─ الألوان كلها من توكنز Nova → بتتحول لوحدها لهوية Orbit
   ─ الكلاسيكي مش بيشوف المكوّن ده أصلًا (بيترندر جوه NovaDashboard فقط)
   ===================================================================== */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ScanLine, CalendarClock, Wallet, TrendingUp, GraduationCap, Pause, Play,
} from "lucide-react";

/* ─── هندسة المسار (viewBox 640×190) — محطات من اليمين لليسار (RTL) ─── */
const VIEW_W = 640;
const VIEW_H = 190;

type Station = {
  key: string;
  label: string;
  x: number;
  y: number;
  Icon: typeof ScanLine;
};

const STATIONS: Station[] = [
  { key: "attendance", label: "حضور", x: 556, y: 96, Icon: ScanLine },
  { key: "sessions", label: "حصص", x: 400, y: 54, Icon: CalendarClock },
  { key: "payments", label: "تحصيل", x: 248, y: 118, Icon: Wallet },
  { key: "progress", label: "تقدّم", x: 86, y: 62, Icon: TrendingUp },
];

/* المسار المغلق — حلقة مدارية بتمر على المحطات الأربعة وترجع للبداية */
const ROUTE_D = [
  "M 556 96",
  "C 506 60, 452 42, 400 54",
  "C 350 65, 300 112, 248 118",
  "C 198 124, 138 84, 86 62",
  "C 40 43, 6 96, 40 128",
  "C 92 178, 300 190, 428 158",
  "C 500 140, 590 136, 556 96",
  "Z",
].join(" ");

/* التوقيتات — نفس مزاج المرجع (dwell 1.3s → travel) بمدّ تعليمي مريح */
const DWELL_MS = 1800;
const TRAVEL_MS = 1300;
const TILT_MAX = 16; //deg — سقف ميلان الكبسولة (الأيقونة بتفضل مقروءة)

/* power2.inOut (GSAP) = easeInOutQuad — نفس المنحنى بدون مكتبة */
const easeInOutQuad = (t: number): number =>
  t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

export function Voyage() {
  const routeRef = useRef<SVGPathElement | null>(null);
  const podRef = useRef<HTMLDivElement | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);
  const trailRef = useRef<SVGPathElement | null>(null);

  /* حالة الحلقة — كلها refs عشان الصفر re-render في كل فريم */
  const run = useRef({
    dists: [0, 0.25, 0.5, 0.75] as number[], // أطوال المحطات ككسور من المسار
    total: 1,
    p: 0,                 // الموضع الحالي 0..1 على المسار
    station: 0,           // المحطة الحالية
    travelTarget: 0,      // محطة الوصول للرحلة الجارية
    mode: "dwell" as "dwell" | "travel",
    elapsed: 0,           // مُراكم أثناء التشغيل فقط
    last: 0,
    travelFrom: 0,
    travelTo: 0,
    raf: 0,
    paused: false,
    hidden: false,
    reduced: false,
    ready: false,
  });

  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);

  /* ── رسم الكبسولة والذيل عند موضع p ── */
  const paint = useCallback((p: number) => {
    const path = routeRef.current;
    const pod = podRef.current;
    const glow = glowRef.current;
    const trail = trailRef.current;
    const st = run.current;
    if (!path || !pod || !glow || !trail || !st.ready) return;

    const total = st.total;
    const L = p * total;
    const pt = path.getPointAtLength(L);
    const pt2 = path.getPointAtLength((L + 7) % total);
    const angle = Math.atan2(pt2.y - pt.y, pt2.x - pt.x);
    const tilt = Math.max(-TILT_MAX, Math.min(TILT_MAX, (angle * 180) / Math.PI));

    pod.style.left = `${(pt.x / VIEW_W) * 100}%`;
    pod.style.top = `${(pt.y / VIEW_H) * 100}%`;
    pod.style.transform = `translate(-50%, -52%) rotate(${tilt.toFixed(2)}deg)`;
    glow.style.left = `${(pt.x / VIEW_W) * 100}%`;
    glow.style.top = `${(pt.y / VIEW_H) * 100}%`;

    /* الذيل المضيء — المسار المقطوع يترسم لحد الكبسولة */
    trail.style.strokeDasharray = `${L.toFixed(1)} ${total.toFixed(1)}`;
  }, []);

  /* ── حلقة rAF: دورة dwell → travel مثل gsap.to(p, {duration, ease, onUpdate}) ──
     tickRef وسيط عشان الدالة تقدر تعيد جدولة نفسها من غير self-reference */
  const tickRef = useRef<(now: number) => void>(() => {});

  const tick = useCallback((now: number) => {
    const st = run.current;
    st.raf = requestAnimationFrame((t) => tickRef.current(t));
    const dt = Math.min(64, now - st.last); // clamp ل-tab switches
    st.last = now;
    if (st.paused || st.hidden || st.reduced || !st.ready) return;
    st.elapsed += dt;

    if (st.mode === "dwell") {
      if (st.elapsed >= DWELL_MS) {
        /* انطلاقة عادية للمحطة التالية — دايمًا لقدام على الحلقة */
        st.mode = "travel";
        st.travelTarget = (st.station + 1) % STATIONS.length;
        st.travelFrom = st.p;
        const to = st.dists[st.travelTarget];
        st.travelTo = to <= st.p + 0.0001 ? to + 1 : to;
        st.elapsed = 0;
      }
    } else {
      const t = Math.min(1, st.elapsed / TRAVEL_MS);
      st.p = st.travelFrom + (st.travelTo - st.travelFrom) * easeInOutQuad(t);
      if (t >= 1) {
        st.p = st.travelTo % 1;
        st.station = st.travelTarget;
        setActive(st.station);
        st.mode = "dwell";
        st.elapsed = 0;
      }
    }
    paint(st.p % 1);
  }, [paint]);

  useEffect(() => { tickRef.current = tick; }, [tick]);

  /* ── القياس الأولي: مواضع المحطات على المسار + بدء الحلقة ── */
  useEffect(() => {
    const st = run.current;
    const path = routeRef.current;
    if (!path) return;

    /* reduced-motion: حالة ساكنة عند أول محطة — بلا rAF خالص */
    try {
      st.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch { /* ignore */ }

    st.total = path.getTotalLength() || 1;

    /* مواضع المحطات = أقرب عينة على المسار لإحداثياتها (مرة واحدة عند التركيب) */
    const SAMPLES = 420;
    let best = new Array(STATIONS.length).fill(0);
    let bestD = new Array(STATIONS.length).fill(Infinity);
    for (let i = 0; i <= SAMPLES; i++) {
      const L = (i / SAMPLES) * st.total;
      const pt = path.getPointAtLength(L);
      for (let s = 0; s < STATIONS.length; s++) {
        const dx = pt.x - STATIONS[s].x;
        const dy = pt.y - STATIONS[s].y;
        const d = dx * dx + dy * dy;
        if (d < bestD[s]) { bestD[s] = d; best[s] = L / st.total; }
      }
    }
    st.dists = best;
    st.ready = true;
    st.p = best[0];
    paint(st.p);

    if (st.reduced) return; // بلا حلقة — ثابت أنيق (الـ ping متقفول من الـ CSS كمان)

    st.last = performance.now();
    st.raf = requestAnimationFrame((t) => tickRef.current(t));

    const onVis = () => { st.hidden = document.hidden; };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(st.raf);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [tick, paint]);

  /* ── قفز لمحطة (زي تابات Moorly) — بيشرق دايمًا لقدام على الحلقة ── */
  const jumpTo = useCallback((idx: number) => {
    const st = run.current;
    if (!st.ready || st.reduced) return;
    setActive(idx);
    st.station = idx;
    st.travelTarget = idx;
    /* انطلاقة ناعمة قصيرة من الموضع الحالي لمحطة الهدف */
    const target = st.dists[idx];
    const delta = target <= st.p ? target + 1 - st.p : target - st.p;
    if (delta < 0.001) { st.p = target; paint(st.p); st.mode = "dwell"; st.elapsed = 0; return; }
    st.mode = "travel";
    st.travelFrom = st.p;
    st.travelTo = st.p + delta;
    st.elapsed = 0;
  }, [paint]);

  const togglePause = useCallback(() => {
    const st = run.current;
    st.paused = !st.paused;
    setPaused(st.paused);
  }, []);

  return (
    <div className="nv-voyage" role="group" aria-label="رحلة اليوم التعليمية — خريطة مدارية لمراحل العمل">
      {/* شريط العنوان: شِيب المرحلة + زرار الإيقاف (زي Pause بتاع المرجع) */}
      <div className="nv-voyage-top">
        <span className="nv-voyage-chip">
          <GraduationCap className="w-3.5 h-3.5" aria-hidden />
          رحلة اليوم — {STATIONS[active].label}
        </span>
        <button
          type="button"
          onClick={togglePause}
          className="nv-voyage-pause"
          aria-label={paused ? "تشغيل حركة الرحلة" : "إيقاف حركة الرحلة مؤقتًا"}
          aria-pressed={paused}
        >
          {paused ? <Play className="w-3.5 h-3.5" aria-hidden /> : <Pause className="w-3.5 h-3.5" aria-hidden />}
        </button>
      </div>

      {/* المسرح — المسار تحت والكبسولة والمحطات فوق (HTML overlay دقيق) */}
      <div className="nv-voyage-stage">
        <svg
          className="nv-voyage-svg"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          fill="none"
          aria-hidden="true"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="nv-voyage-grad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="var(--nv-sage)" stopOpacity="0.15" />
              <stop offset="0.55" stopColor="var(--nv-sage)" stopOpacity="0.95" />
              <stop offset="1" stopColor="var(--nv-navy-mid)" stopOpacity="1" />
            </linearGradient>
          </defs>

          {/* المسار الكامل — منقّط خافت (زي route بتاع Moorly) */}
          <path ref={routeRef} d={ROUTE_D} className="nv-voyage-route" />

          {/* الذيل المضيء — بيتحكم فيه بالطول كل فريم (stroke-dasharray) */}
          <path d={ROUTE_D} className="nv-voyage-trail" ref={trailRef} />
        </svg>

        {/* وهج رأس الكبسولة — ping زيه زي المرجع (الـ CSS بيقفه في reduced-motion) */}
        <div ref={glowRef} className={`nv-voyage-glow ${paused ? "" : "nv-voyage-glow-live"}`} aria-hidden />

        {/* الكبسولة — كبسولة طالب بميلان محدود مع الانحناء */}
        <div ref={podRef} className="nv-voyage-pod" aria-hidden>
          <GraduationCap className="w-4 h-4" />
        </div>

        {/* المحطات — أزرار حقيقية (لوحة مفاتيح + قارئ شاشة) */}
        {STATIONS.map((s, i) => (
          <button
            key={s.key}
            type="button"
            onClick={() => jumpTo(i)}
            className={`nv-voyage-stop ${i === active ? "is-active" : ""}`}
            style={{ left: `${(s.x / VIEW_W) * 100}%`, top: `${(s.y / VIEW_H) * 100}%` }}
            aria-label={`الانتقال لمحطة ${s.label}`}
            aria-current={i === active ? "true" : undefined}
          >
            <span className="nv-voyage-stop-ring" aria-hidden>
              <s.Icon className="w-3.5 h-3.5" />
            </span>
            <span className="nv-voyage-stop-label">{s.label}</span>
          </button>
        ))}

        {/* الطور الحالي — للقارئات فقط (المشاهدين شايفين الشِيب فوق) */}
        <span className="sr-only" aria-live="polite">
          {`الرحلة عند محطة ${STATIONS[active].label}${paused ? " — الحركة موقوفة" : ""}`}
        </span>
      </div>
    </div>
  );
}
