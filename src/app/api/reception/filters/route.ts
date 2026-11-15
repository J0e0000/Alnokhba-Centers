import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireCenterUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/reception/filters — أبعاد الفلاتر الأكاديمية لشاشة الاستقبال.
 * القيم من تصنيفات السنتر الموجودة فعلًا (Grade/Subject/Teacher/Group) —
 * مفيش اختراع تصنيفات جديدة: المرحلة/الصف من جدول Grade، والمادة والمدرس
 * والمجموعة من جداولها. call واحدة خفيفة — الواجهة تكاشيها.
 */
export const GET = handler(async () => {
  const user = await requireCenterUser();

  const [grades, subjects, teachers, groups] = await Promise.all([
    db.grade.findMany({
      where: { centerId: user.centerId },
      select: { id: true, name: true, order: true },
      orderBy: [{ order: "asc" }, { name: "asc" }],
    }),
    db.subject.findMany({
      where: { centerId: user.centerId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.teacher.findMany({
      where: { centerId: user.centerId, isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.group.findMany({
      where: { centerId: user.centerId, isActive: true },
      select: {
        id: true, name: true, room: true, sessionPrice: true,
        gradeId: true, subjectId: true, teacherId: true,
      },
      orderBy: [{ order: "asc" }, { name: "asc" }],
    }),
  ]);

  return ok({ grades, subjects, teachers, groups });
});
