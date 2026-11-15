import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, rateLimit, canRegisterStudents, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { logAudit, AUDIT } from "@/lib/audit";
import { effectivePrice, activeExemptionFor } from "@/lib/finance";
import { applyExemption, chargeReasonWithExemption } from "@/lib/finance-exemption";
import { notifyStudentsAttendance } from "@/lib/notify";
import { assertAttendanceMethodAllowed, assertAttendanceStatusAllowed, recordAttendanceEvent, unifiedMethodFromTableMethod } from "@/lib/attendance-core";
import { assertNoSessionConflicts, autoTeacherAttendance } from "@/lib/sessions-core";
import { todayStr } from "@/lib/normalize";
import { RECEPTION_STATUSES, STATUS_LABEL_AR, type ReceptionStatus } from "@/lib/reception-core";

export const dynamic = "force-dynamic";

type AttendTarget = { sessionId?: string; scheduleSlotId?: string };
type AttendBody = {
  studentId?: string;
  status?: string;
  targets?: AttendTarget[];
  /** سيناريو C: أضف الطالب للمجموعة وسجّل حضوره في نفس العملية الذرية */
  enroll?: boolean;
  idemKey?: string;
  method?: "MANUAL" | "QR_SCAN";
};

type AuditEntry = Parameters<typeof logAudit>[0];
type EventEntry = Parameters<typeof recordAttendanceEvent>[0];

const FREE_STATUSES = new Set(["EXCUSED", "ABSENT"]);

/**
 * POST /api/reception/attend — تسجيل حضور موحّد ذرّي من شاشة الاستقبال.
 * ------------------------------------------------------------
 * عملية واحدة منطقية مهما كان عدد الأهداف:
 *  ① فتح الحصة تلقائيًا لو الهدف حصة مجدولة متفتحتش (START_SESSION) — جوه نفس الترانزاكشن.
 *  ② إضافة الطالب للمجموعة لو مش مسجل (enroll) — جوه نفس الترانزاكشن.
 *  ③ إنشاء/تصحيح الحضور + التحميل المالي مع الإعفاءات — جوه نفس الترانزاكشن.
 * فشل أي جزء → تراجع كل شيء (مفيش طالب اتضاف من غير حضور ولا حضور من غير تحميل).
 *
 * منع الازدواج (سباق موظفين/دبل-كليك/إعادة محاولة):
 *  - idemKey فريد عالميًا → نفس المفتاح يرجع نفس السجل.
 *  - قيد @@unique([sessionId, studentId]) → P2002 بيتقامد كـ «alreadyAttended»
 *    بالحالة المحفوظة فعليًا — مش خطأ للموظف.
 *
 * تصحيح الحالة (PRESENT→EXCUSED…): عدالة الفلوس بنفس دقيقة مسار mark
 * (عكس التحميل بقيد موجب / إعادة التحميل بعد الإعفاء) + سجل تدقيق before/after.
 * الغياب ABSENT صريح: بيتسجل صف بحالة «غائب» بدون تحميل — والطالب اللي
 * مفيش عليه رصد يفضل «لم يُسجل» ومبيتحولش غائب تلقائيًا أبدًا.
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  rateLimit(`reception-attend:${user.id}`, 120, 60_000);

  if (!hasPermission(user, "EDIT_ATTENDANCE")) {
    throw new ApiError("تسجيل الحضور محتاج صلاحية «تعديل الحضور» — كلّم المدير يوزّها لك.", 403);
  }

  const body = await readJson<AttendBody>(req);
  const studentId = String(body.studentId ?? "");
  const status = (String(body.status ?? "PRESENT") as ReceptionStatus);
  const targets = Array.isArray(body.targets) ? body.targets.slice(0, 6) : [];
  const idemKey = body.idemKey?.trim() || null;
  const attMethod = body.method === "QR_SCAN" ? "QR_SCAN" : "MANUAL";

  if (!RECEPTION_STATUSES.includes(status)) throw new ApiError("حالة الحضور دي مش معروفة.", 400);
  await assertAttendanceMethodAllowed(user.centerId, attMethod);
  await assertAttendanceStatusAllowed(user.centerId, status);

  if (!studentId || targets.length === 0) throw new ApiError("حدد الطالب والحصة المطلوبة.", 400);

  const student = await db.student.findFirst({
    where: { id: studentId, centerId: user.centerId },
    include: { registrations: { where: { status: "ACTIVE" } } },
  });
  if (!student) throw new ApiError("الطالب ده مش موجود في السنتر ده.", 404);
  if (student.status === "ARCHIVED") throw new ApiError("الطالب ده مؤرشف — مينفعش يسجل حضور.");

  // ───────────────────── حلّ الأهداف إلى حصص (وفتح المجدولة تلقائيًا) ─────────────────────
  const date = todayStr();
  type SlotRow = NonNullable<Awaited<ReturnType<typeof loadSlot>>>;
  async function loadSlot(id: string) {
    return db.scheduleSlot.findFirst({
      where: { id, centerId: user.centerId, isActive: true },
      include: { group: { include: { subject: true, teacher: true } } },
    });
  }
  const resolved: { inputId: string; sessionId: string | null; slotId: string | null; toOpen: SlotRow | null }[] = [];

  const seenSessions = new Set<string>();
  const seenInputs = new Set<string>();
  for (const t of targets) {
    if (t.sessionId) {
      const sid = String(t.sessionId);
      if (seenSessions.has(sid)) continue;
      const s = await db.sessionInstance.findFirst({
        where: { id: sid, centerId: user.centerId },
        include: { group: { include: { subject: true, teacher: true } } },
      });
      if (!s) throw new ApiError("الحصة دي مش موجودة.", 404);
      if (s.status === "CANCELLED") throw new ApiError("الحصة دي ملغاة.", 400);
      if (s.status === "CLOSED") throw new ApiError("الحصة دي مقفولة — المدير بس يقدر يفتحها تاني من الجدول.", 400);
      if (s.studentSource === "OPEN" || !s.groupId) {
        throw new ApiError("الحصة دي حضور مفتوح — مفيش كشف استقبال عليها.", 400);
      }
      seenSessions.add(sid);
      resolved.push({ inputId: sid, sessionId: sid, slotId: null, toOpen: null });
    } else if (t.scheduleSlotId) {
      const inputId = String(t.scheduleSlotId);
      if (seenInputs.has(inputId)) continue;
      seenInputs.add(inputId);
      const slot = await loadSlot(inputId);
      if (!slot || !slot.groupId) throw new ApiError("الحصة المجدولة دي مش موجودة.", 404);
      const existing = await db.sessionInstance.findFirst({
        where: { centerId: user.centerId, date, scheduleId: slot.id },
      });
      if (existing && existing.status === "CANCELLED") {
        throw new ApiError("حصة المجموعة دي ملغاة النهاردة — افتحها من الجدول الأول.", 400);
      }
      if (existing && existing.status === "CLOSED") {
        throw new ApiError("حصة المجموعة دي مقفولة النهاردة — المدير بس يقدر يفتحها تاني.", 400);
      }
      resolved.push({ inputId, sessionId: existing?.id ?? null, slotId: slot.id, toOpen: existing ? null : slot });
    } else {
      throw new ApiError("هدف حضور غير صالح.", 400);
    }
  }
  if (resolved.length === 0) throw new ApiError("حدد حصة واحدة على الأقل.", 400);

  // صلاحيات مركبة: الفتح التلقائي + التسجيل في مجموعة جديدة
  const needsOpen = resolved.some((r) => r.toOpen);
  if (needsOpen && !(await hasPermission(user, "START_SESSION"))) {
    throw new ApiError("الحصة لسه متفتحتش وانت مش عندك صلاحية فتح الحصص — كلّم المدير.", 403);
  }
  const needsEnroll = body.enroll === true;
  if (needsEnroll && !canRegisterStudents(user)) {
    throw new ApiError("تسجيل طالب في مجموعة جديدة — المدير أو موظف مصرح له بس.", 403);
  }

  // ───────────────────────────── المعاملة الذرّية ─────────────────────────────
  type TargetResult = {
    inputId: string; sessionId: string; groupId: string; subject: string;
    attendanceId: string; status: string; charged: number; alreadyAttended: boolean; corrected: boolean;
  };
  const results: TargetResult[] = [];
  const autoOpened: { sessionId: string; groupName: string; subject: string }[] = [];
  const auditQueue: AuditEntry[] = [];
  const eventQueue: EventEntry[] = [];
  const notifyQueue: { studentId: string; status: string; subject: string }[] = [];
  const teacherAutoQueue: { sessionId: string; teacher: Parameters<typeof autoTeacherAttendance>[0]["teacher"] }[] = [];
  let enrollDone: { groupId: string; groupName: string } | null = null;

  try {
    await db.$transaction(async (tx) => {
      for (const r of resolved) {
        // ① فتح الحصة المجدولة (آخر فحص سباق جوه الترانزاكشن — SQLite بيسلسل الكتابة)
        let sessionId = r.sessionId;
        let sessionRow = sessionId
          ? await tx.sessionInstance.findFirst({ where: { id: sessionId, centerId: user.centerId }, include: { group: { include: { subject: true } } } })
          : null;
        if (!sessionRow && r.toOpen) {
          const slot = r.toOpen;
          const dupe = await tx.sessionInstance.findFirst({ where: { centerId: user.centerId, date, scheduleId: slot.id } });
          if (dupe) {
            if (dupe.status !== "OPEN") throw new ApiError("حصة المجموعة دي مش مفتوحة النهاردة.", 400);
            sessionId = dupe.id;
            sessionRow = dupe;
          } else {
            await assertNoSessionConflicts({
              centerId: user.centerId, date,
              startTime: slot.startTime, endTime: slot.endTime,
              room: slot.room, teacherId: slot.group.teacherId,
            });
            const created = await tx.sessionInstance.create({
              data: {
                centerId: user.centerId, groupId: slot.groupId, date, scheduleId: slot.id,
                startTime: slot.startTime, endTime: slot.endTime, room: slot.room,
                price: slot.group.sessionPrice, teacherPercent: slot.group.teacherPercent,
                studentSource: "ROSTER", status: "OPEN", openedBy: user.id,
              },
            });
            sessionId = created.id;
            sessionRow = await tx.sessionInstance.findFirst({ where: { id: created.id }, include: { group: { include: { subject: true } } } });
            autoOpened.push({ sessionId: created.id, groupName: slot.group.name, subject: slot.group.subject.name });
            auditQueue.push({
              user, action: AUDIT.SESSION_OPENED, entity: "SESSION", entityId: created.id,
              after: { group: slot.group.name, date, startTime: slot.startTime, autoOpened: true },
              reason: "فتح تلقائي من شاشة الاستقبال أثناء تسجيل حضور",
            });
            teacherAutoQueue.push({ sessionId: created.id, teacher: slot.group.teacher });
          }
        }
        if (!sessionId || !sessionRow) throw new ApiError("تعذر تجهيز الحصة — جرب تاني.", 500);
        const groupId = sessionRow.groupId!;
        const subjectName = sessionRow.group?.subject.name ?? "حصة";

        // ② التسجيل في المجموعة لو مطلوب — جوه نفس الترانزاكشن
        let registration = student.registrations.find((x) => x.groupId === groupId) ?? null;
        if (!registration) {
          if (!needsEnroll) {
            throw new ApiError(`الطالب مش مسجل في مجموعة «${sessionRow.group?.name ?? ""}» — فعّل «إضافة الطالب للمجموعة» أو سجّله الأول.`, 409);
          }
          try {
            registration = await tx.studentGroup.create({
              data: { studentId: student.id, groupId, registeredBy: user.id },
            });
            enrollDone = { groupId, groupName: sessionRow.group?.name ?? "" };
            auditQueue.push({
              user, action: AUDIT.STUDENT_REGISTERED, entity: "STUDENT", entityId: student.id,
              after: { group: sessionRow.group?.name ?? "", subject: subjectName, source: "reception" },
            });
          } catch {
            // سباق موظفين سجّلوه في نفس اللحظة → القيد الفريد قبضه — استخدم التسجيل الفعلي
            registration = await tx.studentGroup.findUnique({
              where: { studentId_groupId: { studentId: student.id, groupId } },
            });
            if (!registration) throw new ApiError("تعذر تسجيل الطالب في المجموعة — جرب تاني.", 500);
          }
        }

        // ③ الحضور: idemKey → قيد فريد → إنشاء/تصحيح + عدالة الفلوس
        const price = effectivePrice(registration.priceOverride, null, sessionRow.price);
        const freeStatus = FREE_STATUSES.has(status);

        if (idemKey) {
          const byKey = await tx.attendance.findUnique({ where: { idemKey } });
          if (byKey && byKey.centerId === user.centerId) {
            results.push({
              inputId: r.inputId, sessionId, groupId, subject: subjectName,
              attendanceId: byKey.id, status: byKey.status, charged: byKey.charged ?? 0,
              alreadyAttended: true, corrected: false,
            });
            continue;
          }
        }

        let att = await tx.attendance.findUnique({
          where: { sessionId_studentId: { sessionId, studentId: student.id } },
        });

        if (att && att.status === status) {
          results.push({
            inputId: r.inputId, sessionId, groupId, subject: subjectName,
            attendanceId: att.id, status: att.status, charged: att.charged ?? 0,
            alreadyAttended: true, corrected: false,
          });
          continue;
        }

        if (att) {
          // ===== تصحيح حالة موجود — عدالة الفلوس زي PATCH mark بالظبط =====
          const wasCharged = att.charged ?? 0;
          let newCharged = wasCharged;
          let reversal = 0;
          let recharge = 0;
          if (freeStatus && wasCharged > 0) {
            newCharged = 0;
            reversal = wasCharged;
          } else if (!freeStatus && wasCharged === 0 && FREE_STATUSES.has(att.status)) {
            const exemption = await activeExemptionFor(tx, {
              centerId: user.centerId, studentId: student.id,
              groupId, subjectId: sessionRow.group?.subjectId ?? null, date: sessionRow.date,
            });
            const newPrice = applyExemption(price, exemption);
            if (newPrice > 0) {
              newCharged = newPrice;
              recharge = newPrice;
            }
          }
          const updated = await tx.attendance.update({ where: { id: att.id }, data: { status, charged: newCharged } });
          if (reversal > 0) {
            await tx.studentTransaction.create({
              data: {
                centerId: user.centerId, studentId: student.id, sessionId,
                type: "CHARGE", amount: reversal,
                reason: `إلغاء تحميل حصة (${subjectName}) — تغيير الحالة إلى ${STATUS_LABEL_AR[status]}`,
                createdBy: user.id,
              },
            });
          }
          if (recharge > 0) {
            await tx.studentTransaction.create({
              data: {
                centerId: user.centerId, studentId: student.id, sessionId,
                type: "CHARGE", amount: -recharge,
                reason: chargeReasonWithExemption(`حصة ${subjectName} (بعد تصحيح الحضور)`, null),
                createdBy: user.id,
              },
            });
          }
          results.push({
            inputId: r.inputId, sessionId, groupId, subject: subjectName,
            attendanceId: updated.id, status, charged: newCharged,
            alreadyAttended: false, corrected: true,
          });
          auditQueue.push({
            user, action: AUDIT.ATTENDANCE_UPDATED, entity: "ATTENDANCE", entityId: att.id,
            before: { status: att.status, charged: wasCharged },
            after: { status, charged: newCharged },
            reason: `تصحيح من شاشة الاستقبال — ${student.name} / ${subjectName}`,
          });
          continue;
        }

        // ===== إنشاء جديد =====
        const exemption = freeStatus ? null : await activeExemptionFor(tx, {
          centerId: user.centerId, studentId: student.id,
          groupId, subjectId: sessionRow.group?.subjectId ?? null, date: sessionRow.date,
        });
        const charge = freeStatus ? 0 : applyExemption(price, exemption);
        let created;
        try {
          created = await tx.attendance.create({
            data: {
              centerId: user.centerId, sessionId, studentId: student.id,
              status, charged: charge, recordedBy: user.id, idemKey, method: attMethod,
            },
          });
        } catch {
          // سباق موظفين/دبل-كليك — القيد الفريد قبض التكرار: رجّع الحالة المحفوظة فعليًا
          const winner = await tx.attendance.findUnique({
            where: { sessionId_studentId: { sessionId, studentId: student.id } },
          });
          if (!winner) throw new ApiError("تعذر تسجيل الحضور — جرب تاني.", 500);
          results.push({
            inputId: r.inputId, sessionId, groupId, subject: subjectName,
            attendanceId: winner.id, status: winner.status, charged: winner.charged ?? 0,
            alreadyAttended: true, corrected: false,
          });
          continue;
        }
        if (charge > 0) {
          await tx.studentTransaction.create({
            data: {
              centerId: user.centerId, studentId: student.id, sessionId,
              type: "CHARGE", amount: -charge,
              reason: chargeReasonWithExemption(`حصة ${subjectName}`, exemption),
              createdBy: user.id,
            },
          });
        }
        results.push({
          inputId: r.inputId, sessionId, groupId, subject: subjectName,
          attendanceId: created.id, status, charged: charge,
          alreadyAttended: false, corrected: false,
        });
        eventQueue.push({
          centerId: user.centerId, personType: "STUDENT",
          method: unifiedMethodFromTableMethod(attMethod), status,
          studentId: student.id, displayName: student.name, role: "STUDENT",
          sessionId, metadata: { charged: charge, source: "reception" },
        });
        auditQueue.push({
          user, action: AUDIT.ATTENDANCE_RECORDED, entity: "ATTENDANCE", entityId: created.id,
          after: { student: student.name, session: subjectName, status, charged: charge, source: "reception" },
        });
        notifyQueue.push({ studentId: student.id, status, subject: subjectName });
      }
    }, { timeout: 15000, maxWait: 10000 });
  } catch (e) {
    // سباق على مستوى القيد خارج نقاط القبض (نادر) → جرب نحسمه كتكرار وديع
    if (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002") {
      const first = resolved[0];
      const sid = first.sessionId;
      if (sid) {
        const winner = await db.attendance.findUnique({
          where: { sessionId_studentId: { sessionId: sid, studentId: student.id } },
        });
        if (winner) {
          return ok({
            results: [{
              inputId: first.inputId, sessionId: sid, groupId: "", subject: "",
              attendanceId: winner.id, status: winner.status, charged: winner.charged ?? 0,
              alreadyAttended: true, corrected: false,
            }],
            autoOpened: [], enrolled: null,
          });
        }
      }
    }
    throw e;
  }

  // ─────────────── ما بعد الترانزاكشن: أحداث + تدقيق + إشعارات (fire-safe) ───────────────
  for (const ev of eventQueue) await recordAttendanceEvent(ev).catch(() => {});
  for (const a of auditQueue) await logAudit(a);
  for (const t of teacherAutoQueue) {
    await autoTeacherAttendance({
      centerId: user.centerId, sessionId: t.sessionId,
      teacher: t.teacher, openerName: user.name,
    }).catch(() => {});
  }
  if (notifyQueue.length > 0) {
    void notifyStudentsAttendance(
      user.centerId,
      [...new Set(notifyQueue.map((n) => n.studentId))],
      "تحديث حالة الحضور",
      `حصتك — ${[...new Set(notifyQueue.map((n) => STATUS_LABEL_AR[n.status] ?? n.status))].join(" / ")}.`,
    ).catch(() => {});
  }

  return ok({
    results,
    autoOpened: autoOpened.length > 0 ? autoOpened : undefined,
    enrolled: enrollDone,
    student: { id: student.id, name: student.name, code: student.code },
  });
});
