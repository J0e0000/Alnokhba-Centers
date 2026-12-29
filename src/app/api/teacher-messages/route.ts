import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireManager, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { cleanRaw } from "@/lib/normalize";
import { notifyUser } from "@/lib/staff-notify";

export const dynamic = "force-dynamic";

/* ============================================================
   رسائل المدرسين — طابور الموافقة (المدير فقط)
   ------------------------------------------------------------
   GET   — القايمة (المعلّق أولًا) + حالة التسليم المحسوبة من طابور
           الإرسال الفعلي (MessageQueueItem) بحالات صادقة.
   PATCH — قرار المدير:
     approve → توسيع المستلمين (طالب/مجموعة) + إنشاء عناصر في طابور
       واتساب الحالي (WA handoff — نفس بنية الإرسال الموجودة، مفيش
       قناة جديدة) + قفل الرسالة APPROVED.
       منع الإرسال المزدوج: dedupeKey لكل عنصر
       `centerId:studentId:teacher_msg:<msgId>` @unique — أي محاولة
       اعتماد ثانية بتترفض بقفل الحالة + القيد على مستوى الداتابيز.
     reject → REJECTED + سبب إجباري.
   الطالب مفيش عنده أي قناة مراسلة نهائيًا — ده طابور خروج واحد بس.
============================================================ */

/** حالة التسليم الحقيقية من طابور الواتساب — تتحدث مع كل قراءة */
async function refreshDelivery(centerId: string, msgId: string, batchId: string | null) {
  if (!batchId) return null;
  const items = await db.messageQueueItem.findMany({
    where: { centerId, batchId },
    select: { status: true },
  });
  if (items.length === 0) return null;
  const sent = items.filter((i) => i.status === "SENT").length;
  // terminal شاملة FAILED/CANCELLED — العناصر الفاشلة مشبتوش الرسالة في APPROVED للأبد
  const terminal = items.filter((i) => ["SENT", "SKIPPED", "FAILED", "CANCELLED"].includes(i.status)).length;
  // كل العناصر وصلت لحالة نهائية → الرسالة مسلّمة أو مسلّمة جزئيًا أو فاشلة
  const status = terminal === items.length ? (sent === items.length ? "DELIVERED" : sent > 0 ? "PARTIAL" : "FAILED") : "APPROVED";
  const deliveredAt = status === "DELIVERED" || status === "PARTIAL" ? new Date() : null;
  return db.teacherMessage.update({
    where: { id: msgId },
    data: { deliveredCount: sent, status, ...(deliveredAt ? { deliveredAt } : {}) },
    select: { status: true, deliveredCount: true },
  });
}

/** أ-٥: القرار بيوصل المدرس صاحب الرسالة في «تنبيهاتي» فورًا — best-effort، فشله عمره ما بيكسر القرار.
 *  القديم بيتمسح الأول — كل رسالة ليها إشعار واحد بس (نفس نمط schedule/route.ts للإشعار المستبدل) */
async function notifyTeacherOfDecision(
  centerId: string,
  msg: { id: string; teacherId: string },
  decision: "approve" | "reject",
  note: string,
  recipients?: number,
) {
  try {
    await db.staffNotification.deleteMany({
      where: { centerId, type: "TEACHER_MESSAGE", refId: msg.id },
    });
    const teacherUser = await db.user.findFirst({
      where: { centerId, role: "TEACHER", teacherRefId: msg.teacherId },
      select: { id: true },
    });
    // تشخيص: مدرس من غير حساب مربوط معناه مفيش StaffNotification يتكتب —
    // البورتال بيغطي الحالة دي بإشعارات مشتقة من TeacherMessage (شوف route بورتال المدرس)
    if (!teacherUser) console.warn(`teacher-message-decision: مفيش User مربوط بالمدرس ${msg.teacherId} — القرار هيتشاف من الإشعارات المشتقة في البورتال`);
    if (!teacherUser) return;
    await notifyUser(teacherUser.id, centerId, decision === "reject"
      ? {
        type: "TEACHER_MESSAGE",
        title: "اترفضت رسالتك",
        body: `سبب الرفض: ${note}`,
        link: "messages:teachers",
        refId: msg.id,
      }
      : {
        type: "TEACHER_MESSAGE",
        title: "اتعتمدت رسالتك",
        body: `${note ? `ملاحظة المدير: ${note}. ` : ""}رسالتك اتحطت في طابور واتساب أولياء الأمور${recipients != null ? ` (${recipients} مستلم)` : ""}.`,
        link: "messages:teachers",
        refId: msg.id,
      });
  } catch (e) {
    console.error("teacher-message-decision-notify-failed", e);
  }
}

export const GET = handler(async (req: Request) => {
  const user = await requireManager();
  const url = new URL(req.url);
  const statusFilter = url.searchParams.get("status") ?? "";

  const messages = await db.teacherMessage.findMany({
    where: { centerId: user.centerId, ...(statusFilter ? { status: statusFilter } : {}) },
    // أ-١: الترتيب بالأحدث أولًا — الترتيب النصي على status كان بيرتب أبجديًا
    // (REJECTED فوق وPENDING متدفنة) — «المستني الأول» بيتحقق في الكلاينت بترتيب صريح
    orderBy: { requestedAt: "desc" },
    take: 100,
    include: {
      teacher: { select: { id: true, name: true } },
      student: { select: { name: true, code: true } },
      group: { select: { name: true, subject: { select: { name: true } } } },
    },
  });

  // تحديث حالة التسليم للمعتمدة (best-effort بالتوازي)
  await Promise.all(messages.filter((m) => m.batchId && (m.status === "APPROVED")).map((m) => refreshDelivery(user.centerId, m.id, m.batchId)));

  const pendingCount = await db.teacherMessage.count({ where: { centerId: user.centerId, status: "PENDING" } });

  return ok({
    pendingCount,
    messages: messages.map((m) => ({
      id: m.id,
      number: `TM-${String(m.seq).padStart(6, "0")}`,
      teacherName: m.teacherName,
      teacherId: m.teacherId,
      target: m.student
        ? { type: "student", label: `${m.student.name} (كود ${m.student.code})` }
        : m.group
          ? { type: "group", label: `مجموعة ${m.group.name}${m.group.subject ? ` — ${m.group.subject.name}` : ""}` }
          : { type: "unknown", label: "—" },
      text: m.messageText,
      status: m.status,
      recipientCount: m.recipientCount,
      deliveredCount: m.deliveredCount,
      batchId: m.batchId,
      requestedAt: m.requestedAt,
      reviewedAt: m.reviewedAt,
      reviewedByName: m.reviewedByName,
      reviewNote: m.reviewNote,
    })),
  });
});

type DecideBody = {
  id?: string;
  action?: "approve" | "reject";
  note?: string;
};

export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<DecideBody>(req);
  const msg = await db.teacherMessage.findFirst({
    where: { id: String(body.id ?? ""), centerId: user.centerId },
    include: {
      student: { select: { id: true, name: true, parentPhone: true, parentName: true, status: true } },
      group: { select: { id: true, name: true } },
    },
  });
  if (!msg) throw new ApiError("الرسالة دي مش موجودة.", 404);

  // ============================ الرفض ============================
  if (body.action === "reject") {
    const note = String(body.note ?? "").trim().slice(0, 300);
    if (!note) throw new ApiError("اكتب سبب الرفض — المدرس ه يشوفه.", 400);
    // قفل ذرّي: من قرارين متوازيين على نفس الرسالة — اللي يكسب هو اللي يعدّي
    const claim = await db.teacherMessage.updateMany({
      where: { id: msg.id, status: "PENDING" },
      data: { status: "REJECTED", reviewedById: user.id, reviewedByName: user.name, reviewedAt: new Date(), reviewNote: note },
    });
    if (claim.count === 0) throw new ApiError("الرسالة دي اتاخدت عليها قرار خلاص — مفيش قرار تاني.", 409);
    await logAudit({
      user, action: AUDIT.TM_REJECTED, entity: "TEACHER_MESSAGE", entityId: msg.id,
      reason: note, after: { teacher: msg.teacherName, chars: msg.messageText.length },
    });
    // أ-٥: الرفض بيوصل المدرس فورًا بالسبب — في «تنبيهاتي» وبورتاله
    await notifyTeacherOfDecision(user.centerId, { id: msg.id, teacherId: msg.teacherId }, "reject", note);
    return ok({ ok: true, status: "REJECTED" });
  }

  // ============================ الاعتماد ============================
  if (body.action !== "approve") throw new ApiError("العملية دي مش معروفة.", 400);

  // كل الاعتماد في معاملة واحدة: قفل الحالة + توسيع المستلمين + الطابور + القفل النهائي —
  // أي فشل في النص بيرجّع كل حاجة (والرسالة بترجع PENDING قابلة لإعادة القرار)
  const result = await db.$transaction(async (tx) => {
    // قفل ذرّي — قرارين متوازيين: واحد بس يعدي
    const claim = await tx.teacherMessage.updateMany({
      where: { id: msg.id, status: "PENDING" },
      data: { status: "APPROVING" },
    });
    if (claim.count === 0) throw new ApiError("الرسالة دي اتاخدت عليها قرار خلاص — مفيش قرار تاني.", 409);

    // توسيع المستلمين — أرقام أولياء الأمور مش بتظهر أبدًا في الرد
    let recipients: { studentId: string; phone: string; recipientName: string }[] = [];
    if (msg.studentId && msg.student) {
      if (msg.student.status !== "ACTIVE") throw new ApiError("الطالب ده مش نشط حاليًا.", 422);
      recipients = [{
        studentId: msg.student.id,
        phone: cleanRaw(msg.student.parentPhone ?? ""),
        recipientName: msg.student.parentName || msg.student.name,
      }];
    } else if (msg.groupId) {
      const regs = await tx.studentGroup.findMany({
        where: { groupId: msg.groupId, status: "ACTIVE", student: { centerId: user.centerId, status: "ACTIVE" } },
        include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true } } },
      });
      recipients = regs.map((r) => ({
        studentId: r.student.id,
        phone: cleanRaw(r.student.parentPhone ?? ""),
        recipientName: r.student.parentName || r.student.name,
      }));
    }
    // فلترة الأرقام الصالحة فقط (نفس قاعدة طابور الرسائل)
    const valid = recipients.filter((r) => /^01[0125]\d{8}$/.test(r.phone));
    if (valid.length === 0) {
      throw new ApiError("مفيش أرقام أولياء أمور صالحة للمستلمين المحددين — راجع ملفات الطلاب.", 422);
    }

    const batchId = `TM${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const batchLabel = `رسالة مدرس — ${msg.teacherName}`;

    // فحص موجود مسبقًا قبل الإنشاء — جوه معاملة Postgres أي constraint failure
    // بيلغي المعاملة كلها، فبنستبعد المتكرر من الأول (نفس أسلوب /api/queue)
    const keys = valid.map((r) => `${user.centerId}:${r.studentId}:teacher_msg:${msg.id}`);
    const existingItems = await tx.messageQueueItem.findMany({
      where: { dedupeKey: { in: keys } },
      select: { dedupeKey: true },
    });
    const doneKeys = new Set(existingItems.map((e) => e.dedupeKey));

    let created = 0;
    let deduped = 0;
    for (const r of valid) {
      // dedupeKey فريد لكل (رسالة × طالب) — مفيش إرسال مزدوج مهما تكرر الاعتماد
      const dedupeKey = `${user.centerId}:${r.studentId}:teacher_msg:${msg.id}`;
      if (doneKeys.has(dedupeKey)) { deduped++; continue; }
      await tx.messageQueueItem.create({
        data: {
          centerId: user.centerId,
          batchId,
          batchLabel,
          studentId: r.studentId,
          recipientPhone: r.phone,
          recipientName: r.recipientName,
          channel: "WA_HANDOFF",
          templateKey: "teacher_msg",
          messageText: `رسالة من أ. ${msg.teacherName}:\n${msg.messageText}`,
          dedupeKey,
          status: "QUEUED",
          createdBy: user.id,
        },
      });
      created++;
    }

    await tx.teacherMessage.update({
      where: { id: msg.id },
      data: {
        status: "APPROVED",
        recipientCount: valid.length,
        batchId,
        reviewedById: user.id,
        reviewedByName: user.name,
        reviewedAt: new Date(),
        // ملاحظة الاعتماد اختيارية من المدير — بتتحفظ وبتوصل للمدرس مع تأكيد الاعتماد
        reviewNote: String(body.note ?? "").trim().slice(0, 300) || null,
        dedupeKey: `teacherMsg:${user.centerId}:${msg.id}`,
      },
    });

    return { valid: valid.length, created, deduped, batchId };
  });

  await logAudit({
    user, action: AUDIT.TM_APPROVED, entity: "TEACHER_MESSAGE", entityId: msg.id,
    after: { teacher: msg.teacherName, recipients: result.valid, batchId: result.batchId, queueCreated: result.created, deduped: result.deduped },
  });

  // أ-٥: الاعتماد بيوصل المدرس فورًا — مع ملاحظة المدير لو كتبها
  await notifyTeacherOfDecision(
    user.centerId,
    { id: msg.id, teacherId: msg.teacherId },
    "approve",
    String(body.note ?? "").trim().slice(0, 300),
    result.valid,
  );

  return ok({ ok: true, status: "APPROVED", recipients: result.valid, queued: result.created, deduped: result.deduped, batchId: result.batchId });
});
