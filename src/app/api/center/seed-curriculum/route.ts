import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireManager } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { seedCenterCurriculum } from "@/lib/curriculum-seed";
import { CURRICULUM_COUNTS } from "@/config/egypt-curriculum";

export const dynamic = "force-dynamic";

/**
 * POST /api/center/seed-curriculum — بذر/إكمال المنهج المصري الكاني لمركز المدير (مراجعة 28/12 بند ٥).
 * - dryRun=true → أرقام فقط من غير أي كتابة (فحص مبدئي).
 * - idempotent على مستوى العنصر: بيضيف الناقص بس (صفوف/مواد/مصفوفة) ويسجل الموجود في skipped.
 * - الرفض الواضح بس لما المنهج مكتمل خلاص — مفيش تكرار ومفيش كسر.
 * - مفيش أي طلاب/مدرسين/مجموعات/مدفوعات بيتم إنشائهم هنا — منهج بس.
 */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  const body = (await req.json().catch(() => ({}))) as { dryRun?: boolean; stages?: string[] };
  const dryRun = body.dryRun === true;
  // بنود المالك 28/12 (الجزء التاني بند ٤): نطاق البذر — افتراضيًا المنهج الكامل،
  // ولو المالك حدد stages (مثلاً ["ثانوي"]) بيتزرع النطاق ده بس والباقي بيتساب زي ما هو
  const stages = Array.isArray(body.stages)
    ? body.stages.map(String).filter(Boolean).slice(0, 5)
    : undefined;

  const res = await seedCenterCurriculum(user.centerId, dryRun, stages?.length ? { stages } : undefined);
  const nothingToAdd = res.created.grades === 0 && res.created.subjects === 0 && res.created.stages === 0;
  if (nothingToAdd && !dryRun) {
    return ok(
      { ok: false, error: `المنهج الكامل موجود خلاص (${CURRICULUM_COUNTS.grades} صف + ${CURRICULUM_COUNTS.subjects} مادة) — مفيش حاجة تتزرع ومفيش تكرار.` },
      { status: 409 },
    );
  }
  if (!dryRun) {
    await logAudit({
      user,
      action: "بذر/إكمال المنهج من بورتال المدير",
      entity: "CENTER",
      entityId: user.centerId,
      after: { seed: res.created, skipped: res.skipped.length },
    });
  }
  return ok({ ok: true, dryRun, created: res.created, skipped: res.skipped });
});
