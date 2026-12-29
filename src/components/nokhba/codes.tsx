"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  QrCode, ShoppingCart, Loader2, Plus, Minus, Pencil, Trash2, BarChart3,
  RefreshCw, KeyRound, Power, BookOpen, PackagePlus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, fmt, PAY_METHOD_LABEL, type SessionUser, formatTimeISO12 } from "./lib";
import { Stat, SectionCard, EmptyState, Loading } from "./shared";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

/* ============================================================
   كودات الحصص — بيع أكواد الدروس جنب الكتب بنفس التجربة:
   - البيع السريع هنا في الصفحة نفسها (من غير نوافذ): نوع → كمية (1) → تأكيد
   - عدد الأكواد (اختياري): المدير يحط العدد المتاح — كل بيعة بتخصم منه
     تلقائيًا والبيع بيقفل عند الصفر. من غير رقم = بيع حر من غير تتبع
   - مرجع الطالب اختياري تمامًا — عمره ما بيتطلب
   - الأسعار من نوع الكود، والإجمالي بيتحسب لوحده
   - المدير بس: إضافة/تعديل الأنواع + الأسعار + التوريد + التقرير اليومي
============================================================ */

/** حد التنبيه: العدد ≤ الرقم ده = قرب يخلص */
const CODE_LOW_STOCK = 5;

type CodeTypeRow = {
  id: string; name: string; price: number; purchasePrice: number;
  stock: number | null; // عدد الأكواد المتاح — null = من غير تتبع
  isActive: boolean; notes: string | null;
  soldQtyToday: number; soldTotalToday: number;
};

type CodeSaleRow = {
  id: string; codeType: string; studentRef: string | null; qty: number;
  unitPrice: number; total: number; method: string | null;
  date: string; createdAt: string;
};

type CodesData = {
  types: CodeTypeRow[];
  sales: CodeSaleRow[];
  stats: { soldTodayQty: number; soldTodayTotal: number; typesCount: number; today: string };
};

type TodayReport = {
  date: string; salesCount: number; qty: number; revenue: number; cost: number;
  grossProfit: number;
  perType: { name: string; qty: number; revenue: number; cost: number }[];
  books: { qty: number; revenue: number; cost: number; grossProfit: number };
};

export function CodesView({ user, openAddSignal }: { user: SessionUser; openAddSignal?: number }) {
  const isManager = user.role === "MANAGER";
  const [data, setData] = useState<CodesData | null>(null);
  const [report, setReport] = useState<TodayReport | null>(null);
  const [showReport, setShowReport] = useState(false);

  // ===== البيع السريع =====
  const [typeId, setTypeId] = useState("");
  const [qty, setQty] = useState(1);
  const [studentRef, setStudentRef] = useState("");
  const [method, setMethod] = useState("CASH");
  const [busy, setBusy] = useState(false);
  const [idemKey, setIdemKey] = useState("");

  // ===== إدارة الأنواع (مدير) =====
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CodeTypeRow | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CodeTypeRow | null>(null);
  const [restockType, setRestockType] = useState<CodeTypeRow | null>(null);

  // ب-٦: فتح فورم «إضافة كود» من زرار الهيدر — إشارة رقمية بتزيد مع كل ضغطة،
  // والتغيير بيفتح الفورم (أول تحميل مش بيشغله — useRef للقيمة السابقة)
  const prevAddSignal = useRef<number | undefined>(openAddSignal);
  useEffect(() => {
    if (openAddSignal === undefined) return;
    if (prevAddSignal.current !== undefined && openAddSignal !== prevAddSignal.current) {
      setEditing(null);
      setFormOpen(true);
    }
    prevAddSignal.current = openAddSignal;
  }, [openAddSignal]);

  const load = useCallback(async () => {
    try {
      const d = await api<CodesData>("/api/codes");
      setData(d);
      setTypeId((prev) => (prev && d.types.some((t) => t.id === prev) ? prev : d.types[0]?.id ?? ""));
    } catch { /* toast */ }
    if (isManager) {
      api<{ report: TodayReport }>("/api/codes?report=today").then((r) => setReport(r.report)).catch(() => {});
    }
  }, [isManager]);

  useEffect(() => {
    load();
    setIdemKey(`codesale-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  }, [load]);

  const types = data?.types ?? [];
  const selected = types.find((t) => t.id === typeId) ?? types[0] ?? null;
  const total = selected ? selected.price * qty : 0;
  // تتبع العدد: null = بيع حر — رقم = كمية محدودة بالمتاح وقفل عند الصفر
  const available = selected?.stock ?? null;
  const qtyCap = available ?? 999;
  const anyTracking = types.some((t) => t.stock !== null);
  const totalAvailable = types.reduce((a, t) => a + (t.stock ?? 0), 0);
  const lowCount = types.filter((t) => t.stock !== null && t.stock <= CODE_LOW_STOCK).length;

  async function sell() {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const res = await api<{ message: string; duplicate?: boolean }>("/api/codes", {
        method: "PUT",
        body: { codeTypeId: selected.id, qty, studentRef: studentRef.trim() || undefined, method, idemKey },
      });
      if (res.duplicate) toast.info(res.message);
      else toast.success(res.message);
      // جاهز للبيعة الجاية فورًا — الكمية ترجع 1 والمرجع يفضى والنوع زي ما هو
      setQty(1);
      setStudentRef("");
      setIdemKey(`codesale-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
      await load();
    } catch { /* toast shown */ } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      {/* ===== إحصائيات سريعة ===== */}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat
            label="كودات اتباعت النهاردة"
            value={<>{data.stats.soldTodayQty} <span className="text-xs font-bold opacity-70">كود</span></>}
            hint={<>{fmt(data.stats.soldTodayTotal)} جنيه</>}
            tone="brand"
            icon={<KeyRound className="w-4 h-4" />}
          />
          <Stat label="أنواع الأكواد" value={data.stats.typesCount} hint="الشغالة حاليًا" icon={<QrCode className="w-4 h-4" />} />
          {anyTracking && (
            <Stat
              label="أكواد متاحة"
              value={totalAvailable}
              hint={lowCount > 0 ? (lowCount === 1 ? "نوع قرب يخلص" : `${lowCount} أنواع قربت تخلص`) : "من الأنواع المتتبعة"}
              tone={lowCount > 0 ? "warning" : "default"}
              icon={<PackagePlus className="w-4 h-4" />}
            />
          )}
          {isManager && (
            <button onClick={() => setShowReport((v) => !v)}
              className="rounded-2xl border border-border bg-card p-4 text-start hover:bg-muted/40 transition">
              <span className="inline-flex items-center gap-2 font-extrabold text-sm">
                <BarChart3 className="w-4 h-4 nk-brand-text" /> تقرير النهاردة
              </span>
              <span className="block text-[11px] text-muted-foreground font-bold mt-1">كودات مقابل كتب — إيراد وتكلفة وربح</span>
            </button>
          )}
        </div>
      )}

      {isManager && showReport && report && <TodayReportCard report={report} />}

      {/* ===== البيع السريع — من غير أي نوافذ ===== */}
      {!data ? (
        <Loading label="جاري التحميل..." />
      ) : types.length === 0 ? (
        <div className="nk-card rounded-2xl">
          <EmptyState
            icon={<KeyRound className="w-8 h-8" />}
            title="مفيش أنواع أكواد بعد"
            hint={isManager
              ? 'اضغط "إضافة كود" تحت وسجّل أول نوع — بعد كده البيع هيبقى دقيقة واحدة.'
              : "المدير لسه ضفش أنواع الأكواد — أول ما يضيفها هتظهر هنا وتبني في ثواني."}
          />
        </div>
      ) : (
        <SectionCard
          title="بيع سريع"
          icon={<ShoppingCart className="w-4 h-4" />}
        >
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              {/* نوع الكود */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-muted-foreground">نوع الكود</label>
                <Select value={selected?.id} onValueChange={setTypeId}>
                  <SelectTrigger className="h-12 font-extrabold"><SelectValue placeholder="اختار نوع الكود" /></SelectTrigger>
                  <SelectContent>
                    {types.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name} — {fmt(t.price)} ج{t.stock !== null ? ` · متاح ${t.stock}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selected && selected.stock !== null && (
                  <p className={cn(
                    "text-xs font-bold",
                    selected.stock === 0 ? "text-rose-600" : selected.stock <= CODE_LOW_STOCK ? "text-amber-600" : "text-muted-foreground"
                  )}>
                    المتاح: {selected.stock} كود
                    {selected.stock === 0 ? " — خلص، لازم توريد" : selected.stock <= CODE_LOW_STOCK ? " — قرب يخلص" : ""}
                  </p>
                )}
              </div>
              {/* الكمية — محدودة بالمتاح لو التتبع شغال */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-muted-foreground">الكمية</label>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setQty((n) => Math.max(1, n - 1))}
                    className="w-12 h-12 rounded-xl border-2 border-input bg-card grid place-items-center active:scale-95 transition">
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    type="number" min={1} max={qtyCap} inputMode="numeric"
                    value={qty}
                    onChange={(e) => {
                      const n = Math.trunc(Number(e.target.value));
                      setQty(Number.isFinite(n) && n > 0 ? Math.min(qtyCap, n) : 1);
                    }}
                    className="nk-num w-16 h-12 text-center font-extrabold text-xl rounded-xl border-2 border-input bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label="الكمية"
                  />
                  <button type="button" onClick={() => setQty((n) => Math.min(qtyCap, n + 1))}
                    className="w-12 h-12 rounded-xl border-2 border-input bg-card grid place-items-center active:scale-95 transition">
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* مرجع الطالب — اختياري تمامًا */}
            <input
              className="flex h-12 w-full rounded-xl border border-input bg-card px-3.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="اسم أو كود الطالب (اختياري — للمرجع بس)"
              value={studentRef}
              onChange={(e) => setStudentRef(e.target.value)}
              maxLength={120}
            />

            {/* طريقة الدفع */}
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <span className="text-sm font-bold">طريقة الدفع</span>
              <div className="flex gap-1.5">
                {["CASH", "VODAFONE", "INSTAPAY"].map((m) => (
                  <button key={m} type="button" onClick={() => setMethod(m)}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs font-extrabold transition",
                      method === m ? "nk-brand-bg text-white border-transparent shadow" : "bg-card border-border text-muted-foreground"
                    )}>
                    {PAY_METHOD_LABEL[m]}
                  </button>
                ))}
              </div>
            </div>

            {/* الإجمالي + التأكيد */}
            <div className="rounded-2xl nk-brand-grad text-white px-4 py-3 flex items-center justify-between">
              <span className="font-bold text-sm">الإجمالي ({qty} × {fmt(selected?.price ?? 0)} ج)</span>
              <span className="font-extrabold text-xl nk-num" dir="ltr">{fmt(total)} ج</span>
            </div>
            <button onClick={sell} disabled={busy || !selected || selected.stock === 0}
              className="w-full nk-brand-bg text-white font-extrabold rounded-xl py-4 shadow active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2">
              {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <ShoppingCart className="w-5 h-5" />}
              تأكيد البيع
            </button>
            {selected?.stock === 0 && (
              <p className="text-xs font-bold text-rose-600 text-center">
                الأكواد خلصت — البيع متقفل لحد ما المدير يزوّد العدد من «أنواع الأكواد».
              </p>
            )}
          </div>
        </SectionCard>
      )}

      {/* ===== إدارة الأنواع (مدير) ===== */}
      {/* ب-٦: زرار «إضافة كود» بقى في هيدر الشاشة جنب «إضافة كتاب» — واحد واضح فوق من غير سكرول */}
      {isManager && (
        <SectionCard
          title="أنواع الأكواد"
          icon={<QrCode className="w-4 h-4" />}
        >
          {types.length === 0 ? (
            <EmptyState title="مفيش أنواع أكواد لسه" hint='اضغط "إضافة كود" وسجّل أول نوع (مثال: كود حصة فيزياء) بسعره.' />
          ) : (
            <div className="overflow-x-auto nk-scroll -mx-1 px-1">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="text-start text-xs text-muted-foreground border-b bg-muted/40">
                    <th className="text-start font-bold px-3 py-2.5 rounded-s-xl">الكود</th>
                    <th className="text-start font-bold px-3 py-2.5">سعر البيع</th>
                    <th className="text-start font-bold px-3 py-2.5">سعر الشراء</th>
                    <th className="text-start font-bold px-3 py-2.5">المتاح</th>
                    <th className="text-start font-bold px-3 py-2.5">النهاردة</th>
                    <th className="text-start font-bold px-3 py-2.5 rounded-e-xl">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {types.map((t) => (
                    <tr key={t.id} className="border-b last:border-0 hover:bg-muted/30 transition">
                      <td className="px-3 py-2.5 font-extrabold">{t.name}</td>
                      <td className="px-3 py-2.5 nk-num font-bold" dir="ltr">{fmt(t.price)} ج</td>
                      <td className="px-3 py-2.5 nk-num text-muted-foreground font-bold" dir="ltr">{fmt(t.purchasePrice)} ج</td>
                      <td className="px-3 py-2.5">
                        {t.stock === null ? (
                          <span className="text-xs text-muted-foreground font-bold" title="من غير تتبع عدد — حط رقم من التعديل لبدء التتبع">—</span>
                        ) : (
                          <span className={cn(
                            "inline-block rounded-full border px-2 py-0.5 text-xs font-extrabold nk-num",
                            t.stock === 0
                              ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-300"
                              : t.stock <= CODE_LOW_STOCK
                                ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:border-amber-800/60 dark:text-amber-300"
                                : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300"
                          )} dir="ltr">{t.stock}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs font-bold nk-num" dir="ltr">
                        {t.soldQtyToday > 0 ? `${t.soldQtyToday}× · ${fmt(t.soldTotalToday)} ج` : "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <button onClick={() => { setEditing(t); setFormOpen(true); }} title="تعديل"
                            className="rounded-lg border border-border bg-card p-1.5 hover:bg-muted/60 transition">
                            <Pencil className="w-4 h-4 text-muted-foreground" />
                          </button>
                          <button onClick={() => setRestockType(t)} title="توريد أكواد"
                            className="rounded-lg border border-border bg-card p-1.5 hover:bg-muted/60 transition">
                            <PackagePlus className="w-4 h-4 text-muted-foreground" />
                          </button>
                          <button
                            onClick={async () => {
                              try {
                                await api("/api/codes", { method: "PATCH", body: { id: t.id, isActive: !t.isActive } });
                                toast.success(t.isActive ? "نوع الكود اتوقف — مش هيظهر في البيع." : "نوع الكود رجع شغال.");
                                await load();
                              } catch { /* toast */ }
                            }}
                            title={t.isActive ? "إيقاف" : "تفعيل"}
                            className="rounded-lg border border-border bg-card p-1.5 hover:bg-muted/60 transition">
                            <Power className={cn("w-4 h-4", t.isActive ? "text-emerald-600" : "text-muted-foreground")} />
                          </button>
                          <button onClick={() => setConfirmDelete(t)} title="حذف"
                            className="rounded-lg border border-border bg-card p-1.5 hover:bg-rose-50 transition dark:bg-rose-950/40">
                            <Trash2 className="w-4 h-4 text-rose-500" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {/* ===== آخر مبيعات الكودات ===== */}
      {data && (
        <SectionCard title="آخر مبيعات الكودات" icon={<ShoppingCart className="w-4 h-4" />}>
          {data.sales.length === 0 ? (
            <EmptyState title="لسه مفيش مبيعات كودات" hint="أول ما تبيع كود هيظهر هنا." />
          ) : (
            <div className="overflow-x-auto nk-scroll -mx-1 px-1">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="text-start text-xs text-muted-foreground border-b bg-muted/40">
                    <th className="text-start font-bold px-3 py-2.5 rounded-s-xl">الكود</th>
                    <th className="text-start font-bold px-3 py-2.5">المرجع</th>
                    <th className="text-start font-bold px-3 py-2.5">الكمية</th>
                    <th className="text-start font-bold px-3 py-2.5">الإجمالي</th>
                    <th className="text-start font-bold px-3 py-2.5 rounded-e-xl">الوقت</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sales.map((s) => (
                    <tr key={s.id} className="border-b last:border-0">
                      <td className="px-3 py-2.5 font-extrabold">
                        {s.codeType}
                        <span className="block text-[10px] text-muted-foreground font-bold">{PAY_METHOD_LABEL[s.method ?? "CASH"] ?? s.method}</span>
                      </td>
                      <td className="px-3 py-2.5 font-bold text-xs">{s.studentRef ?? "—"}</td>
                      <td className="px-3 py-2.5 nk-num font-bold" dir="ltr">{s.qty}×</td>
                      <td className="px-3 py-2.5 font-extrabold text-emerald-700 dark:text-emerald-300 nk-num" dir="ltr">{fmt(s.total)} ج</td>
                      <td className="px-3 py-2.5 text-[11px] text-muted-foreground font-bold">
                        {s.date === data.stats.today ? "النهاردة" : s.date}
                        {" · "}
                        {formatTimeISO12(s.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {/* ===== المودالات (مدير) ===== */}
      <CodeTypeFormDialog
        open={formOpen}
        editing={editing}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        onSaved={() => { setFormOpen(false); setEditing(null); load(); }}
      />
      <DeleteCodeDialog
        target={confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onDone={() => { setConfirmDelete(null); load(); }}
      />
      <RestockCodeDialog
        target={restockType}
        onClose={() => setRestockType(null)}
        onDone={() => { setRestockType(null); load(); }}
      />
    </div>
  );
}

/* =====================================================================
   تقرير النهاردة — كودات مقابل كتب (مدير)
===================================================================== */

function TodayReportCard({ report }: { report: TodayReport }) {
  return (
    <SectionCard title={`تقرير كودات النهاردة (${report.date})`} icon={<BarChart3 className="w-4 h-4" />}>
      {report.salesCount === 0 ? (
        <EmptyState title="مفيش مبيعات كودات النهاردة" hint="أول بيعة هتظهر هنا مع الربح محسوب فورًا." />
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {([
              ["كودات اتباعت", `${report.qty} كود`, "text-foreground"],
              ["إيراد الكودات", `${fmt(report.revenue)} ج`, "text-foreground"],
              ["تكلفة الشراء", `${fmt(report.cost)} ج`, "text-muted-foreground"],
              ["الربح الإجمالي", `${fmt(report.grossProfit)} ج`, "text-emerald-600"],
            ] as const).map(([label, value, cls]) => (
              <div key={label} className="rounded-xl border border-border bg-card/70 p-3">
                <div className="text-[10px] font-bold text-muted-foreground">{label}</div>
                <div className={cn("text-lg font-extrabold nk-num mt-0.5", cls)} dir="ltr">{value}</div>
              </div>
            ))}
          </div>

          {report.perType.length > 0 && (
            <div className="rounded-xl border border-border bg-card/60 divide-y divide-border">
              {report.perType.map((t) => (
                <div key={t.name} className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-bold">
                  <span className="font-extrabold">{t.name}</span>
                  <span className="nk-num text-muted-foreground" dir="ltr">
                    {t.qty}× · {fmt(t.revenue)} ج − {fmt(t.cost)} ج ={" "}
                    <span className="text-emerald-600 font-extrabold">{fmt(t.revenue - t.cost)} ج</span>
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-xl bg-muted/50 px-3 py-2.5 text-xs font-bold text-muted-foreground flex items-center gap-2">
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>
              للمراجعة — الكتب النهاردة: {report.books.qty} نسخة · {fmt(report.books.revenue)} ج (ربح {fmt(report.books.grossProfit)} ج) —
              تقريرها الكامل في تاب «الكتب والمخزون».
            </span>
          </div>
        </div>
      )}
    </SectionCard>
  );
}

/* =====================================================================
   إضافة / تعديل نوع كود (مدير)
===================================================================== */

function CodeTypeFormDialog({ open, editing, onClose, onSaved }: {
  open: boolean; editing: CodeTypeRow | null; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [purchasePrice, setPurchasePrice] = useState("");
  const [stock, setStock] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? "");
      setPrice(editing ? String(editing.price / 100) : "");
      setPurchasePrice(editing && editing.purchasePrice > 0 ? String(editing.purchasePrice / 100) : "");
      setStock(editing && editing.stock !== null ? String(editing.stock) : "");
    }
  }, [open, editing]);

  async function save() {
    if (busy) return;
    const stockTrim = stock.trim();
    if (stockTrim !== "" && (!/^\d+$/.test(stockTrim) || Number(stockTrim) > 99999)) {
      toast.error("عدد الأكواد لازم يكون رقم صحيح ≥ 0.");
      return;
    }
    const body: Record<string, unknown> = {
      name: name.trim(),
      price: Number(price),
      purchasePrice: purchasePrice.trim() ? Number(purchasePrice) : 0,
      // فاضي = من غير تتبع عدد — رقم = يبدأ التتبع (البيع يخصم منه تلقائيًا)
      stock: stockTrim === "" ? null : Number(stockTrim),
    };
    setBusy(true);
    try {
      if (editing) await api("/api/codes", { method: "PATCH", body: { id: editing.id, ...body } });
      else await api("/api/codes", { method: "POST", body });
      toast.success(editing ? "اتعدل نوع الكود — المبيعات القديمة زي ما هي." : "اتضاف نوع الكود — جاهز للبيع فورًا.");
      onSaved();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && !v && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="w-5 h-5 nk-brand-text" /> {editing ? "تعديل نوع كود" : "إضافة نوع كود"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-sm font-bold">اسم الكود</label>
            <input value={name} onChange={(e) => setName(e.target.value)}
              placeholder="مثال: كود حصة فيزياء أونلاين"
              className="flex h-11 w-full rounded-xl border border-input bg-card px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-sm font-bold">سعر البيع (ج)</label>
              <input type="number" min={0} step="0.5" inputMode="decimal" value={price}
                onChange={(e) => setPrice(e.target.value)} placeholder="50"
                className="nk-num flex h-11 w-full rounded-xl border border-input bg-card px-3 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" dir="ltr" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-bold">سعر الشراء (ج)</label>
              <input type="number" min={0} step="0.5" inputMode="decimal" value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)} placeholder="اختياري"
                className="nk-num flex h-11 w-full rounded-xl border border-input bg-card px-3 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" dir="ltr" />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-bold">عدد الأكواد المتاح</label>
            <input dir="ltr" inputMode="numeric" value={stock}
              onChange={(e) => setStock(e.target.value.replace(/[^\d]/g, ""))} placeholder="اختياري — العدد اللي معاك"
              className="nk-num flex h-11 w-full rounded-xl border border-input bg-card px-3 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <p className="text-[11px] text-muted-foreground font-semibold">
              حط العدد اللي معاك (مثال: 100 كود) — كل بيعة بتخصم منه تلقائيًا والبيع بيقفل لما يخلص.
              سيبه فاضي = بيع من غير تتبع عدد.
            </p>
          </div>
          <p className="text-[11px] text-muted-foreground font-semibold">
            سعر الشراء اختياري — بيستخدم لحساب الربح. تغيير الأسعار هنا مبيأثرش على المبيعات المسجلة قبل كده.
          </p>
          <button onClick={save} disabled={busy || name.trim().length < 3 || !price}
            className="nk-brand-bg text-white font-extrabold rounded-xl px-4 py-3 text-sm w-full inline-flex items-center justify-center gap-2 shadow disabled:opacity-60">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {editing ? "حفظ التعديل" : "إضافة الكود"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* =====================================================================
   حذف نوع كود (مدير) — لو له مبيعات بيتم أرشفة بدل الحذف
===================================================================== */

function DeleteCodeDialog({ target, onClose, onDone }: {
  target: CodeTypeRow | null; onClose: () => void; onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function del() {
    if (!target || busy) return;
    setBusy(true);
    try {
      const res = await api<{ archived?: boolean }>(`/api/codes?id=${target.id}`, { method: "DELETE" });
      toast.success(res.archived ? "اتأرشف نوع الكود — مبيعاته القديمة محفوظة." : "اتحذف نوع الكود.");
      onDone();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="w-5 h-5 text-rose-500" /> حذف «{target?.name}»؟
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm font-bold text-muted-foreground leading-relaxed">
          لو النوع ده له مبيعات مسجلة، هيتم أرشفته بس ومبيعاته التاريخية هتفضل محفوظة زي ما هي.
        </p>
        <div className="flex gap-2">
          <button onClick={del} disabled={busy}
            className="flex-1 bg-rose-600 text-white font-extrabold rounded-xl py-3 text-sm active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            تأكيد الحذف
          </button>
          <button onClick={onClose} disabled={busy} className="rounded-xl border border-border bg-card font-bold px-5 text-sm">إلغاء</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* =====================================================================
   توريد أكواد (مدير) — بالموجب = أكواد جديدة وصلت · بالسالب = تسوية عدد ناقص
===================================================================== */

function RestockCodeDialog({ target, onClose, onDone }: {
  target: CodeTypeRow | null; onClose: () => void; onDone: () => void;
}) {
  const [qty, setQty] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (target) setQty(""); }, [target]);

  const n = Math.trunc(Number(qty));
  const valid = qty.trim() !== "" && Number.isFinite(n) && n !== 0;

  async function restock() {
    if (!target || !valid || busy) return;
    setBusy(true);
    try {
      const res = await api<{ codeType: { stock: number | null } }>("/api/codes", {
        method: "PATCH",
        body: { id: target.id, addStock: n },
      });
      toast.success(
        n > 0
          ? `تم توريد ${n} كود، المتاح دلوقتي ${res.codeType.stock ?? 0}.`
          : `تم خصم ${-n} كود، المتاح دلوقتي ${res.codeType.stock ?? 0}.`
      );
      onDone();
    } catch { /* toast */ } finally { setBusy(false); }
  }

  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PackagePlus className="w-5 h-5 nk-brand-text" /> توريد أكواد — {target?.name}
          </DialogTitle>
        </DialogHeader>
        <div className="flex items-center justify-between rounded-xl bg-muted/50 px-3 py-2">
          <span className="text-xs font-bold text-muted-foreground">المتاح حاليًا</span>
          <span className="nk-num font-extrabold" dir="ltr">
            {target?.stock === null || target?.stock === undefined ? "مش متتبع" : target.stock}
          </span>
        </div>
        <input dir="ltr" inputMode="numeric" value={qty}
          onChange={(e) => setQty(e.target.value.replace(/[^\d-]/g, ""))} placeholder="مثال: 50"
          className="nk-num flex h-12 w-full rounded-xl border border-input bg-card px-3 text-lg font-extrabold text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onKeyDown={(e) => { if (e.key === "Enter" && valid) restock(); }} />
        <p className="text-[11px] text-muted-foreground font-semibold">
          الكمية بالموجب = أكواد جديدة وصلت · بالسالب = تسوية عدد ناقص.
          {target?.stock == null && " أول رقم بتكتبه هيبدأ التتبع التلقائي للعدد."}
        </p>
        <button onClick={restock} disabled={!valid || busy}
          className="nk-brand-bg text-white font-extrabold rounded-xl py-3 text-sm w-full inline-flex items-center justify-center gap-2 shadow disabled:opacity-60">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <PackagePlus className="w-4 h-4" />}
          تأكيد التوريد
        </button>
      </DialogContent>
    </Dialog>
  );
}


