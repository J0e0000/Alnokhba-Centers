#!/usr/bin/env python3
# Hallmark gates 19 (dashes) + 63 (middle dots) — Arabic copy fixes, meaning preserved
import pathlib

R = []  # (file, old, new)

def rep(f, old, new):
    R.append((f, old, new))

# ---------- gate 19: em/en dashes ----------
rep('src/components/nokhba/admin.tsx', 'دخول دعم فني — {supportFor.name}', 'دخول دعم فني: {supportFor.name}')
rep('src/components/nokhba/agent.tsx', 'أنا زكي — وكيل سنترك', 'أنا زكي، وكيل سنترك')
rep('src/components/nokhba/demo-card.tsx', 'الطلاب التجريبيين — اكتب الكود', 'الطلاب التجريبيين: اكتب الكود')
rep('src/components/nokhba/emergency.tsx', 'خليها على جهاز الاستقبال — الرخصة بتبقى شغّالة', 'خليها على جهاز الاستقبال، والرخصة بتبقى شغّالة')
rep('src/components/nokhba/focus-shell.tsx', 'هتتحاول المزامنة تلقائيًا — مفيش حاجة هتضيع.', 'هتتحاول المزامنة تلقائيًا، ومفيش حاجة هتضيع.')
rep('src/components/nokhba/groups.tsx', 'بموبايله + الكود ده — بيشوف', 'بموبايله + الكود ده، بيشوف')
rep('src/components/nokhba/landing.tsx', 'يوسف السيد — ١٠٠٠١', 'يوسف السيد (١٠٠٠١)')
rep('src/components/nokhba/portal/portal.tsx', 'كودك + رقم موبايلك — وبيتفتح على طول', 'كودك + رقم موبايلك، وبيتفتح على طول')
rep('src/components/nokhba/quick-register.tsx', '{g.subject} — {g.grade} {g.name}', '{g.subject}: {g.grade} {g.name}')
rep('src/components/nokhba/scan.tsx', 'دفع — {studentName}', 'دفع: {studentName}')
rep('src/components/nokhba/schedule.tsx', 'تنبيهات الجدول — {data.conflicts.length} ملاحظة', 'تنبيهات الجدول: {data.conflicts.length} ملاحظة')
rep('src/components/nokhba/session-qr-card.tsx', 'والقديم بيتلغي — الصورة بتبقى عديمة الفايدة', 'والقديم بيتلغي، فالصورة بتبقى عديمة الفايدة')
rep('src/components/nokhba/session-report.tsx', 'مفيش حاجة بتتبعت تلقائيًا — كل رسالة', 'مفيش حاجة بتتبعت تلقائيًا، وكل رسالة')
rep('src/components/nokhba/settings-attendance.tsx', 'font-black"> — مسحوب</span>', 'font-black"> (مسحوب)</span>')
rep('src/components/nokhba/settings-modules.tsx', 'وأدوات زكي — مش مجرد إخفاء', 'وأدوات زكي، مش مجرد إخفاء')
rep('src/components/nokhba/students.tsx', 'للمرحلة الجديدة — اترفضوا', 'للمرحلة الجديدة، فاترفضوا')
rep('src/components/nokhba/teachers.tsx', 'مفيش رقم موبايل مسجل — ضيفه من المجموعات', 'مفيش رقم موبايل مسجل، ضيفه من المجموعات')
rep('src/components/nokhba/today-view.tsx', 'QR أو كود الطالب — تسجيل فوري ومحسوب', 'QR أو كود الطالب: تسجيل فوري ومحسوب')
rep('src/components/nokhba/unified-attendance.tsx', 'محتاج تختار حصة — القرار معلق', 'محتاج تختار حصة، والقرار معلق')
rep('src/components/ux-lab/choice.tsx', '<span className="text-muted-foreground"> — {lab.choice.comment}</span>', '<span className="text-muted-foreground"> ({lab.choice.comment})</span>')
rep('src/components/ux-lab/compare.tsx', 'ج</b> — الأرقام الموسومة', 'ج</b>، والأرقام الموسومة')
rep('src/components/ux-lab/option-guided.tsx', 'فيزياء — ثانوية عامة', 'فيزياء (ثانوية عامة)')
rep('src/components/ux-lab/option-quick-plus.tsx', 'حصص النهاردة — السريعة+', 'حصص النهاردة: السريعة+')
rep('src/components/zaki/zaki-preview.tsx', 'Zaki Visual Prototype — Demo Only', 'Zaki Visual Prototype (Demo Only)')
rep('src/components/nokhba/announcements.tsx', 'مفيش مجموعات مرتبطة بحسابك — كلم الإدارة', 'مفيش مجموعات مرتبطة بحسابك، كلم الإدارة')
rep('src/components/nokhba/books.tsx', 'font-semibold">—</span>', 'font-semibold">لا يوجد</span>')
rep('src/components/nokhba/help.tsx', 'أسئلة {viewLabel} — الشاشة اللي انت فيها', 'أسئلة {viewLabel}: الشاشة اللي انت فيها')
rep('src/components/nokhba/login.tsx', 'وضع تجريبي مؤقت — مفيش قاعدة بيانات مرتبطة', 'وضع تجريبي مؤقت، ومفيش قاعدة بيانات مرتبطة')
rep('src/components/nokhba/message-queue.tsx', 'رسائل واتساب لولياء الأمور — واحدة واحدة بضغطتك', 'رسائل واتساب لولياء الأمور: واحدة واحدة بضغطتك')
rep('src/components/nokhba/onboarding.tsx', 'مهام كلها — عندك دلوقتي', 'مهام كلها، وعندك دلوقتي')
rep('src/components/nokhba/portal/scan.tsx', 'على شاشة المشرف — لو انتهى', 'على شاشة المشرف، ولو انتهى')
rep('src/components/nokhba/print.tsx', '{formatTime12Safe(s.startTime)} – {formatTime12Safe(s.endTime)}', '{formatTime12Safe(s.startTime)} - {formatTime12Safe(s.endTime)}')
rep('src/components/nokhba/pwa.tsx', 'حضور متأخر — راجعها مع المدير.', 'حضور متأخر، فراجعها مع المدير.')
rep('src/components/nokhba/session-live.tsx', 'الحصة ملغاة — الحضور اللي اتسجل', 'الحصة ملغاة، والحضور اللي اتسجل')
rep('src/components/nokhba/student-profile.tsx', '{g.subject} — مجموعة {g.groupName}', '{g.subject}: مجموعة {g.groupName}')
rep('src/components/nokhba/student-qr-link.tsx', 'بكاميرا الموبايل — البورتال بيفتح', 'بكاميرا الموبايل، والبورتال بيفتح')
rep('src/components/nokhba/teacher/teacher-portal.tsx', 'موبايلك + كودك — وبيتفتح على طول', 'موبايلك + كودك، وبيتفتح على طول')
rep('src/components/nokhba/user-editors.tsx', 'الكتالوج كامل — كل صلاحية بتتفحص', 'الكتالوج كامل، وكل صلاحية بتتفحص')
rep('src/components/ux-lab/lab-root.tsx', 'وسجّل اختيارك بتعليق — القرار مش بيتطبق', 'وسجّل اختيارك بتعليق، والقرار مش بيتطبق')
rep('src/components/ux-lab/option-cockpit.tsx', 'القفل في شاشة واحدة — مفيش أي تنقل خالص.', 'القفل في شاشة واحدة، ومفيش أي تنقل خالص.')
rep('src/components/ux-lab/option-quick.tsx', 'حصص النهاردة — {lab.offline', 'حصص النهاردة: {lab.offline')
rep('src/components/ux-lab/ui-bits.tsx', 'في الطابور — هتتسجل لما الشبكة ترجع', 'في الطابور، وهتتسجل لما الشبكة ترجع')
rep('src/app/a/[token]/page.tsx', 'مش محتاج تسجيل دخول — اكتب اسمك وكودك وسجّل.', 'مش محتاج تسجيل دخول: اكتب اسمك وكودك وسجّل.')
rep('src/app/a/[token]/page.tsx', 'في الحصة — حتى لو اتسحت', 'في الحصة، حتى لو اتسحت')
rep('src/app/c/[token]/page.tsx', 'دوس التسجيل — لازم تكون مسجل دخول', 'دوس التسجيل، ولازم تكون مسجل دخول')
rep('src/app/s/[token]/page.tsx', 'الجهاز اتفعّل — جاري تسجيل حضورك…', 'الجهاز اتفعّل، وجاري تسجيل حضورك…')
rep('src/app/staff-screen/page.tsx', 'عند تسجيل الشاشة — مرة واحدة بس.', 'عند تسجيل الشاشة، مرة واحدة بس.')

# ---------- gate 63: middle dots -> Arabic commas / structural ----------
rep('src/components/nokhba/admin.tsx', 'مفتوح = القسم شغال للسنتر · قفل سنتر (أصفر) = اضغط لفكّه · الأقفال الحمراء', 'مفتوح = القسم شغال للسنتر، وقفل سنتر (أصفر) = اضغط لفكّه، والأقفال الحمراء')
rep('src/components/nokhba/admin.tsx', '{fmtSize(e.size)} · {e.sheets} شيت', '{fmtSize(e.size)}، {e.sheets} شيت')
rep('src/components/nokhba/admin.tsx', 'toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {', 'toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}، {')
rep('src/components/nokhba/admin.tsx', '<span className="text-muted-foreground"> · {r.existing} موجود خلاص</span>', '<span className="text-muted-foreground">، {r.existing} موجود خلاص</span>')
rep('src/components/nokhba/admin.tsx', ' · {r.failed} فشلوا (مرجع ناقص)', '، {r.failed} فشلوا (مرجع ناقص)')
rep('src/components/nokhba/demo-card.tsx', '(هيتخصم ويتسجل حضور) · امسح كود رصيده صفر (هيطلب دفع — ادفع واطبع الإيصال) ·', '(هيتخصم ويتسجل حضور)، أو امسح كود رصيده صفر (هيطلب دفع: ادفع واطبع الإيصال)،')
rep('src/components/nokhba/demo-card.tsx', 'قفل الحصة وشوف اليومية · ولما تخلص', 'قفل الحصة وشوف اليومية، ولما تخلص')
rep('src/components/nokhba/emergency.tsx', 'بحث QR/كود · حضور · دفع بالباقي · اشتراكات · حصص — وكل معاملة', 'بحث QR/كود، حضور، دفع بالباقي، اشتراكات، وحصص، وكل معاملة')
rep('src/components/nokhba/emergency.tsx', 'ملف واحد شغّال من غير نت · بحث بالـ QR والكود · حضور ودفع واشتراكات · تصدير إكسل + ملف استرداد', 'ملف واحد شغّال من غير نت، بحث بالـ QR والكود، حضور ودفع واشتراكات، وتصدير إكسل + ملف استرداد')
rep('src/components/nokhba/students.tsx', '{g.teacher ?? "بدون مدرس"} · الحصة {fmt(g.price)} ج · للمدرس {g.teacherPercent}%', '{g.teacher ?? "بدون مدرس"}، الحصة {fmt(g.price)} ج، للمدرس {g.teacherPercent}%')
rep('src/components/nokhba/today-view.tsx', 'كود شاشة المركز · مرة واحدة في اليوم · مش حضور الطلاب', 'كود شاشة المركز، مرة واحدة في اليوم، ومش حضور الطلاب')
rep('src/components/ux-lab/compare.tsx', '<b>12 طالبًا · فيزياء ثانوية ·', '<b>12 طالبًا، فيزياء ثانوية،')
rep('src/components/ux-lab/option-guided.tsx', 'أ. كريم منصور · قاعة A · <span dir="ltr" className="nk-num">5:00–6:30</span> م · <span className="nk-num" dir="ltr">12</span> طالب', 'أ. كريم منصور، قاعة A، <span dir="ltr" className="nk-num">5:00–6:30</span> م، <span className="nk-num" dir="ltr">12</span> طالب')
rep('src/components/ux-lab/option-quick-plus.tsx', 'أ. كريم منصور · قاعة A · <span dir="ltr" className="nk-num">5:00–6:30</span> م · <span className="nk-num" dir="ltr">12</span> طالب', 'أ. كريم منصور، قاعة A، <span dir="ltr" className="nk-num">5:00–6:30</span> م، <span className="nk-num" dir="ltr">12</span> طالب')
rep('src/components/ux-lab/option-cockpit.tsx', 'أ. كريم منصور · قاعة A · <span dir="ltr" className="nk-num">5:00–6:30</span> م · <span className="nk-num" dir="ltr">12</span> طالب', 'أ. كريم منصور، قاعة A، <span dir="ltr" className="nk-num">5:00–6:30</span> م، <span className="nk-num" dir="ltr">12</span> طالب')
rep('src/components/ux-lab/option-cockpit.tsx', 'أ. كريم منصور · قاعة A · <span dir="ltr" className="nk-num">5:00–6:30</span> م', 'أ. كريم منصور، قاعة A، <span dir="ltr" className="nk-num">5:00–6:30</span> م')
rep('src/components/ux-lab/option-quick.tsx', 'أ. كريم منصور · قاعة A · <span dir="ltr" className="nk-num">5:00–6:30</span> م · <span className="nk-num" dir="ltr">12</span> طالب', 'أ. كريم منصور، قاعة A، <span dir="ltr" className="nk-num">5:00–6:30</span> م، <span className="nk-num" dir="ltr">12</span> طالب')
rep('src/components/ux-lab/ui-bits.tsx', 'أ. كريم منصور · قاعة A · <span dir="ltr" className="nk-num">5:00–6:30</span> م · <span className="nk-num" dir="ltr">75</span> ج/حصة', 'أ. كريم منصور، قاعة A، <span dir="ltr" className="nk-num">5:00–6:30</span> م، <span className="nk-num" dir="ltr">75</span> ج/حصة')
rep('src/components/nokhba/approvals.tsx', '<span className="text-muted-foreground">· كود <span className="nk-num">{r.student.code}</span></span>', '<span className="text-muted-foreground">كود <span className="nk-num">{r.student.code}</span></span>')
rep('src/components/nokhba/nova/nova-shell.tsx', 'بتتصرف باسم: <b>{support.targetName}</b> · بواسطة {support.byAdminName}', 'بتتصرف باسم: <b>{support.targetName}</b>، بواسطة {support.byAdminName}')
rep('src/components/nokhba/nova/nova-shell.tsx', '{support.reason && <span className="opacity-80"> · السبب: {support.reason}</span>}', '{support.reason && <span className="opacity-80">، السبب: {support.reason}</span>}')

base = pathlib.Path('/home/z/my-project')
ok = miss = 0
for f, old, new in R:
    p = base / f
    s = p.read_text()
    if old in s:
        p.write_text(s.replace(old, new))
        ok += 1
    else:
        print(f"MISS: {f} :: {old[:60]}")
        miss += 1
print(f"applied {ok}, missed {miss}")
