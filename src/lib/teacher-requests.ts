import "server-only";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { notifyStaff, notifyUser } from "@/lib/staff-notify";
import { notifyGroupStudents } from "@/lib/notify";
import { conflictsForSlot, loadDaySlots, splitBlocking } from "@/lib/schedule-conflicts";
import { bumpScheduleCache } from "@/lib/schedule-cache";
import { dayNameAR, formatTime12 } from "@/lib/normalize";

/* ============================================================
   طلبات المدرسين — منطق العمل الكامل (سيرفري بالكامل)
   ------------------------------------------------------------
   المبادئ (spec §§5-10):
   - المدرس بيبعت طلب منظم على حصته هو بس — هوية المدرس من الجلسة
     (actor.teacherRefId) ومش من مدخلات العميل أبدًا.
   - المدرس عمره ما يعدّل الجدول الرسمي — التعديل بيحصل فقط داخل
     اعتماد الموظف وبعد فحص التعارض والسعة وبمعاملة ذرية.
   - الطلب = سجل التواصل. مفيش شات. مفيش حذف للسجلات.
   - stale: لو الجدول اتعدل بعد الإرسال، الاعتماد بيرفض أول مرة
     (409 + القيم الحالية) والموظف لازم يؤكد مراجعة النسخة الجديدة.
   - السعة: تجاوز سعة القاعة = تحذير مش منع — الاعتماد بيسجل التجاوز.
   - التزامن: استحواذ ذري بـ updateMany({ status: "PENDING" }) جوه
     معاملة — اتنين موظفين يقروا بنفس اللحظة، واحد بس بيعتمد.
============================================================ */

export type TRActor = {
  id: string;
  name: string;
  role: "ADMIN" | "MANAGER" | "RECEPTIONIST" | "TEACHER";
  centerId: string | null;
  teacherRefId: string | null;
};

export const TR_TYPES = ["TIME_CHANGE", "ROOM_CHANGE", "COUNT_CHANGE", "DELAY", "EXTRA_CLASS", "CANCEL"] as const;
export type TRType = (typeof TR_TYPES)[number];

export const TR_TYPE_LABELS: Record<TRType, string> = {
  TIME_CHANGE: "تغيير ميعاد الحصة",
  ROOM_CHANGE: "تغيير القاعة",
  COUNT_CHANGE: "تحديث العدد المتوقع",
  DELAY: "تأخير في الوصول",
  EXTRA_CLASS: "حصة إضافية",
  CANCEL: "إلغاء حصة",
};

export type TRPayload = {
  dayOfWeek?: number;
  startTime?: string;
  endTime?: string;
  roomId?: string;
  expectedCount?: number;
  delayMinutes?: number;
};

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_SEQ_RETRY = 5;

function cleanStr(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s ? s.slice(0, max) : undefined;
}

function cleanInt(v: unknown, min: number, max: number): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ApiError(`القيمة لازم تكون رقم صحيح من ${min} لـ ${max}.`);
  return n;
}

function cleanHHMM(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const s = String(v);
  if (!HHMM_RE.test(s)) throw new ApiError("اكتب الوقت بصيغة صحيحة (مثلاً 16:30).");
  return s;
}

function requireStaffActor(actor: TRActor): string {
  if (!actor.centerId) throw new ApiError("الحساب ده مش مرتبط بسنتر.", 403);
  if (actor.role !== "MANAGER" && actor.role !== "RECEPTIONIST") {
    throw new ApiError("العملية دي للاستقبال/المدير بس — المدرس مالوش صلاحية عليها.", 403);
  }
  return actor.centerId;
}

function requireTeacherActor(actor: TRActor): { centerId: string; teacherId: string } {
  if (!actor.centerId) throw new ApiError("الحساب ده مش مرتبط بسنتر.", 403);
  if (actor.role !== "TEACHER" || !actor.teacherRefId) {
    throw new ApiError("العملية دي لحسابات المدرسين المربوطة بس.", 403);
  }
  return { centerId: actor.centerId, teacherId: actor.teacherRefId };
}

/** سعة القاعة بالاسم — null = غير محددة (مسموح استخدامها طبيعي) */
async function roomCapacity(centerId: string, roomName: string | null): Promise<{ capacity: number | null; note: string | null } | null> {
  if (!roomName) return null;
  const room = await db.room.findFirst({ where: { centerId, name: roomName, isActive: true } });
  return room ? { capacity: room.capacity ?? null, note: room.note ?? null } : null;
}

function expectedStudentsOf(slot: { expectedCount: number | null; group: { _count: { students: number } } }): number {
  return slot.expectedCount ?? slot.group._count.students;
}

/** بناء snapshot قيم الجدول وقت الإرسال — أساس كشف stale والتدقيق */
function buildSnapshot(slot: {
  id: string; dayOfWeek: number; startTime: string; endTime: string; room: string | null;
  expectedCount: number | null; updatedAt: Date;
  group: { name: string; subject: { name: string }; grade: { name: string }; teacher: { name: string } | null; _count: { students: number } };
}, roomInfo: { capacity: number | null; note: string | null } | null) {
  return {
    slotId: slot.id,
    dayOfWeek: slot.dayOfWeek,
    startTime: slot.startTime,
    endTime: slot.endTime,
    room: slot.room,
    groupName: slot.group.name,
    subject: slot.group.subject.name,
    grade: slot.group.grade.name,
    teacherName: slot.group.teacher?.name ?? null,
    expectedStudents: expectedStudentsOf(slot),
    roomCapacity: roomInfo?.capacity ?? null,
    roomNote: roomInfo?.note ?? null,
    // أساس كشف stale — updatedAt اللي شفته المدرس وقت الإرسال
    slotUpdatedAt: slot.updatedAt.toISOString(),
  };
}

// ============================= SUBMIT =============================

export type SubmitInput = {
  type: string;
  slotId?: string;
  groupId?: string;
  payload?: TRPayload;
  reason?: string;
  message?: string;
  urgent?: boolean;
};

export async function submitRequest(actor: TRActor, input: SubmitInput) {
  const { centerId, teacherId } = requireTeacherActor(actor);
  const type = String(input.type ?? "") as TRType;
  if (!TR_TYPES.includes(type)) throw new ApiError("نوع الطلب مش معروف.");
  rateLimitSubmit(actor.id, type);

  const reason = cleanStr(input.reason, 500);
  const message = cleanStr(input.message, 1000);
  if (type === "CANCEL" && !reason) throw new ApiError("سبب الإلغاء إلزامي — اكتب ليه عايز تلغي الحصة.");
  if (type === "DELAY" && !reason && !message) throw new ApiError("اكتب سبب التأخير في خانة السبب أو الرسالة.");

  // ---- الحصة المطلوبة: ملكية المدرس هي المفتاح (من السيرفر مش من العميل) ----
  let slot: Awaited<ReturnType<typeof loadOwnSlot>> | null = null;
  let groupId: string | null = null;

  if (type === "EXTRA_CLASS") {
    groupId = String(input.groupId ?? "");
    if (!groupId) throw new ApiError("اختار المجموعة اللي عايز حصة إضافية ليها.");
    const g = await db.group.findFirst({
      where: { id: groupId, centerId, teacherId, isActive: true },
      include: { subject: { select: { name: true } }, grade: { select: { name: true } } },
    });
    if (!g) throw new ApiError("المجموعة دي مش من مجموعاتك — اختار من مجموعاتك بس.", 403);
  } else {
    const slotId = String(input.slotId ?? "");
    if (!slotId) throw new ApiError("اختار الحصة اللي بتحديث عليها.");
    slot = await loadOwnSlot(centerId, slotId, teacherId);
    groupId = slot.groupId;
  }

  // ---- التحقق من التعديلات المقترحة حسب النوع ----
  const p = input.payload ?? {};
  const payload: TRPayload = {};
  if (type === "TIME_CHANGE") {
    const day = cleanInt(p.dayOfWeek, 0, 6);
    const start = cleanHHMM(p.startTime);
    const end = cleanHHMM(p.endTime);
    if (day === undefined && start === undefined && end === undefined) {
      throw new ApiError("حدد التعديل المقترح: اليوم أو وقت البداية أو النهاية على الأقل.");
    }
    const finalStart = start ?? slot!.startTime;
    const finalEnd = end ?? slot!.endTime;
    if (finalEnd <= finalStart) throw new ApiError("وقت النهاية المقترح لازم بعد البداية.");
    if (day !== undefined) payload.dayOfWeek = day;
    if (start !== undefined) payload.startTime = start;
    if (end !== undefined) payload.endTime = end;
  }
  if (type === "ROOM_CHANGE") {
    const roomId = cleanStr(p.roomId, 40);
    if (!roomId) throw new ApiError("اختار القاعة الجديدة.");
    const room = await db.room.findFirst({ where: { id: roomId, centerId, isActive: true } });
    if (!room) throw new ApiError("القاعة دي مش موجودة في السنتر.", 404);
    payload.roomId = room.id;
  }
  if (type === "COUNT_CHANGE") {
    const c = cleanInt(p.expectedCount, 1, 500);
    if (c === undefined) throw new ApiError("اكتب العدد المتوقع الجديد.");
    payload.expectedCount = c;
  }
  if (type === "DELAY") {
    const d = cleanInt(p.delayMinutes, 5, 240);
    if (d === undefined) throw new ApiError("اكتب مدة التأخير المتوقعة بالدقايق.");
    payload.delayMinutes = d;
  }
  if (type === "EXTRA_CLASS") {
    const day = cleanInt(p.dayOfWeek, 0, 6);
    const start = cleanHHMM(p.startTime);
    const end = cleanHHMM(p.endTime);
    if (day === undefined || start === undefined || end === undefined) {
      throw new ApiError("حصة إضافية محتاجة: اليوم + وقت البداية + وقت النهاية.");
    }
    if (end <= start) throw new ApiError("وقت النهاية لازم بعد البداية.");
    payload.dayOfWeek = day;
    payload.startTime = start;
    payload.endTime = end;
    const roomId = cleanStr(p.roomId, 40);
    if (roomId) {
      const room = await db.room.findFirst({ where: { id: roomId, centerId, isActive: true } });
      if (!room) throw new ApiError("القاعة المقترحة مش موجودة في السنتر.", 404);
      payload.roomId = room.id;
    }
  }

  // ---- منع التكرار: نفس الطلب المعلق موجود خلاص (ضد النقر المتكرر وإعادة الشبكة) ----
  const dupWhere = type === "EXTRA_CLASS"
    ? { centerId, teacherId, type, status: "PENDING", groupId }
    : { centerId, teacherId, type, status: "PENDING", slotId: slot!.id };
  const dup = await db.teacherRequest.findFirst({ where: dupWhere, select: { number: true } });
  if (dup) throw new ApiError(`عندك طلب ${TR_TYPE_LABELS[type]} معلق على نفس الحصة خلاص (${dup.number}) — استنى قرار الموظف.`, 409);

  const teacher = await db.teacher.findUnique({ where: { id: teacherId }, select: { name: true } });
  const roomInfo = slot ? await roomCapacity(centerId, slot.room) : null;
  const snapshot = slot ? buildSnapshot(slot, roomInfo) : null;

  // ---- إنشاء الطلب بترقيم ذري (ضد سباق التسلسل) ----
  for (let attempt = 1; attempt <= MAX_SEQ_RETRY; attempt++) {
    try {
      const created = await db.$transaction(async (tx) => {
        const max = await tx.teacherRequest.aggregate({ where: { centerId }, _max: { seq: true } });
        const seq = (max._max.seq ?? 0) + 1;
        return tx.teacherRequest.create({
          data: {
            centerId, seq, number: `TR-${String(seq).padStart(6, "0")}`,
            type, status: "PENDING", urgent: input.urgent === true,
            teacherId, teacherUserId: actor.id, teacherName: teacher?.name ?? actor.name,
            slotId: slot?.id ?? null, groupId,
            payload: JSON.stringify(payload),
            snapshot: JSON.stringify(snapshot),
            reason: reason ?? null, message: message ?? null,
          },
        });
      });

      await logAudit({
        user: actor, action: AUDIT.TR_SUBMITTED, entity: "TEACHER_REQUEST", entityId: created.id,
        after: { number: created.number, type, urgent: created.urgent, payload, snapshot },
      });
      // إشعار فوري للاستقبال/المدير — المدرس مش بيتنبه (مش شأنه)
      const n = await notifyStaff(centerId, {
        type: "TEACHER_REQUEST",
        title: created.urgent ? `🔥 طلب عاجل من ${teacher?.name ?? actor.name}` : `طلب جديد من ${teacher?.name ?? actor.name}`,
        body: `${TR_TYPE_LABELS[type]}${snapshot ? ` — ${snapshot.subject} (${snapshot.groupName}) ${dayNameAR(snapshot.dayOfWeek)} ${formatTime12(snapshot.startTime)}` : ""}${reason ? ` · «${reason.slice(0, 60)}»` : ""}`,
        link: "teachrequests",
        refId: created.id,
      }, { roles: ["MANAGER", "RECEPTIONIST"] });
      return { request: created, notifiedStaff: n };
    } catch (e) {
      // P2002 = سحبتوا التسلسل في نفس اللحظة — يعيد المحاولة
      const msg = e instanceof Error ? e.message : String(e);
      if (/Unique constraint failed.*centerId.*seq|P2002/i.test(msg) && attempt < MAX_SEQ_RETRY) continue;
      throw e;
    }
  }
  throw new ApiError("حصل زحام في الترقيم — جرب تاني.", 409);
}

async function loadOwnSlot(centerId: string, slotId: string, teacherId: string) {
  const slot = await db.scheduleSlot.findFirst({
    where: { id: slotId, centerId, isActive: true },
    include: { group: { include: { subject: { select: { name: true } }, grade: { select: { name: true } }, teacher: { select: { name: true } }, _count: { select: { students: true } } } } },
  });
  if (!slot) throw new ApiError("الحصة دي مش موجودة في الجدول.", 404);
  if (slot.group.teacherId !== teacherId) {
    throw new ApiError("الحصة دي مش من حصصك — مينفعش تبعت طلب عليها.", 403);
  }
  return slot;
}

// حدود الإرسال ضد الضغط — نفس فلسفة rateLimit في auth.ts لكن بحجم أنسب للطلبات
// (NK_RATELIMIT_OFF=1 بيطفّيها مؤقتًا لاختبارات الحمل — نفس hook المستخدم في auth.ts)
const submitBuckets = new Map<string, { count: number; reset: number }>();
function rateLimitSubmit(userId: string, type: string): void {
  if (process.env.NK_RATELIMIT_OFF === "1") return;
  const now = Date.now();
  const key = `${userId}:${type}`;
  const b = submitBuckets.get(key);
  if (!b || b.reset < now) {
    submitBuckets.set(key, { count: 1, reset: now + 10 * 60_000 });
    return;
  }
  b.count += 1;
  if (b.count > 8) throw new ApiError("بعتت طلبات كتير من نفس النوع — استنى شوية.", 429);
  if (submitBuckets.size > 5000) submitBuckets.clear();
}

// ============================= LIST / DETAILS =============================

export type ListFilters = {
  status?: string;
  type?: string;
  teacherId?: string;
  q?: string;
  take?: number;
};

export async function listRequests(actor: TRActor, f: ListFilters) {
  const where: Record<string, unknown> = {};
  if (actor.role === "TEACHER") {
    const { centerId, teacherId } = requireTeacherActor(actor);
    where.centerId = centerId;
    where.teacherId = teacherId; // المدرس: طلباته هو بس — IDOR محجوب هنا
  } else {
    where.centerId = requireStaffActor(actor);
    if (f.teacherId) where.teacherId = String(f.teacherId);
  }
  if (f.status) where.status = String(f.status);
  if (f.type) where.type = String(f.type);
  if (f.q) where.teacherName = { contains: String(f.q).trim() };

  const rows = await db.teacherRequest.findMany({
    where: where as never,
    orderBy: [{ urgent: "desc" }, { createdAt: "desc" }],
    take: Math.min(Math.max(Number(f.take) || 60, 1), 150),
  });
  const pending = await db.teacherRequest.count({ where: { ...where, status: "PENDING" } as never });
  return { requests: rows.map(shapeRequest), pending };
}

export async function getRequestDetail(actor: TRActor, id: string) {
  const scope: Record<string, unknown> =
    actor.role === "TEACHER"
      ? (() => { const s = requireTeacherActor(actor); return { centerId: s.centerId, teacherId: s.teacherId }; })()
      : { centerId: requireStaffActor(actor) };
  const row = await db.teacherRequest.findFirst({ where: { id, ...scope } as never });
  if (!row) throw new ApiError("الطلب مش موجود أو مش من صلاحياتك.", 404);

  // الوضع الحالي للحصة — عشان الموظف يقارن فورًا ويتكشف الـ stale قبل ما يحاول يعتمد
  const slot = row.slotId
    ? await db.scheduleSlot.findFirst({
        where: { id: row.slotId, centerId: row.centerId },
        include: { group: { include: { subject: { select: { name: true } }, grade: { select: { name: true } }, _count: { select: { students: true } } } } },
      })
    : null;
  const roomInfo = slot ? await roomCapacity(row.centerId, slot.room) : null;
  const current = slot
    ? {
        exists: true,
        dayOfWeek: slot.dayOfWeek, startTime: slot.startTime, endTime: slot.endTime, room: slot.room,
        expectedStudents: expectedStudentsOf(slot), roomCapacity: roomInfo?.capacity ?? null,
        slotUpdatedAt: slot.updatedAt.toISOString(),
        stale: row.status === "PENDING" && JSON.parse(row.snapshot as string).slotUpdatedAt !== slot.updatedAt.toISOString(),
      }
    : { exists: false, stale: false };

  // سجل التدقيق بتاع الطلب (append-only)
  const audit = await db.auditLog.findMany({
    where: { entity: "TEACHER_REQUEST", entityId: row.id },
    orderBy: { createdAt: "asc" },
    take: 30,
    select: { id: true, userName: true, action: true, before: true, after: true, reason: true, createdAt: true },
  });

  return { request: shapeRequest(row), current, audit };
}

export type ShapedRequest = {
  id: string; number: string; type: TRType; typeLabel: string; status: string;
  urgent: boolean; teacherId: string; teacherName: string; teacherUserId: string | null;
  slotId: string | null; groupId: string | null;
  payload: TRPayload | null; snapshot: Record<string, unknown> | null;
  reason: string | null; message: string | null;
  reviewedByName: string | null; reviewedAt: string | null; reviewNote: string | null;
  capacityOverride: boolean; conflictOverride: boolean;
  applied: Record<string, unknown> | null;
  createdAt: string; updatedAt: string;
};

function shapeRequest(r: {
  id: string; number: string; type: string; status: string; urgent: boolean;
  teacherId: string; teacherName: string; teacherUserId: string | null;
  slotId: string | null; groupId: string | null;
  payload: string; snapshot: string;
  reason: string | null; message: string | null;
  reviewedByName: string | null; reviewedAt: Date | null; reviewNote: string | null;
  capacityOverride: boolean; conflictOverride: boolean;
  applied: string | null;
  createdAt: Date; updatedAt: Date;
}): ShapedRequest {
  return {
    id: r.id, number: r.number, type: r.type as TRType, typeLabel: TR_TYPE_LABELS[r.type as TRType] ?? r.type,
    status: r.status, urgent: r.urgent,
    teacherId: r.teacherId, teacherName: r.teacherName, teacherUserId: r.teacherUserId,
    slotId: r.slotId, groupId: r.groupId,
    payload: safeParse(r.payload) as TRPayload | null, snapshot: safeParse(r.snapshot),
    reason: r.reason, message: r.message,
    reviewedByName: r.reviewedByName, reviewedAt: r.reviewedAt?.toISOString() ?? null, reviewNote: r.reviewNote,
    capacityOverride: r.capacityOverride, conflictOverride: r.conflictOverride,
    applied: safeParse(r.applied),
    createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
  };
}

function safeParse(s: string | null): Record<string, unknown> | null {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
}

// ============================= DECIDE (اعتماد/رفض) =============================

export type DecideInput = {
  decision: "APPROVED" | "REJECTED";
  note?: string;
  confirmStale?: boolean;
  confirmConflict?: boolean;
  conflictReason?: string;
};

export type DecideResult = {
  ok: boolean;
  request?: ShapedRequest;
  applied?: Record<string, unknown>;
  stale?: boolean;
  current?: Record<string, unknown>;
  needsConfirm?: boolean;
  conflicts?: import("@/lib/schedule-conflicts").SlotConflict[];
  capacityWarning?: { room: string; expected: number; capacity: number } | null;
};

export async function decideRequest(actor: TRActor, id: string, input: DecideInput): Promise<DecideResult> {
  const centerId = requireStaffActor(actor);
  const decision = input.decision === "APPROVED" ? "APPROVED" : input.decision === "REJECTED" ? "REJECTED" : null;
  if (!decision) throw new ApiError("القرار لازم يكون اعتماد أو رفض.");

  const req = await db.teacherRequest.findFirst({ where: { id, centerId } });
  if (!req) throw new ApiError("الطلب مش موجود أو مش من صلاحياتك.", 404);
  if (req.status !== "PENDING") throw new ApiError("الطلب ده اتقرر عليه قبل كده — ريفرش القائمة.", 409);

  const note = cleanStr(input.note, 500);
  if (decision === "REJECTED" && !note) throw new ApiError("سبب الرفض إلزامي — المدرس لازم يعرف ليه.");

  const type = req.type as TRType;
  const payload = safeParse(req.payload) as TRPayload ?? {};
  const snapshot = safeParse(req.snapshot) as Record<string, unknown> | null;

  const slot = req.slotId
    ? await db.scheduleSlot.findFirst({
        where: { id: req.slotId, centerId },
        include: { group: { include: { subject: { select: { name: true } }, grade: { select: { name: true } }, teacher: { select: { name: true } }, _count: { select: { students: true } } } } },
      })
    : null;

  // الحصة اختفت من الجدول بعد الإرسال → الاعتماد مش ممكن، الرفض بس (والسجل محفوظ)
  if (type !== "EXTRA_CLASS" && !slot) {
    if (decision === "APPROVED") throw new ApiError("الحصة دي اتشالت من الجدول — مفيش حاجة تتعدل. ارفض الطلب بسجل السبب.", 409);
  }

  const extraGroup = type === "EXTRA_CLASS"
    ? await db.group.findFirst({ where: { id: req.groupId ?? "", centerId, isActive: true }, include: { subject: { select: { name: true } }, grade: { select: { name: true } }, teacher: { select: { name: true } }, _count: { select: { students: true } } } })
    : null;
  if (type === "EXTRA_CLASS" && !extraGroup) throw new ApiError("المجموعة بتاعة الطلب مش موجودة/متوقفة.", 409);

  // ==================== stale: الجدول اتغير بعد الإرسال ====================
  // بيلتقط الاعتماد بس — الرفض مبيعملش أي تغيير على الجدول فمسموح دايمًا
  if (decision === "APPROVED" && slot && snapshot?.slotUpdatedAt) {
    const seenAt = new Date(String(snapshot.slotUpdatedAt));
    if (!isNaN(seenAt.getTime()) && seenAt.getTime() !== slot.updatedAt.getTime() && input.confirmStale !== true) {
      return {
        ok: false, stale: true,
        current: {
          dayOfWeek: slot.dayOfWeek, startTime: slot.startTime, endTime: slot.endTime, room: slot.room,
          expectedStudents: expectedStudentsOf(slot),
          message: "الجدول اتعدل بعد ما المدرس بعت الطلب — راجع القيم الحالية تحت وقرر من جديد.",
        },
      };
    }
  }

  // ==================== حساب القيم النهائية + التعارض + السعة ====================
  let conflictList: import("@/lib/schedule-conflicts").SlotConflict[] = [];
  let capacityWarning: DecideResult["capacityWarning"] = null;

  if (decision === "APPROVED" && (type === "TIME_CHANGE" || type === "ROOM_CHANGE" || type === "EXTRA_CLASS")) {
    const isExtra = type === "EXTRA_CLASS";
    const group = isExtra ? extraGroup! : slot!.group;
    const baseDay = type === "TIME_CHANGE" ? (payload.dayOfWeek ?? slot!.dayOfWeek) : (isExtra ? payload.dayOfWeek! : slot!.dayOfWeek);
    const baseStart = type === "TIME_CHANGE" ? (payload.startTime ?? slot!.startTime) : (isExtra ? payload.startTime! : slot!.startTime);
    const baseEnd = type === "TIME_CHANGE" ? (payload.endTime ?? slot!.endTime) : (isExtra ? payload.endTime! : slot!.endTime);
    if (baseEnd <= baseStart) throw new ApiError("وقت النهاية لازم بعد البداية.");
    let baseRoom: string | null = isExtra ? null : slot!.room;
    if (type === "ROOM_CHANGE" || (isExtra && payload.roomId)) {
      const room = await db.room.findFirst({ where: { id: String(payload.roomId), centerId, isActive: true } });
      if (!room) throw new ApiError("القاعة المقترحة مش موجودة.", 404);
      baseRoom = room.name;
    }

    // نفس قواعد /api/schedule بالحرف — من المكتبة المشتركة
    const daySlots = await loadDaySlots(centerId, baseDay, isExtra ? undefined : slot!.id);
    const all = conflictsForSlot(
      { startTime: baseStart, endTime: baseEnd, room: baseRoom, groupId: group.id, teacherId: group.teacherId },
      daySlots,
    );
    const { blocking } = splitBlocking(all);
    if (blocking.length > 0) {
      if (input.confirmConflict !== true) {
        return { ok: false, needsConfirm: true, conflicts: blocking };
      }
      if (!String(input.conflictReason ?? "").trim()) {
        throw new ApiError("لو هتعتمد رغم التعارض، اكتب سبب التجاوز.");
      }
      conflictList = blocking;
    }

    // السعة: تحذير مش منع — الاعتماد بيسجل التجاوز
    const expected = isExtra ? extraGroup!._count.students : expectedStudentsOf(slot!);
    if (baseRoom) {
      const cap = await roomCapacity(centerId, baseRoom);
      if (cap?.capacity != null && expected > cap.capacity) {
        capacityWarning = { room: baseRoom, expected, capacity: cap.capacity };
      }
    }
  }

  if (decision === "APPROVED" && type === "COUNT_CHANGE") {
    const expected = Number(payload.expectedCount);
    if (slot) {
      const cap = await roomCapacity(centerId, slot.room);
      if (cap?.capacity != null && expected > cap.capacity) {
        capacityWarning = { room: slot.room ?? "", expected, capacity: cap.capacity };
      }
    }
  }

  // ==================== التطبيق الذري داخل معاملة ====================
  const now = new Date();
  const applied: Record<string, unknown> = {};
  const overrideReason = String(input.conflictReason ?? "").trim();

  await db.$transaction(async (tx) => {
    // استحواذ ذري: الطلب لسه PENDING؟ لو اتنين موظفين بالتوازي — واحد بس بيعدّي
    const claimed = await tx.teacherRequest.updateMany({
      where: { id: req.id, centerId, status: "PENDING" },
      data: {
        status: decision,
        reviewedById: actor.id, reviewedByName: actor.name, reviewedAt: now,
        reviewNote: note ?? null,
        capacityOverride: decision === "APPROVED" && capacityWarning != null,
        conflictOverride: decision === "APPROVED" && conflictList.length > 0,
      },
    });
    if (claimed.count === 0) throw new ApiError("حد تاني قرر على الطلب ده في نفس اللحظة — ريفرش القائمة.", 409);

    if (decision === "APPROVED") {
      if (type === "TIME_CHANGE" && slot) {
        const res = await tx.scheduleSlot.updateMany({
          where: { id: slot.id, centerId, isActive: true },
          data: {
            ...(payload.dayOfWeek !== undefined ? { dayOfWeek: payload.dayOfWeek } : {}),
            ...(payload.startTime !== undefined ? { startTime: payload.startTime } : {}),
            ...(payload.endTime !== undefined ? { endTime: payload.endTime } : {}),
            ...(conflictList.length > 0 ? { lastOverrideAt: now } : {}),
          } as never,
        });
        if (res.count === 0) throw new ApiError("الحصة اتغيرت/اتشالت قبل الاعتماد — ريفرش وحاول تاني.", 409);
        applied.slot = { id: slot.id, dayOfWeek: payload.dayOfWeek ?? slot.dayOfWeek, startTime: payload.startTime ?? slot.startTime, endTime: payload.endTime ?? slot.endTime };
      }
      if (type === "ROOM_CHANGE" && slot) {
        // ⚠️ داخل المعاملة: tx إلزامي — استدعاء db العام هنا بيعمل deadlock (درس موثق في auth.ts)
        const newRoom = await tx.room.findFirst({ where: { id: String(payload.roomId), centerId }, select: { name: true } });
        if (!newRoom) throw new ApiError("القاعة المقترحة مش موجودة.", 404);
        const res = await tx.scheduleSlot.updateMany({
          where: { id: slot.id, centerId, isActive: true },
          data: { room: newRoom!.name, ...(conflictList.length > 0 ? { lastOverrideAt: now } : {}) } as never,
        });
        if (res.count === 0) throw new ApiError("الحصة اتغيرت/اتشالت قبل الاعتماد.", 409);
        applied.slot = { id: slot.id, room: newRoom!.name, prevRoom: slot.room };
      }
      if (type === "COUNT_CHANGE" && slot) {
        const res = await tx.scheduleSlot.updateMany({
          where: { id: slot.id, centerId, isActive: true },
          data: { expectedCount: Number(payload.expectedCount) } as never,
        });
        if (res.count === 0) throw new ApiError("الحصة اتغيرت/اتشالت قبل الاعتماد.", 409);
        applied.slot = { id: slot.id, expectedCount: Number(payload.expectedCount), prevExpected: expectedStudentsOf(slot) };
      }
      if (type === "EXTRA_CLASS" && extraGroup) {
        let roomName: string | null = null;
        if (payload.roomId) {
          const room = await tx.room.findFirst({ where: { id: String(payload.roomId), centerId }, select: { name: true } });
          roomName = room?.name ?? null;
        }
        const newSlot = await tx.scheduleSlot.create({
          data: {
            centerId, dayOfWeek: Number(payload.dayOfWeek), startTime: String(payload.startTime),
            endTime: String(payload.endTime), groupId: extraGroup.id, room: roomName,
            ...(conflictList.length > 0 ? { lastOverrideAt: now } : {}),
          },
        });
        applied.slot = { id: newSlot.id, dayOfWeek: newSlot.dayOfWeek, startTime: newSlot.startTime, endTime: newSlot.endTime, room: roomName, groupId: extraGroup.id };
      }
      if (type === "CANCEL" && slot) {
        const res = await tx.scheduleSlot.updateMany({
          where: { id: slot.id, centerId, isActive: true },
          data: { isActive: false },
        });
        if (res.count === 0) throw new ApiError("الحصة اتشالت قبل الاعتماد.", 409);
        applied.slot = { id: slot.id, isActive: false, day: slot.dayOfWeek, startTime: slot.startTime };
      }
      if (type === "DELAY") {
        applied.delay = { minutes: Number(payload.delayMinutes ?? 0), acknowledgedAt: now.toISOString() };
      }
    }
  });

  // الاعتماد غيّر سلوتات الجدول (وقت/قاعة/عدد/إضافة/إلغاء) → إبطال كاش الجداول فورًا
  if (decision === "APPROVED") bumpScheduleCache(centerId);

  // ==================== التدقيق + الإشعارات (بعد نجاح المعاملة) ====================
  // حفظ الأثر الفعلي على سجل الطلب نفسه (للعرض في صندوق الموظف — التدقيق append-only محفوظ مسبقًا)
  if (decision === "APPROVED") {
    try {
      await db.teacherRequest.update({ where: { id: req.id }, data: { applied: JSON.stringify(applied) } });
    } catch (e) { console.error("tr-applied-persist-failed", e); }
  }
  const shaped = await db.teacherRequest.findUnique({ where: { id: req.id } });
  const shapedReq = shaped ? shapeRequest(shaped) : null;

  if (decision === "APPROVED") {
    await logAudit({
      user: actor, action: AUDIT.TR_APPROVED, entity: "TEACHER_REQUEST", entityId: req.id,
      before: snapshot, after: { payload, applied },
      reason: [note, conflictList.length > 0 ? `تجاوز تعارض: ${overrideReason}` : null, capacityWarning ? `تجاوز سعة (${capacityWarning.room}: متوقع ${capacityWarning.expected} > سعة ${capacityWarning.capacity})` : null, input.confirmStale ? "اعتماد بعد مراجعة نسخة محدثة من الجدول" : null].filter(Boolean).join(" — ") || undefined,
    });
    if (conflictList.length > 0) {
      await logAudit({
        user: actor, action: AUDIT.TR_OVERRIDE, entity: "TEACHER_REQUEST", entityId: req.id,
        after: { affected: conflictList.map((c) => ({ type: c.type, detail: c.detail, slotId: c.withSlotId })), applied },
        reason: overrideReason,
      });
    }
    // جدول الطلاب اتغير → نفس إشعارات الطلاب الموجودة في الجدول
    const groupIdForStudents = type === "EXTRA_CLASS" ? extraGroup!.id : slot?.groupId;
    if (groupIdForStudents && type !== "DELAY" && type !== "COUNT_CHANGE") {
      const subjectName = type === "EXTRA_CLASS" ? extraGroup!.subject.name : slot!.group.subject.name;
      if (type === "TIME_CHANGE") {
        await notifyGroupStudents(centerId, groupIdForStudents, "TIME_CHANGE", "⏰ تغيير ميعاد حصة",
          `حصة ${subjectName} اتنقلت${payload.dayOfWeek !== undefined ? ` لـ${dayNameAR(Number(payload.dayOfWeek))}` : ""} الساعة ${formatTime12(String(payload.startTime ?? slot!.startTime))}.`);
      } else if (type === "ROOM_CHANGE") {
        await notifyGroupStudents(centerId, groupIdForStudents, "LOCATION_CHANGE", "📍 تغيير مكان حصة",
          `حصة ${subjectName} هتبقى في ${applied.slot && (applied.slot as Record<string, unknown>).room ? String((applied.slot as Record<string, unknown>).room) : "قاعة أخرى"} بدل ${slot?.room ?? "القاعة الرئيسية"}.`);
      } else if (type === "EXTRA_CLASS") {
        await notifyGroupStudents(centerId, groupIdForStudents, "SCHEDULE_CHANGE", "📅 اتضاف حصة إضافية",
          `حصة ${subjectName} إضافية يوم ${dayNameAR(Number(payload.dayOfWeek))} الساعة ${formatTime12(String(payload.startTime))}.`);
      } else if (type === "CANCEL") {
        await notifyGroupStudents(centerId, groupIdForStudents, "SCHEDULE_CHANGE", "📅 اتلغت حصة",
          `حصة ${subjectName} يوم ${slot ? dayNameAR(slot.dayOfWeek) : ""} الساعة ${slot ? formatTime12(slot.startTime) : ""} اتلغت.`);
      }
    }
  } else {
    await logAudit({
      user: actor, action: AUDIT.TR_REJECTED, entity: "TEACHER_REQUEST", entityId: req.id,
      after: { payload }, reason: note ?? undefined,
    });
  }

  // قرار المدرس — ليه حساب مربوط فقط (مفيش معلومات خاصة تخرج بره صاحبها)
  const teacherUser = await db.user.findFirst({
    where: { teacherRefId: req.teacherId, isActive: true },
    select: { id: true },
  });
  if (teacherUser) {
    await notifyUser(teacherUser.id, centerId, {
      type: "TEACHER_REQUEST_DECIDED",
      title: decision === "APPROVED" ? `✅ طلبك ${req.number} اتفق` : `❌ طلبك ${req.number} اترفض`,
      body: `${TR_TYPE_LABELS[type as TRType]}${snapshot?.subject ? ` — ${String(snapshot.subject)}` : ""}${note ? ` · رد الموظف: ${note}` : ""}`,
      link: "schedule", // ب-١: لينك عام للجدول بدل myschedule — بيشتغل لأي دور واصل له الإشعار
      refId: req.id,
    });
  }

  return { ok: true, request: shapedReq ?? undefined, applied, capacityWarning };
}

// ============================= SUMMARY (الداشبورد) =============================

export async function pendingSummary(centerId: string): Promise<{ pending: number; urgent: number }> {
  const [pending, urgent] = await Promise.all([
    db.teacherRequest.count({ where: { centerId, status: "PENDING" } }),
    db.teacherRequest.count({ where: { centerId, status: "PENDING", urgent: true } }),
  ]);
  return { pending, urgent };
}
