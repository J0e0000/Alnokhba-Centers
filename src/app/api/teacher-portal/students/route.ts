import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { rateLimit, ApiError } from "@/lib/auth";
import { getPortalTeacher } from "@/lib/teacher-auth";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// ============================= GET — طلابي (طلاب مجموعاتي) =============================
// ملاحظة خصوصية: بيانات التواصل (تليفون الطالب/ولي الأمر) مش بتظهر للمدرس

export const GET = handler(async () => {
  const teacher = await getPortalTeacher();
  if (!teacher) return ok({ teacher: null });

  const groups = await db.group.findMany({
    where: { teacherId: teacher.id, isActive: true },
    include: {
      subject: true,
      grade: true,
      students: {
        where: { status: "ACTIVE" },
        include: { student: { select: { id: true, name: true, code: true, status: true } } },
      },
    },
    orderBy: { name: "asc" },
  });

  return ok({
    teacher: { name: teacher.name, center: teacher.center },
    groups: groups.map((g) => ({
      id: g.id,
      name: g.name,
      subject: g.subject.name,
      gradeName: g.grade.name,
      room: g.room,
      students: g.students
        .map((r) => r.student)
        .sort((a, b) => a.name.localeCompare(b.name, "ar"))
        .map((st) => ({ id: st.id, name: st.name, code: st.code })),
    })),
  });
});

// ============================= POST — إسناد طالب لمجموعة من مجموعاتي (§9) =============================
// المدرس بيضيف/يشيل طالب من مجموعته هو بس — التحقق سيرفري: المجموعة لازم تكون
// من مجموعات المدرس، والطالب نشط. ممنوع التعديل على مجموعات غيره إطلاقًا.
type AssignBody = {
  action?: "add-group" | "remove-group";
  studentId?: string;
  studentCode?: string; // البورتال بيعرف الكود — البحث بيتم بالكود لو مفيش id
  groupId?: string;
};

export const POST = handler(async (req: Request) => {
  const teacher = await getPortalTeacher();
  if (!teacher) throw new ApiError("سجل دخولك الأول.", 401);
  rateLimit(`teacher-assign:${teacher.id}`, 30, 60_000);
  const body = await readJson<AssignBody>(req);
  const action = body.action;
  if (action !== "add-group" && action !== "remove-group") throw new ApiError("عملية غير معروفة.", 400);

  // المجموعة لازم تكون من مجموعات المدرس هو بس — عزل صارم
  const group = await db.group.findFirst({
    where: { id: String(body.groupId ?? ""), centerId: teacher.centerId, teacherId: teacher.id, isActive: true },
    include: { subject: { select: { name: true } } },
  });
  if (!group) throw new ApiError("المجموعة دي مش من مجموعاتك — مينفعش تعدل فيها.", 403);

  const codeQ = String(body.studentCode ?? "").trim();
  const student = await db.student.findFirst({
    where: body.studentId
      ? { id: String(body.studentId), centerId: teacher.centerId, status: "ACTIVE" }
      : { code: codeQ, centerId: teacher.centerId, status: "ACTIVE" },
    select: { id: true, name: true, code: true },
  });
  if (!student) throw new ApiError(codeQ ? `مفيش طالب نشط بالكود ${codeQ} في السنتر.` : "الطالب مش موجود أو مش نشط.", 404);

  if (action === "add-group") {
    const created = await db.studentGroup.upsert({
      where: { studentId_groupId: { studentId: student.id, groupId: group.id } },
      create: { studentId: student.id, groupId: group.id, registeredBy: `مدرس: ${teacher.name}` },
      update: { status: "ACTIVE" },
      select: { id: true },
    });
    await logAudit({
      user: { id: "anonymous", name: `مدرس: ${teacher.name}`, centerId: teacher.centerId },
      action: "إسناد طالب لمجموعة من بورتال المدرس", entity: "STUDENT_GROUP", entityId: created.id,
      after: { student: student.code, group: group.name, subject: group.subject.name },
      reason: "المدرس جهّز عضوية الطالب قبل الحصة — الحضور هيتعرف عليه تلقائيًا",
    });
    return ok({ ok: true, action, group: group.name, student: student.name });
  }

  // remove-group — الشيل كمان مسموح للمدرس على مجموعته
  const reg = await db.studentGroup.findUnique({
    where: { studentId_groupId: { studentId: student.id, groupId: group.id } },
    select: { id: true, status: true },
  });
  if (!reg) throw new ApiError("الطالب مش مسجل في المجموعة دي أصلًا.", 404);
  await db.studentGroup.update({ where: { id: reg.id }, data: { status: "CANCELLED" } });
  await logAudit({
    user: { id: "anonymous", name: `مدرس: ${teacher.name}`, centerId: teacher.centerId },
    action: "شيل طالب من مجموعة من بورتال المدرس", entity: "STUDENT_GROUP", entityId: reg.id,
    after: { student: student.code, group: group.name, status: "CANCELLED" },
  });
  return ok({ ok: true, action, group: group.name, student: student.name });
});
