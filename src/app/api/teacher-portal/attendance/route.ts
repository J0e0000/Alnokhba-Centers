import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { ApiError, rateLimit } from "@/lib/auth";
import { todayStr } from "@/lib/normalize";
import { getPortalTeacher } from "@/lib/teacher-auth";
import { hasCapability } from "@/lib/center-capabilities";

export const dynamic = "force-dynamic";

/* ============================================================
   حضور المدرس من بورتفاله — ميزة يتحكم فيها المدير (capability
   teacher_attendance، مطفي افتراضيًا). المدرس بيحضّر طلاب مجموعاته
   هو بس، ومفيش أي تحميل أو تحصيل فلوس من هنا — الفلوس للاستقبال.
   - GET (من غير sessionId): حصص النهاردة للمدرس + الخانات المجدولة
     اللي مفتوحتش لسه (المدرس يقدر يحضّر فيها والمفتوح بيتم تلقائيًا).
   - GET?sessionId=... : كشف الحصة — الطلاب النشطين في المجموعة
     وحالة كل واحد (الغايب = مش محضر — مشتق زي الاستقبال).
   - POST: تسجيل/تعديل حضور طالب واحد (حاضر/متأخر/بعذر/غائب) +
     فتح الحصة تلقائيًا من الخانة لو لسه مفتوحتش — بلا فلوس.
============================================================ */

const MARK_STATUSES = ["PRESENT", "LATE", "EXCUSED", "ABSENT"] as const;
type MarkStatus = (typeof MARK_STATUSES)[number];

async function requireAttendanceCapability(centerId: string): Promise<void> {
  if (!(await hasCapability(centerId, "teacher_attendance"))) {
    throw new ApiError("تسجيل الحضور من بورتال المدرس مقفول من إدارة السنتر.", 403);
  }
}

export const GET = handler(async (req: Request) => {
  const teacher = await getPortalTeacher();
  if (!teacher) return ok({ teacher: null });
  await requireAttendanceCapability(teacher.centerId);

  const today = todayStr();
  const url = new URL(req.url);
  const sessionId = url.searchParams.get("sessionId") ?? "";

  // مجموعات المدرس النشطة
  const groups = await db.group.findMany({
    where: { teacherId: teacher.id, isActive: true, centerId: teacher.centerId },
    select: { id: true, name: true, subject: { select: { name: true } }, room: true },
  });
  const groupIds = groups.map((g) => g.id);
  const groupById = new Map(groups.map((g) => [g.id, g]));

  // كشف حصة محددة
  if (sessionId) {
    rateLimit(`teacher-att-roster:${teacher.id}`, 120, 60_000);
    const session = await db.sessionInstance.findFirst({
      where: { id: sessionId, centerId: teacher.centerId, groupId: { in: groupIds } },
    });
    if (!session) throw new ApiError("الحصة دي مش من حصصك — أو مش موجودة.", 404);
    const group = session.groupId ? groupById.get(session.groupId) : undefined;
    const regs = session.groupId
      ? await db.studentGroup.findMany({
          where: { groupId: session.groupId, status: "ACTIVE", student: { status: "ACTIVE" } },
          include: { student: { select: { id: true, name: true, code: true } } },
          orderBy: { student: { name: "asc" } },
        })
      : [];
    const atts = await db.attendance.findMany({
      where: { sessionId: session.id, studentId: { not: null } },
      // وقت الدخول = لحظة إنشاء سجل الحضور (createdAt) — زي شاشة الاستقبال
      select: { id: true, studentId: true, status: true, createdAt: true, checkoutAt: true },
    });
    const attByStudent = new Map(atts.filter((a) => a.studentId).map((a) => [a.studentId!, a]));
    return ok({
      session: {
        id: session.id, date: session.date, startTime: session.startTime, endTime: session.endTime,
        status: session.status,
        subject: group?.subject.name ?? "", groupName: group?.name ?? "", room: session.room ?? group?.room ?? null,
      },
      roster: regs.map((r) => {
        const a = attByStudent.get(r.student.id);
        return {
          studentId: r.student.id, name: r.student.name, code: r.student.code,
          attId: a?.id ?? null, status: a?.status ?? null,
          // الغايب معندوش وقت دخول — وقت الدخول = لحظة إنشاء سجل الحضور للحيضورين بس
          checkInAt: a && a.status !== "ABSENT" ? a.createdAt.toISOString() : null,
        };
      }),
    });
  }

  // حصص النهاردة + الخانات المجدولة المفتوحة لسه
  rateLimit(`teacher-att-pick:${teacher.id}`, 120, 60_000);
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const sessions = groupIds.length
    ? await db.sessionInstance.findMany({
        where: { centerId: teacher.centerId, date: today, groupId: { in: groupIds } },
        orderBy: { startTime: "asc" },
      })
    : [];
  const slots = groupIds.length
    ? (await db.scheduleSlot.findMany({
        where: { groupId: { in: groupIds }, dayOfWeek: dow, isActive: true },
        orderBy: { startTime: "asc" },
      })).filter((s) => !sessions.some((i) => i.scheduleId === s.id))
    : [];
  return ok({
    today,
    sessions: sessions.map((s) => {
      const g = s.groupId ? groupById.get(s.groupId) : undefined;
      return {
        id: s.id, startTime: s.startTime, endTime: s.endTime, status: s.status,
        subject: g?.subject.name ?? "", groupName: g?.name ?? "", room: s.room ?? g?.room ?? null,
      };
    }),
    slots: slots.map((s) => {
      const g = s.groupId ? groupById.get(s.groupId) : undefined;
      return {
        id: s.id, startTime: s.startTime, endTime: s.endTime,
        subject: g?.subject.name ?? "", groupName: g?.name ?? "", room: s.room ?? g?.room ?? null,
      };
    }),
  });
});

type PostBody = { sessionId?: string; slotId?: string; studentId?: string; status?: string };

export const POST = handler(async (req: Request) => {
  const teacher = await getPortalTeacher();
  if (!teacher) return ok({ teacher: null });
  await requireAttendanceCapability(teacher.centerId);
  rateLimit(`teacher-att-mark:${teacher.id}`, 240, 60_000);

  const body = await readJson<PostBody>(req);
  const studentId = String(body.studentId ?? "");
  const status = String(body.status ?? "") as MarkStatus;
  if (!MARK_STATUSES.includes(status)) throw new ApiError("حالة الحضور مش معروفة.");
  if (!studentId) throw new ApiError("اختار الطالب.");

  const today = todayStr();

  // مجموعات المدرس النشطة — حدود الملكية
  const groupIds = (await db.group.findMany({
    where: { teacherId: teacher.id, isActive: true, centerId: teacher.centerId },
    select: { id: true },
  })).map((g) => g.id);
  if (!groupIds.length) throw new ApiError("مفيش مجموعات شغالة ليك.", 404);

  // الحصة: موجودة + من مجموعات المدرس… أو تُفتح تلقائيًا من خانة جدوله
  let session;
  if (!body.sessionId && body.slotId) {
    const slot = await db.scheduleSlot.findFirst({
      where: { id: String(body.slotId), isActive: true, groupId: { in: groupIds } },
      include: { group: { select: { id: true, room: true, sessionPrice: true, teacherPercent: true } } },
    });
    if (!slot) throw new ApiError("الخانة دي مش من جدولك.", 404);
    const slotDow = new Date(`${today}T12:00:00Z`).getUTCDay();
    if (slot.dayOfWeek !== slotDow) throw new ApiError("الحصة دي مش موعيدها النهاردة.", 400);
    session = await db.sessionInstance.findFirst({ where: { centerId: teacher.centerId, date: today, scheduleId: slot.id } });
    if (!session) {
      // فتح تلقائي بلا فلوس — أول تحضير بيفتح الحصة (زي الاستقبال الذكي، من غير أي تحميل)
      // price/teacherPercent: snapshot من المجموعة لحظة الفتح (نفس سلوك فتح الاستقبال)
      session = await db.sessionInstance.create({
        data: {
          centerId: teacher.centerId, groupId: slot.groupId, scheduleId: slot.id,
          date: today, startTime: slot.startTime, endTime: slot.endTime,
          status: "OPEN", room: slot.room ?? slot.group.room ?? null,
          price: slot.group.sessionPrice, teacherPercent: slot.group.teacherPercent,
        },
      });
    }
  } else {
    session = await db.sessionInstance.findFirst({
      where: { id: String(body.sessionId ?? ""), centerId: teacher.centerId, groupId: { in: groupIds } },
    });
    if (!session) throw new ApiError("الحصة دي مش من حصصك — أو مش موجودة.", 404);
    if (session.status === "CLOSED") throw new ApiError("الحصة دي مقفولة — تسجيل الحضور فيها للاستقبال/المدير.", 400);
    if (session.status === "CANCELLED") throw new ApiError("الحصة دي ملغية.", 400);
  }

  // الطالب لازم يكون نشط في مجموعة الحصة (الزوار للاستقبال بس)
  const reg = await db.studentGroup.findFirst({
    where: { groupId: session.groupId!, studentId, status: "ACTIVE", student: { status: "ACTIVE" } },
    include: { student: { select: { id: true, name: true, code: true } } },
  });
  if (!reg) throw new ApiError("الطالب ده مش مسجل في مجموعة الحصة دي.", 404);

  const now = new Date();
  const existing = await db.attendance.findUnique({
    where: { sessionId_studentId: { sessionId: session.id, studentId } },
    select: { id: true, status: true, createdAt: true },
  });
  const attendance = existing
    ? await db.attendance.update({
        where: { id: existing.id },
        data: {
          status,
          // الرجوع لحاضر من غايب/بعذر بيسجل وقت دخول فعلي جديد — والتسجيل ببصمة المدرس
          ...(status !== "ABSENT" && existing.status === "ABSENT" ? { createdAt: now } : {}),
          recordedBy: teacher.id, method: "MANUAL",
        },
        select: { id: true, status: true, createdAt: true },
      })
    : await db.attendance.create({
        data: {
          centerId: teacher.centerId, sessionId: session.id, studentId,
          status, // وقت الدخول = createdAt (افتراضي now)
          recordedBy: teacher.id, method: "MANUAL",
          studentName: reg.student.name, studentCode: reg.student.code,
        },
        select: { id: true, status: true, createdAt: true },
      });

  // presentCount للعرض — إعادة عدّ بسيطة محصورة بالحصة
  const present = await db.attendance.count({ where: { sessionId: session.id, status: { in: ["PRESENT", "LATE"] } } });
  await db.sessionInstance.update({ where: { id: session.id }, data: { presentCount: present } });

  return ok({
    ok: true,
    sessionId: session.id,
    student: { id: reg.student.id, name: reg.student.name },
    attendance: { id: attendance.id, status: attendance.status, checkInAt: attendance.createdAt.toISOString() ?? null },
  });
});
