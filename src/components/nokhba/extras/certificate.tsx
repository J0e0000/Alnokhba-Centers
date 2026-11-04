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
   - PrintableCertificate بيتطبع بمحرك الطباعة المركزي (A4 بهوية السنتر)
   - بيتنصّب من صفحة الطالب + من كارت نجم الأسبوع
============================================================ */

export type CertStudent = { id: string; name: string; code: string; grade?: string | null };

const CERT_TYPES = [
  { id: "EXCELLENCE", label: "تفوق دراسي", reason: "على تفوقه المتميز واجتهاده المثالي في دراسته" },
  { id: "ATTENDANCE", label: "حضور مثالي", reason: "على انتظامه المثالي وحضوره الدائم بلا غياب" },
  { id: "ACHIEVEMENT", label: "إنجاز مميز", reason: "على إنجازه المتميز وتفانيه في العمل والمشاركة" },
  { id: "THANKS", label: "شكر وتقدير", reason: "تقديرًا لسلويه القيمي وحُسن أخلاقه ومساهمته في تطوير مجموعته" },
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
            شهادة A4 بهوية السنتر، جاهزة للطباعة أو الحفظ PDF من نافذة الطباعة.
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
  type: { id: string; label: string; reason: string };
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

export function PrintableCertificate({ data, center }: { data: CertificateData; center: CenterInfo | null }) {
  const c = normalizeCenterBranding(center);
  const primary = c?.primaryColor ?? BRAND_DEFAULTS.primary;
  const secondary = c?.secondaryColor ?? BRAND_DEFAULTS.secondary;
  const accent = c?.accentColor ?? BRAND_DEFAULTS.accent;
  const ink = brandInk(primary, secondary);
  const onLight = brandOnLight(primary);
  const hj = hijriDate(data.date);

  return (
    <div style={{ all: "unset", display: "block", width: "100%", colorScheme: "light" }}>
      <style>{`@page{size:A4 portrait;margin:0}`}</style>
      <div dir="rtl" style={{
        width: "210mm", minHeight: "296mm", boxSizing: "border-box", padding: "10mm",
        background: "#ffffff", fontFamily: "inherit", printColorAdjust: "exact", WebkitPrintColorAdjust: "exact",
      }}>
        {/* الإطار المزدوج */}
        <div style={{
          position: "relative", height: "100%", minHeight: "280mm", borderRadius: "8mm",
          border: `2.5mm solid ${primary}`, padding: "4mm",
          boxSizing: "border-box",
        }}>
          <div style={{
            height: "100%", minHeight: "272mm", borderRadius: "6mm",
            border: `0.8mm solid ${accent}`, padding: "10mm 12mm",
            display: "flex", flexDirection: "column", alignItems: "center",
            background: `linear-gradient(160deg, ${primary}08, transparent 35%, ${accent}10)`,
            position: "relative", overflow: "hidden", boxSizing: "border-box",
          }}>
            {/* شريط علوي */}
            <div style={{
              position: "absolute", top: 0, right: 0, left: 0, height: "7mm",
              background: `linear-gradient(90deg, ${primary}, ${secondary}, ${accent})`,
            }} />

            {/* رأس: لوجو + اسم السنتر */}
            <div style={{ display: "flex", alignItems: "center", gap: "6mm", marginTop: "6mm" }}>
              <img src={c?.logo || "/logo.png?v=2"} alt="" style={{ width: "22mm", height: "22mm", objectFit: "contain" }} />
              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: "22pt", fontWeight: 900, color: primary, lineHeight: 1.25 }}>
                  {c?.name || "النخبة"}
                </div>
                {c?.slogan ? <div style={{ fontSize: "11pt", fontWeight: 700, color: "#475569" }}>{c.slogan}</div> : null}
              </div>
            </div>

            {/* العنوان */}
            <div style={{
              marginTop: "10mm", background: `linear-gradient(120deg, ${primary}, ${secondary})`,
              color: ink, borderRadius: "99mm", padding: "4mm 16mm",
              fontSize: "20pt", fontWeight: 900, letterSpacing: "0.02em",
              boxShadow: "0 2mm 4mm rgba(0,0,0,.18)",
            }}>
              شهادة {data.type.label}
            </div>

            {/* النص */}
            <p style={{ marginTop: "12mm", fontSize: "13pt", fontWeight: 700, color: "#334155" }}>
              تشهد إدارة السنتر بأن الطالب / الطالبة
            </p>
            <div style={{
              marginTop: "6mm", fontSize: "30pt", fontWeight: 900, color: onLight,
              borderBottom: `0.6mm solid ${accent}`, paddingBottom: "3mm", paddingLeft: "8mm", paddingRight: "8mm",
              textAlign: "center", lineHeight: 1.3,
            }}>
              {data.student.name}
            </div>
            <p style={{ marginTop: "8mm", fontSize: "13.5pt", fontWeight: 700, color: "#334155", textAlign: "center", lineHeight: 2, maxWidth: "150mm" }}>
              {data.reason}
            </p>
            <p style={{ marginTop: "4mm", fontSize: "12pt", fontWeight: 700, color: "#64748b" }}>
              ونأمل له مستقبلًا باهرًا مليئًا بالنجاح والتميز ✨
            </p>

            {/* الختم */}
            <div style={{
              marginTop: "10mm", width: "30mm", height: "30mm", borderRadius: "50%",
              border: `0.8mm dashed ${primary}`, display: "grid", placeItems: "center",
              color: primary, fontSize: "10pt", fontWeight: 900, textAlign: "center", lineHeight: 1.5,
              transform: "rotate(-8deg)", opacity: 0.85,
            }}>
              النخبة<br />⭐
            </div>

            {/* التوقيعات والتواريخ */}
            <div style={{ marginTop: "auto", width: "100%", display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "8mm", paddingTop: "8mm" }}>
              <div style={{ textAlign: "center", flex: 1 }}>
                <div style={{ fontSize: "11pt", fontWeight: 800, color: "#334155" }}>{data.signedBy || "توقيع المدير"}</div>
                <div style={{ borderTop: "0.4mm solid #94a3b8", marginTop: "2mm", width: "42mm", marginInline: "auto" }} />
                <div style={{ fontSize: "9pt", fontWeight: 700, color: "#94a3b8", marginTop: "1.5mm" }}>التوقيع</div>
              </div>
              <div style={{ textAlign: "center", flex: 1.2 }}>
                <div style={{ fontSize: "11pt", fontWeight: 800, color: "#334155" }} dir="ltr" className="nk-num">
                  {data.number}
                </div>
                <div style={{ borderTop: "0.4mm solid #94a3b8", marginTop: "2mm", width: "46mm", marginInline: "auto" }} />
                <div style={{ fontSize: "9pt", fontWeight: 700, color: "#94a3b8", marginTop: "1.5mm" }}>رقم الشهادة</div>
              </div>
              <div style={{ textAlign: "center", flex: 1 }}>
                <div style={{ fontSize: "11pt", fontWeight: 800, color: "#334155" }}>{formatDateAR(data.date)}</div>
                <div style={{ borderTop: "0.4mm solid #94a3b8", marginTop: "2mm", width: "42mm", marginInline: "auto" }} />
                <div style={{ fontSize: "9pt", fontWeight: 700, color: "#94a3b8", marginTop: "1.5mm" }}>
                  {hj ? `الموافق ${hj}` : "التاريخ"}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
