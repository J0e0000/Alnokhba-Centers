import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { NextResponse } from "next/server";
import { requireCenterUser, requireManager, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { queueParentMessage } from "@/lib/parent-notify";
import { sessionEconomics } from "@/lib/finance";
import { hasPermission, canRequest } from "@/lib/permissions";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/sessions/[id] — session detail: attendance list + economics (pre-close summary) */
export const GET = handler(async (_req: Request, ctx: Ctx) => {
  const user = await requireCenterUser();
  const { id } = await ctx.params;

  const session = await db.sessionInstance.findFirst({
    where: { id, centerId: user.centerId },
    include: {
      group: { include: { subject: true, grade: true, teacher: true } },
      attendance: {
        include: { student: { select: { id: true, name: true, code: true, status: true, phone: true, parentPhone: true } } },
        orderBy: { createdAt: "desc" },
      },
    },
  });
  if (!session) throw new ApiError("الحصة دي مش موجودة.", 404);

  const open = session.studentSource === "OPEN"; // حضور مفتوح — مفيش كشف ولا غياب (spec §15)
  const econ = await sessionEconomics(session.id);

  // أسماء اللي سجّلوا الخروج — بتتعرض جنب وقت الخروج في الكشوف («سجّل الخروج: فلان»)
  const checkerIds = [...new Set(session.attendance.map((a) => a.checkedOutBy).filter((x): x is string => !!x))];
  const checkerNames = checkerIds.length > 0
    ? await db.user.findMany({ where: { id: { in: checkerIds } }, select: { id: true, name: true } })
    : [];
  const checkerNameById = new Map(checkerNames.map((u) => [u.id, u.name]));

  // Registered students not yet attended (للكشف بس — الغياب مُشتق من المجموعة، مش بيتخزن ولا ليه زرار)
  let absent: { studentId: string; name: string; code: string; phone: string | null; parentPhone: string | null }[] = [];
  if (!open && session.groupId) {
    const registered = await db.studentGroup.findMany({
      where: { groupId: session.groupId, status: "ACTIVE", student: { status: "ACTIVE" } },
      include: { student: { select: { id: true, name: true, code: true, phone: true, parentPhone: true } } },
    });
    const attendedIds = new Set(session.attendance.map((a) => a.studentId).filter(Boolean) as string[]);
    absent = registered.filter((r) => !attendedIds.has(r.studentId)).map((r) => ({
      studentId: r.student.id, name: r.student.name, code: r.student.code,
      phone: r.student.phone, parentPhone: r.student.parentPhone,
    }));
  }

  return ok({
    session: {
      id: session.id, date: session.date, startTime: session.startTime, endTime: session.endTime,
      room: session.room, status: session.status,
      subject: session.group?.subject.name ?? session.name ?? "حصة",
      grade: session.group?.grade.name ?? "—",
      groupName: session.group?.name ?? "—", teacher: session.group?.teacher?.name ?? "—",
      price: session.price, teacherPercent: session.teacherPercent,
      studentSource: session.studentSource, studentCodeLength: session.studentCodeLength,
      allowUnregistered: session.allowUnregistered,
      // وقت البداية الفعلي = لحظة فتح الحصة
      openedAt: session.status !== "CANCELLED" ? session.createdAt.toISOString() : null,
      closedAt: session.closedAt,
    },
    economics: econ,
    attendance: session.attendance.map((a) => ({
      id: a.id, studentId: a.studentId,
      // الحضور المفتوح/غير المسجلين: الاسم/الكود الخام من الـ snapshot — الطلاب الحقيقيين زي ما هم
      name: a.student?.name ?? a.studentName ?? "طالب", code: a.student?.code ?? a.studentCode ?? "—",
      unregistered: a.studentId === null,
      status: a.status, charged: a.charged, at: a.createdAt,
      method: a.method,
      // بند ١ من برومبت الإصلاح: حالة الطالب مع الصف — المؤرشف يظهر بشارة «مؤرشف» وزراراته مقفولة
      studentStatus: a.student?.status ?? null,
      // الخروج (check-out): وقت الخروج الفعلي + مين سجّله + المصدر — null = لسه جوه
      checkoutAt: a.checkoutAt,
      checkedOutByName: a.checkedOutBy ? checkerNameById.get(a.checkedOutBy) ?? null : null,
      checkoutSource: a.checkoutSource,
      phone: a.student?.phone ?? null, parentPhone: a.student?.parentPhone ?? null,
      riskScore: a.riskScore,
      riskFlags: a.riskFlags ? ((): string[] => { try { return JSON.parse(a.riskFlags) as string[]; } catch { return []; } })() : [],
    })),
    absent,
  });
});

/** POST /api/sessions/[id] — actions: close | cancel | reopen (manager) */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const body = await readJson<{ action?: string; reason?: string; confirm?: boolean }>(req);

  if (body.action === "close") {
    // Close can be done by manager OR receptionist (spec: "authorized user presses قفل الحصة")
    const user = await requireCenterUser();
    // صلاحية قفل الحصص على السيرفر — القفل بيثبت حسابات ومستحقات (تدقيق المرحلة 2)
    if (!hasPermission(user, "END_SESSION")) {
      throw new ApiError("مفيش عندك صلاحية قفل الحصص — كلّم المدير.", 403);
    }
    const session = await db.sessionInstance.findFirst({
      where: { id, centerId: user.centerId },
      include: {
        group: { include: { subject: true, teacher: true } },
        attendance: { select: { studentId: true } },
      },
    });
    if (!session) throw new ApiError("الحصة دي مش موجودة.", 404);
    if (session.status !== "OPEN") throw new ApiError("الحصة دي مش مفتوحة أصلاً.");

    const open = session.studentSource === "OPEN";

    // الطلاب المسجلين في المجموعة النشطين اللي لسه متسجلش لهم حضور — نفس اشتقاق الكشف في detail (GET)
    let pendingCount = 0;
    if (!open && session.groupId) {
      const attendedIds = new Set(session.attendance.map((a) => a.studentId).filter(Boolean) as string[]);
      const registered = await db.studentGroup.findMany({
        where: { groupId: session.groupId, status: "ACTIVE", student: { status: "ACTIVE" } },
        select: { studentId: true },
      });
      pendingCount = registered.filter((r) => !attendedIds.has(r.studentId)).length;
    }
    // طلب تأكيد صريح لو في طلاب مش متسجلين — القفل من غير confirm بيرجع 409 الأول (409 = القرار لسه محتاج تأكيد)
    if (pendingCount > 0 && body.confirm !== true) {
      return NextResponse.json({ error: "الحصة فيها طلاب مش متسجلين", pendingCount }, { status: 409 });
    }

    const econFull = await sessionEconomics(session.id);
    // بنود المالك 28/12 (الجزء التاني بند ١-٤ + بند ٥): القفل يكتب نفس رقم sessionMoney بالظبط —
    // إعادة فتح وقفل تاني بنفس البيانات = نفس الرقم. الأجر الثابت لو أكبر من الإيراد بيتقص
    // على الإيراد وسطر اليومية بيسجل الفرق — مفيش رقم سالب على السنتر من غير ما يبان.
    const teacherEarned = Math.min(econFull.teacherEarned, econFull.revenue);
    const teacherOverpay = econFull.teacherEarned - teacherEarned;
    const centerNet = econFull.revenue - teacherEarned;
    const econ = { ...econFull, teacherShare: teacherEarned, centerShare: centerNet };

    await db.$transaction(async (tx) => {
      await tx.sessionInstance.update({
        where: { id },
        data: {
          status: "CLOSED", closedBy: user.id, closedAt: new Date(),
          presentCount: open
            ? (await tx.attendance.count({ where: { sessionId: id } })) // الحضور المفتوح = عدد الصفوف المسجلة
            : econ.presentCount,
          totalRevenue: econ.totalRevenue,
          teacherShare: econ.teacherShare,
          centerShare: econ.centerShare,
        },
      });
      // بند ٤ من برومبت الإصلاح: عند القفل لو المستخدم ما حطش فلوس في الصندوق
      // (الخزنة مش مفتوحة) — رصيد البداية صفر تلقائيًا والعد يبدأ من صفر:
      // مفيش منع ولا طلب إدخال رقم — يومية القاهرة بتتفتح لوحدها بصفر لو مش موجودة.
      await tx.cashDay.upsert({
        where: { centerId_date: { centerId: user.centerId, date: session.date } },
        create: { centerId: user.centerId, date: session.date, openingCash: 0, openedBy: user.id },
        update: {}, // موجودة؟ ميلمسش رصيدها المُدخل يدويًا
      });
      // الحضور المفتوح: مفيش حسابات (سعر 0 → مفيش مستحقات/إيراد) — بنسجل القفل في التدقيق بس
      if (!open) {
        if (session.group?.teacherId && econ.teacherShare > 0) {
          await tx.teacherSettlement.create({
            data: {
              centerId: user.centerId, teacherId: session.group.teacherId, sessionId: session.id,
              type: "EARNED", amount: econ.teacherShare, date: session.date,
              note: `حصة ${session.group.subject.name} ${session.date}`, createdBy: user.id,
            },
          });
        }
        // بنود المالك 28/12 (بند ٥): أجر أكبر من الإيراد — الفرق بيتسجل سطر يومية واضح
        if (!open && teacherOverpay > 0) {
          await tx.centerTransaction.create({
            data: {
              centerId: user.centerId, type: "TEACHER_SHARE", amount: teacherOverpay,
              date: session.date, note: `أجر مدرس أكبر من إيراد الحصة — الفرق المسجل صفر مستحق (بند ٥)`,
              refType: "SESSION", refId: session.id, createdBy: user.id,
            },
          });
        }
        await tx.centerTransaction.createMany({
          data: [
            { centerId: user.centerId, type: "SESSION_REVENUE", amount: econ.totalRevenue, date: session.date, note: `إيراد حصة ${session.group?.subject.name ?? ""}`, refType: "SESSION", refId: session.id, createdBy: user.id },
            { centerId: user.centerId, type: "TEACHER_SHARE", amount: -econ.teacherShare, date: session.date, note: `نصيب المدرس ${session.group?.teacher?.name ?? ""}`, refType: "SESSION", refId: session.id, createdBy: user.id },
          ],
        });
      }
    });

    await logAudit({
      user,
      action: AUDIT.SESSION_CLOSED,
      entity: "SESSION",
      entityId: session.id,
      after: open
        ? { mode: "OPEN", recorded: econ.presentCount }
        : { ...econ, pendingCount }, // كام طالب كان مش متسجلين وقت القفل (قرار القفل بيصير بعد تأكيد صريح لو العدد > 0)
    });

    return ok({ closed: true, economics: econ, mode: open ? "OPEN" : "ROSTER" });
  }

  if (body.action === "cancel") {
    // صلاحية مباشرة (CANCEL_SESSION) — المدير دايمًا معاه. اللي معندهوش يقدّم طلب موافقة.
    const user = await requireCenterUser();
    if (!hasPermission(user, "CANCEL_SESSION")) {
      throw new ApiError(
        canRequest(user, "SESSION_CANCEL")
          ? "ممعك صلاحية إلغاء الحصة مباشرة — قدّم طلب موافقة للمدير من شاشة الحصة."
          : "إلغاء الحصة للمدير بس.",
        403,
      );
    }
    const reason = String(body.reason ?? "").trim();
    if (reason.length < 3) {
      throw new ApiError("لازم تكتب سبب إلغاء الحصة (بيتحفظ في سجل العمليات).");
    }
    const session = await db.sessionInstance.findFirst({ where: { id, centerId: user.centerId } });
    if (!session) throw new ApiError("الحصة دي مش موجودة.", 404);
    if (session.status === "CLOSED") throw new ApiError("الحصة مقفولة ومعاها حسابات — مينفعش تتلغي.");
    if (session.status === "CANCELLED") throw new ApiError("الحصة دي متلغاة خلاص.", 409);
    await db.sessionInstance.update({ where: { id }, data: { status: "CANCELLED" } });
    await logAudit({ user, action: AUDIT.SESSION_CANCELLED, entity: "SESSION", entityId: id, reason });

    // بنود المالك 28/12 (بند ٩): رسالة إلغاء لكل ولي أمر طالب مسجل مع المدرس —
    // المصدر: مجموعات المدرس الشغالة كلها (مش مجموعة الحصة بس) + الطالب النشط.
    // رسالة واحدة لكل طالب حتى لو عنده أكتر من مجموعة مع نفس المدرس — ومفتاح
    // cancel:<sessionId>:<studentId> بيمنع التكرار. الحصة من غير مجموعة
    // (حضور مفتوح): الرسايل لحضور الحصة نفسه بس. تسليم يدوي زي ٧/٨.
    let messagesPrepared = 0;
    try {
      const when = `${session.date} ${session.startTime}-${session.endTime}`;
      const subjectName = session.name ?? ""; // للحصة المفتوحة
      let targets: { studentId: string; studentName: string; parentPhone: string | null; subject: string; teacher: string | null }[] = [];
      if (session.groupId) {
        const full = await db.sessionInstance.findFirst({
          where: { id, centerId: user.centerId },
          select: { group: { select: { subject: { select: { name: true } }, teacher: { select: { name: true } }, teacherId: true } } },
        });
        const teacherId = full?.group?.teacherId ?? null;
        const subject = full?.group?.subject.name ?? "";
        const teacherName = full?.group?.teacher?.name ?? null;
        // مجموعات المدرس الشغالة كلها — والطالب النشط المسجل فيها (مميز: طالب في مجموعتين بيتحسب مرة)
        if (teacherId) {
          const teacherGroups = await db.group.findMany({
            where: { centerId: user.centerId, teacherId, isActive: true },
            select: { id: true },
          });
          const regs = await db.studentGroup.findMany({
            where: { groupId: { in: teacherGroups.map((g) => g.id) }, status: "ACTIVE", student: { status: "ACTIVE" } },
            select: { studentId: true, student: { select: { name: true, parentPhone: true } } },
          });
          const seen = new Set<string>();
          for (const r of regs) {
            if (seen.has(r.studentId)) continue;
            seen.add(r.studentId);
            targets.push({ studentId: r.studentId, studentName: r.student.name, parentPhone: r.student.parentPhone, subject, teacher: teacherName });
          }
        } else {
          // مجموعة من غير مدرس — أولياء أمور مجموعة الحصة نفسها
          const regs = await db.studentGroup.findMany({
            where: { groupId: session.groupId, status: "ACTIVE", student: { status: "ACTIVE" } },
            select: { studentId: true, student: { select: { name: true, parentPhone: true } } },
          });
          targets = regs.map((r) => ({ studentId: r.studentId, studentName: r.student.name, parentPhone: r.student.parentPhone, subject, teacher: null }));
        }
      } else {
        // حضور مفتوح — الحاضرون بس
        const atts = await db.attendance.findMany({
          where: { sessionId: id },
          select: { studentId: true, student: { select: { name: true, parentPhone: true } } },
        });
        targets = atts.filter((a) => a.student).map((a) => ({ studentId: a.studentId!, studentName: a.student!.name, parentPhone: a.student!.parentPhone, subject: subjectName || "حصة", teacher: null }));
      }
      for (const t of targets) {
        const res = await queueParentMessage({
          centerId: user.centerId, studentId: t.studentId, kind: "cancel",
          dedupeKey: `cancel:${id}:${t.studentId}`,
          studentName: t.studentName, parentPhone: t.parentPhone,
          subject: t.subject, teacher: t.teacher,
          sessionTime: when, centerName: user.center?.name ?? "", reason,
          createdBy: user.id,
        });
        if (res) messagesPrepared += 1;
      }
    } catch { // الرسايل مابتوقفش الإلغاء أبدًا
    }

    return ok({ cancelled: true, messagesPrepared });
  }

  if (body.action === "reopen") {
    // Manager-only reversal: voids the settlement via a reversing entry (never delete)
    const user = await requireManager();
    const session = await db.sessionInstance.findFirst({
      where: { id, centerId: user.centerId },
      include: { group: { include: { subject: true, teacher: true } } },
    });
    if (!session) throw new ApiError("الحصة دي مش موجودة.", 404);
    if (session.status !== "CLOSED") throw new ApiError("الحصة دي مش مقفولة.");

    const reason = String(body.reason ?? "").trim();
    if (reason.length < 3) throw new ApiError("لازم تكتب سبب إعادة فتح الحصة (بيتحفظ في السجل).");

    await db.$transaction(async (tx) => {
      await tx.sessionInstance.update({
        where: { id },
        data: { status: "OPEN", closedBy: null, closedAt: null, presentCount: null, totalRevenue: null, teacherShare: null, centerShare: null },
      });
      const settlement = await tx.teacherSettlement.findFirst({ where: { sessionId: session.id, type: "EARNED" } });
      if (settlement) {
        await tx.teacherSettlement.create({
          data: {
            centerId: user.centerId, teacherId: settlement.teacherId, sessionId: session.id,
            type: "EARNED", amount: -settlement.amount, date: session.date,
            note: `عكس مستحقات (إعادة فتح الحصة) — ${reason}`, createdBy: user.id,
          },
        });
      }
      await tx.centerTransaction.createMany({
        data: [
          { centerId: user.centerId, type: "ADJUSTMENT", amount: -(session.totalRevenue ?? 0), date: session.date, note: `عكس إيراد (إعادة فتح الحصة) — ${reason}`, refType: "SESSION", refId: session.id, createdBy: user.id },
          { centerId: user.centerId, type: "ADJUSTMENT", amount: (session.teacherShare ?? 0), date: session.date, note: `عكس نصيب مدرس (إعادة فتح) — ${reason}`, refType: "SESSION", refId: session.id, createdBy: user.id },
        ],
      });
    });

    await logAudit({
      user, action: AUDIT.SESSION_REOPENED, entity: "SESSION", entityId: id,
      before: { status: "CLOSED" }, after: { status: "OPEN" }, reason,
    });
    return ok({ reopened: true });
  }

  throw new ApiError("العملية دي مش معروفة.");
});
