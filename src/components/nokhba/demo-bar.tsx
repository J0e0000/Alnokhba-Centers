"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { FlaskConical, Loader2, ScanLine, Trash2 } from "lucide-react";
import { api, type SessionUser } from "./lib";

/* ============================================================
   ب-٨-أ: شريط وضع التجربة — شريط رفيع ثابت فوق الصفحة بدل الكارت
   اللي كان في DashboardView (مش مستخدم في الشل الحالي).
   للمدير بس، وبس لما التجربة تكون متجهزة (status.ready).
   نفس منطق /api/demo بالحرف: قراءة الحالة + «امسح التجربة» بنفس
   الـconfirm والـDELETE ?confirm=demo — من غير أي منطق جديد.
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
  const [cleaning, setCleaning] = useState(false);

  const load = useCallback(() => {
    api<DemoStatus>("/api/demo", { silent: true }).then(setStatus).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  if (user.role !== "MANAGER") return null;
  if (!status?.ready) return null;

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
