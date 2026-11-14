import { ok, handler, readJson } from "@/lib/api";
import { requireUser, rateLimit } from "@/lib/auth";
import { decideRequest, type TRActor, type DecideInput } from "@/lib/teacher-requests";

export const dynamic = "force-dynamic";

/* POST /api/teacher-requests/[id]/decide — اعتماد/رفض (استقبال/مدير بس):
   - كل التحقق سيرفري (صلاحيات + سنتر + حالة الطلب).
   - 409 stale → الجدول اتعدل بعد الإرسال؛ لازم confirmStale بعد المراجعة.
   - 409 needsConfirm → تعارض مدرس/قاعة؛ لازم confirmConflict + سبب التجاوز.
   - السعة: تحذير مش منع — التجاوز بيتسجل في التدقيق.
   - التطبيق الذري بمعاملة + استحواذ status=PENDING ضد التزامن. */

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handler(async () => {
    const user = await requireUser();
    rateLimit(`tr-decide:${user.id}`, 30, 60_000);
    const body = await readJson<DecideInput>(req);
    const a: TRActor = { id: user.id, name: user.name, role: user.role, centerId: user.centerId, teacherRefId: user.teacherRefId };
    return ok(await decideRequest(a, id, {
      decision: body.decision,
      note: body.note,
      confirmStale: body.confirmStale === true,
      confirmConflict: body.confirmConflict === true,
      conflictReason: body.conflictReason,
    }));
  })();
}
