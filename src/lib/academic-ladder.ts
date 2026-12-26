import { db } from "@/lib/db";

/* ============================================================
   سلّم المراحل المصري القياسي (brief الإنتاج A1 — قرار المالك)
   ------------------------------------------------------------
   - ثلاث مراحل × 12 صف، بكود مرحلة (الرقم الأول في كود الطالب)
     وكود صف من رقمين: 11..16 ابتدائي · 21..23 إعدادي · 31..33 ثانوي.
   - ترتيب الصفوف القياسي 1..12 هو المرجع اللي مواد fromGradeOrder
     بتتفلتر بيه (فيزياء من الأول الثانوي = 10).
   - ensureAcademicLadder(idempotent): بيشتغل عند إنشاء سنتر جديد
     (سكريبت السنتر الجديد) — السنتر اللي عنده مراحل أصلاً بيتخطى
     (بيتعامل معاه سكريبت الـbackfill للموجودين).
   - الأكواد الحالية لأي طالب عمره ما بتتلمس — الكود بيتولد للجديد بس.
============================================================ */

export type LadderStage = { name: string; code: string; grades: string[] };

export const EGYPT_LADDER: LadderStage[] = [
  { name: "ابتدائي", code: "1", grades: ["الأول الابتدائي", "الثاني الابتدائي", "الثالث الابتدائي", "الرابع الابتدائي", "الخامس الابتدائي", "السادس الابتدائي"] },
  { name: "إعدادي", code: "2", grades: ["الأول الإعدادي", "الثاني الإعدادي", "الثالث الإعدادي"] },
  { name: "ثانوي", code: "3", grades: ["الأول الثانوي", "الثاني الثانوي", "الثالث الثانوي"] },
];

/** المقررات القياسية + أقل ترتيب صف (من سلّم 1..12) بيظهر عنده — null = كل المراحل */
export const EGYPT_SUBJECTS: { name: string; fromGradeOrder: number | null }[] = [
  { name: "عربي", fromGradeOrder: 1 },
  { name: "إنجليزي", fromGradeOrder: 1 },
  { name: "رياضيات", fromGradeOrder: 1 },
  { name: "علوم", fromGradeOrder: 1 },
  { name: "دراسات", fromGradeOrder: 1 },
  { name: "دين", fromGradeOrder: 1 },
  { name: "حاسب آلي", fromGradeOrder: 1 },
  { name: "لغة ثانية", fromGradeOrder: 1 },
  { name: "تاريخ", fromGradeOrder: 7 }, // من الأول الإعدادي
  { name: "جغرافيا", fromGradeOrder: 7 },
  { name: "فيزياء", fromGradeOrder: 10 }, // من الأول الثانوي
  { name: "كيمياء", fromGradeOrder: 10 },
  { name: "أحياء", fromGradeOrder: 10 },
  { name: "جيولوجيا", fromGradeOrder: 10 },
  { name: "فلسفة", fromGradeOrder: 10 },
  { name: "منطق", fromGradeOrder: 10 },
  { name: "إحصاء", fromGradeOrder: 10 },
];

/** كود الصف من رقمين: كود المرحلة + رقم الصف جوه المرحلة (11..16 · 21..23 · 31..33) */
export function gradeCodeFor(stageCode: string, indexInStage: number): string {
  return `${stageCode}${indexInStage + 1}`;
}

export type LadderSeedResult = { created: boolean; stages: number; grades: number; subjects: number };

/**
 * يضمن السلّم الكامل للسنتر (idempotent):
 * - سنتر عنده أي Stage أصلاً → متلمسش (created:false) — عشان ما نضغطش
 *   فوق تعديلات المدير اليدوية.
 * - سنتر فاضي → 3 مراحل + 12 صف بكودين صحيحين + قايمة المواد القياسية.
 * بتستدعى من سكريبت إنشاء سنتر جديد (scripts/seed-teachers-center.ts).
 */
export async function ensureAcademicLadder(centerId: string): Promise<LadderSeedResult> {
  const existingStages = await db.stage.count({ where: { centerId } });
  if (existingStages > 0) {
    return { created: false, stages: existingStages, grades: 0, subjects: 0 };
  }
  let stageCount = 0;
  let gradeCount = 0;
  let order = 0;
  for (const [si, st] of EGYPT_LADDER.entries()) {
    const stage = await db.stage.create({
      data: { centerId, name: st.name, code: st.code, order: si + 1 },
    });
    stageCount += 1;
    for (const [gi, gradeName] of st.grades.entries()) {
      order += 1;
      await db.grade.create({
        data: {
          centerId,
          name: gradeName,
          code: gradeCodeFor(st.code, gi),
          stage: st.name, // النص المتزامن للعرض والتوافق
          stageId: stage.id,
          order,
        },
      });
      gradeCount += 1;
    }
  }
  let subjectCount = 0;
  for (const subj of EGYPT_SUBJECTS) {
    await db.subject.create({
      data: { centerId, name: subj.name, fromGradeOrder: subj.fromGradeOrder },
    }).catch(() => { /* موجودة (سنتر مضاف يدويًا جزئيًا) — تجاهل */ });
    subjectCount += 1;
  }
  return { created: true, stages: stageCount, grades: gradeCount, subjects: subjectCount };
}
