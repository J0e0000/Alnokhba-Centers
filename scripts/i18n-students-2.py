#!/usr/bin/env python3
"""ترجمة شاشة الطلاب — دفعة 2: الفورم الفردي + شاشة النجاح."""
P = "/home/z/my-project/src/components/nokhba/students.tsx"
s = open(P).read()
applied = 0

old = '''  const academics = useAcademics();
  const [step, setStep] = useState<"form" | "done">("form");'''
assert s.count(old) == 1
s = s.replace(old, '''  useLang();
  const academics = useAcademics();
  const [step, setStep] = useState<"form" | "done">("form");''')
applied += 1

pairs = [
    ('if (!name) errs.name = "اكتب اسم الطالب.";', 'if (!name) errs.name = t("اكتب اسم الطالب.", "Enter the student\'s name.");'),
    ('else if (name.replace(/\\s/g, "").length < 6) errs.name = "الاسم قصير، اكتب الاسم كامل (3 أسماء زي: أحمد محمد علي).";',
     'else if (name.replace(/\\s/g, "").length < 6) errs.name = t("الاسم قصير، اكتب الاسم كامل (3 أسماء زي: أحمد محمد علي).", "Name too short — write the full name (3 names, e.g. Ahmed Mohamed Ali).");'),
    ('if (!phone) errs.phone = "اكتب موبايل الطالب.";', 'if (!phone) errs.phone = t("اكتب موبايل الطالب.", "Enter the student\'s mobile.");'),
    ('else if (!/^01[0125]\\d{8}$/.test(phone)) errs.phone = "الموبايل لازم 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015.";',
     'else if (!/^01[0125]\\d{8}$/.test(phone)) errs.phone = t("الموبايل لازم 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015.", "Mobile must be 11 digits starting with 010, 011, 012 or 015.");'),
    ('if (!form.parentName.trim()) errs.parentName = "اكتب اسم ولي الأمر.";', 'if (!form.parentName.trim()) errs.parentName = t("اكتب اسم ولي الأمر.", "Enter the guardian\'s name.");'),
    ('if (!pphone) errs.parentPhone = "اكتب موبايل ولي الأمر.";', 'if (!pphone) errs.parentPhone = t("اكتب موبايل ولي الأمر.", "Enter the guardian\'s mobile.");'),
    ('else if (!/^01[0125]\\d{8}$/.test(pphone)) errs.parentPhone = "موبايل ولي الأمر لازم 11 رقم ويبدأ بـ 010/011/012/015.";',
     'else if (!/^01[0125]\\d{8}$/.test(pphone)) errs.parentPhone = t("موبايل ولي الأمر لازم 11 رقم ويبدأ بـ 010/011/012/015.", "Guardian mobile must be 11 digits starting with 010/011/012/015.");'),
    ('if (!form.gradeId) errs.gradeId = "اختار مرحلة الطالب.";', 'if (!form.gradeId) errs.gradeId = t("اختار مرحلة الطالب.", "Pick the student\'s grade.");'),
    ('toast.error("في بيانات ناقصة أو غلط، بص على اللي بالأحمر.");',
     'toast.error(t("في بيانات ناقصة أو غلط، بص على اللي بالأحمر.", "Some fields are missing or wrong — check the red ones."));'),
    ('toast.success(`اتسجّل ${s.name} — كود ${s.code}، جاهز للتالي`);',
     'toast.success(`${t("اتسجّل", "Saved")} ${s.name} — ${t("كود", "code")} ${s.code}${t("، جاهز للتالي", ", ready for the next")}`);'),
    ('if (!silent) toast.error("انسخ اللينك يدويًا من الصندوق");', 'if (!silent) toast.error(t("انسخ اللينك يدويًا من الصندوق", "Copy the link manually from the box"));'),
    ('if (!silent) toast.success("لينك الطالب اتنسخ، ابعتله في أي مكان");', 'if (!silent) toast.success(t("لينك الطالب اتنسخ، ابعتله في أي مكان", "Student link copied — send it anywhere"));'),
    ('toast.info("واتساب اتقفل من المتصفح، نسخنا اللينك، الصقه في الشات");',
     'toast.info(t("واتساب اتقفل من المتصفح، نسخنا اللينك، الصقه في الشات", "WhatsApp was blocked by the browser — we copied the link, paste it in the chat"));'),
    ('''    const msg = [
      `أهلًا ${firstName}،`,
      `ده لينك بورتالك في ${user.center?.name || "السنتر"}، بيفتح من غير تسجيل دخول:`,
      portalLink,
      "احتفظ باللينك ده، رصيدك وجدولك كلهم فيه في أي وقت.",
    ].join("\\n");''',
     '''    const msg = [
      `${t("أهلًا", "Hello")} ${firstName},`,
      `${t("ده لينك بورتالك في", "Here is your portal link at")} ${user.center?.name || t("السنتر", "the center")}${t("، بيفتح من غير تسجيل دخول:", " — it opens without signing in:")}`,
      portalLink,
      t("احتفظ باللينك ده، رصيدك وجدولك كلهم فيه في أي وقت.", "Keep this link — your balance and schedule are always in it."),
    ].join("\\n");'''),
    ('<DialogTitle className="flex items-center gap-2"><UserPlus className="w-5 h-5 nk-brand-text" /> إضافة طالب جديد</DialogTitle>',
     '<DialogTitle className="flex items-center gap-2"><UserPlus className="w-5 h-5 nk-brand-text" /> {t("إضافة طالب جديد", "Add a new student")}</DialogTitle>'),
    ('{!academics ? <Loading label="جاري تحميل المراحل والمجموعات..." /> : (',
     '{!academics ? <Loading label={t("جاري تحميل المراحل والمجموعات...", "Loading grades and groups...")} /> : ('),
    ('<Field label="اسم الطالب بالكامل" required error={errors.name} ref={errors.name ? firstErrorRef : undefined}>',
     '<Field label={t("اسم الطالب بالكامل", "Student full name")} required error={errors.name} ref={errors.name ? firstErrorRef : undefined}>'),
    ('placeholder="أحمد محمد عبد العزيز"', 'placeholder={t("أحمد محمد عبد العزيز", "Ahmed Mohamed Abdelaziz")}'),
    ('<Field label="موبايل الطالب" required error={errors.phone} ref={errors.phone ? firstErrorRef : undefined}>',
     '<Field label={t("موبايل الطالب", "Student mobile")} required error={errors.phone} ref={errors.phone ? firstErrorRef : undefined}>'),
    ('''                  <Field
                    label="اسم ولي الأمر"
                    required''',
     '''                  <Field
                    label={t("اسم ولي الأمر", "Guardian name")}
                    required'''),
    ('hint={!parentTouched.current && form.parentName ? "استنتجناه من اسم الطالب، عدّله لو مختلف" : undefined}',
     'hint={!parentTouched.current && form.parentName ? t("استنتجناه من اسم الطالب، عدّله لو مختلف", "Inferred from the student\'s name — edit it if different") : undefined}'),
    ('placeholder="محمد عبد العزيز"', 'placeholder={t("محمد عبد العزيز", "Mohamed Abdelaziz")}'),
    ('<Field label="موبايل ولي الأمر" required error={errors.parentPhone} ref={errors.parentPhone ? firstErrorRef : undefined}>',
     '<Field label={t("موبايل ولي الأمر", "Guardian mobile")} required error={errors.parentPhone} ref={errors.parentPhone ? firstErrorRef : undefined}>'),
    ('<Field label="المرحلة الدراسية" required error={errors.gradeId} ref={errors.gradeId ? firstErrorRef : undefined}>',
     '<Field label={t("المرحلة الدراسية", "Grade")} required error={errors.gradeId} ref={errors.gradeId ? firstErrorRef : undefined}>'),
    ('<option value="">اختار المرحلة...</option>', '<option value="">{t("اختار المرحلة...", "Pick a grade...")}</option>'),
    ('المرحلة اتحددت أوتوماتيك من المجموعة، المجموعة هي المرجع (فكرة الريبو المرجعي). عدّلها لو محتاج.',
     '{t("المرحلة اتحددت أوتوماتيك من المجموعة، المجموعة هي المرجع (فكرة الريبو المرجعي). عدّلها لو محتاج.", "The grade was set automatically from the group — the group is the reference. Edit it if needed.")}'),
    ('{droppedGroups} مجموعة من اللي اخترتهم لا ينتموا للمرحلة الجديدة، فاترفضوا تلقائيًا عشان مرحلة الطالب تفضل سليمة.',
     '{droppedGroups} {t("مجموعة من اللي اخترتهم لا ينتموا للمرحلة الجديدة، فاترفضوا تلقائيًا عشان مرحلة الطالب تفضل سليمة.", "selected group(s) don\'t belong to the new grade and were dropped automatically to keep the student\'s grade clean.")}'),
    ('<Field label="المدرسة (اختياري)">', '<Field label={t("المدرسة (اختياري)", "School (optional)")}>'),
    ('placeholder="مدرسة السلام الثانوية"', 'placeholder={t("مدرسة السلام الثانوية", "Al-Salam Secondary School")}'),
    ('''                <Field
                  label="المجموعات والمواد"
                  hint={form.gradeId ? "اختار المجموعات اللي الطالب هيحضرها، ممكن أكتر من واحدة" : "اختار المرحلة الأول عشان تشوف المجموعات المتوافقة، أو اختار أي مجموعة وهنحدد مرحلتها تلقائي"}
                >''',
     '''                <Field
                  label={t("المجموعات والمواد", "Groups & subjects")}
                  hint={form.gradeId ? t("اختار المجموعات اللي الطالب هيحضرها، ممكن أكتر من واحدة", "Pick the groups this student attends — more than one is fine") : t("اختار المرحلة الأول عشان تشوف المجموعات المتوافقة، أو اختار أي مجموعة وهنحدد مرحلتها تلقائي", "Pick a grade first to see compatible groups — or pick any group and we set the grade automatically")}
                >'''),
    ('مفيش مجموعات للمرحلة دي، تسجل الطالب وتضيفه لمجموعة بعدين.</p>',
     '{t("مفيش مجموعات للمرحلة دي، تسجل الطالب وتضيفه لمجموعة بعدين.", "No groups for this grade — register the student and add them to a group later.")}</p>'),
    ('placeholder="ابحث في المجموعات: مادة، اسم مجموعة، أو مدرس..."',
     'placeholder={t("ابحث في المجموعات: مادة، اسم مجموعة، أو مدرس...", "Search groups: subject, group name, or teacher...")}'),
    ('aria-label="بحث في المجموعات"', 'aria-label={t("بحث في المجموعات", "Search groups")}'),
    ('مفيش مجموعة مطابقة للبحث «{groupSearch.trim()}».</p>',
     '{t("مفيش مجموعة مطابقة للبحث", "No group matches")} «{groupSearch.trim()}».</p>'),
    ('{g.teacher ?? "بدون مدرس"}، الحصة {fmt(g.price)} ج، للمدرس {g.teacherPercent}%',
     '{g.teacher ?? t("بدون مدرس", "No teacher")}{t("، الحصة", ", session")} {fmt(g.price)} {t("ج", "EGP")}{t("، للمدرس", ", teacher")} {g.teacherPercent}%'),
    ('<Field label="ملاحظات (اختياري)">', '<Field label={t("ملاحظات (اختياري)", "Notes (optional)")}>'),
    ('placeholder="أي ملاحظة عن الطالب..."', 'placeholder={t("أي ملاحظة عن الطالب...", "Any note about the student...")}'),
    ('''                    {busy && <Loader2 className="w-4.5 h-4.5 animate-spin" />}
                    حفظ الطالب''',
     '''                    {busy && <Loader2 className="w-4.5 h-4.5 animate-spin" />}
                    {t("حفظ الطالب", "Save student")}'''),
    ('title="نفس المرحلة والمجموعات، الاسم والموبايلات بس للطالب الجديد"',
     'title={t("نفس المرحلة والمجموعات، الاسم والموبايلات بس للطالب الجديد", "Same grade and groups — only the name and mobiles change for the next student")}'),
    ('''                    <RotateCcw className="w-4 h-4 nk-brand-text" />
                    حفظ وتسجيل تالي''',
     '''                    <RotateCcw className="w-4 h-4 nk-brand-text" />
                    {t("حفظ وتسجيل تالي", "Save & add next")}'''),
    ('className="rounded-xl border border-border bg-card font-bold px-5">إلغاء</button>',
     'className="rounded-xl border border-border bg-card font-bold px-5">{t("إلغاء", "Cancel")}</button>'),
    ('''                  الكود (5 أرقام) بيتولد أوتوماتيك، وبعد الحفظ لينك البورتال و QR بيبقوا جاهزين بضغطة''',
     '''                  {t("الكود (5 أرقام) بيتولد أوتوماتيك، وبعد الحفظ لينك البورتال و QR بيبقوا جاهزين بضغطة", "The 5-digit code is generated automatically — after saving, the portal link and QR are one tap away")}'''),
    ('<h3 className="font-black text-base m-0">اتسجّل {saved.name.split(/\\s+/)[0]} بنجاح!</h3>',
     '<h3 className="font-black text-base m-0">{t("اتسجّل", "Saved")} {saved.name.split(/\\s+/)[0]} {t("بنجاح!", "successfully!")}</h3>'),
    ('''                كود <span className="nk-num">{saved.code}</span> · لينك البورتال والـ QR جاهزين دلوقتي، ابعتهم في أي وقت''',
     '''                {t("كود", "Code")} <span className="nk-num">{saved.code}</span> · {t("لينك البورتال والـ QR جاهزين دلوقتي، ابعتهم في أي وقت", "portal link and QR are ready now — send them anytime")}'''),
    ('alt={`QR بورتال، ${saved.name}`}', 'alt={`Portal QR, ${saved.name}`}'),
    ('''                الطالب أو ولي الأمر يمسح الكود بكاميرا الموبايل، البورتال بيفتح مسجّل على طول''',
     '''                {t("الطالب أو ولي الأمر يمسح الكود بكاميرا الموبايل، البورتال بيفتح مسجّل على طول", "The student or guardian scans the code with a phone camera — the portal opens signed-in")}'''),
    ('aria-label="نسخ اللينك"', 'aria-label={t("نسخ اللينك", "Copy link")}'),
    ('<MessageCircle className="w-4 h-4" /> ابعت واتساب', '<MessageCircle className="w-4 h-4" /> {t("ابعت واتساب", "Send on WhatsApp")}'),
    ('<Download className="w-4 h-4" /> حفظ الكود', '<Download className="w-4 h-4" /> {t("حفظ الكود", "Save QR")}'),
    ('<ChevronLeft className="w-4.5 h-4.5" /> افتح صفحة الطالب، اطبع كارته',
     '<ChevronLeft className="w-4.5 h-4.5" /> {t("افتح صفحة الطالب، اطبع كارته", "Open the student page — print their card")}'),
    ('<RotateCcw className="w-4 h-4 nk-brand-text" /> إضافة طالب تاني',
     '<RotateCcw className="w-4 h-4 nk-brand-text" /> {t("إضافة طالب تاني", "Add another student")}'),
    ('''              اللينك ده هو دخول الطالب للبورتال، سيبه معاه هو أو ولي أمره بس، زي كارته بالظبط.''',
     '''              {t("اللينك ده هو دخول الطالب للبورتال، سيبه معاه هو أو ولي أمره بس، زي كارته بالظبط.", "This link is the student's portal access — give it only to them or their guardian, exactly like their card.")}'''),
]
for old, new in pairs:
    c = s.count(old)
    if c != 1:
        print(f"SKIP (x{c}): {old[:64]!r}")
        continue
    s = s.replace(old, new); applied += 1
open(P, "w").write(s)
print(f"applied total {applied}")
