import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { logAudit, AUDIT } from "@/lib/audit";
import { todayStr, cleanRaw } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/* ============================================================
   الجلسات الخاصة (قاعات مستأجرة) — الكاشير يفتح/يقفل، والمدرس يسجل
   عدد الحضور الكلي فقط من بورتاله (/api/teacher-portal/private-session).
   ------------------------------------------------------------
   قواعد المواصفة:
   - ممنوع تسجيل طلاب فرديين: مفيش أسماء/أكواد/تليفونات هنا خلاص —
     الرقم الوحيد المسجل attendanceCount، والسجل بره نظام الحضور
     الفردي تمامًا (مفيش Attendance ولاcharge على طلاب).
   - الفتح والقفل للكاشير (START_SESSION/END_SESSION) أو المدير،
     والإلغاء بصلاحية CANCEL_SESSION.
   - كل عملية بتسجل في AuditLog: فاتح/قافل/الغاء + الطالب 0 (مفيش PII).
============================================================ */

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/private-sessions?date=YYYY-MM-DD&days=7 — قايمة الجلسات + قوائم الفتح */
export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  const url = new URL(req.url);
  const date = url.searchParams.get("date") || todayStr();
  const days = Math.min(Math.max(Number(url.searchParams.get("days") ?? "7") || 7, 1), 31);

  const sessions = await db.privateSession.findMany({
    where: { centerId: user.centerId, date: { gte: date } },
    orderBy: [{ date: "desc" }, { startTime: "desc" }],
    take: 60,
  });

  const [teachers, rooms] = await Promise.all([
    db.teacher.findMany({
      where: { centerId: user.centerId, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.room.findMany({
      where: { centerId: user.centerId },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  return ok({
    sessions: sessions.map((s) => ({
      id: s.id,
      teacherName: s.teacherName,
      room: s.room,
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime,
      status: s.status,
      attendanceCount: s.attendanceCount,
      countUpdatedAt: s.countUpdatedAt,
      openedByName: s.openedByName,
      closedByName: s.closedByName,
      notes: s.notes,
    })),
    teachers,
    rooms,
    date,
    days,
  });
});

type OpenBody = {
  teacherId?: string;
  roomId?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  notes?: string;
};

/** POST — فتح جلسة خاصة (كاشير بصلاحية START_SESSION أو مدير) */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (user.role === "TEACHER") throw new ApiError("فتح الجلسات الخاصة من الإدارة — مش من بورتال المدرس.", 403);
  if (!hasPermission(user, "START_SESSION")) {
    throw new ApiError("مفيش عندك صلاحية فتح الحصص — كلّم المدير.", 403);
  }

  const body = await readJson<OpenBody>(req);
  const date = String(body.date ?? todayStr());
  if (!DATE_RE.test(date)) throw new ApiError("التاريخ مش مظبوط (YYYY-MM-DD).", 422);
  const startTime = cleanRaw(String(body.startTime ?? ""));
  if (!TIME_RE.test(startTime)) throw new ApiError("اختار وقت البداية.", 422);
  const endTime = String(body.endTime ?? "").trim();
  if (endTime && !TIME_RE.test(endTime)) throw new ApiError("وقت النهاية مش مظبوط.", 422);
  if (endTime && endTime <= startTime) throw new ApiError("وقت النهاية لازم يكون بعد وقت البداية.", 422);

  const teacher = await db.teacher.findFirst({
    where: { id: String(body.teacherId ?? ""), centerId: user.centerId, isActive: true },
    select: { id: true, name: true },
  });
  if (!teacher) throw new ApiError("اختار المدرس من قايمة مدرسين السنتر.", 422);

  let roomId: string | null = null;
  let roomName: string | null = null;
  if (String(body.roomId ?? "").trim()) {
    const room = await db.room.findFirst({
      where: { id: String(body.roomId), centerId: user.centerId },
      select: { id: true, name: true },
    });
    if (!room) throw new ApiError("القاعة دي مش من قاعات السنتر.", 422);
    roomId = room.id;
    roomName = room.name;
  }

  const session = await db.privateSession.create({
    data: {
      centerId: user.centerId,
      teacherId: teacher.id,
      teacherName: teacher.name,
      roomId,
      room: roomName,
      date,
      startTime,
      endTime: endTime || null,
      notes: String(body.notes ?? "").trim().slice(0, 300) || null,
      openedById: user.id,
      openedByName: user.name,
    },
    select: { id: true },
  });

  await logAudit({
    user,
    action: AUDIT.PRIVATE_SESSION_OPENED,
    entity: "PRIVATE_SESSION",
    entityId: session.id,
    after: { teacher: teacher.name, room: roomName, date, startTime, endTime: endTime || null },
  });

  return ok({ ok: true, id: session.id }, { status: 201 });
});

type PatchBody = {
  id?: string;
  action?: "close" | "cancel" | "set-count";
  endTime?: string;
  reason?: string;
  attendanceCount?: number;
};

/** PATCH — قفل / إلغاء (الإدارة) أو تسجيل عدد الحضور (مدير فقط هنا — المدرس من بورتاله) */
export const PATCH = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (user.role === "TEACHER") throw new ApiError("تسجيل الحضور من بورتال المدرس.", 403);
  const body = await readJson<PatchBody>(req);
  const session = await db.privateSession.findFirst({
    where: { id: String(body.id ?? ""), centerId: user.centerId },
  });
  if (!session) throw new ApiError("الجلسة دي مش موجودة.", 404);

  // ============================ القفل ============================
  if (body.action === "close") {
    if (!hasPermission(user, "END_SESSION")) throw new ApiError("مفيش صلاحية قفل الحصص.", 403);
    if (session.status !== "ACTIVE") throw new ApiError("الجلسة دي مقفولة أو ملغاة قبل كده.", 409);
    const endTime = String(body.endTime ?? "").trim() || session.endTime || null;
    if (endTime && !TIME_RE.test(endTime)) throw new ApiError("وقت النهاية مش مظبوط.", 422);
    if (endTime && endTime <= session.startTime) throw new ApiError("وقت النهاية لازم يكون بعد البداية.", 422);
    await db.privateSession.update({
      where: { id: session.id },
      data: { status: "CLOSED", endTime, closedById: user.id, closedByName: user.name, closedAt: new Date() },
    });
    await logAudit({
      user, action: AUDIT.PRIVATE_SESSION_CLOSED, entity: "PRIVATE_SESSION", entityId: session.id,
      after: { teacher: session.teacherName, endTime, attendanceCount: session.attendanceCount },
    });
    return ok({ ok: true, status: "CLOSED" });
  }

  // ============================ الإلغاء ============================
  if (body.action === "cancel") {
    if (!hasPermission(user, "CANCEL_SESSION")) throw new ApiError("مفيش صلاحية إلغاء الحصص.", 403);
    if (session.status === "CLOSED") throw new ApiError("الجلسة مقفولة خلاص — مش قابلة للإلغاء.", 409);
    const reason = String(body.reason ?? "").trim().slice(0, 300);
    if (!reason) throw new ApiError("اكتب سبب الإلغاء.", 400);
    await db.privateSession.update({
      where: { id: session.id },
      data: { status: "CANCELLED", cancelReason: reason, closedById: user.id, closedByName: user.name, closedAt: new Date() },
    });
    await logAudit({
      user, action: AUDIT.PRIVATE_SESSION_CANCELLED, entity: "PRIVATE_SESSION", entityId: session.id,
      reason, after: { teacher: session.teacherName, date: session.date, startTime: session.startTime },
    });
    return ok({ ok: true, status: "CANCELLED" });
  }

  // ============================ عدد الحضور (تصحيح إداري) ============================
  if (body.action === "set-count") {
    // المدرس بيُسجل من بورتاله — هنا للمدير بس (تصحيح تدقيقي)
    if (user.role !== "MANAGER") throw new ApiError("تسجيل عدد الحضور للمدرس من بورتاله أو للمدير.", 403);
    if (session.status !== "ACTIVE") throw new ApiError("الجلسة مش شغالة — العدد بيتسجل للجلسات الشغالة بس.", 409);
    const count = Math.floor(Number(body.attendanceCount));
    if (!Number.isFinite(count) || count < 0 || count > 500) throw new ApiError("عدد الحضور لازم يكون رقم من 0 لـ 500.", 422);
    await db.privateSession.update({
      where: { id: session.id },
      data: { attendanceCount: count, countUpdatedAt: new Date(), countUpdatedByName: user.name },
    });
    await logAudit({
      user, action: AUDIT.PRIVATE_SESSION_COUNT_SET, entity: "PRIVATE_SESSION", entityId: session.id,
      before: { count: session.attendanceCount }, after: { count },
    });
    return ok({ ok: true });
  }

  throw new ApiError("العملية دي مش معروفة.", 400);
});
