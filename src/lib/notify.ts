import "server-only";
import { createHash } from "crypto";
import { db } from "@/lib/db";
import { sendPushToStudents } from "@/lib/push";
import { todayStr } from "@/lib/normalize";

/**
 * §10 مفتاح منع التكرار — هاش (نوع + عنوان + نص + يوم القاهرة).
 * إعادة الإرسال بنفس المحتوى في نفس اليوم (retry / نقر مزدوج / سباق موظفين)
 * بيطّلع نفس المفتاح → السطر المكرر بيتشال على مستوى الداتابيز (unique + skipDuplicates)
 * بدل ما يتراكم في صندوق الطالب. محتوى مختلف = مفتاح مختلف = إشعار عادي.
 */
function notificationDedupeKey(type: string, title: string, body: string): string {
  return createHash("sha1").update(`${type}|${title}|${body}|${todayStr()}`).digest("hex");
}

/**
 * §10 إدخال مع منع التكرار — يعمل على PostgreSQL وSQLite بالشكل نفسه:
 * createMany سريع، ولو سباق (P2002 على unique [studentId, dedupeKey]) نرجّع
 * سطر-سطر مع تجاهل المكرر — المتكرر بيخسر والأساسي عاش، ومفيش سبام.
 * (skipDuplicates مش مدعوم على كل المزوّدين عندنا — فبنستخدم النمط ده)
 */
const isP2002 = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
async function insertNotificationsDeduped(
  rows: { centerId: string; studentId: string; type: string; title: string; body: string; dedupeKey: string }[],
): Promise<void> {
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    try {
      await db.studentNotification.createMany({ data: chunk });
    } catch (e) {
      if (!isP2002(e)) throw e;
      // سباق تكرار — نرجّع سطر سطر: المكرر يتشال هادي والجديد يعيش
      for (const row of chunk) {
        await db.studentNotification.create({ data: row }).catch((err) => {
          if (!isP2002(err)) throw err;
        });
      }
    }
  }
}

/** إشعار لطلاب مجموعة معينة — بيتستخدم عند تغيير الجدول/الميعاد/المكان.
 *  أنواع محدودة عمدًا (مفيش سبام): SCHEDULE_CHANGE | TIME_CHANGE | LOCATION_CHANGE
 *  url = deep-link جوّه البورتال (مثال: /portal?tab=schedule) — بتفتح التاب الصح لما الطالب يدوس على الإشعار
 *  ب-٤: opts.fixedDedupeKey — مفتاح ثابت (مثال slot:<slotId>:TIME_CHANGE) → القديم بيتشال
 *  قبل الكتابة عشان التعديل الجديد يستبدل الإشعار القديم بدل ما يتراكم إشعار لكل تعديل. */
export async function notifyGroupStudents(
  centerId: string,
  groupId: string,
  type: "SCHEDULE_CHANGE" | "TIME_CHANGE" | "LOCATION_CHANGE",
  title: string,
  body: string,
  url = "/portal",
  opts?: { fixedDedupeKey?: string },
): Promise<number> {
  const regs = await db.studentGroup.findMany({
    where: { groupId, status: "ACTIVE", student: { status: "ACTIVE" } },
    select: { studentId: true },
  });
  const studentIds = regs.map((r) => r.studentId);
  if (studentIds.length === 0) return 0;

  const dedupeKey = opts?.fixedDedupeKey ?? notificationDedupeKey(type, title, body);
  if (opts?.fixedDedupeKey) {
    await db.studentNotification.deleteMany({ where: { centerId, type, dedupeKey } });
  }
  await insertNotificationsDeduped(
    studentIds.map((studentId) => ({ centerId, studentId, type, title, body, dedupeKey })),
  );

  void sendPushToStudents(centerId, studentIds, { title, body, url, tag: `${type.toLowerCase()}-${Date.now()}` }).catch(() => {});
  return studentIds.length;
}

/**
 * إشعار تسجيل الحضور للطلاب — "تم تسجيل حضورك" فورًا جوّه البورتال + Web Push.
 * Best-effort: فشل الإشعار عمره ما بيكسر عملية الحضور نفسها.
 */
export async function notifyStudentsAttendance(
  centerId: string,
  studentIds: string[],
  title: string,
  body: string,
): Promise<number> {
  if (studentIds.length === 0) return 0;
  try {
    const dedupeKey = notificationDedupeKey("ATTENDANCE", title, body);
    await insertNotificationsDeduped(
      studentIds.map((studentId) => ({ centerId, studentId, type: "ATTENDANCE", title, body, dedupeKey })),
    );
    void sendPushToStudents(centerId, studentIds, {
      title, body, url: "/portal", tag: `attendance-${Date.now()}`,
    }).catch(() => {});
    return studentIds.length;
  } catch (e) {
    console.error("attendance-notify-failed", e);
    return 0;
  }
}
