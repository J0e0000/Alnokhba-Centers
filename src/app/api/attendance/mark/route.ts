import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, canRegisterStudents, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { studentBalance, effectivePrice, activeExemptionFor, groupsAtCapacity } from "@/lib/finance";
import { applyExemption, chargeReasonWithExemption } from "@/lib/finance-exemption";
import { hasPermission } from "@/lib/permissions";
import { notifyStudentsAttendance } from "@/lib/notify";
import { queueParentMessage } from "@/lib/parent-notify";
import { assertAttendanceMethodAllowed, assertAttendanceStatusAllowed, recordAttendanceEvent, unifiedMethodFromTableMethod } from "@/lib/attendance-core";
import { getNegativeLimitPi } from "@/lib/wallet-limits";

export const dynamic = "force-dynamic";

const ATT_LABEL: Record<string, string> = { PRESENT: "حاضر", LATE: "متأخر", EXCUSED: "بعذر" };

type MarkBody = {
  studentId?: string;
  sessionId?: string;
  status?: "PRESENT" | "LATE" | "EXCUSED";
  registerGroup?: boolean; // orange-flow: also register the student into the session group
  idemKey?: string; // مفتاح idempotency (مزامنة أوفلاين) — نفس المفتاح = نفس الحضور
  bulk?: boolean; // التحضير المعكوس: علّم كل المسجلين اللي لسه محضروش
  studentIds?: string[]; // (bulk) قائمة اختيارية — لو مش موجودة: كل المسجلين النشطين
  // طريقة التسجيل للحوكمة (spec §3): MANUAL افتراضي — شاشة المسح تبعت QR_SCAN
  method?: "MANUAL" | "QR_SCAN" | "SESSION_QR";
  // C Wallet: خصم صريح من رصيد الطالب (باستر) في نفس ترانزاكشن الحضور —
  // مية بالمية اختياري: مفيش خصم تلقائي أبداً، والسيرفر بيتحقق من الرصيد جوه الـ tx (concurrent-safe).
  walletAmount?: number;
};

/**
 * POST /api/attendance/mark — record attendance + charge inside one DB transaction.
 * Idempotent per (session, student) AND per idemKey; race-safe via unique constraints.
 *
 * bulk=true → التحضير المعكوس: علّم كل المسجلين في المجموعة اللي لسه محضروش
 * دفعة واحدة (المعلم بيشطب الغايبين بس بدل ما يمسح 30 طالب واحد واحد).
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  const body = await readJson<MarkBody>(req);

  const sessionId = String(body.sessionId ?? "");
  const attMethod = ["MANUAL", "QR_SCAN", "SESSION_QR"].includes(body.method ?? "") ? body.method! : "MANUAL";
  // بوابة قدرات المركز: كل طريقة حضور محتاج قدرتها مفعّلة (name_attendance / static_qr / dynamic_qr)
  await assertAttendanceMethodAllowed(user.centerId, attMethod);

  // ============================= BULK =============================
  if (body.bulk) {
    const session = await db.sessionInstance.findFirst({
      where: { id: sessionId, centerId: user.centerId },
      include: { group: { include: { subject: true, teacher: { select: { name: true } } } } },
    });
    if (!session) throw new ApiError("الحصة دي مش موجودة.", 404);
    if (session.status === "CLOSED") throw new ApiError("الحصة دي مقفولة — مينفعش تعلّم حضور فيها.", 400);
    if (session.status === "CANCELLED") throw new ApiError("الحصة دي ملغاة.", 400);
    // الحضور المفتوح (بدون كشف): مفيش مسجلين نعلّمهم — التسجيل من الـ QR بس (spec §15)
    if (session.studentSource === "OPEN" || !session.groupId) {
      throw new ApiError("الحصة دي حضور مفتوح — مفيش كشف مستهدف للتحضير الجماعي. الحضور بيتسجل من الـ QR بس.", 400);
    }

    // المسجلين النشطين في المجموعة
    const regs = await db.studentGroup.findMany({
      where: { groupId: session.groupId, status: "ACTIVE" },
      include: { student: { select: { id: true, name: true, code: true, status: true, grade: { select: { name: true } } } } },
    });

    // فلترة: مش مؤرشف + (كلهم أو القائمة المطلوبة) + لسه محضروش
    const wanted = new Set(Array.isArray(body.studentIds) ? body.studentIds.map(String) : null);
    const existing = await db.attendance.findMany({
      where: { sessionId, studentId: { in: regs.map((r) => r.student.id) } },
      select: { studentId: true },
    });
    const attendedSet = new Set(existing.map((e) => e.studentId));

    const toMark = regs.filter((r) =>
      r.student.status !== "ARCHIVED" &&
      (wanted.size === 0 || wanted.has(r.student.id)) &&
      !attendedSet.has(r.student.id),
    );

    if (toMark.length === 0) {
      return ok({ marked: 0, alreadyAttended: attendedSet.size, skipped: 0, totalCharge: 0, students: [] });
    }

    const totalCharge = await db.$transaction(async (tx) => {
      let sum = 0;
      for (const r of toMark) {
        const price = effectivePrice(r.priceOverride, null, session.price);
        // المعفى (§8.5): بيقرا جوه الـ tx — الإعفاء الساري لحظة التنفيذ هو اللي بيحسم
        const ex = await activeExemptionFor(tx, {
          centerId: user.centerId, studentId: r.student.id,
          groupId: session.groupId, subjectId: session.group?.subjectId ?? null, date: session.date,
        });
        const charge = applyExemption(price, ex); // PRESENT — الخصم بعد المعفى
        await tx.attendance.create({
          data: {
            centerId: user.centerId, sessionId, studentId: r.student.id,
            status: "PRESENT", charged: charge, recordedBy: user.id, method: attMethod,
          },
        });
        if (charge > 0) {
          await tx.studentTransaction.create({
            data: {
              centerId: user.centerId, studentId: r.student.id, sessionId,
              type: "CHARGE", amount: -charge,
              reason: chargeReasonWithExemption(`حصة ${session.group?.subject.name ?? ""} (تحضير جماعي)`, ex),
              createdBy: user.id,
            },
          });
        }
        sum += charge;
      }
      return sum;
    }, { timeout: 15000, maxWait: 10000 });

    // أحداث الحضور الموحدة (طريقة واحدة لكل الأشخاص) — للطريقة/التدقيق
    await Promise.all(toMark.map((r) => recordAttendanceEvent({
      centerId: user.centerId,
      personType: "STUDENT",
      method: unifiedMethodFromTableMethod(attMethod),
      status: "PRESENT",
      studentId: r.student.id,
      displayName: r.student.name,
      role: "STUDENT",
      sessionId,
      metadata: { bulk: true, charged: effectivePrice(r.priceOverride, null, session.price) },
    })));

    await logAudit({
      user,
      action: AUDIT.ATTENDANCE_RECORDED,
      entity: "SESSION",
      entityId: sessionId,
      after: {
        bulk: true,
        marked: toMark.length,
        totalCharge,
        students: toMark.map((r) => r.student.name),
      },
      reason: `تحضير جماعي — ${session.group?.subject.name ?? ""}`,
    });

    // إشعار لكل الطلاب اللي اتسجل حضورهم النهاردة (بورتال + Web Push)
    void notifyStudentsAttendance(
      user.centerId,
      toMark.map((r) => r.student.id),
      "تم تسجيل حضورك ✅",
      `حصة ${session.group?.subject.name ?? ""} — حضورك اتحسب بنجاح. بالتوفيق!`,
    ).catch(() => {});

    // بنود المالك 28/12 (بند ٧): رسالة حضور لولي الأمر — جاهزة للتسليم اليدوي،
    // بمفتاح منع تكرار فريد (attendance:<sessionId>:<studentId>) — مفيش إرسال آلي
    const parentPhones = new Map(
      (await db.student.findMany({
        where: { id: { in: toMark.map((r) => r.student.id) } },
        select: { id: true, parentPhone: true },
      })).map((s) => [s.id, s.parentPhone]),
    );
    for (const r of toMark) {
      void queueParentMessage({
        centerId: user.centerId, studentId: r.student.id, kind: "attendance",
        dedupeKey: `attendance:${sessionId}:${r.student.id}`,
        studentName: r.student.name, parentPhone: parentPhones.get(r.student.id) ?? null,
        subject: session.group?.subject.name ?? "", teacher: session.group?.teacher?.name ?? null,
        sessionTime: `${session.startTime}-${session.endTime}`, centerName: user.center?.name ?? "",
        createdBy: user.id,
      }).catch(() => {});
    }

    return ok({
      marked: toMark.length,
      alreadyAttended: attendedSet.size,
      totalCharge,
      students: toMark.map((r) => ({ id: r.student.id, name: r.student.name, code: r.student.code })),
    });
  }

  // ============================= SINGLE =============================
  const studentId = String(body.studentId ?? "");
  const status = ["PRESENT", "LATE", "EXCUSED"].includes(body.status ?? "") ? body.status! : "PRESENT";
  // بوابة قدرات المركز: حالة «متأخر» محتاجة قدرة late_checkin مفعّلة
  await assertAttendanceStatusAllowed(user.centerId, status);

  const session = await db.sessionInstance.findFirst({
    where: { id: sessionId, centerId: user.centerId },
    include: { group: { include: { subject: true, teacher: { select: { name: true } } } } },
  });
  if (!session) throw new ApiError("الحصة دي مش موجودة.", 404);
  if (session.status === "CLOSED") throw new ApiError("الحصة دي مقفولة — مينفعش تعدل فيها. المدير بس يقدر يفتحها تاني.");
  if (session.status === "CANCELLED") throw new ApiError("الحصة دي ملغاة.", 400);
  // الحضور المفتوح مالوش مجموعة — التحضير اليدوي/التسجيل الفوري مش منطبق عليه
  if (session.studentSource === "OPEN" || !session.groupId) {
    throw new ApiError("الحصة دي حضور مفتوح — الحضور بيتسجل من الـ QR بس (اسم + كود)، ومن غير كشف.", 400);
  }

  const student = await db.student.findFirst({
    where: { id: studentId, centerId: user.centerId },
    include: { registrations: { where: { status: "ACTIVE" } } },
  });
  if (!student) throw new ApiError("الطالب ده مش موجود في السنتر ده.", 404);
  if (student.status === "ARCHIVED") throw new ApiError("الطالب ده مؤرشف — مينفعش يسجل حضور.");

  let registration = student.registrations.find((r) => r.groupId === session.groupId) ?? null;

  // قرار منتج (2026-11-19): الحضور ميحبسش على تسجيل المجموعة — لو مرحلة الطالب
  // (اللي بيشمل الشعبة عمليًا: عربي/لغات بيتسجلوا صف منفصل) متطابقة مع مجموعة
  // الحصة، بيتسجل في المجموعة تلقائيًا ويتحضر في نفس العملية. الـ explicit
  // registerGroup (البرتقالي) لسه شغال زي ما هو لأي حالة تانية.
  const gradeMatch = !registration
    && !!session.group?.gradeId && !!student.gradeId
    && student.gradeId === session.group.gradeId;

  // Orange flow: register on the fly (explicit) — or automatically on grade match
  if (!registration && (body.registerGroup || gradeMatch)) {
    if (!canRegisterStudents(user)) {
      throw new ApiError(
        gradeMatch
          ? "حضور بمطابقة المرحلة محتاج صلاحية «تسجيل طلاب» — كلّم المدير أو خد الصلاحية."
          : "تسجيل طالب في مجموعة جديدة — المدير أو موظف مصرح له بس.",
        403,
      );
    }
    // §8 سعة المجموعة قبل التسجيل الفوري (نفس نقطة الحماية زي باقي مسارات التسجيل)
    if (session.groupId) {
      const full = await groupsAtCapacity(db, { centerId: user.centerId, groupIds: [session.groupId] });
      if (full.length > 0) {
        throw new ApiError(`المجموعة «${full[0].name}» كملت (${full[0].capacity} مقعد) — مفيش أماكن متاحة للتسجيل الفوري.`, 422);
      }
    }
    registration = await db.studentGroup.create({
      data: { studentId: student.id, groupId: session.groupId, registeredBy: user.id },
    }).catch(() => {
      throw new ApiError("الطالب مسجل في المجموعة دي قبل كده.", 409);
    });
    await logAudit({
      user,
      action: AUDIT.STUDENT_REGISTERED,
      entity: "STUDENT",
      entityId: student.id,
      after: { group: session.group?.name ?? "", subject: session.group?.subject.name ?? "", autoGradeMatch: gradeMatch || undefined },
      reason: gradeMatch ? "تسجيل تلقائي — مرحلة الطالب متطابقة مع مجموعة الحصة" : undefined,
    });
  }

  if (!registration) {
    throw new ApiError("الطالب مش مسجل في المجموعة دي — سجله الأول.", 409);
  }

  const price = effectivePrice(registration.priceOverride, null, session.price);
  const exemption = status === "EXCUSED" ? null : await activeExemptionFor(db, {
    centerId: user.centerId, studentId,
    groupId: session.groupId, subjectId: session.group?.subjectId ?? null, date: session.date,
  });
  const charge = status === "EXCUSED" ? 0 : applyExemption(price, exemption); // excused attendance is not charged

  // C Wallet الصريح (زرار محفظة اختياري) — لو مش موجود، بند ٧ من برومبت الإصلاح شغال:
  // تمن الحصة بيتخصم أوتوماتيك من المحفظة أول ما الحضور يتسجل، من غير تأكيد ولا بوب-أب.
  const walletWanted = Math.max(0, Math.floor(Number(body.walletAmount ?? 0)));
  if (walletWanted > 0 && charge <= 0) {
    throw new ApiError("مفيش تحميل على الحصة دي — مفيش حاجة تتخصم من المحفظة.");
  }
  if (walletWanted > charge) throw new ApiError("مبلغ المحفظة أكبر من سعر الحصة — اقلّله.");

  // بند ٢ (٣٠ ديسمبر): الحضور مايتوقفش أبدًا عشان فلوس — اللي بيتحكم فيه حد السالب
  // هو العرض والخصم بس: المستحق فوق الحد بيتحسب من الرصيد بعد التسجيل وبيظهر أحمر
  // في كشف الطالب وآخر العمليات، وبيتقاص أول ما الرصيد يتشحن.
  const negativeLimitPi = charge > 0 ? await getNegativeLimitPi(user.centerId) : 0;

  const result = await db.$transaction(async (tx) => {
    // idemKey (مزامنة أوفلاين): نفس المفتاح = نفس الحضور من غير خصم تاني
    if (body.idemKey) {
      const byKey = await tx.attendance.findUnique({ where: { idemKey: String(body.idemKey) } });
      if (byKey && byKey.centerId === user.centerId) {
        const prevWallet = await tx.studentTransaction.findFirst({
          where: { studentId, sessionId, type: "PAYMENT", method: "WALLET" },
          orderBy: { createdAt: "desc" },
        });
        return { alreadyAttended: true, attendance: byKey, charged: byKey.charged ?? 0, walletDeducted: prevWallet ? Math.abs(prevWallet.amount) : 0 };
      }
    }
    const existing = await tx.attendance.findUnique({
      where: { sessionId_studentId: { sessionId, studentId } },
    });
    if (existing) {
      const prevWallet = await tx.studentTransaction.findFirst({
        where: { studentId, sessionId, type: "PAYMENT", method: "WALLET" },
        orderBy: { createdAt: "desc" },
      });
      return { alreadyAttended: true, attendance: existing, charged: existing.charged ?? 0, walletDeducted: prevWallet ? Math.abs(prevWallet.amount) : 0 };
    }
    const attendance = await tx.attendance.create({
      data: {
        centerId: user.centerId, sessionId, studentId, status, charged: charge, recordedBy: user.id,
        idemKey: body.idemKey?.trim() || null, method: attMethod,
      },
    });
    if (charge > 0) {
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId, sessionId, type: "CHARGE",
          amount: -charge, reason: chargeReasonWithExemption(`حصة ${session.group?.subject.name ?? ""}`, exemption), createdBy: user.id,
        },
      });
    }
    // ===== خصم المحفظة (بند ٧ من برومبت الإصلاح — تلقائي) أو C Wallet الصريح:
    // ① الصريح (walletWanted) = نمط السداد القديم زي ما هو.
    // ② التلقائي (بند ٧): أول ما الحضور يتسجل وتبقى للطالب حصة مستحقة، تمن الحصة
    //    بيتخصم من رصيد المحفظة الموجب على طول — من غير تأكيد ولا بوب-أب —
    //    ومش بيتحسب كاش في خزنة اليوم (قيود method WALLET).
    //    الرصيد مش كافي؟ بيتخصم المتاح والباقي بيفضل CHARGE معلق = «مستحق عليه».
    // نمط القيدين المثبت للدفتر: PAYMENT(+W) سداد متسجل + ADJUSTMENT(−W) خصم من الرصيد —
    // الصافي على الرصيد: −W بس — مفيش مضاعفة، والتاريخ واضح. =====
    let walletDeducted = 0;
    if (charge > 0) {
      const agg = await tx.studentTransaction.aggregate({
        where: { studentId }, _sum: { amount: true },
      });
      // المجموع بيضم CHARGE الحصة اللي كتبناه فوق — الرصيد المتاح للمحفظة
      // هو الرصيد القديم قبل الحصة = المجموع + التحميل (سباق جهازين بيتأمّن بالترتيب)
      const available = Math.max((agg._sum.amount ?? 0) + charge, 0);
      // الصريح: لازم رصيد كافي زي القديم بالحرف (الرفض جوه نفس الـtx عشان سباق جهازين ميتخدعوش)
      if (walletWanted > 0 && walletWanted > available) {
        throw new ApiError(`رصيد المحفظة ${fmtPi(available)} ج بس — مش كفاية لخصم ${fmtPi(walletWanted)} ج.`, 409);
      }
      walletDeducted = walletWanted > 0
        ? walletWanted // الصريح: زي ما الموظف طلب بالحرف
        : Math.min(available, charge); // التلقائي: المتاح أو تمن الحصة، الأقل
      if (walletDeducted > 0) {
        await tx.studentTransaction.create({
          data: {
            centerId: user.centerId, studentId, sessionId, type: "PAYMENT",
            amount: walletDeducted, method: "WALLET",
            reason: walletWanted > 0
              ? `سداد جزئي من محفظة C — حصة ${session.group?.subject.name ?? ""}`
              : `سداد تلقائي من المحفظة — حصة ${session.group?.subject.name ?? ""}`, createdBy: user.id,
          },
        });
        await tx.studentTransaction.create({
          data: {
            centerId: user.centerId, studentId, sessionId: null, type: "ADJUSTMENT",
            amount: -walletDeducted, method: "WALLET",
            reason: walletWanted > 0
              ? `خصم من محفظة C (رصيد سابق) — حصة ${session.group?.subject.name ?? ""}`
              : `خصم تمن الحصة من المحفظة (تلقائي) — حصة ${session.group?.subject.name ?? ""}`, createdBy: user.id,
          },
        });
      }
    }
    return { alreadyAttended: false, attendance, charged: charge, walletDeducted };
  }, { timeout: 15000, maxWait: 10000 });

  if (!result.alreadyAttended) {
    await recordAttendanceEvent({
      centerId: user.centerId,
      personType: "STUDENT",
      method: unifiedMethodFromTableMethod(attMethod),
      status,
      studentId,
      displayName: student.name,
      role: "STUDENT",
      sessionId,
      metadata: { charged: result.charged },
    });
    await logAudit({
      user,
      action: AUDIT.ATTENDANCE_RECORDED,
      entity: "ATTENDANCE",
      entityId: result.attendance.id,
      after: { student: student.name, session: session.group?.subject.name ?? "", status, charged: charge },
    });

    // إشعار الطالب بحضوره (بورتال + Web Push)
    void notifyStudentsAttendance(
      user.centerId, [studentId],
      "تم تسجيل حضورك ✅",
      `حصة ${session.group?.subject.name ?? ""} — حالة حضورك: ${ATT_LABEL[status] ?? status}.`,
    ).catch(() => {});

    // بنود المالك 28/12 (بند ٧): رسالة حضور لولي الأمر — يدوي، بمفتاح منع تكرار فريد
    void queueParentMessage({
      centerId: user.centerId, studentId, kind: "attendance",
      dedupeKey: `attendance:${sessionId}:${studentId}`,
      studentName: student.name, parentPhone: student.parentPhone,
      subject: session.group?.subject.name ?? "", teacher: session.group?.teacher?.name ?? null,
      sessionTime: `${session.startTime}-${session.endTime}`, centerName: user.center?.name ?? "",
      createdBy: user.id,
    }).catch(() => {});
  }

  const balance = await studentBalance(studentId);
  // بند ٢: المستحق فوق الحد المسموح — الفرق اللي عدّى حد السالب بعد تسجيل الحضور.
  // قيمة محسوبة من الرصيد لحظة بلحظة (مش قيد مخزّن) — أول ما الرصيد يتشحن بتقل لحد ما تتصفر.
  const overLimitPi = Math.max(-balance - negativeLimitPi, 0);
  return ok({
    alreadyAttended: result.alreadyAttended,
    charged: result.charged,
    // C Wallet: اللي اتفعل فعلاً (بيتقص على الرصيد داخل الـ tx) + الرصيد بعد العملية
    walletDeducted: result.walletDeducted ?? 0,
    balance,
    amountDue: Math.max(-balance, 0),
    // بند ٢: «مستحق فوق الحد» — بيوصل للشاشات عشان الرسالة تتبدل من الرفض لتنبيه
    overLimitPi,
    overLimit: overLimitPi > 0,
    negativeLimitPi,
    studentName: student.name,
    status: result.attendance.status,
    // id سجل الحضور — عشان زرار التراجع في «سجل الطابور» يشتغل من أي شاشة (حتى من غير كشف مفتوح)
    attendanceId: result.attendance.id,
  });
});

/** تنسيق بسترات للرسائل */
function fmtPi(p: number): string {
  return (p / 100).toFixed(2).replace(/\.00$/, "");
}

/** DELETE /api/attendance/mark — مسح الرصد (⟲): حذف صف الحضور وعكس التحميل بنفس دقة تسجيله.
 *  دي خطوة «مسح الرصد» في مسار الحصص المنقول من المنصة الأساسية — الطالب بيرجع «لم يُرصد».
 *  الحصة المفتوحة: أي موظف سنتر (زي POST). المقفولة: المدير بس (زي PATCH). */
export const DELETE = handler(async (req: Request) => {
  const user = await requireCenterUser();
  // مسح الرصد بيعكس فلوس (CHARGE) — لازم صلاحية تعديل الحضور زي الـ PATCH (تدقيق المرحلة 2)
  if (!hasPermission(user, "EDIT_ATTENDANCE")) {
    throw new ApiError("مفيش عندك صلاحية مسح الرصد — كلّم المدير.", 403);
  }
  const url = new URL(req.url);
  const id = String(url.searchParams.get("attendanceId") ?? "");
  if (!id) throw new ApiError("حدد سجل الحضور.", 400);

  const att = await db.attendance.findFirst({
    where: { id, centerId: user.centerId },
    include: { session: { include: { group: { include: { subject: true } } } }, student: true },
  });
  if (!att) throw new ApiError("سجل الحضور ده مش موجود.", 404);
  if (att.session.status === "CLOSED" && user.role !== "MANAGER") {
    throw new ApiError("الحصة مقفولة — مسح الرصد للمدير بس.", 403);
  }
  if (att.session.status === "CANCELLED") throw new ApiError("الحصة دي ملغاة.", 400);

  const wasCharged = att.charged ?? 0;
  // بند ٧: سداد المحفظة التلقائي/الصريح اللي اتحصّل على الحصة دي — المبلغ بيرجع للمحفظة تلقائيًا في نفس اللحظة
  const walletTxns = await db.studentTransaction.findMany({
    where: { studentId: att.studentId ?? "", sessionId: att.sessionId, type: "PAYMENT", method: "WALLET", amount: { gt: 0 } },
    select: { amount: true },
  });
  const walletPaid = walletTxns.reduce((s, t) => s + t.amount, 0);
  await db.$transaction(async (tx) => {
    await tx.attendance.delete({ where: { id } });
    if (wasCharged > 0 && att.studentId) {
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: att.studentId, sessionId: att.sessionId,
          type: "CHARGE", amount: wasCharged, // عكس التحميل — قيد موجب بيرجّع الرصيد
          reason: `مسح رصد حصة (${att.session.group?.subject.name ?? ""})`,
          createdBy: user.id,
        },
      });
    }
    // بند ٧: عكس خصم المحفظة بقيدين معاكسين (صافيهما صفر على الرصيد مع عكس التحميل فوق —
    // والنتيجة النهائية: رصيد الطالب بيرجع بالحرف لقيمته قبل الحضور):
    // ① PAYMENT سالب = إلغاء السداد المتسجل على الحصة دي · ② ADJUSTMENT موجب = رجوع الفلوس للمحفظة
    if (walletPaid > 0 && att.studentId) {
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: att.studentId, sessionId: att.sessionId,
          type: "PAYMENT", amount: -walletPaid, method: "WALLET",
          reason: `إلغاء سداد المحفظة — مسح رصد حصة (${att.session.group?.subject.name ?? ""})`, createdBy: user.id,
        },
      });
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: att.studentId, sessionId: null,
          type: "ADJUSTMENT", amount: walletPaid, method: "WALLET",
          reason: `رجوع رصيد للمحفظة — مسح رصد حصة (${att.session.group?.subject.name ?? ""})`, createdBy: user.id,
        },
      });
    }
  });

  await logAudit({
    user,
    action: AUDIT.ATTENDANCE_UPDATED,
    entity: "ATTENDANCE",
    entityId: id,
    before: { status: att.status, charged: wasCharged },
    after: { status: "REMOVED", charged: 0 },
    reason: `مسح رصد — ${att.student?.name ?? att.studentName ?? ""}`,
  });

  return ok({ ok: true, reversed: wasCharged, walletRestored: walletPaid });
});

/** PATCH /api/attendance/mark — update attendance status (manager, or before session close) */
export const PATCH = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (!hasPermission(user, "EDIT_ATTENDANCE")) {
    throw new ApiError("تعديل الحضور محتاج صلاحية «تعديل الحضور» — كلم مدير السنتر.", 403);
  }
  const body = await readJson<{ attendanceId?: string; status?: string }>(req);
  const id = String(body.attendanceId ?? "");
  const status = String(body.status ?? "");
  if (!["PRESENT", "LATE", "EXCUSED"].includes(status)) throw new ApiError("حالة الحضور دي مش معروفة.");
  // بوابة قدرات المركز: حالة «متأخر» محتاجة قدرة late_checkin
  await assertAttendanceStatusAllowed(user.centerId, status);

  const att = await db.attendance.findFirst({
    where: { id, centerId: user.centerId },
    include: { session: { include: { group: { include: { subject: true } } } }, student: true },
  });
  if (!att) throw new ApiError("سجل الحضور ده مش موجود.", 404);
  if (att.session.status === "CLOSED" && user.role !== "MANAGER") {
    throw new ApiError("الحصة مقفولة — التعديل للمدير بس.", 403);
  }

  // ===== عدالة الفلوس: تغيير الحالة بيلغي/يرجّع التحميل بنفس دقة تسجيل الحضور =====
  const wasCharged = att.charged ?? 0;
  let newCharged = wasCharged;
  let reversal: number | null = null;
  let recharge: number | null = null;

  if (status === "EXCUSED" && wasCharged > 0) {
    // كان متحمّل واتغيّر لاعتذار → إلغاء التحميل بقيد موجب في دفتر الحساب
    newCharged = 0;
    reversal = wasCharged;
  } else if (status !== "EXCUSED" && wasCharged === 0 && att.status === "EXCUSED") {
    // كان اعتذار (مجاني) واتغيّر لحاضر/متأخر → التحميل بيرجع بسعر الحصة الحالي
    const reg = att.studentId && att.session.groupId
      ? await db.studentGroup.findFirst({
          where: { studentId: att.studentId, groupId: att.session.groupId, status: "ACTIVE" },
          select: { priceOverride: true },
        })
      : null;
    const price = effectivePrice(reg?.priceOverride ?? null, null, att.session.price);
    if (price > 0) {
      newCharged = price;
      recharge = price;
    }
  }

  // بند ٧: عكس خصم المحفظة (لما الحصة تبقى اعتذار) أو خصم جديد (لما التحميل يرجع)
  const walletRestored = reversal && reversal > 0 && att.studentId
    ? (await db.studentTransaction.findMany({
        where: { studentId: att.studentId, sessionId: att.sessionId, type: "PAYMENT", method: "WALLET", amount: { gt: 0 } },
        select: { amount: true },
      })).reduce((s, t) => s + t.amount, 0)
    : 0;

  await db.$transaction(async (tx) => {
    await tx.attendance.update({ where: { id }, data: { status, charged: newCharged } });
    if (reversal && reversal > 0 && att.studentId) {
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: att.studentId, sessionId: att.sessionId,
          type: "CHARGE", amount: reversal,
          reason: `إلغاء تحميل حصة (${att.session.group?.subject.name ?? ""}) — اعتذار`,
          createdBy: user.id,
        },
      });
    }
    // بند ٧: اعتذار = المبلغ بيرجع للمحفظة في نفس اللحظة (بنفس نمط عكس المسح)
    if (walletRestored > 0 && att.studentId) {
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: att.studentId, sessionId: att.sessionId,
          type: "PAYMENT", amount: -walletRestored, method: "WALLET",
          reason: `إلغاء سداد المحفظة — تحويل الحصة لاعتذار (${att.session.group?.subject.name ?? ""})`, createdBy: user.id,
        },
      });
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: att.studentId, sessionId: null,
          type: "ADJUSTMENT", amount: walletRestored, method: "WALLET",
          reason: `رجوع رصيد للمحفظة — تحويل الحصة لاعتذار (${att.session.group?.subject.name ?? ""})`, createdBy: user.id,
        },
      });
    }
    if (recharge && recharge > 0 && att.studentId) {
      await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId: att.studentId, sessionId: att.sessionId,
          type: "CHARGE", amount: -recharge,
          reason: `حصة ${att.session.group?.subject.name ?? ""} (بعد تعديل الحضور)`,
          createdBy: user.id,
        },
      });
      // بند ٧: التحميل رجع → الخصم التلقائي من المحفظة شغال برضه بنفس القاعدة
      const agg = await tx.studentTransaction.aggregate({ where: { studentId: att.studentId }, _sum: { amount: true } });
      const available = Math.max((agg._sum.amount ?? 0) + recharge, 0);
      const deduct = Math.min(available, recharge);
      if (deduct > 0) {
        await tx.studentTransaction.create({
          data: {
            centerId: user.centerId, studentId: att.studentId, sessionId: att.sessionId,
            type: "PAYMENT", amount: deduct, method: "WALLET",
            reason: `سداد تلقائي من المحفظة — حصة ${att.session.group?.subject.name ?? ""} (بعد تعديل الحضور)`, createdBy: user.id,
          },
        });
        await tx.studentTransaction.create({
          data: {
            centerId: user.centerId, studentId: att.studentId, sessionId: null,
            type: "ADJUSTMENT", amount: -deduct, method: "WALLET",
            reason: `خصم تمن الحصة من المحفظة (تلقائي) — حصة ${att.session.group?.subject.name ?? ""}`, createdBy: user.id,
          },
        });
      }
    }
  });

  await logAudit({
    user,
    action: AUDIT.ATTENDANCE_UPDATED,
    entity: "ATTENDANCE",
    entityId: id,
    before: { status: att.status, charged: wasCharged },
    after: { status, charged: newCharged },
    reason: `الطالب ${att.student?.name ?? att.studentName ?? ""}`,
  });

  // إشعار الطالب بتغيير حالة حضوره (للطالب الحقيقي بس — الحضور المفتوح مفيش حساب)
  if (att.studentId) {
    void notifyStudentsAttendance(
      user.centerId, [att.studentId],
      "تحديث حالة الحضور",
      `حصة ${att.session.group?.subject.name ?? ""} — حالة حضورك بقت: ${ATT_LABEL[status] ?? status}.`,
    ).catch(() => {});
  }

  return ok({ ok: true });
});
