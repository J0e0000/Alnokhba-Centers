"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";

const MIN_SCALE = 1;
const MAX_SCALE = 4;
/** نافذة الدبل تاب/دبل كليك */
const DBL_MS = 300;
/** مسافة السحب-للأسفل اللازمة للإغلاق */
const DISMISS_PX = 120;
/** أقصى حركة تُعتبر "tap" مش سحب */
const TAP_MOVE_PX = 9;

function prefersReduced(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type Pt = { x: number; y: number };

/**
 * عارض صورة ملء الشاشة بزوم كامل (نفس إحساس معارض تطبيقات الموبايل):
 * - دبل تاب/دبل كليك → زوم 2.5x في نقطة اللمس، وتاني يرجع 1x
 * - pinch بإصبعين أو عجلة الماوس → زوم متدرج حوالين مركز اللمس
 * - الصورة مكبّرة + إصبع واحد → pan بحدود مبيخليش الصورة تضيع من الشاشة
 * - الصورة 1x + سحب لتحت → السحب للإغلاق (بنفس إحساس إنستجرام) مع شفافية تتبع الإصبع
 * - tap بره الصورة أو زرار X أو Escape أو الضغط على الخلفية → غلق
 * الحركة كله بيحترم prefers-reduced-motion، وزرار القفل 44px (مساحة لمس كاملة).
 */
export function ImageLightbox({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pct, setPct] = useState(100);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // حالة الزوم/الpan في refs — معالجات الـ pointer بتقرا القيم الحديثة من غير re-render،
  // والـ pct state بس للعرض (نسبة الزوم في شريط التحكم)
  const scale = useRef(1);
  const tx = useRef(0);
  const ty = useRef(0);
  const pointers = useRef(new Map<number, Pt>());
  const pinch = useRef<{ dist: number; scale: number; cx: number; cy: number } | null>(null);
  const tap = useRef<{ last: number; downX: number; downY: number; moved: boolean }>({ last: 0, downX: 0, downY: 0, moved: false });
  const swipe = useRef<{ active: boolean; startY: number; dyRaw: number }>({ active: false, startY: 0, dyRaw: 0 });

  /** تطبيق التحويل الحالي على الصورة (والشفافية على الهيدر/الفوتر أثناء السحب للإغلاق) */
  const paint = useCallback((animate: boolean) => {
    const img = imgRef.current;
    if (!img) return;
    img.style.transition = animate && !prefersReduced()
      ? "transform 240ms cubic-bezier(0.22,1,0.36,1), opacity 200ms ease"
      : "none";
    const raw = swipe.current.dyRaw;
    const dy = swipe.current.active ? (raw > 0 ? raw : raw * 0.12) : 0;
    img.style.transform = `translate(${tx.current}px, ${ty.current + dy}px) scale(${scale.current})`;
    const fade = swipe.current.active ? Math.max(0.4, 1 - Math.abs(raw) / 420) : 1;
    img.style.opacity = String(fade);
    if (headerRef.current) headerRef.current.style.opacity = String(fade);
    if (footerRef.current) footerRef.current.style.opacity = String(fade);
    setPct(Math.round(scale.current * 100));
  }, []);

  /** حدود الـ pan: الصورة المكبّرة مبتخرجش من الشاشة أكتر من حافة المريش */
  const clampPan = useCallback(() => {
    const stage = stageRef.current;
    const img = imgRef.current;
    if (!stage || !img) return;
    const rect = img.getBoundingClientRect();
    const s = scale.current || 1;
    const baseW = rect.width / s;
    const baseH = rect.height / s;
    const maxX = Math.max(0, (baseW * s - stage.clientWidth) / 2);
    const maxY = Math.max(0, (baseH * s - stage.clientHeight) / 2);
    tx.current = Math.min(maxX, Math.max(-maxX, tx.current));
    ty.current = Math.min(maxY, Math.max(-maxY, ty.current));
  }, []);

  /** زوم حوالين نقطة (إحداثيات شاشة) مع تثبيت النقطة اللي تحت الإصبع/المؤشر */
  const zoomAt = useCallback((clientX: number, clientY: number, next: number, animate = true) => {
    const stage = stageRef.current;
    if (!stage) return;
    const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
    const rect = stage.getBoundingClientRect();
    const px = clientX - rect.left - rect.width / 2; // النقطة نسبةً لمركز الصورة (مركز الـ stage)
    const py = clientY - rect.top - rect.height / 2;
    if (s === MIN_SCALE) {
      tx.current = 0; ty.current = 0;
    } else {
      const k = s / (scale.current || 1);
      tx.current = px * (1 - k) + tx.current * k;
      ty.current = py * (1 - k) + ty.current * k;
      clampPan();
    }
    scale.current = s;
    paint(animate);
  }, [clampPan, paint]);

  // ===== Escape + قفل سكرول الصفحة + إدارة الفوكس + إخفاء شل البورتال الثابت =====
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // عناصر الشل الثابتة (ناف البورتال بـ backdrop-filter / زرار المساعدة) ممكن تترسم فوق
    // أي overlay في بعض محركات التكوين — الإخفاء الصريح أضمن في كل المتصفحات
    document.body.classList.add("nk-lightbox-open");
    closeRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      document.body.classList.remove("nk-lightbox-open");
      opener?.focus?.();
    };
  }, [onClose]);

  // ===== عجلة الماوس / pinch اللوح — محتاج listener غير passive عشان preventDefault =====
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, scale.current * Math.exp(-e.deltaY * 0.0016), false);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointers.current.size >= 2) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* غير مدعوم — الشاشة كاملة أصلاً */ }
    tap.current.downX = e.clientX; tap.current.downY = e.clientY; tap.current.moved = false;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = {
        dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        scale: scale.current,
        cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2,
      };
      swipe.current.active = false;
    } else {
      // إصبع واحد والصورة 1x → جاهز للسحب-للإغلاق
      swipe.current = { active: scale.current === 1, startY: e.clientY, dyRaw: 0 };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = pointers.current.get(e.pointerId);
    if (!pt) return;
    if (Math.hypot(e.clientX - tap.current.downX, e.clientY - tap.current.downY) > TAP_MOVE_PX) tap.current.moved = true;
    const dx = e.clientX - pt.x;
    const dy = e.clientY - pt.y;
    pt.x = e.clientX; pt.y = e.clientY;

    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, pinch.current.scale * (dist / pinch.current.dist)));
      // زوم حوالين مركز الإصبعين + pan يتبع حركة المركز
      zoomAt(cx, cy, next, false);
      tx.current += cx - pinch.current.cx;
      ty.current += cy - pinch.current.cy;
      clampPan();
      paint(false);
      pinch.current.cx = cx; pinch.current.cy = cy;
    } else if (pointers.current.size === 1) {
      if (scale.current > 1) {
        tx.current += dx; ty.current += dy;
        clampPan();
        paint(false);
      } else if (swipe.current.active) {
        swipe.current.dyRaw = e.clientY - swipe.current.startY;
        paint(false);
      }
    }
  };

  const endPointer = (e: React.PointerEvent<HTMLDivElement>, isCancel: boolean) => {
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size > 0) return;

    // كل الأصابع رفعت
    if (swipe.current.active && !isCancel && swipe.current.dyRaw > DISMISS_PX) {
      onClose();
      return;
    }
    swipe.current.active = false; swipe.current.dyRaw = 0;
    if (!isCancel && !tap.current.moved) {
      const now = Date.now();
      const isDouble = now - tap.current.last < DBL_MS;
      tap.current.last = isDouble ? 0 : now;
      if (isDouble) {
        // دبل تاب: زوم في نقطة اللمس / رجوع للحجم الأصلي
        zoomAt(e.clientX, e.clientY, scale.current > 1 ? 1 : 2.5);
        return;
      }
      // tap واحد سريع: بره الصورة → إغلاق. على الصورة → مستني الدبل تاب المحتمل
      const r = imgRef.current?.getBoundingClientRect();
      const onImg = !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!onImg) { onClose(); return; }
    }

    if (scale.current === 1) {
      tx.current = 0; ty.current = 0; // رجع للمنتصف (سحب-للإغلاق اتلغى أو tap على الصورة)
    } else {
      clampPan();
    }
    paint(true); // settlement ناعم — paint نفسه بيحترم prefers-reduced-motion
  };

  const stageCenterZoom = (next: number) => {
    const r = stageRef.current?.getBoundingClientRect();
    if (r) zoomAt(r.left + r.width / 2, r.top + r.height / 2, next);
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`عرض الصورة — ${title}`} className="fixed inset-0 z-[200] select-none" dir="rtl">
      <div className="absolute inset-0 bg-black/90" aria-hidden="true" onClick={onClose} />

      {/* الهيدر: العنوان + القفل */}
      <div ref={headerRef} className="absolute inset-x-0 top-0 z-10 flex items-center gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] bg-gradient-to-b from-black/70 to-transparent">
        <p className="flex-1 min-w-0 text-white text-sm font-extrabold truncate m-0">{title}</p>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="قفل عارض الصورة"
          className="h-11 w-11 grid place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 active:scale-95 transition shrink-0 focus-visible:outline-2 focus-visible:outline-white">
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* المسرح: الصورة + كل إيماءات الزوم */}
      <div ref={stageRef}
        className="absolute inset-0 flex items-center justify-center overflow-hidden [touch-action:none]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endPointer(e, false)}
        onPointerCancel={(e) => endPointer(e, true)}>
        {!loaded && !failed && (
          <Loader2 className="w-8 h-8 text-white/70 animate-spin absolute" aria-hidden="true" />
        )}
        {failed ? (
          <div className="text-center px-6">
            <p className="text-white/90 font-extrabold text-sm m-0">الصورة مش متاحة حاليًا</p>
            <button type="button" onClick={onClose}
              className="mt-3 h-11 px-5 rounded-xl bg-white/15 text-white font-extrabold text-sm active:scale-95 transition">
              تمام
            </button>
          </div>
        ) : (
          <img ref={imgRef} src={src} alt={title} draggable={false}
            onLoad={() => { setLoaded(true); paint(true); }}
            onError={() => setFailed(true)}
            className="max-w-[96vw] max-h-[82vh] w-auto h-auto object-contain will-change-transform"
            style={{ transform: "translate(0px, 0px) scale(1)", opacity: 0 }}
          />
        )}
      </div>

      {/* الفوتر: تلميح الإيماءات عند 1x، وأزرار تحكم الزوم لما تكبّر */}
      <div ref={footerRef} className="absolute inset-x-0 bottom-0 z-10 flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pointer-events-none">
        {pct > 100 ? (
          <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-white/10 backdrop-blur px-1.5 py-1 border border-white/15">
            <button type="button" onClick={() => stageCenterZoom(scale.current / 1.4)} aria-label="صغّر"
              className="h-11 w-11 grid place-items-center rounded-full text-white hover:bg-white/15 active:scale-95 transition disabled:opacity-40"
              disabled={pct <= 100}>
              <ZoomOut className="w-5 h-5" />
            </button>
            <span className="text-white text-xs font-extrabold w-12 text-center tabular-nums" aria-live="polite">{pct}%</span>
            <button type="button" onClick={() => stageCenterZoom(scale.current * 1.4)} aria-label="كبّر"
              className="h-11 w-11 grid place-items-center rounded-full text-white hover:bg-white/15 active:scale-95 transition disabled:opacity-40"
              disabled={pct >= MAX_SCALE * 100}>
              <ZoomIn className="w-5 h-5" />
            </button>
            <button type="button" onClick={() => stageCenterZoom(1)} aria-label="رجوع للحجم الأصلي"
              className="h-11 w-11 grid place-items-center rounded-full text-white hover:bg-white/15 active:scale-95 transition">
              <RotateCcw className="w-5 h-5" />
            </button>
          </div>
        ) : loaded && !failed ? (
          <p className="text-white/70 text-[11px] font-bold bg-black/45 rounded-full px-3.5 py-1.5 backdrop-blur-sm m-0">
            دوس مرتين أو استخدم إصبعين للزوم · اسحب لتحت للإغلاق
          </p>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
