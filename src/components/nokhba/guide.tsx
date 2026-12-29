"use client";

/* ============================================================
   الدليل الكامل + الأسئلة الشائعة (جولة تبسيط القايمة 2026-12)
   ------------------------------------------------------------
   - شاشة واحدة بتشرح التابات الستة كلها شاشة شاشة، بفلترة الدور
     (المدرس مش هيشوف شاشات المدير أصلًا).
   - الأسئلة من نفس مصدر الحقيقة بتاع زرار المساعدة (help-content.tsx)
     — سؤال متضاف هناك بيظهر هنا لوحده، من غير تكرار.
   - قاعدة الفريق: أي ميزة جديدة = تحديث help-content.tsx (جولة + أسئلة)
     + وصف الشاشة هنا (VIEW_GUIDE). مسجّلة في AGENTS.md.
   - زرار «شغّل الجولة» بيطلق نفس الجولة التفاعلية (nk-start-tour).
============================================================ */

import { useMemo, useState } from "react";
import { Compass, ChevronDown, CircleHelp, Search, ArrowLeft } from "lucide-react";
import { t } from "@/lib/lang";
import type { SessionUser } from "./lib";
import { tabsForRole, navLabel, type ViewId } from "./shell";
import { FAQ_ITEMS, type FaqItem } from "./help-content";
import { filterQa } from "./help";

/** وصف سطر واحد لكل شاشة — التحديث هنا إجباري مع أي ميزة جديدة (AGENTS.md) */
const VIEW_GUIDE: Partial<Record<ViewId, string>> = {
  reception: "شاشة التشغيل الرئيسية: مجموعات النهاردة كلها قدامك من أول اليوم (حتى بعد ميعادها)، رصد حضور بضغطة واحدة، الكاش بيتسجل لوحده بسعر الحصة، والمحفظة بضغطة تانية — وسداد الحصة من المحفظة بيسجّل الحضور لوحده. والجلسات الخاصة ظاهرة جنب الحصص في نفس الشاشة. وقفل المجموعة لما تخلص — وتفتح تاني لما تحتاج.",
  scan: "ماسح كروت QR: امسح الكارت بالكاميرا أو اكتب الكود، والحضور بيتقيد والخصم بيحصل فورًا. شغال أوفلاين وبيتزامن لوحده.",
  private: "الجلسات الخاصة (قاعات مستأجرة): بتفتح من استقبال الحضور مباشرة (زرار «جلسة خاصة جديدة») وبتظهر جنب الحصص، والمدرس بيسجل عدد الحضور الكلي من بورتاله — من غير أسماء طلاب. الشاشة دي للسجل الكامل (١٤ يوم) والتصحيحات.",
  home: "لوحة اليوم: حصص النهاردة بحالاتها + يومية النخبة + أرقام اليوم لحظية + نجم الأسبوع (للمدير) وكارت حضور الموظفين.",
  students: "أرشيف الطلاب: بحث فوري، إضافة طالب بكود وQR تلقائي، وملف كل طالب فيه رصيده وحضوره ومجموعاته وشهاداته.",
  messages: "واتساب منظم: طابور رسايل — تنبيه رصيد تلقائي، رسايل مجموعات، وحملات — من غير تكرار ولا سبام.",
  payments: "استلام الفلوس: بحث الطالب، المطلوب محسوب لك، إيصال مرقّم فورًا، والدفع كاش افتراضي بضغطة.",
  accounting: "عقل الفلوس: يومية الخزنة (افتتاحي ← تعداد درج ← تقفيل بالفرق) ومستحقات المدرسين — والتقارير بقوا تاب مستقل في «الإعدادات والتقارير».",
  expenses: "مصروفات السنتر بتصنيفاتها، وبتدخل في صافي اليوم والشهر تلقائيًا.",
  books: "مخزون ومبيعات الكتب وكودات الحصص: بيع بخصم فوري من المخزون وتسجيل في خزنة اليوم، وتحذير إعادة الطلب.",
  groups: "قلب النظام: المجموعات بالمواد والمرحلة والمدرس وسعر الحصة ونسبته، والسعة (عدد المقاعد) والمتاح منها، وأكواد المجموعات.",
  schedule: "الجداول الأسبوعية: فتح الحصص في ميعادها، قفل تلقائي بتثبيت الأرقام، وإعادة فتح لو غلطت.",
  myschedule: "جدولك انت: مجموعاتك وأيامك وأوقاتك، بيتحدث لوحده مع أي تغيير في الجدول.",
  teachers: "ملفات المدرسين: بياناتهم ومجموعاتهم ومستحقاتهم، وكود بورتالهم بضغطة.",
  teachrequests: "طلبات المدرسين: اعتماد الانضمام بكود بورتال، وطلبات تسجيل الطلاب في المجموعات.",
  settings: "الإعدادات: هوية السنتر، بذر/إكمال المنهج (صفوف ومواد بفحص مبدئي وتقرير)، الموظفين وصلاحياتهم وكلمات السر المؤقتة، ميزات الحضور المتقدمة، قوالب الرسايل، و«زكي، العقل الذكي» (توصيل موديل خارجي أو مسح الإعداد للرجوع لعقل السيرفر).",
  reports: "التقارير: تقرير المدرس والمجموعة والصف والفترة والملخص الشامل — بالأرقام القروش ونسب المدرسين، مع تصدير CSV/Excel. جوه تاب «الإعدادات والتقارير».",
  ledger: "الدفتر المالي: كل حركات فلوس الطلاب بالفلاتر، ملخص الأسبوعين بالفروق، كشف حساب لكل طالب جاهز للطباعة، وتصدير إكسل بملخص الأسبوع — قراءة فقط.",
  approvals: "بوابة أمان المدير: كل استرداد أو تسوية من موظف مش صاحي صلاحيتها بتوصلك هنا بالسبب والمبلغ، تعتمد أو ترفض.",
  emergency: "الطوارئ: استيراد دفعة بيانات كاملة (طلاب وحركات) مرة واحدة بمعاينة ومفاتيح منع تكرار.",
  reglink: "التسجيل الذاتي: لينك/QR يفتحه ولي الأمر أو المدرس يسجّل بياناته، وانت تعتمد من الموافقات.",
  help: "أنت هنا 😄 — الدليل الكامل والأسئلة الشائعة عن النظام كله.",
};

export function GuideView({ user }: { user: SessionUser }) {
  const role = user.role === "MANAGER" ? "MANAGER" : user.role === "TEACHER" ? "TEACHER" : "RECEPTIONIST";
  const hubs = useMemo(() => tabsForRole(role), [role]);
  const [q, setQ] = useState("");
  const [openHub, setOpenHub] = useState<string | null>(hubs[0]?.id ?? null);

  const visibleQa = useMemo(() => filterQa(FAQ_ITEMS, { role }), [role]);
  const results = useMemo(() => {
    const needle = q.trim();
    if (!needle) return null;
    return visibleQa.filter((f) => f.q.includes(needle) || f.a.includes(needle) || f.viewLabel.includes(needle));
  }, [q, visibleQa]);

  const go = (v: string) => {
    window.dispatchEvent(new CustomEvent("nk-navigate", { detail: { view: v } }));
  };

  return (
    <div className="space-y-4 max-w-[860px]">
      {/* الهيدر */}
      <div className="rounded-2xl border border-border bg-card p-4 md:p-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-lg font-extrabold nk-brand-text flex items-center gap-2">
              <CircleHelp className="w-5 h-5" />
              {t("دليل النظام الكامل", "The complete system guide")}
            </h1>
            <p className="text-[13px] text-muted-foreground font-semibold mt-1 leading-relaxed">
              {t(
                "كل تاب وتحت شاشاته، وإزاي تستخدمه في شغلك اليومي — وتحت الأسئلة الشائعة كلها. الدليل بيتحدّث مع كل ميزة جديدة.",
                "Every tab and its screens, how to use them daily — with the full FAQ below. Updated with every new feature.",
              )}
            </p>
          </div>
          <button
            onClick={() => window.dispatchEvent(new Event("nk-start-tour"))}
            className="nk-btn-brand h-10 px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 shrink-0"
            data-tour="guide-restart-tour"
          >
            <Compass className="w-4 h-4" />
            {t("شغّل الجولة التفاعلية", "Start the guided tour")}
          </button>
        </div>
      </div>

      {/* التابات وشاشاتها */}
      <div className="grid gap-2.5">
        {hubs.map((h) => {
          const open = openHub === h.id;
          return (
            <div key={h.id} className="rounded-2xl border border-border bg-card overflow-hidden">
              <button
                onClick={() => setOpenHub(open ? null : h.id)}
                aria-expanded={open}
                className="w-full flex items-center gap-3 px-4 py-3 text-start hover:bg-muted/50 transition"
              >
                <span className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 ${open ? "nk-brand-bg text-white" : "bg-muted text-muted-foreground"}`}>
                  {h.icon}
                </span>
                <span className="flex-1 min-w-0">
                  <b className="block text-sm font-extrabold">{t(h.label, h.en)}</b>
                  <small className="block text-[11px] text-muted-foreground font-bold">
                    {h.subs.map((v) => navLabel(v)).join(" · ")}
                  </small>
                </span>
                <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform shrink-0 ${open ? "rotate-180" : ""}`} />
              </button>
              {open && (
                <div className="px-4 pb-4 pt-1 border-t bg-muted/20 grid gap-2.5">
                  {h.subs.map((v) => (
                    <div key={v} className="flex items-start gap-2.5 rounded-xl bg-card border border-border p-3">
                      <div className="flex-1 min-w-0">
                        <b className="block text-[13px] font-extrabold">{navLabel(v)}</b>
                        <p className="text-[12px] leading-relaxed text-foreground/80 mt-0.5">{VIEW_GUIDE[v] ?? ""}</p>
                      </div>
                      <button
                        onClick={() => go(v)}
                        className="shrink-0 h-8 px-3 rounded-lg border border-border text-[11px] font-extrabold text-muted-foreground hover:text-foreground hover:bg-muted transition inline-flex items-center gap-1"
                        aria-label={`${t("افتح شاشة", "Open screen")} ${navLabel(v)}`}
                      >
                        {t("افتح", "Open")}
                        <ArrowLeft className="w-3 h-3" aria-hidden />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* الأسئلة الشائعة — كلها، بفلترة الدور */}
      <div className="rounded-2xl border border-border bg-card p-4 md:p-5">
        <h2 className="text-base font-extrabold mb-1">{t("الأسئلة الشائعة", "Frequently asked questions")}</h2>
        <p className="text-[12px] text-muted-foreground font-semibold mb-3">
          {t("نفس بنك أسئلة زرار المساعدة — دور بالكلمة (رصيد، إيصال، حضور…) وانت هتلاقي.", "Same Q&A bank as the help button — search by keyword (balance, receipt, attendance…).")}
        </p>
        <div className="relative mb-3">
          <Search className="w-4 h-4 absolute top-1/2 -translate-y-1/2 start-3 text-muted-foreground" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("ابحث في الأسئلة…", "Search questions…")}
            className="w-full h-11 rounded-xl border border-input bg-card ps-9 pe-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("بحث في الأسئلة الشائعة", "Search FAQ")}
          />
        </div>

        {results ? (
          <div className="space-y-2">
            {results.length === 0 ? (
              <p className="text-sm text-muted-foreground font-semibold py-3 text-center">
                {t("مفيش سؤال بالكلمات دي — جرب كلمة تانية، أو اسأل فريق التطوير وهيتضاف.", "No matches — try another word, or ask the dev team and it'll be added.")}
              </p>
            ) : (
              results.map((f) => <GuideFaq key={f.q} f={f} />)
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {groupedByLabel(visibleQa).map(([label, items]) => (
              <section key={label}>
                <h3 className="text-[13px] font-extrabold text-muted-foreground mb-2">{label}</h3>
                <div className="space-y-2">
                  {items.map((f) => <GuideFaq key={f.q} f={f} />)}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** تجميع الأسئلة حسب الشاشة (بنفس ترتيب ظهورها في الكتالوج) */
function groupedByLabel(items: FaqItem[]): [string, FaqItem[]][] {
  const byLabel = new Map<string, FaqItem[]>();
  for (const f of items) {
    const arr = byLabel.get(f.viewLabel) ?? [];
    arr.push(f);
    byLabel.set(f.viewLabel, arr);
  }
  return [...byLabel.entries()];
}

/** سؤال وجواب بـ<details> — المحتوى النادر بيبدأ مقفول وبيفتح بضغطة (بدون جافاسكريبت) */
function GuideFaq({ f }: { f: FaqItem }) {
  return (
    <details className="rounded-xl border border-border bg-card overflow-hidden group">
      <summary className="flex items-center justify-between gap-2 px-3.5 py-3 cursor-pointer list-none hover:bg-muted/50 transition select-none">
        <span className="font-extrabold text-[13px] leading-snug">{f.q}</span>
        <ChevronDown className="w-4 h-4 text-muted-foreground transition-transform group-open:rotate-180 shrink-0" aria-hidden />
      </summary>
      <div className="px-3.5 pb-3.5 pt-2.5 border-t bg-muted/20">
        <p className="text-[12.5px] leading-relaxed text-foreground/85">{f.a}</p>
      </div>
    </details>
  );
}
