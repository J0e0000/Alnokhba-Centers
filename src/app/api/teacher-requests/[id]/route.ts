import { ok, handler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getRequestDetail, type TRActor } from "@/lib/teacher-requests";

export const dynamic = "force-dynamic";

/* GET /api/teacher-requests/[id] — تفاصيل الطلب:
   المدرس: طلبه هو بس. الاستقبال/المدير: طلبات سنترهم.
   بيرجع كمان الوضع الحالي للحصة (كشف stale قبل الاعتماد) + سجل التدقيق. */

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handler(async () => {
    const user = await requireUser();
    const a: TRActor = { id: user.id, name: user.name, role: user.role, centerId: user.centerId, teacherRefId: user.teacherRefId };
    return ok(await getRequestDetail(a, id));
  })();
}

// حاجز واضح: أي method تاني مرفوض
export async function POST() {
  return Response.json({ error: "استخدم /decide لاتخاذ القرار." }, { status: 405 });
}
