/**
 * backfill المراحل والصفوف للسنترات الموجودة (brief الإنتاج A1/A2)
 * ------------------------------------------------------------
 * للسنترات اللي اشتغلت قبل نموذج Stage: بيبني Stage من نصوص
 * Grade.stage الموجودة، يوصّل الصفوف بالمراحل، ويعيّن Grade.code
 * من رقمين (31/32/33…) بحسب كود المرحلة وترتيب الصف داخلها.
 *
 * خطوط حمراء محترمة هنا:
 * - أكواد الطلاب الحالية وqrToken عمره ما بيتلمس — checksum قبل/بعد.
 * - Dry-run افتراضي: بيطبع الخطة بالكامل من غير أي كتابة.
 * - التطبيق فعليًا لازم --confirm.
 * - مادة السنتر من غير fromGradeOrder — الموجودين ما بيتأثروش بالفلترة.
 *
 * الاستخدام:
 *   DATABASE_URL="<pooler>" npx tsx scripts/backfill-stages-grades.mts           # dry-run
 *   DATABASE_URL="<pooler>" npx tsx scripts/backfill-stages-grades.mts --confirm # تطبيق
 */
import { db } from "../src/lib/db";
import { EGYPT_LADDER, gradeCodeFor } from "../src/lib/academic-ladder";

const APPLY = process.argv.includes("--confirm");
const STAGE_CODES = new Map(EGYPT_LADDER.map((s) => [s.name, s.code]));

const STAGE_ORDER: Record<string, number> = { ابتدائي: 1, إعدادي: 2, ثانوي: 3 };
function stageCodeFor(name: string): string | null {
  return STAGE_CODES.get(name.trim()) ?? null;
}

async function studentChecksum() {
  const rows = await db.student.findMany({ select: { code: true, qrToken: true }, orderBy: { id: "asc" } });
  let sum = 0;
  for (const r of rows) sum += r.code.length + r.qrToken.length;
  return { count: rows.length, sum };
}

async function backfillCenter(centerId: string, centerName: string) {
  const grades = await db.grade.findMany({
    where: { centerId },
    orderBy: [{ order: "asc" }, { name: "asc" }],
    select: { id: true, name: true, code: true, stage: true, stageId: true, order: true },
  });
  if (!grades.length) {
    console.log(`• ${centerName}: من غير صفوف — تخطي`);
    return { stages: 0, gradesLinked: 0, codesSet: 0 };
  }

  // 1) المراحل — من نصوص Grade.stage القائمة (فريدة) + السلّم القياسي لو ناقص
  const stageNames = new Set<string>();
  for (const g of grades) if (g.stage?.trim()) stageNames.add(g.stage.trim());
  const existingStages = await db.stage.findMany({ where: { centerId }, select: { id: true, name: true, code: true } });
  const stageByName = new Map(existingStages.map((s) => [s.name, s]));
  let stagesCreated = 0;
  for (const name of stageNames) {
    if (stageByName.has(name)) continue;
    if (!APPLY) {
      console.log(`  [dry] مرحلة جديدة: «${name}» (code: ${stageCodeFor(name) ?? "—"})`);
      continue;
    }
    const st = await db.stage.create({
      data: { centerId, name, code: stageCodeFor(name), order: STAGE_ORDER[name] ?? existingStages.length + 1 },
    });
    stageByName.set(name, { id: st.id, name, code: st.code });
    stagesCreated += 1;
    console.log(`  ✓ مرحلة: «${name}» (code: ${st.code ?? "—"})`);
  }
  // مراحل السلّم القياسي الناقصة كليًا (سنتر عنده صفوف بدون نص stage)
  for (const st of EGYPT_LADDER) {
    if (stageByName.has(st.name) || !stageNames.size) continue;
    const needed = grades.some((g) => !g.stage && !g.stageId);
    if (!needed) break;
    if (!APPLY) {
      console.log(`  [dry] مرحلة قياسية ناقصة: «${st.name}»`);
      continue;
    }
    const created = await db.stage.create({ data: { centerId, name: st.name, code: st.code, order: STAGE_ORDER[st.name] } });
    stageByName.set(st.name, { id: created.id, name: st.name, code: st.code });
    stagesCreated += 1;
    console.log(`  ✓ مرحلة قياسية: «${st.name}»`);
  }

  // 2) توصيل الصفوف + أكواد الصف من رقمين
  // ترتيب الصف داخل المرحلة = ترتيبه بين صفوف نفس المرحلة (بالـorder الحالي)
  const perStageIndex = new Map<string, number>();
  let gradesLinked = 0;
  let codesSet = 0;
  for (const g of grades) {
    const stageName = g.stage?.trim();
    if (!stageName) continue; // صف من غير مرحلة نصية — بيفضل زي ما هو (بيتسجل في التقرير تحت)
    const st = stageByName.get(stageName);
    if (!st) continue;
    let touched = false;
    const idx = perStageIndex.get(stageName) ?? 0;
    perStageIndex.set(stageName, idx + 1);
    const wantCode = st.code ? gradeCodeFor(st.code, idx) : null;
    const data: { stageId?: string; code?: string; stage?: string } = {};
    if (!g.stageId) {
      data.stageId = st.id;
      touched = true;
      gradesLinked += 1;
    }
    if (wantCode && (!g.code || !/^\d{2}$/.test(g.code))) {
      data.code = wantCode;
      touched = true;
      codesSet += 1;
    }
    if (g.stage !== stageName) {
      data.stage = stageName;
      touched = true;
    }
    if (touched && APPLY) {
      await db.grade.update({ where: { id: g.id }, data });
    }
    if (touched) {
      console.log(`  ${APPLY ? "✓" : "[dry]"} صف «${g.name}»: stage→${stageName} code→${wantCode ?? g.code}`);
    }
  }
  return { stages: stagesCreated, gradesLinked, codesSet };
}

async function main() {
  const centers = await db.center.findMany({
    select: { id: true, name: true, status: true },
    orderBy: { createdAt: "asc" },
  });
  console.log(`=== ${APPLY ? "تطبيق فعلي" : "DRY-RUN (من غير كتابة)"} — ${centers.length} سنتر ===`);
  const before = await studentChecksum();
  console.log(`checksum الطلاب قبل: ${before.count} طالب · مجموع طول الأكواد ${before.sum}`);

  let totals = { stages: 0, gradesLinked: 0, codesSet: 0 };
  for (const c of centers) {
    console.log(`\n── ${c.name} (${c.status})`);
    const r = await backfillCenter(c.id, c.name);
    totals = { stages: totals.stages + r.stages, gradesLinked: totals.gradesLinked + r.gradesLinked, codesSet: totals.codesSet + r.codesSet };
  }

  const after = await studentChecksum();
  console.log(`\nchecksum الطلاب بعد: ${after.count} طالب · مجموع طول الأكواد ${after.sum}`);
  if (before.count !== after.count || before.sum !== after.sum) {
    console.error("✗✗ خطأ: checksum الطلاب اتغير — لا تكمل ولا تنشر. راجع فورًا.");
    process.exit(1);
  }
  console.log(`\nالإجمالي: ${totals.stages} مراحل جديدة · ${totals.gradesLinked} صف اتوصل · ${totals.codesSet} كود صف اتحدد${APPLY ? "" : " (dry-run — أعد التشغيل بـ --confirm للتطبيق)"}`);
  if (!APPLY) console.log("الطلاب المتبقين بدون نص مرحلة مش بيتوصّلوا تلقائيًا — راجعهم يدويًا لو لزم.");
}

main()
  .then(() => db.$disconnect())
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("✗ فشل:", e);
    process.exit(1);
  });
