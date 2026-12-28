/* ============================================================
   curriculum-seed.ts — بذر المنهج المصري الكاني لأي سنتر (Batch 2)
   ------------------------------------------------------------
   نفس المنطق لسكريبت سنتر إكسبريس ولزر «إضافة سنتر» عند أدمن المنصة:
   upserts بالمفاتيح الثابتة، مقارنة قبل الكتابة (مفيش استبدال لقيمة
   عدّلها مدير)، dry-run بيرجع الأرقام من غير كتابة، idempotent بالكامل.
   ممنوع فيه أي بيانات وهمية: سنتر + مراحل + صفوف + شعب + مواد + مصفوفة وخلاص.
============================================================ */
import { db } from "@/lib/db";

/** نسخة محلية من ApiError — عشان البذر يشتغل من السكريبتات (tsx) من غير سلسلة
 *  server-only بتاعة auth.ts؛ السلوك نفسه: رسالة + status يوصل لرد الـAPI. */
class ApiError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
import {
  CURRICULUM_STAGES, CURRICULUM_GRADES, CURRICULUM_STREAMS,
  CURRICULUM_SUBJECTS, CURRICULUM_MATRIX,
} from "@/config/egypt-curriculum";

const STREAM_ORDER: Record<string, number> = {
  general: 0, sci: 1, lit: 2, sci_bio: 1, sci_math: 2,
  bac_med: 3, bac_eng: 4, bac_bus: 5, bac_arts: 6,
};
const SUBJECT_ORDER: Record<string, number> = Object.fromEntries(
  CURRICULUM_SUBJECTS.map((s, i) => [s.key, i + 1]),
);

export type CurriculumSeedResult = {
  created: { stages: number; grades: number; streams: number; subjects: number; subjectGrades: number };
  skipped: string[];
};

/**
 * بذر/استكمال المنهج القياسي للسنتر. التكرار آمن: كل خطوة بتقارن قبل الكتابة
 * وبتخطى الموجود — وبتفعّل المواد الموقوفة بدل ما تعيد إنشائها.
 */
/**
 * بنود المالك 28/12 (الجزء التاني بند ٤): نطاق البذر — stages اختياري بأسماء المراحل.
 * لسنتر النخبة: ["ثانوي"] بس → الصفوف والمواد اللي بره النطاق مبتتكريتش خالص.
 * أي حاجة موجودة في السنتر ومش في النطاق متتمسحش ومتتعطلش — بتتساب زي ما هي.
 * الفلترة في مكان واحد هنا — لو المالك عايز يزود مرحلة تاني: سطر في نداء البذر.
 */
export async function seedCenterCurriculum(
  centerId: string,
  dryRun = false,
  opts?: { stages?: string[] },
): Promise<CurriculumSeedResult> {
  const stageFilter = opts?.stages?.length ? new Set(opts.stages) : null;
  const gradesAllowed = stageFilter
    ? CURRICULUM_GRADES.filter((g) => {
        const st = CURRICULUM_STAGES.find((s) => s.code === g.stageCode);
        return st ? stageFilter.has(st.name) : false;
      })
    : CURRICULUM_GRADES;
  const allowedGradeCodes = new Set(gradesAllowed.map((g) => g.code));
  const matrixFiltered = stageFilter
    ? CURRICULUM_MATRIX.filter((r) => allowedGradeCodes.has(r.grade))
    : CURRICULUM_MATRIX;
  const subjectsUsed = new Set(matrixFiltered.map((r) => r.subject));
  const subjectsAllowed = stageFilter
    ? CURRICULUM_SUBJECTS.filter((s) => subjectsUsed.has(s.key))
    : CURRICULUM_SUBJECTS;
  const streamsAllowed = stageFilter
    ? CURRICULUM_STREAMS.filter((s) => allowedGradeCodes.has(s.grade))
    : CURRICULUM_STREAMS;
  const created = { stages: 0, grades: 0, streams: 0, subjects: 0, subjectGrades: 0 };
  const skipped: string[] = [];

  // تشخيص (إصلاح 500 الإنتاج): اسم الخطوة اللي فشلت + سببها الأصلي في الرسالة المرئية
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      const msg = e instanceof Error ? `${e.message} [${(e as { code?: string }).code ?? ""}]`.slice(0, 260) : String(e);
      throw new ApiError(`seed-fail@${name}: ${msg}`, 500);
    }
  };

  // ===== المراحل =====
  await step("stages", async () => {
    for (const st of stageFilter ? CURRICULUM_STAGES.filter((s) => stageFilter.has(s.name)) : CURRICULUM_STAGES) {
      const existing = dryRun ? null : await db.stage.findFirst({ where: { centerId, name: st.name } });
      if (!existing) {
        if (!dryRun) await db.stage.create({ data: { centerId, name: st.name, order: st.order, code: st.code } });
        created.stages++;
      } else {
        skipped.push(`المرحلة «${st.name}» موجودة`);
      }
    }
  });
  const stageMap = dryRun ? new Map<number, string>() : new Map(
    (await db.stage.findMany({ where: { centerId }, select: { id: true, order: true } })).map((s) => [s.order, s.id]),
  );

  // ===== الصفوف (12 — بدون KG) — من نطاق البذر =====
  await step("grades", async () => {
    for (const gr of gradesAllowed) {
      const existing = dryRun ? null : await db.grade.findFirst({ where: { centerId, name: gr.name } });
      if (!existing) {
        if (!dryRun) {
          await db.grade.create({
            data: { centerId, name: gr.name, code: gr.code, order: gr.order, stageId: stageMap.get(Number(gr.stageCode)) ?? null },
          });
        }
        created.grades++;
      } else {
        skipped.push(`الصف «${gr.name}» موجود`);
      }
    }
  });
  const gradeMap = dryRun ? new Map<string, string>() : new Map(
    (await db.grade.findMany({ where: { centerId }, select: { id: true, code: true } }))
      .filter((g) => g.code).map((g) => [g.code as string, g.id]),
  );

  // ===== شعب الصفوف — من نطاق البذر =====
  await step("streams", async () => {
    for (const { grade, streams } of streamsAllowed) {
      const gradeId = gradeMap.get(grade);
      if (!dryRun && !gradeId) continue;
      for (const st of streams) {
        const existing = dryRun || !gradeId ? null : await db.stream.findFirst({ where: { centerId, gradeId, key: st.key } });
        if (!existing) {
          if (!dryRun && gradeId) {
            await db.stream.create({
              data: {
                centerId, gradeId, key: st.key, name: st.name, system: st.system,
                order: STREAM_ORDER[st.key] ?? 9, isActive: st.isActive,
              },
            });
          }
          created.streams++;
        }
      }
    }
  });
  const streamMap = dryRun ? new Map<string, Map<string, string>>() : new Map(
    (await db.stream.findMany({ where: { centerId }, select: { id: true, gradeId: true, key: true } }))
      .reduce((acc, s) => {
        if (!acc.has(s.gradeId)) acc.set(s.gradeId, new Map());
        acc.get(s.gradeId)!.set(s.key, s.id);
        return acc;
      }, new Map<string, Map<string, string>>()),
  );

  // ===== المواد — سجل واحد لكل مادة (upsert بالمفتاح ثم الاسم) =====
  await step("subjects", async () => {
    for (const s of subjectsAllowed) {
      const existing = dryRun ? null : await db.subject.findFirst({ where: { centerId, OR: [{ key: s.key }, { name: s.name }] } });
      if (!existing) {
        if (!dryRun) await db.subject.create({ data: { centerId, key: s.key, name: s.name, order: SUBJECT_ORDER[s.key] ?? 99 } });
        created.subjects++;
      } else if (!dryRun && !existing.isActive) {
        await db.subject.update({ where: { id: existing.id }, data: { isActive: true, ...(existing.key ? {} : { key: s.key }) } });
        skipped.push(`المادة «${s.name}» كانت موقوفة — اتفعلت`);
      } else {
        skipped.push(`المادة «${s.name}» موجودة`);
      }
    }
  });
  const subjectMap = dryRun ? new Map<string, string>() : new Map(
    (await db.subject.findMany({ where: { centerId }, select: { id: true, key: true } }))
      .filter((s) => s.key).map((s) => [s.key as string, s.id]),
  );

  // ===== مصفوفة الصف→مادة =====
  const countedByKey = new Map(CURRICULUM_SUBJECTS.map((s) => [s.key, s.counted]));
  await step("matrix", async () => {
    for (const row of matrixFiltered) {
      const gradeId = gradeMap.get(row.grade);
      const subjectId = subjectMap.get(row.subject);
      if (!dryRun && (!gradeId || !subjectId)) continue;
      const streamId = row.stream ? streamMap.get(gradeId!)?.get(row.stream) ?? null : null;
      const existing = dryRun ? null : await db.subjectGrade.findFirst({ where: { gradeId: gradeId!, subjectId: subjectId!, streamId } });
      if (!existing) {
        if (!dryRun && gradeId && subjectId) {
          await db.subjectGrade.create({
            data: {
              centerId, gradeId, subjectId, streamId,
              counted: countedByKey.get(row.subject) ?? true,
              marks: row.marks ?? null,
              isOffered: row.isOffered ?? true,
              electiveGroup: row.electiveGroup ?? null,
              order: SUBJECT_ORDER[row.subject] ?? 99,
            },
          });
        }
        created.subjectGrades++;
      }
    }
  });

  return { created, skipped };
}
