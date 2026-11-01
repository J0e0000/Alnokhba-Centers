"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, Download, QrCode } from "lucide-react";
import { toast } from "sonner";

/* ============================================================
   كارت «لينك التسجيل المباشر + QR» — في قسم موقع السنتر بالإعدادات
   ------------------------------------------------------------
   - اللينك: نفس دومين اللوحة + /enroll (صفحة التسجيل المستقلة).
   - الـ QR: بيتولّد على جهاز المدير (مكتبة qrcode) — يقدر يحمله
     يطبعه ويعلّقه على كشك السنتر، أي حد يمسحه بيفتح فورم التسجيل.
   - بيتعرض بس في نسخ السنترات لما مفتاح «الحجز والتسجيل أونلاين» مفعّل.
============================================================ */

export function SiteEnrollShare() {
  const [url, setUrl] = useState("");
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const u = `${window.location.origin}/enroll`;
    setUrl(u);
    QRCode.toDataURL(u, {
      width: 512,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#171226", light: "#ffffff" },
    })
      .then(setQr)
      .catch(() => {});
  }, []);

  function copy() {
    if (!url) return;
    navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopied(true);
        toast.success("اللينك اتنسخ ✅");
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => toast.error("النسخ فشل — انسخه بإيدك من الشريط"));
  }

  return (
    <div className="rounded-2xl border border-border bg-muted/40 p-3.5 sm:p-4">
      <div className="flex items-start gap-3.5">
        {/* الـ QR */}
        <div className="shrink-0">
          {qr ? (
            <img
              src={qr}
              alt="QR لينك التسجيل المباشر"
              className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl border-2 border-border bg-white shadow-sm"
            />
          ) : (
            <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl border-2 border-border bg-white grid place-items-center text-muted-foreground">
              <QrCode className="w-8 h-8 animate-pulse" aria-hidden />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
            <QrCode className="w-4 h-4 nk-brand-text shrink-0" aria-hidden />
            لينك التسجيل المباشر + QR خاص بيه
          </p>
          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed mt-1">
            اطبع الـ QR وعلّقه على كشك السنتر، أو ابعت اللينك في جروبات أولياء الأمور —
            أي حد يفتحه بيلتقي فورم التسجيل بالمدرسين جاهز على طول. لو قفلت مفتاح
            «الحجز والتسجيل أونلاين» اللينك بيتقفل معاه.
          </p>

          {/* شريط اللينك + نسخ */}
          <div className="flex items-center gap-2 mt-2.5">
            <div
              dir="ltr"
              className="min-w-0 flex-1 h-9 rounded-lg border border-border bg-background px-3 flex items-center text-xs font-bold text-foreground truncate"
            >
              {url || "…"}
            </div>
            <button
              type="button"
              onClick={copy}
              className="h-9 shrink-0 rounded-lg px-3 text-xs font-extrabold inline-flex items-center gap-1.5 nk-btn-brand transition"
              aria-label="نسخ اللينك"
            >
              {copied ? <Check className="w-3.5 h-3.5" aria-hidden /> : <Copy className="w-3.5 h-3.5" aria-hidden />}
              {copied ? "اتنسخ" : "نسخ"}
            </button>
          </div>

          {/* تحميل الـ QR */}
          {qr && (
            <a
              href={qr}
              download="nk-enroll-qr.png"
              className="mt-2 h-9 rounded-lg px-3 text-xs font-bold inline-flex items-center gap-1.5 border border-border bg-background text-foreground hover:border-[color:var(--c-primary)]/50 hover:shadow-sm transition"
            >
              <Download className="w-3.5 h-3.5" aria-hidden />
              تحميل الـ QR (صورة PNG جاهزة للطباعة)
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
