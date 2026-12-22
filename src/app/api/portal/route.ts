import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { ApiError, rateLimit, durableRateLimit, lockoutCheck, lockoutRecord, lockoutClear } from "@/lib/auth";
import { todayStr } from "@/lib/normalize";
import { studentPortalQrUrl, clientIpOf } from "@/lib/req-origin";
import { studentBalance } from "@/lib/finance";
import { isSingleTenantMode } from "@/lib/tenant";
import QRCode from "qrcode";
import {
  getPortalStudent, createPortalSession, destroyPortalSession, verifyStudentLogin,
} from "@/lib/portal-auth";
import { latestAnnouncementsFor, computeNextLesson } from "./schedule/route";
import { getCenterCapabilities } from "@/lib/center-capabilities";

export const dynamic = "force-dynamic";

// ============================= GET — بيانات الرئيسية =============================

export const GET = handler(async (req: Request) => {
  const student = await getPortalStudent();
  if (!student) return ok({ student: null });

  // حماية ذروة التسجيل — الرئيسية فيها QR + إشعارات: 60 قراءة/دقيقة لكل طالب
  rateLimit(`portal-home:${student.id}:${clientIpOf(req)}`, 60, 60_000);

  const [unread, nextLesson, lastAnnouncement, qrDataUrl, balance, progress, capabilities, recentTxns] = await Promise.all([
    db.studentNotification.count({ where: { studentId: student.id, readAt: null } }),
    computeNextLesson(student.id),
    latestAnnouncementsFor(student.id, student.centerId, student.gradeId ?? null, 1),
    // لينك البورتال الكامل بدل التوكن الخام — نفس لينك الكارت: كاميرا خارجية
    // بتفتح بورتال الطالب، وسكانر الاستقبال بيستخرج التوكن وبيسجل الحضور عادي
    QRCode.toDataURL(studentPortalQrUrl(req, student.qrToken), {
      margin: 1, width: 512, errorCorrectionLevel: "M",
      color: { dark: "#111827", light: "#FFFFFF" },
    }),
    studentBalance(student.id),
    portalProgress(student.id, student.centerId),
    getCenterCapabilities(student.centerId),
    // §11 كشف حساب مبسّط للطالب — آخر 20 حركة من الليدجر (قراءة فقط، من غير بيانات حساسة)
    db.studentTransaction.findMany({
      where: { studentId: student.id, type: { in: ["PAYMENT", "REFUND", "ADJUSTMENT", "CHARGE"] } },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, type: true, amount: true, method: true, reason: true, createdAt: true },
    }),
  ]);

  return ok({
    student: {
      id: student.id, name: student.name, code: student.code, qrToken: student.qrToken,
      gradeName: student.gradeName, qrDataUrl,
      center: { ...student.center, coBrand: isSingleTenantMode() },
    },
    today: todayStr(),
    unread,
    balance,
    nextLesson,
    lastAnnouncement: lastAnnouncement[0] ?? null,
    progress,
    // §11 كشف الحساب (نفس الليدجر — البيانات النقدية مش مخزّنة، مُشتقة من الحركات)
    recentTxns,
    // قدرات المركز — البورتال بيعرض بس طرق الحضور المفعّلة
    capabilities,
  });
});

/**
 * نظرة تقدم الطالب — حضور فقط:
 * نسبة الحضور آخر 30 يوم + إجمالي الحصص.
 */
async function portalProgress(studentId: string, centerId: string) {
  const since = new Date(Date.now() - 30 * 86400000);
  const attended = await db.attendance.findMany({
    where: { studentId, createdAt: { gte: since }, session: { centerId, status: { not: "CANCELLED" } } },
    select: { status: true },
  });
  const sessionsAttended = attended.filter((a) => a.status === "PRESENT" || a.status === "LATE").length;
  return {
    sessionsAttended,
    sessionsTotal: attended.length,
    attendanceRate: attended.length ? Math.round((sessionsAttended / attended.length) * 100) : null,
  };
}

// ============================= POST — دخول / خروج =============================

type LoginBody = { action?: string; code?: string; phone?: string; token?: string };

export const POST = handler(async (req: Request) => {
  const body = await readJson<LoginBody>(req);

  if (body.action === "logout") {
    await destroyPortalSession();
    return ok({ ok: true });
  }

  // ===== دخول بلينك QR (طلب المالك: «ابعت qr link») =====
  // التوكن هو نفس توكن كارت الطالب (48 حرف عشوائي) — اللي معاه اللينك هو الطالب/ولي أمره.
  // نفس سقف الـ rate-limit بتاع الدخول العادي — مفيش سماح إضافي للـ brute force.
  if (body.action === "qr-login") {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    await durableRateLimit(`portal-login:${ip}`, 12, 600_000);
    const token = String(body.token ?? "").trim().toLowerCase();
    if (!/^[0-9a-f]{32,64}$/.test(token)) throw new ApiError("اللينك ده مش شكله لينك طالب — اتأكد منه وجرب تاني.", 401);
    const student = await db.student.findFirst({
      where: { qrToken: token, status: "ACTIVE", center: { status: "ACTIVE" } },
      select: { id: true },
    });
    if (!student) {
      // التوكن صحيح الشكل بس مفيش طالب نشط بيه: لو الطالب موجود أصلًا (مؤرشف/موقوف/سنتر مقفول) نقول ده بالاسم،
      // عشان ولي الأمر ميتلخبطش بين «اللينك غلط» و«الطالب مؤرشف» (ملاحظة الإنتاج 2026-12-01)
      const dead = await db.student.findFirst({ where: { qrToken: token }, select: { status: true, center: { select: { status: true } } } });
      if (dead) {
        if (dead.center?.status && dead.center.status !== "ACTIVE") {
          throw new ApiError("السنتر متوقف مؤقتًا، فالبورتال مقفول حاليًا. كلّم الاستقبال.", 401);
        }
        if (dead.status === "PAUSED") throw new ApiError("الطالب ده متوقف مؤقتًا، فاللينك مش شغال. كلّم الاستقبال لإعادة تفعيله.", 401);
        throw new ApiError("الطالب ده مؤرشف، فاللينك مش شغال. كلّم الاستقبال لو محتاجينه يرجع.", 401);
      }
      throw new ApiError("اللينك ده مش شغال — ممكن الطالب يكون متوقف أو اللينك قديم. كلّم الاستقبال.", 401);
    }
    await createPortalSession(student.id);
    return ok({ ok: true });
  }

  if (body.action !== "login") throw new ApiError("طلب غير معروف.", 400);

  // rate-limit مزدوج: 12 محاولة/10 دقايق لكل IP + 6 محاولات/10 دقايق لكل كود
  // (تانيًا بيحمي حساب مستهدف لو المهاجم بدّل IPs)
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  await durableRateLimit(`portal-login:${ip}`, 12, 600_000);
  const codeKey = String(body.code ?? "").replace(/\D/g, "").slice(-5);
  if (codeKey) await durableRateLimit(`portal-login-code:${codeKey}`, 6, 600_000);

  // قفل الكود بعد فشل متكرر (20 فشل/ساعة → تجميد 15 دقيقة، موافقة المالك 2026-12-01).
  // الكود المتجمّد بيرد بنفس رسالة فشل التحقق العادية — مفيش أي تمييز بينه وبين كود غلط.
  const lockKey = codeKey ? `portal-lock:${codeKey}` : "";
  const STUDENT_FAIL_MSG = "الكود أو رقم الموبايل مش متطابقين — تأكد منهم وجرب تاني.";
  if (lockKey && (await lockoutCheck(lockKey))) throw new ApiError(STUDENT_FAIL_MSG, 401);

  const result = await verifyStudentLogin(String(body.code ?? ""), String(body.phone ?? ""));
  if (!result.ok) {
    if (lockKey) await lockoutRecord(lockKey);
    throw new ApiError(result.error, 401);
  }
  if (lockKey) await lockoutClear(lockKey);

  await createPortalSession(result.studentId);
  return ok({ ok: true });
});
