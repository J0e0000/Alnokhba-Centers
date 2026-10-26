import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, canRegisterStudents, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { effectivePrice } from "@/lib/finance";
import { hasPermission } from "@/lib/permissions";
import { notifyStudentsAttendance } from "@/lib/notify";

export const dynamic = "force-dynamic";

type MoveBody = {
  attendanceId?: string;
  toSessionId?: string;
  reason?: string;
  registerGroup?: boolean; // لو الطالب مش مسجل في مجموعة الوجهة — تسجيل مصرح به في نفس العملية
};

/**
 * POST /api/attendance/move — نقل حضور طالب من حصة لحصة تانية (تصحيح موظف مصرح له).
 *
 * القواعد المالية (لا تعديل صامت على سجل مكتمل):
 *  - سجل الحضور بيتحدث (sessionId/charged) لكن الدفتر لا: عكس التحميل القديم
 *    (CHARGE موجب على حصة الأصل) + تحميل جديد بسعر الحصة الجديدة على الوجهة —
 *    فرق السعر يظهر طبيعي في رصيد الطالب (أعلى = دين جديد، أقل = كريديت).
 *  - التسوية قيود صريحة مشفورة بسببه — التاريخ المالي الأصلي محفوظ في الدفتر.
 *  - الحماية: صلاحية EDIT_ATTENDANCE + منع التكرار في الوجهة (unique + فحص مسبق)
 *    + الحصة المقفولة للمدير بس + audit بمحتوى before/after كامل.
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (!hasPermission(user, "EDIT_ATTENDANCE")) {
    throw new ApiError("نقل الحضور محتاج صلاحية «تعديل الحضور» — كلم مدير السنتر.", 403);
  }
  const body = await readJson<MoveBody>(req);
  const attendanceId = String(body.attendanceId ?? "");
  const toSessionId = String(body.toSessionId ?? "");
  if (!attendanceId || !toSessionId) throw new ApiError("حدد سجل الحضور والحصة الجديدة.", 400);
  if (attendanceId === toSessionId) throw new ApiError("الحصة الجديدة هي نفسها الحصة الحالية.", 400);

  const att = await db.attendance.findFirst({
    where: { id: attendanceId, centerId: user.centerId },
    include: { session: { include: { group: { include: { subject: true } } } }, student: true },
  });
  if (!att || !att.studentId) throw new ApiError("سجل الحضور ده مش موجود (أو حضور مفتوح من غير طالب).", 404);
  if (att.session.status === "CANCELLED") throw new ApiError("حصة الأصل ملغاة — امسح الرصد بدل النقل.", 400);
  if (att.session.status === "CLOSED" && user.role !== "MANAGER") {
    throw new ApiError("حصة الأصل مقفولة — النقل منها للمدير بس.", 403);
  }

  const dest = await db.sessionInstance.findFirst({
    where: { id: toSessionId, centerId: user.centerId },
    include: { group: { include: { subject: true } } },
  });
  if (!dest) throw new ApiError("الحصة الجديدة مش موجودة.", 404);
  if (dest.status === "CANCELLED") throw new ApiError("الحصة الجديدة ملغاة.", 400);
  if (dest.status === "CLOSED") throw new ApiError("الحصة الجديدة مقفولة — المدير بس يقدر يفتحها ويعدل فيها.", 403);
  if (dest.studentSource === "OPEN" || !dest.groupId) {
    throw new ApiError("الحصة الجديدة حضور مفتوح — مالهاش كشف تنقل له حضور.", 400);
  }

  // منع التكرار في الوجهة (فحص مسبق — والـ unique(sessionId, studentId) بيقفل السباق)
  const existingDest = await db.attendance.findUnique({
    where: { sessionId_studentId: { sessionId: toSessionId, studentId: att.studentId } },
  });
  if (existingDest) throw new ApiError("الطالب حاضر في الحصة الجديدة بالفعل — مش هيتنقل عشان ميبقاش مكرر.", 409);

  // التسجيل في مجموعة الوجهة (orange flow مصرح به — نفس قواعد mark)
  let registration = await db.studentGroup.findFirst({
    where: { studentId: att.studentId, groupId: dest.groupId, status: "ACTIVE" },
  });
  if (!registration && body.registerGroup) {
    if (!canRegisterStudents(user)) {
      throw new ApiError("الطالب مش مسجل في مجموعة الحصة الجديدة، وتسجيله محتاج صلاحية إضافة طلاب.", 403);
    }
    registration = await db.studentGroup.create({
      data: { studentId: att.studentId, groupId: dest.groupId, registeredBy: user.id },
    });
    await logAudit({
      user, action: AUDIT.STUDENT_REGISTERED, entity: "STUDENT", entityId: att.studentId,
      after: { group: dest.group?.name ?? "", subject: dest.group?.subject.name ?? "", via: "attendance-move" },
    });
  }
  if (!registration) {
    throw new ApiError("الطالب مش مسجل في مجموعة الحصة الجديدة — سجله الأول أو فعّل «تسجيل في المجموعة».", 409);
  }

  const oldCharged = att.charged ?? 0;
  const newCharged = att.status === "EXCUSED" ? 0 : effectivePrice(registration.priceOverride, null, dest.price);
  const delta = newCharged - oldCharged;

  await db.$transaction(async (tx) => {
    // 1) نقل سجل الحضور (سجل واحد لكل حضور — بيتحدث مكانه، مش بيتكرر ولا بيتحذف)
    await tx.attendance.update({
      where: { id: attendanceId },
      data: { sessionId: toSessionId, charged: newCharged },
    });
    // 2) التسوية المالية الصريحة — عكس القديم + تحميل الجديد، كل قيد بسببه واضح
    if (oldCharged > 0) {
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: att.studentId!, sessionId: att.sessionId,
          type: "CHARGE", amount: oldCharged, // عكس تحميل الحصة القديمة (موجب)
          reason: `نقل حضور من ${att.session.group?.subject.name ?? ""} — عكس التحميل`,
          createdBy: user.id,
        },
      });
    }
    if (newCharged > 0) {
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: att.studentId!, sessionId: toSessionId,
          type: "CHARGE", amount: -newCharged,
          reason: `نقل حضور إلى ${dest.group?.subject.name ?? ""}${delta !== 0 ? ` (فرق سعر ${delta > 0 ? "+" : ""}${(delta / 100).toFixed(2)} ج)` : ""}`,
          createdBy: user.id,
        },
      });
    }
  }, { timeout: 15000, maxWait: 10000 });

  await logAudit({
    user,
    action: "ATTENDANCE_MOVED",
    entity: "ATTENDANCE",
    entityId: attendanceId,
    before: { sessionId: att.sessionId, subject: att.session.group?.subject.name ?? "", charged: oldCharged },
    after: { sessionId: toSessionId, subject: dest.group?.subject.name ?? "", charged: newCharged },
    reason: body.reason?.trim() || `نقل حضور — ${att.student?.name ?? ""}`,
  });

  void notifyStudentsAttendance(
    user.centerId, [att.studentId],
    "تم تعديل حصة حضورك",
    `حصتك اتنقلت من ${att.session.group?.subject.name ?? ""} إلى ${dest.group?.subject.name ?? ""}.`,
  ).catch(() => {});

  return ok({
    ok: true,
    attendanceId,
    fromSessionId: att.sessionId,
    toSessionId,
    oldCharged,
    newCharged,
    priceDelta: delta,
    message: delta === 0
      ? "الحضور اتنقل — نفس السعر."
      : delta > 0
        ? `الحصة الجديدة أغلى بـ ${(delta / 100).toFixed(2)} ج — الفرق اتضاف على حسابه.`
        : `الحصة الجديدة أرخص بـ ${(-delta / 100).toFixed(2)} ج — الفرق بقى رصيد له.`,
  });
});
