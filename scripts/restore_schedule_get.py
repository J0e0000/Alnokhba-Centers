# إعادة GET handler لـ /api/schedule/route.ts (اتحذف بالغلط مع استخراج منطق التعارض)
P = "src/app/api/schedule/route.ts"
src = open(P, encoding="utf-8").read()

# 1) استيراد overlaps
old = 'import { conflictsForSlot, loadDaySlots, splitBlocking, type SlotConflict } from "@/lib/schedule-conflicts";'
if src.count(old) == 1:
    src = src.replace(old, 'import { conflictsForSlot, loadDaySlots, overlaps, splitBlocking, type SlotConflict } from "@/lib/schedule-conflicts";')
assert src.count('overlaps, splitBlocking') == 1, "import overlaps"

# 2) GET كامل — نسخة مطابقة للأصل + expectedCount الجديد + note للقاعات
GET_CODE = '''/** GET /api/schedule — weekly schedule grouped by day */
export const GET = handler(async () => {
  const user = await requireCenterUser();

  const [slots, groups, rooms] = await Promise.all([
    db.scheduleSlot.findMany({
      where: { centerId: user.centerId, isActive: true },
      include: {
        group: {
          include: {
            subject: true, grade: true, teacher: true,
            _count: { select: { students: true } },
          },
        },
      },
      orderBy: { startTime: "asc" },
    }),
    db.group.findMany({
      where: { centerId: user.centerId, isActive: true },
      include: { subject: true, grade: true, teacher: true },
      orderBy: { createdAt: "asc" },
    }),
    db.room.findMany({
      where: { centerId: user.centerId, isActive: true },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
  ]);

  const days = DAY_ORDER.map((dow) => ({
    dayOfWeek: dow,
    slots: slots
      .filter((s) => s.dayOfWeek === dow)
      .map((s) => ({
        id: s.id, dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, room: s.room,
        groupId: s.groupId, groupName: s.group.name,
        subject: s.group.subject.name, grade: s.group.grade.name,
        teacher: s.group.teacher?.name ?? "—", teacherId: s.group.teacherId,
        price: s.group.sessionPrice, teacherPercent: s.group.teacherPercent,
        students: s.group._count.students,
        // العدد المتوقع لهذه الحصة (طلب COUNT_CHANGE المعتمد) — null = عدد المسجلين
        expectedCount: s.expectedCount,
        // للعرض الشبكي + قفل التزامن
        updatedAt: s.updatedAt.toISOString(),
        lastOverrideAt: s.lastOverrideAt ? s.lastOverrideAt.toISOString() : null,
      })),
  }));

  // ===== تنبيهات الجدول الذكية (spec §12) — كشف مشكلة قبل ما تحصل =====
  const conflicts: { type: string; label: string; detail: string }[] = [];
  // 1) تعارض مدرس/قاعة داخل نفس اليوم (من تعديلات قديمة أو سلوتات متعدلة)
  for (const dow of DAY_ORDER) {
    const daySlots = slots.filter((s) => s.dayOfWeek === dow);
    for (let i = 0; i < daySlots.length; i++) {
      for (let j = i + 1; j < daySlots.length; j++) {
        const a = daySlots[i], b = daySlots[j];
        if (!overlaps(a.startTime, a.endTime, b.startTime, b.endTime)) continue;
        if (a.group.teacherId && a.group.teacherId === b.group.teacherId) {
          conflicts.push({
            type: "TEACHER",
            label: `تعارض مدرس — ${a.group.teacher?.name ?? "—"}`,
            detail: `يوم ${dayNameAR(dow)}: ${a.group.subject.name} (${a.startTime}) متقاطعة مع ${b.group.subject.name} (${b.startTime})`,
          });
        }
        if (a.room && a.room === b.room) {
          conflicts.push({
            type: "ROOM",
            label: `تعارض قاعة — ${a.room}`,
            detail: `يوم ${dayNameAR(dow)}: ${a.group.subject.name} (${a.startTime}) مع ${b.group.subject.name} (${b.startTime})`,
          });
        }
      }
    }
  }
  // 2) مجموعة جدولها شغال ومفيش حصة اتولدت ليها آخر 10 أيام
  // PERF: كانت N+1 (count لكل مجموعة — حتى 40 استعلام متسلسل = ثواني) →
  // استعلام groupBy واحد بفهرس (groupId, date) — جولة DB واحدة بدل 40.
  const today = todayStr();
  const since10 = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
  const activeGroupIds = [...new Set(slots.map((s) => s.groupId))].slice(0, 40);
  const sessionCounts = activeGroupIds.length
    ? await db.sessionInstance.groupBy({
        by: ["groupId"],
        _count: { _all: true },
        where: { centerId: user.centerId, groupId: { in: activeGroupIds }, date: { gte: since10 } },
      })
    : [];
  const counted = new Map(sessionCounts.map((g) => [g.groupId, g._count._all]));
  for (const gid of activeGroupIds) {
    const g = groups.find((x) => x.id === gid);
    if (!g) continue;
    if ((counted.get(gid) ?? 0) === 0) {
      conflicts.push({
        type: "GAP",
        label: `مجموعة ${g.subject.name} — ${g.name} واقفة`,
        detail: "عليها جدول ومفيش أي حصة اتولدت آخر 10 أيام — راجع المواعيد أو فعّل توليد الحصص",
      });
      if (conflicts.length >= 8) break;
    }
  }
  // 3) حصص مفتوحة متسابة من أيام فاتت
  const openOld = await db.sessionInstance.count({ where: { centerId: user.centerId, status: "OPEN", date: { lt: today } } });
  if (openOld > 0) {
    conflicts.push({
      type: "UNCLOSED",
      label: `${openOld} حصة فاتت ومتقفلتش`,
      detail: "اقفلها بعد مراجعة الحضور — الحسابات بتتثبت بالقفل",
    });
  }

  return ok({
    days, conflicts, rooms: rooms.map((r) => ({ id: r.id, name: r.name, capacity: r.capacity, note: r.note })),
    groups: groups.map((g) => ({
    id: g.id, name: g.name, subject: g.subject.name, subjectId: g.subjectId,
    grade: g.grade.name, gradeId: g.gradeId,
    teacher: g.teacher?.name ?? null, teacherId: g.teacherId,
    price: g.sessionPrice, teacherPercent: g.teacherPercent, room: g.room,
  })) });
});

'''

anchor = "async function resolveGroup(centerId: string, groupId?: string) {"
assert src.count(anchor) == 1, "resolveGroup anchor"
src = src.replace(anchor, GET_CODE + anchor)
open(P, "w", encoding="utf-8").write(src)
print("RESTORED GET — handlers:", [l.strip()[:30] for l in src.splitlines() if "export const" in l])
