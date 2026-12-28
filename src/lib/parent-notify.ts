import { db } from "@/lib/db";
import { waUrl } from "@/lib/messages";

/**
 * بنود المالك 28/12 (بنود ٧/٨/٩) — رسايل أولياء الأمور الجاهزة للتسليم اليدوي.
 * ------------------------------------------------------------
 * كل رسالة بيتسجل سطر NotificationAttempt بحالة PENDING (أو FAILED لو مفيش رقم)
 * بمفتاح dedupeKey فريد — مفيش أي إرسال آلي في المشروع: الموظف هو اللي يفتح واتساب
 * ويأكد من «الرسائل ← فحص رسايل الأهل» (نفس نمط waUrl اليدوي).
 * الفشل مابيوقفش العملية الأساسية (حضور/خروج/إلغاء) أبدًا.
 * النص من قالب السنتر لو موجود بالأسماء اللي النظام بيقراها (حضور / خروج / إلغاء حصة)
 * وبنفس متغيرات قوالب النظام {student_name} {subject} {teacher_name} {session_time} {center_name}.
 */

export type ParentNotifyKind = "attendance" | "checkout" | "cancel";

const TEMPLATE_NAMES: Record<ParentNotifyKind, string> = {
  attendance: "حضور",
  checkout: "خروج",
  cancel: "إلغاء حصة",
};

export type ParentNotifyInput = {
  centerId: string;
  studentId: string;
  kind: ParentNotifyKind;
  /** مفتاح المنع — attendance:<sessionId>:<studentId> مثلاً */
  dedupeKey: string;
  studentName: string;
  parentPhone: string | null;
  subject: string;
  teacher: string | null;
  sessionTime: string; // «4:00 م» أو تاريخ+وقت للإلغاء
  centerName: string;
  reason?: string | null; // سبب الإلغاء
  createdBy: string;
};

function fillTemplate(body: string, i: ParentNotifyInput): string {
  const vars: Record<string, string> = {
    "{student_name}": i.studentName,
    "{subject}": i.subject,
    "{teacher_name}": i.teacher ?? "—",
    "{session_time}": i.sessionTime,
    "{date}": i.sessionTime,
    "{center_name}": i.centerName,
    "{reason}": i.reason ?? "",
  };
  let m = body;
  for (const [k, v] of Object.entries(vars)) m = m.split(k).join(v);
  return m;
}

async function buildBody(centerId: string, kind: ParentNotifyKind, i: ParentNotifyInput): Promise<string> {
  const tpl = await db.whatsAppTemplate.findFirst({
    where: { centerId, name: TEMPLATE_NAMES[kind] },
    select: { body: true },
  });
  if (tpl?.body?.trim()) return fillTemplate(tpl.body, i);
  switch (kind) {
    case "attendance":
      return `تنبيه حضور من ${i.centerName}: ${i.studentName} دخل حصة ${i.subject} (${i.teacher ?? "—"}) — ${i.sessionTime}.`;
    case "checkout":
      return `تنبيه من ${i.centerName}: ${i.studentName} خرج من حصة ${i.subject} — ${i.sessionTime}.`;
    case "cancel":
      return `إشعار من ${i.centerName}: حصة ${i.subject} (${i.teacher ?? "—"}) بتاريخ ${i.sessionTime} اتلغت${i.reason ? ` — السبب: ${i.reason}` : ""}. الطالب: ${i.studentName}.`;
  }
}

/**
 * تجهيز رسالة لولي الأمر — بتعيد بيانات السطر (أو null لو اتسجلت قبل كده).
 * مفيش أي إرسال: الحالة PENDING والموظف يفتحها من «فحص رسايل الأهل».
 */
export async function queueParentMessage(i: ParentNotifyInput): Promise<{ status: string; body: string; wa: string | null } | null> {
  try {
    // منع التكرار على مستوى الداتابيز — نفس الحدث مبيسجلش مرتين (موظفين سجلوا في نفس اللحظة).
    // الاستثناء الوحيد: المحاولة السابقة FAILED عشان مفيش رقم ولي أمر — لما الرقم يتبعت ويعاد
    // تسجيل الحضور، بنرقي نفس السطر بدل ما نسيبه FAILED للأبد.
    const existing = await db.notificationAttempt.findUnique({
      where: { dedupeKey: i.dedupeKey },
      select: { id: true, status: true, error: true, recipient: true },
    });
    const phone0 = (i.parentPhone ?? "").trim();
    if (existing && !(existing.status === "FAILED" && !existing.recipient && phone0)) return null;
    if (existing) {
      const body0 = await buildBody(i.centerId, i.kind, i);
      await db.notificationAttempt.update({
        where: { id: existing.id },
        data: { recipient: phone0, status: "PENDING", error: null, bodySnapshot: body0 },
      });
      return { status: "PENDING", body: body0, wa: waUrl(phone0, body0) };
    }

    const body = await buildBody(i.centerId, i.kind, i);
    // ولي الأمر ملوش رقم → FAILED بسبب واضح — ومابيوقفش العملية الأساسية
    const phone = (i.parentPhone ?? "").trim();
    if (!phone) {
      await db.notificationAttempt.create({
        data: {
          centerId: i.centerId, studentId: i.studentId, template: TEMPLATE_NAMES[i.kind],
          channel: "WA_HANDOFF", recipient: "", status: "FAILED",
          error: "ولي الأمر ملوش رقم موبايل مسجل — الرسالة ماتجهزتش",
          bodySnapshot: body, dedupeKey: i.dedupeKey, createdBy: i.createdBy,
        },
      });
      return { status: "FAILED", body, wa: null };
    }
    const created = await db.notificationAttempt.create({
      data: {
        centerId: i.centerId, studentId: i.studentId, template: TEMPLATE_NAMES[i.kind],
        channel: "WA_HANDOFF", recipient: phone, status: "PENDING",
        bodySnapshot: body, dedupeKey: i.dedupeKey, createdBy: i.createdBy,
      },
    });
    return { status: created.status, body, wa: waUrl(phone, body) };
  } catch {
    // التجهيز عمره ما بيكسر الحضور/الخروج/الإلغاء
    return null;
  }
}
