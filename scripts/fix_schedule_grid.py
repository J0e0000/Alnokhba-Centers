#!/usr/bin/env python3
"""إصلاح شكاوى الجدول (المالك 2026-11-05):
1) شيل خط الساعة الحالية الأحمر (bg-rose-400) — كان بيبان «خط أحمر غريب».
2) نص الحصة بقى في منتصف الخلية عموديًا (flex flex-col justify-center).
3) أوقات مضغوطة (formatTimeRange12) بدل «4:30 م-5:30 م» المتبعثرة.
4) سطر الصف/المدرس بيختفي تلقائيًا في الحصص الضيقة (container query @min-[92px]).
5) header أول بلوك first:border-s-0 عشان محاذاة الحدود مع الصفوف.
كل استبدال لازم يتحقق مرة واحدة بالظبط — أي فشل يوقف السكريبت."""
import sys

def patch(path, pairs):
    s = open(path, encoding="utf-8").read()
    for old, new in pairs:
        n = s.count(old)
        if n != 1:
            print(f"✗ {path}: anchor ظهر {n} مرة (المطلوب 1):\n---\n{old[:120]}\n---")
            sys.exit(1)
        s = s.replace(old, new)
    open(path, "w", encoding="utf-8").write(s)
    print(f"✓ {path}: {len(pairs)} تعديل")

# ============ 1) normalize.ts — formatTimeRange12 ============
p1 = open("src/lib/normalize.ts", encoding="utf-8").read()
anchor = 'export function formatDateAR(dateStr: string): string {'
new_fn = '''/** نطاق وقت مضغوط: «8:00-10:00 ص» لو نفس الفترة، أو «11:00 ص-1:00 م» لو مختلفة.
    بيقلل التبعثر البصري في الشبكات والقايم، وبيمنع كسر الـ bidi وسط السلسلة. */
export function formatTimeRange12(a: string, b: string): string {
  const ta = formatTime12(a);
  const tb = formatTime12(b);
  if (!/[صم]$/.test(ta) || !/[صم]$/.test(tb)) return `${a}-${b}`;
  const sa = ta.slice(-1), sb = tb.slice(-1);
  if (sa === sb) return `${ta.slice(0, -2)}-${tb.slice(0, -2)} ${sb}`;
  return `${ta.slice(0, -2)} ${sa}-${tb.slice(0, -2)} ${sb}`;
}

'''
assert p1.count(anchor) == 1, "normalize anchor"
p1 = p1.replace(anchor, new_fn + anchor)
open("src/lib/normalize.ts", "w", encoding="utf-8").write(p1)
print("✓ normalize.ts: formatTimeRange12")

# ============ 2) lib.ts — إعادة تصدير ============
patch("src/components/nokhba/lib.ts", [
    ('import { normalizeDigits, extractStudentQrToken, formatEGP, formatTime12, formatDateAR, dayNameAR, todayStr } from "@/lib/normalize";',
     'import { normalizeDigits, extractStudentQrToken, formatEGP, formatTime12, formatTimeRange12, formatDateAR, dayNameAR, todayStr } from "@/lib/normalize";'),
    ('export { normalizeDigits, extractStudentQrToken, formatEGP, formatTime12, formatDateAR, dayNameAR, todayStr };',
     'export { normalizeDigits, extractStudentQrToken, formatEGP, formatTime12, formatTimeRange12, formatDateAR, dayNameAR, todayStr };'),
])

# ============ 3) schedule.tsx ============
patch("src/components/nokhba/schedule.tsx", [
    # (أ) شيل nowMinCairo (بقيت مستخدمة للخط الأحمر بس)
    ('''function nowMinCairo(): number {
  const hm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date());
  return toMin(hm);
}
''', ''),
    # (ب) الهيدر: نطاق مضغوط + first:border-s-0 عشان الحدود تظبط مع الصفوف
    ('''                        <div key={i} className="px-2 py-2.5 text-center text-[11px] font-extrabold text-muted-foreground border-s border-border/60 nk-num"
                          title={`بلوك ${i + 1} من 7`}>
                          {formatTime12(b.start)}<span className="mx-0.5">-</span>{formatTime12(b.end)}
                        </div>''',
     '''                        <div key={i} className="px-2 py-2.5 text-center text-[11px] font-extrabold text-muted-foreground border-s border-border/60 first:border-s-0 nk-num"
                          title={`بلوك ${i + 1} من 7`}>
                          {formatTimeRange12(b.start, b.end)}
                        </div>'''),
    # (ج) شيل showNow/nowFrac
    ('''                    const display = name || "بدون قاعة";
                    const showNow = day === cairoNow.dow;
                    const nowFrac = ((nowMinCairo() - DAY_START_MIN) / DAY_SPAN_MIN) * 100;
''',
     '''                    const display = name || "بدون قاعة";
'''),
    # (د) شيل الخط الأحمر نهائيًا
    ('''                          {/* خط الساعة الحالية */}
                          {showNow && nowFrac >= 0 && nowFrac <= 100 && (
                            <div className="absolute top-0 bottom-0 z-10 pointer-events-none w-0.5 bg-rose-400/70" style={{ insetInlineStart: `${nowFrac}%` }} aria-hidden="true">
                              <span className="absolute -top-0.5 w-2 h-2 rounded-full bg-rose-400" style={{ insetInlineStart: -3 }} />
                            </div>
                          )}
''', ''),
    # (هـ) كارت الحصة: منتصف عمودي + @container + زوايا أنضف
    ('''        "absolute z-10 rounded-xl border-2 px-2 py-1 text-start overflow-hidden transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-grab active:cursor-grabbing",''',
     '''        "@container absolute z-10 rounded-lg border-2 px-2 py-1 flex flex-col justify-center text-start overflow-hidden transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-grab active:cursor-grabbing",'''),
    # (و) سطر الصف/المجموعة/المدرس: يختفي في الحصص الضيقة بدل ما يطلع مقطع مبعثر
    ('''      <span className="block text-[10px] font-bold text-muted-foreground truncate">
        {[slot.grade, slot.groupName].filter((x) => x && x.trim() && x.trim() !== "—").join(" · ")}
        {slot.teacher ? ` · ${slot.teacher}` : ""}
      </span>''',
     '''      <span className="hidden @min-[92px]:block text-[10px] font-bold text-muted-foreground truncate">
        {[slot.grade, slot.groupName].filter((x) => x && x.trim() && x.trim() !== "—").join(" · ")}
        {slot.teacher ? ` · ${slot.teacher}` : ""}
      </span>'''),
    # (ز) سطر الوقت: نطاق مضغوط + شيل رمز التحذير المكرر (الأيقونة والعنوان بيغطوه)
    ('''      <span className="block text-[9.5px] font-extrabold text-muted-foreground/80 truncate nk-num">
        {formatTime12(slot.startTime)}-{formatTime12(slot.endTime)}
        {blocked.length > 0 && <span className="text-amber-700 dark:text-amber-300"> · ⚠ تعارض</span>}
      </span>''',
     '''      <span className="block text-[9.5px] font-extrabold text-muted-foreground/80 truncate nk-num">
        {formatTimeRange12(slot.startTime, slot.endTime)}
        {blocked.length > 0 && <span className="text-amber-700 dark:text-amber-300"> · تعارض</span>}
      </span>'''),
    # (ح) موبايل: نطاق مضغوط
    ('''                                  {formatTime12(s.startTime)}-{formatTime12(s.endTime)}''',
     '''                                  {formatTimeRange12(s.startTime, s.endTime)}'''),
    # (ط) خارج الشبكة: نطاق مضغوط
    ('''                        {s.subject}، {s.groupName} ({formatTime12(s.startTime)}-{formatTime12(s.endTime)})''',
     '''                        {s.subject}، {s.groupName} ({formatTimeRange12(s.startTime, s.endTime)})'''),
    # (ي) أسبوع المورد: نطاق مضغوط
    ('''                        <span className="nk-num text-xs font-extrabold shrink-0 w-[110px]">{formatTime12(s.startTime)}-{formatTime12(s.endTime)}</span>''',
     '''                        <span className="nk-num text-xs font-extrabold shrink-0 w-[110px]">{formatTimeRange12(s.startTime, s.endTime)}</span>'''),
])

# ============ 4) whats-new.ts — إدخال التحديث (الأحدث فوق) ============
patch("src/config/whats-new.ts", [
    ('export const WHATS_NEW: WhatsNewEntry[] = [\n  {',
     '''export const WHATS_NEW: WhatsNewEntry[] = [
  {
    id: "2026-11-05-sched",
    date: "2026-11-05",
    emoji: "🗂️",
    title: "تحديث: شبكة الجدول بقت أنضف وأوضح",
    items: [
      "🧹 شيلنا الخط الأحمر اللي كان باين وسط الجدول — كان مؤشر «الوقت دلوقتي» بس كان ملبك أكتر منه مفيد",
      "🎯 نص الحصة بقى واقف في منتصف الخلية بالظبط (كان متكوم لفوق وفيه مساحة فاضية تحت)",
      "⏱️ الأوقات بقت مختصرة أوضح: «4:30-5:30 م» بدل تكرار ص/م، وفي الحصص الضيقة التفاصيل الزيادة بتختفي تلقائيًا بدل ما تطلع مقطعة",
    ],
  },
  {'''),
])

print("ALL PATCHES DONE ✓")
