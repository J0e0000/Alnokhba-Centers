"use client";

/* ============================================================
   سجل فحص رسايل الأهل (مراجعة 28/12 بند ٥) — كل رسالة جهّزها النظام
   لولي أمر بنصها الفعلي وحالتها ومين ابعتّها. التسليم يدوي في النظام
   (فتح واتساب + تأكيد الموظف)، فالحالات هنا هي الصادق الوحيد:
   محضرة → فتح واتساب → تأكيد إرسال / فشل.
============================================================ */

import { useCallback, useEffect, useMemo, useState } from "react";
import { MessageCircle, Search, ChevronDown, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, formatDateOf, formatTimeISO12 } from "./lib";
import { EmptyState, Loading } from "./shared";

type Attempt = {
  id: string;
  template: string;
  status: "PENDING" | "OPENED" | "SENT" | "FAILED";
  recipient: string;
  createdAt: string;
  error: string | null;
  body: string;
  student: { name: string; code: string } | null;
};

const STATUS_META: Record<Attempt["status"], { label: string; cls: string }> = {
  PENDING: { label: "محضرة — لسه ما فتحتش", cls: "bg-muted text-muted-foreground border-border" },
  OPENED: { label: "اتفتح واتساب", cls: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300" },
  SENT: { label: "اتبعتت ✓", cls: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300" },
  FAILED: { label: "فشلت", cls: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:border-rose-900 dark:text-rose-300" },
};

const FILTERS = [
  { id: "all", label: "الكل" },
  { id: "SENT", label: "اتبعتت" },
  { id: "OPENED", label: "اتفتح واتساب" },
  { id: "PENDING", label: "محضرة" },
  { id: "FAILED", label: "فشلت" },
] as const;

export function ParentMessagesLog() {
  const [data, setData] = useState<Attempt[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<{ attempts: Attempt[] }>("/api/notify", { silent: true });
      setData(d.attempts);
    } catch { /* silent */ } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // التحديث اليدوي — من معالج حدث (مش من داخل الـeffect) فمفيش setState متزامن
  const refresh = () => { setLoading(true); void load(); };

  const rows = useMemo(() => {
    const base = data ?? [];
    const f = filter === "all" ? base : base.filter((a) => a.status === filter);
    const needle = q.trim();
    if (!needle) return f;
    return f.filter((a) =>
      (a.student?.name ?? "").includes(needle)
      || (a.student?.code ?? "").includes(needle)
      || a.recipient.includes(needle)
      || a.body.includes(needle)
    );
  }, [data, filter, q]);

  if (loading && !data) return <Loading label="جاري تحميل سجل الرسايل..." />;

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-[11px] font-bold text-muted-foreground leading-relaxed">
        دي كل الرسايل اللي النظام جهزها لولياء الأمور — بالنص الفعلي وحالة كل واحدة. التسليم في النظام يدوي:
        الموظف بيفتح واتساب من الطابور، والرسالة بتتحول «اتبعتت» لما الموظف يأكد بنفسه — السجل ده هو اللي يثبت اتجهت إيه لمين.
      </div>

      {/* بحث + فلتر في سطر واحد */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="ابحث باسم الطالب أو الكود أو الرقم أو نص الرسالة…"
            className="w-full h-10 rounded-xl border border-input bg-card pr-9 pl-3 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="بحث في سجل رسايل الأهل"
          />
        </div>
        <div className="flex gap-1.5 flex-wrap">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-[11px] font-extrabold transition",
                filter === f.id ? "nk-brand-bg text-white" : "border border-border hover:bg-muted",
              )}
              aria-pressed={filter === f.id}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="nk-card rounded-2xl">
          <EmptyState
            title="مفيش رسايل في السجل"
            hint="الرسايل بتتسجل هنا أول ما حد يجهز رسالة لولي أمر من شاشة الدفع أو طابور التنبيهات."
          />
        </div>
      ) : (
        <div className="space-y-1.5">
          {rows.map((a) => {
            const meta = STATUS_META[a.status] ?? STATUS_META.PENDING;
            const open = openId === a.id;
            return (
              <div key={a.id} className="rounded-xl border border-border bg-card">
                <button
                  onClick={() => setOpenId(open ? null : a.id)}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-start hover:bg-muted/40 transition"
                  aria-expanded={open}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold truncate">
                      {a.student?.name ?? "طالب محذوف"} <span className="text-[11px] font-bold text-muted-foreground">{a.student?.code ? `· ${a.student.code}` : ""}</span>
                    </span>
                    <span className="block text-[11px] font-bold text-muted-foreground truncate">
                      {a.template} · {formatDateOf(a.createdAt)} · {formatTimeISO12(a.createdAt)}
                    </span>
                  </span>
                  <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-extrabold whitespace-nowrap", meta.cls)}>
                    {meta.label}
                  </span>
                  <ChevronDown className={cn("w-4 h-4 shrink-0 text-muted-foreground transition", open && "rotate-180")} aria-hidden />
                </button>
                {open && (
                  <div className="px-3 pb-3 space-y-2">
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-[var(--ok-wash-mint)] dark:bg-emerald-950/30 p-3">
                      <p className="text-[10.5px] font-extrabold text-muted-foreground m-0 mb-1">النص اللي جهّزه النظام (تمام زي ما وصل):</p>
                      <p className="text-[13px] font-semibold leading-relaxed whitespace-pre-wrap m-0">{a.body}</p>
                    </div>
                    <p className="text-[11px] font-bold text-muted-foreground m-0">
                      المستلم: <span dir="ltr">{a.recipient}</span>
                      {a.error ? ` · سبب الفشل: ${a.error}` : ""}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
          {loading && <p className="text-center text-[11px] font-bold text-muted-foreground py-1"><Loader2 className="inline w-3 h-3 animate-spin" /> بيتحدّث…</p>}
          <button onClick={refresh} className="w-full rounded-xl border border-border py-2 text-xs font-extrabold hover:bg-muted flex items-center justify-center gap-1.5">
            <MessageCircle className="w-3.5 h-3.5" /> تحديث السجل
          </button>
        </div>
      )}
    </div>
  );
}
