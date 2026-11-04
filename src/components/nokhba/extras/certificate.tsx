"use client";

import { useEffect, useState } from "react";
import { Award, Printer, Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { usePrint, brandInk, brandOnLight } from "../print";
import { BRAND_DEFAULTS, normalizeCenterBranding, formatDateAR, todayStr } from "../lib";
import type { CenterInfo } from "../lib";

/* ============================================================
   📜 استوديو شهادات التفوق (NK+ certificates)
   - دايولوج اختيار نوع الشهادة + سبب + اسم الموقّع
   - PrintableCertificate بيتطبع بمحرك الطباعة المركزي
     (A4 عرضية Landscape بتصميم احترافي بهوية السنتر):
     إطار مزدوج + زوايا مزخرفة + علامة مائية + ختم + لمسة ذهبية
   - بيتنصّب من صفحة الطالب + من كارت نجم الأسبوع
============================================================ */

export type CertStudent = { id: string; name: string; code: string; grade?: string | null };

const CERT_TYPES = [
  { id: "EXCELLENCE", label: "تفوق دراسي", en: "CERTIFICATE OF EXCELLENCE", reason: "على تفوقه المتميز واجتهاده المثالي في دراسته" },
  { id: "ATTENDANCE", label: "حضور مثالي", en: "CERTIFICATE OF PERFECT ATTENDANCE", reason: "على انتظامه المثالي وحضوره الدائم بلا غياب" },
  { id: "ACHIEVEMENT", label: "إنجاز مميز", en: "CERTIFICATE OF ACHIEVEMENT", reason: "على إنجازه المتميز وتفانيه في العمل والمشاركة" },
  { id: "THANKS", label: "شكر وتقدير", en: "CERTIFICATE OF APPRECIATION", reason: "تقديرًا لسلويه القيمي وحُسن أخلاقه ومساهمته في تطوير مجموعته" },
] as const;

type CertTypeId = (typeof CERT_TYPES)[number]["id"];

export function CertificateDialog({ open, onOpenChange, student, center, presetReason }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  student: CertStudent;
  center?: CenterInfo | null;
  /** سبب جاهز (من نجم الأسبوع مثلًا) — بيتحط تلقائيًا مع النوع «حضور مثالي» */
  presetReason?: string;
}) {
  const [type, setType] = useState<CertTypeId>(presetReason ? "ATTENDANCE" : "EXCELLENCE");
  const [reason, setReason] = useState(presetReason ?? CERT_TYPES[0].reason);
  const [signedBy, setSignedBy] = useState("");
  const [busy, setBusy] = useState(false);
  const print = usePrint();

  // لما السبب الجاهز يتغير (فتح من النجم) → نزامنه
  useEffect(() => {
    if (open && presetReason) { setType("ATTENDANCE"); setReason(presetReason); }
  }, [open, presetReason]);

  function pickType(id: CertTypeId) {
    setType(id);
    const t = CERT_TYPES.find((x) => x.id === id);
    if (t) setReason(presetReason && id === "ATTENDANCE" ? presetReason : t.reason);
  }

  function doPrint() {
    setBusy(true);
    try {
      print(
        <PrintableCertificate
          data={{
            student,
            type: CERT_TYPES.find((t) => t.id === type)!,
            reason: reason.trim() || CERT_TYPES.find((t) => t.id === type)!.reason,
            signedBy: signedBy.trim() || null,
            date: todayStr(),
            number: `NK-${student.code}-${todayStr().replace(/-/g, "")}`,
          }}
          center={center ?? null}
        />,
        `شهادة ${student.name}`,
      );
    } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Award className="w-5 h-5 nk-brand-text" /> شهادة تفوق — {student.name}
          </DialogTitle>
          <DialogDescription>
            شهادة A4 عرضية (Landscape) بتصميم احترافي بهوية السنتر، جاهزة للطباعة أو الحفظ PDF من نافذة الطباعة.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3.5">
          <div>
            <label className="text-xs font-bold block mb-1.5">نوع الشهادة</label>
            <div className="grid grid-cols-2 gap-2">
              {CERT_TYPES.map((t) => (
                <button key={t.id} onClick={() => pickType(t.id)}
                  className={`rounded-xl border-2 py-2.5 px-3 text-xs font-extrabold text-start transition active:scale-[0.98] ${type === t.id ? "nk-brand-bg text-white border-transparent" : "border-border bg-card text-muted-foreground"}`}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-xs font-bold block mb-1.5">سبب التكريم</label>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2}
              className="w-full rounded-xl border-2 border-input bg-card px-3.5 py-2.5 font-semibold text-sm leading-relaxed"
              placeholder="اكتب سبب التكريم..." />
          </div>
          <div>
            <label className="text-xs font-bold block mb-1.5">موقّع باسم (اختياري)</label>
            <input value={signedBy} onChange={(e) => setSignedBy(e.target.value)}
              className="w-full h-11 rounded-xl border-2 border-input bg-card px-3.5 font-bold text-sm"
              placeholder="مدير السنتر..." />
          </div>
          <div className="flex gap-2">
            <button onClick={doPrint} disabled={busy}
              className="flex-1 nk-brand-bg text-white font-extrabold rounded-xl py-3.5 flex items-center justify-center gap-2 disabled:opacity-60">
              {busy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <Printer className="w-4.5 h-4.5" />}
              طباعة الشهادة
            </button>
            <button onClick={() => onOpenChange(false)} className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- نموذج الطباعة — كل التنسيقات داخلي عشان تسافر مع العقدة ---------- */

export type CertificateData = {
  student: CertStudent;
  type: { id: string; label: string; reason: string; en?: string };
  reason: string;
  signedBy: string | null;
  date: string;
  number: string;
};

function hijriDate(dateStr: string): string | null {
  try {
    const d = new Date(`${dateStr}T12:00:00Z`);
    return new Intl.DateTimeFormat("ar-EG-u-ca-islamic-umalqura", { day: "numeric", month: "long", year: "numeric" }).format(d);
  } catch { return null; }
}

/* زاوية مزخرفة — خطّان بزاوية قائمة + ماسة صغيرة (بتلف حسب مكانها) */
function Corner({ pos, color }: { pos: "tl" | "tr" | "bl" | "br"; color: string }) {
  const rot = pos === "tl" ? 0 : pos === "tr" ? 90 : pos === "br" ? 180 : 270;
  return (
    <div aria-hidden style={{
      position: "absolute", width: "13mm", height: "13mm", transform: `rotate(${rot}deg)`,
      top: pos.startsWith("t") ? 0 : undefined, bottom: pos.startsWith("b") ? 0 : undefined,
      left: pos.endsWith("l") ? 0 : undefined, right: pos.endsWith("r") ? 0 : undefined,
    }}>
      <div style={{
        position: "absolute", top: 0, right: 0, width: "13mm", height: "13mm",
        borderTop: `1.1mm solid ${color}`,
        borderRight: `1.1mm solid ${color}`,
      }} />
      <div style={{
        position: "absolute", top: "2.6mm", right: "2.6mm", width: "3.4mm", height: "3.4mm",
        background: color, transform: "rotate(45deg)",
      }} />
    </div>
  );
}

export function PrintableCertificate({ data, center }: { data: CertificateData; center: CenterInfo | null }) {
  const c = normalizeCenterBranding(center);
  const primary = c?.primaryColor ?? BRAND_DEFAULTS.primary;
  const secondary = c?.secondaryColor ?? BRAND_DEFAULTS.secondary;
  const accent = c?.accentColor ?? BRAND_DEFAULTS.accent;
  const ink = brandInk(primary, secondary);
  const onLight = brandOnLight(primary);
  const hj = hijriDate(data.date);
  const gold = "#C9A227"; // لمسة ذهبية ثابتة زي شهادات النت الاحترافية

  return (
    <div style={{ all: "unset", display: "block", width: "100%", colorScheme: "light" }}>
      <style>{`@page{size:A4 landscape;margin:0}`}</style>
      <div dir="rtl" style={{
        width: "297mm", height: "209mm", boxSizing: "border-box", padding: "7mm",
        background: "#ffffff", fontFamily: "inherit", printColorAdjust: "exact", WebkitPrintColorAdjust: "exact",
      }}>
        {/* الإطار الخارجي السميك */}
        <div style={{
          position: "relative", height: "100%", borderRadius: "5mm",
          border: `1.9mm solid ${primary}`, padding: "2.6mm", boxSizing: "border-box",
        }}>
          {/* الإطار الداخلي الرفيع */}
          <div style={{
            position: "relative", height: "100%", borderRadius: "3.6mm",
            border: `0.55mm solid ${gold}`, padding: "8mm 11mm 7mm",
            display: "flex", flexDirection: "column", alignItems: "center",
            background: `linear-gradient(155deg, ${primary}07, transparent 38%, ${accent}0D)`,
            overflow: "hidden", boxSizing: "border-box",
          }}>
            {/* شريطان علوي وسفلي متدرجان (تناظر) */}
            <div aria-hidden style={{ position: "absolute", top: 0, right: 0, left: 0, height: "3.2mm", background: `linear-gradient(90deg, ${primary}, ${secondary}, ${accent}, ${secondary}, ${primary})` }} />
            <div aria-hidden style={{ position: "absolute", bottom: 0, right: 0, left: 0, height: "3.2mm", background: `linear-gradient(90deg, ${primary}, ${secondary}, ${accent}, ${secondary}, ${primary})` }} />

            {/* زوايا مزخرفة ذهبية */}
            <Corner pos="tl" color={gold} /><Corner pos="tr" color={gold} /><Corner pos="bl" color={gold} /><Corner pos="br" color={gold} />

            {/* علامة مائية: اللوجو في المنتصف بشفافية خفيفة */}
            <img src={c?.logo || "/logo.png?v=2"} alt="" aria-hidden
              style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: "88mm", height: "88mm", objectFit: "contain", opacity: 0.05 }} />

            {/* الرأس: لوجو + اسم السنتر */}
            <div style={{ display: "flex", alignItems: "center", gap: "5mm", marginTop: "1mm" }}>
              <img src={c?.logo || "/logo.png?v=2"} alt="" style={{ width: "15mm", height: "15mm", objectFit: "contain" }} />
              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: "17pt", fontWeight: 900, color: primary, lineHeight: 1.25 }}>
                  {c?.name || "النخبة"}
                </div>
                {c?.slogan ? <div style={{ fontSize: "9pt", fontWeight: 700, color: "#475569" }}>{c.slogan}</div> : null}
              </div>
            </div>

            {/* العنوان: شارة متدرجة + سطر إنجليزي أنيق */}
            <div style={{ marginTop: "5mm", display: "flex", flexDirection: "column", alignItems: "center" }}>
              <div style={{
                background: `linear-gradient(120deg, ${primary}, ${secondary})`,
                color: ink, borderRadius: "99mm", padding: "3mm 15mm",
                fontSize: "16.5pt", fontWeight: 900, letterSpacing: "0.02em",
                boxShadow: "0 1.6mm 3.2mm rgba(0,0,0,.16)",
              }}>
                شهادة {data.type.label}
              </div>
              <div dir="ltr" style={{
                marginTop: "2.2mm", fontSize: "7pt", fontWeight: 800, color: gold,
                letterSpacing: "0.34em", textTransform: "uppercase",
              }}>
                {data.type.en || "CERTIFICATE"}
              </div>
            </div>

            {/* النص الرئيسي */}
            <p style={{ marginTop: "5.5mm", fontSize: "11.5pt", fontWeight: 700, color: "#475569" }}>
              تُمنح هذه الشهادة إلى
            </p>
            <div style={{
              marginTop: "3.5mm", fontSize: "27pt", fontWeight: 900, color: onLight,
              textAlign: "center", lineHeight: 1.25, maxWidth: "235mm",
            }}>
              {data.student.name}
            </div>
            {/* فلوريش ذهبي تحت الاسم */}
            <div aria-hidden style={{ marginTop: "2.6mm", display: "flex", alignItems: "center", gap: "2.6mm" }}>
              <div style={{ width: "26mm", height: "0.5mm", background: `linear-gradient(90deg, transparent, ${gold})` }} />
              <div style={{ width: "2.8mm", height: "2.8mm", background: gold, transform: "rotate(45deg)" }} />
              <div style={{ width: "26mm", height: "0.5mm", background: `linear-gradient(90deg, ${gold}, transparent)` }} />
            </div>
            <p style={{ marginTop: "4mm", fontSize: "11.5pt", fontWeight: 700, color: "#334155", textAlign: "center", lineHeight: 1.9, maxWidth: "210mm" }}>
              {data.reason}
            </p>
            <p style={{ marginTop: "2.6mm", fontSize: "10pt", fontWeight: 700, color: "#64748b" }}>
              ونأمل له مستقبلًا باهرًا مليئًا بالنجاح والتميز
            </p>

            {/* الصف السفلي: توقيع · ختم · تاريخ */}
            <div style={{ marginTop: "auto", width: "100%", display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "6mm", paddingTop: "4mm" }}>
              <div style={{ textAlign: "center", flex: 1 }}>
                <div style={{ fontSize: "10.5pt", fontWeight: 800, color: "#334155" }}>{data.signedBy || "توقيع المدير"}</div>
                <div style={{ borderTop: `0.35mm solid ${gold}`, marginTop: "1.6mm", width: "44mm", marginInline: "auto" }} />
                <div style={{ fontSize: "8.5pt", fontWeight: 700, color: "#94a3b8", marginTop: "1.2mm" }}>التوقيع</div>
              </div>
              {/* الختم: حلقة مزدوجة + نجمة ذهبية */}
              <div style={{
                width: "24mm", height: "24mm", borderRadius: "50%", flexShrink: 0,
                border: `0.55mm solid ${primary}`, padding: "1.4mm", boxSizing: "border-box",
                display: "grid", placeItems: "center", transform: "rotate(-7deg)", opacity: 0.9,
                marginBottom: "2mm",
              }}>
                <div style={{
                  width: "100%", height: "100%", borderRadius: "50%",
                  border: `0.4mm dashed ${gold}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                  color: primary, fontSize: "8pt", fontWeight: 900, lineHeight: 1.5, textAlign: "center",
                }}>
                  <span style={{ color: gold, fontSize: "10pt", lineHeight: 1 }}>★</span>
                  <span>النخبة</span>
                </div>
              </div>
              <div style={{ textAlign: "center", flex: 1 }}>
                <div style={{ fontSize: "10.5pt", fontWeight: 800, color: "#334155" }}>{formatDateAR(data.date)}</div>
                <div style={{ borderTop: `0.35mm solid ${gold}`, marginTop: "1.6mm", width: "44mm", marginInline: "auto" }} />
                <div style={{ fontSize: "8.5pt", fontWeight: 700, color: "#94a3b8", marginTop: "1.2mm" }}>
                  {hj ? `الموافق ${hj}` : "التاريخ"}
                </div>
              </div>
            </div>

            {/* رقم الشهادة — شريط سفلي صغير */}
            <div dir="ltr" className="nk-num" style={{
              marginTop: "2.6mm", fontSize: "7.5pt", fontWeight: 700, color: "#94a3b8", letterSpacing: "0.06em",
            }}>
              {data.number}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
