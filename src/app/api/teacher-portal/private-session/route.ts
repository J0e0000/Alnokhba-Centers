import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { ApiError } from "@/lib/auth";
import { getPortalTeacher } from "@/lib/teacher-auth";
import { logAudit, AUDIT } from "@/lib/audit";

export const dynamic = "force-dynamic";

/* ============================================================
   الجلسات الخاصة من بورتال المدرس — تسجيل عدد الحضور الكلي فقط
   ------------------------------------------------------------
   المواصفة صريحة: المدرس بيوصّل للجلسة الشغالة بتاعته ويسجل
   **عدد الحضور الكلي** — ممنوع تسجيل طلاب فرديين ومفيش أي
   أسماء/أكواد/تليفونات بترجع للبورتال هنا (Privacy by design:
   الـselect نفسه مبيجيبش غير معرّفات الحالة والأوقات).
============================================================ */

/** GET — الجلسات الشغالة/اليوم للمدرس الحالي (بدون أي PII طلاب) */
export const GET = handler(async () => {
  const teacher = await getPortalTeacher();
  if (!teacher) throw new ApiError("غير مسجل دخول.", 401);

  const sessions = await db.privateSession.findMany({
    where: { centerId: teacher.centerId, teacherId: teacher.id, status: "ACTIVE" },
    orderBy: { startTime: "asc" },
    select: {
      id: true, date: true, startTime: true, endTime: true,
      room: true, attendanceCount: true, countUpdatedAt: true, notes: true,
    },
  });

  return ok({
    sessions: sessions.map((s) => ({
      id: s.id,
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime,
      room: s.room,
      attendanceCount: s.attendanceCount,
      countUpdatedAt: s.countUpdatedAt,
      notes: s.notes,
    })),
  });
});

type Body = { sessionId?: string; attendanceCount?: number };

/** PATCH — تسجيل/تحديث عدد الحضور الكلي (الجلسة الشغالة بتاعته هو بس) */
export const PATCH = handler(async (req: Request) => {
  const teacher = await getPortalTeacher();
  if (!teacher) throw new ApiError("غير مسجل دخول.", 401);

  const body = await readJson<Body>(req);
  const count = Math.floor(Number(body.attendanceCount));
  if (!Number.isFinite(count) || count < 0 || count > 500) {
    throw new ApiError("اكتب عدد الحضور — رقم من 0 لـ 500.", 422);
  }

  const session = await db.privateSession.findFirst({
    where: {
      id: String(body.sessionId ?? ""),
      centerId: teacher.centerId,
      teacherId: teacher.id,
      status: "ACTIVE",
    },
    select: { id: true, attendanceCount: true, room: true, date: true },
  });
  if (!session) throw new ApiError("مفيش جلسة شغالة ليك بالشكل ده.", 404);

  await db.privateSession.update({
    where: { id: session.id },
    data: { attendanceCount: count, countUpdatedAt: new Date(), countUpdatedByName: teacher.name },
  });

  await logAudit({
    user: { id: teacher.id, name: `مدرس: ${teacher.name}`, centerId: teacher.centerId },
    action: AUDIT.PRIVATE_SESSION_COUNT_SET,
    entity: "PRIVATE_SESSION",
    entityId: session.id,
    before: { count: session.attendanceCount },
    after: { count, room: session.room, date: session.date },
  });

  return ok({ ok: true, attendanceCount: count });
});
