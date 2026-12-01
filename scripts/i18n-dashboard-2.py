#!/usr/bin/env python3
"""ترجمة الداشبورد — دفعة 2: جسم الداشبورد + القايمة البسيطة + المساعدات."""
P = "/home/z/my-project/src/components/nokhba/dashboard.tsx"
s = open(P).read()
pairs = [
    # ترحيب + لغة
    ('''function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "صباح الخير";
  if (h < 17) return "نهار سعيد";
  return "مساء الخير";
}''',
     '''function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return t("صباح الخير", "Good morning");
  if (h < 17) return t("نهار سعيد", "Good afternoon");
  return t("مساء الخير", "Good evening");
}'''),
    ('export function DashboardView({ user, setView, openSession, goScanForSession }: { user: SessionUser; setView: (v: ViewId) => void; openSession: (id: string) => void; goScanForSession: (id: string) => void }) {\n  const [data, setData] = useState<DashData | null>(null);',
     'export function DashboardView({ user, setView, openSession, goScanForSession }: { user: SessionUser; setView: (v: ViewId) => void; openSession: (id: string) => void; goScanForSession: (id: string) => void }) {\n  useLang();\n  const [data, setData] = useState<DashData | null>(null);'),
    ('toast.success("الحصة فتحت خلاص 🟢 — جاهز للمسح");',
     'toast.success(t("الحصة فتحت خلاص 🟢 — جاهز للمسح", "Session opened 🟢 — ready to scan"));'),
    # هيدر المدرس/الاستقبال
    ('subtitle={`النهاردة ${formatTime12(new Date().getHours() + ":" + String(new Date().getMinutes()).padStart(2, "0"))} — عندك ${totalToday} حصة`}',
     'subtitle={`${t("النهاردة", "Today")} ${formatTime12(new Date().getHours() + ":" + String(new Date().getMinutes()).padStart(2, "0"))} — ${t("عندك", "you have")} ${totalToday} ${t("حصة", "sessions")}`}'),
    # البِغ أكشنز (كل مواضع الاستدعاء)
    ('<BigAction icon={<CalendarDays className="w-7 h-7" />} label="جدول النهاردة" desc={`${totalToday} حصة — افتح الجدول الكامل`} onClick={() => setView("schedule")} primary />',
     '<BigAction icon={<CalendarDays className="w-7 h-7" />} label={t("جدول النهاردة", "Today\'s schedule")} desc={`${totalToday} ${t("حصة — افتح الجدول الكامل", "sessions — open the full schedule")}`} onClick={() => setView("schedule")} primary />'),
    ('<BigAction icon={<ScanLine className="w-8 h-8" />} label="امسح QR" desc="تسجيل حضور فوري" onClick={() => setView("scan")} primary />',
     '<BigAction icon={<ScanLine className="w-8 h-8" />} label={t("امسح QR", "Scan QR")} desc={t("تسجيل حضور فوري", "Instant attendance")} onClick={() => setView("scan")} primary />'),
    ('<BigAction icon={<Search className="w-7 h-7" />} label="ابحث عن طالب" desc="بالاسم أو الكود" onClick={() => setView("students")} />',
     '<BigAction icon={<Search className="w-7 h-7" />} label={t("ابحث عن طالب", "Find a student")} desc={t("بالاسم أو الكود", "By name or code")} onClick={() => setView("students")} />'),
    ('<BigAction icon={<CreditCard className="w-7 h-7" />} label="تسجيل دفع" desc="استلام فلوس" onClick={() => setView("payments")} />',
     '<BigAction icon={<CreditCard className="w-7 h-7" />} label={t("تسجيل دفع", "Record payment")} desc={t("استلام فلوس", "Money received")} onClick={() => setView("payments")} />'),
    ('<BigAction icon={<Users className="w-7 h-7" />} label="الطلاب" desc={`${data.quickStats.students} طالب`} onClick={() => setView("students")} />',
     '<BigAction icon={<Users className="w-7 h-7" />} label={t("الطلاب", "Students")} desc={`${data.quickStats.students} ${t("طالب", "students")}`} onClick={() => setView("students")} />'),
    ('<BigAction icon={<CalendarDays className="w-7 h-7" />} label="جدول النهاردة" desc={`${totalToday} حصة`} onClick={() => setView("schedule")} />',
     '<BigAction icon={<CalendarDays className="w-7 h-7" />} label={t("جدول النهاردة", "Today\'s schedule")} desc={`${totalToday} ${t("حصة", "sessions")}`} onClick={() => setView("schedule")} />'),
    # تحذير حساب المدرس غير المربوط
    ('<span>حسابك مش مربوط بمدرس في الجدول — كلّم المدير يربطه من إدارة الموظفين عشان تشوف حصصك هنا.</span>',
     '<span>{t("حسابك مش مربوط بمدرس في الجدول — كلّم المدير يربطه من إدارة الموظفين عشان تشوف حصصك هنا.", "Your account isn\'t linked to a teacher in the schedule — ask the manager to link it from staff management so you can see your sessions here.")}</span>'),
    # هيرو الحصص
    ('<SessionHero title="شغالة دلوقتي" session={nowSession ?? undefined} onOpen={openSession} cta="افتح الحصة" />',
     '<SessionHero title={t("شغالة دلوقتي", "Running now")} session={nowSession ?? undefined} onOpen={openSession} cta={t("افتح الحصة", "Open session")} />'),
    ('<SessionHero title="الميعاد الجاي" session={nextSession ?? (nowSession ? undefined : data.sessions.find((s) => s.status === "OPEN"))} onOpen={openSession} cta="التفاصيل" />',
     '<SessionHero title={t("الميعاد الجاي", "Up next")} session={nextSession ?? (nowSession ? undefined : data.sessions.find((s) => s.status === "OPEN"))} onOpen={openSession} cta={t("التفاصيل", "Details")} />'),
    # كارت حصص النهاردة
    ('<SectionCard title="حصص النهاردة" icon={<CalendarDays className="w-4 h-4" />}>',
     '<SectionCard title={t("حصص النهاردة", "Today\'s sessions")} icon={<CalendarDays className="w-4 h-4" />}>'),
    ('<EmptyState icon={<CalendarDays className="w-8 h-8" />} title="مفيش حصص النهاردة" hint="شوف الجدول الأسبوعي أو ضيف حصة جديدة." />',
     '<EmptyState icon={<CalendarDays className="w-8 h-8" />} title={t("مفيش حصص النهاردة", "No sessions today")} hint={t("شوف الجدول الأسبوعي أو ضيف حصة جديدة.", "Check the weekly schedule or add a new session.")} />'),
    # هيدر المدير
    ('subtitle={`مركز التحكم التشغيلي — ${data.quickStats.students} طالب نشط · ${totalToday} حصة النهاردة`}',
     'subtitle={`${t("مركز التحكم التشغيلي", "Operations control center")} — ${data.quickStats.students} ${t("طالب نشط", "active students")} · ${totalToday} ${t("حصة النهاردة", "sessions today")}`}'),
    ('{new Date().toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" })}',
     '{new Date().toLocaleDateString(getLang() === "en" ? "en-GB" : "ar-EG", { weekday: "long", day: "numeric", month: "long" })}'),
    # KPI
    ('<span className="nkops-label">تحصيل النهاردة</span>', '<span className="nkops-label">{t("تحصيل النهاردة", "Collected today")}</span>'),
    ('{fmtNum(collectedCount)}<span className="text-[16px] font-extrabold text-[#8A8A8A]"> ج</span>',
     '{fmtNum(collectedCount)}<span className="text-[16px] font-extrabold text-[#8A8A8A]"> {t("ج", "EGP")}</span>'),
    ('<span className="nkops-label">حضور النهاردة</span>', '<span className="nkops-label">{t("حضور النهاردة", "Attendance today")}</span>'),
    ('{Math.round(attCount)}<span className="text-[16px] font-extrabold text-[#8A8A8A]"> طالب</span>',
     '{Math.round(attCount)}<span className="text-[16px] font-extrabold text-[#8A8A8A]"> {t("طالب", "students")}</span>'),
    ('<span className="nkops-sub">مقابل الأسبوع اللي فات — <span className="nk-num">{insight.thisWeek}</span> حضور</span>',
     '<span className="nkops-sub">{t("مقابل الأسبوع اللي فات —", "vs last week —")} <span className="nk-num">{insight.thisWeek}</span> {t("حضور", "present")}</span>'),
    ('<div className="text-[12px] font-bold nkops-sub">أول أسبوع للمتابعة — الأسبوع الجاي هيتقارن لوحده</div>',
     '<div className="text-[12px] font-bold nkops-sub">{t("أول أسبوع للمتابعة — الأسبوع الجاي هيتقارن لوحده", "First tracking week — next week compares automatically")}</div>'),
    ('<div className="text-[11px] font-bold text-[#FF9F0A] truncate">أكبر نزول: {insight.topDrop.label} ({insight.topDrop.changePct}%)</div>',
     '<div className="text-[11px] font-bold text-[#FF9F0A] truncate">{t("أكبر نزول:", "Biggest drop:")} {insight.topDrop.label} ({insight.topDrop.changePct}%)</div>'),
    # بلاطات صغيرة
    ('<OpsStat label="إيراد الشهر" value={`${fmt(stats.monthRevenue)} ج`} icon={<TrendingUp className="w-4 h-4" />} tone="lime" />',
     '<OpsStat label={t("إيراد الشهر", "Month revenue")} value={`${fmt(stats.monthRevenue)} ${t("ج", "EGP")}`} icon={<TrendingUp className="w-4 h-4" />} tone="lime" />'),
    ('<OpsStat label="صافي الشهر" value={`${fmt(stats.monthNet)} ج`} icon={<CircleDollarSign className="w-4 h-4" />} tone={stats.monthNet >= 0 ? "green" : "red"} />',
     '<OpsStat label={t("صافي الشهر", "Month net")} value={`${fmt(stats.monthNet)} ${t("ج", "EGP")}`} icon={<CircleDollarSign className="w-4 h-4" />} tone={stats.monthNet >= 0 ? "green" : "red"} />'),
    ('<OpsStat label="طلاب نشطون" value={`${stats.activeStudents}`} icon={<School className="w-4 h-4" />} tone="blue" />',
     '<OpsStat label={t("طلاب نشطون", "Active students")} value={`${stats.activeStudents}`} icon={<School className="w-4 h-4" />} tone="blue" />'),
    ('<OpsStat label="مستحقات على الطلاب" value={`${fmt(stats.totalOwed)} ج`} icon={<Receipt className="w-4 h-4" />} tone="orange" />',
     '<OpsStat label={t("مستحقات على الطلاب", "Students owe")} value={`${fmt(stats.totalOwed)} ${t("ج", "EGP")}`} icon={<Receipt className="w-4 h-4" />} tone="orange" />'),
    # الصندوق
    ('<span className="nkops-label flex items-center gap-1.5"><Wallet className="w-3.5 h-3.5" /> صندوق النهاردة</span>',
     '<span className="nkops-label flex items-center gap-1.5"><Wallet className="w-3.5 h-3.5" /> {t("صندوق النهاردة", "Today\'s cashbox")}</span>'),
    ('<OpsKV k="دخل كاش" v={`${fmt(cash.cashIn)} ج`} tone="green" />', '<OpsKV k={t("دخل كاش", "Cash in")} v={`${fmt(cash.cashIn)} ${t("ج", "EGP")}`} tone="green" />'),
    ('<OpsKV k="خرج" v={`${fmt(cash.cashOut)} ج`} tone="orange" />', '<OpsKV k={t("خرج", "Cash out")} v={`${fmt(cash.cashOut)} ${t("ج", "EGP")}`} tone="orange" />'),
    ('<OpsKV k="المتوقع" v={`${fmt(cash.expected)} ج`} tone="lime" />', '<OpsKV k={t("المتوقع", "Expected")} v={`${fmt(cash.expected)} ${t("ج", "EGP")}`} tone="lime" />'),
    ('<OpsKV k="الفرق" v={cash.difference === null ? "—" : `${fmt(cash.difference)} ج`}',
     '<OpsKV k={t("الفرق", "Difference")} v={cash.difference === null ? "—" : `${fmt(cash.difference)} ${t("ج", "EGP")}`}'),
]
applied = 0
for old, new in pairs:
    c = s.count(old)
    if c != 1:
        print(f"SKIP (x{c}): {old[:64]!r}")
        continue
    s = s.replace(old, new); applied += 1
open(P, "w").write(s)
print(f"applied {applied}/{len(pairs)}")
