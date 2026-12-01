#!/usr/bin/env python3
"""ترجمة شاشة الطلاب — دفعة 1: القائمة الرئيسية + فلاتر + شريط التحديد."""
P = "/home/z/my-project/src/components/nokhba/students.tsx"
s = open(P).read()
pairs = [
    ('import { ContactActions } from "./contact-actions";',
     'import { ContactActions } from "./contact-actions";\nimport { t, useLang } from "@/lib/lang";'),
    # حالة الطالب — تقييم وقت الرسم (lib فيها العربي)
    ('export function StudentsView({ user, openNew, onOpenNewConsumed, onOpenProfile }: {',
     '''/** ليفل حالة الطالب بالعربي من lib + إنجليزي هنا — تقييم وقت الرسم */
function statusLabel(status: string): string {
  const en: Record<string, string> = { ACTIVE: t("شغال", "Active"), PAUSED: t("متوقف", "Paused"), ARCHIVED: t("مؤرشف", "Archived") };
  const ar = STUDENT_STATUS[status]?.label ?? status;
  return t(ar, en[ar] ?? ar);
}

export function StudentsView({ user, openNew, onOpenNewConsumed, onOpenProfile }: {'''),
    ('  const [q, setQ] = useState("");\n  const [status, setStatus] = useState("");\n  // فلاتر المرحلة والمجموعة (فكرة الريبو المرجعي، مدموجة مع مجموعات النخبة)',
     '  useLang();\n  const [q, setQ] = useState("");\n  const [status, setStatus] = useState("");\n  // فلاتر المرحلة والمجموعة (فكرة الريبو المرجعي، مدموجة مع مجموعات النخبة)'),
    # توستات التحديد
    ('if (selected.size === 0) { toast.error("اختار طالب على الأقل."); return; }\n    setCardIds([...selected]);',
     'if (selected.size === 0) { toast.error(t("اختار طالب على الأقل.", "Pick at least one student.")); return; }\n    setCardIds([...selected]);'),
    ('if (phones.length === 0) { toast.error("مفيش أرقام موبايل للمحددين دول."); return; }',
     'if (phones.length === 0) { toast.error(t("مفيش أرقام موبايل للمحددين دول.", "No mobile numbers among the selected students.")); return; }'),
    ('toast.success(`${phones.length} رقم اتنسخوا، الصقهم في واتساب أو أي مكان.`);',
     'toast.success(`${phones.length} ${t("رقم اتنسخوا، الصقهم في واتساب أو أي مكان.", "numbers copied — paste them into WhatsApp or anywhere.")}`);'),
    ('toast.error("المتصفح منع النسخ، انسخ الأرقام يدوي من كارت الطالب.");',
     'toast.error(t("المتصفح منع النسخ، انسخ الأرقام يدوي من كارت الطالب.", "The browser blocked copying — copy the numbers manually from the student card."));'),
    # الهيدر والأزرار
    ('title="الطلاب"\n        subtitle={data\n          ? `${data.activeCount ?? "—"} طالب نشط · ${data.total} مسجل بكل الحالات (نشط + مؤرشف)`\n          : undefined}',
     'title={t("الطلاب", "Students")}\n        subtitle={data\n          ? `${data.activeCount ?? "—"} ${t("طالب نشط", "active students")} · ${data.total} ${t("مسجل بكل الحالات (نشط + مؤرشف)", "registered in all statuses (active + archived)")}`\n          : undefined}'),
    ('<UserPlus className="w-4.5 h-4.5" /> إضافة طالب', '<UserPlus className="w-4.5 h-4.5" /> {t("إضافة طالب", "Add student")}'),
    ('title="تاب واحدة سريعة: صف لكل طالب، الاسم ورقمين والدفعة كلها تُسجل مرة واحدة"',
     'title={t("تاب واحدة سريعة: صف لكل طالب، الاسم ورقمين والدفعة كلها تُسجل مرة واحدة", "One fast tab: a row per student — name, two numbers, the whole batch saved at once")}'),
    ('<Layers className="w-4.5 h-4.5 nk-brand-text" /> إضافة دفعة', '<Layers className="w-4.5 h-4.5 nk-brand-text" /> {t("إضافة دفعة", "Add batch")}'),
    ('{selectMode ? "خروج من التحديد" : "تحديد الكروت"}', '{selectMode ? t("خروج من التحديد", "Exit selection") : t("تحديد الكروت", "Select cards")}'),
    # البحث
    ('placeholder="ابحث بالاسم أو الكود أو الموبايل، اختار من النتايج على طول..."',
     'placeholder={t("ابحث بالاسم أو الكود أو الموبايل، اختار من النتايج على طول...", "Search by name, code or mobile — pick straight from results...")}'),
    # فلاتر الحالة
    ('''{[
            { id: "", label: "الكل" },
            { id: "ACTIVE", label: "شغال" },
            { id: "PAUSED", label: "متوقف" },
            { id: "ARCHIVED", label: "مؤرشف" },
          ].map((f) => (''',
     '''{[
            { id: "", label: t("الكل", "All") },
            { id: "ACTIVE", label: t("شغال", "Active") },
            { id: "PAUSED", label: t("متوقف", "Paused") },
            { id: "ARCHIVED", label: t("مؤرشف", "Archived") },
          ].map((f) => ('''),
    # فلاتر المرحلة والمجموعة
    ('<GraduationCap className="w-3.5 h-3.5" /> كل المراحل', '<GraduationCap className="w-3.5 h-3.5" /> {t("كل المراحل", "All grades")}'),
    ('<option value="">كل المجموعات</option>', '<option value="">{t("كل المجموعات", "All groups")}</option>'),
    # حالات فراغ
    ('title="عرض الطلاب مقفول لحسابك"\n            hint="الحساب ده مش معاه صلاحية «عرض الطلاب»، كلّم المدير يوزّها من إدارة الموظفين."',
     'title={t("عرض الطلاب مقفول لحسابك", "Student list is locked for your account")}\n            hint={t("الحساب ده مش معاه صلاحية «عرض الطلاب»، كلّم المدير يوزّها من إدارة الموظفين.", "This account lacks the «view students» permission — ask the manager to grant it from staff management.")}'),
    ('title="مفيش طلاب بالمواصفات دي"\n            hint={q ? `مفيش نتيجة للبحث: "${q}"، جرب الاسم الأول بس أو الكود.` : "ابدأ بإضافة أول طالب في السنتر."}',
     'title={t("مفيش طلاب بالمواصفات دي", "No students match")}\n            hint={q ? `${t("مفيش نتيجة للبحث:", "No results for:")} "${q}"${t("، جرب الاسم الأول بس أو الكود.", " — try the first name or the code.")}` : t("ابدأ بإضافة أول طالب في السنتر.", "Start by adding the center\'s first student.")}'),
    # كارت الطالب
    ('كود <span className="nk-num">{s.code}</span>{s.grade ? ` · ${s.grade}` : ""}',
     '{t("كود", "Code")} <span className="nk-num">{s.code}</span>{s.grade ? ` · ${s.grade}` : ""}'),
    ('{STUDENT_STATUS[s.status]?.cls)}">{STUDENT_STATUS[s.status]?.label}</span>',
     '{STUDENT_STATUS[s.status]?.cls)}">{statusLabel(s.status)}</span>'),
    ('<>{s.subjects.length} مادة</>', '<>{s.subjects.length} {t("مادة", "subjects")}</>'),
    ('<span className="text-[10px] font-bold text-muted-foreground">تواصل مباشر</span>',
     '<span className="text-[10px] font-bold text-muted-foreground">{t("تواصل مباشر", "Direct contact")}</span>'),
    # شريط التحديد السفلي
    ('{allSelected ? "إلغاء الكل" : "الكل"}', '{allSelected ? t("إلغاء الكل", "Clear all") : t("الكل", "All")}'),
    ('{selected.size > 0 ? `${selected.size} طالب محدد` : "اختار الطلاب"}',
     '{selected.size > 0 ? `${selected.size} ${t("طالب محدد", "students selected")}` : t("اختار الطلاب", "Select students")}'),
    ('<Printer className="w-4.5 h-4.5" /> طباعة الكروت', '<Printer className="w-4.5 h-4.5" /> {t("طباعة الكروت", "Print cards")}'),
    ('title="انسخ أرقام المحددين للواتساب/البرودكاست، الإرسال بإيدك انت"',
     'title={t("انسخ أرقام المحددين للواتساب/البرودكاست، الإرسال بإيدك انت", "Copy selected numbers for WhatsApp/broadcast — you send them yourself")}'),
    ('<MessageSquareText className="w-4.5 h-4.5" /> نسخ الأرقام', '<MessageSquareText className="w-4.5 h-4.5" /> {t("نسخ الأرقام", "Copy numbers")}'),
    ('title="اكتب الرسالة مرة واحدة، بتتخصص باسم كل طالب"',
     'title={t("اكتب الرسالة مرة واحدة، بتتخصص باسم كل طالب", "Write the message once — it personalises with each student\'s name")}'),
    ('<MessageCircle className="w-4.5 h-4.5" /> رسالة', '<MessageCircle className="w-4.5 h-4.5" /> {t("رسالة", "Message")}'),
    ('title="إلغاء"', 'title={t("إلغاء", "Cancel")}'),
    # توستات الإنشاء
    ('toast.success(`تم تسجيل ${s.name}، كود ${s.code} · لينك البورتال جاهز تحت 👇`);',
     'toast.success(`${t("تم تسجيل", "Registered")} ${s.name}${t("، كود", ", code")} ${s.code} · ${t("لينك البورتال جاهز تحت 👇", "portal link ready below 👇")}`);'),
    ('toast.success(`تم تسجيل ${count} طالب في دفعة واحدة، اطبع كروتهم من وضع التحديد.`);',
     'toast.success(`${t("تم تسجيل", "Registered")} ${count} ${t("طالب في دفعة واحدة، اطبع كروتهم من وضع التحديد.", "students in one batch — print their cards from selection mode.")}`);'),
]
applied = 0
for old, new in pairs:
    c = s.count(old)
    if c != 1:
        print(f"SKIP (x{c}): {old[:70]!r}")
        continue
    s = s.replace(old, new); applied += 1
open(P, "w").write(s)
print(f"applied {applied}/{len(pairs)}")
