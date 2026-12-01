#!/usr/bin/env python3
"""ترجمة الداشبورد — دفعة 1: المكونات المشتركة (سطر الانتباه، التابات، الرسوم، الكانبان)."""
P = "/home/z/my-project/src/components/nokhba/dashboard.tsx"
s = open(P).read()
pairs = [
    # طبقة اللغة
    ('import { PageHeader, SectionCard, Loading, EmptyState } from "./shared";',
     'import { PageHeader, SectionCard, Loading, EmptyState } from "./shared";\nimport { t, useLang } from "@/lib/lang";'),
    # METHOD_META → دالة تقييم وقت الرسم (اللغة بتتغير بدون reload)
    ('''const METHOD_META: Record<string, { label: string; icon: typeof QrCode }> = {
  QR_SCAN: { label: "مسح كارت الطالب", icon: QrCode },
  SESSION_QR: { label: "QR الحصة", icon: QrCode },
  MANUAL: { label: "تسجيل يدوي", icon: Keyboard },
  FINGERPRINT: { label: "بصمة", icon: Fingerprint },
  NAME: { label: "بالاسم", icon: Users },
  STATIC_QR: { label: "QR ثابت", icon: QrCode },
  SESSION_START: { label: "فتح حصة", icon: Zap },
};''',
     '''const METHOD_META: Record<string, { icon: typeof QrCode }> = {
  QR_SCAN: { icon: QrCode }, SESSION_QR: { icon: QrCode }, MANUAL: { icon: Keyboard },
  FINGERPRINT: { icon: Fingerprint }, NAME: { icon: Users }, STATIC_QR: { icon: QrCode },
  SESSION_START: { icon: Zap },
};
function methodLabel(k: string): string {
  const ar: Record<string, string> = {
    QR_SCAN: "مسح كارت الطالب", SESSION_QR: "QR الحصة", MANUAL: "تسجيل يدوي",
    FINGERPRINT: "بصمة", NAME: "بالاسم", STATIC_QR: "QR ثابت", SESSION_START: "فتح حصة",
  };
  const en: Record<string, string> = {
    QR_SCAN: "Student card scan", SESSION_QR: "Session QR", MANUAL: "Manual entry",
    FINGERPRINT: "Fingerprint", NAME: "By name", STATIC_QR: "Static QR", SESSION_START: "Session opened",
  };
  return t(ar[k] ?? k, en[k] ?? k);
}'''),
    # شريط الانتباه
    ('key: "active", label: "حصص شغالة"', 'key: "active", label: t("حصص شغالة", "Running sessions")'),
    ('key: "closing", label: "محتاجة تقفيل"', 'key: "closing", label: t("محتاجة تقفيل", "Need closing")'),
    ('key: "approvals", label: "محتاجة موافقة"', 'key: "approvals", label: t("محتاجة موافقة", "Need approval")'),
    ('key: "pay", label: "ملاحظات دفع"', 'key: "pay", label: t("ملاحظات دفع", "Payment flags")'),
    ('كل حاجة تمام — مفيش حاجة محتاجة انتباه</span>',
     '{t("كل حاجة تمام — مفيش حاجة محتاجة انتباه", "All clear — nothing needs attention")}</span>'),
    ('function OpsSummaryStrip({\n  summary, openSession, setView,\n}: {\n  summary: NonNullable<DashData["opsSummary"]>;',
     'function OpsSummaryStrip({\n  summary, openSession, setView,\n}: {\n  summary: NonNullable<DashData["opsSummary"]>;\n  /* eslint-disable-next-line */'),
    # ملاحظة: OpsSummaryStrip محتاج useLang — أضيفه بعد تعريف الدالة
    ('''  const needsClosing = summary.attention ?? [];''',
     '''  useLang();
  const needsClosing = summary.attention ?? [];'''),
    # تابات الداشبورد
    ('''const TABS: { id: OpsTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "نظرة عامة", icon: LayoutDashboard },
  { id: "sessions", label: "الحصص", icon: CalendarClock },
  { id: "reports", label: "التقارير", icon: BarChart3 },
];''',
     '''const TABS: { id: OpsTab; icon: typeof LayoutDashboard }[] = [
  { id: "overview", icon: LayoutDashboard },
  { id: "sessions", icon: CalendarClock },
  { id: "reports", icon: BarChart3 },
];
function tabLabel(id: OpsTab): string {
  const ar: Record<OpsTab, string> = { overview: "نظرة عامة", sessions: "الحصص", reports: "التقارير" };
  const en: Record<OpsTab, string> = { overview: "Overview", sessions: "Sessions", reports: "Reports" };
  return t(ar[id], en[id]);
}'''),
    ('aria-label="أقسام الداشبورد"', 'aria-label={t("أقسام الداشبورد", "Dashboard sections")}'),
    ('''          <t.icon className="w-4 h-4" />
          {t.label}''',
     '''          <t.icon className="w-4 h-4" />
          {tabLabel(t.id)}'''),
    # الرسوم
    ('aria-label="تحصيل آخر 14 يوم"', 'aria-label={t("تحصيل آخر 14 يوم", "Collection — last 14 days")}'),
    ('نسبة الحضور الإلكتروني — آخر 7 أيام</p>',
     '{t("نسبة الحضور الإلكتروني — آخر 7 أيام", "Electronic attendance share — last 7 days")}</p>'),
    ('<span className="truncate">{meta.label}</span>', '<span className="truncate">{methodLabel(m.method)}</span>'),
    ('لسه مفيش حضور الأسبوع ده.</p>', '{t("لسه مفيش حضور الأسبوع ده.", "No attendance recorded this week yet.")}</p>'),
    ('function MethodDonut({ methods }: { methods: { method: string; count: number }[] }) {\n  const total = methods.reduce((a, m) => a + m.count, 0);',
     'function MethodDonut({ methods }: { methods: { method: string; count: number }[] }) {\n  useLang();\n  const total = methods.reduce((a, m) => a + m.count, 0);'),
    # الكانبان
    ('key: "now", label: "شغالة دلوقتي", accent: "#34C759",', 'key: "now", label: t("شغالة دلوقتي", "Running now"), accent: "#34C759",'),
    ('key: "next", label: "جايان النهاردة", accent: "#0A84FF",', 'key: "next", label: t("جايان النهاردة", "Upcoming today"), accent: "#0A84FF",'),
    ('key: "closing", label: "محتاجة تقفيل", accent: "#FF9F0A",', 'key: "closing", label: t("محتاجة تقفيل", "Need closing"), accent: "#FF9F0A",'),
    ('key: "done", label: "خلصت النهاردة", accent: "#5A5A5A",', 'key: "done", label: t("خلصت النهاردة", "Done today"), accent: "#5A5A5A",'),
    ('? <p className="text-[11.5px] font-bold text-[#5A5A5A] text-center py-6 m-0">فاضية</p>',
     '? <p className="text-[11.5px] font-bold text-[#5A5A5A] text-center py-6 m-0">{t("فاضية", "Empty")}</p>'),
    ('· <span className="nk-num">{p.students}</span> طالب</p>',
     '· <span className="nk-num">{p.students}</span> {t("طالب", "students")}</p>'),
    ('متأخرة عن القفل</span>', '{t("متأخرة عن القفل", "Past closing time")}</span>'),
    ('? <> · إيراد <span className="nk-num text-[#34C759]">{fmt(s.closedAggregates.totalRevenue)}</span> ج</>',
     '? <> · {t("إيراد", "Revenue")} <span className="nk-num text-[#34C759]">{fmt(s.closedAggregates.totalRevenue)}</span> {t("ج", "EGP")}</>'),
    (': <> · حضر <span className="nk-num">{s.presentCount}</span></>',
     ': <> · {t("حضر", "Present")} <span className="nk-num">{s.presentCount}</span></>'),
    ('{openedAt && s.status === "OPEN" ? ` · اتفتحت ${openedAt}` : ""}',
     '{openedAt && s.status === "OPEN" ? ` · ${t("اتفتحت", "Opened at")} ${openedAt}` : ""}'),
    ('<Zap className="w-3.5 h-3.5" /> افتح الحصة', '<Zap className="w-3.5 h-3.5" /> {t("افتح الحصة", "Open session")}'),
    ('function SessionsBoard({\n  data, openSession, openLesson, opening, canMark, canStart,\n}: {',
     'function SessionsBoard({\n  data, openSession, openLesson, opening, canMark, canStart,\n}: {\n  /* eslint-disable-next-line */'),
    ('  const now = data.sessions.filter((s) => s.status === "OPEN" && sessionPhase(s.startTime, s.endTime) === "now");',
     '  useLang();\n  const now = data.sessions.filter((s) => s.status === "OPEN" && sessionPhase(s.startTime, s.endTime) === "now");'),
]
applied = 0
for old, new in pairs:
    c = s.count(old)
    if c != 1:
        print(f"SKIP (x{c}): {old[:60]!r}")
        continue
    s = s.replace(old, new); applied += 1
open(P, "w").write(s)
print(f"applied {applied}/{len(pairs)}")
