"use client";

import { useEffect, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { WHATS_NEW, type WhatsNewEntry } from "@/config/whats-new";
import { readExtras } from "./flags";

/* ============================================================
   إشعارات التحديثات (NK+ What's New)
   - كارت «وصل تحديث جديد» بيظهر مرة واحدة لكل إصدار (localStorage)
   - بيتفتح كمان يدويًا من الإعدادات ← حزمة النخبة+ ← «شوف آخر التحديثات»
     (حدث nk-whats-new-open)
   - بياخد في الحسبان قفل whatsNew من الإعدادات (config + الجهاز)
   - التركيب: مرة واحدة في جذر التطبيق — نفس نمط DelightLayer
   - والجولة التعليمية أولوية: الكارت التلقائي بيتأجل والجولة شغّالة
     (واحدة ورا التانية مش مع بعض — طلب المالك 2026-11-30)
============================================================ */

const LS_SEEN = "nk_whats_new_seen_v1";
const OPEN_EVENT = "nk-whats-new-open";
const TOUR_STATE_EVENT = "nk-tour-state";

/* حالة الجولة الحية — بتتحدّث من حدث nk-tour-state (shell.tsx)
   decided: الجولة «حسمت» (فتحت أو قررت ما تفتحش) — الكارت التلقائي بيستنى القرار ده
   بدل مهلة ثابتة تضرب في سباق فتش السيرفر (ترتيب الجولة أولاً — طلب 3/12) */
let tourActive = false;
let tourDecided = false;
let decidedWaiters: (() => void)[] = [];
let deferredEntry: WhatsNewEntry | null = null;

/** ينفّذ فورًا لو الجولة حسمت، وإلا بيستنى القرار (مع مهلة أمان عند المنادي) */
function whenTourDecided(cb: () => void) {
  if (tourDecided) cb();
  else decidedWaiters.push(cb);
}

function lastSeenId(): string | null {
  try { return localStorage.getItem(LS_SEEN); } catch { return null; }
}

function markSeen(id: string) {
  try { localStorage.setItem(LS_SEEN, id); } catch { /* ignore */ }
}

/** افتح كارت التحديثات يدويًا (من الإعدادات مثلًا) */
export function openWhatsNew() {
  try { window.dispatchEvent(new CustomEvent(OPEN_EVENT)); } catch { /* ignore */ }
}

function fmtDateAR(iso: string): string {
  try {
    return new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));
  } catch { return iso; }
}

export function WhatsNewLayer() {
  const [entry, setEntry] = useState<WhatsNewEntry | null>(null);
  const [ready, setReady] = useState(false);
  const entryRef = useRef<WhatsNewEntry | null>(null);
  useEffect(() => { entryRef.current = entry; }, [entry]);

  // الأهلية: بعد أول تيك — نفس نمط flags (مفيش hydration mismatch)
  useEffect(() => {
    const t = setTimeout(() => setReady(readExtras().whatsNew), 0);
    return () => clearTimeout(t);
  }, []);

  // ظهور تلقائي مرة واحدة لو فيه تحديث جديد + فتح يدوي بالحدث
  useEffect(() => {
    if (!ready || typeof window === "undefined") return;
    const latest = WHATS_NEW[0];
    if (!latest) return;

    const showIfNew = () => {
      if (lastSeenId() !== latest.id) {
        // بيستنى قرار الجولة (فتحت/ما فتحتش) بحد أقصى 4 ثواني أمان —
        // لو الجولة شغّالة: يتأجل ويفتح بعدها (واحدة ورا التانية)
        let fired = false;
        const fire = () => {
          if (fired) return;
          fired = true;
          if (tourActive) { deferredEntry = latest; return; }
          setEntry(latest);
        };
        whenTourDecided(fire);
        setTimeout(fire, 4000);
      }
    };
    showIfNew();

    const onOpen = () => setEntry(WHATS_NEW[0] ?? null);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, [ready]);

  // توافق الجولة: بدأت؟ الكارت المفتوح يتقفل مؤقتًا (من غير تعليم مقروء).
  // خلصت/اتخطت؟ الكارت المؤجل بيفتح بعد مهلة قصيرة — واحدة ورا التانية.
  useEffect(() => {
    const onTourState = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean; decided?: boolean }>).detail ?? {};
      const active = !!detail.active;
      tourActive = active;
      if (detail.decided && !tourDecided) {
        tourDecided = true;
        const waiters = decidedWaiters;
        decidedWaiters = [];
        waiters.forEach((w) => w());
      }
      if (active) {
        if (entryRef.current) { deferredEntry = entryRef.current; setEntry(null); }
      } else if (deferredEntry && lastSeenId() !== deferredEntry.id) {
        const p = deferredEntry;
        deferredEntry = null;
        setTimeout(() => setEntry(p), 800);
      }
    };
    window.addEventListener(TOUR_STATE_EVENT, onTourState);
    return () => window.removeEventListener(TOUR_STATE_EVENT, onTourState);
  }, []);

  const dismiss = () => {
    if (entry) markSeen(entry.id);
    setEntry(null);
  };

  if (!ready || !entry) return null;

  return (
    <div
      role="dialog"
      aria-label="إشعار تحديث النظام"
      className="fixed bottom-4 start-4 z-[48] w-[min(92vw,380px)] nk-anim-view print:hidden"
      dir="rtl"
    >
      <div className="nk-card rounded-2xl shadow-2xl border-2 nk-brand-border p-4 relative overflow-hidden">
        {/* شريط علوي متدرج */}
        <div aria-hidden className="absolute top-0 inset-x-0 h-1.5 nk-brand-grad" />

        <div className="flex items-start justify-between gap-2 mt-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-9 h-9 rounded-xl nk-brand-grad text-white grid place-items-center shrink-0">
              <Sparkles className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h3 className="font-extrabold text-[13.5px] nk-brand-text leading-snug">{entry.emoji} {entry.title}</h3>
              <span className="block text-[10px] font-bold text-muted-foreground nk-num">{fmtDateAR(entry.date)}</span>
            </div>
          </div>
          <button onClick={dismiss} aria-label="إخفاء الإشعار"
            className="rounded-lg p-1 text-muted-foreground hover:text-foreground hover:bg-muted/70 transition shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        <ul className="mt-3 space-y-2">
          {entry.items.map((it, i) => (
            <li key={i} className="flex items-start gap-2 text-[12px] font-semibold text-foreground/90 leading-relaxed">
              <span aria-hidden className="nk-brand-text mt-0.5 shrink-0 text-[10px]">◆</span>
              <span className="min-w-0">{it}</span>
            </li>
          ))}
        </ul>

        <button onClick={dismiss}
          className="nk-btn-brand w-full h-10 rounded-xl font-extrabold text-[13px] mt-3.5">
          تمام، شكرًا 👌
        </button>
      </div>
    </div>
  );
}
