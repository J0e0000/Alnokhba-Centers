"use client";

import { useCallback, useEffect, useState } from "react";
import { SearchCheck, RefreshCw, CheckCircle2, XCircle, AlertTriangle, Globe, History } from "lucide-react";
import { api } from "./lib";
import type { SeoReport, SeoIssue, SeoSeverity } from "@/lib/seo-audit";

/* ============================================================
   مركز تحكم SEO — view أدمن المنصة (مستورد داخل AdminPortalShell)
   ------------------------------------------------------------
   - فحص حي للصفحات العامة + sitemap + robots + llms + فهرسية الخاصة.
   - النتيجة والدرجة من محرك التدقيق الفعلي (src/lib/seo-audit.ts) —
     مفيش رقم تجميلي: كل مشكلة ظاهرة مع سببها وإصلاحها المقترح.
   - القرارات (موافقة/رفض) بتتسجل في سجل التدقيق append-only —
     التنفيذ الفعلي للإصلاحات في الكود بالمراجعة والنشر (سياسة موثقة).
============================================================ */

type Decision = { fixId: string; decision: "approve" | "reject"; by: string; note: string; at: string };
type HistoryItem = { at: string; by: string; summary: unknown };

const SEV_META: Record<SeoSeverity, { label: string; cls: string }> = {
  critical: { label: "حرجة", cls: "text-[var(--nk-danger-strong)] border-[var(--nk-danger-strong)]/40 bg-[var(--nk-danger-strong)]/10" },
  high: { label: "عالية", cls: "text-[var(--nk-warn-strong)] border-[var(--nk-warn-strong)]/40 bg-[var(--nk-warn-strong)]/10" },
  medium: { label: "متوسطة", cls: "text-amber-500 border-amber-500/40 bg-amber-500/10" },
  low: { label: "منخفضة", cls: "text-muted-foreground border-border bg-muted/40" },
};

const AUTOMATION_LABEL: Record<SeoIssue["automation"], string> = {
  "self-healing": "ديناميكي — بيتصلح مع نشر تعديل seo.ts",
  manual: "تعديل بالكود بالمراجعة",
  none: "إجراء فوري خارج الكود",
};

export function AdminSeoView() {
  const [report, setReport] = useState<SeoReport | null>(null);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true); setErr(null);
    api<{ report: SeoReport; decisions: Decision[]; history: HistoryItem[] }>("/api/seo")
      .then((d) => { setReport(d.report); setDecisions(d.decisions ?? []); setHistory(d.history ?? []); })
      .catch((e) => setErr(e instanceof Error ? e.message : "فشل تحميل التقرير"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = useCallback(async () => {
    setRunning(true); setErr(null);
    try {
      const d = await api<{ report: SeoReport }>("/api/seo", { method: "POST", body: { action: "run" } });
      setReport(d.report);
      // القرارات ممكن اتغيرت برضه — حدّث من GET خفيف
      api<{ decisions: Decision[]; history: HistoryItem[] }>("/api/seo")
        .then((g) => { setDecisions(g.decisions ?? []); setHistory(g.history ?? []); })
        .catch(() => {});
    } catch (e) {
      setErr(e instanceof Error ? e.message : "الفحص ماعملش");
    } finally { setRunning(false); }
  }, []);

  const decide = useCallback(async (fixId: string, decision: "approve" | "reject") => {
    try {
      await api("/api/seo", { method: "POST", body: { action: "decide", fixId, decision }, silent: true });
      setDecisions((ds) => [{ fixId, decision, by: "أنت", note: "", at: new Date().toISOString() }, ...ds]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "القرار متسجلش");
    }
  }, []);

  const decidedFor = (fixId: string) => decisions.find((d) => d.fixId === fixId);

  if (loading) return <div className="p-6 text-sm font-extrabold text-muted-foreground">بيجهّز التقرير…</div>;
  if (err && !report) return <div className="p-6 text-sm font-extrabold text-[var(--nk-danger-strong)]">{err}</div>;
  if (!report) return null;

  const sevCount = (s: SeoSeverity) => report.issues.filter((i) => i.severity === s).length;
  const scoreCls = report.score >= 90 ? "text-emerald-500" : report.score >= 75 ? "nk-brand-text" : report.score >= 50 ? "text-[var(--nk-warn-strong)]" : "text-[var(--nk-danger-strong)]";

  return (
    <div className="space-y-4 max-w-5xl" data-testid="seo-center">
      {/* رأس القسم */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-xl nk-brand-bg flex items-center justify-center text-white shrink-0"><SearchCheck className="w-5 h-5" /></span>
          <div>
            <h2 className="text-lg font-extrabold leading-tight">مركز تحكم SEO</h2>
            <p className="text-[11.5px] text-muted-foreground font-bold">فحص حي على {report.baseUrl} — قرارات الإصلاح بتتسجل في سجل التدقيق</p>
          </div>
        </div>
        <button
          onClick={run} disabled={running}
          className="h-10 rounded-xl px-4 font-extrabold text-sm nk-btn-brand flex items-center gap-2 disabled:opacity-60"
          data-testid="seo-run"
        >
          <RefreshCw className={"w-4 h-4" + (running ? " animate-spin" : "")} />
          {running ? "بيفحص…" : "فحص جديد"}
        </button>
      </div>

      {err && <p className="text-[12.5px] font-extrabold text-[var(--nk-danger-strong)]">{err}</p>}

      {/* النتيجة الإجمالية */}
      <div className="rounded-2xl border border-border bg-card p-4 grid grid-cols-2 md:grid-cols-4 gap-3" data-testid="seo-score">
        <div className="col-span-2 md:col-span-1 flex items-center gap-3">
          <span className={"nk-num text-5xl font-extrabold " + scoreCls}>{report.score}</span>
          <span className="text-sm font-extrabold text-muted-foreground leading-tight">من 100<br />{report.grade}</span>
        </div>
        <div className="text-[12px] font-bold text-muted-foreground grid grid-cols-2 gap-y-1 content-center">
          <span className="text-[var(--nk-danger-strong)]">حرجة: {sevCount("critical")}</span>
          <span className="text-[var(--nk-warn-strong)]">عالية: {sevCount("high")}</span>
          <span>متوسطة: {sevCount("medium")}</span>
          <span>منخفضة: {sevCount("low")}</span>
        </div>
        <div className="text-[12px] font-bold text-muted-foreground grid grid-cols-2 gap-y-1 content-center nk-num">
          <span>صفحات: {report.stats.pagesChecked}</span>
          <span>لينكات مكسورة: {report.stats.linksBroken}</span>
          <span>TTFB: {report.stats.ttfbMs}ms</span>
          <span>HTML: {Math.round(report.stats.htmlBytes / 1024)}KB</span>
        </div>
        <div className="text-[11.5px] text-muted-foreground font-bold self-center">
          آخر فحص: {new Date(report.generatedAt).toLocaleString("ar-EG")}<br />
          زمن الفحص: {report.stats.elapsedMs}ms
        </div>
      </div>

      {/* فحوصات البنية */}
      <div className="rounded-2xl border border-border bg-card p-4">
        <h3 className="text-sm font-extrabold mb-2.5">فحوصات البنية (sitemap / robots / llms / الفهرسية)</h3>
        <div className="grid md:grid-cols-2 gap-2">
          {report.checks.map((c) => (
            <div key={c.name} className="flex items-start gap-2 rounded-xl border border-border bg-background px-3 py-2 text-[12px]">
              {c.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" /> : <XCircle className="w-4 h-4 text-[var(--nk-danger-strong)] shrink-0 mt-0.5" />}
              <div className="min-w-0">
                <b className="font-extrabold">{c.name}</b>
                <span className="block text-muted-foreground font-bold">{c.details}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* المشاكل + القرارات */}
      <div className="rounded-2xl border border-border bg-card p-4">
        <h3 className="text-sm font-extrabold mb-2.5">المشاكل ({report.issues.length}) — كل واحدة بعرض: الخطورة · الصفحة · السبب · الإصلاح المقترح</h3>
        {report.issues.length === 0 && <p className="text-[12.5px] font-extrabold text-emerald-500">مفيش مشاكل مكتشفة في آخر فحص ✅</p>}
        <div className="grid gap-2">
          {report.issues.map((i) => {
            const d = decidedFor(i.id);
            return (
              <div key={i.id} className="rounded-xl border border-border bg-background px-3 py-2.5" data-testid={`seo-issue-${i.id}`}>
                <div className="flex items-center gap-2 flex-wrap text-[12px]">
                  <span className={"rounded-full border px-2 py-0.5 text-[10.5px] font-extrabold " + SEV_META[i.severity].cls}>{SEV_META[i.severity].label}</span>
                  <span className="rounded-full border border-border px-2 py-0.5 text-[10.5px] font-extrabold text-muted-foreground nk-num" dir="ltr">{i.page}</span>
                  <b className="font-extrabold text-[13px]">{i.title}</b>
                </div>
                <p className="text-[12px] text-muted-foreground font-bold mt-1.5 mb-0 leading-relaxed">{i.explanation}</p>
                <p className="text-[12px] font-bold mt-1 mb-0"><b className="text-muted-foreground">الإصلاح المقترح:</b> {i.fix}</p>
                <div className="flex items-center gap-2 flex-wrap mt-2">
                  <span className="text-[10.5px] font-extrabold text-muted-foreground rounded-full border border-border px-2 py-0.5">{AUTOMATION_LABEL[i.automation]}</span>
                  {d ? (
                    <span className={"text-[10.5px] font-extrabold rounded-full px-2 py-0.5 " + (d.decision === "approve" ? "text-emerald-500 border border-emerald-500/40" : "text-muted-foreground border border-border")}>
                      {d.decision === "approve" ? "معتمد" : "مرفوض"} — {d.by}
                    </span>
                  ) : (
                    <span className="flex gap-1.5 ms-auto">
                      <button onClick={() => decide(i.id, "approve")} className="h-7 rounded-lg border border-emerald-500/40 px-2.5 text-[11px] font-extrabold text-emerald-500 hover:bg-emerald-500/10" data-testid={`seo-approve-${i.id}`}>اعتماد</button>
                      <button onClick={() => decide(i.id, "reject")} className="h-7 rounded-lg border border-border px-2.5 text-[11px] font-extrabold text-muted-foreground hover:bg-muted/50" data-testid={`seo-reject-${i.id}`}>رفض</button>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-[10.5px] text-muted-foreground font-bold mt-3 mb-0">
          سياسة الأمان: مركز التحكم عمره ما بيغيّر توجيهات الفهرسة أو المحتوى المنشور تلقائيًا — التوجيهات ملك الكود (seo.ts) والتنفيذ بالمراجعة والنشر.
        </p>
      </div>

      {/* سجل الفحوصات */}
      <div className="rounded-2xl border border-border bg-card p-4">
        <h3 className="text-sm font-extrabold mb-2.5 flex items-center gap-1.5"><History className="w-4 h-4" /> سجل الفحوصات (آخر {history.length})</h3>
        {history.length === 0 && <p className="text-[12px] text-muted-foreground font-bold">لسه مفيش فحص متسجل — اضغط «فحص جديد».</p>}
        <div className="grid gap-1.5">
          {history.map((h, idx) => {
            const s = (h.summary ?? {}) as { score?: number; grade?: string; critical?: number; high?: number };
            return (
              <div key={idx} className="flex items-center gap-2 flex-wrap text-[12px] font-bold text-muted-foreground">
                <span className="nk-num font-extrabold text-foreground">{s.score ?? "—"}</span>
                <span>{s.grade ?? ""}</span>
                <span className="nk-num">حرجة {s.critical ?? 0} · عالية {s.high ?? 0}</span>
                <span className="ms-auto nk-num">{new Date(h.at).toLocaleString("ar-EG")}</span>
                <span>— {h.by}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
