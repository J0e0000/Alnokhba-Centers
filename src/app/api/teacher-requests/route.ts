import { ok, handler, readJson } from "@/lib/api";
import { requireUser, rateLimit } from "@/lib/auth";
import { listRequests, submitRequest, pendingSummary, type TRActor, type TRPayload } from "@/lib/teacher-requests";

export const dynamic = "force-dynamic";

/* ============================================================
   طلبات المدرسين — نقطة الدخول الموحدة
   ------------------------------------------------------------
   GET  /api/teacher-requests?status=&type=&teacherId=&q=&take=
        → المدرس: طلباته هو بس. الاستقبال/المدير: كل السنتر + فلاتر.
        + summary=1 → عدّاد المعلق للداشبورد.
   POST /api/teacher-requests → المدرس بيبعت طلب منظم (نوع + حصة +
        تعديلات مقترحة + سبب + رسالة + عاجل). منع التكرار + حدود معدل.
   كل التحقق سيرفري — معرّف المدرس من الجلسة مش من الجسم.
============================================================ */

function actorOf(user: Awaited<ReturnType<typeof requireUser>>): TRActor {
  return { id: user.id, name: user.name, role: user.role, centerId: user.centerId, teacherRefId: user.teacherRefId };
}

export const GET = handler(async (req: Request) => {
  const user = await requireUser();
  const a = actorOf(user);
  const sp = new URL(req.url).searchParams;

  if (sp.get("summary") === "1") {
    if (!a.centerId || a.role === "TEACHER") throw new Error("forbidden-summary");
    return ok({ summary: await pendingSummary(a.centerId) });
  }

  const data = await listRequests(a, {
    status: sp.get("status") ?? undefined,
    type: sp.get("type") ?? undefined,
    teacherId: sp.get("teacherId") ?? undefined,
    q: sp.get("q") ?? undefined,
    take: sp.get("take") ? Number(sp.get("take")) : undefined,
  });
  return ok(data);
});

type SubmitBody = {
  type?: string;
  slotId?: string;
  groupId?: string;
  payload?: TRPayload;
  reason?: string;
  message?: string;
  urgent?: boolean;
};

export const POST = handler(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`tr-submit:${user.id}`, 10, 10 * 60_000);
  const body = await readJson<SubmitBody>(req);
  const result = await submitRequest(actorOf(user), {
    type: String(body.type ?? ""),
    slotId: body.slotId ? String(body.slotId) : undefined,
    groupId: body.groupId ? String(body.groupId) : undefined,
    payload: body.payload,
    reason: body.reason,
    message: body.message,
    urgent: body.urgent === true,
  });
  return ok({
    request: {
      id: result.request.id, number: result.request.number, type: result.request.type,
      status: result.request.status, createdAt: result.request.createdAt,
    },
    notifiedStaff: result.notifiedStaff,
  }, { status: 201 });
});
