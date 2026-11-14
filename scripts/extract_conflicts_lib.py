# استخراج منطق التعارض من /api/schedule/route.ts إلى src/lib/schedule-conflicts.ts
# كل علامة لازم تتكرر مرة واحدة بالظبط — لو لأ السكريبت بيخرج من غير تعديل.
import re, sys

P = "src/app/api/schedule/route.ts"
src = open(P, encoding="utf-8").read()

def cut(src, start_anchor, end_anchor):
    i = src.find(start_anchor)
    j = src.find(end_anchor, i)
    if i < 0 or j < 0:
        sys.exit(f"ANCHOR NOT FOUND: {start_anchor[:40]}... / {end_anchor[:40]}...")
    return src[:i] + src[j + len(end_anchor):]

# 1) حذف الكتلة من type SlotConflict = {...} إلى نهاية splitBlocking (قبل resolveGroup)
start = src.find("type SlotConflict = {")
end_txt = "async function resolveGroup("
end_idx = src.find(end_txt)
if start < 0 or end_idx < 0 or end_idx < start:
    sys.exit("BLOCK ANCHORS NOT FOUND")
src = src[:start] + src[end_idx:]

# 2) تحديث imports: إضافة استيراد المكتبة المشتركة
old_imp = 'import { notifyGroupStudents } from "@/lib/notify";'
assert src.count(old_imp) == 1, "notify import anchor"
src = src.replace(old_imp, old_imp + '\nimport { conflictsForSlot, loadDaySlots, splitBlocking, type SlotConflict } from "@/lib/schedule-conflicts";')

# 3) ملاحظة في هيدر الملف إن القواعد مشتركة
old_c = "// - قفل التزامن: PATCH لازم يبعت updatedAt اللي شافه — لو اتغير قبله → 409 stale."
assert src.count(old_c) == 1, "header anchor"
src = src.replace(old_c, old_c + "\n// - قواعد التعارض نفسها في src/lib/schedule-conflicts.ts (مشتركة مع اعتماد طلبات المدرسين).")

open(P, "w", encoding="utf-8").write(src)
print("PATCHED:", P)
print("remaining local defs:", len(re.findall(r"function conflictsForSlot|function splitBlocking|function loadDaySlots|type DaySlotRow", src)))
