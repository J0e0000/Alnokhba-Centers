import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, requireManager, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { toPiastres, dayNameAR, formatTime12, todayStr } from "@/lib/normalize";
import { recordUndo } from "@/lib/undo";
import { notifyGroupStudents } from "@/lib/notify";
import { notifyUser } from "@/lib/staff-notify";
import { conflictsForSlot, loadDaySlots, overlaps, splitBlocking, type SlotConflict } from "@/lib/schedule-conflicts";
import { bumpScheduleCache } from "@/lib/schedule-cache";

export const dynamic = "force-dynamic";

const DAY_ORDER = [6, 0, 1, 2, 3, 4, 5]; // Saturday-first Egyptian week

// ============================================================
// جدول v2 — تفاعلي بالقاعات والبلوكات:
// - التعارض (نفس المدرس/نفس القاعة بتداخل وقتي حقيقي) = تحذير غير حاجز:
//   السيرفر بيرجع 409 مع تفاصيل التعارض، والعميل بيعيد الإرسال بـ confirmConflict + سبب.
//   التجاوز بيتسجل في سجل التدقيق (الممثل + الوقت + الحصص المتأثرة + السبب).
// - الأخطاء الحاجزة بس: بيانات ناقصة/غير صحيحة، وقت معكوس، أو عملية غير مصرّح بها.
// - قفل التزامن: PATCH لازم يبعت updatedAt اللي شافه — لو اتغير قبله → 409 stale.
// - قواعد التعارض نفسها في src/lib/schedule-conflicts.ts (مشتركة مع اعتماد طلبات المدرسين).
// ============================================================

/** GET /api/schedule — weekly schedule grouped by day */
export const GET = handler(async () => {
  const user = await requireCenterUser();

  const [slots, groups, rooms] = await Promise.all([
    db.scheduleSlot.findMany({
      where: { centerId: user.centerId, isActive: true },
      include: {
        group: {
          include: {
            subject: true, grade: true, teacher: true,
            _count: { select: { students: true } },
          },
        },
      },
      orderBy: { startTime: "asc" },
    }),
    db.group.findMany({
      where: { centerId: user.centerId, isActive: true },
      include: { subject: true, grade: true, teacher: true, _count: { select: { students: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.room.findMany({
      where: { centerId: user.centerId, isActive: true },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
  ]);

  const roomCapMap = new Map(rooms.map((r) => [r.name, r.capacity]));

  // بنود المالك 28/12 (بند ١٢): todayStatus لكل سلوت — حالة حصة النهاردة لنفس السلوت
  // (OPEN/CLOSED/CANCELLED/null) من SessionInstance بتاريخ النهاردة — استعلام مجمّع واحد
  const todayDate = todayStr();
  const todaySessions = await db.sessionInstance.findMany({
    where: { centerId: user.centerId, date: todayDate, scheduleId: { not: null }, status: { in: ["OPEN", "CLOSED", "CANCELLED"] } },
    select: { scheduleId: true, status: true, startTime: true, endTime: true },
  });
  const todayStatusBySlot = new Map(todaySessions.map((s) => [s.scheduleId!, s.status]));
  // حالة «شغالة الآن» بتتحسب في الواجهة من الوقت — السيرفر بيعرّف الحالة العامة بس

  const days = DAY_ORDER.map((dow) => ({
    dayOfWeek: dow,
    slots: slots
      .filter((s) => s.dayOfWeek === dow)
      .map((s) => ({
        id: s.id, dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, room: s.room,
        groupId: s.groupId, groupName: s.group.name,
        subject: s.group.subject.name, grade: s.group.grade.name,
        teacher: s.group.teacher?.name ?? "—", teacherId: s.group.teacherId,
        price: s.group.sessionPrice, teacherPercent: s.group.teacherPercent,
        students: s.group._count.students,
        // العدد المتوقع لهذه الحصة (طلب COUNT_CHANGE المعتمد) — null = عدد المسجلين
        expectedCount: s.expectedCount,
        // بنود المالك 28/12 (بند ١٢): حالة حصة النهاردة للسلوت ده
        todayStatus: todayStatusBySlot.get(s.id) ?? null,
        // للعرض الشبكي + قفل التزامن
        updatedAt: s.updatedAt.toISOString(),
        lastOverrideAt: s.lastOverrideAt ? s.lastOverrideAt.toISOString() : null,
      })),
  }));

  // ===== تنبيهات الجدول الذكية (spec §12) — كشف مشكلة قبل ما تحصل =====
  // تصنيف موحد (مراجعة 28/12 بند ٢): CONFLICT = تعارض حقيقي · WARN = تحذير · INFO = معلومة
  // والتعارض متجمّع: ملاحظة واحدة لكل (يوم + قاعة) و(يوم + مدرس) بكل الحصص المتقاطعة —
  // بدل ملاحظة لكل زوج (كان بيتضاعف مع أي حصص متوازية ويرفع العدد لأربع أضعاف).
  // ومفيش تنبيه على حصص منتهية أو ملغية: مجموعات مش نشطة مستبعدة من التنبيهات كلها (مراجعة 28/12 بند ٢).
  const conflicts: { type: string; severity: "CONFLICT" | "WARN" | "INFO"; label: string; detail: string }[] = [];
  const planSlots = slots.filter((s) => s.group.isActive);
  // 1) تعارض مدرس/قاعة داخل نفس اليوم (من تعديلات قديمة أو سلوتات متعدلة)
  for (const dow of DAY_ORDER) {
    const daySlots = planSlots.filter((s) => s.dayOfWeek === dow);
    // متقاطعة فعليًا = تداخل فتري حقيقي مع سلوت تاني على نفس المورد
    const overlapWith = (arr: typeof daySlots) =>
      arr.filter((s) => arr.some((o) => o.id !== s.id && overlaps(s.startTime, s.endTime, o.startTime, o.endTime)))
        .sort((a, b) => a.startTime.localeCompare(b.startTime));
    const byRoom = new Map<string, typeof daySlots>();
    const byTeacher = new Map<string, typeof daySlots>();
    for (const s of daySlots) {
      if (s.room) byRoom.set(s.room, [...(byRoom.get(s.room) ?? []), s]);
      const tid = s.group.teacherId;
      if (tid) byTeacher.set(tid, [...(byTeacher.get(tid) ?? []), s]);
    }
    for (const [room, arr] of byRoom) {
      const ov = overlapWith(arr);
      if (ov.length < 2) continue;
      conflicts.push({
        type: "ROOM", severity: "CONFLICT", label: `تعارض قاعة — ${room}`,
        detail: `يوم ${dayNameAR(dow)}: ${ov.map((s) => `${s.group.subject.name} (${formatTime12(s.startTime)})`).join(" مع ")}`,
      });
    }
    for (const [tid, arr] of byTeacher) {
      const ov = overlapWith(arr);
      if (ov.length < 2) continue;
      conflicts.push({
        type: "TEACHER", severity: "CONFLICT", label: `تعارض مدرس — ${ov[0].group.teacher?.name ?? "—"}`,
        detail: `يوم ${dayNameAR(dow)}: ${ov.map((s) => `${s.group.subject.name} (${formatTime12(s.startTime)})`).join(" مع ")}`,
      });
    }
    // معلومة: حصص متزامنة سليمة — نفس الوقت في قاعات مختلفة بمدرسين مختلفين (مش تعارض)
    const parallelGroups = new Set<string>();
    for (let i = 0; i < daySlots.length; i++) {
      for (let j = i + 1; j < daySlots.length; j++) {
        const a = daySlots[i], b = daySlots[j];
        if (!overlaps(a.startTime, a.endTime, b.startTime, b.endTime)) continue;
        const sameRoom = !!a.room && !!b.room && a.room === b.room;
        const sameTeacher = !!a.group.teacherId && a.group.teacherId === b.group.teacherId;
        if (!sameRoom && !sameTeacher) parallelGroups.add(`${a.startTime}`);
      }
    }
    if (parallelGroups.size > 0) {
      conflicts.push({
        type: "PARALLEL", severity: "INFO", label: `${parallelGroups.size} موعد فيه حصص متزامنة`,
        detail: "حصص بنفس الوقت في قاعات مختلفة بمدرسين مختلفين — ده عادي ومسموح",
      });
    }
  }
  // 1ب) تجاوز سعة القاعة — تحذير (مراجعة 28/12 بند ٣ بتعالجها في فورم المجموعة، ودي رؤية على الجدول)
  for (const dow of DAY_ORDER) {
    for (const s of planSlots.filter((x) => x.dayOfWeek === dow)) {
      const cap = s.room ? roomCapMap.get(s.room) ?? null : null;
      const count = s.expectedCount ?? s.group._count.students;
      if (cap != null && count > cap) {
        conflicts.push({
          type: "CAPACITY", severity: "WARN", label: `تجاوز سعة القاعة — ${s.room}`,
          detail: `يوم ${dayNameAR(dow)}: ${s.group.subject.name} (${s.group.name}) فيها ${count} طالب وسعة القاعة ${cap}`,
        });
      }
    }
  }
  // 2) مجموعة جدولها شغال ومفيش حصة اتولدت ليها آخر 10 أيام
  // PERF: كانت N+1 (count لكل مجموعة — حتى 40 استعلام متسلسل = ثواني) →
  // استعلام groupBy واحد بفهرس (groupId, date) — جولة DB واحدة بدل 40.
  const today = todayStr();
  const since10 = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
  const activeGroupIds = [...new Set(planSlots.map((s) => s.groupId))].slice(0, 40);
  const sessionCounts = activeGroupIds.length
    ? await db.sessionInstance.groupBy({
        by: ["groupId"],
        _count: { _all: true },
        where: { centerId: user.centerId, groupId: { in: activeGroupIds }, date: { gte: since10 } },
      })
    : [];
  const counted = new Map(sessionCounts.map((g) => [g.groupId, g._count._all]));
  for (const gid of activeGroupIds) {
    const g = groups.find((x) => x.id === gid);
    if (!g) continue;
    if ((counted.get(gid) ?? 0) === 0) {
      conflicts.push({
        type: "GAP", severity: "WARN", label: `مجموعة ${g.subject.name} — ${g.name} واقفة`,
        detail: "عليها جدول ومفيش أي حصة اتولدت آخر 10 أيام — راجع المواعيد أو فعّل توليد الحصص",
      });
      if (conflicts.length >= 8) break;
    }
  }
  // 3) حصص مفتوحة متسابة من أيام فاتت
  const openOld = await db.sessionInstance.count({ where: { centerId: user.centerId, status: "OPEN", date: { lt: today } } });
  if (openOld > 0) {
    conflicts.push({
      type: "UNCLOSED", severity: "WARN", label: `${openOld} حصة فاتت ومتقفلتش`,
      detail: "اقفلها بعد مراجعة الحضور — الحسابات بتتثبت بالقفل",
    });
  }

  return ok({
    days, conflicts, rooms: rooms.map((r) => ({ id: r.id, name: r.name, capacity: r.capacity, note: r.note })),
    groups: groups.map((g) => ({
    id: g.id, name: g.name, subject: g.subject.name, subjectId: g.subjectId,
    grade: g.grade.name, gradeId: g.gradeId,
    teacher: g.teacher?.name ?? null, teacherId: g.teacherId,
    price: g.sessionPrice, teacherPercent: g.teacherPercent, room: g.room,
    students: g._count.students,
  })) });
});

async function resolveGroup(centerId: string, groupId?: string) {
  if (!groupId) throw new ApiError("اختار المجموعة.");
  const group = await db.group.findFirst({
    where: { id: String(groupId), centerId },
    include: { teacher: true, subject: true },
  });
  if (!group) throw new ApiError("المجموعة مش موجودة.");
  return group;
}

function validateTimes(startTime?: string, endTime?: string): { start: string; end: string } {
  if (!startTime || !endTime || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
    throw new ApiError("اكتب وقت البداية والنهاية بشكل صحيح (مثلاً 05:00 م).");
  }
  if (endTime <= startTime) throw new ApiError("وقت النهاية لازم بعد البداية.");
  return { start: startTime, end: endTime };
}

/** جسم طلب إضافة/تعديل slot — POST وPATCH في نفس الملف */
type SlotBody = {
  groupId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  room?: string;
  confirmConflict?: boolean;
  conflictReason?: string;
  id?: string;
  updatedAt?: string;
};

/** POST /api/schedule — add a slot (manager) */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<SlotBody>(req);

  const day = Number(body.dayOfWeek);
  if (!Number.isInteger(day) || day < 0 || day > 6) throw new ApiError("اختار اليوم.");
  const { start, end } = validateTimes(body.startTime, body.endTime);
  const group = await resolveGroup(user.centerId, body.groupId);
  const room = body.room ? String(body.room) : null;

  // كشف التعارض بتداخل فتري حقيقي — كل البلوكات المشغولة
  const daySlots = await loadDaySlots(user.centerId, day);
  const all = conflictsForSlot(
    { startTime: start, endTime: end, room, groupId: group.id, teacherId: group.teacherId },
    daySlots,
  );
  const { blocking, hints } = splitBlocking(all);

  // تعارض موارد من غير تأكيد صريح → 409 بالتفاصيل (العميل بيعرضها ويعيد الإرسال بتأكيد)
  if (blocking.length > 0 && body.confirmConflict !== true) {
    return ok({ needsConfirm: true, conflicts: blocking, hints }, { status: 409 });
  }
  if (blocking.length > 0 && !String(body.conflictReason ?? "").trim()) {
    throw new ApiError("لو هتحفظ رغم التعارض، اكتب السبب في خانة التأكيد.");
  }

  const slot = await db.scheduleSlot.create({
    data: {
      centerId: user.centerId, dayOfWeek: day, startTime: start, endTime: end,
      groupId: group.id, room,
    },
  });

  // جدول الطلاب/المدرسين اتغير → إبطال كاش الجداول فورًا (بورتالات القراءة)
  bumpScheduleCache(user.centerId);
  await logAudit({
    user, action: AUDIT.SCHEDULE_ADDED, entity: "SCHEDULE", entityId: slot.id,
    after: { day, startTime: start, group: group.name },
  });
  if (blocking.length > 0) {
    // سجل تدقيق مخصص للتجاوز: الممثل + الوقت + الحصص المتأثرة + السبب (append-only)
    await logAudit({
      user, action: "تجاوز تعارض جدول", entity: "SCHEDULE", entityId: slot.id,
      after: {
        newSlot: { day: dayNameAR(day), startTime: start, endTime: end, room, group: group.name },
        affected: blocking.map((c) => ({ slotId: c.withSlotId, type: c.type, detail: c.detail })),
      },
      reason: String(body.conflictReason).trim(),
    });
    await db.scheduleSlot.update({ where: { id: slot.id }, data: { lastOverrideAt: new Date() } });
  }
  // قابل للتراجع (spec §13) — التراجع بيعطّل السلوت (مش مسح)
  await recordUndo({
    user, entity: "SCHEDULE_SLOT", entityId: slot.id, action: "CREATE",
    label: `إضافة حصة ${group.name} — ${dayNameAR(day)} ${start}`,
    forward: { id: slot.id, centerId: user.centerId, dayOfWeek: day, startTime: start, endTime: end, groupId: group.id, room },
    inverse: { isActive: false },
  });

  // إشعار تلقائي: "تم تحديث جدولك" — مفيش رسائل تقنية للطلاب
  await notifyGroupStudents(
    user.centerId, group.id, "SCHEDULE_CHANGE",
    "📅 اتضاف حصة لجدولك",
    `حصة ${group.subject.name} — يوم ${dayNameAR(day)} الساعة ${formatTime12(start)}${room ? ` في ${room}` : ""}.`,
  );

  return ok({
    slot: { id: slot.id, updatedAt: slot.updatedAt.toISOString() },
    hints, overrides: blocking.length > 0,
  }, { status: 201 });
});

/** PATCH /api/schedule — update a slot (manager) with optimistic concurrency */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<SlotBody>(req);
  const slot = await db.scheduleSlot.findFirst({
    where: { id: String(body.id), centerId: user.centerId },
    include: { group: { include: { teacher: true, subject: true } } },
  });
  if (!slot) throw new ApiError("الحصة دي مش موجودة في الجدول.", 404);

  // قفل التزامن: العميل بيبعت updatedAt اللي شافه — لو حد تاني سبقه → 409 stale
  if (body.updatedAt) {
    const seen = new Date(body.updatedAt);
    if (isNaN(seen.getTime())) throw new ApiError("بيانات التزامن مش صحيحة — حدّث الصفحة.");
    if (seen.getTime() !== slot.updatedAt.getTime()) {
      return ok({ stale: true, error: "حد تاني عدّل الحصة دي قبلك — هات نسخة fresh وقيد تاني." }, { status: 409 });
    }
  }

  const data: Record<string, unknown> = {};
  if (body.dayOfWeek !== undefined) {
    const day = Number(body.dayOfWeek);
    if (!Number.isInteger(day) || day < 0 || day > 6) throw new ApiError("اليوم مش صحيح.");
    data.dayOfWeek = day;
  }
  if (body.startTime !== undefined) {
    if (!/^\d{2}:\d{2}$/.test(body.startTime)) throw new ApiError("وقت البداية مش صحيح.");
    data.startTime = body.startTime;
  }
  if (body.endTime !== undefined) {
    if (!/^\d{2}:\d{2}$/.test(body.endTime)) throw new ApiError("وقت النهاية مش صحيح.");
    data.endTime = body.endTime;
  }
  if (body.room !== undefined) data.room = body.room || null;
  if (body.groupId !== undefined) {
    const group = await resolveGroup(user.centerId, body.groupId);
    data.groupId = group.id;
  }

  const finalDay = data.dayOfWeek !== undefined ? Number(data.dayOfWeek) : slot.dayOfWeek;
  const finalStart = (data.startTime as string) ?? slot.startTime;
  const finalEnd = (data.endTime as string) ?? slot.endTime;
  const finalRoom = body.room !== undefined ? (body.room || null) : slot.room;
  if (finalEnd <= finalStart) throw new ApiError("وقت النهاية لازم بعد البداية.");

  const effectiveGroupId = (data.groupId as string) ?? slot.groupId;
  const effectiveGroup = await db.group.findUnique({ where: { id: effectiveGroupId }, include: { teacher: true, subject: true } });

  // كشف التعارض بعد التعديل (باستثناء السلوت نفسه — مفيش self-conflict)
  const daySlots = await loadDaySlots(user.centerId, finalDay, slot.id);
  const all = conflictsForSlot(
    { startTime: finalStart, endTime: finalEnd, room: finalRoom, groupId: effectiveGroupId, teacherId: effectiveGroup?.teacherId ?? null },
    daySlots,
  );
  const { blocking, hints } = splitBlocking(all);

  if (blocking.length > 0 && body.confirmConflict !== true) {
    return ok({ needsConfirm: true, conflicts: blocking, hints }, { status: 409 });
  }
  if (blocking.length > 0 && !String(body.conflictReason ?? "").trim()) {
    throw new ApiError("لو هتحفظ رغم التعارض، اكتب السبب في خانة التأكيد.");
  }

  // التحديث الذري: بنفس شرط updatedAt — لو حد تاني عدّل في اللحظة دي بيتفشل بدل ما يكتب فوقه
  const res = await db.scheduleSlot.updateMany({
    where: {
      id: slot.id, centerId: user.centerId,
      ...(body.updatedAt ? { updatedAt: new Date(body.updatedAt) } : {}),
    },
    data: {
      ...data,
      ...(blocking.length > 0 ? { lastOverrideAt: new Date() } : {}),
    } as never,
  });
  if (res.count === 0) {
    return ok({ stale: true, error: "حد تاني عدّل الحصة دي قبلك — هات نسخة fresh وقيد تاني." }, { status: 409 });
  }

  bumpScheduleCache(user.centerId);
  await logAudit({
    user, action: AUDIT.SCHEDULE_UPDATED, entity: "SCHEDULE", entityId: slot.id,
    before: { day: slot.dayOfWeek, startTime: slot.startTime }, after: data,
  });
  if (blocking.length > 0) {
    await logAudit({
      user, action: "تجاوز تعارض جدول", entity: "SCHEDULE", entityId: slot.id,
      after: {
        slot: { day: dayNameAR(finalDay), startTime: finalStart, endTime: finalEnd, room: finalRoom },
        affected: blocking.map((c) => ({ slotId: c.withSlotId, type: c.type, detail: c.detail })),
      },
      reason: String(body.conflictReason).trim(),
    });
  }

  // إشعار تلقائي — ب-٤: التغيير بيتحسب من المقارنة الفعلية (مش من مجرد وجود الحقل في الطلب —
  // أي تعديل كان بيطلع «تغيير ميعاد»، و«تغيير مكان» عمره ما بيطلع)
  const changedGroup = await db.group.findUnique({
    where: { id: effectiveGroupId },
    include: { subject: { select: { name: true } } },
  });
  if (changedGroup) {
    const subjectName = changedGroup.subject.name;
    const timeChanged =
      (data.startTime !== undefined && data.startTime !== slot.startTime) ||
      (data.endTime !== undefined && data.endTime !== slot.endTime) ||
      (data.dayOfWeek !== undefined && data.dayOfWeek !== slot.dayOfWeek);
    const roomChanged = finalRoom !== slot.room;
    if (timeChanged || roomChanged) {
      // إشعار الطلاب — نوع واحد بس: ميعاد/يوم → TIME_CHANGE (ونصه فيه المكان الجديد لو اتغير كمان)،
      // قاعة بس → LOCATION_CHANGE. مفتاح ثابت slot:<id>:<TYPE> → التغيير الجديد بيستبدل القديم
      // بدل ما يتراكم إشعار لكل تعديل.
      if (timeChanged) {
        await notifyGroupStudents(
          user.centerId, changedGroup.id, "TIME_CHANGE",
          "⏰ تغيير ميعاد حصة",
          `حصة ${subjectName} اتنقلت من ${dayNameAR(slot.dayOfWeek)} ${formatTime12(slot.startTime)} إلى ${dayNameAR(finalDay)} ${formatTime12(finalStart)}.${roomChanged ? ` والمكان: ${finalRoom || "القاعة الرئيسية"}.` : ""}`,
          "/portal",
          { fixedDedupeKey: `slot:${slot.id}:TIME_CHANGE` },
        );
      } else {
        await notifyGroupStudents(
          user.centerId, changedGroup.id, "LOCATION_CHANGE",
          "📍 تغيير مكان حصة",
          `حصة ${subjectName} يوم ${dayNameAR(finalDay)} هتبقى في ${finalRoom || "القاعة الرئيسية"} بدل ${slot.room || "القاعة الرئيسية"}.`,
          "/portal",
          { fixedDedupeKey: `slot:${slot.id}:LOCATION_CHANGE` },
        );
      }

      // إشعار المدرس صاحب المجموعة — بيتأثر في الحالتين (ميعاد أو مكان):
      // الاستبدال: القديم بيتشال قبل الكتابة — كل حصة ليها إشعار واحد بس مهما اتغيرت
      try {
        await db.staffNotification.deleteMany({
          where: { centerId: user.centerId, type: "SCHEDULE_CHANGE", refId: slot.id },
        });
        const teacherUser = await db.user.findFirst({
          where: { centerId: user.centerId, role: "TEACHER", teacherRefId: changedGroup.teacherId ?? "__none__" },
          select: { id: true },
        });
        if (teacherUser) {
          await notifyUser(teacherUser.id, user.centerId, {
            type: "SCHEDULE_CHANGE",
            title: timeChanged ? `⏰ اتعديل ميعاد حصة ${subjectName}` : `📍 اتعديل مكان حصة ${subjectName}`,
            body: timeChanged
              ? `الحصة اتنقلت من ${dayNameAR(slot.dayOfWeek)} ${formatTime12(slot.startTime)} إلى ${dayNameAR(finalDay)} ${formatTime12(finalStart)}${roomChanged ? ` — والمكان: ${finalRoom || "القاعة الرئيسية"}` : ""}.`
              : `مكان الحصة بقى ${finalRoom || "القاعة الرئيسية"} بدل ${slot.room || "القاعة الرئيسية"}.`,
            link: "schedule", // مسموح للمدرس في nav-roles — بيفتح جدول الحصص
            refId: slot.id,
          }, { exceptUserId: user.id });
        }
      } catch (e) {
        // الإشعار best-effort — فشله عمره ما بيكسر الحفظ
        console.error("schedule-change-teacher-notify-failed", e);
      }
    }
  }

  const fresh = await db.scheduleSlot.findUnique({ where: { id: slot.id }, select: { updatedAt: true } });
  return ok({ ok: true, hints, overrides: blocking.length > 0, slot: { id: slot.id, updatedAt: fresh?.updatedAt.toISOString() } });
});

/** DELETE /api/schedule?id= — remove a slot (manager) */
export const DELETE = handler(async (req: Request) => {
  const user = await requireManager();
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const slot = await db.scheduleSlot.findFirst({ where: { id, centerId: user.centerId }, include: { group: { include: { subject: true } } } });
  if (!slot) throw new ApiError("الحصة دي مش موجودة في الجدول.", 404);

  await db.scheduleSlot.update({ where: { id }, data: { isActive: false } });
  bumpScheduleCache(user.centerId);
  await logAudit({ user, action: AUDIT.SCHEDULE_DELETED, entity: "SCHEDULE", entityId: id, after: { day: slot.dayOfWeek, time: slot.startTime, group: slot.group.subject.name } });

  // إشعار تلقائي: الحصة اتشالت من جدولهم
  await notifyGroupStudents(
    user.centerId, slot.groupId, "SCHEDULE_CHANGE",
    "📅 اتلغت حصة من جدولك",
    `حصة ${slot.group.subject.name} يوم ${dayNameAR(slot.dayOfWeek)} الساعة ${formatTime12(slot.startTime)} اتشالت من الجدول — راجع جدولك المحدّث.`,
  );

  return ok({ ok: true });
});

/** PUT /api/schedule — quick price update from schedule editor (manager) */
export const PUT = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<{ groupId?: string; price?: number; teacherPercent?: number }>(req);
  const group = await db.group.findFirst({ where: { id: String(body.groupId), centerId: user.centerId } });
  if (!group) throw new ApiError("المجموعة مش موجودة.", 404);

  const data: Record<string, number> = {};
  if (body.price !== undefined && body.price !== null && body.price !== ("" as unknown)) {
    const p = toPiastres(Number(body.price));
    if (p <= 0) throw new ApiError("سعر الحصة لازم يكون أكبر من صفر.");
    if (p > toPiastres(2000)) throw new ApiError("سعر الحصة كبير بشكل غير منطقي — راجعه.");
    data.sessionPrice = p;
  }
  if (body.teacherPercent !== undefined && body.teacherPercent !== null) {
    const pct = Number(body.teacherPercent);
    if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new ApiError("نسبة المدرس لازم تكون من 0 لـ 100.");
    data.teacherPercent = pct;
  }

  await db.group.update({ where: { id: group.id }, data: data as never });
  await logAudit({
    user, action: data.sessionPrice !== undefined ? AUDIT.PRICE_CHANGED : AUDIT.PERCENT_CHANGED,
    entity: "GROUP", entityId: group.id,
    before: { sessionPrice: group.sessionPrice, teacherPercent: group.teacherPercent }, after: data,
  });
  return ok({ ok: true });
});
