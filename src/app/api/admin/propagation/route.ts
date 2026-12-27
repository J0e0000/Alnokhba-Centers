import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

/* ============================================================
   GET /api/admin/propagation — صفحة الانتشار + شاشة صحة البيانات
   (Batch 2 Phase 2c + 2d — أدمن المنصة فقط)
   ------------------------------------------------------------
   items: الـ16 بند — «قبل» (التمثيل القديم) → «بعد» (مصدر الحقيقة
   الجديد) + عدّاد مباشر: إجمالي/متصل/ناقص على كل السنترات.
   health: لكل سنتر — الفجوات اللي بتمنع النموذج يشتغل كامل
   (مدرس بدون نطاق، طالب بدون صف/شعبة، مجموعة بدون موعد/مادة-صف...).
============================================================ */

export const GET = handler(async () => {
  const user = await requireAdmin();
  void user;

  const centers = await db.center.findMany({ select: { id: true, name: true, status: true }, orderBy: { createdAt: "asc" } });

  // عدّادات مرة واحدة على مستوى المنصة
  const [
    stages, grades, gradesNoStage, streams, subjects, subjectGrades, subjectsLegacy,
    tGrades, tSubjects, tStreams, teachers, teachersNoScope, teachersNoSection,
    groups, groupsNoSG, groupsNoTeacher, slots, slotsNoMin, rooms, groupsNoRoom,
    students, studentsNoGrade, studentsNoStream, studentsWithSecondary, studentSubjects,
    legacyMirrorStudents,
  ] = await Promise.all([
    db.stage.count(),
    db.grade.count(),
    db.grade.count({ where: { stageId: null } }),
    db.stream.count(),
    db.subject.count(),
    db.subjectGrade.count(),
    db.subject.count({ where: { key: null } }),
    db.teacherGrade.count(),
    db.teacherSubject.count(),
    db.teacherStream.count(),
    db.teacher.count({ where: { isActive: true } }),
    db.teacher.count({ where: { isActive: true, teacherGrades: { none: {} } } }),
    db.teacher.count({ where: { isActive: true, languageSection: null } }),
    db.group.count({ where: { isActive: true } }),
    db.group.count({ where: { isActive: true, subjectGradeId: null } }),
    db.group.count({ where: { isActive: true, teacherId: null } }),
    db.scheduleSlot.count({ where: { isActive: true } }),
    db.scheduleSlot.count({ where: { isActive: true, startMin: null } }),
    db.room.count(),
    db.group.count({ where: { isActive: true, roomId: null } }),
    db.student.count({ where: { status: { not: "ARCHIVED" } } }),
    db.student.count({ where: { status: { not: "ARCHIVED" }, gradeId: null } }),
    db.student.count({ where: { status: { not: "ARCHIVED" }, streamId: null } }),
    db.student.count({ where: { status: { not: "ARCHIVED" }, streamId: { not: null } } }),
    db.studentSubject.count(),
    db.student.count({ where: { status: { not: "ARCHIVED" }, subjects: { not: null } } }),
  ]);

  const items = [
    { key: "stage", name: "المرحلة التعليمية", before: "نص حر على الصف («ابتدائي»)", after: "Stage — كيان مستقل بالسنتر", stats: { total: grades, linked: stages > 0 ? grades : 0, missing: gradesNoStage } },
    { key: "grade-stage", name: "الصف → المرحلة", before: "الصف سجل مفروش بلا أصل", after: "Grade.stageId — صلة فعلية", stats: { total: grades, linked: grades - gradesNoStage, missing: gradesNoStage } },
    { key: "stream", name: "شعبة/مسار الصف", before: "مفيش — الشعبة كلام", after: "Stream لكل صف (عام/علمي/أدبي/مسارات)", stats: { total: streams, linked: streams, missing: 0 } },
    { key: "subject", name: "المادة", before: "مادة مكررة لكل صف", after: "Subject واحد بالمفتاح الثابت", stats: { total: subjects, linked: subjects - subjectsLegacy, missing: subjectsLegacy } },
    { key: "subject-grade", name: "أين تُدرَّس المادة", before: "مفيش — الفلترة بالأسماء", after: "SubjectGrade (صف × مادة × شعبة)", stats: { total: subjectGrades, linked: subjectGrades, missing: 0 } },
    { key: "teacher-subjects", name: "مواد المدرس", before: "تخمين من مجموعاته", after: "TeacherSubject — مدخل إجباري", stats: { total: teachers, linked: teachers - teachersNoScope, missing: teachersNoScope } },
    { key: "teacher-grades", name: "صفوف المدرس", before: "تخمين من مجموعاته", after: "TeacherGrade — والمرحلة بتتشقّ", stats: { total: teachers, linked: teachers - teachersNoScope, missing: teachersNoScope } },
    { key: "teacher-streams", name: "شعب المدرس", before: "مفيش", after: "TeacherStream (ثانوي)", stats: { total: tStreams, linked: tStreams, missing: 0 } },
    { key: "teacher-section", name: "القسم اللغوي للمدرس", before: "مفيش", after: "Teacher.languageSection", stats: { total: teachers, linked: teachers - teachersNoSection, missing: teachersNoSection } },
    { key: "group-sg", name: "المجموعة → المادة×الصف", before: "gradeId/subjectId منفصلين بلا تحقق", after: "Group.subjectGradeId — صلة مُتحقَّقة", stats: { total: groups, linked: groups - groupsNoSG, missing: groupsNoSG } },
    { key: "group-teacher", name: "مدرس المجموعة", before: "اختياري وممكن فاضي", after: "إجباري عبر createGroup + من نطاقه", stats: { total: groups, linked: groups - groupsNoTeacher, missing: groupsNoTeacher } },
    { key: "slot-minutes", name: "موقع الحصة الزمني", before: "نصوص \"17:00\" وفحص بالنص", after: "ScheduleSlot.startMin/endMin أرقام", stats: { total: slots, linked: slots - slotsNoMin, missing: slotsNoMin } },
    { key: "group-room", name: "قاعة المجموعة", before: "اسم حر في نص", after: "Group.roomId → Room", stats: { total: rooms, linked: groups - groupsNoRoom, missing: groupsNoRoom } },
    { key: "student-grade", name: "صف الطالب", before: "اختياري", after: "إجباري عبر المسارات الجديدة", stats: { total: students, linked: students - studentsNoGrade, missing: studentsNoGrade } },
    { key: "student-stream", name: "شعبة الطالب", before: "مفيش", after: "Student.streamId (ثانوي)", stats: { total: studentsWithSecondary, linked: studentsWithSecondary, missing: 0 } },
    { key: "student-subjects", name: "مواد الطالب", before: "مرآة أسماء JSON بتتكسر بالتسمية", after: "StudentSubject بالإشارة (المرآة للعرض بس)", stats: { total: students, linked: studentSubjects > 0 ? studentSubjects : 0, missing: Math.max(0, legacyMirrorStudents - studentSubjects) } },
  ];

  // ===== صحة كل سنتر =====
  const health = [] as {
    centerId: string; centerName: string; status: string;
    checks: { key: string; label: string; value: number; ok: boolean }[];
    clean: boolean;
  }[];

  const [
    gStage, tScope, tSection, sGrade, sStream, gSG, gTeacher, gSlot, slotMin,
  ] = await Promise.all([
    db.grade.groupBy({ by: ["centerId"], _count: { _all: true }, where: { stageId: null } }),
    db.teacher.groupBy({ by: ["centerId"], _count: { _all: true }, where: { isActive: true, teacherGrades: { none: {} } } }),
    db.teacher.groupBy({ by: ["centerId"], _count: { _all: true }, where: { isActive: true, languageSection: null } }),
    db.student.groupBy({ by: ["centerId"], _count: { _all: true }, where: { status: { not: "ARCHIVED" }, gradeId: null } }),
    db.student.groupBy({ by: ["centerId"], _count: { _all: true }, where: { status: { not: "ARCHIVED" }, streamId: null, grade: { stageRef: { order: { gte: 3 } } } } }),
    db.group.groupBy({ by: ["centerId"], _count: { _all: true }, where: { isActive: true, subjectGradeId: null } }),
    db.group.groupBy({ by: ["centerId"], _count: { _all: true }, where: { isActive: true, teacherId: null } }),
    db.group.groupBy({ by: ["centerId"], _count: { _all: true }, where: { isActive: true, schedules: { none: {} } } }),
    db.scheduleSlot.groupBy({ by: ["centerId"], _count: { _all: true }, where: { isActive: true, startMin: null } }),
  ]);
  const byCenter = (rows: { centerId: string; _count: { _all: number } }[]) => new Map(rows.map((r) => [r.centerId, r._count._all]));
  const m = {
    gStage: byCenter(gStage), tScope: byCenter(tScope), tSection: byCenter(tSection),
    sGrade: byCenter(sGrade), sStream: byCenter(sStream), gSG: byCenter(gSG),
    gTeacher: byCenter(gTeacher), gSlot: byCenter(gSlot), slotMin: byCenter(slotMin),
  };
  for (const c of centers) {
    const checks = [
      { key: "grade-stage", label: "صفوف بدون مرحلة", value: m.gStage.get(c.id) ?? 0, ok: (m.gStage.get(c.id) ?? 0) === 0 },
      { key: "teacher-scope", label: "مدرسين بدون نطاق", value: m.tScope.get(c.id) ?? 0, ok: (m.tScope.get(c.id) ?? 0) === 0 },
      { key: "teacher-section", label: "مدرسين بدون قسم لغوي", value: m.tSection.get(c.id) ?? 0, ok: (m.tSection.get(c.id) ?? 0) === 0 },
      { key: "student-grade", label: "طلاب بدون صف", value: m.sGrade.get(c.id) ?? 0, ok: (m.sGrade.get(c.id) ?? 0) === 0 },
      { key: "student-stream", label: "طلاب ثانوي بدون شعبة", value: m.sStream.get(c.id) ?? 0, ok: (m.sStream.get(c.id) ?? 0) === 0 },
      { key: "group-sg", label: "مجموعات بدون مادة-صف", value: m.gSG.get(c.id) ?? 0, ok: (m.gSG.get(c.id) ?? 0) === 0 },
      { key: "group-teacher", label: "مجموعات بدون مدرس", value: m.gTeacher.get(c.id) ?? 0, ok: (m.gTeacher.get(c.id) ?? 0) === 0 },
      { key: "group-slot", label: "مجموعات بدون موعد", value: m.gSlot.get(c.id) ?? 0, ok: (m.gSlot.get(c.id) ?? 0) === 0 },
      { key: "slot-min", label: "مواعيد بدون موقع رقمي", value: m.slotMin.get(c.id) ?? 0, ok: (m.slotMin.get(c.id) ?? 0) === 0 },
    ];
    health.push({
      centerId: c.id, centerName: c.name, status: c.status,
      checks, clean: checks.every((x) => x.ok),
    });
  }

  return ok({ items, health });
});
