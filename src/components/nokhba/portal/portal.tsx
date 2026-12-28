"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Home, CalendarDays, MessageSquareText, LogOut, LogIn, QrCode, ChevronLeft,
  Clock, MapPin, UserRound, Smartphone, CheckCheck, Loader2, BellRing, Wallet, X, RefreshCw,
  GraduationCap, TrendingUp, Megaphone, Bell, AlarmClock, Undo2, Scale, CheckCircle2, BookOpen, ZoomIn,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { normalizeDigits, smartPhoneDigits, formatTime12, dayNameAR, formatDateAR } from "@/lib/normalize";
import { defaultCapabilityMap, type CapabilityMap } from "@/lib/capabilities";
import { applyCenterBranding } from "../lib";
import { loadTourLocal, saveTourLocal, tourScopeKey } from "@/lib/tour-state";
import { AlNokhbaMark } from "../shared";
import { SmartPhoneInput } from "../smart-phone-input";
import { Tour } from "../tour";
import { HelpButton } from "../help";
import { STUDENT_TOUR } from "../help-content";
import { PortalScanSheet, PortalScanFab } from "./scan";
import { ImageLightbox } from "./image-lightbox";

// ============================= API =============================

export type { PapiError } from "./portal-api";
import { papi } from "./portal-api";

// ============================= Types =============================

type CenterInfo = {
  id: string; name: string; logo: string | null; slug: string;
  primaryColor: string; secondaryColor: string; accentColor: string | null;
  phone: string | null; whatsapp: string | null; slogan: string | null;
  /** النسخ المباعة: لوجو النخبة جنب لوجو السنتر بخط فاصل */
  coBrand?: boolean;
};

type NextLesson = {
  date: string; dayName: string; startTime: string; endTime: string;
  subject: string; groupName: string; gradeName: string;
  teacher: string | null; room: string | null; isToday: boolean; isNow: boolean;
};

type HomeData = {
  student: {
    id: string; name: string; code: string; qrDataUrl: string; gradeName: string | null;
    center: CenterInfo;
  } | null;
  today: string;
  unread: number;
  balance: number;
  nextLesson: NextLesson | null;
  lastAnnouncement: { id: string; title: string; body: string; createdAt: string } | null;
  progress?: {
    sessionsAttended: number; sessionsTotal: number;
    attendanceRate: number | null;
  } | null;
  recentTxns?: { id: string; type: string; amount: number; method: string | null; reason: string | null; createdAt: string }[] | null; // §11 كشف حساب مبسّط
  capabilities?: CapabilityMap | null;
};

type WeekData = {
  student: { name: string; code: string; gradeName: string | null } | null;
  today: string;
  week: {
    dow: number; dayName: string; isToday: boolean;
    lessons: {
      subject: string; groupName: string; gradeName: string; teacher: string | null;
      room: string | null; startTime: string; endTime: string; isPast: boolean; isNow: boolean;
    }[];
  }[];
  nextLesson: NextLesson | null;
  subjects: string[];
  empty: boolean;
};

type MessagesData = {
  unread: number;
  notifications: {
    id: string; type: string; typeMeta: { icon: string; label: string };
    title: string; body: string; read: boolean; createdAt: string;
    announcement: { audienceName: string; senderName: string } | null;
    images?: { id: string; expired: boolean }[];
  }[];
};

type TabId = "home" | "schedule" | "messages" | "announcements";

/** إعلانات الطالب، metadata الصور بس، البايتات بتيجي من راوت مصادق */
type PortalAnnouncementItem = {
  id: string; title: string; body: string;
  audienceName: string; createdAt: string; createdByName: string;
  images: { id: string; byteSize: number; expired: boolean }[];
};

type PortalAnnImage = { id: string; expired: boolean };

/**
 * شبكة صور إعلان مشتركة (تاب الإعلانات + كارت الرسالة في الرسائل) —
 * الصورة بتتجيب من راوت مصادق بكوكي البورتال (مفيش روابط عامة).
 * الضغط على أي صورة → عارض ملء الشاشة بزوم (pinch/دبل تاب) و pan وسحب-للإغلاق،
 * ولو الإعلان فيه أكتر من صورة → gallery جوه العارض (سحب أفقي/أزرار/أسهم كيبورد)
 * بيبدأ من الصورة اللي اتدست وبيمشي في باقي صور نفس الإعلان.
 * المنتهية أو اللي فشل تحميلها بتظهر placeholder واضح، والنص بيفضل موجود دايمًا.
 */
function AnnouncementImages({ images, title }: { images: PortalAnnImage[]; title: string }) {
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  // الصور القابلة للعرض (غير المنتهية) — المصدر الموحد للشبكة والعارض
  const viewable = images.filter((im) => !im.expired);
  const srcs = viewable.map((im) => `/api/announcements/images/${im.id}`);
  if (images.length === 0) return null;
  return (
    <>
      <div className={cn("grid gap-2", images.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
        {images.map((im) =>
          im.expired || broken[im.id] ? (
            <div
              key={im.id}
              className="rounded-xl border border-dashed border-border bg-muted/40 p-3.5 text-center flex flex-col items-center justify-center gap-1"
              role="img"
              aria-label={im.expired ? "صورة انتهت صلاحيتها" : "صورة مش متاحة حاليًا"}
            >
              <Clock className="w-4 h-4 text-muted-foreground" />
              <p className="text-[10px] font-bold text-muted-foreground m-0 leading-snug">
                {im.expired ? "الصورة انتهت صلاحيتها" : "الصورة مش متاحة حاليًا"}
              </p>
            </div>
          ) : (
            <button
              key={im.id}
              type="button"
              onClick={(e) => { e.stopPropagation(); setOpenIdx(viewable.findIndex((v) => v.id === im.id)); }}
              aria-label={`فتح صورة من إعلان ${title} للتكبير`}
              className="group relative block w-full rounded-xl overflow-hidden border border-border bg-muted/30 cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--c-primary)] transition active:scale-[0.98]"
            >
              <img
                src={`/api/announcements/images/${im.id}`}
                alt={`صورة مرفقة مع إعلان ${title}`}
                loading="lazy"
                onError={() => setBroken((b) => ({ ...b, [im.id]: true }))}
                className="w-full max-h-72 object-cover bg-muted/30 pointer-events-none transition-transform duration-200 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
              />
              <span className="absolute top-1.5 end-1.5 h-7 w-7 grid place-items-center rounded-full bg-black/45 text-white backdrop-blur-sm" aria-hidden="true">
                <ZoomIn className="w-3.5 h-3.5" />
              </span>
            </button>
          ),
        )}
      </div>
      {openIdx !== null && openIdx >= 0 && srcs.length > 0 && (
        <ImageLightbox
          images={srcs}
          initialIndex={openIdx}
          title={title}
          onClose={() => setOpenIdx(null)}
        />
      )}
    </>
  );
}

/** أيقونات رسايل البورتال، من نوع الإشعار لأيقونة lucide (البديل الإيموجي) */
const NOTIF_ICONS: Record<string, LucideIcon> = {
  ANNOUNCEMENT: Megaphone,
  SCHEDULE_CHANGE: CalendarDays,
  TIME_CHANGE: AlarmClock,
  LOCATION_CHANGE: MapPin,
  PAYMENT: Wallet,
  REFUND: Undo2,
  ADJUSTMENT: Scale,
  ATTENDANCE: CheckCircle2,
};
function notifIcon(type?: string, className = "w-5 h-5"): React.ReactNode {
  const Cmp = (type && NOTIF_ICONS[type]) || Bell;
  return <Cmp className={className} aria-hidden="true" />;
}

/** بوب-أب الرسايل الجديدة، نمط فيسبوك/إنستجرام */
type ToastMsg = {
  key: string;
  title: string;
  body: string;
  icon: React.ReactNode;
  closing: boolean;
};

// ============================= الصوت (دينج-دينج بدون ملفات) =============================

let audioCtx: AudioContext | null = null;

/** فتح قناة الصوت، لازم لمسة من المستخدم الأول (سياسة المتصفحات) */
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (audioCtx.state === "suspended") void audioCtx.resume().catch(() => {});
  } catch { /* المتصفح مش داعم، مفيش مشكلة */ }
}

/** نغمة وصول رسالة، دينج-دينج قصيرة وهادية (Web Audio، من غير أي ملف صوت) */
function playChime() {
  try {
    if (!audioCtx || audioCtx.state !== "running") return; // لسه مفيش لمسة → البانر لوحده كفاية
    const now = audioCtx.currentTime;
    const tone = (freq: number, at: number, dur: number, vol: number) => {
      const osc = audioCtx!.createOscillator();
      const gain = audioCtx!.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, now + at);
      gain.gain.linearRampToValueAtTime(vol, now + at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + dur);
      osc.connect(gain).connect(audioCtx!.destination);
      osc.start(now + at);
      osc.stop(now + at + dur + 0.05);
    };
    tone(987.77, 0, 0.16, 0.18); // B5
    tone(1318.51, 0.11, 0.22, 0.14); // E6
    if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate([120, 60, 120]);
  } catch { /* ignore */ }
}

// ============================= Main =============================

export function PortalApp() {
  const [boot, setBoot] = useState<"loading" | "login" | "app" | "offline">("loading");
  // بنود المالك 28/12 (بند ٢): البورتال المحدود قبل الاعتماد — لينك التسجيل الذاتي بيفتحه
  const [pendingInfo, setPendingInfo] = useState<{ kind: string; name: string; code: string; gradeName: string | null; centerName: string; submittedAt?: string } | null>(null);
  // رسالة ديب-لينك QR الفاشل (مؤرشف/متوقف/لينك قديم) — بتظهر على شاشة الدخول بدل رجوع صامت
  const [qrNotice, setQrNotice] = useState<string | null>(null);
  const [home, setHome] = useState<HomeData | null>(null);
  // قدرات المركز، البورتال بيعرض بس طرق الحضور المفعّلة (والسيرفر بيفرضها على الـ API)
  const caps = home?.capabilities ?? defaultCapabilityMap();
  // deep-link: /portal?tab=schedule|messages|announcements، بتفتح التاب المطلوب على طول
  const [tab, setTab] = useState<TabId>(() => {
    try {
      const t = new URLSearchParams(window.location.search).get("tab");
      if (t === "schedule" || t === "messages" || t === "announcements") return t;
    } catch { /* ignore */ }
    return "home";
  });
  const [unread, setUnread] = useState(0);
  const [homeRefreshing, setHomeRefreshing] = useState(false);

  // ===== إشعارات الطالب: برومبت فوري عند الدخول + بانر أحمر لو مش مفعّلة (طلب المالك) =====
  const [pushState, setPushState] = useState<PortalPushState | null>(null);

  useEffect(() => {
    if (boot !== "app") return;
    setPushState(currentPushState());
  }, [boot]);

  // برومبت تلقائي مرة واحدة لكل جلسة تصفح، أول ما الطالب يدخل البورتال
  useEffect(() => {
    if (boot !== "app" || pushState !== "default") return;
    try {
      if (sessionStorage.getItem("nk-push-asked") === "1") return;
      sessionStorage.setItem("nk-push-asked", "1");
    } catch { /* ignore */ }
    let alive = true;
    // مهلة قصيرة عشان الصفحة تثبت، برومبت المتصفح بيفتح لوحده
    const t = setTimeout(async () => {
      const st = await enablePortalPush();
      if (alive) setPushState(st);
    }, 900);
    return () => { alive = false; clearTimeout(t); };
  }, [boot, pushState]);

  async function activatePush() {
    setPushState("enabling");
    const st = await enablePortalPush();
    setPushState(st);
    if (st === "granted") toast.success("تم تفعيل التنبيهات، الرسايل هتوصلک فورًا");
    else if (st === "denied") toast.info("التنبيهات اترفض من المتصفح، فعّلها من إعدادات الموقع (أيقونة القفل جنب اللينك).", { duration: 8000 });
    else if (st === "ios-browser") toast.info("على الآيفون: زرار المشاركة ← «إضافة إلى الشاشة الرئيسية» ← افتح التطبيق من الأيقونة وفعّل التنبيهات.", { duration: 9000 });
  }

  // سكان الحضور: زرار عائم في كل الشاشات + ديب-لينك /portal?scan=1 يفتحه على طول
  const [scanOpen, setScanOpen] = useState(() => {
    try { return new URLSearchParams(window.location.search).get("scan") === "1"; } catch { return false; }
  });

  // push/notificationclick بيوّجّه لتاب معين، نقرأ التاب من url الإشعار نفسه
  const navigateFromUrl = useCallback((url?: string) => {
    try {
      const t = url ? new URL(url, window.location.origin).searchParams.get("tab") : null;
      if (t === "schedule" || t === "announcements") setTab(t);
      else setTab("messages");
    } catch { setTab("messages"); }
    window.dispatchEvent(new CustomEvent("nk-portal-refresh"));
  }, []);

  // تحديث بيانات الرئيسية (الرصيد + الجدول + الإعلانات)، بيتطلب من زرار التحديث ومن إشعار جديد
  const refreshHome = useCallback(async () => {
    setHomeRefreshing(true);
    try {
      const d = await papi<HomeData>("/api/portal", { silent: true });
      if (d.student) {
        setHome(d);
        setUnread(d.unread);
      }
    } catch { /* silent */ } finally { setHomeRefreshing(false); }
  }, []);

  // إشعار جديد وصل (دفع/رسالة) → حدّث الرصيد فورًا من غير ما الطالب يعمل حاجة
  useEffect(() => {
    if (boot !== "app") return;
    const onEvt = () => { void refreshHome(); };
    window.addEventListener("nk-portal-refresh", onEvt);
    return () => window.removeEventListener("nk-portal-refresh", onEvt);
  }, [boot, refreshHome]);

  // ===== بوب-أب الرسايل الجديدة + صوت =====
  const [toasts, setToasts] = useState<ToastMsg[]>([]);
  const seenIds = useRef<Set<string>>(new Set());
  const primed = useRef(false);

  const dismissToast = useCallback((key: string) => {
    setToasts((t) => t.map((x) => (x.key === key ? { ...x, closing: true } : x)));
    setTimeout(() => setToasts((t) => t.filter((x) => x.key !== key)), 260);
  }, []);

  const pushToast = useCallback((title: string, body: string, icon: React.ReactNode = notifIcon()) => {
    const key = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((t) => [...t.slice(-2), { key, title, body, icon, closing: false }]);
    playChime();
    setTimeout(() => dismissToast(key), 6000);
  }, [dismissToast]);

  // قناة الصوت بتفتح مع أول لمسة/كبسة (زي أي تطبيق اجتماعي)
  useEffect(() => {
    if (boot !== "app") return;
    const opts = { once: true, passive: true } as AddEventListenerOptions;
    window.addEventListener("pointerdown", unlockAudio, opts);
    window.addEventListener("keydown", unlockAudio, opts);
    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, [boot]);

  // رسايل الـ SW: push وصل والصفحة ظاهرة → بانر + صوت (بدل إشعار النظام)
  useEffect(() => {
    if (boot !== "app") return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { type?: string; payload?: { title?: string; body?: string }; url?: string } | null;
      if (!d) return;
      if (d.type === "nk-push" && d.payload?.title) {
        pushToast(d.payload.title, d.payload.body ?? "");
        setUnread((u) => u + 1);
        window.dispatchEvent(new CustomEvent("nk-portal-refresh"));
      } else if (d.type === "nk-navigate") {
        // الإشعار ممكن يكون امتحان/واجب → افتح التاب الصح من url الإشعار
        navigateFromUrl(d.url);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, [boot, pushToast, navigateFromUrl]);

  // فحص دوري كل 12 ثانية (بس والصفحة ظاهرة)، أي رسالة جديدة → بانر + صوت + تحديث البادج
  // (كان 30 ثانية، بقى 12 عشان الإشعار يوصل بسرعة)
  useEffect(() => {
    if (boot !== "app") return;
    let alive = true;
    const prime = papi<MessagesData>("/api/portal/notifications", { silent: true })
      .then((d) => {
        if (!alive) return;
        d.notifications.forEach((n) => seenIds.current.add(n.id));
        primed.current = true;
      })
      .catch(() => { primed.current = true; });
    const poll = async () => {
      if (document.visibilityState !== "visible" || !primed.current) return;
      try {
        const d = await papi<MessagesData>("/api/portal/notifications", { silent: true });
        if (!alive || !primed.current) return;
        const fresh = d.notifications.filter((n) => !seenIds.current.has(n.id));
        d.notifications.forEach((n) => seenIds.current.add(n.id));
        setUnread(d.unread);
        // البوش بيدي بانر لوحده، مفيش داعي نتكرر
        if (fresh.length > 0 && document.visibilityState === "visible") {
          for (const n of fresh.slice(0, 3)) {
            pushToast(n.title, n.body, notifIcon(n.type));
          }
          window.dispatchEvent(new CustomEvent("nk-portal-refresh"));
        }
      } catch { /* silent */ }
    };
    const t = setInterval(poll, 12_000);
    const onVis = () => { if (document.visibilityState === "visible") void poll(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      void prime;
    };
  }, [boot, pushToast]);

  // ===== الجولة التعليمية: أول دخول للطالب + استكمال + إعادة من زرار المساعدة =====
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStart, setTourStart] = useState(0);
  const studentTourScope = tourScopeKey("portal", home?.student?.id ?? "x");
  useEffect(() => {
    const onStart = () => {
      const local = loadTourLocal(studentTourScope);
      setTourStart(local?.done ? 0 : Math.max(0, local?.step ?? 0));
      setTourOpen(true);
    };
    window.addEventListener("nk-start-tour", onStart);
    return () => window.removeEventListener("nk-start-tour", onStart);
  }, [studentTourScope]);
  const finishTour = () => {
    setTourOpen(false);
    saveTourLocal(studentTourScope, { done: true, v: 1 });
  };
  const skipTour = () => {
    setTourOpen(false);
    const step = loadTourLocal(studentTourScope)?.step ?? 0;
    saveTourLocal(studentTourScope, { step, snooze: true });
  };

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        // ===== ديب-لينك QR: /portal?qr=<توكن>، طلب المالك «ابعت qr link» =====
        // لينك الطالب بيفتح البورتال مسجّل على طول من غير كود ولا موبايل.
        let qrToken: string | null = null;
        try { qrToken = new URLSearchParams(window.location.search).get("qr"); } catch { /* ignore */ }
        // ===== بورتال التسجيل المعلق: /portal?pending=<توكن مؤقت> (بند ٢، المالك 28/12) =====
        let pendingToken: string | null = null;
        try { pendingToken = new URLSearchParams(window.location.search).get("pending"); } catch { /* ignore */ }
        if (!qrToken && pendingToken) {
          try { window.history.replaceState(null, "", "/portal"); } catch { /* ignore */ }
          const info = await fetch(`/api/portal/pending?token=${encodeURIComponent(pendingToken)}`).then((r) => r.json()).catch(() => null);
          if (!alive) return;
          if (!info || info.error) {
            setPendingInfo({ kind: "INVALID", name: "", code: "", gradeName: null, centerName: "", submittedAt: undefined });
            setBoot("app");
            return;
          }
          if (info.kind === "SYNCED" && info.studentQrToken) {
            // الاعتماد خلص — نفس اللينك بيودّي على البورتال الكامل (قرار 15:05)
            window.location.replace(`/portal?qr=${info.studentQrToken}`);
            return;
          }
          setPendingInfo(info);
          setBoot("app");
          return;
        }
        if (qrToken) {
          try {
            await papi("/api/portal", { method: "POST", body: { action: "qr-login", token: qrToken }, silent: true });
          } catch (e) {
            // السبب الحقيقي بيرجع من السيرفر (مؤرشف؟ متوقف؟ لينك قديم؟) — نحتفظ بيه ونعرضه على شاشة الدخول
            const msg = (e as Error)?.message;
            if (alive && msg) setQrNotice(msg);
          }
          // نشيل التوكن من العنوان، ميتنسخش ويتبعت بالغلط
          try { window.history.replaceState(null, "", "/portal"); } catch { /* ignore */ }
        }
        const d = await papi<HomeData>("/api/portal", { silent: true });
        if (!alive) return;
        if (!d.student) {
          setBoot("login");
          return;
        }
        setHome(d);
        setUnread(d.unread);
        setBoot("app");
        applyCenterBranding(d.student.center);
        // أول دخول للطالب ده؟ → افتح الجولة (أوكمّلها لو واقفة) بعد ما الشاشة تهدى
        try {
          const scope = tourScopeKey("portal", d.student.id);
          const local = loadTourLocal(scope);
          if (!local?.done && !local?.snooze) {
            const step = Math.max(0, local?.step ?? 0);
            setTimeout(() => { setTourStart(step); setTourOpen(true); }, 800);
          }
        } catch { /* ignore */ }
      } catch (e) {
        // انقطاع نت لحظي ≠ تسجيل خروج، شاشة الأوفلاين (اللي كانت معمولة ومش بتوصل أبدًا) بقت بتشتغل دلوقتي
        if (alive) setBoot((e as Error & { status?: number })?.status === 0 ? "offline" : "login");
      }
    })();
    return () => { alive = false; };
  }, []);

  // إعادة محاولة الإقلاع بعد انقطاع النت، إعادة تحميل بسيطة وآمنة
  const retryBoot = useCallback(() => {
    if (typeof window !== "undefined") window.location.reload();
  }, []);

  if (boot === "loading") {
    return (
      <div data-scheme="light" className="min-h-screen grid place-items-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <AlNokhbaMark size={52} />
          <span className="w-7 h-7 rounded-full border-[3px] border-[var(--c-primary)] border-t-transparent animate-spin" />
        </div>
      </div>
    );
  }

  // النت واقع مؤقتًا، الجلسة محفوظة على الجهاز، مفيش تسجيل خروج
  if (boot === "offline") {
    return (
      <div data-scheme="light" className="min-h-screen grid place-items-center bg-background p-6">
        <div className="nk-card rounded-3xl p-8 max-w-sm w-full text-center space-y-4">
          <AlNokhbaMark size={44} />
          <h1 className="text-lg font-extrabold nk-brand-text">النت واقع مؤقتًا</h1>
          <p className="text-sm text-muted-foreground font-semibold leading-relaxed">
            مش قدرنا نوصل للسيرفر دلوقتي، بس حسابك محفوظ على الجهاز ومش هتخرج من نفسك.
            اتصلك رجع؟ دوس «جرب تاني».
          </p>
          <button
            onClick={retryBoot}
            className="nk-btn-brand w-full h-12 rounded-xl font-extrabold flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-5 h-5" /> جرب تاني
          </button>
        </div>
      </div>
    );
  }

  // ===== بورتال التسجيل المعلق — بيانات التسجيل وحالتها بس، صفر فلوس وصفر حضور =====
  if (pendingInfo) {
    const invalid = pendingInfo.kind === "INVALID";
    const rejected = pendingInfo.kind === "REJECTED";
    return (
      <div data-scheme="light" className="min-h-screen grid place-items-center bg-background p-6" dir="rtl">
        <div className="nk-card rounded-3xl p-8 max-w-sm w-full text-center space-y-4">
          <AlNokhbaMark size={44} />
          {invalid ? (
            <>
              <h1 className="text-lg font-extrabold">اللينك مش شغال</h1>
              <p className="text-sm text-muted-foreground font-semibold leading-relaxed">اللينك ده مش لينك تسجيل صحيح — اتأكد منه أو كلّم إدارة السنتر.</p>
            </>
          ) : (
            <>
              <h1 className="text-lg font-extrabold">تسجيلك في {pendingInfo.centerName}</h1>
              <div className="rounded-2xl border border-border bg-muted/40 p-4 space-y-1.5 text-start">
                <p className="text-sm font-extrabold m-0">{pendingInfo.name}</p>
                <p className="text-xs font-bold text-muted-foreground m-0">كود الطالب: <span className="nk-num" dir="ltr">{pendingInfo.code}</span></p>
                {pendingInfo.gradeName && <p className="text-xs font-bold text-muted-foreground m-0">{pendingInfo.gradeName}</p>}
              </div>
              <p className={cn(
                "rounded-xl px-3.5 py-2.5 text-xs font-extrabold m-0",
                rejected
                  ? "bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:border-rose-900 dark:text-rose-300"
                  : "bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-300",
              )}>
                {rejected
                  ? "التسجيل ده ماتعتمدش — كلّم إدارة السنتر لأي استفسار."
                  : "تسجيلك مستني اعتماد الإدارة — أول ما يعتمد، نفس اللينك ده هيفتح بورتالك الكامل بالرصيد والجدول."}
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  if (boot === "login" || !home) {
    return <PortalLogin onSuccess={() => window.location.reload()} qrNotice={qrNotice} />;
  }

  const s = home.student!;

  async function logout() {
    try { await papi("/api/portal", { method: "POST", body: { action: "logout" }, silent: true }); } catch { /* ignore */ }
    window.location.href = "/portal";
  }

  return (
    <div data-scheme="light" className="min-h-screen flex flex-col bg-background nk-safe-top">
      {/* ===== بوب-أب الرسايل الجديدة (زي فيسبوك/إنستجرام) ===== */}
      {toasts.length > 0 && (
        <div className="fixed top-3 inset-x-3 z-[60] mx-auto max-w-lg flex flex-col gap-2 pointer-events-none" dir="rtl" aria-live="polite">
          {toasts.map((t) => (
            <div
              key={t.key}
              role="button"
              tabIndex={0}
              onClick={() => { setTab("messages"); dismissToast(t.key); }}
              onKeyDown={(e) => { if (e.key === "Enter") { setTab("messages"); dismissToast(t.key); } }}
              className={cn(
                "nk-toast-banner pointer-events-auto rounded-2xl border border-border bg-white/95 backdrop-blur-md shadow-2xl px-4 py-3.5 flex items-start gap-3 cursor-pointer",
                t.closing && "closing",
              )}
            >
              <span className="text-xl leading-none mt-0.5 shrink-0">{t.icon}</span>
              <span className="flex-1 min-w-0">
                <span className="block font-extrabold text-sm">{t.title}</span>
                {t.body && <span className="block text-xs font-semibold text-muted-foreground mt-0.5 line-clamp-1">{t.body}</span>}
              </span>
              <button
                onClick={(e) => { e.stopPropagation(); dismissToast(t.key); }}
                aria-label="إغلاق"
                className="text-muted-foreground hover:text-foreground shrink-0 -mt-0.5 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* ===== header ===== */}
      <header className="nk-glass-bar sticky top-0 z-40">
        <div className="mx-auto max-w-lg px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex items-center gap-1.5 shrink-0">
              {s.center.logo ? (
                <img src={s.center.logo} alt={s.center.name} className="w-9 h-9 rounded-xl object-cover border border-border bg-card" />
              ) : (
                /* لوجو النظام الأساسي */
                <span className="w-9 h-9 rounded-xl bg-card border border-border grid place-items-center shrink-0 overflow-hidden" aria-hidden>
                  { }
                  <img src="/brand/alnokhba-mgmt-icon-tile.svg" alt="" className="w-full h-full object-contain p-[6%]" draggable={false} />
                </span>
              )}
              {/* النسخ المباعة: لوجو النخبة جنب لوجو السنتر وبينهم خط فاصل */}
              {s.center.coBrand && (
                <>
                  <span className="w-px h-6 bg-border" aria-hidden />
                  <img src="/alnokhba-mark.png?v=1" alt="AlNokhba" className="w-8 h-8 rounded-lg object-contain bg-card border border-border p-[5%]" draggable={false} />
                </>
              )}
            </span>
            <div className="min-w-0 leading-tight">
              <h1 className="font-extrabold text-sm truncate">{s.center.name}</h1>
              <p className="text-[10px] text-muted-foreground font-bold">بورتال الطالب</p>
            </div>
          </div>
          <button
            onClick={logout}
            aria-label="تسجيل الخروج"
            className="rounded-xl h-9 w-9 border border-border bg-card grid place-items-center text-muted-foreground"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* ===== بانر التنبيهات الأحمر، ظاهر طول ما الإشعارات مش مفعّلة (طلب المالك) ===== */}
      {pushState && pushState !== "granted" && pushState !== "unsupported" && (
        <div className="w-full mx-auto max-w-lg px-4 pt-3" role="alert">
          <div className="rounded-2xl border-2 border-rose-200 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 px-4 py-3 flex items-center gap-3 shadow-sm nk-anim-in">
            <BellRing className="w-5 h-5 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="font-extrabold text-[13px] leading-snug m-0">
                {pushState === "denied"
                  ? "التنبيهات متقفلة من المتصفح، ممكن تفوتك رسايل مهمة"
                  : pushState === "ios-browser"
                    ? "التنبيهات محتاجة إضافة التطبيق للشاشة الرئيسية"
                    : pushState === "enabling"
                      ? "بنفّع التنبيهات…"
                      : "التنبيهات مش مفعّلة، ممكن تفوتك رسايل مهمة"}
              </p>
              <p className="text-[11px] font-semibold opacity-80 m-0">
                {pushState === "denied"
                  ? "فعّلها من أيقونة القفل جنب عنوان الموقع في المتصفح."
                  : "فعّلها عشان توصلك الدفعات والإعلانات وتغييرات المواعيد لحظتها."}
              </p>
            </div>
            {(pushState === "default" || pushState === "ios-browser") && (
              <button
                onClick={activatePush}
                className="shrink-0 rounded-xl bg-red-600 text-white text-xs font-extrabold px-3.5 py-2.5 active:scale-95 transition shadow"
              >
                تفعيل
              </button>
            )}
          </div>
        </div>
      )}

      {/* ===== content ===== */}
      <main className="flex-1 w-full mx-auto max-w-lg px-4 py-4 pb-28 md:max-w-3xl md:pb-10">
        {/* حركة دخول لكل تابة، المفتاح بيعيد التشغيل مع كل تنقل */}
        <div key={tab} className="nk-anim-view">
          {tab === "home" && <PortalHome data={home} onGoTab={setTab} onRefresh={refreshHome} refreshing={homeRefreshing} caps={caps} />}
          {tab === "schedule" && <PortalSchedule />}
          {tab === "messages" && <PortalMessages onUnread={setUnread} />}
          {tab === "announcements" && <PortalAnnouncements />}
        </div>
      </main>

      {/* بنود المالك 28/12 (بند ١٠): واتساب السنتر — آخر الشاشة، بيختفي لو مفيش رقم */}
      {s.center.whatsapp && (
        <div className="px-4 pb-2 print:hidden">
          <a
            href={`https://wa.me/${(() => { let p = String(s.center.whatsapp).replace(/\D/g, ""); if (p.startsWith("0")) p = "20" + p.slice(1); return p; })()}?text=${encodeURIComponent(`مساعدة من طالب — ${s.name}`)}`}
            target="_blank" rel="noreferrer"
            className="block text-center text-[11px] font-bold text-muted-foreground underline underline-offset-2 hover:text-foreground py-1.5"
          >
            واتساب السنتر: <span dir="ltr">{s.center.whatsapp}</span>
          </a>
        </div>
      )}

      {/* ===== bottom nav، تابات: الرئيسية / جدولي / الإعلانات / الرسائل ===== */}
      <nav className="fixed bottom-0 inset-x-0 z-40 nk-portal-nav border-t md:inset-y-0 md:bottom-auto md:end-auto md:start-0 md:w-16 md:border-t-0 md:border-e" style={{ paddingBottom: "max(env(safe-area-inset-bottom), 4px)" }} aria-label="تنقل الطالب">
        <div className="mx-auto max-w-lg grid grid-cols-4 h-16 md:max-w-none md:grid-cols-1 md:h-auto md:grid-rows-4 md:gap-1.5 md:py-3">
          {([
              { id: "home", label: "الرئيسية", icon: <Home className="w-5 h-5" /> },
              { id: "schedule", label: "جدولي", icon: <CalendarDays className="w-5 h-5" /> },
              { id: "announcements", label: "الإعلانات", icon: <Megaphone className="w-5 h-5" /> },
              { id: "messages", label: "الرسائل", icon: <MessageSquareText className="w-5 h-5" />, badge: unread },
            ] as { id: TabId; label: string; icon: React.ReactNode; badge?: number }[]
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "relative flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition",
                tab === t.id ? "nk-brand-text" : "text-muted-foreground",
              )}
            >
              <span key={tab === t.id ? `${t.id}-on` : `${t.id}-off`} className={cn("grid place-items-center", tab === t.id && "nk-anim-tab")}>
                {t.icon}
              </span>
              <span>{t.label}</span>
              {t.badge ? t.badge > 0 && (
                <span className="absolute top-1.5 start-1/2 -translate-x-1/2 ms-3.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 text-white text-[10px] font-extrabold grid place-items-center px-1 nk-num">
                  {t.badge}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </nav>

      {/* ===== زرار سكان الحضور العائم + الشيت، بس لو المسح الذاتي مفعّل في المركز ===== */}
      {caps.student_self_scan.enabled && caps.dynamic_qr.enabled && (
        <>
          <PortalScanFab onClick={() => setScanOpen(true)} />
          <PortalScanSheet
            open={scanOpen}
            onOpenChange={setScanOpen}
            onDone={() => { void refreshHome(); }}
          />
        </>
      )}

      {/* ===== الجولة التعليمية (أول دخول) + زرار المساعدة (مدرك للدور والقدرات) ===== */}
      <Tour steps={STUDENT_TOUR} open={tourOpen} initialStep={tourStart} onStepChange={(i) => saveTourLocal(studentTourScope, { step: i })} onClose={skipTour} onFinish={finishTour} onNavigate={(v) => setTab(v as TabId)} />
      <HelpButton view="student-portal" viewLabel="بورتال الطالب" role="STUDENT" caps={caps} />
    </div>
  );
}

// ============================= Login =============================

function PortalLogin({ onSuccess, qrNotice }: { onSuccess: () => void; qrNotice?: string | null }) {
  const [code, setCode] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  // لينك الدخول الفوري (بعد التسجيل من الموقع) انتهى أو اتستخدم — brief الإنتاج D
  const [entryNotice, setEntryNotice] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("entry") === "failed") {
      setEntryNotice(true);
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const c = normalizeDigits(code).replace(/\D/g, "");
    // تسجيل أرقام ذكي: أي صيغة (بدون صفر / دولية / عربية) بتتطبّع للوطني قبل الإرسال
    const p = smartPhoneDigits(phone);
    if (c.length !== 5) {
      toast.error("اكتب كود الطالب، 5 أرقام (من كارته أو من الاستقبال).");
      return;
    }
    if (p.length !== 11) {
      toast.error("اكتب رقم الموبايل المتسجّل عند السنتر (بتاع الطالب أو ولي الأمر)، 11 رقم.");
      return;
    }
    setBusy(true);
    try {
      await papi("/api/portal", { method: "POST", body: { action: "login", code: c, phone: p } });
      onSuccess();
    } catch {
      /* toast shown */
    } finally {
      setBusy(false);
    }
  }

  return (
    <main data-scheme="light" className="min-h-screen flex flex-col items-center justify-center p-4 relative overflow-hidden nk-safe-top">
      {qrNotice && (
        <div className="w-full max-w-sm mb-4 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-900" role="alert" dir="rtl">
          <p className="text-sm font-extrabold leading-relaxed m-0">{qrNotice}</p>
        </div>
      )}
      {entryNotice && (
        <div className="w-full max-w-sm mb-4 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-900" role="alert" dir="rtl">
          <p className="text-sm font-extrabold leading-relaxed m-0">
            لينك الدخول الفوري انتهى أو اتستخدم من قبل — سجّل عادي بالكود ورقم الموبايل تحت.
          </p>
        </div>
      )}
      <div aria-hidden className="pointer-events-none absolute -top-24 -start-24 w-96 h-96 rounded-full opacity-[0.16] nk-brand-bg blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-32 -end-24 w-[28rem] h-[28rem] rounded-full opacity-[0.12] nk-brand-bg blur-3xl" />

      <div className="w-full max-w-sm z-10">
        <div className="flex flex-col items-center gap-3 mb-6 text-center">
          <AlNokhbaMark size={56} />
          <div>
            <h1 className="text-2xl font-extrabold mt-1">بورتال الطالب</h1>
            <p className="text-sm text-muted-foreground mt-1">كودك + رقم موبايلك، وبيتفتح على طول</p>
          </div>
        </div>

        <form onSubmit={submit} className="nk-glass rounded-3xl p-6 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="pcode" className="text-sm font-bold flex items-center gap-1.5">
              <UserRound className="w-4 h-4 text-muted-foreground" /> كود الطالب
            </label>
            <input
              id="pcode"
              dir="ltr"
              inputMode="numeric"
              maxLength={5}
              className="flex h-12 w-full rounded-xl border border-input bg-card px-4 text-center text-lg font-extrabold tracking-[0.3em] nk-num focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="00000"
              value={code}
              autoComplete="off"
              onChange={(e) => setCode(normalizeDigits(e.target.value).replace(/\D/g, "").slice(0, 5))}
              disabled={busy}
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="pphone" className="text-sm font-bold flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-muted-foreground" /> رقم الموبايل
            </label>
            <SmartPhoneInput id="pphone" value={phone} onChange={setPhone} disabled={busy} className="[&>input]:h-12 [&>input]:text-base" />
            <p className="text-[10px] font-bold text-muted-foreground">رقم الطالب أو ولي الأمر المتسجّل عند السنتر، بأي صيغة (+20 لوحدها).</p>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="nk-brand-bg w-full h-12 rounded-xl text-white font-extrabold text-base flex items-center justify-center gap-2 shadow-lg transition active:scale-[0.99] disabled:opacity-60"
          >
            {busy ? <span className="w-5 h-5 rounded-full border-[3px] border-white/60 border-t-white animate-spin" /> : <LogIn className="w-5 h-5" />}
            {busy ? "جاري الدخول..." : "دخول"}
          </button>
        </form>

        <p className="text-center text-[11px] text-muted-foreground mt-5 flex items-center justify-center gap-1.5">
          <QrCode className="w-3.5 h-3.5" /> هتلاقي كودك وQR بتاعك جوه البورتال
        </p>
      </div>
    </main>
  );
}

// ============================= Home =============================

function PortalHome({ data, onGoTab, onRefresh, refreshing, caps }: {
  data: HomeData; onGoTab: (t: TabId) => void; onRefresh: () => void; refreshing: boolean; caps: CapabilityMap;
}) {
  const s = data.student!;
  const first = s.name.split(" ")[0];
  const nl = data.nextLesson;
  // الرصيد من الداتابيز بالقروش (100 قرش = جنيه)، بنحوّله جنيه للعرض
  const bal = Math.round(data.balance) / 100;
  const balText = bal > 0 ? `${fmtEgp(bal)} ج` : bal < 0 ? `${fmtEgp(Math.abs(bal))} ج` : "0 ج";

  return (
    <div className="space-y-4 nk-anim-stagger">
      {/* greeting */}
      <div>
        <h2 className="text-2xl font-extrabold">أهلاً يا <span className="nk-brand-text">{first}</span></h2>
        {s.gradeName && <p className="text-sm text-muted-foreground font-bold mt-0.5">{s.gradeName}</p>}
      </div>

      {/* رصيد الطالب — tints داكنة أصلًا (البورتال مش بيشيل dark: variants جوا data-scheme=light) */}
      <section data-tour="portal-balance" className={cn(
        "rounded-2xl border p-4 flex items-center gap-3",
        bal > 0 ? "bg-emerald-500/10 border-emerald-500/25" :
        bal < 0 ? "bg-orange-500/10 border-orange-500/25" :
        "nk-card",
      )}>
        <span className={cn(
          "w-11 h-11 rounded-xl grid place-items-center shrink-0",
          bal > 0 ? "bg-emerald-500/15 text-emerald-300" :
          bal < 0 ? "bg-orange-500/15 text-orange-300" :
          "bg-muted text-muted-foreground",
        )}>
          <Wallet className="w-5 h-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-xs font-extrabold text-muted-foreground">رصيدك في السنتر</h3>
          <p
            key={Math.round(data.balance)}
            className={cn(
              "nk-num font-extrabold text-xl mt-0.5 nk-anim-num",
              bal > 0 ? "text-emerald-300" : bal < 0 ? "text-orange-300" : "text-foreground",
            )}
          >
            {balText}{" "}
            <span className={cn(
              "text-[10px] font-bold ms-2 align-middle",
              bal > 0 ? "text-emerald-300" : bal < 0 ? "text-orange-300" : "text-muted-foreground",
            )}>
              {bal > 0 ? "رصيد ليك" : bal < 0 ? "مستحق عليك" : "متوازن"}
            </span>
          </p>
          <p className="text-[10px] font-bold text-muted-foreground mt-1 leading-relaxed">
            {bal > 0 ? "بيتخصم تلقائيًا من سعر الحصص." :
             bal < 0 ? "سدّده في الاستقبال وقت دخولك." :
             "بيتحسب تلقائيًا من الدفعات والحصص."}
          </p>
        </div>
        {/* زرار التحديث، يجيب الرصيد الحالي من السنتر علطول */}
        <button
          onClick={() => onRefresh()}
          disabled={refreshing}
          aria-label="تحديث الرصيد"
          title="حدّث الرصيد"
          className={cn(
            "shrink-0 w-10 h-10 rounded-xl grid place-items-center border transition active:scale-90 disabled:opacity-60",
            bal > 0 ? "border-emerald-200 bg-white/80 text-emerald-700" :
            bal < 0 ? "border-orange-200 bg-white/80 text-orange-700" :
            "border-border bg-white/80 text-muted-foreground hover:text-foreground",
          )}
        >
          <RefreshCw className={cn("w-4.5 h-4.5", refreshing && "animate-spin")} />
        </button>
      </section>

      {/* نظرة التقدم، حضور */}
      {data.progress && data.progress.attendanceRate != null && (
        <section className="nk-card nk-anim-lift rounded-2xl p-4">
          <h3 className="text-xs font-extrabold text-muted-foreground mb-3 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 nk-brand-text" /> تقدمك آخر 30 يوم
          </h3>
          <div className="rounded-xl border border-border bg-muted/30 p-3 text-center">
            <p className="nk-num font-black text-2xl nk-brand-text">{data.progress.attendanceRate}<span className="text-sm">%</span></p>
            <p className="text-[10px] font-bold text-muted-foreground mt-0.5">نسبة الحضور</p>
            <p className="text-[10px] font-bold text-muted-foreground/70">
              {data.progress.sessionsAttended} من {data.progress.sessionsTotal} حصة
            </p>
          </div>
        </section>
      )}

      {/* §11 كشف حساب — آخر 20 حركة من الليدجر (نفس مصدر الرصيد بالظبط) */}
      {Array.isArray(data.recentTxns) && data.recentTxns.length > 0 && (
        <section className="nk-card nk-anim-lift rounded-2xl p-4">
          <h3 className="text-xs font-extrabold text-muted-foreground mb-3 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 nk-brand-text" /> كشف الحساب (آخر {data.recentTxns.length} حركة)
          </h3>
          <ul className="divide-y">
            {data.recentTxns.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="text-xs font-extrabold">
                    {t.type === "PAYMENT" ? "دفع" : t.type === "REFUND" ? "استرداد" : t.type === "CHARGE" ? "تحميل حصة" : "تسوية"}
                    {t.method ? ` · ${t.method}` : ""}
                  </p>
                  {t.reason && <p className="text-[10px] text-muted-foreground truncate">{t.reason}</p>}
                </div>
                <span className={cn("nk-num text-sm font-black shrink-0", t.amount >= 0 ? "text-emerald-400" : "text-rose-400")}>
                  {t.amount >= 0 ? "+" : "−"}{Math.abs(Math.round(t.amount)) / 100} ج
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* next lesson */}
      <section className="nk-card nk-anim-lift rounded-2xl p-4">
        <h3 className="text-xs font-extrabold text-muted-foreground mb-2">أقرب حصة</h3>
        {nl ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-lg">{nl.subject}</span>
              <span className={cn(
                "text-[11px] font-extrabold rounded-full px-2.5 py-1",
                nl.isNow ? "nk-brand-bg text-white" : nl.isToday ? "bg-amber-500/12 text-amber-300 border border-amber-500/25" : "bg-muted text-muted-foreground",
              )}>
                {nl.isNow ? "شغالة دلوقتي" : nl.isToday ? "النهاردة" : nl.dayName}
              </span>
            </div>
            <p className="text-sm text-muted-foreground font-bold mt-1">
              {formatDateAR(nl.date)} · {nl.dayName} · {formatTime12(nl.startTime)}، {formatTime12(nl.endTime)}
            </p>
            <p className="text-xs text-muted-foreground font-semibold mt-1 flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {formatTime12(nl.startTime)}</span>
              {nl.teacher && <span>· مستر {nl.teacher.split(" ")[0]}</span>}
              {nl.room && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> {nl.room}</span>}
            </p>
          </>
        ) : (
          <p className="text-sm font-bold text-muted-foreground py-2">مفيش حصص في جدولك حاليًا، راجع الاستقبال.</p>
        )}
      </section>

      {/* QR، دايمًا في المتناول (بس لو كروت الطلاب مفعّلة في المركز) */}
      {caps.static_qr.enabled && (
      <section data-tour="portal-qr" className="nk-card nk-anim-lift rounded-2xl p-5 text-center relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute -top-16 -end-16 w-40 h-40 rounded-full opacity-[0.08] nk-brand-bg blur-2xl" />
        <h3 className="font-extrabold text-base mb-1">كود الطالب</h3>
        <p className="text-[11px] text-muted-foreground font-bold mb-3">ورّي الـ QR ده عند دخول السنتر</p>
        <div className="mx-auto w-44 h-44 rounded-2xl border-2 border-border bg-background p-2 shadow-sm">
          <img src={s.qrDataUrl} alt={`QR ${s.code}`} className="w-full h-full object-contain" />
        </div>
        <div className="mt-3 flex items-center justify-center gap-2">
          <span className="text-sm font-bold text-muted-foreground">الكود:</span>
          <span className="nk-num text-2xl font-extrabold tracking-[0.25em]" dir="ltr">{s.code}</span>
        </div>
      </section>
      )}

      {/* messages shortcut */}
      <button
        onClick={() => onGoTab("messages")}
        className={cn(
          "w-full rounded-2xl border p-4 flex items-center justify-between gap-2 transition active:scale-[0.99]",
          data.unread > 0 ? "bg-amber-500/10 border-amber-500/25" : "nk-card",
        )}
      >
        <span className="flex items-center gap-2.5 font-extrabold text-sm">
          <MessageSquareText className={cn("w-5 h-5", data.unread > 0 ? "text-amber-600" : "text-muted-foreground")} />
          {data.unread > 0 ? `${data.unread} رسائل جديدة` : "الرسائل"}
        </span>
        <ChevronLeft className="w-4 h-4 text-muted-foreground" />
      </button>

      {/* آخر إعلان */}
      <section className="nk-card nk-anim-lift rounded-2xl p-4">
        <h3 className="text-xs font-extrabold text-muted-foreground mb-2">آخر إعلان</h3>
        {data.lastAnnouncement ? (
          <button onClick={() => onGoTab("announcements")} className="text-start w-full">
            <p className="font-extrabold text-sm flex items-center gap-1.5"><Megaphone className="w-4 h-4 shrink-0" />{data.lastAnnouncement.title}</p>
            <p className="text-xs text-muted-foreground font-semibold mt-1 line-clamp-2 leading-relaxed">{data.lastAnnouncement.body}</p>
            <p className="text-[10px] font-bold nk-brand-text mt-1.5">شوف كل الإعلانات ←</p>
          </button>
        ) : (
          <p className="text-sm font-bold text-muted-foreground">مفيش إعلانات جديدة.</p>
        )}
      </section>
    </div>
  );
}

// ============================= Schedule (جدولي) =============================

const SUBJECT_TINTS = [
  "bg-emerald-500/10 text-emerald-300 border-emerald-500/20",
  "bg-sky-500/10 text-sky-300 border-sky-500/20",
  "bg-violet-500/10 text-violet-300 border-violet-500/20",
  "bg-orange-500/10 text-orange-300 border-orange-500/20",
  "bg-rose-500/10 text-rose-300 border-rose-500/20",
  "bg-teal-500/10 text-teal-300 border-teal-500/20",
];
function subjectTint(subject: string): string {
  let h = 0;
  for (const ch of subject) h = (h * 31 + ch.charCodeAt(0)) % 997;
  return SUBJECT_TINTS[h % SUBJECT_TINTS.length];
}

function PortalSchedule() {
  const [data, setData] = useState<WeekData | null>(null);

  useEffect(() => {
    papi<WeekData>("/api/portal/schedule", { silent: true }).then(setData).catch(() => {});
  }, []);

  if (!data) return <CenterSpinner />;

  const nextMap = new Set<string>();
  if (data.nextLesson) {
    const nl = data.nextLesson;
    for (const d of data.week) {
      for (const l of d.lessons) {
        if (l.subject === nl.subject && l.startTime === nl.startTime && (nl.isToday ? d.isToday : d.dayName === nl.dayName)) {
          nextMap.add(`${d.dow}-${l.startTime}-${l.subject}`);
        }
      }
    }
  }

  return (
    <div className="space-y-3">
      <h2 className="text-xl font-extrabold">جدولي</h2>

      {data.empty ? (
        <div className="nk-card rounded-2xl p-6 text-center">
          <CalendarDays className="w-10 h-10 mx-auto text-muted-foreground mb-2" />
          <p className="font-bold text-sm">لسه مفيش جدول، بمجرد ما الاستقبال يسجلك في مجموعة، الجدول هيظهر هنا تلقائيًا.</p>
        </div>
      ) : (
        <>
          {data.nextLesson && (
            <p className="text-[11px] font-bold text-muted-foreground bg-muted/60 border border-border rounded-xl px-3 py-2">
              جدولك بيتحدث تلقائيًا من مجموعاتك، {data.subjects.join("، ")}
            </p>
          )}
          {data.week.map((d) => (
            <section key={d.dow} className={cn(
              "rounded-2xl border p-3.5",
              d.isToday ? "nk-brand-bg-soft border-[color-mix(in_srgb,var(--c-primary)_30%,white)]" : "nk-card",
            )}>
              <div className="flex items-center justify-between mb-2">
                <h3 className={cn("font-extrabold text-sm", d.isToday && "nk-brand-text")}>{d.dayName}</h3>
                {d.isToday && <span className="nk-brand-bg text-white text-[10px] font-extrabold rounded-full px-2 py-0.5">النهاردة</span>}
              </div>
              {d.lessons.length === 0 ? (
                <p className="text-xs font-bold text-muted-foreground py-1">لا توجد حصة</p>
              ) : (
                <div className="space-y-2">
                  {d.lessons.map((l, i) => {
                    const isNext = nextMap.has(`${d.dow}-${l.startTime}-${l.subject}`);
                    return (
                      <div
                        key={i}
                        className={cn(
                          "rounded-xl border p-3 flex items-center gap-3",
                          subjectTint(l.subject),
                          l.isPast && "opacity-50",
                          isNext && "ring-2 ring-[color:var(--c-primary)]",
                        )}
                      >
                        <span className="nk-num font-extrabold text-sm whitespace-nowrap" dir="ltr">{formatTime12(l.startTime)}</span>
                        <span className="text-2xl leading-none grid place-items-center"><BookOpen className="w-6 h-6" /></span>
                        <div className="min-w-0 flex-1">
                          <p className="font-extrabold text-sm truncate">{l.subject}</p>
                          <p className="text-[10px] font-bold opacity-75 truncate">
                            {l.teacher ? `مستر ${l.teacher.split(" ")[0]}` : l.groupName}
                            {l.room ? ` · ${l.room}` : ""}
                          </p>
                        </div>
                        {l.isNow && <span className="nk-brand-bg text-white text-[9px] font-extrabold rounded-full px-1.5 py-0.5 shrink-0">دلوقتي</span>}
                        {isNext && <span className="nk-brand-bg text-white text-[9px] font-extrabold rounded-full px-1.5 py-0.5 shrink-0">الجاية</span>}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
}

// ============================= Push مشترك (برومبت الدخول + تاب الرسايل) =============================

export type PortalPushState = "granted" | "default" | "denied" | "unsupported" | "ios-browser" | "enabling";

/** حالة صلاحية الإشعارات دلوقتي، آمنة على السيرفر (كل الفحوصات browser-side) */
export function currentPushState(): PortalPushState {
  if (typeof Notification === "undefined" || !("serviceWorker" in navigator)) {
    if (isIOS() && !isStandalone()) return "ios-browser";
    return "unsupported";
  }
  const p = Notification.permission;
  return p === "granted" ? "granted" : p === "denied" ? "denied" : "default";
}

/**
 * تفعيل التنبيهات، صلاحية المتصفح + اشتراك الخادم. بيرجّع الحالة الجديدة.
 * (المنطق الموحّد للبرومبت الفوري عند الدخول ولزرار تاب الرسايل)
 */
export async function enablePortalPush(): Promise<PortalPushState> {
  const before = currentPushState();
  if (before === "ios-browser" || before === "unsupported") return before;
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return "denied";
  } catch { return "denied"; }
  try {
    const keys = await papi<{ publicKey: string | null }>("/api/portal/push", { silent: true });
    if (keys.publicKey) {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keys.publicKey) as unknown as BufferSource,
      });
      await papi("/api/portal/push", { method: "POST", body: { subscription: sub.toJSON() } });
    }
  } catch { /* الصلاحية اتحصلت، الاشتراك ممكن يتظبط من تاب الرسايل بعدين */ }
  return "granted";
}

// ============================= Messages (الرسائل، إعلانات + إشعارات في مكان واحد) =============================

// آيفون؟ (الآيباد بيتنكر إنه ماك، بنكشفه باللمس)
function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
// شغال كتطبيق مثبت (الشاشة الرئيسية)؟
function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches
    || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

function PortalMessages({ onUnread }: { onUnread: (n: number) => void }) {
  const [data, setData] = useState<MessagesData | null>(null);
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  // §10 فئات الرسائل — الكل / الجدول / الحضور / المالية / الإعلانات / دراسية
  const [cat, setCat] = useState<string>("all");

  const load = useCallback(async () => {
    try {
      const d = await papi<MessagesData>("/api/portal/notifications", { silent: true });
      setData(d);
      onUnread(d.unread);
    } catch { /* ignore */ }
  }, [onUnread]);

  useEffect(() => { load(); }, [load]);
  // رسالة جديدة وصلت (push أو فحص دوري) → حدّث الفيد فورًا
  useEffect(() => {
    const onRefresh = () => load();
    window.addEventListener("nk-portal-refresh", onRefresh);
    return () => window.removeEventListener("nk-portal-refresh", onRefresh);
  }, [load]);
  useEffect(() => {
    if (typeof Notification !== "undefined") {
      setPushOn(Notification.permission === "granted");
    }
  }, []);

  async function markAll() {
    try {
      await papi("/api/portal/notifications", { method: "POST", body: { action: "readAll" } });
      load();
    } catch { /* toast */ }
  }

  async function openMessage(id: string) {
    try {
      await papi("/api/portal/notifications", { method: "POST", body: { action: "read", id }, silent: true });
      load();
    } catch { /* ignore */ }
  }

  /** تفعيل التنبيهات، اختياري تمامًا، الرفض مش بيأثر على أي حاجة */
  async function enablePush() {
    if (typeof Notification === "undefined" || !("serviceWorker" in navigator)) {
      // آيفون سفاري جوّه المتصفح: التنبيهات محتاجة تضاف للشاشة الرئيسية الأول (iOS 16.4+)
      if (isIOS() && !isStandalone()) {
        toast.info("على الآيفون: دوس زرار المشاركة ← «إضافة إلى الشاشة الرئيسية» ← افتح التطبيق من الأيقونة ← فعّل التنبيهات من هنا.", { duration: 8000 });
        return;
      }
      toast.info("المتصفح ده مش بيدعم التنبيهات، البورتال شغال من غيرها عادي.");
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        toast.info("تمام، البورتال هيشتغل عادي، والرسايل هتفضل جوّه التطبيق بس.");
        setPushOn(false);
        return;
      }
      const keys = await papi<{ publicKey: string | null }>("/api/portal/push", { silent: true });
      if (!keys.publicKey) throw new Error("no key");
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keys.publicKey) as unknown as BufferSource,
      });
      await papi("/api/portal/push", { method: "POST", body: { subscription: sub.toJSON() } });
      setPushOn(true);
      toast.success("تم تفعيل التنبيهات");
    } catch {
      toast.error("حصلت مشكلة في تفعيل التنبيهات، جرب تاني بعدين.");
    }
  }

  if (!data) return <CenterSpinner />;

  const todayStr = new Date().toISOString().slice(0, 10);
  // §10 فلترة بالفئة — category جاي من السيرفر مع كل إشعار
  const CATS: [string, string][] = [
    ["all", "الكل"], ["schedule", "الجدول"], ["attendance", "الحضور"],
    ["finance", "المالية"], ["study", "دراسية"], ["announcements", "الإعلانات"],
  ];
  const byCat = cat === "all" ? data.notifications : data.notifications.filter((n) => (n as { category?: string }).category === cat || (cat === "announcements" && !(n as { category?: string }).category));
  const todayItems = byCat.filter((n) => n.createdAt.slice(0, 10) === todayStr);
  const olderItems = byCat.filter((n) => n.createdAt.slice(0, 10) !== todayStr);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xl font-extrabold">الرسائل</h2>
        {data.unread > 0 && (
          <button
            onClick={markAll}
            className="text-xs font-extrabold nk-brand-text border border-[color-mix(in_srgb,var(--c-primary)_35%,white)] rounded-full px-3 py-1.5 bg-card flex items-center gap-1.5 active:scale-[0.98]"
          >
            <CheckCheck className="w-3.5 h-3.5" /> تحديد الكل كمقروء
          </button>
        )}
      </div>

      {/* §10 فئات الرسائل */}
      <div className="flex gap-1.5 overflow-x-auto nk-scroll pb-0.5">
        {CATS.map(([k, label]) => (
          <button key={k} onClick={() => setCat(k)}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-xs font-extrabold whitespace-nowrap transition border",
              cat === k ? "nk-brand-bg text-white border-transparent" : "border-border bg-card hover:bg-muted",
            )}>
            {label}
          </button>
        ))}
      </div>

      {/* تنبيهات الموبايل — سطر صغير تحت الرسايل بدل الزرار الكبير فوقها (مراجعة 28/12 بند ١٤) */}
      {pushOn === false && (
        <>
          <button
            onClick={enablePush}
            className="w-full text-center text-[11.5px] font-bold text-muted-foreground hover:text-foreground py-2.5 underline underline-offset-2"
          >
            فعّل تنبيهات الموبايل — إشعار بصوت يوصلك حتى لو الموقع مقفول.
          </button>
          {isIOS() && !isStandalone() && (
            <p className="text-[10.5px] font-bold text-muted-foreground text-center leading-relaxed px-3">
              على الآيفون: التنبيهات بتشتغل لما تضيف التطبيق للشاشة الرئيسية الأول (زرار المشاركة في سفاري ← «إضافة إلى الشاشة الرئيسية»).
            </p>
          )}
        </>
      )}

      {data.notifications.length === 0 ? (
        <div className="nk-card rounded-2xl p-6 text-center">
          <MessageSquareText className="w-10 h-10 mx-auto text-muted-foreground mb-2" />
          <p className="font-bold text-sm">إعلانات السنتر بتظهر هنا أول ما تتبعت — لسه مفيش رسايل وصلتلك.</p>
        </div>
      ) : (
        <>
          {todayItems.length > 0 && (
            <Section title="اليوم">
              {todayItems.map((n) => (
                <MessageCard key={n.id} n={n} onOpen={openMessage} />
              ))}
            </Section>
          )}
          {olderItems.length > 0 && (
            <Section title="سابقًا">
              {olderItems.map((n) => (
                <MessageCard key={n.id} n={n} onOpen={openMessage} />
              ))}
            </Section>
          )}
        </>
      )}
    </div>
  );
}

/**
 * كارت الرسالة، نفس شكل الإعلان اللي المدير/الاستقبال بينشروه:
 * عنوان بارز + نص + سطر ميتا (الجمهور · المرسل · الوقت) + نقطة جديد.
 * النص/الميتا زرار واحد (الضغط = تعليم كمقروء)، والصور بره الزرار —
 * ضغط الصورة بيفتح العارض بزوم من غير ما يلمس سلوك الكارت (ممنوع button جوه button).
 */
function MessageCard({ n, onOpen }: { n: MessagesData["notifications"][number]; onOpen: (id: string) => void }) {
  const isAnn = n.type === "ANNOUNCEMENT";
  const hasImages = isAnn && !!n.images && n.images.length > 0;
  return (
    <div
      className={cn(
        "w-full rounded-2xl border p-4 transition",
        n.read ? "nk-card" : "bg-amber-500/10 border-amber-500/25",
      )}
    >
      <button
        type="button"
        onClick={() => onOpen(n.id)}
        className="w-full text-start flex items-start gap-3 transition active:scale-[0.99]"
      >
        <span className="text-xl leading-none mt-0.5 shrink-0">{notifIcon(n.type)}</span>
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2 flex-wrap">
            {isAnn && <Megaphone className="w-4 h-4 shrink-0" />}
            <span className="font-extrabold text-sm">{n.title}</span>
            {!n.read && <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" aria-label="جديد" />}
          </span>
          <span className="block text-sm font-semibold text-foreground/80 mt-1.5 leading-relaxed whitespace-pre-line">{n.body}</span>
          <span className="block text-[10px] font-bold text-muted-foreground mt-2.5 flex items-center gap-1.5 flex-wrap">
            {isAnn && n.announcement && (
              <>
                <span className="nk-brand-bg-soft nk-brand-text rounded-full px-2 py-0.5">{n.announcement.audienceName}</span>
                <span>· من {n.announcement.senderName}</span>
              </>
            )}
            {!isAnn && <span className="nk-brand-bg-soft nk-brand-text rounded-full px-2 py-0.5">{n.typeMeta.label}</span>}
            <span>· {timeAgo(n.createdAt)}</span>
          </span>
        </span>
      </button>
      {hasImages && (
        <div className="mt-2.5">
          <AnnouncementImages images={n.images!} title={n.title} />
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-extrabold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

// ============================= Announcements (الإعلانات، قسم مستقل) =============================

function PortalAnnouncements() {
  const [data, setData] = useState<PortalAnnouncementItem[] | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await papi<{ announcements: PortalAnnouncementItem[] }>("/api/portal/announcements", { silent: true });
      setData(d.announcements ?? []);
    } catch { /* ignore، الشاشة بتعيد المحاولة مع أي refresh */ }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- نمط portal القياسي: جلب أولي، setState بيحصل بعد الـ await مش مزامنة
    load();
  }, [load]);
  // إعلان جديد وصل (push أو فحص دوري) → حدّث الفيد فورًا
  useEffect(() => {
    const onRefresh = () => load();
    window.addEventListener("nk-portal-refresh", onRefresh);
    return () => window.removeEventListener("nk-portal-refresh", onRefresh);
  }, [load]);

  if (!data) return <CenterSpinner />;

  return (
    <div className="space-y-3">
      <h2 className="text-xl font-extrabold">الإعلانات</h2>
      {data.length === 0 ? (
        <div className="nk-card rounded-2xl p-6 text-center">
          <Megaphone className="w-10 h-10 mx-auto text-muted-foreground mb-2" />
          <p className="font-bold text-sm">مفيش إعلانات لسه، إعلانات السنتر بتاعتك هتظهر هنا.</p>
        </div>
      ) : (
        data.map((a) => <AnnouncementCard key={a.id} a={a} />)
      )}
    </div>
  );
}

/**
 * كارت إعلان الطالب: العنوان + النص + الصور (لو لسه شغالة) + الناشر + التاريخ.
 * الصورة المنتهية بتظهر placeholder واضح، النص بيفضل موجود دايمًا.
 * الصور بتتجيب من راوت مصادق (كوكي البورتال)، مفيش روابط عامة.
 */
function AnnouncementCard({ a }: { a: PortalAnnouncementItem }) {
  return (
    <article className="nk-card rounded-2xl p-4 space-y-2.5">
      <p className="font-extrabold text-sm leading-snug flex items-center gap-1.5"><Megaphone className="w-4 h-4 shrink-0" />{a.title}</p>
      <p className="text-sm font-semibold text-foreground/80 leading-relaxed whitespace-pre-line">{a.body}</p>
      <AnnouncementImages images={a.images} title={a.title} />
      <p className="text-[10px] font-bold text-muted-foreground flex items-center gap-1.5 flex-wrap">
        <span className="nk-brand-bg-soft nk-brand-text rounded-full px-2 py-0.5">{a.audienceName}</span>
        <span>من {a.createdByName}</span>
        <span>{timeAgo(a.createdAt)}</span>
      </p>
    </article>
  );
}

// ============================= helpers =============================

/** جنيه → نص مرتب: 5 / 12.5 / 1,250 */
function fmtEgp(n: number): string {
  return n.toLocaleString("en-EG", { maximumFractionDigits: 2 });
}

/** جمع عربي مع الأعداد: ١ دقيقة / دقيقتين / ٥ دقايق / ١٥ دقيقة */
function unitAR(n: number, one: string, two: string, few: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${one}`;
}

function CenterSpinner() {
  return (
    <div className="py-10 space-y-3" aria-busy="true" aria-label="جاري التحميل">
      {/* سكيلتون شايمر، المكان بيتملأ بدل سبينر مركزي بارد */}
      <div className="nk-anim-shimmer h-24 rounded-2xl" />
      <div className="nk-anim-shimmer h-16 rounded-2xl" />
      <div className="nk-anim-shimmer h-40 rounded-2xl" />
      <div className="py-2 grid place-items-center">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </div>
    </div>
  );
}

function timeAgo(date: string): string {
  const d = new Date(date);
  const diff = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diff < 60) return "الآن";
  if (diff < 3600) return `من ${unitAR(Math.floor(diff / 60), "دقيقة", "دقيقتين", "دقايق")}`;
  if (diff < 86400) return `من ${unitAR(Math.floor(diff / 3600), "ساعة", "ساعتين", "ساعات")}`;
  return formatDateAR(date.slice(0, 10));
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}