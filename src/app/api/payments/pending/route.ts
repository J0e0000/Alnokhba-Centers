import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireCenterUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cairoDateStr } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/**
 * GET /api/payments/pending — طابور الدفع للوحة الحضور الموحدة.
 *
 * الطلاب المتحمل عليهم سعر حصة مفتوحة (PRESENT/LATE بـ charged > 0) ومفيش دفعات
 * بتغطي التحميل على الحصة نفسها — مع رصيد C Wallet لكل طالب عشان الخصم الصريح.
 *
 * Design notes:
 *  - payload محدود: الحصص المفتوحة النهاردة بس + طلابها الحاضرين (مش كل الطلاب).
 *  - مبلغ مستحق لكل طالب = charged − مجموع دفعاته على الحصة دي (يمكن صفر لو دفع خلاص).
 *  - أرقام Integer piastres — التحويل للعرض في الواجهة.
 */
export const GET = handler(async () => {
  const user = await requireCenterUser();
  if (!hasPermission(user, "VIEW_STUDENTS")) {
    return ok({ pending: [] });
  }

  const today = cairoDateStr(new Date());
  const openSessions = await db.sessionInstance.findMany({
    where: { centerId: user.centerId, date: today, status: "OPEN", studentSource: { not: "OPEN" } },
    include: { group: { include: { subject: true, grade: true, teacher: true } } },
    orderBy: { startTime: "asc" },
  });
  if (openSessions.length === 0) return ok({ pending: [] });

  const sessionIds = openSessions.map((s) => s.id);

  // الحضور المتحمل عليه في الحصص المفتوحة دي
  const rows = await db.attendance.findMany({
    where: { sessionId: { in: sessionIds }, studentId: { not: null }, charged: { gt: 0 } },
    select: { studentId: true, sessionId: true, charged: true },
  });
  if (rows.length === 0) return ok({ pending: [] });

  // الدفعات المسجلة على الحصص دي (يوم ما؟ لأ — على الحصة ككل، الحصة لسه مفتوحة)
  const payments = await db.studentTransaction.findMany({
    where: { sessionId: { in: sessionIds }, type: "PAYMENT" },
    select: { studentId: true, sessionId: true, amount: true },
  });

  // رصيد C Wallet لكل طالب (موجب = محفظة، سالب = دين سابق)
  const studentIds = [...new Set(rows.map((r) => r.studentId!))];
  const balances = await db.studentTransaction.groupBy({
    by: ["studentId"],
    where: { studentId: { in: studentIds } },
    _sum: { amount: true },
  });
  const balMap = new Map(balances.map((b) => [b.studentId, b._sum.amount ?? 0]));

  const students = await db.student.findMany({
    where: { id: { in: studentIds } },
    select: { id: true, name: true, code: true, phone: true, status: true },
  });
  // بند ١ من برومبت الإصلاح: الطالب المؤرشف مش بيتحصّل من طابور المستحقين —
  // المؤرشف يتشال من التلاتة معاً (كشف الحصة بشارة / المستحقين / المسح برسالة مؤرشف)
  const stMap = new Map(students.filter((s) => s.status === "ACTIVE").map((s) => [s.id, s]));

  // مجموع دفعات كل (طالب، حصة) — PAYMENT دايمًا موجب (بيزيد الكريديت) حسب تعريف الدفتر
  const paidMap = new Map<string, number>();
  for (const p of payments) {
    const key = `${p.studentId}:${p.sessionId}`;
    paidMap.set(key, (paidMap.get(key) ?? 0) + p.amount);
  }

  // المطلوب لكل (طالب، حصة) = charged − دفعاته على الحصة دي — المؤرشف متفلتر خلاص (stMap من غيره)
  const owedMap = new Map<string, number>();
  for (const r of rows) {
    if (!r.studentId || !stMap.has(r.studentId)) continue;
    const key = `${r.studentId}:${r.sessionId}`;
    const paid = Math.max(paidMap.get(key) ?? 0, 0);
    const owed = Math.max((r.charged ?? 0) - paid, 0);
    if (owed > 0) owedMap.set(key, owed);
  }

  const sessMap = new Map(openSessions.map((s) => [s.id, s]));
  const pending = [...owedMap.entries()].map(([key, due]) => {
    const [studentId, sessionId] = key.split(":");
    const s = sessMap.get(sessionId);
    const st = stMap.get(studentId);
    return {
      studentId, sessionId,
      studentName: st?.name ?? "—", studentCode: st?.code ?? "",
      parentPhone: null as string | null,
      sessionLabel: s ? `${s.group?.subject.name ?? ""} · ${s.group?.grade.name ?? ""} ${s.group?.name ?? ""}` : "",
      subject: s?.group?.subject.name ?? "",
      due, // piastres
      // المحفظة المتاحة للحصة دي — نفس معادلة attendance/mark الموثقة
      // (الرصيد + المستحق المتبقي): تحميل الحصة بيتغطى بالإيداع القديم،
      // فمتاح التحويل = الرصيد + المستحق، مقصوصًا على الموجب بس.
      wallet: Math.max((balMap.get(studentId) ?? 0) + due, 0),
      balance: balMap.get(studentId) ?? 0, // الرصيد الكامل (سالب = دين)
    };
  })
    .sort((a, b) => b.due - a.due)
    .slice(0, 60); // bounded payload — الأعلى استحقاقاً الأول

  return ok({ pending });
});
