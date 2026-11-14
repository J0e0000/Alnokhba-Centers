import "server-only";
import { db } from "@/lib/db";
import { formatTime12 } from "@/lib/normalize";

/* ============================================================
   قواعد تعارض الجدول — المنطق الوحيد المشترك
   ------------------------------------------------------------
   كان سابقًا جوه /api/schedule/route.ts — اتستخرج عشان اعتماد
   طلبات المدرسين (/api/teacher-requests) يعيد استخدام *نفس*
   القواعد بالحرف: أي تغيير في القواعد هنا يطبّق على المكانين.
   - TEACHER / ROOM: تعارض موارد حقيقي بتداخل فتري (غير حاجز بتأكيد صريح + سبب)
   - DUPLICATE: تلميح غير حاجز لنفس المجموعة في نفس الوقت
   - مطابقة الصف/المادة لوحدها مش تعارض أبدًا — الحصص المتوازية للمجموعات المختلفة حرة.
============================================================ */

export type SlotConflict = {
  type: "TEACHER" | "ROOM" | "DUPLICATE";
  label: string;
  detail: string;
  withSlotId?: string;
};

/** تداخل فترات حقيقي (مش مجرد مطابقة أوقات البداية) — a.start < b.end && b.start < a.end */
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export type DaySlotRow = {
  id: string;
  startTime: string;
  endTime: string;
  room: string | null;
  groupId: string;
  teacherId: string | null;
  subject: string;
  groupName: string;
  teacherName: string | null;
};

/** بيجيب حصص يوم معين (مع كل اللي محتاجينه لكشف التعارض) */
export async function loadDaySlots(centerId: string, dayOfWeek: number, excludeId?: string): Promise<DaySlotRow[]> {
  const rows = await db.scheduleSlot.findMany({
    where: { centerId, dayOfWeek, isActive: true, ...(excludeId ? { id: { not: excludeId } } : {}) },
    include: { group: { include: { subject: { select: { name: true } }, teacher: { select: { name: true } } } } },
    orderBy: { startTime: "asc" },
  });
  return rows.map((s) => ({
    id: s.id, startTime: s.startTime, endTime: s.endTime, room: s.room,
    groupId: s.groupId, teacherId: s.group.teacherId,
    subject: s.group.subject.name, groupName: s.group.name, teacherName: s.group.teacher?.name ?? null,
  }));
}

/**
 * كشف تعارض سلوت واحد ضد حصص يومه — تداخل فتري حقيقي.
 * - TEACHER / ROOM: تعارض موارد (غير حاجز بتأكيد) — بيتفحص كل البلوكات المشغولة،
 *   فحصة 4 ساعات بتتعارض مع أي حصة بتلامس أي بلوك منها.
 * - DUPLICATE: تلميح غير حاجز لمجموعة نفسها متكررة في نفس الوقت (مش بيمنع الحفظ أبدًا).
 */
export function conflictsForSlot(candidate: {
  startTime: string; endTime: string; room: string | null; groupId: string; teacherId: string | null;
}, daySlots: DaySlotRow[]): SlotConflict[] {
  const out: SlotConflict[] = [];
  for (const s of daySlots) {
    if (!overlaps(candidate.startTime, candidate.endTime, s.startTime, s.endTime)) continue;
    if (candidate.teacherId && s.teacherId === candidate.teacherId) {
      out.push({
        type: "TEACHER",
        label: `تعارض مدرس — ${s.teacherName ?? "—"}`,
        detail: `${s.subject} (${s.groupName}) من ${formatTime12(s.startTime)} لـ ${formatTime12(s.endTime)} لنفس المدرس`,
        withSlotId: s.id,
      });
    }
    if (candidate.room && s.room && candidate.room === s.room) {
      out.push({
        type: "ROOM",
        label: `تعارض قاعة — ${candidate.room}`,
        detail: `${s.subject} (${s.groupName}) محجوزة في القاعة دي من ${formatTime12(s.startTime)} لـ ${formatTime12(s.endTime)}`,
        withSlotId: s.id,
      });
    }
    if (candidate.groupId === s.groupId) {
      out.push({
        type: "DUPLICATE",
        label: `تكرار محتمل — ${s.subject} (${s.groupName})`,
        detail: `نفس المجموعة ليها حصة متقاطعة من ${formatTime12(s.startTime)} لـ ${formatTime12(s.endTime)} — لو مقصودة كمّل عادي`,
        withSlotId: s.id,
      });
    }
  }
  return out;
}

export function splitBlocking(all: SlotConflict[]): { blocking: SlotConflict[]; hints: SlotConflict[] } {
  return {
    blocking: all.filter((c) => c.type === "TEACHER" || c.type === "ROOM"),
    hints: all.filter((c) => c.type === "DUPLICATE"),
  };
}
