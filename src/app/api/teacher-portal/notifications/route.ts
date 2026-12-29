import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { ApiError } from "@/lib/auth";
import { getPortalTeacher } from "@/lib/teacher-auth";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/* ============================================================
   ب-٤ (٦): إشعارات المدرس جوه بورتال /teacher
   ------------------------------------------------------------
   نفس شكل /api/notifications/staff (تبويب «إشعاراتي») بالحرف — بس الجلسة
   كوكي المدرس (nokhba_teacher) والسطور بتاعة الـUser المربوط بالمدرس
   عن طريق teacherRefId. مفيش حساب staff منفصل للمدرس — لو مفيش User
   مربوط بيرجع قايمة فاضية (مش 401) عشان التاب يفضل شغال.
   الأنماط التقنية الخاصة بالمطور متفلترة زي /api/notifications/staff.
============================================================ */

const TECH_NOTIF_RE = /(سلسلة الإيصالات|RC-\d+|≠|backup:pg|احتياطي قاعدة البيانات|Reconciliation|فحص الاتساق|فرق أرصدة|رصيد سالب|طلاب مدينين|cron|runbook)/i;

/** الـUser المربوط بالمدرس (teacherRefId) — لو مش موجود بيرجع null والقايمة فاضية */
async function portalStaffUser(teacherId: string, centerId: string) {
  return db.user.findFirst({
    where: { centerId, role: "TEACHER", teacherRefId: teacherId, isActive: true },
    select: { id: true },
  });
}

export const GET = handler(async (req: Request) => {
  const teacher = await getPortalTeacher();
  if (!teacher) throw new ApiError("غير مسجل دخول.", 401);
  const url = new URL(req.url);
  const page = Math.max(1, parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(5, parseInt(url.searchParams.get("pageSize") ?? "25", 10) || 25));

  const user = await portalStaffUser(teacher.id, teacher.centerId);
  if (!user) {
    // أ-٥: مدرس من غير حساب User مربوط — مفيش مكان نكتب فيه StaffNotification،
    // فقرارات الرسايل بتظهر كإشعارات مشتقة (قراءة فقط) من TeacherMessage نفسها —
    // من غير سكيما ولا كتابة. الحساب المربوط بياخد إشعارات حقيقية بعدم مقروء من راوت القرار.
    const decided = await db.teacherMessage.findMany({
      where: {
        centerId: teacher.centerId, teacherId: teacher.id,
        status: { in: ["REJECTED", "APPROVED", "DELIVERED", "PARTIAL", "FAILED"] },
        reviewedAt: { not: null },
      },
      orderBy: { reviewedAt: "desc" },
      take: 30,
      select: { id: true, status: true, reviewNote: true, reviewedAt: true },
    });
    const notifications = decided.map((m) => ({
      id: `tm-synth-${m.id}`,
      type: "TEACHER_MESSAGE",
      title: m.status === "REJECTED" ? "اترفضت رسالتك" : "اتعتمدت رسالتك",
      body: m.status === "REJECTED"
        ? `سبب الرفض: ${m.reviewNote ?? "—"}`
        : `${m.reviewNote ? `ملاحظة المدير: ${m.reviewNote}. ` : ""}رسالتك اتحطت في طابور واتساب أولياء الأمور.`,
      link: "messages:teachers",
      refId: m.id,
      // مشتقة من القرار المحفوظ نفسه — مش بتتعلم مقروء (الحساب المربوط هو اللي بياخد بعدم مقروء)
      read: true,
      createdAt: m.reviewedAt!.toISOString(),
    }));
    return ok({ tab: "staff", total: notifications.length, unread: 0, page, pageSize, notifications });
  }

  // نفس الفلاتر والسلوك: type/read/from/to/q + الأقدم من 45 يوم بيبقى مقروء تلقائيًا
  const type = (url.searchParams.get("type") ?? "").trim();
  const read = url.searchParams.get("read") ?? "all";
  const from = (url.searchParams.get("from") ?? "").trim();
  const to = (url.searchParams.get("to") ?? "").trim();
  const q = (url.searchParams.get("q") ?? "").trim();

  await db.staffNotification.updateMany({
    where: { userId: user.id, readAt: null, createdAt: { lt: new Date(Date.now() - 45 * 86400000) } },
    data: { readAt: new Date() },
  });

  const conds: Prisma.StaffNotificationWhereInput[] = [{ userId: user.id }];
  if (type) conds.push({ type });
  if (read === "unread") conds.push({ readAt: null });
  if (read === "read") conds.push({ readAt: { not: null } });
  if (from) conds.push({ createdAt: { gte: new Date(`${from}T00:00:00`) } });
  if (to) conds.push({ createdAt: { lte: new Date(`${to}T23:59:59.999`) } });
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
  // الأنماط التقنية متفلترة على مستوى الصفحة المعروضة — نفس سلوك /api/notifications/staff
  const visible = items.filter((n) => !TECH_NOTIF_RE.test(`${n.title}\n${n.body}`));
  return ok({
    tab: "staff",
    total,
    unread,
    page,
    pageSize,
    notifications: visible.map((n) => ({
      id: n.id, type: n.type, title: n.title, body: n.body,
      link: n.link, refId: n.refId, read: !!n.readAt, createdAt: n.createdAt,
    })),
  });
});

type Body = { action?: "read" | "unread" | "readAll"; id?: string };

/** POST — تعليم مقروء / إرجاع كغير مقروء / الكل — على سطور نفس المدرس بس */
export const POST = handler(async (req: Request) => {
  const teacher = await getPortalTeacher();
  if (!teacher) throw new ApiError("غير مسجل دخول.", 401);
  const user = await portalStaffUser(teacher.id, teacher.centerId);
  if (!user) throw new ApiError("مفيش حساب مربوط بالمدرس ده.", 404);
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

  if (body.action === "unread" && body.id) {
    await db.staffNotification.updateMany({
      where: { id: String(body.id), userId: user.id },
      data: { readAt: null },
    });
    return ok({ marked: 1 });
  }

  throw new ApiError("طلب غير معروف.", 400);
});
