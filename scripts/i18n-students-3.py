#!/usr/bin/env python3
"""ترجمة شاشة الطلاب — دفعة 3: إضافة الدفعة + رسالة واتساب للمحددين."""
P = "/home/z/my-project/src/components/nokhba/students.tsx"
s = open(P).read()
applied = 0

pairs = [
    ('className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>',
     'className="rounded-xl border border-border bg-card font-bold px-5">{t("إلغاء", "Cancel")}</button>', 2),
]
for old, new, want in pairs:
    c = s.count(old)
    if c != want:
        print(f"SKIP (x{c}, want {want}): {old[:60]!r}")
        continue
    s = s.replace(old, new); applied += 1

# useLang داخل BulkAddDialog وBulkMessageDialog
old = '''  const academics = useAcademics();
  // wizard: edit → review → saving → result (فكرة الريبو المرجعي)'''
assert s.count(old) == 1
s = s.replace(old, '''  useLang();
  const academics = useAcademics();
  // wizard: edit → review → saving → result (فكرة الريبو المرجعي)''')
applied += 1

pairs2 = [
    ('if (filled.length === 0) { toast.error("اكتب طالب واحد على الأقل، صف لكل طالب."); return; }',
     'if (filled.length === 0) { toast.error(t("اكتب طالب واحد على الأقل، صف لكل طالب.", "Write at least one student — a row per student.")); return; }'),
    ('if (!validate()) { toast.error("في صفوف فيها بيانات ناقصة أو غلط، اتصححها الأول."); return; }',
     'if (!validate()) { toast.error(t("في صفوف فيها بيانات ناقصة أو غلط، اتصححها الأول.", "Some rows have missing or wrong data — fix them first.")); return; }'),
    ('toast.info("واتساب اتقفل من المتصفح، نسخنا رسالة الطالب، الصقها في الشات");',
     'toast.info(t("واتساب اتقفل من المتصفح، نسخنا رسالة الطالب، الصقها في الشات", "WhatsApp was blocked by the browser — we copied the student\'s message, paste it in the chat"));'),
    ('if (!pickedReady.length) { toast.error("اختار طلاب عندهم رقم موبايل الأول."); return; }',
     'if (!pickedReady.length) { toast.error(t("اختار طلاب عندهم رقم موبايل الأول.", "Select students that have a mobile number first.")); return; }'),
    ('if (ok) toast.success(`رسايل ${pickedReady.length} طالب اتنسخت، الصقها في واتساب.`);',
     'if (ok) toast.success(`${t("رسايل", "Messages for")} ${pickedReady.length} ${t("طالب اتنسخت، الصقها في واتساب.", "students copied — paste them into WhatsApp.")}`);'),
    ('else toast.error("المتصفح منع النسخ، انسخ كل رسالة لوحدها.");',
     'else toast.error(t("المتصفح منع النسخ، انسخ كل رسالة لوحدها.", "The browser blocked copying — copy each message separately."));'),
    ('if (parsed.length === 0) { toast.error("مفيش سطور مفهومة، اتأكد إن كل سطر فيه اسم على الأقل."); return; }',
     'if (parsed.length === 0) { toast.error(t("مفيش سطور مفهومة، اتأكد إن كل سطر فيه اسم على الأقل.", "No readable lines — make sure each line has at least a name.")); return; }'),
    ('<h3 className="text-base font-black m-0">تم تسجيل {created.length} طالب بنجاح!</h3>',
     '<h3 className="text-base font-black m-0">{t("تم تسجيل", "Registered")} {created.length} {t("طالب بنجاح!", "students successfully!")}</h3>'),
    ('''                لينك بورتال جاهز لكل طالب تحت، اختار مين يستلمه. مفيش حاجة اتبعتت تلقائي أبدًا.''',
     '''                {t("لينك بورتال جاهز لكل طالب تحت، اختار مين يستلمه. مفيش حاجة اتبعتت تلقائي أبدًا.", "A ready portal link for every student below — pick who receives it. Nothing was sent automatically.")}'''),
    ('["all", `الكل (${created.length})`],\n                ["phone", `عندهم رقم (${phoneCount})`],\n                ["nophone", `من غير رقم (${created.length - phoneCount})`],',
     '["all", `${t("الكل", "All")} (${created.length})`],\n                ["phone", `${t("عندهم رقم", "With number")} (${phoneCount})`],\n                ["nophone", `${t("من غير رقم", "Without number")} (${created.length - phoneCount})`],'),
    ('<CheckSquare className="w-3.5 h-3.5 inline me-1" /> تحديد الظاهرين',
     '<CheckSquare className="w-3.5 h-3.5 inline me-1" /> {t("تحديد الظاهرين", "Select visible")}'),
    ('''                        كود <span className="nk-num">{s.code}</span>
                        {s.phone ? <> · <span className="nk-num" dir="ltr">{formatPhoneIntl(s.phone)}</span></> : " · مفيش رقم واتساب صحيح"}''',
     '''                        {t("كود", "Code")} <span className="nk-num">{s.code}</span>
                        {s.phone ? <> · <span className="nk-num" dir="ltr">{formatPhoneIntl(s.phone)}</span></> : ` · ${t("مفيش رقم واتساب صحيح", "no valid WhatsApp number")}`}'''),
    ('title="ابعت لينك البورتال واتساب"', 'title={t("ابعت لينك البورتال واتساب", "Send the portal link on WhatsApp")}'),
    ('if (ok) toast.success(`رسالة ${s.name.split(/\\s+/)[0]} اتنسخت`);',
     'if (ok) toast.success(`${t("رسالة", "Message for")} ${s.name.split(/\\s+/)[0]} ${t("اتنسخت", "copied")}`);'),
    ('else toast.error("المتصفح منع النسخ");', 'else toast.error(t("المتصفح منع النسخ", "The browser blocked copying"));'),
    ('title="نسخ رسالة الطالب"', 'title={t("نسخ رسالة الطالب", "Copy the student\'s message")}'),
    ('<span className="text-[10px] font-bold text-muted-foreground border border-border rounded-full px-2 py-1 shrink-0">بلا رقم</span>',
     '<span className="text-[10px] font-bold text-muted-foreground border border-border rounded-full px-2 py-1 shrink-0">{t("بلا رقم", "No number")}</span>'),
    ('<b className="block mb-1 text-[10px] text-muted-foreground">معاينة رسالة {pickedReady[0].name.split(/\\s+/)[0]}:</b>',
     '<b className="block mb-1 text-[10px] text-muted-foreground">{t("معاينة رسالة", "Message preview for")} {pickedReady[0].name.split(/\\s+/)[0]}:</b>'),
    ('<Copy className="w-4.5 h-4.5" /> نسخ رسائل المحدد ({pickedReady.length})',
     '<Copy className="w-4.5 h-4.5" /> {t("نسخ رسائل المحدد", "Copy selected messages")} ({pickedReady.length})'),
    ('<Check className="w-4.5 h-4.5" /> خلاص، تمام', '<Check className="w-4.5 h-4.5" /> {t("خلاص، تمام", "Done")}'),
    ('''              الإرسال بإيدك انت: زرار الواتساب بيفتح شات الطالب والرسالة جاهزة، ولينك كل طالب بيتفتح من غير تسجيل دخول.''',
     '''              {t("الإرسال بإيدك انت: زرار الواتساب بيفتح شات الطالب والرسالة جاهزة، ولينك كل طالب بيتفتح من غير تسجيل دخول.", "You send everything yourself: the WhatsApp button opens the student's chat with the message ready, and every link opens without signing in.")}'''),
    ('<DialogTitle className="flex items-center gap-2"><Layers className="w-5 h-5 nk-brand-text" /> إضافة دفعة سريعة</DialogTitle>',
     '<DialogTitle className="flex items-center gap-2"><Layers className="w-5 h-5 nk-brand-text" /> {t("إضافة دفعة سريعة", "Quick batch add")}</DialogTitle>'),
    ('{step === "edit" && "صف لكل طالب: الاسم + موبايل الطالب + موبايل ولي الأمر، رقم واحد كفاية لو التاني فاضي. وبعد التعبئة اضغط «تحقق من الكل» تراجع قبل الحفظ."}',
     '{step === "edit" && t("صف لكل طالب: الاسم + موبايل الطالب + موبايل ولي الأمر، رقم واحد كفاية لو التاني فاضي. وبعد التعبئة اضغط «تحقق من الكل» تراجع قبل الحفظ.", "A row per student: name + student mobile + guardian mobile — one number is enough if the other is empty. When done, press «Check all» to review before saving.")}'),
    ('{step === "review" && "كل الصفوف سليمة ✓، بص على الملخص واضغط «احفظ الجميع». أي خطأ على السيرفر هيرجعك للتعديل من غير ما حاجة تتسجل."}',
     '{step === "review" && t("كل الصفوف سليمة ✓، بص على الملخص واضغط «احفظ الجميع». أي خطأ على السيرفر هيرجعك للتعديل من غير ما حاجة تتسجل.", "All rows are valid ✓ — review the summary and press «Save all». Any server error brings you back to editing without saving anything.")}'),
    ('<Field label="المرحلة الدراسية (للدفعة كلها)">', '<Field label={t("المرحلة الدراسية (للدفعة كلها)", "Grade (for the whole batch)")}>'),
    ('<option value="">بدون مرحلة، تقدر تضيفها بعدين</option>', '<option value="">{t("بدون مرحلة، تقدر تضيفها بعدين", "No grade — you can add it later")}</option>'),
    ('<Field label="المجموعات (اختياري، كل الطلبة هيتسجلوا فيها)">',
     '<Field label={t("المجموعات (اختياري، كل الطلبة هيتسجلوا فيها)", "Groups (optional — all students join them)")}>'),
    ('<span className="flex items-center gap-1"><Users className="w-3.5 h-3.5 nk-brand-text" /> {filled.length} طالب</span>',
     '<span className="flex items-center gap-1"><Users className="w-3.5 h-3.5 nk-brand-text" /> {filled.length} {t("طالب", "students")}</span>'),
    ('<span className="flex items-center gap-1"><GraduationCap className="w-3.5 h-3.5 nk-brand-text" /> {gradeName || "من غير مرحلة"}</span>',
     '<span className="flex items-center gap-1"><GraduationCap className="w-3.5 h-3.5 nk-brand-text" /> {gradeName || t("من غير مرحلة", "no grade")}</span>'),
    ('{groupIds.length > 0 && <span className="flex items-center gap-1"><BookOpen className="w-3.5 h-3.5 nk-brand-text" /> {groupIds.length} مجموعة</span>}',
     '{groupIds.length > 0 && <span className="flex items-center gap-1"><BookOpen className="w-3.5 h-3.5 nk-brand-text" /> {groupIds.length} {t("مجموعة", "groups")}</span>}'),
    ('<span className="flex items-center gap-1"><MessageCircle className="w-3.5 h-3.5 nk-brand-text" /> {filled.filter((r) => digitsOnly(r.phone)).length} عندهم رقم طالب</span>',
     '<span className="flex items-center gap-1"><MessageCircle className="w-3.5 h-3.5 nk-brand-text" /> {filled.filter((r) => digitsOnly(r.phone)).length} {t("عندهم رقم طالب", "have student number")}</span>'),
    ('<p className="text-sm font-extrabold">جاري حفظ الجميع، ثواني...</p>',
     '<p className="text-sm font-extrabold">{t("جاري حفظ الجميع، ثواني...", "Saving everyone, a few seconds...")}</p>'),
    ('''                    سطر لكل طالب، الفواصل: فاصلة / تاب / |، والصيغة القديمة (باسم ولي الأمر) بتتفهم لوحدها.''',
     '''                    {t("سطر لكل طالب، الفواصل: فاصلة / تاب / |، والصيغة القديمة (باسم ولي الأمر) بتتفهم لوحدها.", "One line per student — separators: comma / tab / |. The old format (with guardian name) is understood automatically.")}'''),
    ('''                    املأ الصفوف''', '''                    {t("املأ الصفوف", "Fill rows")}'''),
    ('<span>اسم الطالب</span><span>موبايل الطالب</span><span>موبايل ولي الأمر</span><span>اسم ولي الأمر (أوتوماتيك)</span><span />',
     '<span>{t("اسم الطالب", "Student name")}</span><span>{t("موبايل الطالب", "Student mobile")}</span><span>{t("موبايل ولي الأمر", "Guardian mobile")}</span><span>{t("اسم ولي الأمر (أوتوماتيك)", "Guardian name (automatic)")}</span><span />'),
    ('placeholder={`صف ${i + 1}، اسم الطالب بالكامل`}', 'placeholder={`${t("صف", "Row")} ${i + 1}${t("، اسم الطالب بالكامل", ", student full name")}`}'),
    ('placeholder="بيتكتب لوحده"', 'placeholder={t("بيتكتب لوحده", "Filled automatically")}'),
    ('title="شيل الصف"', 'title={t("شيل الصف", "Remove row")}'),
    ('<Plus className="w-4 h-4 nk-brand-text" /> صف جديد', '<Plus className="w-4 h-4 nk-brand-text" /> {t("صف جديد", "New row")}'),
    ('<ClipboardPaste className="w-3.5 h-3.5" /> عندك قايمة جاهزة؟ الصقها هنا',
     '<ClipboardPaste className="w-3.5 h-3.5" /> {t("عندك قايمة جاهزة؟ الصقها هنا", "Have a ready list? Paste it here")}'),
    ('''                  {step === "edit" && `${filled.length} طالب جاهزين للتسجيل${rows.length > filled.length ? ` (${rows.length - filled.length} فاضيين)` : ""}`}
                  {step === "review" && `جاهزين للحفظ: ${filled.length} طالب`}''',
     '''                  {step === "edit" && `${filled.length} ${t("طالب جاهزين للتسجيل", "students ready to register")}${rows.length > filled.length ? ` (${rows.length - filled.length} ${t("فاضيين", "empty")})` : ""}`}
                  {step === "review" && `${t("جاهزين للحفظ:", "Ready to save:")} ${filled.length} ${t("طالب", "students")}`}'''),
    ('className="rounded-xl border border-border bg-card px-4 py-2.5 font-extrabold text-sm">\n                      إلغاء',
     'className="rounded-xl border border-border bg-card px-4 py-2.5 font-extrabold text-sm">\n                      {t("إلغاء", "Cancel")}'),
    ('''                      رجوع للتعديل''', '''                      {t("رجوع للتعديل", "Back to editing")}'''),
    ('<CheckSquare className="w-4 h-4" /> تحقق من الكل ({filled.length})',
     '<CheckSquare className="w-4 h-4" /> {t("تحقق من الكل", "Check all")} ({filled.length})'),
    ('{busy && <Loader2 className="w-4 h-4 animate-spin" />} احفظ الجميع ({filled.length})',
     '{busy && <Loader2 className="w-4 h-4 animate-spin" />} {t("احفظ الجميع", "Save all")} ({filled.length})'),
    # صف ${no} errors في validate
    ('e[r.key] = `صف ${no}: الاسم قصير، اكتب الاسم كامل (3 أسماء زي: أحمد محمد علي).`;',
     'e[r.key] = `${t("صف", "Row")} ${no}: ${t("الاسم قصير، اكتب الاسم كامل (3 أسماء زي: أحمد محمد علي).", "name too short — write the full name (3 names, e.g. Ahmed Mohamed Ali).")}`;'),
    ('e[r.key] = `صف ${no}: اكتب رقم موبايل واحد على الأقل (طالب أو ولي أمر).`;',
     'e[r.key] = `${t("صف", "Row")} ${no}: ${t("اكتب رقم موبايل واحد على الأقل (طالب أو ولي أمر).", "enter at least one mobile number (student or guardian).")}`;'),
    ('e[r.key] = `صف ${no}: موبايل الطالب لازم 11 رقم يبدأ بـ 010/011/012/015.`;',
     'e[r.key] = `${t("صف", "Row")} ${no}: ${t("موبايل الطالب لازم 11 رقم يبدأ بـ 010/011/012/015.", "student mobile must be 11 digits starting with 010/011/012/015.")}`;'),
    ('e[r.key] = `صف ${no}: موبايل ولي الأمر لازم 11 رقم يبدأ بـ 010/011/012/015.`;',
     'e[r.key] = `${t("صف", "Row")} ${no}: ${t("موبايل ولي الأمر لازم 11 رقم يبدأ بـ 010/011/012/015.", "guardian mobile must be 11 digits starting with 010/011/012/015.")}`;'),
    ('if (target) e[target.key] = `صف ${re.row}: ${re.message}`;',
     'if (target) e[target.key] = `${t("صف", "Row")} ${re.row}: ${re.message}`;'),
    # BulkMessageDialog
    ('''function BulkMessageDialog({ open, onClose, rows, centerName }: {
  open: boolean;
  onClose: () => void;
  rows: { id: string; name: string; code: string; phone: string | null }[];
  centerName: string;
}) {
  const [text, setText] = useState("");''',
     '''function BulkMessageDialog({ open, onClose, rows, centerName }: {
  open: boolean;
  onClose: () => void;
  rows: { id: string; name: string; code: string; phone: string | null }[];
  centerName: string;
}) {
  useLang();
  const [text, setText] = useState("");'''),
    ('.replaceAll("{studentName}", withPhone[0]?.name ?? "اسم الطالب")\n    .replaceAll("{code}", withPhone[0]?.code ?? "الكود")',
     '.replaceAll("{studentName}", withPhone[0]?.name ?? t("اسم الطالب", "Student name"))\n    .replaceAll("{code}", withPhone[0]?.code ?? t("الكود", "Code"))'),
    ('if (text.trim().length < 2) { toast.error("اكتب الرسالة الأول."); return; }',
     'if (text.trim().length < 2) { toast.error(t("اكتب الرسالة الأول.", "Write the message first.")); return; }'),
    ('if (withPhone.length === 0) { toast.error("المحددين دول مفيش فيهم رقم موبايل."); return; }',
     'if (withPhone.length === 0) { toast.error(t("المحددين دول مفيش فيهم رقم موبايل.", "None of the selected students has a mobile number.")); return; }'),
    ('statusType: "present", statusLabel: "محدد",', 'statusType: "present", statusLabel: t("محدد", "Selected"),'),
    ('<MessageCircle className="w-5 h-5 nk-brand-text" /> رسالة واتساب، {rows.length} طالب</DialogTitle>',
     '<MessageCircle className="w-5 h-5 nk-brand-text" /> {t("رسالة واتساب", "WhatsApp message")}{t("،", " — ")}{rows.length} {t("طالب", "students")}</DialogTitle>'),
    ('''              الرسالة، بتتخصص لكل طالب تلقائيًا
            </label>''',
     '''              {t("الرسالة، بتتخصص لكل طالب تلقائيًا", "The message — personalised for each student automatically")}
            </label>'''),
    ('placeholder={"مثلاً:\\nتنبيه لـ {studentName}، الحصة بكرة الساعة 5. 🌟\\n{center}"}',
     'placeholder={t("مثلاً:\\nتنبيه لـ {studentName}، الحصة بكرة الساعة 5. 🌟\\n{center}", "e.g.:\\nReminder for {studentName}, tomorrow\'s session at 5. 🌟\\n{center}")}'),
    ('<p className="text-[11px] font-extrabold text-muted-foreground mb-1.5">معاينة (لأول طالب عنده رقم):</p>',
     '<p className="text-[11px] font-extrabold text-muted-foreground mb-1.5">{t("معاينة (لأول طالب عنده رقم):", "Preview (first student with a number):")}</p>'),
    ('{withPhone.length} من {rows.length} عندهم رقم، الإرسال يدوي واحد واحد عبر واتساب، ومفيش حاجة بتتبعت تلقائيًا.',
     '{withPhone.length} {t("من", "of")} {rows.length} {t("عندهم رقم، الإرسال يدوي واحد واحد عبر واتساب، ومفيش حاجة بتتبعت تلقائيًا.", "have numbers — sending is manual, one by one via WhatsApp. Nothing is sent automatically.")}'),
    ('''              متابعة، تجهيز {withPhone.length} رسالة''',
     '''              {t("متابعة، تجهيز", "Continue — prepare")} {withPhone.length} {t("رسالة", "messages")}'''),
    ('const msg = buildPortalMessage(s.name, link, centerName);', 'const msg = buildPortalMessage(s.name, link, centerName);'),
]
for old, new in pairs2:
    c = s.count(old)
    if c != 1:
        print(f"SKIP (x{c}): {old[:70]!r}")
        continue
    s = s.replace(old, new); applied += 1
open(P, "w").write(s)
print(f"applied total {applied}")
