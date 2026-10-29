"use client";

import { useEffect, useState } from "react";
import { Printer, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, BRAND_DEFAULTS, type CenterInfo } from "./lib";
import { usePrint, PrintableCards, brandInk, brandOnLight } from "./print";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";

type CardData = {
  name: string; code: string; grade: string; group: string; qrDataUrl: string;
};

/** Printable bank-card-sized student card with center branding (85.6 × 53.98 mm) */
export function StudentCard({ card, center, index }: { card: CardData; center: CenterInfo | null; index: number }) {
  const primary = center?.primaryColor ?? BRAND_DEFAULTS.primary;
  const secondary = center?.secondaryColor ?? BRAND_DEFAULTS.secondary;
  const headerInk = brandInk(primary, secondary);
  return (
    <div className="nk-print-card relative shrink-0" style={{ width: "85.6mm", height: "53.98mm", borderRadius: "4.5mm", overflow: "hidden", border: "1px solid var(--card-line)", background: "var(--paper)", boxShadow: "var(--card-shadow)", color: "var(--card-title-ink)" }}>
      {/* brand header */}
      <div style={{ height: "13mm", background: `linear-gradient(120deg, ${primary}, ${secondary})`, display: "flex", alignItems: "center", gap: "2.5mm", padding: "0 4mm", color: headerInk }}>
        {center?.logo ? (
          <img src={center.logo} alt="" style={{ height: "8.5mm", width: "8.5mm", borderRadius: "2mm", objectFit: "cover", background: "var(--paper)", border: "0.4mm solid var(--on-brand-ring)" }} />
        ) : (
          /* لوجو النظام الأساسي على كارت الطالب */
          <img src="/logo.png?v=2" alt="" style={{ height: "8.5mm", width: "8.5mm", borderRadius: "2mm", objectFit: "contain", background: "var(--paper)", border: "0.4mm solid var(--on-brand-ring)", padding: "0.4mm" }} />
        )}
        <div style={{ lineHeight: 1.15 }}>
          <div style={{ fontSize: "3.6mm", fontWeight: 800 }}>{center?.name ?? "السنتر"}</div>
          <div style={{ fontSize: "2.2mm", fontWeight: 700, opacity: 0.85 }}>{center?.slogan ?? "AlNokhba Management"}</div>
        </div>
        <div style={{ marginInlineStart: "auto", fontSize: "2.2mm", fontWeight: 800, letterSpacing: "0.4mm", opacity: 0.85 }}>ALNOKHBA</div>
      </div>

      {/* body */}
      <div style={{ display: "flex", height: "calc(100% - 13mm - 8mm)", padding: "2.5mm 4mm", gap: "3mm", alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0, direction: "rtl" }}>
          <div style={{ fontSize: "4.1mm", fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{card.name}</div>
          <div style={{ fontSize: "2.8mm", color: "var(--card-ink)", fontWeight: 700, marginTop: "1mm" }}>
            {card.grade}{card.group ? ` · مجموعة ${card.group}` : ""}
          </div>
          <div style={{ marginTop: "2mm", display: "inline-flex", alignItems: "center", gap: "1.5mm", background: `color-mix(in srgb, ${primary} 12%, var(--paper))`, borderRadius: "2mm", padding: "1mm 2.5mm" }}>
            <span style={{ fontSize: "2.4mm", fontWeight: 800, color: brandOnLight(secondary) }}>كود الطالب</span>
            <span style={{ fontSize: "4.6mm", fontWeight: 900, letterSpacing: "1.2mm", color: brandOnLight(primary), fontVariantNumeric: "tabular-nums" }}>{card.code}</span>
          </div>
        </div>
        <img src={card.qrDataUrl} alt="QR" style={{ width: "26mm", height: "26mm", borderRadius: "2mm", border: "0.3mm solid var(--card-line)", padding: "0.6mm" }} />
      </div>

      {/* footer */}
      <div style={{ position: "absolute", bottom: 0, insetInline: 0, height: "8mm", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4mm", borderTop: "0.3mm solid var(--card-wash)", background: "var(--card-foot-wash)" }}>
        <span style={{ fontSize: "2.3mm", fontWeight: 700, color: "var(--card-ink)", direction: "rtl" }}>
          {center?.phone ? `☎ ${center.phone}` : ""}{center?.address ? ` · ${center.address.slice(0, 42)}` : ""}
        </span>
        <span style={{ fontSize: "2mm", color: "var(--card-ink-soft)", fontWeight: 700, letterSpacing: "0.3mm" }}>#{String(index + 1).padStart(3, "0")}</span>
      </div>
    </div>
  );
}

/** ضهر الكارت، تعليمات الاستخدام + بيانات التواصل (نفس مقاس وش الكارت بالظبط) */
export function StudentCardBack({ card, center }: { card: CardData; center: CenterInfo | null }) {
  const primary = center?.primaryColor ?? BRAND_DEFAULTS.primary;
  const secondary = center?.secondaryColor ?? BRAND_DEFAULTS.secondary;
  return (
    <div className="nk-print-card relative shrink-0" style={{ width: "85.6mm", height: "53.98mm", borderRadius: "4.5mm", overflow: "hidden", border: "1px solid var(--card-line)", background: "var(--paper)", boxShadow: "var(--card-shadow)", color: "var(--card-title-ink)", direction: "rtl" }}>
      {/* شريط مغناطيسي */}
      <div style={{ height: "8mm", marginTop: "4mm", background: `linear-gradient(120deg, ${primary}, ${secondary})` }} />

      {/* التعليمات + صندوق الكود */}
      <div style={{ display: "flex", gap: "3mm", padding: "3mm 4mm 0", alignItems: "flex-start" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "2.9mm", fontWeight: 800, marginBottom: "1.4mm" }}>تعليمات الكارت</div>
          {[
            "الكارت شخصي لصاحبه، مينفعش يتدى لحد تاني.",
            "الحضور بمسح الـ QR اللي في وش الكارت عند الاستقبال.",
            "لو الكارت ضاع كلّم الاستقبال فورًا لإصدار بديل.",
          ].map((tip, i) => (
            <div key={i} style={{ fontSize: "2.25mm", fontWeight: 700, color: "var(--card-ink)", display: "flex", gap: "1.2mm", marginBottom: "1mm", lineHeight: 1.35 }}>
              <span style={{ color: brandOnLight(secondary), fontWeight: 900 }}>•</span>
              <span>{tip}</span>
            </div>
          ))}
        </div>
        <div style={{ width: "26mm", background: `color-mix(in srgb, ${primary} 10%, var(--paper))`, borderRadius: "2mm", padding: "1.6mm 2.2mm", textAlign: "center" }}>
          <div style={{ fontSize: "2mm", fontWeight: 800, color: "var(--card-ink)" }}>كود الطالب</div>
          <div style={{ fontSize: "4.2mm", fontWeight: 900, letterSpacing: "0.9mm", color: brandOnLight(primary), fontVariantNumeric: "tabular-nums", lineHeight: 1.2 }}>{card.code}</div>
          <div style={{ fontSize: "1.9mm", fontWeight: 700, color: "var(--card-ink)", marginTop: "0.6mm", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{card.name}</div>
        </div>
      </div>

      {/* شريط التواصل تحت */}
      <div style={{ position: "absolute", bottom: 0, insetInline: 0, height: "9mm", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4mm", borderTop: "0.3mm solid var(--card-wash)", background: "var(--card-foot-wash)" }}>
        <span style={{ fontSize: "2.2mm", fontWeight: 700, color: "var(--card-ink)" }}>
          {center?.phone ? `☎ ${center.phone}` : ""}{center?.address ? ` · ${center.address.slice(0, 40)}` : ""}
        </span>
        <span style={{ fontSize: "2mm", color: "var(--card-ink-soft)", fontWeight: 800, letterSpacing: "0.3mm" }}>{center?.name ?? "السنتر"} · ALNOKHBA</span>
      </div>
    </div>
  );
}

export function StudentCardPrint({ open, onClose, studentIds, center }: {
  open: boolean; onClose: () => void; studentIds: string[]; center: CenterInfo | null;
}) {
  const [cards, setCards] = useState<CardData[] | null>(null);
  const [side, setSide] = useState<"front" | "back">("front");
  const print = usePrint();
  // reset stale cards when the dialog re-opens (render-time adjustment)
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setCards(null);
  }

  useEffect(() => {
    if (open && studentIds.length) {
      api<{ cards: CardData[] }>(`/api/students/${studentIds[0]}/card`, { method: "POST", body: { ids: studentIds }, silent: true })
        .then((d) => setCards(d.cards))
        .catch(() => {
          // fallback: single GET
          api<{ cards: CardData[] }>(`/api/students/${studentIds[0]}/card`)
            .then((d) => setCards(d.cards))
            .catch(() => setCards([]));
        });
    }
  }, [open, studentIds]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto nk-scroll">
        <DialogHeader>
          <DialogTitle>
            كروت الطلاب
            {!!cards && cards.length > 1 && (
              <span className="ms-2 text-sm font-bold text-muted-foreground nk-num">({cards.length} كارت)</span>
            )}
          </DialogTitle>
        </DialogHeader>
        {!cards ? (
          <div className="py-16 flex items-center justify-center"><Loader2 className="w-7 h-7 animate-spin text-muted-foreground" /></div>
        ) : cards.length === 0 ? (
          <p className="text-sm font-bold text-muted-foreground text-center py-8">مفيش كروت، راجع بيانات الطالب.</p>
        ) : (
          <div className="space-y-4">
            {/* وش / ضهر، معاينة */}
            <div className="flex items-center justify-center gap-1.5">
              {(["front", "back"] as const).map((sd) => (
                <button
                  key={sd}
                  onClick={() => setSide(sd)}
                  className={cn(
                    "rounded-full px-4 py-2 text-xs font-extrabold border transition active:scale-[0.98]",
                    side === sd ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground",
                  )}
                >
                  {sd === "front" ? "وش الكارت" : "ضهر الكارت"}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-4 justify-center">
              {cards.map((c, i) => side === "front"
                ? <StudentCard key={c.code} card={c} center={center} index={i} />
                : <StudentCardBack key={c.code} card={c} center={center} />)}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => print(
                  <PrintableCards cards={cards} center={center} />,
                  `كروت الطلاب، ${center?.name ?? "AlNokhba Management"}`,
                )}
                className="flex-1 min-w-[160px] nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3.5 shadow flex items-center justify-center gap-2 active:scale-[0.99]"
              >
                <Printer className="w-5 h-5" /> طباعة الوش
              </button>
              <button
                onClick={() => print(
                  <PrintableCards cards={cards} center={center} includeBacks />,
                  `كروت الطلاب وش + ضهر، ${center?.name ?? "AlNokhba Management"}`,
                )}
                className="flex-1 min-w-[160px] rounded-xl border-2 border-[color-mix(in_srgb,var(--c-primary)_35%,white)] bg-card nk-brand-text font-extrabold px-4 py-3.5 flex items-center justify-center gap-2 active:scale-[0.99]"
              >
                <Printer className="w-5 h-5" /> طباعة وش + ضهر
              </button>
              <button onClick={onClose} className="rounded-xl border border-border bg-card font-bold px-5">إغلاق</button>
            </div>
            <p className="text-[11px] text-muted-foreground font-semibold text-center">
              مقاس الكارت زي كارت البنك (85.6×54 مم)، اطبع على كارت PVC أو ورق مقوى. «وش + ضهر» بيطلع الأوشا الأول وبعدين الأضهر صفحة لوحدها.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
