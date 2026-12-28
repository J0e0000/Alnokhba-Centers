import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, rateLimit, canRegisterStudents, generateStudentCode, generateQrToken, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getCenterCapabilities } from "@/lib/center-capabilities";
import { logAudit, AUDIT } from "@/lib/audit";
import { normalizeDigits, validateEgyptianPhone, cleanRaw, todayStr } from "@/lib/normalize";
import { normalizeAr } from "@/lib/arabic";
import { assertStudentQuotaTx } from "@/lib/entitlements";
import { effectivePrice, activeExemptionFor, groupsAtCapacity } from "@/lib/finance";
import { applyExemption, chargeReasonWithExemption } from "@/lib/finance-exemption";
import { recordAttendanceEvent, unifiedMethodFromTableMethod, assertAttendanceMethodAllowed, assertAttendanceStatusAllowed } from "@/lib/attendance-core";
import { assertNoSessionConflicts, autoTeacherAttendance } from "@/lib/sessions-core";
import { RECEPTION_STATUSES, STATUS_LABEL_AR, type ReceptionStatus } from "@/lib/reception-core";

export const dynamic = "force-dynamic";

type QuickBody = {
  name?: string;
  phone?: string;
  parentName?: string;
  parentPhone?: string;
  gradeId?: string;
  school?: string;
  /** المجموعة المستهدفة (أو بتتحدد من sessionId/scheduleSlotId) */
  groupId?: string;
  sessionId?: string;
  scheduleSlotId?: string;
  /** سجّل حضوره فورًا بعد التسجيل — في نفس المعاملة الذرية */
  attend?: boolean;
  status?: string;
  idemKey?: string;
};

const FREE_STATUSES = new Set(["EXCUSED", "ABSENT"]);

/**
 * POST /api/reception/quick-register — سيناريو D: طالب جديد من الاستقبال.
 * ------------------------------------------------------------
 * عملية واحدة ذرّية: طالب صالح كامل + تسجيل في المجموعة + حضور الحصة
 * (+ التحميل المالي بالإعفاء) — فشل أي جزء يرجّع كل شيء، فمفيش طالب
 * ناقص أو تسجيل بلا حضور. القواعد والحقول المطلوبة هي نفس قواعد
 * POST /api/students بالظبط (بدون اختراع حقول جديدة):
 *   الاسم (3 أسماء) + موبايل الطالب + اسم وموبايل ولي الأمر + المرحلة.
 *   المرحلة بتتلحّق لوحدها من المجموعة المستهدفة — الموظف مبيسألش عليها.
 *   الكود و qrToken بيتولدوا أوتوماتيك.
 * منع التكرار: نفس الاسم المطبّع + (نفس موبايل الطالب أو ولي الأمر)
 * → 409 مع بيانات الطالب الموجود عشان الشاشة تحوّله لمسار «حضور الطالب الموجود».
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  rateLimit(`reception-quickreg:${user.id}`, 60, 60_000);
  if (!canRegisterStudents(user)) {
    throw new ApiError("تسجيل طالب جديد — المدير أو موظف مصرح له بس.", 403);
  }
  // بوابة الميزة (rec_quick_register) — مقفولة → التسجيل من شاشة الطلاب المعتادة
  const caps = await getCenterCapabilities(user.centerId);
  if (!caps.rec_quick_register.enabled) {
    throw new ApiError("التسجيل السريع من الاستقبال مقفول من إعدادات المركز — سجّل من شاشة الطلاب.", 403);
  }
  const autoClassify = caps.rec_auto_classify.enabled;

  const body = await readJson<QuickBody>(req);
  const wantAttend = body.attend === true;
  if (wantAttend && !hasPermission(user, "EDIT_ATTENDANCE")) {
    throw new ApiError("تسجيل الحضور محتاج صلاحية «تعديل الحضور» — كلّم المدير.", 403);
  }
  const status = (String(body.status ?? "PRESENT") as ReceptionStatus);
  if (!RECEPTION_STATUSES.includes(status)) throw new ApiError("حالة الحضور دي مش معروفة.", 400);
  const attMethod = "MANUAL" as const;

  // ─────────── التحقق من المدخلات — نفس قواعد POST /api/students حرفيًا ───────────
  const name = normalizeDigits(String(body.name ?? "")).replace(/\s+/g, " ").trim();
  if (!name || name.length < 5) {
    throw new ApiError("اكتب اسم الطالب كامل (3 أسماء على الأقل زي: أحمد محمد علي).");
  }
  const phoneCheck = validateEgyptianPhone(String(body.phone ?? ""));
  if (!phoneCheck.ok) throw new ApiError(phoneCheck.error);
  const parentName = String(body.parentName ?? "").trim();
  if (!parentName) throw new ApiError("اسم ولي الأمر مطلوب.");
  const parentPhoneCheck = validateEgyptianPhone(String(body.parentPhone ?? ""), true);
  if (!parentPhoneCheck.ok) throw new ApiError(parentPhoneCheck.error);

  // ─────────── الحصة/المجموعة المستهدفة + فتح المجدولة تلقائيًا ───────────
  const date = todayStr();
  let sessionRow: NonNullable<Awaited<ReturnType<typeof loadSession>>> | null = null;
  let slotToOpen: NonNullable<Awaited<ReturnType<typeof loadSlot>>> | null = null;
  async function loadSession(id: string) {
    return db.sessionInstance.findFirst({
      where: { id, centerId: user.centerId },
      include: { group: { include: { subject: true, teacher: true } } },
    });
  }
  async function loadSlot(id: string) {
    return db.scheduleSlot.findFirst({
      where: { id, centerId: user.centerId, isActive: true },
      include: { group: { include: { subject: true, teacher: true } } },
    });
  }

  if (body.sessionId) {
    sessionRow = await loadSession(String(body.sessionId));
    if (!sessionRow) throw new ApiError("الحصة دي مش موجودة.", 404);
    if (sessionRow.status === "CANCELLED") throw new ApiError("الحصة دي ملغاة.", 400);
    if (sessionRow.status === "CLOSED") throw new ApiError("الحصة دي مقفولة — المدير بس يقدر يفتحها تاني.", 400);
    if (sessionRow.studentSource === "OPEN" || !sessionRow.groupId) {
      throw new ApiError("الحصة دي حضور مفتوح — مفيش كشف استقبال عليها.", 400);
    }
  } else if (body.scheduleSlotId) {
    slotToOpen = await loadSlot(String(body.scheduleSlotId));
    if (!slotToOpen || !slotToOpen.groupId) throw new ApiError("الحصة المجدولة دي مش موجودة.", 404);
    const existing = await db.sessionInstance.findFirst({
      where: { centerId: user.centerId, date, scheduleId: slotToOpen.id },
    });
    if (existing && existing.status === "CANCELLED") throw new ApiError("حصة المجموعة دي ملغاة النهاردة — افتحها من الجدول الأول.", 400);
    if (existing && existing.status === "CLOSED") throw new ApiError("حصة المجموعة دي مقفولة النهاردة — المدير بس يقدر يفتحها تاني.", 400);
    if (existing) sessionRow = await loadSession(existing.id);
    if (!existing && slotToOpen) {
      // فحص تعارض القاعة/المدرس — بره الترانزاكشن (انظر attend route)
      await assertNoSessionConflicts({
        centerId: user.centerId, date,
        startTime: slotToOpen.startTime, endTime: slotToOpen.endTime,
        room: slotToOpen.room, teacherId: slotToOpen.group.teacherId,
      });
    }
  }

  const explicitGroupId = body.groupId ? String(body.groupId) : "";
  const targetGroupId = sessionRow?.groupId ?? slotToOpen?.groupId ?? explicitGroupId;
  if (wantAttend && !targetGroupId && !sessionRow) {
    throw new ApiError("حدد الحصة أو المجموعة عشان التسجيل والحضور يتعملوا سوا.", 400);
  }

  let targetGroup: { id: string; name: string; gradeId: string; sessionPrice: number; subjectId: string; subjectName: string; teacher: Parameters<typeof autoTeacherAttendance>[0]["teacher"] } | null = null;
  if (sessionRow?.groupId) {
    targetGroup = {
      id: sessionRow.groupId, name: sessionRow.group?.name ?? "", gradeId: sessionRow.group?.gradeId ?? "",
      sessionPrice: sessionRow.price, subjectId: sessionRow.group?.subjectId ?? "",
      subjectName: sessionRow.group?.subject.name ?? "حصة", teacher: sessionRow.group?.teacher ?? null,
    };
  } else if (slotToOpen?.groupId) {
    targetGroup = {
      id: slotToOpen.groupId, name: slotToOpen.group.name, gradeId: slotToOpen.group.gradeId,
      sessionPrice: slotToOpen.group.sessionPrice, subjectId: slotToOpen.group.subjectId,
      subjectName: slotToOpen.group.subject.name, teacher: slotToOpen.group.teacher,
    };
  } else if (explicitGroupId) {
    const g = await db.group.findFirst({
      where: { id: explicitGroupId, centerId: user.centerId, isActive: true },
      include: { subject: { select: { name: true } }, teacher: true },
    });
    if (!g) throw new ApiError("المجموعة دي مش موجودة.", 404);
    targetGroup = { id: g.id, name: g.name, gradeId: g.gradeId, sessionPrice: g.sessionPrice, subjectId: g.subjectId, subjectName: g.subject.name, teacher: g.teacher };
  }

  // المرحلة: من المجموعة تلقائيًا (rec_auto_classify) — وإلا مطلوبة صراحةً من الموظف
  const gradeId = (autoClassify && targetGroup?.gradeId ? targetGroup.gradeId : "") || String(body.gradeId ?? "");
  if (!gradeId) {
    throw new ApiError(autoClassify ? "اختار مرحلة الطالب." : "التصنيف التلقائي مقفول — اختار مرحلة الطالب صراحةً.");
  }
  const grade = await db.grade.findFirst({ where: { id: gradeId, centerId: user.centerId } });
  if (!grade) throw new ApiError("المرحلة اللي اخترتها مش موجودة في السنتر ده.");
  // قيد الصف (مراجعة 28/12 13:45-٢): طالب جديد في مجموعة صف تاني مرفوض —
  // المرحلة من المجموعة تلقائيًا؛ لو اتحددت صراحةً واختلفت عن صف المجموعة الطلب بيرجع برسالة واضحة.
  if (targetGroup && gradeId !== targetGroup.gradeId) {
    throw new ApiError(
      `المرحلة المختارة «${grade.name}» مش صف المجموعة «${targetGroup.name}» — سجّله في مجموعة من صفه.`,
      422,
    );
  }

  if (wantAttend && targetGroup && !sessionRow && !slotToOpen) {
    // مجموعة بدون حصة محددة: مفيش SessionInstance — حضور بلا حصة ممنوع
    throw new ApiError("لازم حصة مفتوحة أو مجدولة عشان تسجل الحضور — اختر حصة من الشاشة.", 400);
  }
  if (slotToOpen && !(await hasPermission(user, "START_SESSION"))) {
    throw new ApiError("الحصة لسه متفتحتش وانت مش عندك صلاحية فتح الحصص — كلّم المدير.", 403);
  }

  // الكود — توليد أوتوماتيك (نفس نظام POST /api/students)
  const code = await generateStudentCode(user.centerId);

  type AuditEntry = Parameters<typeof logAudit>[0];
  type EventEntry = Parameters<typeof recordAttendanceEvent>[0];
  const auditQueue: AuditEntry[] = [];
  const teacherAutoQueue: { sessionId: string; teacher: Parameters<typeof autoTeacherAttendance>[0]["teacher"] }[] = [];
  let createdStudent: { id: string; code: string; name: string; qrToken: string } | null = null;
  let attendResult: { sessionId: string; subject: string; attendanceId: string; status: string; charged: number; alreadyAttended: boolean } | null = null;
  let enrolled = false;
  let openedSession: { sessionId: string; groupName: string; subject: string } | null = null;

  try {
    await db.$transaction(async (tx) => {
      // منع التكرار جوه الترانزاكشن (سباق موظفين): نفس الاسم المطبّع + نفس رقم موبايل
      const dup = await tx.student.findFirst({
        where: {
          centerId: user.centerId, status: { not: "ARCHIVED" },
          OR: [{ phone: phoneCheck.normalized }, { parentPhone: parentPhoneCheck.normalized }],
        },
        select: { id: true, name: true, code: true, phone: true, parentPhone: true },
      });
      if (dup && normalizeAr(dup.name) === normalizeAr(name) &&
          (dup.phone === phoneCheck.normalized || dup.parentPhone === parentPhoneCheck.normalized)) {
        ApiErrorDup(dup);
      }

      await assertStudentQuotaTx(tx, user.centerId);
      const st = await tx.student.create({
        data: {
          centerId: user.centerId, code, qrToken: generateQrToken(),
          name, phone: phoneCheck.normalized, parentName, parentPhone: parentPhoneCheck.normalized,
          gradeId, school: body.school?.trim() || null, status: "ACTIVE",
        },
      });
      createdStudent = { id: st.id, code: st.code, name: st.name, qrToken: st.qrToken };
      auditQueue.push({
        user, action: AUDIT.STUDENT_CREATED, entity: "STUDENT", entityId: st.id,
        after: { code: st.code, name: st.name, source: "reception" },
      });

      // التسجيل في المجموعة (لو محددة) — جوه نفس الترانزاكشن
      if (targetGroup) {
        // §8 سعة المجموعة — نفس المعاملة قبل الإنشاء
        const full = await groupsAtCapacity(tx, { centerId: user.centerId, groupIds: [targetGroup.id] });
        if (full.length > 0) {
          throw new ApiError(`المجموعة «${full[0].name}» كملت (${full[0].capacity} مقعد) — مفيش أماكن متاحة.`, 422);
        }
        try {
          await tx.studentGroup.create({
            data: { studentId: st.id, groupId: targetGroup.id, registeredBy: user.id },
          });
          enrolled = true;
          auditQueue.push({
            user, action: AUDIT.STUDENT_REGISTERED, entity: "STUDENT", entityId: st.id,
            after: { group: targetGroup.name, subject: targetGroup.subjectName, source: "reception" },
          });
        } catch {
          enrolled = true; // سباق نادر: قيد فريد — يبقى مسجل خلاص
        }
      }

      // الحضور + التحميل (لو مطلوب) — جوه نفس الترانزاكشن
      if (wantAttend) {
        let sessionId = sessionRow?.id ?? null;
        if (!sessionId && slotToOpen) {
          const dupe = await tx.sessionInstance.findFirst({ where: { centerId: user.centerId, date, scheduleId: slotToOpen.id } });
          if (dupe && dupe.status !== "OPEN") throw new ApiError("حصة المجموعة دي مش مفتوحة النهاردة.", 400);
          if (dupe) {
            sessionId = dupe.id;
            sessionRow = await loadSession(dupe.id);
          } else {
            // فحص التعارض اتعمل بره الترانزاكشن — القيد الفريد حصن السباق الأخير
            const created = await tx.sessionInstance.create({
              data: {
                centerId: user.centerId, groupId: slotToOpen.groupId, date, scheduleId: slotToOpen.id,
                startTime: slotToOpen.startTime, endTime: slotToOpen.endTime, room: slotToOpen.room,
                price: slotToOpen.group.sessionPrice, teacherPercent: slotToOpen.group.teacherPercent,
                studentSource: "ROSTER", status: "OPEN", openedBy: user.id,
              },
            });
            sessionId = created.id;
            sessionRow = await loadSession(created.id);
            openedSession = { sessionId: created.id, groupName: slotToOpen.group.name, subject: slotToOpen.group.subject.name };
            auditQueue.push({
              user, action: AUDIT.SESSION_OPENED, entity: "SESSION", entityId: created.id,
              after: { group: slotToOpen.group.name, date, startTime: slotToOpen.startTime, autoOpened: true },
              reason: "فتح تلقائي — تسجيل طالب جديد من شاشة الاستقبال",
            });
            teacherAutoQueue.push({ sessionId: created.id, teacher: slotToOpen.group.teacher });
          }
        }
        if (!sessionId || !sessionRow) throw new ApiError("تعذر تجهيز الحصة — جرب تاني.", 500);

        const subjectName = sessionRow.group?.subject.name ?? "حصة";
        await assertAttendanceMethodAllowed(user.centerId, attMethod);
        await assertAttendanceStatusAllowed(user.centerId, status);

        if (body.idemKey) {
          const byKey = await tx.attendance.findUnique({ where: { idemKey: String(body.idemKey) } });
          if (byKey && byKey.centerId === user.centerId) {
            attendResult = { sessionId, subject: subjectName, attendanceId: byKey.id, status: byKey.status, charged: byKey.charged ?? 0, alreadyAttended: true };
          }
        }
        if (!attendResult) {
          const existing = await tx.attendance.findUnique({
            where: { sessionId_studentId: { sessionId, studentId: st.id } },
          });
          if (existing) {
            attendResult = { sessionId, subject: subjectName, attendanceId: existing.id, status: existing.status, charged: existing.charged ?? 0, alreadyAttended: true };
          } else {
            const price = effectivePrice(null, null, sessionRow.price);
            const freeStatus = FREE_STATUSES.has(status);
            const exemption = freeStatus ? null : await activeExemptionFor(tx, {
              centerId: user.centerId, studentId: st.id,
              groupId: sessionRow.groupId!, subjectId: sessionRow.group?.subjectId ?? null, date: sessionRow.date,
            });
            const charge = freeStatus ? 0 : applyExemption(price, exemption);
            const att = await tx.attendance.create({
              data: {
                centerId: user.centerId, sessionId, studentId: st.id,
                status, charged: charge, recordedBy: user.id,
                idemKey: body.idemKey?.trim() || null, method: attMethod,
              },
            });
            if (charge > 0) {
              await tx.studentTransaction.create({
                data: {
                  centerId: user.centerId, studentId: st.id, sessionId,
                  type: "CHARGE", amount: -charge,
                  reason: chargeReasonWithExemption(`حصة ${subjectName}`, exemption),
                  createdBy: user.id,
                },
              });
            }
            attendResult = { sessionId, subject: subjectName, attendanceId: att.id, status, charged: charge, alreadyAttended: false };
            auditQueue.push({
              user, action: AUDIT.ATTENDANCE_RECORDED, entity: "ATTENDANCE", entityId: att.id,
              after: { student: st.name, session: subjectName, status, charged: charge, source: "reception-quick-register" },
            });
          }
        }
      }
    }, { timeout: 15000, maxWait: 10000 });
  } catch (e) {
    if (e instanceof DuplicateStudentSignal) {
      return ok({
        kind: "DUPLICATE",
        existing: e.existing,
        error: `الطالب ده مسجل خلاص: ${e.existing.name} (كود ${e.existing.code}) — سجّل حضوره بدل ما تعمل ملف تاني.`,
      });
    }
    throw e;
  }

  // ─────────────── ما بعد الترانزاكشن: أحداث + تدقيق + إشعارات ───────────────
  for (const a of auditQueue) await logAudit(a);
  // نسخة محلية بـcast صريح — الـCFA بتضيّق attendResult لـnever بعد الترانزاكشن
  const attendSnapshot = attendResult as { sessionId: string; subject: string; attendanceId: string; status: string; charged: number; alreadyAttended: boolean } | null;
  if (attendSnapshot && !attendSnapshot.alreadyAttended) {
    await recordAttendanceEvent({
      centerId: user.centerId, personType: "STUDENT",
      method: unifiedMethodFromTableMethod(attMethod), status,
      studentId: createdStudent!.id, displayName: createdStudent!.name, role: "STUDENT",
      sessionId: attendSnapshot.sessionId, metadata: { charged: attendSnapshot.charged, source: "reception-quick-register" },
    }).catch(() => {});
  }
  for (const t of teacherAutoQueue) {
    await autoTeacherAttendance({ centerId: user.centerId, sessionId: t.sessionId, teacher: t.teacher, openerName: user.name }).catch(() => {});
  }

  // تحذير تكرار ناعم (نفس نمط POST /api/students — توأم/إخوة بيتشاركوا رقم ولي أمر)
  const dupMatches = await db.student.findMany({
    where: {
      centerId: user.centerId, status: "ACTIVE", id: { not: createdStudent!.id },
      OR: [
        ...(phoneCheck.normalized ? [{ phone: phoneCheck.normalized }] : []),
        { parentPhone: parentPhoneCheck.normalized },
      ],
    },
    select: { id: true, name: true, code: true },
    take: 6,
  });
  const warnings = dupMatches.map((d) => `رقم موبايل مشترك مع: ${d.name} (كود ${d.code})`);

  return ok({
    kind: "CREATED",
    student: createdStudent,
    enrolled,
    openedSession: openedSession ?? undefined,
    attendance: attendResult,
    warnings,
  }, { status: 201 });
});

/** إشارة تكرار قوي — بتتحول لرد 409-style (kind: DUPLICATE) من غير ما الترانزاكشن يترك أثر */
class DuplicateStudentSignal extends Error {
  constructor(public existing: { id: string; name: string; code: string }) {
    super("duplicate-student");
  }
}
function ApiErrorDup(dup: { id: string; name: string; code: string }): never {
  throw new DuplicateStudentSignal(dup);
}
