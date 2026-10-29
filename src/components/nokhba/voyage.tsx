"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Voyage — رحلة فلسفة التشغيل (قسم «٤ مراحل» في الـ landing):
 * مسار متعرج SVG من اليمين (البيانات) للشمال (الإجراء) — مطابق لاتجاه القراءة RTL —
 * و«مسبار» نيون بيمشي عليه بيتوقف عند كل محطة، والجزء المقطوع من المسار بينوّر.
 * القياسات بتحصل بالـ DOM الحقيقي: getPointAtLength بيحدد المحطات والمسبار على الكيرف نفسه
 * فالمحطات ملتزمة بالمسار في أي عرض شاشة (من غير hardcode إحداثيات).
 * التوقيت: مشوار 1.5s بتخفيف cubic-in-out (نفس إحساس GSAP power2.inOut) + توقف 850ms
 * عند كل محطة، ودورة كاملة بتشتغل بـ rAF واحد — بتقف لما التاب مخفي أو القسم بره الشاشة
 * (IntersectionObserver + visibilitychange) وبتكمل من نفس الطور لما ترجع.
 * prefers-reduced-motion → الحالة النهائية ثابتة (المسبار عند «الإجراء» والمسار منوّر كله) من غير أي حركة.
 * مفيش مكتبة أنيميشن — كل ده rAF + DOM attrs، وحجمه بلاش تقريبًا.
 */

const VW = 1200;
const VH = 150;
/** المحطات الأربعة — نفس مراحل FLOW في القسم */
const STOPS = ["البيانات", "العمليات", "الذكاء", "الإجراء"] as const;
const LEG_MS = 1500;
const PAUSE_MS = 850;
const CYCLE_MS = STOPS.length * (LEG_MS + PAUSE_MS) - PAUSE_MS; // 3 مشاوير + 4 وقفات شبه متساوية
/** المسار: يبدأ يمين (1150) وينتهي شمال (52) بموجات هادية — RTL: البداية يمين */
const D = "M 1150 96 C 1050 30, 980 30, 896 76 C 820 118, 750 118, 664 78 C 586 42, 520 42, 438 84 C 364 122, 300 120, 218 86 C 150 58, 100 58, 52 70";
const EASE = "text-[color:var(--c-primary)] border-[color:var(--c-primary)]/45 shadow-sm";

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** الطور الزمني → طول على المسار: مشوار ميسّد بين كل محطتين + وقفة عند المحطة */
function phaseToLen(t: number, total: number): number {
  const seg = LEG_MS + PAUSE_MS;
  const legs = STOPS.length - 1;
  const i = Math.min(legs - 1, Math.floor(t / seg));
  const local = t - i * seg;
  const p = local < LEG_MS ? easeInOutCubic(local / LEG_MS) : 1;
  return ((i + p) / legs) * total;
}

export function Voyage() {
  const pathRef = useRef<SVGPathElement>(null);
  const progRef = useRef<SVGPathElement>(null);
  const dotRef = useRef<SVGGElement>(null);
  const tailRef = useRef<SVGCircleElement>(null);
  const stopRefs = useRef<(SVGCircleElement | null)[]>([]);
  const labelRefs = useRef<(HTMLSpanElement | null)[]>([]);
  // تقدير أولي قبل القياس (توزيع متساوي) — عشان SSR والـ hydration يبقوا معقولين
  const [labels, setLabels] = useState(() =>
    STOPS.map((_, i) => ({
      x: 93 - (i * 86) / (STOPS.length - 1),
      y: 62,
    })),
  );

  useEffect(() => {
    const path = pathRef.current;
    const prog = progRef.current;
    const dot = dotRef.current;
    const tail = tailRef.current;
    if (!path || !prog || !dot || !tail) return;

    const total = path.getTotalLength();
    const stopPts = STOPS.map((_, i) => path.getPointAtLength((total * i) / (STOPS.length - 1)));

    // المحطات تتزوق على الكيرف بالظبط + اللابلز تتحط بنِسب مئوية (بتتوسّع مع العرض)
    stopRefs.current.forEach((c, i) => {
      c?.setAttribute("cx", stopPts[i].x.toFixed(1));
      c?.setAttribute("cy", stopPts[i].y.toFixed(1));
    });
    setLabels(
      stopPts.map((p) => ({
        x: Math.min(93, Math.max(7, (p.x / VW) * 100)),
        y: Math.min(80, (p.y / VH) * 100),
      })),
    );

    // تقدّم الإضاءة: dasharray = طول المسار الكامل، dashoffset بيتحكم في الجزء المضيء
    prog.style.strokeDasharray = `${total}`;
    prog.style.strokeDashoffset = `${total}`;

    const reduced = typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    /** تثبيت المسبار + الذيل + الجزء المضيء عند طول معين، وإبراز لابل المحطة الحالية */
    const place = (len: number) => {
      const pt = path.getPointAtLength(len);
      dot.setAttribute("transform", `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)})`);
      const back = path.getPointAtLength(Math.max(0, len - 18));
      tail.setAttribute("cx", back.x.toFixed(1));
      tail.setAttribute("cy", back.y.toFixed(1));
      prog.style.strokeDashoffset = `${Math.max(0, total - len)}`;
      const active = Math.round((len / total) * (STOPS.length - 1));
      labelRefs.current.forEach((el, i) => {
        if (!el) return;
        if (i === active) el.classList.add(...EASE.split(" "));
        else el.classList.remove(...EASE.split(" "));
      });
    };

    if (reduced) {
      // الحالة النهائية ثابتة — الوصل للإجراء والمسار كله منوّر
      place(total);
      dot.setAttribute("opacity", "1");
      return;
    }

    let raf = 0;
    let visible = document.visibilityState !== "hidden";
    let inView = false;
    let t0 = 0;
    let phase = 0; // الطور المحفوظ — الاستكمال بيبدأ من مكانه مش من الأول

    const tick = (now: number) => {
      raf = 0;
      if (!visible || !inView) return;
      const t = (now - t0) % CYCLE_MS;
      phase = t;
      place(phaseToLen(t, total));
      // شفقة دخول/خروج ناعمة عند لف الدورة عشان القفزة للمحطة الأولى متبانش قطع
      const fade = Math.min(1, t / 350, (CYCLE_MS - t) / 350);
      dot.setAttribute("opacity", (0.15 + 0.85 * fade).toFixed(2));
      tail.setAttribute("opacity", (0.55 * fade).toFixed(2));
      raf = requestAnimationFrame(tick);
    };
    const sync = () => {
      const should = visible && inView;
      if (should && !raf) {
        t0 = performance.now() - phase;
        raf = requestAnimationFrame(tick);
      } else if (!should && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const onVis = () => { visible = document.visibilityState !== "hidden"; sync(); };
    const io = new IntersectionObserver(
      (entries) => { inView = entries.some((e) => e.isIntersecting); sync(); },
      { threshold: 0.15 },
    );
    io.observe(path.closest("section") ?? path);
    document.addEventListener("visibilitychange", onVis);
    sync();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return (
    <div className="relative w-full mt-2 mb-8 md:mb-4" aria-hidden="true">
      <svg viewBox={`0 0 ${VW} ${VH}`} className="block w-full h-auto" fill="none">
        {/* المسار الأساسي: متقطع وخافت — الرحلة كاملة */}
        <path ref={pathRef} d={D} stroke="var(--c-primary)" strokeOpacity="0.22" strokeWidth="2" strokeDasharray="3 8" strokeLinecap="round" />
        {/* الجزء المقطوع: منوّر — بيتبع المسبار */}
        <path ref={progRef} d={D} stroke="var(--c-primary)" strokeWidth="2.5" strokeLinecap="round" style={{ strokeDasharray: "0 4000", strokeDashoffset: 4000 }} />
        {/* المحطات — إحداثياتها بتتحط بالقياس الفعلي بعد الماونت */}
        {STOPS.map((s, i) => (
          <circle key={s} ref={(el) => { stopRefs.current[i] = el; }} cx={-20} cy={-20} r="5"
            fill="var(--background)" stroke="var(--c-primary)" strokeWidth="2" opacity="0.75" />
        ))}
        {/* ذيل المسبار + المسبار */}
        <circle ref={tailRef} cx={-20} cy={-20} r="2.5" fill="var(--c-primary)" opacity="0" />
        <g ref={dotRef} opacity="0">
          <circle r="11" fill="var(--c-primary)" opacity="0.18" />
          <circle r="5.5" fill="var(--c-primary)" />
        </g>
      </svg>
      {/* لابلز المحطات — HTML فوق الـ SVG بنِسب مئوية، معلنة للديكور بس */}
      {labels.map((p, i) => (
        <span key={STOPS[i]}
          ref={(el) => { labelRefs.current[i] = el; }}
          className="absolute -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-background/90 backdrop-blur px-2.5 py-0.5 text-[10px] md:text-xs font-extrabold text-muted-foreground transition-colors duration-300"
          style={{ left: `${p.x}%`, top: `calc(${p.y}% + 9px)` }}>
          {STOPS[i]}
        </span>
      ))}
    </div>
  );
}
