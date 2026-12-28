import { db } from "@/lib/db";
import { ok, handler, fail } from "@/lib/api";
import { rateLimit } from "@/lib/auth";
import { clientIpOf } from "@/lib/req-origin";

export const dynamic = "force-dynamic";

/**
 * GET /api/portal/pending?token= — البورتال المحدود قبل الاعتماد (بنود المالك 28/12 بند ٢).
 * ------------------------------------------------------------
 * بيفتح بيانات **التسجيل نفسه** بس: الاسم، الكود المحجوز، المرحلة، وحالة التسجيل
 * (في انتظار الموافقة / اتعمد / اترفض). صفر بيانات مالية، صفر حضور، مفيش QR طالب.
 * بعد المزامنة (الاعتماد) نفس اللينك بيرجّع توكن الطالب عشان الصفحة تحوّل للبورتال الكامل.
 */
export const GET = handler(async (req: Request) => {
  const url = new URL(req.url);
  const token = String(url.searchParams.get("token") ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{32,64}$/.test(token)) return fail("اللينك ده مش لينك تسجيل صحيح — اتأكد منه.", 401);
  // حماية تخمين التوكنات — نفس سقف دخول البورتال
  rateLimit(`portal-pending:${clientIpOf(req)}`, 30, 60_000);

  const sub = await db.registrationSubmission.findFirst({
    where: { pendingToken: token, center: { status: "ACTIVE" } },
    select: {
      id: true, name: true, entityType: true, gradeName: true, status: true,
      reservedCode: true, studentCode: true, submittedAt: true,
      studentId: true,
      student: { select: { qrToken: true, status: true } },
      center: { select: { name: true } },
    },
  });
  if (!sub) return fail("اللينك ده مش شغال — ممكن التسجيل يكون اترفض نهائيًا أو اللينك قديم. كلّم الإدارة.", 404);

  const synced = (sub.status === "SYNCED" || sub.status === "SKIPPED_DUPLICATE") && sub.student;
  if (sub.status === "REJECTED") {
    return ok({
      kind: "REJECTED",
      name: sub.name,
      code: sub.studentCode ?? sub.reservedCode,
      gradeName: sub.gradeName,
      centerName: sub.center.name,
      submittedAt: sub.submittedAt,
    });
  }
  if (synced && sub.student && sub.student.status === "ACTIVE" && sub.entityType !== "TEACHER") {
    // الاعتماد خلص — نفس اللينك بيودّي على البورتال الكامل (تحويل ببيانات الطالب الحقيقية)
    return ok({
      kind: "SYNCED",
      name: sub.name,
      code: sub.studentCode ?? sub.reservedCode,
      gradeName: sub.gradeName,
      centerName: sub.center.name,
      submittedAt: sub.submittedAt,
      studentQrToken: sub.student.qrToken,
    });
  }
  if (synced) {
    return ok({
      kind: "SYNCED",
      name: sub.name,
      code: sub.studentCode ?? sub.reservedCode,
      gradeName: sub.gradeName,
      centerName: sub.center.name,
      submittedAt: sub.submittedAt,
    });
  }
  return ok({
    kind: "PENDING",
    name: sub.name,
    code: sub.reservedCode,
    gradeName: sub.gradeName,
    centerName: sub.center.name,
    submittedAt: sub.submittedAt,
  });
});
