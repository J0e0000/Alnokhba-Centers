#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 2: حقن المودال التفاعلي + JS خفيف في بروتوتايب Express"""
import re

BASE = "/tmp/express"
OUT = "/home/z/my-project/download/express-education-landing.html"
s = open(f"{BASE}/stage1.html", encoding="utf-8").read()

# ---------- SVGs ----------
def svg(paths, cls):
    p = "".join(f'<path d="{d}"></path>' for d in paths.split("|"))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" '
            f'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="{cls}" aria-hidden="true">{p}</svg>')

SV_X = svg("M18 6 6 18|m6 6 12 12", "w-4 h-4")
SV_CHECK = svg("M20 6 9 17l-5-5", "w-3 h-3")
SV_CHECK_BIG = svg("M20 6 9 17l-5-5", "w-8 h-8")
SV_SEARCH = ('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4 text-muted-foreground/60 pointer-events-none" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path></svg>')
SV_UP = ('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4" aria-hidden="true"><path d="M2 21a8 8 0 0 1 13.292-6"></path><circle cx="10" cy="8" r="5"></circle><path d="M19 16v6"></path><path d="M22 19h-6"></path></svg>')
SV_REFRESH = svg("M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8|M21 3v5h-5|M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16|M8 16H3v5", "w-3 h-3")
SV_SPIN = ('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4 animate-spin" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg>')

# ---------- بيانات المدرسين (من إعلانات صفحة Express) ----------
GROUPS = [
    ("لغة عربية", ["مدرسو اللغة العربية"]),
    ("لغة إنجليزية", ["مستر محمد الورداني"]),
    ("رياضيات", ["مدرسو الرياضيات"]),
    ("كيمياء", ["مستر كامل"]),
    ("علوم", ["مدرسو العلوم"]),
]

CHIP_BASE = "shrink-0 rounded-full px-3 py-1.5 text-[11px] font-extrabold border transition active:scale-[0.97] "
CHIP_ON = "border-transparent nk-brand-bg-soft ring-2 ring-[color:var(--c-primary)]/50 text-foreground"
CHIP_OFF = "border-border bg-background text-muted-foreground hover:border-[color:var(--c-primary)]/50 hover:text-foreground"
CARD_BASE = ("flex items-center gap-2 min-w-0 rounded-xl border border-border bg-background px-2.5 py-2.5 text-start "
             "hover:border-[color:var(--c-primary)]/50 hover:bg-[color:var(--c-primary)]/5 hover:shadow-sm transition active:scale-[0.98]")
CARD_ON = ("flex items-center gap-2 min-w-0 rounded-xl border border-transparent nk-brand-bg-soft "
           "ring-2 ring-[color:var(--c-primary)]/60 px-2.5 py-2.5 text-start shadow-sm transition active:scale-[0.98]")
INPUT_CLS = ("w-full h-11 rounded-xl border border-input bg-background px-3.5 text-sm font-bold text-foreground "
             "placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-[color:var(--c-primary)]/40 transition")
LABEL_CLS = "text-xs font-extrabold text-muted-foreground mb-1.5 block"

def tcard(name):
    initial = name.strip()[0]
    return (f'<button type="button" data-mteacher="{name}" aria-pressed="false" class="{CARD_BASE}">'
            f'<span aria-hidden class="w-8 h-8 shrink-0 rounded-lg bg-muted text-muted-foreground grid place-items-center text-xs font-black">{initial}</span>'
            f'<span class="min-w-0 flex-1 text-[13px] font-extrabold text-foreground leading-snug"><span class="block truncate">{name}</span></span>'
            f'<span aria-hidden class="w-5 h-5 shrink-0 rounded-full border border-dashed border-border grid place-items-center text-transparent">{SV_CHECK}</span></button>')

groups_html = ""
for subj, names in GROUPS:
    cards = "".join(tcard(n) for n in names)
    groups_html += (f'<div data-subject="{subj}">'
                    f'<p class="text-[11px] font-extrabold text-muted-foreground/90 mb-1.5 inline-flex items-center gap-1.5">'
                    f'<span class="w-1.5 h-1.5 rounded-full nk-brand-bg" aria-hidden></span>{subj} <span class="opacity-60">({len(names)})</span></p>'
                    f'<div class="grid gap-2 grid-cols-1 min-[420px]:grid-cols-2">{cards}</div></div>')

chips_html = (f'<button type="button" data-chip="" aria-pressed="true" class="{CHIP_BASE}{CHIP_ON}">الكل</button>'
              + "".join(f'<button type="button" data-chip="{subj}" aria-pressed="false" class="{CHIP_BASE}{CHIP_OFF}">{subj} <span class="opacity-60">({len(ns)})</span></button>'
                        for subj, ns in GROUPS))

stage_options = '<option value="">مش محدد</option><option>المرحلة الابتدائية</option><option>المرحلة الإعدادية</option><option>المرحلة الثانوية</option>'

MODAL = f'''
<!-- ================= مودال التسجيل (بروتوتايب تفاعلي) ================= -->
<div id="nk-modal" role="dialog" aria-modal="true" aria-label="تسجيل في Express Education Center" style="display:none" class="fixed inset-0 z-[80] flex items-end sm:items-center justify-center sm:p-6">
  <button type="button" id="nk-backdrop" tabindex="-1" aria-label="قفل" class="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"></button>
  <div class="relative w-full sm:max-w-lg max-h-[92vh] overflow-y-auto nk-scroll rounded-t-3xl sm:rounded-3xl border border-border bg-card shadow-2xl">
    <div class="sticky top-0 z-10 bg-card/95 backdrop-blur border-b border-border px-5 py-4 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h3 class="font-extrabold text-base nk-brand-text leading-snug">تسجيل في Express Education Center</h3>
        <p class="text-xs font-bold text-muted-foreground mt-0.5">املأ البيانات وابعت — السنتر هيكمل معاك باقي الإجراءات</p>
      </div>
      <button type="button" id="nk-close" class="w-9 h-9 rounded-xl border border-border bg-background text-muted-foreground hover:text-foreground grid place-items-center shrink-0 transition" aria-label="قفل الفورم">{SV_X}</button>
    </div>
    <form id="nk-form" class="px-5 py-5 space-y-4" novalidate>
      <div>
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="text-xs font-extrabold text-muted-foreground">المدرسين <span class="nk-brand-text" id="nk-count">(0 مختار)</span> — اختار مدرس أو أكتر *</span>
          <button type="button" id="nk-clear" style="display:none" class="shrink-0 text-[11px] font-bold text-muted-foreground hover:text-rose-500 transition inline-flex items-center gap-1">{SV_REFRESH}مسح الاختيار</button>
        </div>
        <div class="relative mb-2">{SV_SEARCH}
          <input type="search" id="nk-search" placeholder="دوّر باسم المدرس…" aria-label="بحث باسم المدرس" class="w-full h-10 rounded-xl border border-input bg-background ps-9 pe-3 text-sm font-bold text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-[color:var(--c-primary)]/40 transition" />
        </div>
        <div id="nk-chips" class="flex gap-1.5 overflow-x-auto nk-scroll pb-1.5 mb-2" role="group" aria-label="فلترة المدرسين بالمادة">{chips_html}</div>
        <div id="nk-list" class="rounded-2xl border border-border bg-muted/30 p-2.5 sm:p-3 max-h-[50vh] sm:max-h-[26rem] overflow-y-auto nk-scroll space-y-3.5">{groups_html}</div>
      </div>
      <div>
        <label for="nk-name" class="{LABEL_CLS}">اسم الطالب *</label>
        <input id="nk-name" value="" placeholder="أحمد محمد علي" class="{INPUT_CLS}" autocomplete="name" />
      </div>
      <div class="grid sm:grid-cols-2 gap-3">
        <div>
          <label for="nk-pp" class="{LABEL_CLS}">موبايل ولي الأمر *</label>
          <input id="nk-pp" value="" placeholder="01xxxxxxxxx" inputmode="tel" dir="ltr" class="{INPUT_CLS} text-start" autocomplete="tel" />
        </div>
        <div>
          <label for="nk-sp" class="{LABEL_CLS}">موبايل الطالب (اختياري)</label>
          <input id="nk-sp" value="" placeholder="01xxxxxxxxx" inputMode="tel" dir="ltr" class="{INPUT_CLS} text-start" autocomplete="tel" />
        </div>
      </div>
      <div class="grid sm:grid-cols-2 gap-3">
        <div>
          <label for="nk-pn" class="{LABEL_CLS}">اسم ولي الأمر (اختياري)</label>
          <input id="nk-pn" value="" placeholder="لو فاضي هنستنتجه من الاسم" class="{INPUT_CLS}" autocomplete="off" />
        </div>
        <div>
          <label for="nk-stage" class="{LABEL_CLS}">الصف الدراسي (اختياري)</label>
          <select id="nk-stage" class="{INPUT_CLS}">{stage_options}</select>
        </div>
      </div>
      <div>
        <label for="nk-note" class="{LABEL_CLS}">ملاحظات (اختياري)</label>
        <textarea id="nk-note" rows="2" placeholder="حاجة عايز تقولها للسنتر؟" class="{INPUT_CLS} h-auto py-2.5 resize-none"></textarea>
      </div>
      <p id="nk-error" style="display:none" class="rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 px-3.5 py-2.5 text-xs font-bold leading-relaxed"></p>
      <button type="submit" id="nk-submit" class="w-full h-12 rounded-xl nk-btn-brand text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed transition">{SV_UP}ابعت طلب التسجيل</button>
      <p class="text-[11px] font-bold text-muted-foreground text-center leading-relaxed">بياناتك بتستخدم لإتمام التسجيل في السنتر بس — ووصول إشعار للموظف المسؤول فورًا.</p>
    </form>
    <div id="nk-success" style="display:none" class="px-1 py-4 text-center">
      <div class="w-16 h-16 rounded-2xl mx-auto bg-emerald-500/12 border border-emerald-500/30 text-emerald-500 grid place-items-center mb-4">{SV_CHECK_BIG}</div>
      <h4 class="font-extrabold text-lg nk-brand-text">تم استلام طلب التسجيل 🎉</h4>
      <p class="text-sm font-bold text-muted-foreground mt-2 leading-relaxed" id="nk-success-text"></p>
      <button type="button" id="nk-done" class="mt-6 h-11 px-8 rounded-xl nk-btn-brand text-sm font-extrabold inline-flex items-center gap-2">تمام، شكرًا</button>
    </div>
  </div>
</div>
'''

JS = '''
<script>
(function(){
  var modal = document.getElementById('nk-modal');
  var form = document.getElementById('nk-form');
  var success = document.getElementById('nk-success');
  var picked = {};
  function $id(x){ return document.getElementById(x); }
  function all(sel){ return Array.prototype.slice.call(modal.querySelectorAll(sel)); }
  function count(){ return Object.keys(picked).length; }
  function refreshCount(){
    $id('nk-count').textContent = '(' + count() + ' مختار)';
    $id('nk-clear').style.display = count() ? '' : 'none';
  }
  function setCard(btn, on){
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    var ring = btn.querySelector('span[aria-hidden]:last-child');
    var av = btn.querySelector('span[aria-hidden]');
    if (on) {
      btn.className = 'flex items-center gap-2 min-w-0 rounded-xl border border-transparent nk-brand-bg-soft ring-2 ring-[color:var(--c-primary)]/60 px-2.5 py-2.5 text-start shadow-sm transition active:scale-[0.98]';
      if (av) av.className = 'w-8 h-8 shrink-0 rounded-lg nk-brand-grad text-white grid place-items-center text-xs font-black';
      if (ring) { ring.className = 'w-5 h-5 shrink-0 rounded-full nk-brand-grad text-white grid place-items-center'; ring.classList.remove('text-transparent'); }
    } else {
      btn.className = 'flex items-center gap-2 min-w-0 rounded-xl border border-border bg-background px-2.5 py-2.5 text-start hover:border-[color:var(--c-primary)]/50 hover:bg-[color:var(--c-primary)]/5 hover:shadow-sm transition active:scale-[0.98]';
      if (av) av.className = 'w-8 h-8 shrink-0 rounded-lg bg-muted text-muted-foreground grid place-items-center text-xs font-black';
      if (ring) { ring.className = 'w-5 h-5 shrink-0 rounded-full border border-dashed border-border grid place-items-center text-transparent'; }
    }
  }
  function open(pre){
    form.style.display=''; success.style.display='none';
    if (pre) { all('[data-mteacher]').forEach(function(b){ var on = b.getAttribute('data-mteacher')===pre; setCard(b,on); if(on) picked[b.getAttribute('data-mteacher')]=1; else delete picked[b.getAttribute('data-mteacher')]; }); }
    refreshCount();
    modal.style.display='flex';
    document.body.style.overflow='hidden';
  }
  function close(){
    modal.style.display='none';
    document.body.style.overflow='';
  }
  window.__nkOpenEnroll = open;
  document.addEventListener('click', function(e){
    var opener = e.target.closest && e.target.closest('[data-enroll-open]');
    if (opener) { e.preventDefault(); open(); return; }
    var tb = e.target.closest && e.target.closest('[data-teacher]');
    if (tb) { open(tb.getAttribute('data-teacher')); return; }
    if (e.target.closest && e.target.closest('#nk-close')) { close(); return; }
    if (e.target.closest && e.target.closest('#nk-backdrop')) { close(); return; }
    if (e.target.closest && e.target.closest('#nk-done')) { close(); resetAll(); return; }
  });
  document.addEventListener('keydown', function(e){ if(e.key==='Escape' && modal.style.display!=='none') close(); });
  all('[data-mteacher]').forEach(function(btn){
    btn.addEventListener('click', function(){
      var n = btn.getAttribute('data-mteacher');
      var on = btn.getAttribute('aria-pressed')!=='true';
      setCard(btn, on);
      if (on) picked[n]=1; else delete picked[n];
      refreshCount();
    });
  });
  var chips = all('[data-chip]');
  var curSub = '';
  chips.forEach(function(ch){
    ch.addEventListener('click', function(){
      var v = ch.getAttribute('data-chip');
      curSub = (curSub===v) ? '' : v;
      chips.forEach(function(c){
        var active = (curSub==='' && c.getAttribute('data-chip')==='') || (curSub!=='' && c.getAttribute('data-chip')===curSub);
        c.setAttribute('aria-pressed', active?'true':'false');
        c.className = 'shrink-0 rounded-full px-3 py-1.5 text-[11px] font-extrabold border transition active:scale-[0.97] ' + (active
          ? 'border-transparent nk-brand-bg-soft ring-2 ring-[color:var(--c-primary)]/50 text-foreground'
          : 'border-border bg-background text-muted-foreground hover:border-[color:var(--c-primary)]/50 hover:text-foreground');
      });
      applyFilter();
    });
  });
  function applyFilter(){
    var q = ($id('nk-search').value||'').trim().toLowerCase();
    var shown = 0;
    all('[data-subject]').forEach(function(g){
      var okSub = !curSub || g.getAttribute('data-subject')===curSub;
      var vis = 0;
      Array.prototype.slice.call(g.querySelectorAll('[data-mteacher]')).forEach(function(b){
        var okQ = !q || b.getAttribute('data-mteacher').toLowerCase().indexOf(q)>-1;
        b.style.display = okQ ? '' : 'none';
        if (okQ) vis++;
      });
      g.style.display = (okSub && vis) ? '' : 'none';
      if (okSub) shown += vis;
    });
    var empty = $id('nk-empty');
    if (!empty) {
      empty = document.createElement('p');
      empty.id='nk-empty';
      empty.className='py-10 text-center text-xs font-bold text-muted-foreground';
      empty.style.display='none';
      $id('nk-list').appendChild(empty);
    }
    empty.textContent = 'مفيش نتائج — جرب اسم تاني أو غيّر المادة.';
    empty.style.display = shown ? 'none' : '';
  }
  $id('nk-search').addEventListener('input', applyFilter);
  $id('nk-clear').addEventListener('click', function(){
    picked = {};
    all('[data-mteacher]').forEach(function(b){ setCard(b,false); });
    refreshCount();
  });
  function err(msg){
    var p = $id('nk-error');
    if (!msg) { p.style.display='none'; return; }
    p.textContent = msg; p.style.display='';
  }
  function resetAll(){
    picked = {};
    all('[data-mteacher]').forEach(function(b){ setCard(b,false); });
    ['nk-name','nk-pp','nk-sp','nk-pn','nk-note'].forEach(function(x){ $id(x).value=''; });
    $id('nk-stage').value='';
    $id('nk-search').value=''; curSub='';
    chips.forEach(function(c){
      var active = c.getAttribute('data-chip')==='';
      c.setAttribute('aria-pressed', active?'true':'false');
      c.className='shrink-0 rounded-full px-3 py-1.5 text-[11px] font-extrabold border transition active:scale-[0.97] '+(active?'border-transparent nk-brand-bg-soft ring-2 ring-[color:var(--c-primary)]/50 text-foreground':'border-border bg-background text-muted-foreground hover:border-[color:var(--c-primary)]/50 hover:text-foreground');
    });
    applyFilter(); refreshCount(); err('');
  }
  form.addEventListener('submit', function(e){
    e.preventDefault(); err('');
    if (!count()) { err('اختار مدرس واحد على الأقل عشان نعرف تحب تسجل مع مين.'); return; }
    var name = ($id('nk-name').value||'').replace(/\\s+/g,' ').trim();
    if (name.length < 5) { err('اكتب اسم الطالب الكامل (3 أسماء على الأقل زي: أحمد محمد علي).'); return; }
    var pp = ($id('nk-pp').value||'').replace(/\\D/g,'');
    if (pp.length===10 && pp.charAt(0)==='1') pp='0'+pp;
    if (!/^01[0125]\\d{8}$/.test(pp)) { err('موبايل ولي الأمر لازم يبدأ بـ 010 أو 011 أو 012 أو 015.'); return; }
    var n = count();
    $id('nk-success-text').textContent = 'سجّلنا ' + name + ' في السنتر مع ' + (n>1 ? ('الـ ' + n + ' مدرسين') : 'المدرس') + ' اللي اخترتهم — والسنتر هيكلمك على رقم ولي الأمر لتثبيت المجموعة والمواعيد.';
    form.style.display='none';
    success.style.display='';
  });
})();
</script>
'''

# المودال قبل قفل الـbody
s = s.replace('</body>', MODAL + JS + '</body>')

# وسم data-in-modal لكروت المودال (عشان كليك الهاندلر يفرّق بينهم وبين كروت الصفحة)
s = s.replace('<button type="button" data-teacher="', '<button type="button" data-teacher="', 1)  # noop safeguard

open(OUT, "w", encoding="utf-8").write(s)
print("FINAL saved:", OUT, len(s), "bytes")

# تحقق: مفيش أثر للبيانات القديمة
leftovers = ['تيتشرز', 'Teachers Center', 'teachers.express.center', '01220040039', '0233735440',
             '01113381112', '01109172626', '01107777636', 'مصطفى حنفي', 'الإبراشي', 'بكالوريا',
             'الوهاجي', 'مول ريفيرا', 'المول القديم', 'wa.me']
bad = [x for x in leftovers if x in s]
print('leftover old-data hits:', bad if bad else 'NONE ✅')
