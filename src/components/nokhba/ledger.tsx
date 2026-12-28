"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, FileText, Printer, Wallet, TriangleAlert, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, fmt, formatDateAR, todayStr, formatTimeISO12 } from "./lib";
import type { SessionUser } from "./lib";
import { PageHeader, MoneyStat, Loading, EmptyState } from "./shared";
import { usePrint } from "./print";
import { DateInput } from "./date-input";

/* ============================================================
   الدفتر المالي (brief الإنتاج B3.1–B3.4) — قراءة فقط
   ------------------------------------------------------------
   - بيقري نفس جدول المحفظة (append-only) فأي تحصيل/استرداد/شحن
     بيبان هنا في نفس اللحظة من غير أي مزامنة.
   - ملخص الأسبوعين (السبت أول أسبوع) بالفروق + شارة اتساق ليلية
     من آخر ReconciliationRun.
   - كشف حساب الطالب من أي صف → طباعة A4/PDF بمحرك الطباعة المركزي.
   - التصحيحات من مسارات الدفع والاسترداد بس — مفيش تعديل من هنا.
============================================================ */

type LedgerRow = {
  id: string; at: string; type: string; method: string | null;
  amount: number; inAmount: number | null; outAmount: number | null;
  reason: string | null; refTxnId: string | null; refReason: string | null;
  staffName: string; receiptNumber: string | number | null;
  student: { id: string; name: string; code: string; grade: { name: string } | null };
};

type WeekTotals = { charges: number; collected: number; refunds: number; net: number; count: number };

type LedgerData = {
  page: number; pageSize: number; total: number;
  rows: LedgerRow[];
  weekly: { thisWeek: WeekTotals; lastWeek: WeekTotals; weekStart: string };
  consistency: { at: string; status: string; issues: number; critical: number; studentsChecked: number } | null;
};

type StatementData = {
  student: { id: string; name: string; code: string; grade: string | null; groups: string[]; subjects: (string | null)[] };
  period: { from: string | null; to: string | null };
  opening: number; closing: number;
  lines: { id: string; at: string; type: string; method: string | null; reason: string | null; amount: number; balanceAfter: number; staffName: string; receiptNumber: string | number | null }[];
  totals: { charged: number; paid: number; refunded: number };
  centerName: string | null;
};

const TYPE_AR: Record<string, string> = { CHARGE: "رسوم", PAYMENT: "تحصيل", REFUND: "استرداد", ADJUSTMENT: "تسوية" };
const TYPE_TONE: Record<string, string> = {
  CHARGE: "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
  PAYMENT: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
  REFUND: "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300",
  ADJUSTMENT: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
};
const METHOD_AR: Record<string, string> = { CASH: "كاش", VODAFONE: "فودافون", INSTAPAY: "انستاباي", WALLET: "محفظة", SETTLEMENT: "تسوية" };

function shiftDays(days: number): string {
  const [y, m, d] = todayStr().split("-").map(Number);
  const dt = new Date(y, m - 1, d - days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

/* ---------- كشف حساب قابل للطباعة (A4) — brief B3.3 ---------- */
function PrintableStatement({ data }: { data: StatementData }) {
  const fmtEGP = (pi: number | null | undefined) => (pi == null ? "—" : `${(pi / 100).toLocaleString("en-EG", { maximumFractionDigits: 2 })} ج`);
  return (
    <div dir="rtl" style={{ fontFamily: "inherit", color: "#0f172a", fontSize: 12.5 }}>
      <div style={{ borderBottom: "3px solid #0B1F3A", paddingBottom: 10, marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 900, color: "#0B1F3A" }}>كشف حساب طالب — {data.centerName ?? ""}</div>
          <div style={{ marginTop: 4, fontWeight: 700 }}>
            {data.student.name} · كود <span dir="ltr">{data.student.code}</span>
            {data.student.grade ? ` · ${data.student.grade}` : ""}
            {data.student.groups.length ? ` · ${data.student.groups.join("، ")}` : ""}
          </div>
        </div>
        <div style={{ textAlign: "left", fontSize: 11, color: "#64748b", fontWeight: 700 }}>
          {data.period.from || "البداية"} ← {data.period.to || "اليوم"}
          <br />تاريخ الطباعة: {formatDateAR(todayStr())}
        </div>
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ background: "#0B1F3A", color: "#fff" }}>
            {["التاريخ", "البيان", "الممولة", "وارد (ج)", "منصرف (ج)", "الرصيد بعد (ج)"].map((h) => (
              <th key={h} style={{ padding: "6px 8px", textAlign: "center", fontSize: 11 }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr style={{ background: "#F6F1E4" }}>
            <td colSpan={5} style={{ padding: "5px 8px", fontWeight: 800 }}>رصيد افتتاحي (قبل بداية الفترة)</td>
            <td style={{ padding: "5px 8px", textAlign: "center", fontWeight: 800 }}>{fmtEGP(data.opening)}</td>
          </tr>
          {data.lines.map((l) => (
            <tr key={l.id} style={{ borderBottom: "1px solid #e2e8f0" }}>
              <td style={{ padding: "5px 8px", textAlign: "center", whiteSpace: "nowrap" }}>
                {formatDateAR(l.at.slice(0, 10))} <span style={{ color: "#64748b" }}>{formatTimeISO12(l.at)}</span>
              </td>
              <td style={{ padding: "5px 8px" }}>{l.reason || TYPE_AR[l.type] || l.type}{l.receiptNumber ? ` — إيصال #${l.receiptNumber}` : ""}</td>
              <td style={{ padding: "5px 8px", textAlign: "center" }}>{l.method ? METHOD_AR[l.method] ?? l.method : "—"}</td>
              <td style={{ padding: "5px 8px", textAlign: "center", color: l.amount > 0 ? "#047857" : undefined }}>{l.amount > 0 ? fmtEGP(l.amount) : "—"}</td>
              <td style={{ padding: "5px 8px", textAlign: "center", color: l.amount < 0 ? "#b91c1c" : undefined }}>{l.amount < 0 ? fmtEGP(Math.abs(l.amount)) : "—"}</td>
              <td style={{ padding: "5px 8px", textAlign: "center", fontWeight: 800 }}>{fmtEGP(l.balanceAfter)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr style={{ background: "#0B1F3A", color: "#fff", fontWeight: 800 }}>
            <td colSpan={3} style={{ padding: "6px 8px" }}>إجمالي الفترة: رسوم {fmtEGP(data.totals.charged)} · تحصيل {fmtEGP(data.totals.paid)} · استرداد {fmtEGP(data.totals.refunded)}</td>
            <td colSpan={2} style={{ padding: "6px 8px", textAlign: "center" }}>رصيد الإقفال:</td>
            <td style={{ padding: "6px 8px", textAlign: "center" }}>{fmtEGP(data.closing)}</td>
          </tr>
        </tfoot>
      </table>
      <div style={{ marginTop: 26, display: "flex", justifyContent: "space-between", color: "#475569", fontSize: 11, fontWeight: 700 }}>
        <span>توقيع السنتر: ............................</span>
        <span>توقيع ولي الأمر: ............................</span>
      </div>
    </div>
  );
}

export function LedgerView({ user }: { user: SessionUser }) {
  const print = usePrint();
  const monthStart = todayStr().slice(0, 8) + "01";
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(shiftDays(0));
  // بند ١٣:٤٥-٤ (المالك 28/12): اختيار المدة — يوم · أسبوع · شهر · مخصص
  const [period, setPeriod] = useState<"day" | "week" | "month" | "custom">("month");
  function applyPeriod(p: "day" | "week" | "month" | "custom") {
    const t = todayStr();
    if (p === "day") { setFrom(t); setTo(t); }
    else if (p === "week") {
      // الأسبوع القاهري — السبت أول أسبوع (نفس حساب السيرفر)
      const back = (new Date().getDay() + 1) % 7;
      setFrom(shiftDays(-back)); setTo(t);
    } else if (p === "month") { setFrom(t.slice(0, 8) + "01"); setTo(t); }
    setPeriod(p); setPage(1);
  }
  const PERIOD_CHIPS: { id: typeof period; label: string }[] = [
    { id: "day", label: "اليوم" },
    { id: "week", label: "الأسبوع" },
    { id: "month", label: "الشهر" },
    { id: "custom", label: "مخصص" },
  ];
  const [type, setType] = useState("");
  const [method, setMethod] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LedgerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [stating, setStating] = useState<string | null>(null);

  const query = useMemo(() => {
    const p = new URLSearchParams({ from, to, page: String(page) });
    if (type) p.set("type", type);
    if (method) p.set("method", method);
    if (q.trim()) p.set("q", q.trim());
    return p.toString();
  }, [from, to, type, method, q, page]);

  const load = useCallback(() => {
    setLoading(true);
    api<LedgerData>(`/api/ledger?${query}`)
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [query]);
  useEffect(() => { load(); }, [load]);

  async function openStatement(studentId: string) {
    setStating(studentId);
    try {
      const s = await api<StatementData>(`/api/ledger/statement?studentId=${studentId}&from=${from}&to=${to}`);
      print(<PrintableStatement data={s} />, `كشف حساب — ${s.student.name}`);
    } catch { /* toast من api */ } finally { setStating(null); }
  }

  const wThis = data?.weekly.thisWeek;
  const wLast = data?.weekly.lastWeek;
  const delta = (a: number, b: number) => (b <= 0 || a <= 0 ? null : Math.round(((a - b) / Math.abs(b)) * 100));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <PageHeader
        title="الدفتر المالي"
        subtitle="كل حركات فلوس الطلاب في مكان واحد — قراءة فقط، والتصحيح من الدفع والاسترداد بس"
      />

      {/* شارة الاتساق الليلي (brief B3.2) — من آخر ReconciliationRun
          مراجعة 28/12 بند ٦: ملاحظات المتابعة للأدمن بس — مش في وش المدير بدون زر ولا تفاصيل */}
      {data?.consistency && (data.consistency.status === "OK" || user.role === "ADMIN") && (
        <div className={cn(
          "rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center gap-2",
          data.consistency.status === "OK" ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
            : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
        )}>
          {data.consistency.status === "OK"
            ? <><span aria-hidden>✓</span> فحص الاتساق الليلي سليم — آخر فحص {formatDateAR(data.consistency.at.slice(0, 10))} ({data.consistency.studentsChecked} طالب)</>
            : <><TriangleAlert className="w-4 h-4" aria-hidden /> آخر مراجعة للدفتر فيها ملاحظات تحتاج متابعة من الدعم الفني — {formatDateAR(data.consistency.at.slice(0, 10))}</>}
        </div>
      )}

      {/* ملخص الأسبوعين (brief B3.4) */}
      {wThis && (() => {
        const collectedDelta = delta(wThis.collected, wLast?.collected ?? 0);
        return (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MoneyStat
            label="تحصيل الأسبوع"
            piastres={wThis.collected}
            hint={collectedDelta === null ? (wLast?.collected ? `الأسبوع الماضي: ${fmt(wLast.collected)}` : undefined) : `${collectedDelta > 0 ? "+" : ""}${collectedDelta}% عن الأسبوع الماضي`}
          />
          <MoneyStat label="رسوم مسجلة" piastres={wThis.charges} tone="muted" hint={`الأسبوع الماضي: ${fmt(wLast?.charges ?? 0)}`} />
          <MoneyStat label="استردادات" piastres={wThis.refunds} tone="warning" hint={`الأسبوع الماضي: ${fmt(wLast?.refunds ?? 0)}`} />
          <MoneyStat label="صافي التحصيل" piastres={wThis.net} tone={wThis.net > 0 ? "success" : wThis.net < 0 ? "danger" : "muted"} hint={`تحصيل − استردادات (مش صافي السنتر — ده في التقارير) · الأسبوع الماضي: ${fmt(wLast?.net ?? 0)}`} />
        </div>
        );
      })()}

      {/* الفلاتر + التصدير */}
      <div className="flex flex-wrap items-end gap-2">
        {/* اختيار المدة (13:45-٤): يوم · أسبوع · شهر · مخصص */}
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="اختيار المدة">
          {PERIOD_CHIPS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPeriod(p.id)}
              aria-pressed={period === p.id}
              className={cn(
                "rounded-full px-3 py-1.5 text-xs font-extrabold transition border",
                period === p.id ? "nk-brand-bg text-white border-transparent shadow" : "border-border bg-card hover:bg-muted",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        <label className="text-xs font-bold text-muted-foreground">
          من
          <DateInput value={from} onChange={(v) => { setFrom(v); setPeriod("custom"); setPage(1); }} aria-label="من تاريخ" className="mt-1 h-10 w-36 rounded-xl border border-input bg-card px-3 text-sm font-bold" />
        </label>
        <label className="text-xs font-bold text-muted-foreground">
          إلى
          <DateInput value={to} onChange={(v) => { setTo(v); setPeriod("custom"); setPage(1); }} aria-label="إلى تاريخ" className="mt-1 h-10 w-36 rounded-xl border border-input bg-card px-3 text-sm font-bold" />
        </label>
        <label className="text-xs font-bold text-muted-foreground">
          النوع
          <select value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} className="block mt-1 h-10 rounded-xl border border-input bg-card px-3 text-sm font-bold">
            <option value="">الكل</option>
            {Object.entries(TYPE_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold text-muted-foreground">
          الممولة
          <select value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }} className="block mt-1 h-10 rounded-xl border border-input bg-card px-3 text-sm font-bold">
            <option value="">الكل</option>
            {Object.entries(METHOD_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold text-muted-foreground flex-1 min-w-48">
          بحث باسم/كود/موبايل
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="اسم الطالب أو الكود…" className="block mt-1 w-full h-10 rounded-xl border border-input bg-card px-3 text-sm font-bold" />
        </label>
        <a
          href={`/api/ledger?export=xlsx&from=${from}&to=${to}`}
          className="h-10 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-extrabold inline-flex items-center gap-1.5 hover:bg-muted/60"
          title="ملف Excel فعلي — شيت الحركات (تحصيل · صرف مرتبات · مصروفات تشغيل · استرداد) + الدفتر التفصيلي + ملخص الأسبوع"
        >
          <Download className="w-4 h-4 text-emerald-600" /> إكسل — الحركات
        </a>
      </div>

      {/* الجدول */}
      {loading && !data ? <Loading /> : !data || data.rows.length === 0 ? (
        <EmptyState title="مفيش حركات في الفترة دي" hint="غير الفلاتر أو الفترة — أو أول ما تحصّل أول دفعة هتظهر هنا فورًا." icon={<Wallet className="w-8 h-8" />} />
      ) : (
        <div className="rounded-2xl border border-border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-xs font-extrabold text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 text-start">التاريخ والوقت</th>
                  <th className="px-3 py-2.5 text-start">الطالب</th>
                  <th className="px-3 py-2.5 text-center">النوع</th>
                  <th className="px-3 py-2.5 text-center">الممولة</th>
                  <th className="px-3 py-2.5 text-center">وارد</th>
                  <th className="px-3 py-2.5 text-center">منصرف</th>
                  <th className="px-3 py-2.5 text-start">الموظف</th>
                  <th className="px-3 py-2.5 text-center">إيصال</th>
                  <th className="px-3 py-2.5 text-center">كشف حساب</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} className="border-t border-border hover:bg-muted/40 transition" title={r.reason ?? undefined}>
                    <td className="px-3 py-2 whitespace-nowrap text-xs font-bold text-muted-foreground">
                      {formatDateAR(r.at.slice(0, 10))} <span>{formatTimeISO12(r.at)}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-extrabold">{r.student.name}</span>
                      <span className="nk-num text-xs text-muted-foreground block" dir="ltr">{r.student.code}{r.student.grade?.name ? ` · ${r.student.grade.name}` : ""}</span>
                    </td>
                    <td className="px-3 py-2 text-center">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-extrabold", TYPE_TONE[r.type] ?? "")}>{TYPE_AR[r.type] ?? r.type}</span>
                    </td>
                    <td className="px-3 py-2 text-center text-xs font-bold text-muted-foreground">{r.method ? METHOD_AR[r.method] ?? r.method : "—"}</td>
                    <td className="px-3 py-2 text-center font-extrabold text-emerald-600 nk-num">{r.inAmount != null ? fmt(r.inAmount) : "—"}</td>
                    <td className="px-3 py-2 text-center font-extrabold text-rose-600 nk-num">{r.outAmount != null ? fmt(r.outAmount) : "—"}</td>
                    <td className="px-3 py-2 text-xs font-bold text-muted-foreground">{r.staffName}</td>
                    <td className="px-3 py-2 text-center text-xs nk-num">{r.receiptNumber != null ? `#${r.receiptNumber}` : "—"}</td>
                    <td className="px-3 py-2 text-center">
                      <button
                        onClick={() => openStatement(r.student.id)}
                        disabled={stating === r.student.id}
                        className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-extrabold text-muted-foreground inline-flex items-center gap-1 hover:bg-muted/60 disabled:opacity-50"
                      >
                        <FileText className="w-3.5 h-3.5" aria-hidden />
                        {stating === r.student.id ? "…" : "كشف"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ترقيم الصفحات */}
      {data && data.total > data.pageSize && (
        <div className="flex items-center justify-center gap-3 text-sm font-extrabold">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="rounded-xl border border-border bg-card p-2 disabled:opacity-40">
            <ChevronRight className="w-4 h-4" aria-hidden />
          </button>
          <span className="text-muted-foreground">صفحة {page} من {pages} · {data.total} حركة</span>
          <button onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages} className="rounded-xl border border-border bg-card p-2 disabled:opacity-40">
            <ChevronLeft className="w-4 h-4" aria-hidden />
          </button>
        </div>
      )}

      <p className="text-[11px] font-bold text-muted-foreground flex items-center gap-1.5">
        <Printer className="w-3.5 h-3.5" aria-hidden />
        كشف الحساب بيفتح حوار الطباعة (A4) — والتحميل PDF من نفس الحوار «حفظ كملف PDF». القراءة فقط: أي تصحيح من شاشات الدفع والاسترداد وهيبان هنا فورًا.
      </p>
    </div>
  );
}
