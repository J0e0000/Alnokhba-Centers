import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireModule } from "@/lib/entitlements";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { generateStudentCodeInTx } from "@/lib/student-codes";
import { hasCapability } from "@/lib/center-capabilities";
import { hasPermission } from "@/lib/permissions";
import { logAudit, AUDIT } from "@/lib/audit";
import { normalizeDigits, validateOptionalPhone } from "@/lib/normalize";
import { studentBalance, groupsAtCapacity } from "@/lib/finance";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/students/[id] — full profile (tenant-scoped)
 *  تدقيق المرحلة 2 #6: الملف الكامل (تليفونات/رصيد/كشف حساب) محتاج صلاحية صريحة */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireCenterUser();
  if (!hasPermission(user, "VIEW_STUDENTS")) {
    throw new ApiError("عرض ملف الطالب محتاج صلاحية «عرض الطلاب» — كلّم المدير.", 403);
  }
  const { id } = await ctx.params;

  const student = await db.student.findFirst({
    where: { id, centerId: user.centerId },
    include: {
      grade: true,
      registrations: {
        include: {
          group: {
            include: {
              subject: true, grade: true, teacher: true,
              schedules: { where: { isActive: true } },
              _count: { select: { students: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!student) throw new ApiError("الطالب ده مش موجود في السنتر ده.", 404);

  const [balance, attendance, txns, paymentsAgg, recentNotifs, monthAttendance] = await Promise.all([
    studentBalance(student.id),
    db.attendance.findMany({
      where: { studentId: student.id },
      orderBy: { session: { date: "desc" } },
      take: 50,
      include: { session: { include: { group: { include: { subject: true } } } } },
    }),
    db.studentTransaction.findMany({
      where: { studentId: student.id },
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    db.studentTransaction.aggregate({ _sum: { amount: true }, where: { studentId: student.id, type: "PAYMENT" } }),
    // §11 تاريخ الإشعارات المرسلة للطالب (نفس الأعلاف اللي شايفها في البورتال) — للموظف في ملف الطالب
    db.studentNotification.findMany({
      where: { studentId: student.id },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, type: true, title: true, body: true, createdAt: true, readAt: true },
    }),
    // §11 نسبة الحضور آخر 30 يوم — نفس معادلة البورتال بالظبط (portalProgress)
    db.attendance.findMany({
      where: { studentId: student.id, createdAt: { gte: new Date(Date.now() - 30 * 86400000) }, session: { centerId: user.centerId, status: { not: "CANCELLED" } } },
      select: { status: true },
    }),
  ]);

  const monthPresent = monthAttendance.filter((a) => a.status === "PRESENT" || a.status === "LATE").length;
  const attendancePct = monthAttendance.length ? Math.round((monthPresent / monthAttendance.length) * 100) : null;

  // Per-subject attendance counts
  const subjectStats = student.registrations.map((r) => ({
    groupId: r.group.id,
    subject: r.group.subject.name,
    groupName: r.group.name,
    teacher: r.group.teacher?.name ?? "—",
    price: r.priceOverride ?? r.group.sessionPrice,
    isOverride: r.priceOverride !== null,
    status: r.status,
    attended: attendance.filter((a) => a.session.groupId === r.groupId).length,
    weeklyTimes: r.group.schedules.map((s) => ({ day: s.dayOfWeek, start: s.startTime, end: s.endTime, room: s.room })),
    classmates: r.group._count.students,
  }));

  // staff names — who recorded each transaction (printed on receipts)
  const staffIds = [...new Set(txns.map((t) => t.createdBy).filter(Boolean))];
  const staffMap = new Map<string, string>();
  if (staffIds.length) {
    const staffRows = await db.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } });
    for (const u of staffRows) staffMap.set(u.id, u.name);
  }

  return ok({
    student: {
      id: student.id, code: student.code, externalCode: student.externalCode, qrToken: student.qrToken, name: student.name,
      phone: student.phone, parentName: student.parentName, parentPhone: student.parentPhone,
      grade: student.grade?.name ?? null, school: student.school, status: student.status,
      subjects: student.subjects ? (() => { try { return JSON.parse(student.subjects) as string[]; } catch { return []; } })() : [],
      notes: student.notes, createdAt: student.createdAt,
      gradeId: student.gradeId,
    },
    balance,
    totalPaid: paymentsAgg._sum.amount ?? 0,
    totalCharged: txns.filter((t) => t.type === "CHARGE").reduce((a, t) => a + Math.abs(t.amount), 0),
    // §11 نسبة الحضور آخر 30 يوم (null لو مفيش حصص)
    attendancePct,
    // §11 آخر 20 إشعار وصلت للطالب (نفس الأعلاف — يعرف الموظف إيه اللي وصل فعلًا)
    notifications: recentNotifs,
    subjectStats,
    attendance: attendance.map((a) => ({
      id: a.id, date: a.session.date, startTime: a.session.startTime, status: a.status,
      subject: a.session.group?.subject.name ?? a.session.name ?? "حصة", charged: a.charged,
    })),
    transactions: txns.map((t) => ({
      id: t.id, type: t.type, amount: t.amount, method: t.method, reason: t.reason,
      createdAt: t.createdAt, sessionId: t.sessionId,
      byName: staffMap.get(t.createdBy) ?? null,
      hasReceipt: t.type === "PAYMENT",
    })),
  });
});

type PatchBody = {
  name?: string; phone?: string; parentName?: string; parentPhone?: string;
  gradeId?: string; school?: string; status?: string; notes?: string;
  subjects?: unknown; // §1 مواد الطالب (array أسماء)
  addGroupIds?: string[]; removeGroupIds?: string[];
  recode?: boolean; // إعادة توليد كود هرمي جديد (مدير فقط — عملية منفصلة متحكم بيها، الكود الأصلي بيتحفظ في التدقيق)
  // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي — مدير بس، فاضي = مسح
  externalCode?: string | null;
};

/** PATCH /api/students/[id] — update profile / registrations */
export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const user = await requireCenterUser();
  await requireModule(user.centerId, "students", user);
  const { id } = await ctx.params;
  const body = await readJson<PatchBody>(req);
  // صلاحية تعديل الطالب — سيرفري (spec §5): الـ UI بيخفي الزرار، والسيرفر بيفرضها هنا.
  // تغيير الحالة (من غير ACTIVE) يفضل للمدير بس زي ما كان.
  const editsAnyField = ["name", "phone", "parentName", "parentPhone", "school", "notes", "gradeId", "subjects"].some((k) => Object.prototype.hasOwnProperty.call(body as Record<string, unknown>, k));
  if (editsAnyField && !hasPermission(user, "EDIT_STUDENT")) {
    throw new ApiError("تعديل بيانات الطالب محتاج صلاحية «تعديل الطالب» — كلم مدير السنتر.", 403);
  }

  const student = await db.student.findFirst({ where: { id, centerId: user.centerId } });
  if (!student) throw new ApiError("الطالب ده مش موجود في السنتر ده.", 404);

  const before = {
    name: student.name, phone: student.phone, parentName: student.parentName,
    parentPhone: student.parentPhone, status: student.status, school: student.school, notes: student.notes,
  };

  const data: Record<string, string | null> = {};
  if (body.name !== undefined) {
    const name = normalizeDigits(body.name).replace(/\s+/g, " ").trim();
    if (name.length < 5) throw new ApiError("اكتب اسم الطالب كامل (3 أسماء على الأقل).");
    data.name = name;
  }
  if (body.phone !== undefined) {
    if (!String(body.phone).trim()) data.phone = null;
    else {
      const c = validateOptionalPhone(String(body.phone), "رقم موبايل الطالب");
      if (!c.ok) throw new ApiError(c.error);
      data.phone = c.normalized || null;
    }
  }
  if (body.parentName !== undefined) {
    if (!String(body.parentName).trim()) throw new ApiError("اسم ولي الأمر مطلوب.");
    data.parentName = String(body.parentName).trim();
  }
  if (body.parentPhone !== undefined) {
    if (!String(body.parentPhone).trim()) throw new ApiError("رقم موبايل ولي الأمر مطلوب.");
    const c = validateOptionalPhone(String(body.parentPhone), "رقم موبايل ولي الأمر");
    if (!c.ok) throw new ApiError(c.error);
    data.parentPhone = c.normalized;
  }
  if (body.school !== undefined) data.school = body.school?.trim() || null;
  if (body.notes !== undefined) data.notes = body.notes?.trim() || null;
  // §1: مواد الطالب — تحديث من ملف الطالب (array أسماء، فاضي = مسح)
  if (body.subjects !== undefined) {
    if (!Array.isArray(body.subjects)) throw new ApiError("المواد لازم تكون قايمة أسماء.", 400);
    const names = [...new Set(body.subjects.map((s: unknown) => String(s).replace(/\s+/g, " ").trim().slice(0, 40)).filter(Boolean))].slice(0, 10);
    data.subjects = names.length ? JSON.stringify(names) : null;
  }
  if (body.status !== undefined) {
    if (!["ACTIVE", "PAUSED", "ARCHIVED"].includes(body.status)) throw new ApiError("حالة الطالب مش معروفة.");
    if (body.status !== "ACTIVE" && !hasPermission(user, "ARCHIVE_STUDENT")) {
      throw new ApiError("تغيير حالة الطالب (أرشفة/إيقاف) محتاجة صلاحية أرشفة — مش عندك.", 403);
    }
    data.status = body.status;
  }
  // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي — مدير بس، فريد جوه السنتر،
  // والرفض لو متكرر بيقول اسم الطالب اللي أخده. فاضي ("") = مسح الكود الخارجي.
  if (body.externalCode !== undefined) {
    if (user.role !== "MANAGER") {
      throw new ApiError("الكود الخارجي للمدير بس.", 403);
    }
    const extRaw = normalizeDigits(String(body.externalCode ?? "")).replace(/\s+/g, "").trim();
    if (!extRaw) {
      data.externalCode = null;
    } else {
      if (!/^[0-9A-Za-z-]{2,20}$/.test(extRaw)) {
        throw new ApiError("الكود الخارجي لازم من 2 لـ 20 خانة (حروف إنجليزي وأرقام وشرطة بس) — زي: 2024-078.");
      }
      const extExists = await db.student.findFirst({
        where: { centerId: user.centerId, externalCode: extRaw, id: { not: student.id } },
        select: { name: true, code: true },
      });
      if (extExists) {
        throw new ApiError(`الكود الخارجي ${extRaw} مستخدم بالفعل للطالب «${extExists.name}» (كود داخلي ${extExists.code}) — مش ممكن تتكرر.`);
      }
      data.externalCode = extRaw;
    }
  }
  if (body.gradeId !== undefined) {
    const grade = await db.grade.findFirst({ where: { id: body.gradeId, centerId: user.centerId } });
    if (!grade) throw new ApiError("المرحلة دي مش موجودة.");
    data.gradeId = body.gradeId;
  }

  // §5 الكود الدائم مش بيتغير مع تغيير المرحلة — إعادة التوليد عملية منفصلة صريحة (recode) للمدير بس
  let recodeResult: { oldCode: string; newCode: string } | null = null;
  if (body.recode) {
    if (user.role !== "MANAGER") throw new ApiError("إعادة توليد كود الطالب للمدير بس.", 403);
    const targetGradeId = (data.gradeId as string | undefined) ?? student.gradeId;
    const hierEnabled = await hasCapability(user.centerId, "hierarchical_codes"); // بره المعاملة
    const res = await db.$transaction(async (tx) => {
      const gen = await generateStudentCodeInTx(tx, user.centerId, targetGradeId, { hierarchical: hierEnabled });
      if (gen.hierarchical === false) {
        throw new ApiError("فعّل «أكواد الطلاب الهرمية» واضبط بادئة الصف الأول — غير كده مفيش معنى لإعادة التوليد.", 422);
      }
      await tx.student.update({ where: { id: student.id }, data: { code: gen.code } });
      return { oldCode: student.code, newCode: gen.code };
    });
    recodeResult = res;
  }

  await db.$transaction(async (tx) => {
    if (Object.keys(data).length) {
      await tx.student.update({ where: { id: student.id }, data: data as never });
    }
    // Group registrations
    if (Array.isArray(body.addGroupIds) && body.addGroupIds.length) {
      const groups = await tx.group.findMany({ where: { id: { in: body.addGroupIds.map(String) }, centerId: user.centerId } });
      // قيد الصف (مراجعة 28/12 13:45-٢): مجموعات صف تاني مرفوضة سيرفريًا —
      // لو الصف اتغير في نفس الطلب، الصف الجديد هو المرجع (تحديث الطالب حصل فوق في نفس المعاملة).
      const effectiveGradeId = (data.gradeId as string | undefined) ?? student.gradeId;
      const wrongGrade = groups.find((g) => effectiveGradeId && g.gradeId !== effectiveGradeId);
      if (wrongGrade) {
        const gGrade = await tx.grade.findUnique({ where: { id: wrongGrade.gradeId }, select: { name: true } });
        const sGrade = effectiveGradeId ? await tx.grade.findUnique({ where: { id: effectiveGradeId }, select: { name: true } }) : null;
        throw new ApiError(
          `مجموعة «${wrongGrade.name}» بتاعة «${gGrade?.name ?? "صف تاني"}» والطالب في «${sGrade?.name ?? "صف مش مسجل"}» — ممنوع التسجيل في مجموعة صف تاني.`,
          422,
        );
      }
      // §8 سعة المجموعة — الفحص جوه نفس المعاملة قبل الإنشاء/التفعيل
      // (عضوية الطالب الحالية مش بتتحسب ضداه — إعادة تفعيل CANCELLED بياخد مقعد جديد)
      const full = await groupsAtCapacity(tx, {
        centerId: user.centerId,
        groupIds: groups.map((g) => g.id),
        excludeStudentId: student.id,
      });
      if (full.length > 0) {
        throw new ApiError(`المجموعة «${full[0].name}» كملت (${full[0].capacity} مقعد) — مفيش أماكن متاحة.`, 422);
      }
      for (const g of groups) {
        await tx.studentGroup.upsert({
          where: { studentId_groupId: { studentId: student.id, groupId: g.id } },
          create: { studentId: student.id, groupId: g.id, registeredBy: user.id },
          update: { status: "ACTIVE" },
        });
      }
    }
    if (Array.isArray(body.removeGroupIds) && body.removeGroupIds.length) {
      // صلاحية إلغاء التسجيل الممنوحة بقت بتشتغل فعليًا (تدقيق المرحلة 2 — #4)
      if (!hasPermission(user, "CANCEL_SUBSCRIPTION")) throw new ApiError("إلغاء تسجيل طالب من مجموعة محتاج صلاحية إلغاء تسجيل — مش عندك.", 403);
      await tx.studentGroup.updateMany({
        where: { studentId: student.id, groupId: { in: body.removeGroupIds.map(String) } },
        data: { status: "CANCELLED" },
      });
    }
  });

  await logAudit({
    user,
    action: AUDIT.STUDENT_UPDATED,
    entity: "STUDENT",
    entityId: student.id,
    before,
    after: { ...data, ...(recodeResult ? { codeReassigned: `${recodeResult.oldCode} → ${recodeResult.newCode}` } : {}) },
  });

  if (recodeResult) {
    await logAudit({
      user,
      action: AUDIT.STUDENT_CODE_REASSIGNED,
      entity: "STUDENT",
      entityId: student.id,
      before: { code: recodeResult.oldCode },
      after: { code: recodeResult.newCode, note: "الكود الأصلي محفوظ في التدقيق — المعرف الدائم كان بتاعه" },
    });
  }

  return ok({ ok: true, ...(recodeResult ? { code: recodeResult.newCode, oldCode: recodeResult.oldCode } : {}) });
});
