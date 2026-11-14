import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireUser, ApiError } from "@/lib/auth";

export const dynamic = "force-dynamic";

/* ============================================================
   جدول المدرسين — عرض أسبوعي لاستقبال/مدير + «جدولي» للمدرس
   ------------------------------------------------------------
   - GET → قائمة المدرسين العاملين (للفلتر) مع موادهم وصفوفهم.
   - GET?teacherId=X → الحصص الأسبوعية المتكررة لمدرس واحد مع كل
     التفاصيل (يوم/وقت/صف/مجموعة/قاعة/عدد متوقع/سعة القاعة).
   - GET?teacherId=X&day=D → إشغال القاعات في يوم محدد (من الجدول الفعلي).
   - المدرس: جدوله هو بس (هويته من الجلسة، مش من الرابط).
   - الاستقبال/المدير: أي مدرس في سنترهم.
============================================================ */

export const GET = handler(async (req: Request) => {
  const user = await requireUser();
  if (!user.centerId) throw new ApiError("الحساب ده مش مرتبط بسنتر.", 403);
  const centerId = user.centerId;
  const url = new URL(req.url);
  const teacherId = url.searchParams.get("teacherId") ?? "";
  const dayParam = url.searchParams.get("day");

  // قائمة المدرسين للفلتر (كل الأدوار المرخصة ليها تشوف الجداول)
  if (!teacherId) {
    const teachers = await db.teacher.findMany({
      where: { centerId, isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true, name: true, phone: true,
        groups: { where: { isActive: true }, select: { subject: { select: { name: true } }, grade: { select: { name: true } } } },
      },
    });
    return ok({
      teachers: teachers.map((t) => ({
        id: t.id, name: t.name, phone: t.phone,
        subjects: [...new Set(t.groups.map((g) => g.subject.name))],
        grades: [...new Set(t.groups.map((g) => g.grade.name))],
      })),
    });
  }

  // المدرس: نفسه بس — من الجلسة مش من الرابط (IDOR محجوب)
  let targetTeacherId = teacherId;
  if (user.role === "TEACHER") {
    if (!user.teacherRefId) throw new ApiError("حسابك مش مربوط بكيان مدرس في الجدول.", 403);
    targetTeacherId = user.teacherRefId;
  }

  const teacher = await db.teacher.findFirst({ where: { id: targetTeacherId, centerId }, select: { id: true, name: true, phone: true } });
  if (!teacher) throw new ApiError("المدرس مش موجود في السنتر.", 404);

  const slots = await db.scheduleSlot.findMany({
    where: { centerId, isActive: true, group: { teacherId: targetTeacherId, isActive: true } },
    include: {
      group: {
        include: {
          subject: { select: { name: true } }, grade: { select: { name: true } },
          teacher: { select: { name: true } }, _count: { select: { students: true } },
        },
      },
    },
    orderBy: { startTime: "asc" },
  });

  const rooms = await db.room.findMany({ where: { centerId, isActive: true } });
  const roomMap = new Map(rooms.map((r) => [r.name, { capacity: r.capacity, note: r.note }]));

  // إشغال القاعات في يوم معين (من الجدول الفعلي — مش بيانات وهمية)
  if (dayParam !== null) {
    const day = Number(dayParam);
    if (!Number.isInteger(day) || day < 0 || day > 6) throw new ApiError("اليوم مش صحيح.");
    const allDaySlots = await db.scheduleSlot.findMany({
      where: { centerId, isActive: true, dayOfWeek: day },
      include: { group: { include: { subject: { select: { name: true } }, teacher: { select: { name: true } }, _count: { select: { students: true } } } } },
      orderBy: { startTime: "asc" },
    });
    // لكل قاعة: الحصص المحجوزة فيها في اليوم ده بالترتيب
    const busy = rooms.map((r) => ({
      roomId: r.id, room: r.name, capacity: r.capacity, note: r.note,
      bookings: allDaySlots
        .filter((s) => s.room === r.name)
        .map((s) => ({
          id: s.id, startTime: s.startTime, endTime: s.endTime,
          subject: s.group.subject.name, groupName: s.group.name,
          teacherName: s.group.teacher?.name ?? null,
          expectedStudents: s.expectedCount ?? s.group._count.students,
          overCapacity: r.capacity != null && (s.expectedCount ?? s.group._count.students) > r.capacity,
        })),
    }));
    const unassigned = allDaySlots.filter((s) => !s.room).map((s) => ({
      id: s.id, startTime: s.startTime, endTime: s.endTime,
      subject: s.group.subject.name, groupName: s.group.name,
      teacherName: s.group.teacher?.name ?? null,
    }));
    return ok({ day, roomAvailability: busy, withoutRoom: unassigned });
  }

  return ok({
    teacher: { id: teacher.id, name: teacher.name, phone: teacher.phone },
    days: [6, 0, 1, 2, 3, 4, 5].map((dow) => ({
      dayOfWeek: dow,
      slots: slots.filter((s) => s.dayOfWeek === dow).map((s) => {
        const capacity = s.room ? roomMap.get(s.room)?.capacity ?? null : null;
        const expected = s.expectedCount ?? s.group._count.students;
        return {
          id: s.id, startTime: s.startTime, endTime: s.endTime, room: s.room,
          roomCapacity: capacity, roomNote: s.room ? roomMap.get(s.room)?.note ?? null : null,
          groupId: s.groupId, groupName: s.group.name,
          subject: s.group.subject.name, grade: s.group.grade.name,
          teacherName: s.group.teacher?.name ?? null,
          enrolled: s.group._count.students,
          expectedStudents: expected,
          overCapacity: capacity != null && expected > capacity,
          updatedAt: s.updatedAt.toISOString(),
        };
      }),
    })),
  });
});
