"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { QrCode, Loader2, RotateCw, Maximize2, X, Timer, Camera, ScanLine, KeyRound } from "lucide-react";
import { api } from "./lib";
import { cn } from "@/lib/utils";

/* ============================================================
   QR الحصة، موديل Slot QR (الحل النهائي)
   - كود واحد ثابت وسليم 100% على الشاشة لمدة 10 ثواني، أي سكانر
     عادي أو كاميرا موبايل بتقراه في ثانية من غير أي لمعة أو تشويه.
   - الحماية من التصوير = العمر القصير: كل كود بيتولد جديد، واللي
     قبله بيموت (بيكمل 4ث بس للـ claims اللي في الطريق وبعدها ميّت
     نهائيًا)، فالصورة/السكرين شوت بيمسك كود ميت خلال ثواني.
   - قبل نهاية الثانية العاشرة الشاشة بتجيب الكود الجاي في الخلفية
     وتبدّله فورًا، مفيش فراغ أبدًا.
============================================================ */

const DEFAULT_SLOT_MS = 10_000; // كل كود 10 ثواني على الشاشة
const PREFETCH_BEFORE_MS = 1500; // نجيب الكود الجاي قبل نهاية الحالي بثانية ونص (السيرفر بيبعت كود جديد فورًا)
const FETCH_GAP_MS = 2500; // منع النداءات المتلاحية
const FETCH_BACKOFF_MS = 8000; // تراجع بعد فشل (مفيش Hammering على 429)

type SlotRes = { token: string; expiresAt: string; slotSeconds: number; sessionLabel?: string; requireRoomPin?: boolean; roomPin?: string | null };

/* ---------------- كانفس الكود الثابت (يُرسم على مقاس العرض الفعلي، صفر تشويش) ----------------
   السرّ للقراءة السريعة بالكاميرا: البت ماب بيتولد بنفس مقاس العرض × كثافة الشاشة،
   ومحاذي لشبكة صحيحة (كل مودول = عدد صحيح من البكسلات)، فمفيش تصغير/تمويه خالص.
   الكود القديم كان بيرسم 660px ويتصغّر بالـ CSS لـ 92px → المودولز بتتبهت والكاميرا متعرفش تفرقهم. */

function QrCanvas({ payload, className }: { payload: string; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(0); // مقاس العرض الفعلي بالـ CSS px

  // قيس الكونتينر (بيتغير بين الكارت العادي والعرض بحجم الشاشة)
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width);
      if (w > 0) setPx((prev) => (Math.abs(prev - w) > 1 ? w : prev));
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !payload || !px) return;
    // البت ماب = مقاس العرض × كثافة الشاشة بالظبط → عرض 1:1 (صفر تصغير/تكبير = مفيش تهذيب/تبهيت)،
    // والمودولز بياخدوا أكبر حجم ممكن من المساحة (مهم لأن نسخة الكود بتختلف حسب طول الرابط).
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const bitmap = Math.max(96, Math.min(1200, Math.round(px * dpr)));
    QRCode.toCanvas(canvas, payload, {
      width: bitmap,
      margin: 2,
      errorCorrectionLevel: "H",
      color: { dark: "#111827", light: "#ffffff" },
    })
      .then(() => {
        // node-qrcode بيكتب width/height inline بالبكسل، بنظبطهم على مقاس العرض بالظبط
        canvas.style.width = `${px}px`;
        canvas.style.height = `${px}px`;
      })
      .catch(() => {});
  }, [payload, px]);

  return (
    <div ref={boxRef} className={cn("grid w-full h-full place-items-center", className)}>
      {px > 0 ? (
        <canvas ref={canvasRef} width={px} height={px} aria-label="كود حضور الحصة" />
      ) : (
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      )}
    </div>
  );
}

/* ---------------- الكارت الرئيسي ---------------- */

export function SessionQrCard({ sessionId, compact, autoFullscreen, onFullscreenHandled }: {
  sessionId: string; compact?: boolean; autoFullscreen?: boolean; onFullscreenHandled?: () => void;
}) {
  const [token, setToken] = useState("");
  const [slotEnd, setSlotEnd] = useState<number | null>(null);
  const [slotMs, setSlotMs] = useState(DEFAULT_SLOT_MS);
  const [slotLeft, setSlotLeft] = useState(0); // عدّاد الكود الحالي
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [now, setNow] = useState(0); // بعد الماونت بس، مفيش hydration mismatch
  // كود القاعة المتغيّر (مضاد مشاركة الـ QR)، بيجي مع كل سلوت فبيفضل محدّث
  const [roomPin, setRoomPin] = useState<string | null>(null);
  const [pinRequired, setPinRequired] = useState(false);

  const fetchingRef = useRef(false);
  const mountedRef = useRef(true);
  const slotEndRef = useRef<number | null>(null);
  const lastFetchAtRef = useRef(0);
  const nextSlotRef = useRef<SlotRes | null>(null); // الكود الجاي المتجهّز (بيتبدّل عند نهاية السلوت)
  const tokenRef = useRef("");

  const fetchSlot = useCallback(async (): Promise<SlotRes | null> => {
    if (fetchingRef.current) return null;
    if (Date.now() - lastFetchAtRef.current < FETCH_GAP_MS) return null;
    fetchingRef.current = true;
    setBusy(true);
    try {
      const res = await api<SlotRes>("/api/attendance/session-qr/slot", {
        method: "POST",
        body: { sessionId },
      });
      if (!mountedRef.current) return null;
      lastFetchAtRef.current = Date.now();
      setError(null);
      return res;
    } catch (e) {
      if (!mountedRef.current) return null;
      // تراجع بعد فشل، المحاولة التالية التلقائية تستنى 8ث (مفيش Hammering على 429)
      lastFetchAtRef.current = Date.now() + FETCH_BACKOFF_MS;
      setError(e instanceof Error ? e.message : "تعذر توليد الكود");
      return null;
    } finally {
      fetchingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [sessionId]);

  // تبديل الكود المعروض بكود جاهز (أو جيبه دلوقتي لو مفيش متجهّز)
  const swapToNext = useCallback(async () => {
    let next = nextSlotRef.current;
    nextSlotRef.current = null;
    if (!next) next = await fetchSlot();
    if (!mountedRef.current || !next) return;
    const ms = Math.round((next.slotSeconds ?? 10) * 1000);
    tokenRef.current = next.token;
    setToken(next.token);
    setSlotMs(ms);
    slotEndRef.current = Date.now() + ms;
    setSlotEnd(slotEndRef.current);
    setSlotLeft(Math.ceil(ms / 1000));
    setPinRequired(next.requireRoomPin === true);
    setRoomPin(next.requireRoomPin ? (next.roomPin ?? null) : null);
  }, [fetchSlot]);

  // الجلب الأولي، مرة واحدة
  useEffect(() => {
    mountedRef.current = true;
    void swapToNext();
    return () => { mountedRef.current = false; };
  }, [swapToNext]);

  // فتح بحجم الشاشة فورًا عند اللانش (حصة مفتوحة، workflow بضغطة)
  useEffect(() => {
    if (autoFullscreen) {
      setFull(true);
      onFullscreenHandled?.();
    }
  }, [autoFullscreen, onFullscreenHandled]);

  // نبض العدّاد + التجهيز المسبق + التبديل في نهاية السلوت
  useEffect(() => {
    const iv = setInterval(() => {
      const t = Date.now();
      setNow(t);
      const end = slotEndRef.current;
      if (!end) return;
      const left = end - t;
      setSlotLeft(Math.max(0, Math.ceil(left / 1000)));
      // قبل النهاية بثانية ونص: جهّز الكود الجاي في الخلفية (السيرفر بيولّده فورًا)
      if (left <= PREFETCH_BEFORE_MS && left > 0 && !nextSlotRef.current && !fetchingRef.current) {
        void fetchSlot().then((res) => { if (res) nextSlotRef.current = res; });
      }
      // الكود خلص على الشاشة، بدّل للمتجهّز (أو اجيب واحد حالًا)
      if (left <= 0) void swapToNext();
    }, 250);
    return () => clearInterval(iv);
  }, [fetchSlot, swapToNext]);

  const secondsLeft = slotEnd ? Math.max(0, Math.ceil((slotEnd - now) / 1000)) : 0;
  const low = secondsLeft > 0 && secondsLeft <= 3;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  // الرابط العام للحضور بقفل الجهاز (/a/<token>)، توكن opaque بس، مفيش IDs حساسة (spec §21)
  const payload = token ? `${origin}/a/${token}` : "";
  const progress = slotEnd && slotMs ? Math.max(0, Math.min(1, (slotEnd - now) / slotMs)) : 0;

  const qrBox = (size: string) => (
    <div className={cn("relative rounded-2xl bg-white p-2.5 grid place-items-center shadow-inner overflow-hidden", size)}>
      {payload ? (
        <QrCanvas payload={payload} />
      ) : (
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      )}
      <div className={cn("absolute inset-0 rounded-2xl transition-opacity pointer-events-none",
        busy && !token ? "opacity-40 bg-white/60" : "opacity-0")} />
    </div>
  );

  return (
    <>
      <div className={cn("nk-card rounded-2xl p-4 space-y-3", compact && "p-3")}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-9 h-9 rounded-xl nk-brand-bg grid place-items-center shrink-0">
              <QrCode className="w-4.5 h-4.5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-sm leading-tight">QR الحصة: حضور ذاتي</h3>
              <p className="text-[11px] font-bold text-muted-foreground">
                كود جديد كل 10 ثواني والقديم بيتلغي، فالصورة بتبقى عديمة الفايدة
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className={cn("rounded-full px-2.5 py-1 text-[11px] font-black inline-flex items-center gap-1 nk-num",
              low ? "bg-amber-500 text-white" : "bg-emerald-600 text-white")}>
              <Timer className="w-3 h-3" /> {String(Math.max(secondsLeft, slotLeft)).padStart(2, "0")}ث
            </span>
            <button
              onClick={() => { nextSlotRef.current = null; void swapToNext(); }}
              title="كود جديد الآن"
              aria-label="تجديد الكود"
              className="rounded-lg border border-border bg-background p-2 hover:bg-muted/60"
            >
              <RotateCw className={cn("w-4 h-4", busy && "animate-spin")} />
            </button>
            <button
              onClick={() => setFull(true)}
              title="عرض بحجم الشاشة"
              aria-label="عرض بحجم الشاشة"
              className="rounded-lg border border-border bg-background p-2 hover:bg-muted/60"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {error ? (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-3 py-2.5 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button onClick={() => { lastFetchAtRef.current = 0; nextSlotRef.current = null; void swapToNext(); }} className="underline underline-offset-2 shrink-0">جرب تاني</button>
          </div>
        ) : (
          <div className="flex items-center gap-3.5">
            {qrBox("w-40 h-40 md:w-48 md:h-48 shrink-0")}
            <div className="min-w-0 space-y-1.5 text-xs font-bold text-muted-foreground">
              {pinRequired && roomPin && (
                <div className="rounded-xl border-2 border-amber-300 dark:border-amber-500/50 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 mb-1.5">
                  <p className="text-[10.5px] font-black text-amber-700 dark:text-amber-300 flex items-center gap-1">
                    <KeyRound className="w-3 h-3" /> كود القاعة، الطالب يكتبه مع اسمه وكوده
                  </p>
                  <p className="text-3xl font-black text-amber-800 dark:text-amber-200 nk-num tracking-[0.3em] leading-tight" dir="ltr">{roomPin}</p>
                  <p className="text-[9.5px] font-bold text-amber-600/80 dark:text-amber-300/70">بيتبدّل أوتوماتيك، مينفعش يتتصوّر ويتبعت لحد بره القاعة</p>
                </div>
              )}
              <p className="flex items-center gap-1.5 text-foreground/80">
                <Camera className="w-3.5 h-3.5 nk-brand-text shrink-0" />
                <span>الكود ثابت 10 ثواني وسليم، يتقري بأي كاميرا موبايل، وبيتغير أوتوماتيك والقديم بيموت فورًا.</span>
              </p>
              <p>الطالب بيمسح الكود بكاميرا موبايله ويكتب كود الطالب، حضور في ثواني من غير تسجيل دخول، والجهاز بيتقفل للحصة (جهاز واحد = حضور واحد).</p>
              <p className="flex items-center gap-1.5">
                <ScanLine className="w-3.5 h-3.5 nk-brand-text shrink-0" />
                <span>مش بيتقري؟ دوس ⛶ (عرض بحجم الشاشة) وقرّب الكاميرا 20–30 سم من الكود.</span>
              </p>
              <div className="flex items-center gap-2">
                <div className="h-1.5 flex-1 rounded-full bg-border overflow-hidden min-w-16">
                  <div className={cn("h-full w-full rounded-full origin-right transition-transform duration-300 ease-linear", low ? "bg-amber-500" : "nk-brand-bg")}
                    style={{ transform: `scaleX(${Math.max(0, Math.min(1, progress))})` }} />
                </div>
                <span className="nk-num text-[10px] shrink-0">كود جديد بعد {slotLeft}ث</span>
              </div>
              {token && (
                <p className="nk-num text-[10px] truncate text-muted-foreground/70" dir="ltr">{payload}</p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* عرض ملء الشاشة، للتابلت/البروجيكتور عند باب القاعة
          بيتعمله Portal لـ body عشان يهرب من أنسستور فيه transform
          (nk-anim-view) بيخلي fixed يتحسب جوه الكونتينر بدل الشاشة كلها
         ، وضع مينيمال: مفيش عدّاد ولا تفاصيل تقنية (spec §7)، الكود
          بيتدوّر في الخلفية بهدوء والعدّاد موجود في الوضع العادي بس */}
      {full && createPortal(
        <div className="fixed inset-0 z-[90] bg-white dark:bg-[var(--night-veil)] grid place-items-center p-6" onClick={() => setFull(false)}>
          <button
            onClick={() => setFull(false)}
            aria-label="إغلاق"
            className="absolute top-4 end-4 rounded-full border border-border bg-card p-3 hover:bg-muted/60"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex flex-col items-center gap-6 max-w-2xl w-full" onClick={(e) => e.stopPropagation()}>
            {/* الكود أكبر قدر ممكن ومتوسّط، بيتدوّر أوتوماتيك في الخلفية من غير أي مؤشر */}
            <div className="w-full max-w-[min(80vh,36rem)] aspect-square bg-white rounded-3xl p-4 shadow-xl border border-border overflow-hidden">
              {payload ? <QrCanvas payload={payload} /> : <Loader2 className="w-10 h-10 animate-spin text-muted-foreground" />}
            </div>
            {/* كود القاعة في العرض بحجم الشاشة، واضح من آخر صف في القاعة */}
            {pinRequired && roomPin && (
              <div className="rounded-2xl border-2 border-amber-300 dark:border-amber-500/50 bg-amber-50 dark:bg-amber-500/10 px-8 py-3 text-center">
                <p className="text-xs font-black text-amber-700 dark:text-amber-300 flex items-center justify-center gap-1.5">
                  <KeyRound className="w-4 h-4" /> كود القاعة، اكتبه في صفحة الحضور
                </p>
                <p className="text-6xl font-black text-amber-800 dark:text-amber-200 nk-num tracking-[0.35em] leading-tight" dir="ltr">{roomPin}</p>
              </div>
            )}
            <div className="text-center space-y-1.5">
              <p className="text-2xl font-black">امسح الكود وسجّل حضورك</p>
              <p className="text-sm font-bold text-muted-foreground flex items-center justify-center gap-1.5">
                <Camera className="w-4 h-4" />
                وجّه كاميرا الموبايل على الكود، الصفحة بتفتح على طول
              </p>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}