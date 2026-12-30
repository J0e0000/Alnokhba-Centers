import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getCenterCapabilities } from "@/lib/center-capabilities";
import { todayStr, cairoDateStr } from "@/lib/normalize";
import { buildCardStats, isLiveNow, markResourceOverlaps, windowsFromConfig, slotPhase, payStateFor, walkinRoleAllowed, walkinModeFrom, displayStatus } from "@/lib/reception-core";

export const dynamic = "force-dynamic";

const DEFAULT_ROSTER_PAGE = 80;
const MAX_ROSTER_PAGE = 200;

type CardBase = {
  kind: "SESSION" | "SLOT";
  id: string;
  sessionId: string | null;
  scheduleSlotId: string | null;
  groupId: string;
  groupName: string;
  subject: string;
  subjectId: string | null;
  grade: string;
  gradeId: string | null;
  teacher: string | null;
  teacherId: string | null;
  room: string | null;
  startTime: string;
  endTime: string;
  status: "OPEN" | "CLOSED" | "SCHEDULED";
  phase: string;
  live: boolean;
  price: number;
  firstAttendanceAt: string | null;
};

type RosterRow = {
  studentId: string;
  name: string;
  code: string;
  studentStatus: string;
  attendanceId: string | null;
  attStatus: string | null;
  // العرض القياسي بدون تصنيف «متأخر» — LATE التاريخي بيتعرض حاضر + وقت الدخول بيوضح
  attDisplay: string | null;
  charged: number | null;
  checkInAt: string | null;
  checkoutAt: string | null;
  recordedBy: string | null;
  // حالة الدفع من الليدجر — مؤشر مبسط بره الكارت، والمبالغ جوه الحصة بس
  payState: "PAID" | "PARTIAL" | "UNPAID" | "EXEMPT" | "NONE";
  payDue: number | null;
  payPaid: number | null;
};

/**
 * GET /api/reception/sessions — كروت حصص الاستقبال (§4 + §2 الاستقبال الذكي).
 * ------------------------------------------------------------
 * - الحصص المجدولة بتظهر لوحدها لما نوافذ الحضور تفتح (rec_auto_detect + config) —
 *   من غير ضغطة «فتح حصة»، وبعد ما تفتح فعلًا بقت OPEN بحياتها الخاصة.
 * - كل كارت: إحصائيات (حاضر يشمل التاريخي «متأخر»/بعذر/غائب/لم يُسجل — صفر غياب تلقائي)
 *   + كشف مقسم صفحات + مؤشر دفع مبسط لكل طالب (المبالغ بصلاحية مالية بس).
 * - الميزات المرخصة (features) بترجع مع الرد — الواجهة بتتكيف والمصدر سيرفر.
 * - ?sessionId=... → تحديث كارت واحد بس بعد أي عملية (من غير إعادة تحميل الكل).
 */
export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (!hasPermission(user, "VIEW_STUDENTS")) {
    throw new ApiError("كشوف الحضور محتاجة صلاحية «عرض الطلاب» — كلّم المدير يوزّها لك.", 403);
  }
  const url = new URL(req.url);
  const date = url.searchParams.get("date") || todayStr();
  const gradeId = url.searchParams.get("gradeId") ?? "";
  const subjectId = url.searchParams.get("subjectId") ?? "";
  const teacherId = url.searchParams.get("teacherId") ?? "";
  const groupId = url.searchParams.get("groupId") ?? "";
  const singleId = url.searchParams.get("sessionId") ?? "";
  const rosterPage = Math.max(1, parseInt(url.searchParams.get("rosterPage") ?? "1", 10) || 1);
  const rosterPageSize = Math.min(MAX_ROSTER_PAGE, Math.max(10, parseInt(url.searchParams.get("rosterPageSize") ?? String(DEFAULT_ROSTER_PAGE), 10) || DEFAULT_ROSTER_PAGE));

  // القدرات والنوافذ — مصدر واحد (كتالوج مشترك) وبتتقري بكاش 30 ثانية → التغيير بيسري فورًا
  const caps = await getCenterCapabilities(user.centerId);
  const windows = windowsFromConfig(caps.rec_auto_detect.config);
  const canSeeAmounts = hasPermission(user, "VIEW_STUDENT_FINANCIAL_STATUS");
  const canRecordPayment = hasPermission(user, "RECORD_PAYMENT");
  const canEditAttendance = hasPermission(user, "EDIT_ATTENDANCE");

  // دقايق الآن بتوقيت القاهرة
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const [nh, nm] = f.format(new Date()).split(":").map(Number);
  const nowMin = nh * 60 + nm;

  const groupFilter: { gradeId?: string; subjectId?: string; teacherId?: string } = {};
  if (gradeId) groupFilter.gradeId = gradeId;
  if (subjectId) groupFilter.subjectId = subjectId;
  if (teacherId) groupFilter.teacherId = teacherId;

  const single = singleId
    ? await db.sessionInstance.findFirst({
        where: { id: singleId, centerId: user.centerId },
        include: { group: { include: { subject: true, grade: true, teacher: true } } },
      })
    : null;
  if (singleId && !single) throw new ApiError("الحصة دي مش موجودة.", 404);

  const sessions = single
    ? [single]
    : await db.sessionInstance.findMany({
        where: {
          centerId: user.centerId, date,
          studentSource: { not: "OPEN" }, // حضور مفتوح بدون كشف — مش كارت استقبال
          groupId: { not: null },
          ...(groupId ? { groupId } : {}),
          ...(Object.keys(groupFilter).length ? { group: groupFilter } : {}),
        },
        include: { group: { include: { subject: true, grade: true, teacher: true } } },
        orderBy: { startTime: "asc" },
      });

  // الحصص المجدولة حسب الجدول — بتظهر تلقائيًا داخل نافذة التسجيل (§2A/§2C).
  // rec_auto_detect مقفولة → مفيش اقتراحات تلقائية خالص (الموظف يفتح يدوي من الجدول).
  // الحصة الملغاة مش بتحجب اقتراحها (قابلة للإحياء) — الفحص يستثني الملغاة.
  const slots = single
    ? []
    : await db.scheduleSlot.findMany({
        where: {
          centerId: user.centerId,
          dayOfWeek: new Date(`${date}T12:00:00Z`).getUTCDay(),
          isActive: true,
          ...(groupId ? { groupId } : {}),
          ...(Object.keys(groupFilter).length ? { group: groupFilter } : {}),
        },
        include: { group: { include: { subject: true, grade: true, teacher: true } } },
        orderBy: { startTime: "asc" },
      });
  const unmaterialized = caps.rec_auto_detect.enabled
    ? slots
        .filter((s) => !sessions.some((x) => x.scheduleId === s.id && x.status !== "CANCELLED"))
        // §6 المجموعات تفضل ظاهرة كل اليوم — مراقبة مستمرة مش جدول بيخفي:
        // حتى اللي عدّت نافذتها (GONE) بتفضل ظاهرة (phase بيوصل للواجهة عشان تتخفت)
        // والموظف يقدر يفتحها ويسجل فيها لحد ما يقفلها بنفسه يدويًا.
    : [];

  const sessionGroupIds = sessions.map((s) => s.groupId).filter(Boolean) as string[];
  const slotGroupIds = unmaterialized.map((s) => s.groupId).filter(Boolean) as string[];
  const groupIds = [...new Set([...sessionGroupIds, ...slotGroupIds])];

  // إجمالي المسجلين النشطين لكل مجموعة + صفوف الكشف
  const regCounts = new Map<string, number>();
  const regsByGroup = new Map<string, { studentId: string; name: string; code: string; studentStatus: string }[]>();
  if (groupIds.length) {
    const regs = await db.studentGroup.findMany({
      // بند ٢ من برومبت الإصلاح — العدّاد الموحد: تسجيل ACTIVE لطالب ACTIVE —
      // نفس معيار كارت المجموعة في شاشة المجموعات (academics) عشان الأرقام تتساوى
      // في كارت الطالب وكارت المجموعة (120 ≠ 119 كان طالب موقوف مؤقتاً بيتعد هنا بس).
      where: { groupId: { in: groupIds }, status: "ACTIVE", student: { status: "ACTIVE" } },
      include: { student: { select: { id: true, name: true, code: true, status: true } } },
      orderBy: { student: { name: "asc" } },
    });
    for (const r of regs) {
      const list = regsByGroup.get(r.groupId) ?? [];
      list.push({ studentId: r.student.id, name: r.student.name, code: r.student.code, studentStatus: r.student.status });
      regsByGroup.set(r.groupId, list);
    }
    for (const [gid, list] of regsByGroup) regCounts.set(gid, list.length);
    for (const gid of groupIds) if (!regCounts.has(gid)) regCounts.set(gid, 0);
  }

  // صفوف الحضور لكل حصص القايمة (استعلام واحد)
  const attBySession = new Map<string, Map<string, { attendanceId: string; status: string; charged: number | null; createdAt: Date; checkoutAt: Date | null; recordedBy: string | null }>>();
  if (sessionGroupIds.length) {
    const atts = await db.attendance.findMany({
      where: { sessionId: { in: sessions.map((s) => s.id) }, studentId: { not: null } },
      select: { id: true, sessionId: true, studentId: true, status: true, charged: true, createdAt: true, checkoutAt: true, recordedBy: true },
    });
    for (const a of atts) {
      const m = attBySession.get(a.sessionId) ?? new Map<string, { attendanceId: string; status: string; charged: number | null; createdAt: Date; checkoutAt: Date | null; recordedBy: string | null }>();
      m.set(a.studentId!, { attendanceId: a.id, status: a.status, charged: a.charged, createdAt: a.createdAt, checkoutAt: a.checkoutAt, recordedBy: a.recordedBy });
      attBySession.set(a.sessionId, m);
    }
  }

  // الليدجر المالي للحصص — due/paid لكل (حصة، طالب) من StudentTransaction مباشرة
  // (من غير أي overwrite — المصدر هو القيود نفسها). المبالغ بصلاحية مالية بس.
  // حالة الدفع (المؤشر) لكل الموظفين المرخصين بعرض الطلاب (§7) —
  // أما المبالغ نفسها (due/paid) فتظهر فقط بصلاحية مالية
  const ledger = new Map<string, { due: number; paid: number }>();
  if (sessionGroupIds.length) {
    const txns = await db.studentTransaction.findMany({
      // StudentTransaction.studentId إجباري في الموديل — مفيش فلتر null هنا
      where: { sessionId: { in: sessions.map((s) => s.id) }, type: { in: ["CHARGE", "PAYMENT"] } },
      select: { studentId: true, sessionId: true, type: true, amount: true },
    });
    for (const t of txns) {
      const k = `${t.sessionId}:${t.studentId}`;
      const cur = ledger.get(k) ?? { due: 0, paid: 0 };
      if (t.type === "CHARGE" && t.amount < 0) cur.due += -t.amount;
      if (t.type === "PAYMENT" && t.amount > 0) cur.paid += t.amount;
      ledger.set(k, cur);
    }
  }

  function buildCard(
    base: Omit<CardBase, "sessionId" | "scheduleSlotId" | "id" | "status" | "firstAttendanceAt"> & { sessionId: string | null; scheduleSlotId: string | null; id: string; status: CardBase["status"]; firstAttendanceAt: Date | null },
  ) {
    const rosterAll = regsByGroup.get(base.groupId) ?? [];
    const attMap = base.sessionId ? attBySession.get(base.sessionId) : undefined;
    const markedRows = [...(attMap?.values() ?? [])];
    const stats = buildCardStats(regCounts.get(base.groupId) ?? rosterAll.length, markedRows);
    // إحصائيات الدفع للحصة كاملة (مش الصفحة بس) — من الليدجر لكل صفوف الحضور
    const payCounts = { paid: 0, partial: 0, unpaid: 0, exempt: 0 };
    if (base.sessionId) {
      for (const [studentId, a] of attMap ?? []) {
        const l = ledger.get(`${base.sessionId}:${studentId}`);
        const ps = payStateFor({ attStatus: a.status, charged: a.charged ?? null, due: l?.due ?? 0, paid: l?.paid ?? 0 });
        if (ps === "PAID") payCounts.paid++;
        else if (ps === "PARTIAL") payCounts.partial++;
        else if (ps === "UNPAID") payCounts.unpaid++;
        else if (ps === "EXEMPT") payCounts.exempt++;
      }
    }
    const start = (rosterPage - 1) * rosterPageSize;
    const page = rosterAll.slice(start, start + rosterPageSize).map((r) => {
      const a = attMap?.get(r.studentId);
      const l = base.sessionId ? ledger.get(`${base.sessionId}:${r.studentId}`) : undefined;
      const due = canSeeAmounts ? (l?.due ?? a?.charged ?? 0) : null;
      const paid = canSeeAmounts ? (l?.paid ?? 0) : null;
      void 0;
      return {
        studentId: r.studentId,
        name: r.name,
        code: r.code,
        studentStatus: r.studentStatus,
        attendanceId: a?.attendanceId ?? null,
        attStatus: a?.status ?? null,
        attDisplay: a ? displayStatus(a.status) : null,
        charged: a?.charged ?? null,
        checkInAt: a ? a.createdAt.toISOString() : null,
        checkoutAt: a?.checkoutAt ? a.checkoutAt.toISOString() : null,
        recordedBy: a?.recordedBy ?? null,
        payState: payStateFor({ attStatus: a?.status ?? null, charged: a?.charged ?? null, due: l?.due ?? 0, paid: l?.paid ?? 0 }),
        payDue: due,
        payPaid: paid,
      } satisfies RosterRow;
    });
    return {
      ...base,
      live: base.status === "OPEN" && isLiveNow(base.startTime, base.endTime, nowMin),
      firstAttendanceAt: base.firstAttendanceAt?.toISOString() ?? null,
      stats,
      payCounts,
      rosterTotal: rosterAll.length,
      rosterPage,
      rosterPageSize,
      hasMore: start + rosterPageSize < rosterAll.length,
      roster: page,
    };
  }

  const cards = [
    // الحصص الملغاة مش كروت استقبال — الـslot بتاعها بيرجع اقتراح قابل للإحياء
    ...sessions.filter((s) => s.status !== "CANCELLED").map((s) => buildCard({
      kind: "SESSION", id: s.id, sessionId: s.id, scheduleSlotId: s.scheduleId,
      groupId: s.groupId!, groupName: s.group?.name ?? "—",
      subject: s.group?.subject.name ?? s.name ?? "حصة", subjectId: s.group?.subjectId ?? null,
      grade: s.group?.grade?.name ?? "—", gradeId: s.group?.gradeId ?? null,
      teacher: s.group?.teacher?.name ?? null, teacherId: s.group?.teacherId ?? null,
      room: s.room, startTime: s.startTime, endTime: s.endTime,
      status: s.status as "OPEN" | "CLOSED",
      phase: s.status === "OPEN" ? (isLiveNow(s.startTime, s.endTime, nowMin) ? "RUNNING" : "OPEN") : "CLOSED",
      live: s.status === "OPEN" && isLiveNow(s.startTime, s.endTime, nowMin),
      price: s.price,
      firstAttendanceAt: s.firstAttendanceAt,
    })),
    ...unmaterialized.map((s) => buildCard({
      kind: "SLOT", id: s.id, sessionId: null, scheduleSlotId: s.id,
      groupId: s.groupId!, groupName: s.group.name,
      subject: s.group.subject.name, subjectId: s.group.subjectId,
      grade: s.group.grade?.name ?? "—", gradeId: s.group.gradeId,
      teacher: s.group.teacher?.name ?? null, teacherId: s.group.teacherId,
      room: s.room, startTime: s.startTime, endTime: s.endTime,
      status: "SCHEDULED",
      // §6: الپهيز بيوصل حقيقي — PAST للي عدّت نافذتها (بتتعرض متخففة وقابلة للفتح اليدوي)
      phase: (() => { const p = slotPhase(s.startTime, s.endTime, windows, nowMin); return p === "AVAILABLE" ? "AVAILABLE" : p === "GONE" ? "PAST" : "UPCOMING"; })(),
      live: false,
      price: s.group.sessionPrice,
      firstAttendanceAt: null,
    })),
  ];

  // تعارض الموارد بين كروت اليوم (مراجعة 28/12 بند ٨): (قاعة + وقت) أو (مدرس + وقت) —
  // حصص متوازية في قاعات مختلفة بمدرسين مختلفين مش تعارض. البادج على الكارت بيوضّح النوع.
  const conflictMap = markResourceOverlaps(cards.map((c) => ({ id: c.id, startTime: c.startTime, endTime: c.endTime, room: c.room, teacherId: c.teacherId })));
  const conflictKindOf = (v: { room: boolean; teacher: boolean }): "" | "ROOM" | "TEACHER" | "ROOM+TEACHER" => (v.room && v.teacher ? "ROOM+TEACHER" : v.room ? "ROOM" : v.teacher ? "TEACHER" : "");
  const phaseOrder: Record<string, number> = { RUNNING: 0, OPEN: 1, AVAILABLE: 2, UPCOMING: 3, PAST: 4, CLOSED: 5 };
  const cardsWithOverlap = cards
    .map((c) => {
      const v = conflictMap.get(c.id) ?? { ids: [] as string[], room: false, teacher: false };
      return { ...c, overlap: v.ids, conflictKind: conflictKindOf(v) };
    })
    .sort((a, b) => {
      const pa = phaseOrder[a.phase] ?? 9;
      const pb = phaseOrder[b.phase] ?? 9;
      if (pa !== pb) return pa - pb;
      return a.startTime.localeCompare(b.startTime);
    });

  // الجلسات الخاصة (قاعات مستأجرة) — بتظهر جنب الحصص في نفس شاشة الاستقبال (2026-12)
  // بتاعة اليوم بس (الشاشة التشغيلية)، والسجل الكامل متاح في تاب الجلسات الخاصة.
  const privateRows = await db.privateSession.findMany({
    where: { centerId: user.centerId, date },
    orderBy: { startTime: "asc" },
  });
  const roomCapMap = new Map(
    (await db.room.findMany({ where: { centerId: user.centerId }, select: { id: true, capacity: true } }))
      .map((r) => [r.id, r.capacity]),
  );
  const privateSessions = privateRows.map((s) => ({
    id: s.id,
    teacherName: s.teacherName,
    room: s.room,
    startTime: s.startTime,
    endTime: s.endTime,
    status: s.status,
    attendanceCount: s.attendanceCount,
    feeAmount: s.feeAmount,
    feeStatus: s.feeStatus,
    feeMethod: s.feeMethod,
    notes: s.notes,
    roomCapacity: s.roomId ? roomCapMap.get(s.roomId) ?? null : null,
  }));

  const walkinCfg = caps.rec_walkin.config;
  const walkinRoles = String(walkinCfg.roles ?? "MANAGER,RECEPTIONIST");
  return ok({
    date,
    cairoDate: cairoDateStr(new Date()),
    nowMin,
    cards: cardsWithOverlap,
    privateSessions,
    // الميزات المرخصة — الواجهة بتتكيف بيها والمصدر سيرفر (صلاحيات + قدرات معًا)
    features: {
      autoDetect: caps.rec_auto_detect.enabled,
      autoOpen: caps.rec_auto_open.enabled,
      autoGroup: caps.rec_auto_group.enabled,
      smartSuggest: caps.rec_smart_suggest.enabled,
      quickRegister: caps.rec_quick_register.enabled,
      multiGroup: caps.rec_multi_group.enabled,
      walkin: caps.rec_walkin.enabled && walkinRoleAllowed(user.role, walkinRoles) && !(walkinCfg.approval === true && user.role !== "MANAGER"),
      walkinMode: walkinModeFrom(walkinCfg.mode),
      walkinApproval: walkinCfg.approval === true,
      walkinCharge: walkinCfg.charge !== false,
      quickPay: caps.rec_quick_pay.enabled && canRecordPayment,
      batch: caps.rec_batch.enabled && canEditAttendance,
      shortcuts: caps.rec_shortcuts.enabled,
      autoClassify: caps.rec_auto_classify.enabled,
      windows,
      canSeeAmounts,
      canRecordPayment,
      canEditAttendance,
      canStartSession: await hasPermission(user, "START_SESSION"),
    },
  });
});
