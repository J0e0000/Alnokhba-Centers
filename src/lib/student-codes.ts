import "server-only";
import { db } from "@/lib/db";
import { ApiError, generateStudentCode } from "@/lib/auth";

/* ============================================================
   نظام أكواد الطلاب الهرمي — بادئة الصف + رقم تسلسلي
   ------------------------------------------------------------
   - الكود = بادئة الصف (Grade.code، قابلة للتهيئة من الإعدادات)
     + رقم تسلسلي لكل صف مستقل، بيدور لـ4 خانات وبتتوسع تلقائيًا:
     10|0001 → 100001 … 10|9999 → 109999 … 10|10000 → 1010000.
   - العدّاد (GradeCodeCounter.next) بيزيد بـUPDATE ذرّي واحد
     (increment) — مفيش عدّ بالسكان ولا recount، فمفيش سباقات ولا
     إعادة استخدام حتى بعد حذف طالب (العدّاد عمره ما يرجع لورا).
   - أول تشغيل لصف: العدّاد بيتزرع من بعد *أكبر* كود موجود فعليًا
     بنفس البادئة في السنتر كله (مش عدّ طلاب) — حفظ كامل للأكواد
     الحالية واللي اتحذفت قبل التشغيل بتبدأ من فوق آخر كود حي.
   - التفرد مضمون بمستوى الداتابيز (centerId_code unique) + إعادة
     محاولة على P2002 في نداء التسجيل نفسه (لو كود يدوي قديم
     اتفادى بالصدفة — نادر جدًا بعد البذر من الموجود).
   - الاستدعاء لازم جوه transaction التسجيل نفسه (نفس نمط
     generateStudentCode — tx مش db عام عشان deadlock الpool).
   - الصف من غير بادئة أو القدرة مقفولة → النظام العادي (عشوائي
     5 خانات) — صفر تغيير للسلوك الموجود.
============================================================ */

const SEQ_MIN_WIDTH = 4; // PREFIX_4 (النظام القديم) — أقل عدد خانات للرقم التسلسلي، بيتوسع تلقائيًا فوقه
const SEQ_WIDTH_STAGE_GRADE_5 = 3; // STAGE_GRADE_5 (قرار المالك 26/12/2026): مرحلة(1)+صف(1)+تسلسلي 3 → 5 خانات

/**
 * شكل الكود من بادئة + رقم تسلسلي: padStart مش بيقص أبدًا → التوسيع تلقائي.
 * الـwidth بيتحدد من خطة السنتر: STAGE_GRADE_5 (3 خانات) أو PREFIX_4 (4 خانات).
 * فوق 999 التسلسلي بيكبر لـ4 خانات لوحده (6 خانات إجمالي) — تسجيل عمره ما بيفشل
 * ولا رقم بيتعاد استخدامه (قرار المالك: التوسيع بدل الفشل).
 */
export function hierarchicalCode(prefix: string, seq: number, width: number = SEQ_WIDTH_STAGE_GRADE_5): string {
  return `${prefix}${String(seq).padStart(width, "0")}`;
}

/** أكبر رقم تسلسلي موجود بالفعل بنفس البادئة في السنتر كله (أكواد حية) */
async function maxIssuedSeqForPrefix(
  client: Pick<import("@prisma/client").Prisma.TransactionClient, "student">,
  centerId: string,
  prefix: string,
): Promise<number> {
  const rows = await client.student.findMany({
    where: { centerId, code: { startsWith: prefix } },
    select: { code: true },
  });
  let max = 0;
  for (const r of rows) {
    const rest = r.code.slice(prefix.length);
    if (/^\d+$/.test(rest)) {
      const seq = parseInt(rest, 10);
      if (Number.isFinite(seq) && seq > max) max = seq;
    }
  }
  return max;
}

type TxClient = import("@prisma/client").Prisma.TransactionClient;

/**
 * توليد كود الطالب جوه transaction التسجيل:
 * - القدرة مفعّلة + الصف له بادئة → تسلسلي هرمي من عدّاد الصف.
 * - غير كده → العشوائي 5 خانات (السلوك الحالي زي ما هو).
 * ⚠️ فحص القدرة لازم يتقرا *بره* المعاملة (hasCapability ممكن يعمل بذر
 * افتراضي أول مرة — nested write جوه tx على SQLite بيعمل deadlock) —
 * المرّر جاهز في opts.
 * ترجع { code, hierarchical } عشان الرد يوضّح طريقة التوليد.
 */
export async function generateStudentCodeInTx(
  tx: TxClient,
  centerId: string,
  gradeId: string | null | undefined,
  opts?: { hierarchical?: boolean },
): Promise<{ code: string; hierarchical: boolean }> {
  const enabled = opts?.hierarchical === true;
  if (!enabled || !gradeId) {
    return { code: await generateStudentCode(centerId, tx), hierarchical: false };
  }

  const grade = await tx.grade.findFirst({
    where: { id: gradeId, centerId },
    select: { id: true, code: true },
  });
  if (!grade?.code) {
    return { code: await generateStudentCode(centerId, tx), hierarchical: false };
  }
  const prefix = grade.code;

  // عرض التسلسلي من خطة السنتر (brief الإنتاج A2): STAGE_GRADE_5 = 3 خانات
  // (مرحلة+صف+تسلسلي → 5 خانات) — PREFIX_4 = النظام القديم 4 خانات.
  // السكيمة بتتقرا من جوه المعاملة (findUnique عادي — مش hasCapability
  // اللي بيوجع على SQLite) فالمستدعين مش محتاجين حاجة.
  const centerRow = await tx.center.findUnique({
    where: { id: centerId },
    select: { codeScheme: true },
  });
  const seqWidth = centerRow?.codeScheme === "PREFIX_4" ? SEQ_MIN_WIDTH : SEQ_WIDTH_STAGE_GRADE_5;

  // عدّاد الصف — أول تشغيل؟ بذر من بعد أكبر كود حي بنفس البادئة (مش عدّ)
  let counter = await tx.gradeCodeCounter.findUnique({ where: { gradeId } });
  if (!counter) {
    const maxSeq = await maxIssuedSeqForPrefix(tx, centerId, prefix);
    counter = await tx.gradeCodeCounter.create({
      data: { centerId, gradeId, next: maxSeq + 1 },
    }).catch(async (e) => {
      // سباق تهيئة بين طلبين متوازيين — الصف موجود خلاص، كمّل بقيمته
      if (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002") {
        const c = await tx.gradeCodeCounter.findUniqueOrThrow({ where: { gradeId } });
        // العدّاد المتسابق ممكن يكون أقل من اللي كنا هنبدأوا بيه — الزيادة للأمام بس
        const maxSeq2 = await maxIssuedSeqForPrefix(tx, centerId, prefix);
        if (c.next <= maxSeq2) {
          return tx.gradeCodeCounter.update({ where: { gradeId }, data: { next: maxSeq2 + 1 } });
        }
        return c;
      }
      throw e;
    });
  }

  // الزيادة الذرّية — UPDATE واحد على مستوى الداتابيز، مفيش اتنين بياخدوا نفس الرقم
  const bumped = await tx.gradeCodeCounter.update({
    where: { gradeId },
    data: { next: { increment: 1 } },
    select: { next: true },
  });
  return { code: hierarchicalCode(prefix, bumped.next - 1, seqWidth), hierarchical: true };
}

/** إزاحة عدّاد الصف للأمام فقط (إدارة المدير) — الرجوع لورا ممنوع (مفيش إعادة استخدام) */
export async function advanceGradeCounter(
  centerId: string,
  gradeId: string,
  next: number,
): Promise<{ next: number }> {
  if (!Number.isInteger(next) || next < 1) throw new ApiError("الرقم التسلسلي لازم يكون عدد صحيح ≥ 1.");
  const grade = await db.grade.findFirst({ where: { id: gradeId, centerId }, select: { id: true, code: true } });
  if (!grade) throw new ApiError("المرحلة مش موجودة.", 404);
  if (!grade.code) throw new ApiError("الصف من غير بادئة — اضبط البادئة الأول.");
  return db.$transaction(async (tx) => {
    let counter = await tx.gradeCodeCounter.findUnique({ where: { gradeId } });
    if (!counter) {
      const maxSeq = await maxIssuedSeqForPrefix(tx, centerId, grade.code!);
      counter = await tx.gradeCodeCounter.create({ data: { centerId, gradeId, next: Math.max(maxSeq + 1, 1) } });
    }
    if (next < counter.next) {
      throw new ApiError(
        `مينفعش ترجّع العدّاد لورا — الرقم الجاي الحالي ${counter.next}. الرجوع بيعيد استخدام أكواد اتدفعت فلوس بيها.`,
        422,
      );
    }
    const updated = await tx.gradeCodeCounter.update({ where: { gradeId }, data: { next }, select: { next: true } });
    return { next: updated.next };
  });
}
