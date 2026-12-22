"use client";

/* ============================================================
   Error boundary للتطبيق كله (تحت الlayout) — إصلاح «صفحة الموت»
   بعد النشر: chunk قديم محذوف → reload ذكي مرة واحدة، غير كده
   رسالة عربية واضحة مع زرار جرب تاني.
============================================================ */

import { useEffect } from "react";
import { RefreshCw } from "lucide-react";

const CHUNK_RE = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported|error loading chunk|dynamically imported module|Importing a module script failed/i;

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const isChunk = CHUNK_RE.test(String(error?.message ?? ""));

  useEffect(() => {
    const isNet = /Failed to fetch|NetworkError|load failed/i.test(String(error?.message ?? ""));
    if ((isChunk || isNet) && !sessionStorage.getItem("nk-app-error-reloaded")) {
      sessionStorage.setItem("nk-app-error-reloaded", "1");
      window.location.reload();
    }
  }, [error, isChunk]);

  return (
    <main data-scheme="light" className="min-h-[70vh] grid place-items-center p-6">
      <div className="nk-card rounded-3xl p-8 max-w-sm w-full text-center space-y-4">
        <div className="text-4xl" aria-hidden>⚠️</div>
        <h1 className="text-lg font-extrabold nk-brand-text">
          {isChunk ? "التحديث اتوصل — هنجهّز الشاشة تاني" : "حصلت مشكلة مؤقتة"}
        </h1>
        <p className="text-sm text-muted-foreground font-semibold leading-relaxed">
          {isChunk
            ? "الأجهزة بتستلم نسخة أحدث من النظام دلوقتي. دوس «جرب تاني» وهتتحدث على طول — بياناتك محفوظة ومفيش حاجة اتضاعت."
            : "مفيش اتصال كامل بالسيرفر دلوقتي أو حصل خطأ لحظي. جرب تاني بعد ثواني — لو اللي نظام حالك، بياناتك محفوظة."}
        </p>
        <button
          onClick={() => {
            try { sessionStorage.removeItem("nk-app-error-reloaded"); } catch { /* ignore */ }
            if (isChunk) window.location.reload();
            else reset();
          }}
          className="nk-btn-brand w-full h-12 rounded-xl font-extrabold flex items-center justify-center gap-2"
        >
          <RefreshCw className="w-5 h-5" /> جرب تاني
        </button>
        {error?.digest && <span className="text-[10px] text-muted-foreground block" dir="ltr">#{error.digest}</span>}
      </div>
    </main>
  );
}
