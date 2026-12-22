"use client";

/* ============================================================
   Error boundary عالمية — إصلاح صفحة الموت بعد النشر:
   لما نشر جديد بيطلع الchunks القديمة من على السيرفر، أي تنقل
   جوه التطبيق بيحاول يحمّل chunk محذوف → ChunkLoadError →
   الصفحة كانت بتفضل ميتة ("This page couldn't load").
   الحل: لو الخطأ من نوع تحميل chunk/شبكة → reload مرة واحدة
   (علم في sessionStorage يمنع اللوب) — غير كده رسالة عربية
   لطيفة مع زرار «جرب تاني».
============================================================ */

import { useEffect } from "react";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    const msg = String(error?.message ?? "");
    const isChunk =
      /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported|error loading chunk|dynamically imported module|Importing a module script failed/i.test(msg);
    const isNet = /Failed to fetch|NetworkError|load failed/i.test(msg);
    if ((isChunk || isNet) && !sessionStorage.getItem("nk-global-error-reloaded")) {
      sessionStorage.setItem("nk-global-error-reloaded", "1");
      window.location.reload();
    }
  }, [error]);

  const isChunk = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported|error loading chunk|dynamically imported module|Importing a module script failed/i.test(String(error?.message ?? ""));

  return (
    <html lang="ar" dir="rtl">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0 }}>
        <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24, background: "#fafafa" }}>
          <div style={{ maxWidth: 420, textAlign: "center", display: "grid", gap: 14 }}>
            <div style={{ fontSize: 40 }} aria-hidden>⚠️</div>
            <h1 style={{ fontSize: 18, fontWeight: 800, margin: 0 }}>
              {isChunk ? "التحديث اتوصل — هنجهّز الشاشة تاني" : "حصلت مشكلة مؤقتة"}
            </h1>
            <p style={{ fontSize: 13, fontWeight: 600, color: "#6b7280", lineHeight: 1.8, margin: 0 }}>
              {isChunk
                ? "الأجهزة بتستلم نسخة أحدث من النظام دلوقتي. الصفحة هتتحدث لوحدها أو دوس «جرب تاني» — بياناتك محفوظة ومفيش حاجة اتضاعت."
                : "مفيش اتصال كامل بالسيرفر دلوقتي أو حصل خطأ لحظي. جرب تاني بعد ثواني — لو اللي نظام حالك، بياناتك محفوظة."}
            </p>
            <button
              onClick={() => { try { sessionStorage.removeItem("nk-global-error-reloaded"); } catch { /* ignore */ } window.location.reload(); }}
              style={{ padding: "12px 28px", borderRadius: 12, border: "none", background: "#111827", color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" }}
            >
              جرب تاني
            </button>
            {error?.digest && <span style={{ fontSize: 10, color: "#9ca3af", direction: "ltr" }}>#{error.digest}</span>}
          </div>
        </main>
      </body>
    </html>
  );
}
