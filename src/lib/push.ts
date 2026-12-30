import "server-only";
import webpush from "web-push";
import { db } from "@/lib/db";

/** هات أو ولّد مفاتيح VAPID للسنتر (مرة واحدة، محفوظة في الداتابيز) */
export async function getVapidKeys(centerId: string): Promise<{ publicKey: string; privateKey: string }> {
  const existing = await db.vapidKey.findUnique({ where: { centerId } });
  if (existing) return { publicKey: existing.publicKey, privateKey: existing.privateKey };
  const keys = webpush.generateVAPIDKeys();
  try {
    await db.vapidKey.create({ data: { centerId, ...keys } });
    return keys;
  } catch {
    // سباق نادر — اقرأ اللي اتعمل
    const again = await db.vapidKey.findUnique({ where: { centerId } });
    if (again) return { publicKey: again.publicKey, privateKey: again.privateKey };
    return keys;
  }
}

/** الإرسال الفعلي على اشتراكات جاهزة — مشترك بين الطلاب والموظفين (نفس معالجة 404/410)
 *  بند ٣ (٣٠ ديسمبر): أي فشل بيتسجل بالسبب (كود الرد + مستضيف الاشتراك)
 *  والملخص (sent/failed) بيرجع للمستدعي + بيتكتب في اللاوج عشان نعرف ليه الإشعار موصّلش. */
async function deliverToSubs(
  centerId: string,
  subs: { endpoint: string; p256dh: string; auth: string }[],
  payload: { title: string; body: string; url?: string; tag?: string },
): Promise<{ sent: number; failed: number }> {
  if (subs.length === 0) return { sent: 0, failed: 0 };
  const keys = await getVapidKeys(centerId);
  webpush.setVapidDetails("mailto:admin@nokhba.app", keys.publicKey, keys.privateKey);

  let sent = 0;
  let failed = 0;
  await Promise.all(
    subs.map(async (s) => {
      const host = (() => { try { return new URL(s.endpoint).host; } catch { return "bad-endpoint"; } })();
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 24 * 3600, urgency: "normal" },
        );
        sent++;
      } catch (err: unknown) {
        failed++;
        const status = (err as { statusCode?: number }).statusCode;
        const reason = (err as { message?: string }).message ?? "unknown";
        // بند ٣: سبب الفشل بيتسجل — 404/410 = اشتراك ميت، 403/401 = مفاتيح/صلاحيات، شبكة = انقطاع
        console.warn(`push-deliver: FAILED ${status ?? "no-status"} host=${host} tag=${payload.tag ?? "-"} reason=${reason.slice(0, 180)}`);
        // 404/410 = الاشتراك مات — نشيله من غير وجع دماغ
        if (status === 404 || status === 410) {
          await db.pushSubscription.deleteMany({ where: { endpoint: s.endpoint } }).catch(() => {});
        }
      }
    }),
  );
  console.info(`push-deliver: summary sent=${sent} failed=${failed} subs=${subs.length} tag=${payload.tag ?? "-"}`);
  return { sent, failed };
}

/** ابعت إشعار Push لطلاب محددين — best-effort (الفشل مش بيكسر حاجة، والاشتراك الميت بيتشال) */
export async function sendPushToStudents(
  centerId: string,
  studentIds: string[],
  payload: { title: string; body: string; url?: string; tag?: string },
): Promise<{ sent: number; failed: number }> {
  if (studentIds.length === 0) return { sent: 0, failed: 0 };
  const subs = await db.pushSubscription.findMany({
    where: { centerId, studentId: { in: studentIds } },
  });
  // الطالب: اللينك الافتراضي البورتال — سلوكه زي ما هو (برومبت V2 مش بيغيّر حاجة)
  return deliverToSubs(centerId, subs, { ...payload, url: payload.url ?? "/portal" });
}

/**
 * برومبت V2: ابعت إشعار نظام (توست) لموظفين محددين (مدير/استقبال/مدرس بحساب مربوط)
 * — نفس منطق sendPushToStudents بالظبط بس على userId، best-effort والاشتراك الميت بيتشال.
 * اللينك الافتراضي /app — إشعار النظام بيفتح شاشة الموظفين.
 */
export async function sendPushToStaff(
  centerId: string,
  userIds: string[],
  payload: { title: string; body: string; url?: string; tag?: string },
): Promise<{ sent: number; failed: number }> {
  if (userIds.length === 0) return { sent: 0, failed: 0 };
  const subs = await db.pushSubscription.findMany({
    where: { centerId, userId: { in: userIds } },
  });
  // بند ٣: أشهر سبب لـ«الإشعار موصّلش» — الموظف مفعلش الإشعارات أصلاً
  // (مفيش صف اشتراك باسمه) — بيتسجل بدل ما يتمرّ صامت
  if (subs.length === 0) {
    console.warn(`push-staff: NO-SUBS center=${centerId} userIds=${userIds.join(",")} tag=${payload.tag ?? "-"} — الموظف مفعلش «إشعارات النظام» على أي جهاز`);
    return { sent: 0, failed: 0 };
  }
  return deliverToSubs(centerId, subs, { ...payload, url: payload.url ?? "/app" });
}

// ============================= جمهور الإعلان =============================
// تحديد المستلمين من العلاقات الفعلية — مفيش اختيار يدوي لمئات الطلاب.

export async function resolveAnnouncementAudience(
  centerId: string,
  audienceType: "ALL" | "GRADE" | "GROUP" | "SUBJECT" | "STUDENT",
  audienceId: string | null,
): Promise<{ studentIds: string[]; audienceName: string; error?: string }> {
  if (audienceType === "ALL" || !audienceId) {
    const students = await db.student.findMany({
      where: { centerId, status: "ACTIVE" },
      select: { id: true },
    });
    return { studentIds: students.map((s) => s.id), audienceName: "كل الطلاب" };
  }

  // §10: استهداف طالب واحد بالاسم/الكود — رسالة فردية من الإدارة
  if (audienceType === "STUDENT") {
    const student = await db.student.findFirst({
      where: { id: audienceId, centerId, status: "ACTIVE" },
      select: { id: true, name: true, code: true },
    });
    if (!student) return { studentIds: [], audienceName: "", error: "الطالب ده مش موجود أو مش نشط." };
    return { studentIds: [student.id], audienceName: `طالب: ${student.name} (${student.code})` };
  }

  if (audienceType === "GRADE") {
    const grade = await db.grade.findFirst({ where: { id: audienceId, centerId } });
    if (!grade) return { studentIds: [], audienceName: "", error: "المرحلة دي مش موجودة." };
    const students = await db.student.findMany({
      where: { centerId, status: "ACTIVE", gradeId: grade.id },
      select: { id: true },
    });
    return { studentIds: students.map((s) => s.id), audienceName: grade.name };
  }

  if (audienceType === "GROUP") {
    const group = await db.group.findFirst({
      where: { id: audienceId, centerId },
      include: { grade: { select: { name: true } }, subject: { select: { name: true } } },
    });
    if (!group) return { studentIds: [], audienceName: "", error: "المجموعة دي مش موجودة." };
    const regs = await db.studentGroup.findMany({
      where: { groupId: group.id, status: "ACTIVE", student: { status: "ACTIVE" } },
      select: { studentId: true },
    });
    return { studentIds: regs.map((r) => r.studentId), audienceName: `${group.grade.name} — ${group.subject.name} (مجموعة ${group.name})` };
  }

  // SUBJECT: كل الطلاب المسجلين في أي مجموعة من المادة دي
  const subject = await db.subject.findFirst({ where: { id: audienceId, centerId } });
  if (!subject) return { studentIds: [], audienceName: "", error: "المادة دي مش موجودة." };
  const regs = await db.studentGroup.findMany({
    where: { group: { subjectId: subject.id, centerId }, status: "ACTIVE", student: { status: "ACTIVE" } },
    select: { studentId: true },
  });
  const unique = [...new Set(regs.map((r) => r.studentId))];
  return { studentIds: unique, audienceName: `طلاب ${subject.name}` };
}
