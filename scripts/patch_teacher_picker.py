#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""إضافة بحث + فلتر مواد لمنتقي المدرسين في center-enroll.tsx"""
import io, sys

PATH = "/home/z/my-project/src/components/nokhba/center-enroll.tsx"
src = io.open(PATH, encoding="utf-8").read()

# 1) إضافة Search لأيقونات lucide
old_imp = 'import { UserPlus, X, Check, Loader2, MousePointerClick, RefreshCcw } from "lucide-react";'
new_imp = 'import { UserPlus, X, Check, Loader2, MousePointerClick, RefreshCcw, Search } from "lucide-react";'
assert old_imp in src, "import line not found"
src = src.replace(old_imp, new_imp, 1)

# 2) استبدال بلوك منتقي المدرسين بالكامل
START = "/* ============================================================\n   منتقي المدرسين"
END = "/* ============================================================\n   فورم التسجيل المشترك"
i = src.index(START)
j = src.index(END)

NEW_BLOCK = '''/* ============================================================
   منتقي المدرسين — بحث سريع + فلتر بالمادة + كروت مريحة
   ------------------------------------------------------------
   - كانت رصّة شيبس صغيرة (زحمة) — دلوقتي:
     1) خانة بحث تكتب فيها اسم المدرس تلاقيه فورًا.
     2) شريط شرائح بالمادة (عربي/رياضة/…) بيصفّي القايمة لمادة واحدة.
     3) كروت مريحة بأفاتار حرف الاسم + علامة اختيار واضحة.
   - في المودال القايمة ليها سكرول داخلي مريح، وفي صفحة /enroll
     بتتعرض كاملة من غير سكرول داخلي (الصفحة نفسها بتسكرول).
============================================================ */
function TeacherPicker({
  teachers,
  picked,
  onToggle,
  onClear,
  cols = 2,
  tall = false,
}: {
  teachers: CenterProfileTeacherGroup[];
  picked: string[];
  onToggle: (n: string) => void;
  onClear: () => void;
  cols?: 2 | 3;
  /** page = صفحة /enroll — القايمة بتتعرض كاملة من غير سكرول داخلي */
  tall?: boolean;
}) {
  const [q, setQ] = useState("");
  const [subj, setSubj] = useState("");

  const query = q.trim().toLowerCase();
  const visible = teachers
    .filter((g) => !subj || g.subject === subj)
    .map((g) => ({
      ...g,
      names: query ? g.names.filter((n) => n.toLowerCase().includes(query)) : g.names,
    }))
    .filter((g) => g.names.length > 0);

  const chipCls = (active: boolean) =>
    `shrink-0 rounded-full px-3 py-1.5 text-[11px] font-extrabold border transition active:scale-[0.97] ${
      active
        ? "border-transparent nk-brand-bg-soft ring-2 ring-[color:var(--c-primary)]/50 text-foreground"
        : "border-border bg-background text-muted-foreground hover:border-[color:var(--c-primary)]/50 hover:text-foreground"
    }`;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-extrabold text-muted-foreground">
          المدرسين <span className="nk-brand-text">({picked.length} مختار)</span> — اختار مدرس أو أكتر *
        </span>
        {picked.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="shrink-0 text-[11px] font-bold text-muted-foreground hover:text-rose-500 transition inline-flex items-center gap-1"
          >
            <RefreshCcw className="w-3 h-3" aria-hidden />
            مسح الاختيار
          </button>
        )}
      </div>

      {/* بحث باسم المدرس */}
      <div className="relative mb-2">
        <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground/60 pointer-events-none" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="دوّر باسم المدرس…"
          aria-label="بحث باسم المدرس"
          className="w-full h-10 rounded-xl border border-input bg-background ps-9 pe-3 text-sm font-bold text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-[color:var(--c-primary)]/40 transition"
        />
      </div>

      {/* فلتر المواد — شرائح أفقية */}
      {teachers.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto nk-scroll pb-1.5 mb-2" role="group" aria-label="فلترة المدرسين بالمادة">
          <button type="button" onClick={() => setSubj("")} aria-pressed={!subj} className={chipCls(!subj)}>
            الكل
          </button>
          {teachers.map((g) => (
            <button
              key={g.subject}
              type="button"
              onClick={() => setSubj(subj === g.subject ? "" : g.subject)}
              aria-pressed={subj === g.subject}
              className={chipCls(subj === g.subject)}
            >
              {g.subject} <span className="opacity-60">({g.names.length})</span>
            </button>
          ))}
        </div>
      )}

      <div
        className={`rounded-2xl border border-border bg-muted/30 p-2.5 sm:p-3 overflow-y-auto nk-scroll space-y-3.5 ${
          tall ? "" : "max-h-[50vh] sm:max-h-[26rem]"
        }`}
      >
        {visible.length === 0 ? (
          <div className="py-10 text-center">
            <Search className="w-7 h-7 mx-auto text-muted-foreground/40 mb-2.5" aria-hidden />
            <p className="text-xs font-bold text-muted-foreground leading-relaxed">
              مفيش نتائج{query ? ` على اسم «${q.trim()}»` : ""} — جرب اسم تاني{" "}
              {subj ? `أو شيل فلتر «${subj}»` : "أو غيّر المادة"}.
            </p>
            {(query || subj) && (
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setSubj("");
                }}
                className="mt-3 h-8 rounded-lg px-3 text-[11px] font-extrabold border border-border bg-background text-foreground hover:border-[color:var(--c-primary)]/50 transition inline-flex items-center gap-1.5"
              >
                <RefreshCcw className="w-3 h-3" aria-hidden />
                إلغاء البحث والفلتر
              </button>
            )}
          </div>
        ) : (
          visible.map((g) => (
            <div key={g.subject}>
              <p className="text-[11px] font-extrabold text-muted-foreground/90 mb-1.5 inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full nk-brand-bg" aria-hidden />
                {g.subject}
                <span className="opacity-60">({g.names.length})</span>
              </p>
              <div className={`grid gap-2 ${cols === 3 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2"}`}>
                {g.names.map((n) => {
                  const active = picked.includes(n);
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onToggle(n)}
                      aria-pressed={active}
                      title={n}
                      className={
                        active
                          ? "flex items-center gap-2 min-w-0 rounded-xl border border-transparent nk-brand-bg-soft ring-2 ring-[color:var(--c-primary)]/60 px-2.5 py-2.5 text-start shadow-sm transition active:scale-[0.98]"
                          : "flex items-center gap-2 min-w-0 rounded-xl border border-border bg-background px-2.5 py-2.5 text-start hover:border-[color:var(--c-primary)]/50 hover:bg-[color:var(--c-primary)]/5 hover:shadow-sm transition active:scale-[0.98]"
                      }
                    >
                      <span
                        aria-hidden
                        className={
                          active
                            ? "w-8 h-8 shrink-0 rounded-lg nk-brand-grad text-white grid place-items-center text-xs font-black"
                            : "w-8 h-8 shrink-0 rounded-lg bg-muted text-muted-foreground grid place-items-center text-xs font-black"
                        }
                      >
                        {n.trim().charAt(0)}
                      </span>
                      <span className="min-w-0 flex-1 text-[13px] font-extrabold text-foreground leading-snug">
                        <span className="block truncate">{n}</span>
                      </span>
                      <span
                        aria-hidden
                        className={
                          active
                            ? "w-5 h-5 shrink-0 rounded-full nk-brand-grad text-white grid place-items-center"
                            : "w-5 h-5 shrink-0 rounded-full border border-dashed border-border grid place-items-center text-transparent"
                        }
                      >
                        <Check className="w-3 h-3" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

'''

src = src[:i] + NEW_BLOCK + src[j:]

# 3) تمرير tall لصفحة /enroll
old_usage = '''      <TeacherPicker
        teachers={teachers}
        picked={picked}
        onToggle={toggleTeacher}
        onClear={() => setPicked([])}
        cols={variant === "page" ? 3 : 2}
      />'''
new_usage = '''      <TeacherPicker
        teachers={teachers}
        picked={picked}
        onToggle={toggleTeacher}
        onClear={() => setPicked([])}
        cols={variant === "page" ? 3 : 2}
        tall={variant === "page"}
      />'''
assert old_usage in src, "TeacherPicker usage not found"
src = src.replace(old_usage, new_usage, 1)

io.open(PATH, "w", encoding="utf-8").write(src)
print("OK — TeacherPicker patched (search + subject filter + taller list)")
