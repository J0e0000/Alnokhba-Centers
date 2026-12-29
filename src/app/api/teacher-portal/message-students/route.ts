import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { ApiError, rateLimit } from "@/lib/auth";
import { getPortalTeacher } from "@/lib/teacher-auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { notifyManagers } from "@/lib/staff-notify";

export const dynamic = "force-dynamic";

/* ============================================================
   رسائل المدرس لأولياء الأمور — إعداد و إرسال للموافقة (بورتال المدرس)
   ------------------------------------------------------------
   المدرس يجهّز رسالة (لطالب واحد أو كل مجموعة من مجموعاته) → بتفضل
   PENDING في طابور الموافقات، والمدير هو الوحيد اللي بيعتمد/يرفض
   (POST /api/teacher-messages PATCH من ناحية الإدارة).
   خصوصية: مفيش أرقام أولياء أمور بتتعرض للمدرس هنا — الاختيار
   بالأسماء بس، والرسالة بتصير للإدارة قبل ما توصل لأي حد.
   ملاحظة: دي القناة الوحيدة للمدرس ناحية الطلاب — و**الطالب نفسه
   مفيش عنده أي قناة مراسلة للمدرسين نهائيًا** (البورتال استقبال فقط).
============================================================ */

type Body = {
  targetType?: "group" | "student";
  groupId?: string;
  studentId?: string;
  text?: string;
};

export const POST = handler(async (req: Request) => {
  const teacher = await getPortalTeacher();
  if (!teacher) throw new ApiError("غير مسجل دخول.", 401);

  // rate-limit: 5 رسائل/ساعة لكل مدرس — التحضير للمراجعة مش سبام
  rateLimit(`teacher-tmsg:${teacher.id}`, 5, 60 * 60_000);

  const body = await readJson<Body>(req);
  const text = String(body.text ?? "").trim().slice(0, 1000);
  if (text.length < 3) throw new ApiError("اكتب نص الرسالة الأول (3 حروف على الأقل).", 400);

  const groups = await db.group.findMany({
    where: { centerId: teacher.centerId, teacherId: teacher.id, isActive: true },
    select: { id: true, name: true, subject: { select: { name: true } } },
  });
  if (groups.length === 0) throw new ApiError("مفيش مجموعات مخصصة ليك — كلّم الإدارة.", 403);

  let studentId: string | null = null;
  let groupId: string | null = null;

  if (body.targetType === "student") {
    const sid = String(body.studentId ?? "");
    // الطالب لازم يكون مسجل في واحدة من مجموعات المدرس — مفيش وصول لطلاب غير طلابه
    const reg = await db.studentGroup.findFirst({
      where: {
        studentId: sid, status: "ACTIVE",
        student: { centerId: teacher.centerId, status: "ACTIVE" },
        group: { teacherId: teacher.id },
      },
      include: { student: { select: { id: true, name: true } }, group: { select: { id: true, name: true } } },
    });
    if (!reg) throw new ApiError("الطالب ده مش من طلابك — اختار من مجموعاتك بس.", 403);
    studentId = reg.student.id;
    groupId = reg.group.id;
  } else if (body.targetType === "group") {
    const gid = String(body.groupId ?? "");
    const g = groups.find((x) => x.id === gid);
    if (!g) throw new ApiError("المجموعة دي مش من مجموعاتك.", 403);
    groupId = g.id;
  } else {
    throw new ApiError("حدد مستلمي الرسالة (طالب أو مجموعة).", 400);
  }

  // تسلسل لكل سنتر (TM-000001) — نفس نمط طلبات المدرسين ضد سباق الترقيم
  const created = await db.$transaction(async (tx) => {
    const last = await tx.teacherMessage.findFirst({
      where: { centerId: teacher.centerId },
      orderBy: { seq: "desc" },
      select: { seq: true },
    });
    const seq = (last?.seq ?? 0) + 1;
    return tx.teacherMessage.create({
      data: {
        centerId: teacher.centerId,
        seq,
        teacherId: teacher.id,
        teacherName: teacher.name,
        studentId,
        groupId,
        messageText: text,
        status: "PENDING",
        dedupeKey: `teacherMsg:${teacher.centerId}:pending:${randomUUID()}`,
      },
      select: { id: true, seq: true },
    });
  }).catch(async (e) => {
    // سباق الترقيم → إعادة محاولة واحدة (نفس سياسة TeacherRequest)
    if (/unique constraint/i.test(e instanceof Error ? e.message : String(e))) {
      const last = await db.teacherMessage.findFirst({
        where: { centerId: teacher.centerId },
        orderBy: { seq: "desc" },
        select: { seq: true },
      });
      const seq = (last?.seq ?? 0) + 1;
      return db.teacherMessage.create({
        data: {
          centerId: teacher.centerId,
          seq,
          teacherId: teacher.id,
          teacherName: teacher.name,
          studentId,
          groupId,
          messageText: text,
          status: "PENDING",
          dedupeKey: `teacherMsg:${teacher.centerId}:pending:${randomUUID()}`,
        },
        select: { id: true, seq: true },
      });
    }
    throw e;
  });

  await notifyManagers(teacher.centerId, {
    type: "TEACHER_REQUEST",
    title: `رسالة مدرس بانتظار الموافقة — ${teacher.name}`,
    body: `رسالة لأولياء الأمور جاهزة من المدرس ${teacher.name} — تحتاج اعتمادك قبل الإرسال.`,
    link: "messages:teachers", // ب-٣: القسم مع اللينك — الضغطة بتفتح تاب رسائل المدرسين مباشرة
    refId: created.id,
  });

  await logAudit({
    user: { id: teacher.id, name: `مدرس: ${teacher.name}`, centerId: teacher.centerId },
    action: AUDIT.TM_SUBMITTED,
    entity: "TEACHER_MESSAGE",
    entityId: created.id,
    after: { targetType: body.targetType, groupId, studentId, chars: text.length },
  });

  return ok({ ok: true, message: { id: created.id, number: `TM-${String(created.seq).padStart(6, "0")}` } }, { status: 201 });
});

/** GET — رسايل المدرس نفسه (آخر 30) عشان يشوف حالة كل واحدة */
export const GET = handler(async () => {
  const teacher = await getPortalTeacher();
  if (!teacher) throw new ApiError("غير مسجل دخول.", 401);
  const messages = await db.teacherMessage.findMany({
    where: { centerId: teacher.centerId, teacherId: teacher.id },
    orderBy: { requestedAt: "desc" },
    take: 30,
    select: {
      id: true, seq: true, status: true, messageText: true, recipientCount: true,
      requestedAt: true, reviewedAt: true, reviewNote: true, deliveredCount: true,
      student: { select: { name: true } },
      group: { select: { name: true, subject: { select: { name: true } } } },
    },
  });
  return ok({
    messages: messages.map((m) => ({
      id: m.id,
      number: `TM-${String(m.seq).padStart(6, "0")}`,
      status: m.status,
      text: m.messageText,
      recipientCount: m.recipientCount,
      deliveredCount: m.deliveredCount,
      requestedAt: m.requestedAt,
      reviewedAt: m.reviewedAt,
      reviewNote: m.reviewNote,
      target: m.student ? `الطالب: ${m.student.name}` : m.group ? `مجموعة ${m.group.name}${m.group.subject ? ` (${m.group.subject.name})` : ""}` : "—",
    })),
  });
});
