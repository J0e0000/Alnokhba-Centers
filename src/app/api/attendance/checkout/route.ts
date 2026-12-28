import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, ApiError, rateLimit } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { queueParentMessage } from "@/lib/parent-notify";

export const dynamic = "force-dynamic";

type CheckoutBody = {
  sessionId?: string;
  attendanceId?: string;
  /** check-out (افتراضي) | undo (المدير بس — مسح الخروج من سجل الحضور) */
  action?: "check-out" | "undo";
};

/**
 * POST /api/attendance/checkout — خروج الطالب من الحصة (Check-out).
 *
 * المواصفة: وقت الخروج الفعلي + مين سجّله + المصدر — مرة واحدة لكل سجل حضور:
 *  - الدخول لازم يكون موجود أصلاً (سجل الحضور نفسه هو الدخول — مفيش خروج من غير حضور).
 *  - السباق مقفول بـ updateMany مشروط (checkoutAt: null) جوه ترانزاكشن:
 *    count === 1 كسبان، count === 0 يعني حد سجّل الخروج قبله من جهاز تاني → 409.
 *  - الحصة المقفولة/الملغاة ماتقبلش خروج (زي قواعد mark POST).
 *  - التراجع عن الخروج للمدير بس — نفس نمط guard السباق (checkoutAt: { not: null }).
 *  - كل عملية بتتسجل في سجل التدقيق (append-only) بمحتوى before/after.
 *  - الـ GET مش محتاج هنا — تفاصيل الحصة بترجع الصفوف بحقول الخروج الجديدة.
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  rateLimit(`checkout:${user.id}`, 60, 60_000);

  const body = await readJson<CheckoutBody>(req);
  const sessionId = String(body.sessionId ?? "");
  const attendanceId = String(body.attendanceId ?? "");
  const action = body.action === "undo" ? "undo" : "check-out";
  if (!sessionId || !attendanceId) throw new ApiError("حدد الحصة وسجل الحضور.", 400);

  const att = await db.attendance.findFirst({
    where: { id: attendanceId, centerId: user.centerId },
    include: { session: { include: { group: { include: { subject: true, teacher: { select: { name: true } } } } } }, student: true },
  });
  if (!att) throw new ApiError("سجل الحضور ده مش موجود.", 404);
  if (att.sessionId !== sessionId) throw new ApiError("سجل الحضور ده مش من الحصة دي.", 400);
  if (att.session.status === "CLOSED") throw new ApiError("الحصة دي مقفولة — مينفعش تسجل خروج فيها.", 400);
  if (att.session.status === "CANCELLED") throw new ApiError("الحصة دي ملغاة.", 400);

  const studentLabel = att.student?.name ?? att.studentName ?? "الطالب";

  // ============================= التراجع عن الخروج (المدير بس) =============================
  if (action === "undo") {
    if (user.role !== "MANAGER") {
      throw new ApiError("التراجع عن تسجيل الخروج للمدير بس — الموظف مالهوش صلاحية عليها.", 403);
    }
    if (!att.checkoutAt) throw new ApiError("الطالب مش مسجل خروج أصلاً.", 409);

    const res = await db.$transaction(async (tx) => {
      const r = await tx.attendance.updateMany({
        where: { id: attendanceId, centerId: user.centerId, checkoutAt: { not: null } },
        data: { checkoutAt: null, checkedOutBy: null, checkoutSource: null },
      });
      return r.count;
    }, { timeout: 15000, maxWait: 10000 });
    if (res !== 1) throw new ApiError("الطالب مش مسجل خروج — حد تراجع عنه من جهاز تاني في نفس اللحظة.", 409);

    await logAudit({
      user,
      action: AUDIT.ATTENDANCE_CHECKOUT_UNDO,
      entity: "ATTENDANCE",
      entityId: attendanceId,
      before: { sessionId, studentId: att.studentId ?? null, checkoutAt: att.checkoutAt.toISOString(), checkedOutBy: att.checkedOutBy, checkoutSource: att.checkoutSource },
      after: { sessionId, studentId: att.studentId ?? null, checkoutAt: null, checkedOutBy: null, checkoutSource: null },
      reason: `تراجع عن تسجيل خروج — ${studentLabel}`,
    });

    // بنود المالك 28/12 (بند ٨-٢): التراجع مابيبعتش رسالة تانية — ولو رسالة الخروج
    // لسه PENDING (ما اتفتحتش واتساب بعد) بتتلغي بنفس السبب عشان الأهل ما يستقبلوش
    // «خرج» وهو لسه جوه. اللي اتفتحت (OPENED/SENT) بتفضل زي ما هي — فحصها تاريخي.
    if (att.studentId) {
      try {
        await db.notificationAttempt.updateMany({
          where: { dedupeKey: `checkout:${sessionId}:${att.studentId}`, status: "PENDING" },
          data: { status: "FAILED", error: "اتلغت — الخروج اتراجع عنه والطالب رجع جوه الحصة" },
        });
      } catch { /* التدقيق مابيكسرش التراجع */ }
    }

    return ok({ ok: true, attendanceId, sessionId, studentId: att.studentId ?? null, undone: true });
  }

  // ============================= تسجيل الخروج =============================
  if (att.checkoutAt) throw new ApiError("الطالب مسجل خروج بالفعل.", 409);

  const now = new Date();
  const res = await db.$transaction(async (tx) => {
    // الحماية من السباق: شرط checkoutAt: null بيلعب مرة واحدة بس —
    // الطلب التاني (جهاز تاني/ضغطة مكررة) هيلاقي count=0 ويرجع 409
    const r = await tx.attendance.updateMany({
      where: { id: attendanceId, centerId: user.centerId, checkoutAt: null },
      data: { checkoutAt: now, checkedOutBy: user.id, checkoutSource: "MANUAL" },
    });
    return r.count;
  }, { timeout: 15000, maxWait: 10000 });
  if (res !== 1) throw new ApiError("الطالب مسجل خروج بالفعل — حد سجّله من جهاز تاني في نفس اللحظة.", 409);

  await logAudit({
    user,
    action: AUDIT.ATTENDANCE_CHECKOUT,
    entity: "ATTENDANCE",
    entityId: attendanceId,
    after: { sessionId, studentId: att.studentId ?? null, checkoutAt: now.toISOString(), checkedOutBy: user.id, checkoutSource: "MANUAL" },
    reason: `تسجيل خروج — ${studentLabel}`,
  });

  // بنود المالك 28/12 (بند ٨-١): رسالة خروج لولي الأمر — تسليم يدوي، بمفتاح فريد
  // checkout:<sessionId>:<studentId> — والتراجع بيلغيها لو لسه PENDING (فوق)
  if (att.studentId) {
    void queueParentMessage({
      centerId: user.centerId, studentId: att.studentId, kind: "checkout",
      dedupeKey: `checkout:${sessionId}:${att.studentId}`,
      studentName: studentLabel, parentPhone: att.student?.parentPhone ?? null,
      subject: att.session.group?.subject.name ?? "", teacher: att.session.group?.teacher?.name ?? null,
      sessionTime: `${att.session.startTime}-${att.session.endTime}`, centerName: user.center?.name ?? "",
      createdBy: user.id,
    }).catch(() => {});
  }

  return ok({
    ok: true,
    attendanceId,
    sessionId,
    studentId: att.studentId ?? null,
    checkoutAt: now,
    checkedOutBy: user.id,
    checkedOutByName: user.name,
    checkoutSource: "MANUAL",
  });
});
