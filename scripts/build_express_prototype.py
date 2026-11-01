#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
بناء بروتوتايب standalone لصفحة هبوط «Express Education Center — فرع البوابة الثانية»
- طبق الأصل من صفحة تيتشرز الحقيقية (SSR snapshot) بنفس البنية والكلاسات
- تغيير الوحيد: البيانات + تيم الألوان (orbit + data-color=express — كحلي/ذهبي)
- كل حاجة inline: CSS + خطوط base64 + مودال تفاعلي بـJS خفيف — ملف واحد يفتح من أي مكان
"""
import base64, re, html as H

BASE = "/tmp/express"
OUT = "/home/z/my-project/download/express-education-landing.html"

FB_URL = "https://www.facebook.com/profile.php?id=100090856842136"
MAPS_URL = ("https://www.google.com/maps/search/?api=1&query="
            "Express%20Education%20Center%20%D8%AD%D8%AF%D8%A7%D8%A6%D9%82%20%D8%A7%D9%84%D8%A3%D9%87%D8%B1%D8%A7%D9%85%20%D8%A7%D9%84%D8%A8%D9%88%D8%A7%D8%A8%D8%A9%20%D8%A7%D9%84%D8%AB%D8%A7%D9%86%D9%8A%D8%A9")

raw = open(f"{BASE}/live.html", encoding="utf-8").read()
css = open(f"{BASE}/style1.css", encoding="utf-8").read() + "\n" + open(f"{BASE}/style2.css", encoding="utf-8").read()

# ============ 1) الخطوط: woff2 → base64، وحذف fallback woff ============
import os
def to_data_uri(path):
    b = open(path, "rb").read()
    return f"data:font/woff2;base64,{base64.b64encode(b).decode()}"

for f in os.listdir(f"{BASE}/fonts"):
    if not f.endswith(".woff2"):
        continue
    # مساران محتملان في الـCSS: /fonts/x.woff2 و ../media/x.woff2
    for pat in (f"/fonts/{f}", f"../media/{f}"):
        css = css.replace(pat, to_data_uri(f"{BASE}/fonts/{f}"))
css = re.sub(r'\s*url\(\.\./media/[^)]+\.woff\)\s*format\("woff"\)', "", css)

# ============ 2) پاليتة Express (نفس آلية orbit) ============
PALETTE = """
html[data-theme=orbit][data-color=express]{
--orb-space:#070d1f;--orb-panel:#0c1530;--orb-panel-2:#111c3d;--orb-popover:#0e1834;
--orb-line:#1e2c55;--orb-line-strong:#2d3f75;--orb-input:#1a2850;--orb-input-strong:#3b4f8c;
--orb-ink:#e9effc;--orb-mut:#9daccf;--orb-mut-strong:#b4c1de;
--orb-cyan:#60a5fa;--orb-cyan-soft:#bfdbfe;--orb-cyan-bright:#dbeafe;
--orb-violet:#fbbf24;--orb-violet-soft:#fde68a;
--orb-blue:#1d4ed8;--orb-blue-soft:#93c5fd;--orb-blue-mid:#3b82f6;
--orb-indigo:#2563eb;--orb-indigo-deep:#0f2358;--orb-on-accent:#071026;
--grad-a:#1d4ed8;--grad-b:#3b82f6;
--c-accent-strong:#fde68a;
--orb-stat-a:#0f1c42;--orb-stat-b:#142352;--orb-stat-c:#182a63;
--orb-hero-a:#0e1a40;--orb-teal-deep:#1e40af;--orb-navy-deep:#0a1734;--orb-navy-soft:#152a58;
background-color:var(--orb-space);
background-image:radial-gradient(58rem 30rem at 88% -8%,var(--orb-cyan),transparent 60%),radial-gradient(50rem 30rem at -12% 106%,var(--orb-violet),transparent 62%),linear-gradient(var(--orb-line)1px,transparent 1px),linear-gradient(90deg,var(--orb-line)1px,transparent 1px)
}
"""

# ============ 3) أدوات مساعدة ============
def svg(paths, cls, vb='0 0 24 24'):
    p = "".join(f'<path d="{d}"></path>' for d in paths.split("|"))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="{vb}" fill="none" '
            f'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" '
            f'class="{cls}" aria-hidden="true">{p}</svg>')

SVG_SEARCH = svg("m21 21-4.3-4.3|<circle", "w-4 h-4")  # placeholder — نبنيها يدويًا تحت
SVG_SEARCH = ('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path></svg>')
SVG_X = svg("M18 6 6 18|m6 6 12 12", "w-4 h-4")
SVG_CHECK = svg("M20 6 9 17l-5-5", "w-3 h-3")
SVG_USER_PLUS = svg("M2 21a8 8 0 0 1 13.292-6|<circle", "w-4 h-4").replace('<path d="<circle"></path>', '<circle cx="10" cy="8" r="5"></circle>')
SVG_REFRESH = svg("M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8|M21 3v5h-5|M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16|M8 16H3v5", "w-3 h-3")
SVG_PIN = ('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-3.5 h-3.5 shrink-0" aria-hidden="true"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"></path><circle cx="12" cy="10" r="3"></circle></svg>')
SVG_LIST = svg("M3 12h.01|M3 18h.01|M3 6h.01|M8 12h13|M8 18h13|M8 6h13", "w-4 h-4")
SVG_MSG = svg("M7.9 20A9 9 0 1 0 4 16.1L2 22Z", "w-4 h-4")
SVG_PHONE_SM = svg("M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384", "w-4 h-4")
SVG_CAL = svg("M8 2v4|M16 2v4|<rect|<rect", "w-4 h-4").replace('<path d="<rect"></path>', '<rect width="18" height="18" x="3" y="4" rx="2"></rect><rect width="18" height="18" x="3" y="4" rx="2"></rect>')

s = raw

# ============ 4) الرأس: ستايلات/سكريبتات/ميتا ============
_style_block = ('<style>' + css.replace('</style>', '<\\/style>') + '</style>\n'
                '<style id="nk-express-theme">' + PALETTE + '</style>')
s = re.sub(r'<link rel="stylesheet"[^>]*/?>', lambda m: _style_block, s)
s = re.sub(r'<script\b.*?</script>', '', s, flags=re.S)          # كل السكريبتات
s = re.sub(r'<link[^>]+href="/_next/[^"]*"[^>]*/?>', '', s)      # preloads
s = re.sub(r'<link[^>]+rel="(icon|apple-touch-icon)"[^>]*/?>', '', s)
s = re.sub(r'<link[^>]+href="/(fonts|icon-192\.png|icon-512\.png|apple-touch-icon\.png|manifest\.json|sw\.js)[^"]*"[^>]*/?>', '', s)
s = s.replace('<html lang="ar" dir="rtl">',
              '<html lang="ar" dir="rtl" data-theme="orbit" data-color="express" data-mode="dark">')
s = re.sub(r'(<meta name="description" content=")[^"]*(")',
           r'\1سنتر Express Education Center — فرع البوابة الثانية، حدائق الأهرام: دروس لكل المراحل من الابتدائي للثانوية، جداول الحصص اليومية وإعلانات المدرسين أول بأول.\2', s)
s = s.replace('</title>', '</title>\n<meta name="robots" content="noindex, nofollow">')

# ============ 5) الهيدر ============
s = re.sub(r'<img src="data:image/png;base64,[^"]+" alt="" class="w-10 h-10 rounded-xl object-cover border border-border"/>',
           '<span class="w-10 h-10 rounded-xl nk-brand-grad grid place-items-center text-white text-lg font-black" aria-hidden="true">E</span>', s)
s = re.sub(r'<img src="data:image/png;base64,[^"]+" alt="" class="w-8 h-8 rounded-lg object-cover border border-border"/>',
           '<span class="w-8 h-8 rounded-lg nk-brand-grad grid place-items-center text-white text-sm font-black" aria-hidden="true">E</span>', s)
s = s.replace('aria-label="Teachers Center"', 'aria-label="Express Education Center"')
s = s.replace('<span class="block font-extrabold text-sm truncate nk-brand-text">Teachers Center</span>',
              '<span class="block font-extrabold text-sm truncate nk-brand-text">Express Education Center</span>')
s = s.replace('سنتر تيتشرز التعليمي · Teachers Education Center', 'سنتر إكسبرس التعليمي · Express Center')
# زرار واتساب → فيسبوك
s = s.replace('<a href="https://wa.me/201113381112" target="_blank" rel="noopener noreferrer" class="h-10 rounded-xl px-4 text-sm font-extrabold flex items-center gap-1.5 whitespace-nowrap bg-emerald-500 text-white hover:shadow-md transition">',
              f'<a href="{FB_URL}" target="_blank" rel="noopener noreferrer" class="h-10 rounded-xl px-4 text-sm font-extrabold flex items-center gap-1.5 whitespace-nowrap bg-emerald-500 text-white hover:shadow-md transition">')
s = s.replace('<span class="hidden sm:inline">كلمنا واتساب</span>', '<span class="hidden sm:inline">تابعنا على فيسبوك</span>')
# زرار اتصل → تواصل معنا (أنكور)
s = s.replace('<a href="tel:01220040039" class="h-10 rounded-xl px-4 text-sm font-bold flex items-center gap-1.5 whitespace-nowrap border border-border bg-background text-foreground hover:border-[color:var(--c-primary)]/50 hover:shadow-sm transition">',
              '<a href="#contact" class="h-10 rounded-xl px-4 text-sm font-bold flex items-center gap-1.5 whitespace-nowrap border border-border bg-background text-foreground hover:border-[color:var(--c-primary)]/50 hover:shadow-sm transition">')
s = s.replace('<span class="hidden sm:inline">اتصل بينا</span>', '<span class="hidden sm:inline">تواصل معنا</span>')
s = s.replace('href="/login"', 'href="#"')

# ============ 6) الهيرو ============
s = s.replace('<h1 class="text-3xl md:text-5xl font-extrabold leading-[1.25] tracking-tight">Teachers Center<span',
              '<h1 class="text-3xl md:text-5xl font-extrabold leading-[1.25] tracking-tight">Express Education Center<span')
s = s.replace('سنتر تيتشرز التعليمي — كل المراحل وكل المواد في مكان واحد',
              'فرع البوابة الثانية — كل المراحل وكل المواد في مكان واحد')
s = s.replace('سنتر دروس خصوصية شامل في قلب حدائق الأهرام: كل المراحل من الابتدائي للثانوية وبنظام البكالوريا الجديد، نخبة المدرسين في كل المواد، مكتبة ومذكرات وأكواد المنصات — وكل ده تحت سقف واحد.',
              'سنتر دروس في قلب حدائق الأهرام — البوابة الثانية: كل المراحل من الابتدائي للثانوية، ومدرسين أعلن عنهم السنتر في المواد الأساسية، وجداول الحصص اليومية بتتنزل على صفحة السنتر أول بأول.')
old_badges = ('<span class="nk-badge n">عربي</span><span class="nk-badge n">لغات</span><span class="nk-badge n">تجريبي</span>'
              '<span class="nk-badge n">علوم ابتدائي</span><span class="nk-badge n">رياضيات Math</span><span class="nk-badge n">علوم متكاملة</span>'
              '<span class="nk-badge n">إنجليزي</span><span class="nk-badge n">فرنساوي</span>')
new_badges = ('<span class="nk-badge n">عربي</span><span class="nk-badge n">إنجليزي</span><span class="nk-badge n">رياضيات</span>'
              '<span class="nk-badge n">علوم</span><span class="nk-badge n">كيمياء</span>')
s = s.replace(old_badges, new_badges)
s = s.replace('<!-- -->المكتبة يومياً من 12 ظهراً لـ 8 مساءً — ماعدا الجمعة',
              '<!-- -->جداول الحصص اليومية بتتنزل أول بأول على الصفحة')
s = s.replace('<p class="text-xs font-bold text-muted-foreground">حدائق الأهرام والجيزة</p>',
              '<p class="text-xs font-bold text-muted-foreground">حدائق الأهرام — البوابة الثانية</p>')

# صفوف التواصل في كارت الهيرو (تليفونات → فيسبوك/عنوان/جداول)
row_open = '<div class="flex flex-col gap-2">'
i0 = s.find(row_open)
i1 = s.find('<a href="https://www.google.com/maps/search/?api=1&amp;query=Teachers%20Center%20126')
assert i0 > -1 and i1 > i0
def row(label, value, href, btn_cls, btn_svg, al):
    return (f'<div class="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">'
            f'<span class="text-xs font-extrabold text-muted-foreground">{label}</span>'
            f'<span class="flex items-center gap-2"><span class="font-extrabold text-sm text-foreground">{value}</span>'
            f'<a href="{href}" {"target=\"_blank\" rel=\"noopener noreferrer\" " if href.startswith("http") else ""}class="{btn_cls}" aria-label="{al}">{btn_svg}</a></span></div>')
EM_CLS = "w-9 h-9 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-500 grid place-items-center hover:bg-emerald-500/20 transition"
NK_CLS = "w-9 h-9 rounded-lg nk-brand-bg-soft border border-[color:var(--c-primary)]/25 text-[color:var(--c-primary)] grid place-items-center hover:shadow-sm transition"
rows = (row('صفحتنا على فيسبوك', '11K متابع', FB_URL, EM_CLS, SVG_MSG, 'افتح صفحة السنتر على فيسبوك')
        + row('العنوان', 'حدائق الأهرام — البوابة الثانية', MAPS_URL, NK_CLS, SVG_PIN.replace('w-3.5 h-3.5', 'w-4 h-4'), 'موقع السنتر على خرايط جوجل')
        + row('الجداول اليومية', 'ابتدائي · إعدادي · ثانوي', '#stages', NK_CLS, SVG_LIST, 'جداول الحصص اليومية'))
s = s[:i0] + row_open + rows + '</div>' + s[i1:]

# كارت الفرع المصغر في الهيرو (استبدال الأول وحذف الثاني)
i2 = s.find('<a href="https://www.google.com/maps/search/?api=1&amp;query=Teachers%20Center%20126')
j2 = s.find('</a>', i2) + 4
mini1 = (f'<a href="{MAPS_URL}" target="_blank" rel="noopener noreferrer" class="rounded-xl border border-border bg-muted/40 px-4 py-3 hover:border-[color:var(--c-primary)]/40 hover:shadow-sm transition group" aria-label="موقع Express Center — فرع البوابة الثانية على خرايط جوجل">'
         f'<p class="text-xs font-extrabold nk-brand-text mb-0.5 flex items-center justify-between gap-2">Express Center — فرع البوابة الثانية{SVG_PIN}</p>'
         f'<p class="text-xs font-bold text-muted-foreground leading-relaxed">حدائق الأهرام - البوابة الثانية - Express Center El-Nade</p></a>')
s = s[:i2] + mini1 + s[j2:]
i3 = s.find('<a href="https://www.google.com/maps/search/?api=1&amp;query=Teachers%20Center%2012%20%D8%A3')
if i3 > -1:
    j3 = s.find('</a>', i3) + 4
    s = s[:i3] + s[j3:]

# CTA الهيرو → يفتح المودال
s = s.replace('<button type="button" class="h-10 rounded-xl px-4 text-sm font-extrabold flex items-center justify-center gap-1.5 nk-btn-brand hover:shadow-lg transition">',
              '<button type="button" data-enroll-open class="h-10 rounded-xl px-4 text-sm font-extrabold flex items-center justify-center gap-1.5 nk-btn-brand hover:shadow-lg transition">')
s = s.replace('href="/portal"', 'href="#"')

# ============ 7) المراحل ============
s = s.replace('دروس خصوصية شاملة لكل الصفوف — عربي، لغات، تجريبي، وبكالوريا',
              'دروس لكل الصفوف — ابتدائي وإعدادي وثانوي')
def stage_card(t, g, chips):
    c = "".join(f'<span class="nk-badge m">{x}</span>' for x in chips)
    return (f'<div class="nk-card p-5"><div class="flex items-center justify-between gap-2 mb-3">'
            f'<h3 class="font-extrabold text-base nk-brand-text">{t}</h3><span class="nk-badge g">{g}</span></div>'
            f'<div class="flex flex-wrap gap-1.5">{c}</div></div>')
new_stages_grid = ('<div class="grid md:grid-cols-3 gap-4">'
    + stage_card('المرحلة الابتدائية', 'الأول · الثاني · الثالث · الرابع · الخامس · السادس', ['عربي', 'إنجليزي', 'رياضيات', 'علوم'])
    + stage_card('المرحلة الإعدادية', 'أولى · تانية · تالتة', ['عربي', 'إنجليزي', 'رياضيات', 'علوم'])
    + stage_card('المرحلة الثانوية', 'أولى · تانية · تالتة', ['عربي', 'إنجليزي', 'رياضيات', 'كيمياء', 'علوم'])
    + '</div>')
i4 = s.find('<div class="grid md:grid-cols-3 gap-4">')
j4 = s.find('</section>', i4)
s = s[:i4] + new_stages_grid + s[j4:]

# ============ 8) المدرسين ============
s = s.replace('أساتذة معتمدين في كل المواد — دوس على أي مدرس تحجز معاه وتسجّل على طول',
              'مدرسين السنتر معلنين على صفحتهم — دوس على أي مدرس تحجز معاه وتسجّل على طول')
s = s.replace('<button type="button" class="h-10 shrink-0 rounded-xl px-5 text-sm font-extrabold inline-flex items-center gap-1.5 nk-btn-brand hover:shadow-lg transition">',
              '<button type="button" data-enroll-open class="h-10 shrink-0 rounded-xl px-5 text-sm font-extrabold inline-flex items-center gap-1.5 nk-btn-brand hover:shadow-lg transition">')
BTN_CLS = ("text-[13px] font-bold rounded-xl border border-border bg-muted/50 px-3 py-2 text-foreground "
           "hover:border-[color:var(--c-primary)]/60 hover:bg-[color:var(--c-primary)]/10 hover:shadow-sm transition active:scale-[0.97]")
def teacher_btn(name):
    return (f'<button type="button" data-teacher="{name}" aria-pressed="false" class="{BTN_CLS}" '
            f'aria-label="احجز مع المدرس {name}">{name}</button>')
def tgroup(subject, names):
    bs = "".join(teacher_btn(n) for n in names)
    return (f'<div class="nk-card p-4 md:p-5"><h3 class="font-extrabold text-sm nk-brand-text mb-3">{subject}</h3>'
            f'<div class="flex flex-wrap gap-2">{bs}</div></div>')
groups = [('لغة عربية', ['مدرسو اللغة العربية']),
          ('لغة إنجليزية', ['مستر محمد الورداني']),
          ('رياضيات', ['مدرسو الرياضيات']),
          ('كيمياء', ['مستر كامل']),
          ('علوم', ['مدرسو العلوم'])]
new_tgrid = ('<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">'
             + "".join(tgroup(sub, ns) for sub, ns in groups) + '</div>')
i5 = s.find('<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">', s.find('نخبة المدرسين'))
j5 = s.find('<p class="text-center text-xs font-bold text-muted-foreground mt-6">', i5)
s = s[:i5] + new_tgrid + s[j5:]

# ============ 9) الخدمات + شريط المواعيد ============
s = s.replace('كتب ومذكرات', 'جداول الحصص اليومية')
s = s.replace('مذكرات وكتب كل المواد — فيزياء، Biology بنسخه الخمسة، كيمياء، جيولوجيا وغيرهم',
              'ابتدائي وإعدادي وثانوي — بتتنزل يومياً على صفحة السنتر')
s = s.replace('أكواد المنصات', 'إعلانات المدرسين')
s = s.replace('أكواد المدرسين المشهورين متاحة في مكتبة السنتر', 'مواعيد المدرسين والمجموعات معلنة أول بأول')
s = s.replace('مكتبة للدراسة', 'متابعة على فيسبوك')
s = s.replace('مكان مريح للمذاكرة بمواعيد يومية ثابتة', 'كل الجداول والإعلانات على صفحة السنتر — 11K متابع')
s = s.replace('ورش ومراجعات', 'فلايرز المواعيد')
s = s.replace('ورش حل ومراجعات شاملة وامتحانات على كل منهج', 'صور المواعيد والعناوين وأرقام التواصل في كل بوست')
s = s.replace('>مكتبة السنتر<', '>مواعيد وجداول السنتر<')
s = s.replace('المكتبة يومياً من 12 ظهراً لـ 8 مساءً — ماعدا الجمعة',
              'جداول الحصص بتتنزل يومياً على صفحة السنتر — ابتدائي وإعدادي وثانوي')

# ============ 10) جروبات المراحل ============
s = s.replace('جروبات واتساب للمراحل', 'جروبات المراحل')
def gcard(name):
    return (f'<a href="{FB_URL}" target="_blank" rel="noopener noreferrer" class="nk-card p-4 flex items-center justify-between gap-3 hover:shadow-md hover:border-emerald-500/40 transition group">'
            f'<span class="min-w-0"><span class="block font-extrabold text-sm truncate">{name}</span>'
            f'<span class="block text-xs font-bold text-muted-foreground mt-0.5 truncate">الجداول والإعلانات على صفحة السنتر</span></span>'
            f'<span class="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-500 grid place-items-center shrink-0 group-hover:bg-emerald-500 group-hover:text-white transition">{SVG_MSG}</span></a>')
new_ggrid = '<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">' + gcard('المرحلة الابتدائية') + gcard('المرحلة الإعدادية') + gcard('المرحلة الثانوية') + '</div>'
i6 = s.find('<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">', s.find('جروبات المراحل'))
j6 = s.find('</section>', i6)
s = s[:i6] + new_ggrid + s[j6:]

# ============ 11) حذف قسم الدفع ============
i7 = s.find('<section id="payments"')
j7 = s.find('</section>', i7) + len('</section>')
s = s[:i7] + s[j7:]

# ============ 12) الفروع ============
s = s.replace('دوس على الفرع يفتحلك على خرايط جوجل — وقبل ما تروح اتصل ومتأكد من مواعيد المرحلة بتاعتك',
              'دوس على الفرع يفتحلك على خرايط جوجل — وقبل ما تروح تابع صفحة السنتر للتأكد من مواعيد المادة بتاعتك')
new_bgrid = ('<div class="grid md:grid-cols-2 gap-4 max-w-3xl mx-auto">'
    f'<a href="{MAPS_URL}" target="_blank" rel="noopener noreferrer" class="nk-card p-5 block hover:shadow-md hover:border-[color:var(--c-primary)]/40 transition group" aria-label="موقع Express Center — فرع البوابة الثانية على خرايط جوجل">'
    '<div class="flex items-start gap-3">'
    '<span class="w-10 h-10 rounded-xl nk-brand-bg-soft border border-[color:var(--c-primary)]/15 grid place-items-center shrink-0">' + SVG_PIN.replace('w-3.5 h-3.5', 'w-5 h-5') + '</span>'
    '<div class="min-w-0"><h3 class="font-extrabold text-sm nk-brand-text">Express Center — فرع البوابة الثانية</h3>'
    '<p class="text-sm font-bold text-muted-foreground leading-relaxed mt-1">حدائق الأهرام - البوابة الثانية - Express Center El-Nade</p>'
    '<p class="text-xs font-bold text-amber-600 mt-2">قبل ما تروح تابع صفحة السنتر — جداول الحصص بتتنزل يومياً</p></div></div>'
    '<span class="mt-3 inline-flex items-center gap-1.5 text-xs font-extrabold nk-brand-text">' + SVG_PIN + 'افتح الموقع على خرايط جوجل</span></a></div>')
i8 = s.find('<div class="grid md:grid-cols-2 gap-4 max-w-3xl mx-auto">')
j8 = s.find('</section>', i8)
s = s[:i8] + new_bgrid + s[j8:]

# ============ 13) تواصل معنا ============
s = s.replace('استفسارات، مواعيد، وحجز — احنا موجودين', 'استفسارات، مواعيد، وحجز — كل حاجة على صفحة السنتر')
def ccard(label, value, href, al, trailing):
    return (f'<a href="{href}" {"target=\"_blank\" rel=\"noopener noreferrer\" " if href.startswith("http") else ""}class="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 hover:shadow-sm transition" aria-label="{al}">'
            f'<span class="text-xs font-extrabold text-muted-foreground">{label}</span>'
            f'<span class="flex items-center gap-1.5 text-xs font-extrabold nk-brand-text">{value}{trailing}</span></a>')
ARROW = SVG_PIN
new_cgrid = ('<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 max-w-3xl mx-auto">'
    + ccard('العنوان', 'حدائق الأهرام — البوابة الثانية', MAPS_URL, 'موقع السنتر على خرايط جوجل', ARROW)
    + ccard('صفحتنا على فيسبوك', 'تابعنا', FB_URL, 'صفحة السنتر على فيسبوك', SVG_MSG)
    + ccard('الجداول اليومية', 'ابتدائي · إعدادي · ثانوي', '#stages', 'جداول الحصص', SVG_LIST)
    + '</div>')
i9 = s.find('<div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 max-w-3xl mx-auto">')
j9 = s.find('<div class="flex items-center justify-center gap-2 mt-8', i9)
s = s[:i9] + new_cgrid + s[j9:]

# ============ 14) الفوتر ============
s = s.replace('<p class="font-extrabold text-sm truncate">Teachers Center</p>',
              '<p class="font-extrabold text-sm truncate">Express Education Center</p>')

# ============ 15) أمان أخير: أي أثر متبقٍ ============
s = s.replace('Teachers Center', 'Express Education Center')
s = s.replace('تيتشرز', 'إكسبرس')

print('replacements done — building modal + js')
open(f"{BASE}/stage1.html", "w", encoding="utf-8").write(s)
print('stage1 saved, len:', len(s))
