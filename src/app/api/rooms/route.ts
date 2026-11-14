import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, requireManager, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { bumpScheduleCache } from "@/lib/schedule-cache";

export const dynamic = "force-dynamic";

/** GET /api/rooms — list halls for this center */
export const GET = handler(async () => {
  const user = await requireCenterUser();
  const rooms = await db.room.findMany({
    where: { centerId: user.centerId, isActive: true },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
  });
  return ok({ rooms: rooms.map((r) => ({ id: r.id, name: r.name, capacity: r.capacity, order: r.order })) });
});

/** POST /api/rooms — add a hall (manager) */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<RoomBody>(req);
  const name = String(body.name ?? "").trim();
  if (!name) throw new ApiError("اكتب اسم القاعة.");
  if (name.length > 40) throw new ApiError("اسم القاعة طويل أوي — اختصره.");

  const exists = await db.room.findFirst({ where: { centerId: user.centerId, name } });
  if (exists) throw new ApiError("في قاعة بنفس الاسم خلاص.");

  const count = await db.room.count({ where: { centerId: user.centerId } });
  const room = await db.room.create({
    data: { centerId: user.centerId, name, capacity: body.capacity ? Number(body.capacity) : null, order: count },
  });
  await logAudit({ user, action: AUDIT.ROOM_CREATED, entity: "ROOM", entityId: room.id, after: { name } });
  return ok({ room: { id: room.id, name: room.name } }, { status: 201 });
});

type RoomBody = { id?: string; name?: string; capacity?: number | string | null; note?: string | null };

/** PATCH /api/rooms — تعديل قاعة:
 *  - الاسم: المدير بس (بيتسحب على كل الحصص/المجموعات بالحجب).
 *  - السعة/الملاحظة: استقبال أو مدير (spec §4) — السعة الفاضية = القاعة تفضل مستخدمة عادي.
 *  - تجاوز السعة عمره ما يمنع تلقائيًا — ده تحذير يظهر لمراجع الطلبات بس. */
export const PATCH = handler(async (req: Request) => {
  const user = await requireCenterUser();
  const body = await readJson<RoomBody>(req);
  const id = String(body.id ?? "");
  if (!id) throw new ApiError("معرّف القاعة ناقص.");

  const room = await db.room.findFirst({ where: { id, centerId: user.centerId } });
  if (!room) throw new ApiError("القاعة دي مش موجودة.", 404);

  // السعة: null/فاضي = إزالة التحديد (القاعة تفضل مستخدمة من غير حد) — 1..999 لما تكون محددة
  const capRaw = body.capacity;
  let capacity: number | null = room.capacity;
  if (capRaw !== undefined) {
    if (capRaw === null || capRaw === "") capacity = null;
    else {
      const n = Number(capRaw);
      if (!Number.isInteger(n) || n < 1 || n > 999) throw new ApiError("سعة القاعة لازم رقم من 1 لـ 999 (أو فاضية = غير محددة).");
      capacity = n;
    }
  }
  // الملاحظة: نص قصير اختياري — null/فاضي بيحذفها
  let note: string | null = room.note;
  if (body.note !== undefined) {
    const t = body.note === null ? "" : String(body.note).trim();
    note = t ? t.slice(0, 200) : null;
  }

  const wantsRename = body.name !== undefined && body.name !== null && String(body.name).trim() !== "" && String(body.name).trim() !== room.name;
  if (wantsRename) {
    if (user.role !== "MANAGER") throw new ApiError("تغيير اسم القاعة للمدير بس — الاستقبال يعدّل السعة والملاحظة بس.", 403);
    const name = String(body.name).trim();
    if (name.length > 40) throw new ApiError("اسم القاعة طويل أوي — اختصره.");
    const dup = await db.room.findFirst({ where: { centerId: user.centerId, name, NOT: { id: room.id } } });
    if (dup) throw new ApiError("في قاعة تانية بنفس الاسم.");

    // transactional: rename room + update every schedule slot / group / open session using old name
    await db.$transaction([
      db.room.update({ where: { id: room.id }, data: { name, capacity, note } }),
      db.scheduleSlot.updateMany({ where: { centerId: user.centerId, room: room.name }, data: { room: name } }),
      db.group.updateMany({ where: { centerId: user.centerId, room: room.name }, data: { room: name } }),
      db.sessionInstance.updateMany({ where: { centerId: user.centerId, room: room.name, status: "OPEN" }, data: { room: name } }),
    ]);
    bumpScheduleCache(user.centerId); // القاعة بتظهر في خلايا الجدول — إبطال فوري
    await logAudit({ user, action: AUDIT.ROOM_UPDATED, entity: "ROOM", entityId: room.id, before: { name: room.name, capacity: room.capacity, note: room.note }, after: { name, capacity, note } });
    return ok({ ok: true });
  }

  // تعديل سعة/ملاحظة فقط — من غير حجب (الاسم زي ما هو)
  await db.room.update({ where: { id: room.id }, data: { capacity, note } });
  await logAudit({ user, action: AUDIT.ROOM_UPDATED, entity: "ROOM", entityId: room.id, before: { name: room.name, capacity: room.capacity, note: room.note }, after: { name: room.name, capacity, note } });
  return ok({ ok: true });
});

/** DELETE /api/rooms?id= — remove a hall; its slots must be empty first */
export const DELETE = handler(async (req: Request) => {
  const user = await requireManager();
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const room = await db.room.findFirst({ where: { id, centerId: user.centerId } });
  if (!room) throw new ApiError("القاعة دي مش موجودة.", 404);

  const slotCount = await db.scheduleSlot.count({
    where: { centerId: user.centerId, room: room.name, isActive: true },
  });
  if (slotCount > 0) {
    throw new ApiError(`في ${slotCount} حصة لسه مجدولة في القاعة دي — انقلهم لقاعة تانية الأول.`);
  }

  await db.$transaction([
    db.scheduleSlot.updateMany({ where: { centerId: user.centerId, room: room.name }, data: { room: null } }),
    db.group.updateMany({ where: { centerId: user.centerId, room: room.name }, data: { room: null } }),
    db.room.delete({ where: { id: room.id } }),
  ]);
  bumpScheduleCache(user.centerId); // القاعة شالت من خلايا الجدول — إبطال فوري
  await logAudit({ user, action: AUDIT.ROOM_DELETED, entity: "ROOM", entityId: room.id, after: { name: room.name } });
  return ok({ ok: true });
});
