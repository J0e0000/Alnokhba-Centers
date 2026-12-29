import "server-only";
import { db } from "@/lib/db";
import { staffLinkAllowed, staffLinkNormalized } from "@/lib/nav-roles";

/* ============================================================
   إشعارات الموظفين (Manager / Admin) — موثوقة وسريعة
   ------------------------------------------------------------
   - بتتكتب في الداتابيز فورًا (مفيش طابور بطيء).
   - الواجهة بتقراها بالبولينج (/api/notifications/staff) كل 15 ثانية
     + فورًا مع أي حدث nk-staff-notifs — يعني الإشعار بيوصلم بسرعة.
   - Best-effort: فشل الإشعار عمره ما بيكسر العملية الأساسية.
   - بنود المالك 28/12 الجزء التاني بند ١١ (مركز التنبيهات):
     · كل إشعار لازم يوصّل لمكان موجود — اللينك بيتحقق على tabsForRole(role)
       قبل الكتابة، ولو مش موجود بيتكتب بـlink: null مع تسجيل السبب في اللاوج.
     · مفيش تكرار — نفس الحدث (type + refId) ما يعملش سطرين لنفس الموظف.
     · exceptUserId — مفيش إشعار للشخص اللي عمل الحدث بنفسه.
============================================================ */

export type StaffNotifInput = {
  // ب-٤: SCHEDULE_CHANGE — إشعار تغيير ميعاد/مكان الحصة للمدرس صاحب المجموعة
  // أ-٥: TEACHER_MESSAGE — قرار المدير على رسالة مدرس (اعتماد/رفض) يوصله في بورتاله
  type: "APPROVAL_REQUEST" | "APPROVAL_DECIDED" | "SIGNUP_REQUEST" | "ATTENDANCE" | "PUBLISH" | "ENROLLMENT" | "SYSTEM" | "TEACHER_REQUEST" | "TEACHER_REQUEST_DECIDED" | "SCHEDULE_CHANGE" | "TEACHER_MESSAGE";
  title: string;
  body: string;
  link?: string;
  refId?: string;
};

export type StaffRole = "MANAGER" | "RECEPTIONIST" | "TEACHER";

type TargetRow = { id: string; role: string };

/**
 * تحضير صفوف الإشعار للمستلمين: فلتر exceptUserId + منع التكرار (type+refId)
 * + التحقق إن اللينك بيفتح شاشة موجودة فعلًا للدور (بيرجع link: null مع سبب في اللاوج).
 */
async function buildRows(
  targets: TargetRow[],
  n: StaffNotifInput,
  centerId: string | null,
): Promise<{ userId: string; role: string; link: string | null }[]> {
  // منع التكرار: نفس الحدث (type + refId) مش بيتكتب تاني لنفس الموظف.
  // مفيش refId = مفيش حدث محدد نعمل عليه مفتاح، فبنقبل السطر (إشعارات عامة).
  let existing = new Set<string>();
  if (n.refId) {
    const rows = await db.staffNotification.findMany({
      where: { userId: { in: targets.map((t) => t.id) }, type: n.type, refId: n.refId },
      select: { userId: true },
    });
    existing = new Set(rows.map((r) => r.userId));
  }
  return targets
    .filter((t) => !existing.has(t.id))
    .map((t) => {
      let link: string | null = null;
      if (n.link) {
        const normalized = staffLinkNormalized(n.link);
        if (staffLinkAllowed(t.role, normalized)) link = normalized;
        else console.warn(`staff-notify: link "${n.link}" مش موجود في شاشات الدور ${t.role} — اتكتب من غير لينك (type=${n.type}, refId=${n.refId ?? "-"})`);
      }
      return { userId: t.id, role: t.role, link };
    });
}

/**
 * إشعار لكل موظفين السنتر الشغالين (مدير + استقبال + مدرس) — "الإشعار يوصل لأي حد بيشتغل".
 * opts.roles: تحديد أدوار معينة (افتراضي: الكل). opts.exceptUserId: استثناء الموظف اللي عمل الحدث بنفسه.
 */
export async function notifyStaff(
  centerId: string,
  n: StaffNotifInput,
  opts?: { roles?: StaffRole[]; exceptUserId?: string },
): Promise<number> {
  try {
    const staff = await db.user.findMany({
      where: {
        centerId,
        isActive: true,
        role: { in: opts?.roles?.length ? opts.roles : ["MANAGER", "RECEPTIONIST", "TEACHER"] },
      },
      select: { id: true, role: true },
    });
    const targets = staff.filter((s) => s.id !== opts?.exceptUserId);
    if (targets.length === 0) return 0;
    const rows = await buildRows(targets, n, centerId);
    if (rows.length === 0) return 0;
    await db.staffNotification.createMany({
      data: rows.map((r) => ({
        centerId, userId: r.userId, type: n.type, title: n.title, body: n.body,
        link: r.link, refId: n.refId ?? null,
      })),
    });
    return rows.length;
  } catch (e) {
    console.error("staff-notify-failed", e);
    return 0;
  }
}

/** إشعار لكل مدراء سنتر معين (طلبات الموافقة مثلاً) */
export async function notifyManagers(
  centerId: string,
  n: StaffNotifInput,
  opts?: { exceptUserId?: string },
): Promise<number> {
  try {
    const managers = await db.user.findMany({
      where: { centerId, role: "MANAGER", isActive: true },
      select: { id: true, role: true },
    });
    const targets = managers.filter((m) => m.id !== opts?.exceptUserId);
    if (targets.length === 0) return 0;
    const rows = await buildRows(targets, n, centerId);
    if (rows.length === 0) return 0;
    await db.staffNotification.createMany({
      data: rows.map((r) => ({
        centerId, userId: r.userId, type: n.type, title: n.title, body: n.body,
        link: r.link, refId: n.refId ?? null,
      })),
    });
    return rows.length;
  } catch (e) {
    console.error("staff-notify-failed", e);
    return 0;
  }
}

/** إشعار لكل أدمن المنصة (طلبات الانضمام مثلاً) */
export async function notifyAdmins(n: StaffNotifInput, opts?: { exceptUserId?: string }): Promise<number> {
  try {
    const admins = await db.user.findMany({
      where: { role: "ADMIN", isActive: true },
      select: { id: true, role: true },
    });
    const targets = admins.filter((a) => a.id !== opts?.exceptUserId);
    if (targets.length === 0) return 0;
    const rows = await buildRows(targets, n, null);
    if (rows.length === 0) return 0;
    await db.staffNotification.createMany({
      data: rows.map((r) => ({
        centerId: null, userId: r.userId, type: n.type, title: n.title, body: n.body,
        link: r.link, refId: n.refId ?? null,
      })),
    });
    return rows.length;
  } catch (e) {
    console.error("staff-notify-failed", e);
    return 0;
  }
}

/** إشعار لمستخدم محدد (صاحب الطلب لما المدير يقرر مثلاً) */
export async function notifyUser(
  userId: string,
  centerId: string | null,
  n: StaffNotifInput,
  opts?: { exceptUserId?: string },
): Promise<void> {
  try {
    if (opts?.exceptUserId && opts.exceptUserId === userId) return;
    const target = await db.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
    if (!target) return;
    const rows = await buildRows([target], n, centerId);
    if (rows.length === 0) return;
    await db.staffNotification.create({
      data: {
        centerId, userId, type: n.type, title: n.title, body: n.body,
        link: rows[0].link, refId: n.refId ?? null,
      },
    });
  } catch (e) {
    console.error("staff-notify-failed", e);
  }
}
