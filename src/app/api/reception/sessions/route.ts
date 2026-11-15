import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { todayStr, cairoDateStr } from "@/lib/normalize";
import { buildCardStats, isLiveNow, markOverlaps } from "@/lib/reception-core";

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
  live: boolean;
  price: number;
};

type RosterRow = {
  studentId: string;
  name: string;
  code: string;
  studentStatus: string;
  attendanceId: string | null;
  attStatus: string | null;
  charged: number | null;
  checkInAt: string | null;
  checkoutAt: string | null;
  recordedBy: string | null;
};

/**
 * GET /api/reception/sessions — كروت حصص الاستقبال (مفتوحة + مجدولة) بكشوفها.
 * ------------------------------------------------------------
 * - كروت ديناميكية: أي عدد حصص (مفيش hardcode 4).
 * - إحصائيات لكل كارت: إجمالي المسجلين / حاضر / متأخر / بعذر / غائب / لم يُسجل
 *   — «لم يُسجل» بيتحسب كرصيد، ومفيش غياب تلقائي أبدًا.
 * - الـroster مقسم صفحات (payload محكوم مع مئات الطلاب)، والتعديلات بتحدّث
 *   كارت واحد بالنداء على ?sessionId=... من غير إعادة تحميل الكل.
 * - الفلاتر الأكاديمية بتضيّق الكروت بس — مبتلمسش بيانات الطلاب ولا الحضور.
 * - عزل الأخطاء: كل كارت بياناته مستقلة — فشل حصة مايمنعش الباقي.
 * كشف PII (أسماء/أكواد الطلاب) → صلاحية VIEW_STUDENTS إجبارية على السيرفر.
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

  // دقايق الآن بتوقيت القاهرة — لتحديد الحصص الجارية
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

  // الحصص المجدولة اللي لسه متفتحتش (اقتراحات) — بنفس الفلاتر.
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
  const unmaterialized = slots.filter((s) => !sessions.some((x) => x.scheduleId === s.id && x.status !== "CANCELLED"));

  const sessionGroupIds = sessions.map((s) => s.groupId).filter(Boolean) as string[];
  const slotGroupIds = unmaterialized.map((s) => s.groupId).filter(Boolean) as string[];
  const groupIds = [...new Set([...sessionGroupIds, ...slotGroupIds])];

  // إجمالي المسجلين النشطين لكل مجموعة + صفوف الكشف
  const regCounts = new Map<string, number>();
  const regsByGroup = new Map<string, { studentId: string; name: string; code: string; studentStatus: string }[]>();
  if (groupIds.length) {
    const regs = await db.studentGroup.findMany({
      where: { groupId: { in: groupIds }, status: "ACTIVE", student: { status: { not: "ARCHIVED" } } },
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

  function buildCard(
    base: Omit<CardBase, "kind" | "sessionId" | "scheduleSlotId" | "id" | "status"> & { sessionId: string | null; scheduleSlotId: string | null; id: string; status: CardBase["status"] },
  ) {
    const rosterAll = regsByGroup.get(base.groupId) ?? [];
    const attMap = base.sessionId ? attBySession.get(base.sessionId) : undefined;
    const markedRows = [...(attMap?.values() ?? [])];
    const stats = buildCardStats(regCounts.get(base.groupId) ?? rosterAll.length, markedRows);
    const start = (rosterPage - 1) * rosterPageSize;
    const page = rosterAll.slice(start, start + rosterPageSize).map((r) => {
      const a = attMap?.get(r.studentId);
      return {
        studentId: r.studentId,
        name: r.name,
        code: r.code,
        studentStatus: r.studentStatus,
        attendanceId: a?.attendanceId ?? null,
        attStatus: a?.status ?? null,
        charged: a?.charged ?? null,
        checkInAt: a ? a.createdAt.toISOString() : null,
        checkoutAt: a?.checkoutAt ? a.checkoutAt.toISOString() : null,
        recordedBy: a?.recordedBy ?? null,
      } satisfies RosterRow;
    });
    return {
      ...base,
      live: base.status === "OPEN" && isLiveNow(base.startTime, base.endTime, nowMin),
      stats,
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
      status: s.status === "CANCELLED" ? "SCHEDULED" : (s.status as "OPEN" | "CLOSED"),
      price: s.price,
    })),
    ...unmaterialized.map((s) => buildCard({
      kind: "SLOT", id: s.id, sessionId: null, scheduleSlotId: s.id,
      groupId: s.groupId!, groupName: s.group.name,
      subject: s.group.subject.name, subjectId: s.group.subjectId,
      grade: s.group.grade?.name ?? "—", gradeId: s.group.gradeId,
      teacher: s.group.teacher?.name ?? null, teacherId: s.group.teacherId,
      room: s.room, startTime: s.startTime, endTime: s.endTime,
      status: "SCHEDULED",
      price: s.group.sessionPrice,
    })),
  ];

  // تداخل زمني بين الكروت (لتحذير «حصتين بنفس الوقت» في الواجهة)
  const overlapMap = markOverlaps(cards.map((c) => ({ id: c.id, startTime: c.startTime, endTime: c.endTime })));
  const cardsWithOverlap = cards.map((c) => ({ ...c, overlap: overlapMap.get(c.id) ?? [] }));

  return ok({
    date,
    cairoDate: cairoDateStr(new Date()),
    nowMin,
    cards: cardsWithOverlap,
  });
});
