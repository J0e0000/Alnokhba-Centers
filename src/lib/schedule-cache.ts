import "server-only";
import { db } from "@/lib/db";

/* ============================================================
   كاش الجداول — طبقة قراءة مشتركة للجدول الأسبوعي
   ------------------------------------------------------------
   ليه: بورتال الطلاب (`/api/portal` + `/api/portal/schedule`) وبورتال
   المدرسين بيحسبوا الأسبوع من scheduleSlot في كل طلب — وذروة تسجيل
   67 ألف طالب معناها آلاف قراءات لنفس السلوتات في الدقيقة.
   الفهرس per-center بيتحسب مرة (TTL 60ث) والفلترة لكل طالب/مدرس
   بتتم في الذاكرة = قراءة DB واحدة صغيرة (تسجيلات الطالب) بدل
   استعلام scheduleSlot كامل لكل طلب.

   التصميم:
   - كاش في الذاكرة لكل isolate (نفس نمط middleware/tenant) — أول
     طلب بعد بدا isolate بيدفع حساب الفهرس مرة، والباقي HIT.
   - الإبطال فوري عند أي كتابة على الجدول: bump(centerId) —
     بيتنادى من كل نقاط كتابة السلوتات + تغييرات المجموعات/المدرسين
     + اعتماد طلبات المدرسين + التراجع. صحّة الجدول أولوية على السرعة.
   - محرر الجدول الإداري (GET /api/schedule) مش متكاش عمدًا — فيه
     قفل تزامن بـ updatedAt لازم يفضل live.
   - فشل الحساب بيرجّع الاستعلام الأصلي (fail-open) — الكاش مش
     نقطة فشل جديدة.
============================================================ */

export type IndexedSlot = {
  id: string;
  groupId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  room: string | null; // قاعة السلوت نفسه
  groupRoom: string | null; // قاعة المجموعة الافتراضية (fallback زي ما البورتال بيعمل)
  expectedCount: number | null;
  groupName: string;
  subject: string;
  gradeName: string;
  teacherId: string | null;
  teacherName: string | null;
};

export type SlotsIndex = {
  slots: IndexedSlot[];
  groupsById: Map<string, {
    id: string; name: string; subject: string; gradeName: string;
    teacherId: string | null; teacherName: string | null;
  }>;
  builtAt: number;
};

type Entry = { at: number; index: SlotsIndex };
const entries = new Map<string, Entry>();
const TTL_MS = 60_000;
// سقف الذاكرة: 200 مركز × فهرس — لو عدّى (حالة شاذة) بنمسي الأقدم
const MAX_CENTERS = 200;

/** فهرس السلوتات الفعالة للسنتر — كاش 60ث أو لحد أول bump */
export async function getCenterSlotsIndex(centerId: string): Promise<SlotsIndex> {
  const now = Date.now();
  const hit = entries.get(centerId);
  if (hit && now - hit.at < TTL_MS) return hit.index;

  const [slots, groups] = await Promise.all([
    db.scheduleSlot.findMany({
      where: { centerId, isActive: true },
      include: {
        group: {
          include: { subject: true, grade: true, teacher: true },
        },
      },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
    }),
    db.group.findMany({
      where: { centerId, isActive: true },
      include: { subject: true, grade: true, teacher: true },
    }),
  ]);

  const index: SlotsIndex = {
    slots: slots.map((s) => ({
      id: s.id,
      groupId: s.groupId,
      dayOfWeek: s.dayOfWeek,
      startTime: s.startTime,
      endTime: s.endTime,
      room: s.room,
      groupRoom: s.group.room,
      expectedCount: s.expectedCount,
      groupName: s.group.name,
      subject: s.group.subject.name,
      gradeName: s.group.grade.name,
      teacherId: s.group.teacherId,
      teacherName: s.group.teacher?.name ?? null,
    })),
    groupsById: new Map(
      groups.map((g) => [g.id, {
        id: g.id, name: g.name, subject: g.subject.name, gradeName: g.grade.name,
        teacherId: g.teacherId, teacherName: g.teacher?.name ?? null,
      }]),
    ),
    builtAt: now,
  };

  if (!entries.has(centerId) && entries.size >= MAX_CENTERS) {
    // أقدم إدخال أول حاجة (insertion order في Map)
    const oldest = entries.keys().next().value;
    if (oldest) entries.delete(oldest);
  }
  entries.set(centerId, { at: now, index });
  return index;
}

/** إبطال فوري بعد أي كتابة على الجدول/المجموعات — بيتنادى من كل نقاط الكتابة */
export function bumpScheduleCache(centerId: string | null | undefined): void {
  if (!centerId) return;
  entries.delete(centerId);
}

/** إحصائيات للمراقبة (sysdiag/اختبارات) — مفيش فيها أي داتا مستأجرين */
export function scheduleCacheStats(): { centers: number; ttlMs: number } {
  return { centers: entries.size, ttlMs: TTL_MS };
}
