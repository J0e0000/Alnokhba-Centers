#!/usr/bin/env python3
"""ترجمة شاشة المدرسين كاملة."""
P = "/home/z/my-project/src/components/nokhba/teachers.tsx"
s = open(P).read()
applied = 0
pairs = [
    ('import { PageHeader, Stat, MoneyStat, Chip, EmptyState, Loading } from "./shared";',
     'import { PageHeader, Stat, MoneyStat, Chip, EmptyState, Loading } from "./shared";\nimport { t, useLang } from "@/lib/lang";'),
    ('function nextLabel(n: NextSession): string {\n  if (n.isToday) return "النهاردة";\n  if (n.inDays === 1) return "بكرة";\n  if (n.inDays === 7) return `${n.dayName} الجاي`;\n  return n.dayName;\n}',
     'function nextLabel(n: NextSession): string {\n  if (n.isToday) return t("النهاردة", "Today");\n  if (n.inDays === 1) return t("بكرة", "Tomorrow");\n  if (n.inDays === 7) return `${n.dayName} ${t("الجاي", "next")}`;\n  return n.dayName;\n}'),
    ('export function TeachersView({ user, singleTenant = false }: { user: SessionUser; /** نسخة السنتر: زرار تسجيل التلاميذ من كارت المدرس بيبان هنا بس */ singleTenant?: boolean }) {\n  const [data, setData] = useState<TeachersData | null>(null);',
     'export function TeachersView({ user, singleTenant = false }: { user: SessionUser; /** نسخة السنتر: زرار تسجيل التلاميذ من كارت المدرس بيبان هنا بس */ singleTenant?: boolean }) {\n  useLang();\n  const [data, setData] = useState<TeachersData | null>(null);'),
    ('title="المدرسين"\n        subtitle="مين جاي إمتى، عدد الطلاب، ومستحقاته، كارت لكل مدرس"',
     'title={t("المدرسين", "Teachers")}\n        subtitle={t("مين جاي إمتى، عدد الطلاب، ومستحقاته، كارت لكل مدرس", "Who comes when, student counts and payables — one card per teacher")}'),
    ('<Stat label="مدرس نشط" value={`${data.summary.active} من ${data.summary.total}`} />',
     '<Stat label={t("مدرس نشط", "Active teachers")} value={`${data.summary.active} ${t("من", "of")} ${data.summary.total}`} />'),
    ('<Stat label="حصص الأسبوع" value={data.summary.weeklySessions} />', '<Stat label={t("حصص الأسبوع", "Weekly sessions")} value={data.summary.weeklySessions} />'),
    ('<Stat label="طالب نشط" value={data.summary.studentsTaught ?? 0} />', '<Stat label={t("طالب نشط", "Active students")} value={data.summary.studentsTaught ?? 0} />'),
    ('<MoneyStat label="مستحقات معلقة"', '<MoneyStat label={t("مستحقات معلقة", "Pending payables")}'),
    ('placeholder="دوّر على مدرس بالاسم أو المادة..."', 'placeholder={t("دوّر على مدرس بالاسم أو المادة...", "Search a teacher by name or subject...")}'),
    ('title="مفيش مدرسين متسجلين"\n            hint="ضيف المدرسين من تاب «الحصص» ← «المجموعات» ← «المدرسين»"',
     'title={t("مفيش مدرسين متسجلين", "No teachers registered")}\n            hint={t("ضيف المدرسين من تاب «الحصص» ← «المجموعات» ← «المدرسين»", "Add teachers from the Sessions tab ← Groups ← Teachers")}'),
    ('<EmptyState title={`مفيش نتايج لـ «${q}»`} hint="جرب اسم تاني" />',
     '<EmptyState title={`${t("مفيش نتايج لـ", "No results for")} «${q}»`} hint={t("جرب اسم تاني", "Try another name")} />'),
    # تصادم t: معامل TeacherCard اسمه t → tc
    ('filtered.map((t) => (\n            <TeacherCard key={t.id} t={t} isManager={isManager} centerName={user.center?.name ?? "السنتر"} onPaid={load}\n              canEnroll={canEnroll} onEnroll={() => setEnrollFor({ id: t.id, name: t.name })} />\n          ))',
     'filtered.map((tc) => (\n            <TeacherCard key={tc.id} tc={tc} isManager={isManager} centerName={user.center?.name ?? t("السنتر", "the center")} onPaid={load}\n              canEnroll={canEnroll} onEnroll={() => setEnrollFor({ id: tc.id, name: tc.name })} />\n          ))'),
    ('function TeacherCard({ t, isManager, centerName, onPaid, canEnroll = false, onEnroll }: {\n  t: TeacherRow;',
     'function TeacherCard({ tc, isManager, centerName, onPaid, canEnroll = false, onEnroll }: {\n  tc: TeacherRow;'),
    ('  const initials = t.name.split(" ").slice(0, 2).map((w) => w[0]).join("");\n  const waMessage = `السلام عليكم أ/ ${t.name}، معاك إدارة ${centerName}.`;\n\n  function openWa() {\n    if (!t.phone) return;\n    openWhatsAppHandoff(buildWaUrl(t.phone, waMessage));\n  }',
     '''  useLang();
  const initials = tc.name.split(" ").slice(0, 2).map((w) => w[0]).join("");
  const waMessage = `${t("السلام عليكم أ/", "Greetings, ")} ${tc.name}${t("، معاك إدارة", " — management of")} ${centerName}${t(".", "")}`;

  function openWa() {
    if (!tc.phone) return;
    openWhatsAppHandoff(buildWaUrl(tc.phone, waMessage));
  }'''),
    ('aria-label={canEnroll ? `سجّل تلاميذ مع أ/ ${t.name}` : t.name}',
     'aria-label={canEnroll ? `${t("سجّل تلاميذ مع", "Enroll students with")} ${tc.name}` : tc.name}'),
    ('''            <h3 className="font-extrabold truncate">{t.name}</h3>
            <p className="text-[11px] text-muted-foreground font-bold truncate">
              {t.subjects.length > 0 ? t.subjects.join(" · ") : "لسه ملهوش مجموعات"}
            </p>''',
     '''            <h3 className="font-extrabold truncate">{tc.name}</h3>
            <p className="text-[11px] text-muted-foreground font-bold truncate">
              {tc.subjects.length > 0 ? tc.subjects.join(" · ") : t("لسه ملهوش مجموعات", "No groups yet")}
            </p>'''),
    ('<Chip className="bg-rose-50 border-rose-200 text-rose-600 shrink-0 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-400">موقوف</Chip>',
     '<Chip className="bg-rose-50 border-rose-200 text-rose-600 shrink-0 dark:bg-rose-950/40 dark:border-rose-800/60 dark:text-rose-400">{t("موقوف", "Suspended")}</Chip>'),
    ('''              {nextLabel(t.next)} · <span className="nk-num" dir="ltr">{formatTime12(t.next.startTime)}</span>
              {t.next.endTime ? <>-<span className="nk-num" dir="ltr">{formatTime12(t.next.endTime)}</span></> : null}''',
     '''              {nextLabel(t.next)} · <span className="nk-num" dir="ltr">{formatTime12(t.next.startTime)}</span>
              {t.next.endTime ? <>-<span className="nk-num" dir="ltr">{formatTime12(t.next.endTime)}</span></> : null}'''),
    ('''              {t.next.subject} · {t.next.grade} {t.next.groupName}{t.next.room ? ` · ${t.next.room}` : ""}''',
     '''              {t.next.subject} · {t.next.grade} {t.next.groupName}{t.next.room ? ` · ${t.next.room}` : ""}'''),
    ('            <Users className="w-3.5 h-3.5 text-muted-foreground" />\n            {t.next.students}',
     '            <Users className="w-3.5 h-3.5 text-muted-foreground" />\n            {t.next.students}'),
    ('          مفيش حصص مجدولة ليه\n        </div>',
     '          {t("مفيش حصص مجدولة ليه", "No scheduled sessions")}\n        </div>'),
    ('<Chip>حصص الأسبوع: <b className="nk-num">{t.weeklySessions}</b></Chip>',
     '<Chip>{t("حصص الأسبوع:", "Weekly sessions:")} <b className="nk-num">{t.weeklySessions}</b></Chip>'),
    ('<Chip>طلابه: <b className="nk-num">{t.totalStudents}</b></Chip>',
     '<Chip>{t("طلابه:", "Their students:")} <b className="nk-num">{t.totalStudents}</b></Chip>'),
    ('{t.grades.length > 0 && <Chip className="max-w-full truncate">{t.grades.join("، ")}</Chip>}',
     '{t.grades.length > 0 && <Chip className="max-w-full truncate">{t.grades.join(t("، ", ", "))}</Chip>}'),
    ('''          <UserPlus className="w-4.5 h-4.5" />
          سجّل تلاميذ معه''',
     '''          <UserPlus className="w-4.5 h-4.5" />
          {t("سجّل تلاميذ معه", "Enroll students with them")}'''),
    ('''          <Banknote className="w-3.5 h-3.5" /> مستحقاته مصروفة خلاص''',
     '''          <Banknote className="w-3.5 h-3.5" /> {t("مستحقاته مصروفة خلاص", "Payables fully settled")}'''),
    ('''              <MessageCircle className="w-4.5 h-4.5" /> واتساب''',
     '''              <MessageCircle className="w-4.5 h-4.5" /> {t("واتساب", "WhatsApp")}'''),
    ('aria-label={`اتصال بـ ${t.name}`}', 'aria-label={`${t("اتصال بـ", "Call")} ${tc.name}`}'),
    ('<span className="text-[11px] font-bold text-muted-foreground">مفيش رقم موبايل مسجل، ضيفه من المجموعات</span>',
     '<span className="text-[11px] font-bold text-muted-foreground">{t("مفيش رقم موبايل مسجل، ضيفه من المجموعات", "No mobile number saved — add one from groups")}</span>'),
    ('''      toast.error("اكتب مبلغ صح.");''', '''      toast.error(t("اكتب مبلغ صح.", "Enter a valid amount."));'''),
    ('toast.success("تم صرف المستحقات.");', 'toast.success(t("تم صرف المستحقات.", "Payables paid out."));'),
    ('''        له <b className="nk-num">{fmt(payable)}</b> ج''',
     '''        {t("له", "Due")} <b className="nk-num">{fmt(payable)}</b> {t("ج", "EGP")}'''),
    ('aria-label="مبلغ الصرف بالجنيه"', 'aria-label={t("مبلغ الصرف بالجنيه", "Payout amount in EGP")}'),
    ('''        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Banknote className="w-3.5 h-3.5" />} صرف''',
     '''        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Banknote className="w-3.5 h-3.5" />} {t("صرف", "Pay out")}'''),
]
for old, new in pairs:
    c = s.count(old)
    if c != 1:
        print(f"SKIP (x{c}): {old[:70]!r}")
        continue
    s = s.replace(old, new); applied += 1
open(P, "w").write(s)
print(f"applied {applied}/{len(pairs)}")
