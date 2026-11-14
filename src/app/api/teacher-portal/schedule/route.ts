import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { rateLimit } from "@/lib/auth";
import { todayStr, dayNameAR } from "@/lib/normalize";
import { clientIpOf } from "@/lib/req-origin";
import { getPortalTeacher } from "@/lib/teacher-auth";
import { getCenterSlotsIndex } from "@/lib/schedule-cache";

export const dynamic = "force-dynamic";

// ============================= GET — جدولي الأسبوعي (مع عدد الطلاب لكل حصة) =============================

export const GET = handler(async (req: Request) => {
  const teacher = await getPortalTeacher();
  if (!teacher) return ok({ teacher: null });

  // حماية ذروة التسجيل — 120 قراءة/دقيقة لكل مدرس
  rateLimit(`teacher-portal-schedule:${teacher.id}:${clientIpOf(req)}`, 120, 60_000);

  const groups = await db.group.findMany({
    where: { teacherId: teacher.id, isActive: true },
    include: { subject: true, grade: true },
  });
  const groupIds = groups.map((g) => g.id);

  // السلوتات من كاش السنتر المشترك — فلترة مجموعات المدرس في الذاكرة
  const slots = groupIds.length
    ? (await getCenterSlotsIndex(teacher.centerId)).slots.filter((s) => groupIds.includes(s.groupId))
    : [];

  // عدد الطلاب النشطين في كل مجموعة — «حضرتك جاي إمتى وعدد الطلاب فيها كذا»
  const counts = groupIds.length
    ? await db.studentGroup.groupBy({
        by: ["groupId"],
        where: { groupId: { in: groupIds }, status: "ACTIVE" },
        _count: true,
      })
    : [];
  const studentsByGroup = new Map(counts.map((c) => [c.groupId, c._count]));

  const today = todayStr();
  const todayDow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const nowHM = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());

  const week = Array.from({ length: 7 }, (_, i) => {
    const dow = i % 7; // 0=الأحد
    const daySlots = slots.filter((s) => s.dayOfWeek === dow);
    return {
      dow,
      dayName: dayNameAR(dow),
      isToday: dow === todayDow,
      lessons: daySlots.map((s) => ({
        subject: s.subject,
        groupName: s.groupName,
        gradeName: s.gradeName,
        room: s.room ?? s.groupRoom,
        startTime: s.startTime,
        endTime: s.endTime,
        isPast: dow === todayDow && s.endTime < nowHM,
        isNow: dow === todayDow && s.startTime <= nowHM && s.endTime > nowHM,
        students: studentsByGroup.get(s.groupId) ?? 0,
      })),
    };
  });

  return ok({
    teacher: { name: teacher.name, center: teacher.center },
    today,
    week,
    subjects: groups.map((g) => g.subject.name),
    empty: slots.length === 0,
  });
});
