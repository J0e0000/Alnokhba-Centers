import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireCenterUser } from "@/lib/auth";
import { dayNameAR } from "@/lib/normalize";

export const dynamic = "force-dynamic";

const DAY_IDX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function toMin(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** اليوم والساعة الحاليين بتوقيت القاهرة (DST-safe عبر Intl) */
function cairoNow(): { dow: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const hh = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10) % 24;
  const mm = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
  return { dow: DAY_IDX[wd] ?? 0, minutes: hh * 60 + mm };
}

/**
 * GET /api/teachers — تاب «المدرسين»: كارت واحد لكل مدرس فيه:
 * - حصته الجاية (حضرتك جاي إمتى) + عدد الطلاب فيها (عدد الطلاب فيها كذا)
 * - حصص الأسبوع وإجمالي طلابه
 * - مستحقاته (للمدير بس — بيانات مالية حساسة)
 * المدير والاستقبال — بيانات الجدول متاحة لأي موظف سنتر.
 */
export const GET = handler(async () => {
  const user = await requireCenterUser();
  const isManager = user.role === "MANAGER";

  // عدد الطلاب المميز (الطالب في مجموعتين بيتحسب مرة واحدة) — عشان رقم الصفحة
  // يبقى صادق ومتوافق مع «النشط» في الرئيسية بدل مجموع تسجيلات المدرسين (2026-11-30)
  const [teachers, slots, grouped, studentsTaught, teacherUsers] = await Promise.all([
    db.teacher.findMany({ where: { centerId: user.centerId }, orderBy: { name: "asc" } }),
    db.scheduleSlot.findMany({
      where: { centerId: user.centerId, isActive: true },
      include: {
        group: {
          include: {
            subject: true, grade: true,
            _count: { select: { students: true } },
          },
        },
      },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    }),
    isManager
      ? db.teacherSettlement.groupBy({
          by: ["teacherId"],
          _sum: { amount: true },
          where: { centerId: user.centerId },
        })
      : Promise.resolve([] as { teacherId: string; _sum: { amount: number | null } }[]),
    // نفس مصدر رقم «الطلاب» والرئيسية بالظبط: الطالب النشط (واحد كمصدر حقيقة — ملاحظة الإنتاج 2026-11-30)
    db.student.count({ where: { centerId: user.centerId, status: "ACTIVE" } }),
    // §9: أي مدرس له حساب موظف مربوط — زر «عمل حساب» بيظهر بس للي مفيش حساب
    db.user.findMany({ where: { centerId: user.centerId, teacherRefId: { not: null } }, select: { teacherRefId: true } }),
  ]);

  const { dow: todayDow, minutes: nowMin } = cairoNow();

  const rows = teachers.map((t) => {
    const mySlots = slots.filter((s) => s.group?.teacherId === t.id);

    // الحصة الجاية: أقرب slot بالأسبوع (النهاردة لو لسه ماتجتش، وإلا أقرب يوم جاي)
    let next: (typeof mySlots)[number] | null = null;
    let nextOrder = 99;
    let nextIsToday = false;
    for (const s of mySlots) {
      const order = (s.dayOfWeek - todayDow + 7) % 7;
      const isToday = order === 0 && toMin(s.startTime) > nowMin;
      if (isToday) { next = s; nextOrder = 0; nextIsToday = true; break; }
      const weekOrder = order === 0 ? 7 : order; // نفس اليوم بس عدّى وقته = الأسبوع الجاي
      if (weekOrder < nextOrder) { next = s; nextOrder = weekOrder; nextIsToday = false; }
    }

    // المجموعات الفريدة (المدرس ممكن يدرّس نفس المجموعة أكتر من يوم)
    const groupMap = new Map<string, { name: string; students: number; subject: string; grade: string; price: number; gradeId: string }>();
    for (const s of mySlots) {
      if (!s.group || groupMap.has(s.groupId)) continue;
      groupMap.set(s.groupId, {
        name: s.group.name,
        students: s.group._count.students,
        subject: s.group.subject.name,
        grade: s.group.grade.name,
        price: s.group.sessionPrice,
        gradeId: s.group.gradeId,
      });
    }
    const groups = [...groupMap.values()];
    const subjects = [...new Set(groups.map((g) => g.subject))];
    const grades = [...new Set(groups.map((g) => g.grade))];
    const totalStudents = groups.reduce((sum, g) => sum + g.students, 0);
    // بنود المالك 28/12 (بند ١): سطر كارت المدرس «٣ صفوف · سعر من ٨٠ لـ١٥٠ · مواعيد: ...»
    const prices = [...new Set(groups.map((g) => g.price))];
    const schedulesLine = mySlots
      .slice()
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek || toMin(a.startTime) - toMin(b.startTime))
      .map((s) => `${dayNameAR(s.dayOfWeek)} ${s.startTime}-${s.endTime}`)
      .slice(0, 6)
      .join(" · ");

    return {
      id: t.id,
      name: t.name,
      phone: t.phone,
      // كود بورتال المدرس — للمدير بس (بيصرف وأكواد الدخول بيانات حساسة)
      ...(isManager ? { loginCode: t.loginCode } : {}),
      // §9: هل للمدرس حساب موظف مربوط؟
      ...(isManager ? { hasUser: teacherUsers.some((u) => u.teacherRefId === t.id) } : {}),
      isActive: t.isActive,
      subjects,
      grades,
      groups: groups.map((g) => g.name),
      weeklySessions: mySlots.length,
      totalStudents,
      // بنود المالك 28/12 (بند ١): عدد الصفوف الفريدة + نطاق السعر + المواعيد
      gradeRows: grades.length,
      priceMin: prices.length ? Math.min(...prices) : null,
      priceMax: prices.length ? Math.max(...prices) : null,
      schedulesLine: schedulesLine || null,
      next: next && next.group
        ? {
            dayOfWeek: next.dayOfWeek,
            dayName: dayNameAR(next.dayOfWeek),
            isToday: nextIsToday,
            startTime: next.startTime,
            endTime: next.endTime,
            room: next.room || next.group.room || null,
            groupName: next.group.name,
            grade: next.group.grade.name,
            subject: next.group.subject.name,
            students: next.group._count.students,
            inDays: nextOrder,
          }
        : null,
      payable: isManager ? (grouped.find((g) => g.teacherId === t.id)?._sum.amount ?? 0) : undefined,
    };
  });

  // ترتيب: اللي عنده حصة النهاردة الأول، ثم حسب أقرب حصة، ثم الاسم
  rows.sort((a, b) => {
    const ao = a.next ? (a.next.isToday ? 0 : a.next.inDays) : 99;
    const bo = b.next ? (b.next.isToday ? 0 : b.next.inDays) : 99;
    if (ao !== bo) return ao - bo;
    return a.name.localeCompare(b.name, "ar");
  });

  return ok({
    today: dayNameAR(todayDow),
    teachers: rows,
    summary: {
      total: rows.length,
      active: rows.filter((t) => t.isActive).length,
      weeklySessions: rows.reduce((s, t) => s + t.weeklySessions, 0),
      studentsTaught,
      pendingDues: isManager ? rows.reduce((s, t) => s + (t.payable ?? 0), 0) : undefined,
    },
  });
});
