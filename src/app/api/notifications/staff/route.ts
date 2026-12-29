import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireUser, ApiError } from "@/lib/auth";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/** أنماط الرسائل التقنية الخاصة بالمطور/الأدمن — متظهرش في جرس مدير السنتر أو الاستقبال */
const TECH_NOTIF_RE = /(سلسلة الإيصالات|RC-\d+|≠|backup:pg|احتياطي قاعدة البيانات|Reconciliation|فحص الاتساق|فرق أرصدة|رصيد سالب|طلاب مدينين|cron|runbook)/i;
/* بنود المالك 28/12 الجزء التاني بند ١١-٥: الفلترة التقنية بتحصل في الاستعلام نفسه
   مش بعد القص — كلمات ثابتة من نفس الأنماط فوق بتتحول NOT contains في الـwhere. */
const TECH_WORDS = [
  "سلسلة الإيصالات", "احتياطي قاعدة البيانات", "Reconciliation", "فحص الاتساق",
  "فرق أرصدة", "رصيد سالب", "طلاب مدينين", "cron", "runbook",
];

function techFilterConds(): Prisma.StaffNotificationWhereInput[] {
  return TECH_WORDS.flatMap((w) => [
    { title: { not: { contains: w } } },
    { body: { not: { contains: w } } },
  ]);
}

/** بناء فلاتر مشتركة (نوع/مقروء/تاريخ/بحث) — نفس الفلاتر في التلات تبويبات */
function commonFilters(url: URL) {
  const type = (url.searchParams.get("type") ?? "").trim();
  const read = url.searchParams.get("read") ?? "all"; // all | unread | read
  const from = (url.searchParams.get("from") ?? "").trim();
  const to = (url.searchParams.get("to") ?? "").trim();
  const q = (url.searchParams.get("q") ?? "").trim();
  return { type, read, from, to, q };
}

function readCond(read: string): Prisma.StaffNotificationWhereInput | null {
  if (read === "unread") return { readAt: null };
  if (read === "read") return { readAt: { not: null } };
  return null;
}

function dateConds(from: string, to: string): { createdAt: { gte?: Date; lte?: Date } }[] {
  const out: { createdAt: { gte?: Date; lte?: Date } }[] = [];
  if (from) out.push({ createdAt: { gte: new Date(`${from}T00:00:00`) } });
  if (to) out.push({ createdAt: { lte: new Date(`${to}T23:59:59.999`) } });
  return out;
}

/**
 * GET /api/notifications/staff — مركز التنبيهات (بند ١١ الجزء التاني).
 * tab=staff    → إشعاراتي (StaffNotification) — فلترة كاملة + ترقيم حقيقي
 * tab=parents  → رسايل الأهل (NotificationAttempt) بحالتها الحقيقية + عدّاد «مستنية إرسال»
 * tab=students → إعلانات الطلاب مجمّعة (StudentNotification) — للمدير بس
 * الباج = عدد غير المقروء من نفس الليستة المفلترة.
 */
export const GET = handler(async (req: Request) => {
  const user = await requireUser();
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") ?? "staff";
  const isAdmin = user.role === "ADMIN";
  const page = Math.max(1, parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(5, parseInt(url.searchParams.get("pageSize") ?? "25", 10) || 25));
  const { type, read, from, to, q } = commonFilters(url);

  // الإشعارات الأقدم من 45 يوم بتعتبى مقروءة تلقائيًا (مراجعة 28/12 بند ١٠ — سارية)
  await db.staffNotification.updateMany({
    where: { userId: user.id, readAt: null, createdAt: { lt: new Date(Date.now() - 45 * 86400000) } },
    data: { readAt: new Date() },
  });

  /* ─────────────── تبويب إشعاراتي ─────────────── */
  if (tab === "staff") {
    const conds: Prisma.StaffNotificationWhereInput[] = [{ userId: user.id }];
    if (!isAdmin) conds.push(...techFilterConds());
    if (type) conds.push({ type });
    const rc = readCond(read);
    if (rc) conds.push(rc);
    conds.push(...dateConds(from, to));
    if (q) conds.push({ OR: [{ title: { contains: q } }, { body: { contains: q } }] });
    const where: Prisma.StaffNotificationWhereInput = conds.length === 1 ? conds[0] : { AND: conds };

    const [total, unread, items] = await Promise.all([
      db.staffNotification.count({ where }),
      db.staffNotification.count({ where: { ...where, readAt: null } }),
      db.staffNotification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    // الأنماط اللي مالمعبّرش عنها بالكلمات (RC-أرقام، ≠) — فلتر على الصفحة المعروضة بس،
    // بعد الترقيم الحقيقي فمش بيقطع القايمة صامتًا زي قبل
    const visible = isAdmin ? items : items.filter((n) => !TECH_NOTIF_RE.test(`${n.title}\n${n.body}`));
    return ok({
      tab,
      viewerRole: user.role,
      total,
      unread,
      page,
      pageSize,
      notifications: visible.map((n) => ({
        id: n.id, type: n.type, title: n.title, body: n.body,
        link: n.link, refId: n.refId, read: !!n.readAt, createdAt: n.createdAt,
      })),
    });
  }

  /* ─────────────── تبويب رسايل الأهل ─────────────── */
  if (tab === "parents") {
    // نفس وصول /api/notify GET — أي موظف سنتر (الاستقبال هو اللي بيفتح واتساب ويأكد)
    if (!user.centerId) throw new ApiError("تبويب رسايل الأهل للموظفين بس.", 403);
    const conds: Prisma.NotificationAttemptWhereInput[] = [{ centerId: user.centerId }];
    if (type) conds.push({ template: { contains: type } });
    if (read === "unread") conds.push({ status: "PENDING" }); // «غير مقروء» في الرسايل = لسه متفتحتش
    if (read === "read") conds.push({ status: { not: "PENDING" } });
    conds.push(...(dateConds(from, to) as Prisma.NotificationAttemptWhereInput[]));
    if (q) {
      conds.push({
        OR: [
          { bodySnapshot: { contains: q } },
          { recipient: { contains: q } },
          { template: { contains: q } },
          { student: { is: { name: { contains: q } } } },
          { student: { is: { code: { contains: q } } } },
        ],
      });
    }
    const where: Prisma.NotificationAttemptWhereInput = conds.length === 1 ? conds[0] : { AND: conds };
    const [total, pendingCount, items] = await Promise.all([
      db.notificationAttempt.count({ where }),
      db.notificationAttempt.count({ where: { centerId: user.centerId, status: "PENDING" } }),
      db.notificationAttempt.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { student: { select: { name: true, code: true } } },
      }),
    ]);
    return ok({
      tab,
      total,
      // عدّاد «مستنية إرسال» — الحقيقة الكاملة للطابور مستقلة عن الفلتر المعروض
      pendingCount,
      page,
      pageSize,
      attempts: items.map((a) => ({
        id: a.id, template: a.template, status: a.status, recipient: a.recipient,
        createdAt: a.createdAt, error: a.error,
        body: a.bodySnapshot,
        student: a.student ? { name: a.student.name, code: a.student.code } : null,
      })),
    });
  }

  /* ─────────────── تبويب إعلانات الطلاب (مجمّعة — للمدير بس) ─────────────── */
  if (tab === "students") {
    if (user.role !== "MANAGER") throw new ApiError("تبويب إعلانات الطلاب للمدير بس.", 403);
    if (!user.centerId) throw new ApiError("تبويب إعلانات الطلاب للمدير سنتر بس.", 403);
    const conds: Prisma.StudentNotificationWhereInput[] = [{ centerId: user.centerId }];
    if (type) conds.push({ type });
    conds.push(...(dateConds(from, to) as Prisma.StudentNotificationWhereInput[]));
    if (q) conds.push({ OR: [{ title: { contains: q } }, { body: { contains: q } }] });
    const where: Prisma.StudentNotificationWhereInput = conds.length === 1 ? conds[0] : { AND: conds };

    const [groups, unreadGroups] = await Promise.all([
      db.studentNotification.groupBy({
        by: ["type", "title"],
        where,
        _count: { _all: true },
        _max: { createdAt: true },
      }),
      db.studentNotification.groupBy({
        by: ["type", "title"],
        where: { ...where, readAt: null },
        _count: { _all: true },
      }),
    ]);
    const unreadMap = new Map(unreadGroups.map((g) => [`${g.type}|${g.title}`, g._count._all]));
    const rows = groups
      .map((g) => ({
        type: g.type,
        title: g.title,
        count: g._count._all,
        unread: unreadMap.get(`${g.type}|${g.title}`) ?? 0,
        lastAt: g._max.createdAt,
      }))
      .sort((a, b) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0));
    const total = rows.length;
    return ok({
      tab,
      total,
      page,
      pageSize,
      groups: rows.slice((page - 1) * pageSize, page * pageSize),
    });
  }

  throw new ApiError("تبويب غير معروف.", 400);
});

type Body = { action?: "read" | "unread" | "readAll"; id?: string };

/** POST /api/notifications/staff — تعليم مقروء / إرجاع كغير مقروء / الكل (بند ١١-٤) */
export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await readJson<Body>(req);

  if (body.action === "readAll") {
    const r = await db.staffNotification.updateMany({
      where: { userId: user.id, readAt: null },
      data: { readAt: new Date() },
    });
    return ok({ marked: r.count });
  }

  if (body.action === "read" && body.id) {
    await db.staffNotification.updateMany({
      where: { id: String(body.id), userId: user.id },
      data: { readAt: new Date() },
    });
    return ok({ marked: 1 });
  }

  // إرجاع كغير مقروء — بند ١١-٤: كل تعليم يتسجل (readAt هو «امتى»، وuserId صاحب السطر هو «مين»)
  if (body.action === "unread" && body.id) {
    await db.staffNotification.updateMany({
      where: { id: String(body.id), userId: user.id },
      data: { readAt: null },
    });
    return ok({ marked: 1 });
  }

  throw new ApiError("طلب غير معروف.", 400);
});
