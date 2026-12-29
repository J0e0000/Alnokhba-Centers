"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { FlaskConical, Loader2, ScanLine, Trash2, TriangleAlert } from "lucide-react";
import { api, type SessionUser } from "./lib";

/* ============================================================
   ب-٨-أ + أ-٦: شريط وضع التجربة — للمدير دايمًا مش بس لما التجربة متجهزة:
   · ready = true → زي ما كان: العدادات + «امسح QR» + «امسح التجربة»
   · ready = false → «وضع التجربة متجهزش» + زرار «جهّز التجربة» (POST /api/demo)
   · الـGET فشل → «مش قادر أقرأ حالة التجربة» + زرار «جرب تاني»
   الشريط مبيختفيش من غير رسالة أبدًا للمدير، ونفس منطق /api/demo بالحرف
   (قراءة الحالة + التجهيز + المسح بنفس الـconfirm والـDELETE ?confirm=demo).
============================================================ */

type DemoStatus = {
  ready: boolean;
  students: { code: string; name: string; balance: number }[];
  sessions: {
    id: string; subject: string; groupName: string; startTime: string; endTime: string;
    room: string | null; status: string; attendanceCount: number;
  }[];
};

export function DemoBar({ user, onScan }: { user: SessionUser; onScan: () => void }) {
  const [status, setStatus] = useState<DemoStatus | null>(null);
  const [phase, setPhase] = useState<"loading" | "error" | "ok">("loading");
  const [cleaning, setCleaning] = useState(false);
  const [preparing, setPreparing] = useState(false);

  const load = useCallback(() => {
    setPhase("loading");
    api<DemoStatus>("/api/demo", { silent: true })
      .then((d) => { setStatus(d); setPhase("ok"); })
      .catch(() => setPhase("error"));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function prepare() {
    if (preparing) return;
    setPreparing(true);
    try {
      const res = await api<{ message?: string }>("/api/demo", { method: "POST" });
      toast.success(res?.message || "البيانات التجريبية جاهزة.");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "حصل خطأ في تجهيز التجربة.");
    } finally { setPreparing(false); }
  }

  async function cleanup() {
    if (cleaning) return;
    const total = (status?.students.length ?? 0) + (status?.sessions.length ?? 0);
    if (!confirm(
      `هتمسح كل البيانات التجريبية (${total} عنصر) وحضورها وإيصالاتها وقيودها من اليومية.\nالطلاب الحقيقيين وحضورهم مش هتتلمس.\n\nمتأكد؟`,
    )) return;
    setCleaning(true);
    try {
      const res = await api<{ message: string }>("/api/demo?confirm=demo", { method: "DELETE" });
      toast.success(res.message);
      load();
    } catch { /* toast already shown */ } finally { setCleaning(false); }
  }

  if (user.role !== "MANAGER") return null;

  // الحالات الثلاثة — الشريط دايمًا ظاهر للمدير بحالة مفهومة
  if (phase === "loading") {
    return (
      <div className="sticky top-16 z-30 mb-3 rounded-2xl border border-amber-300 bg-amber-50/95 dark:bg-amber-950/50 dark:border-amber-800/60 backdrop-blur px-4 py-2.5 shadow-sm flex items-center gap-2" role="status" aria-label="جاري قراءة حالة وضع التجربة">
        <Loader2 className="w-4 h-4 animate-spin text-amber-700 dark:text-amber-300" />
        <span className="text-xs font-extrabold text-amber-800 dark:text-amber-300">جاري قراءة حالة وضع التجربة…</span>
      </div>
    );
  }
  if (phase === "error" || !status) {
    return (
      <div className="sticky top-16 z-30 mb-3 rounded-2xl border-2 border-amber-400 bg-amber-50/95 dark:bg-amber-950/50 dark:border-amber-700 backdrop-blur px-4 py-2.5 shadow-sm flex flex-wrap items-center gap-2" role="alert" aria-label="مش قادر أقرأ حالة وضع التجربة">
        <span className="inline-flex items-center gap-1.5 text-xs font-black text-amber-800 dark:text-amber-300">
          <TriangleAlert className="w-4 h-4" /> مش قادر أقرأ حالة التجربة
        </span>
        <span className="flex-1" />
        <button onClick={load}
          className="rounded-lg border border-amber-300 dark:border-amber-700 bg-card px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-muted inline-flex items-center gap-1.5 transition">
          <Loader2 className="w-3.5 h-3.5" /> جرب تاني
        </button>
      </div>
    );
  }
  if (!status.ready) {
    return (
      <div className="sticky top-16 z-30 mb-3 rounded-2xl border-2 border-dashed border-amber-300 bg-amber-50/95 dark:bg-amber-950/50 dark:border-amber-800/60 backdrop-blur px-4 py-2.5 shadow-sm flex flex-wrap items-center gap-2" role="status" aria-label="وضع التجربة متجهزش">
        <span className="inline-flex items-center gap-1.5 text-xs font-black text-amber-800 dark:text-amber-300">
          <FlaskConical className="w-4 h-4" /> وضع التجربة متجهزش
        </span>
        <span className="text-[11px] font-bold text-amber-700/90 dark:text-amber-300/80">
          جهّز بيانات تجريبية (طلاب وحصص بأكواد 99xxx) عشان تجرب المسح والتحصيل من غير ما تلمس داتا حقيقية
        </span>
        <span className="flex-1" />
        <button onClick={prepare} disabled={preparing}
          className="rounded-lg bg-amber-600 text-white px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-amber-700 disabled:opacity-60 inline-flex items-center gap-1.5 transition">
          {preparing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />} جهّز التجربة
        </button>
      </div>
    );
  }

  return (
    <div
      className="sticky top-16 z-30 mb-3 rounded-2xl border-2 border-amber-300 bg-amber-50/95 dark:bg-amber-950/50 dark:border-amber-800/60 backdrop-blur px-4 py-2.5 shadow-sm flex flex-wrap items-center gap-2"
      role="status"
      aria-label="وضع التجربة شغال"
    >
      <span className="inline-flex items-center gap-1.5 text-xs font-black text-amber-800 dark:text-amber-300">
        <FlaskConical className="w-4 h-4" /> وضع التجربة شغال
      </span>
      <span className="text-[11px] font-bold text-amber-700/90 dark:text-amber-300/80 nk-num">
        {status.students.length} طالب تجريبي · {status.sessions.length} حصة النهاردة — أكواد 99xxx
      </span>
      <span className="flex-1" />
      <button onClick={onScan}
        className="rounded-lg border border-amber-300 dark:border-amber-800 bg-card px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-muted inline-flex items-center gap-1.5 transition">
        <ScanLine className="w-3.5 h-3.5" /> امسح QR
      </button>
      <button onClick={cleanup} disabled={cleaning}
        className="rounded-lg bg-rose-600 text-white px-2.5 py-1.5 text-[11px] font-extrabold hover:bg-rose-700 disabled:opacity-60 inline-flex items-center gap-1.5 transition">
        {cleaning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} امسح التجربة
      </button>
    </div>
  );
}
