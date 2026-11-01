# -*- coding: utf-8 -*-
# Task J final polish: hero CTA «اشترك معانا» + «مشترك بالفعل؟» portal link + booking wording
import io

def patch(path, pairs):
    with io.open(path, "r", encoding="utf-8") as f:
        s = f.read()
    for old, new, count in pairs:
        n = s.count(old)
        if n != count:
            raise SystemExit(f"MISMATCH in {path}: expected {count} of {old[:60]!r}, found {n}")
        s = s.replace(old, new)
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(s)
    print(f"OK {path}: {len(pairs)} replacement(s)")

landing = "src/components/nokhba/center-landing.tsx"
enroll = "src/components/nokhba/center-enroll.tsx"

# 1) Hero CTA: «اشترك معانا» + «مشترك بالفعل؟» link below it → /portal
old_cta = '''                {enrollEnabled && (
                  <SiteEnrollCta
                    label="سجّل عندنا من الموقع"
                    className="mt-2 h-10 rounded-xl px-4 text-sm font-extrabold flex items-center justify-center gap-1.5 nk-btn-brand hover:shadow-lg transition"
                  />
                )}'''
new_cta = '''                {enrollEnabled && (
                  <div className="mt-2 flex flex-col items-stretch gap-1">
                    <SiteEnrollCta
                      label="اشترك معانا"
                      className="h-10 rounded-xl px-4 text-sm font-extrabold flex items-center justify-center gap-1.5 nk-btn-brand hover:shadow-lg transition"
                    />
                    <a
                      href="/portal"
                      className="text-[11px] font-bold text-muted-foreground hover:text-foreground transition flex items-center justify-center gap-1"
                    >
                      مشترك بالفعل؟ ادخل بورتال الطالب من هنا
                    </a>
                  </div>
                )}'''

# 2) Teachers section subtitle — booking copy for the copy only (main platform keeps original)
old_sub = '''              sub="أساتذة معتمدين في كل المواد — دوس على أي مدرس وتقدر تسجّل معاه على طول"'''
new_sub = '''              sub={enrollEnabled
                ? "أساتذة معتمدين في كل المواد — دوس على أي مدرس تحجز معاه وتسجّل على طول"
                : "أساتذة معتمدين في كل المواد — بمواعيدهم داخل السنتر"}'''

patch(landing, [(old_cta, new_cta, 1), (old_sub, new_sub, 1)])

# 3) Island hint bar — booking wording
old_hint = '''            دوس على أي مدرس عشان تسجّل معاه على طول — وتقدر تختار أكتر من مدرس في الفورم'''
new_hint = '''            دوس على أي مدرس تحجز معاه على طول — وتقدر تختار مدرس أو أكتر في الفورم'''

# 4) Chip aria-label — booking wording
old_aria = '''                    aria-label={`سجّل مع المدرس ${n}`}>'''
new_aria = '''                    aria-label={`احجز مع المدرس ${n}`}>'''

patch(enroll, [(old_hint, new_hint, 1), (old_aria, new_aria, 1)])
print("ALL DONE")
