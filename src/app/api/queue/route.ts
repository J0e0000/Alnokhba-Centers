import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { toEGP, cleanRaw } from "@/lib/normalize";
import { studentBalance } from "@/lib/finance";
import { buildCampaignMessage, waUrl } from "@/lib/messages";

export const dynamic = "force-dynamic";

/* ============================================================
   طابور الرسائل الدائم (Message Queue) — تسليم يدوي عبر wa.me:
   - إنشاء دفعة (رصيد منخفض / مجموعة / حملة عامة)
   - فلترة الأرقام المشوهة قبل الإنشاء
   - dedupe: مركز + طالب + قالب + شهر (الرسالة المتبعتة متتكررش)
   - رسالة واحدة كل مرة، بضغطة صريحة من الموظف لكل تسليم
   - الحالة صادقة: QUEUED → SENDING (اتفتح واتساب) → SENT (الموظف أكّد)
     | FAILED | SKIPPED | CANCELLED
   - التقدّم محفوظ في الداتابيز — refresh بيكمل من أول رسالة QUEUED

   حماية الرقم من الحظر (anti-block pacing) — 2026-10-31:
   - واتساب بيحظر الأرقام اللي بتبعت بمعدل آلي/متسارع أو بكميات يومية كبيرة
   - طبقات التبريد حسب عمليات الفتح في آخر ساعة (من lockedAt):
       <10 → طبيعي (إيقاع بشري) · 10-19 → 45ث · 20-34 → 90ث · 35-49 → 3د
       ≥50 → إيقاف لحد ما نافذة الساعة تفضى
   - jitter ±25% على كل طبقة عشان النمط ميبقاش ميكانيكي
   - سقف يومي (NK_WA_DAILY_CAP، افتراضي 150) — بعده الفتح بيتقفل لليوم
   - التعديل: نص الرسالة قابل للتغيير قبل الإرسال (QUEUED/FAILED) +
     إعادة بناء نصوص الانتظار من قالب السنتر الحالي
============================================================ */

/** طبقات التبريد — minOpens = أقل عدد فتحات/ساعة يفعّل الطبقة */
const PACING_TIERS = [
  { minOpens: 35, wait: 180 },
  { minOpens: 20, wait: 90 },
  { minOpens: 10, wait: 45 },
] as const;
const PACING_HARD_STOP = 50; // 50+ فتحة/ساعة → إيقاف لحد نهاية النافذة
const DAILY_CAP_DEFAULT = 150;

type QueueSafety = {
  opensLastHour: number;
  sentToday: number;
  dailyCap: number;
  cooldownRemaining: number; // ثواني مستنية قبل الفتح الجاي
  dailyCapped: boolean;
  lastOpenAt: string | null;
};

/** حالة حماية الرقم — قراءة واحدة من الداتابيز، بتتقاس لحظة النداء */
async function queueSafety(centerId: string): Promise<QueueSafety> {
  const hourAgo = new Date(Date.now() - 60 * 60_000);
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const [opensLastHour, lastOpen, sentToday] = await Promise.all([
    db.messageQueueItem.count({ where: { centerId, lockedAt: { gte: hourAgo } } }),
    db.messageQueueItem.findFirst({
      where: { centerId, lockedAt: { not: null } },
      orderBy: { lockedAt: "desc" },
      select: { lockedAt: true },
    }),
    db.messageQueueItem.count({ where: { centerId, status: "SENT", sentAt: { gte: dayStart } } }),
  ]);

  const dailyCap = Math.max(1, Number(process.env.NK_WA_DAILY_CAP) || DAILY_CAP_DEFAULT);
  const lastOpenAt = lastOpen?.lockedAt ?? null;

  let wait = 0;
  let hardStop = false;
  if (opensLastHour >= PACING_HARD_STOP) hardStop = true;
  else for (const t of PACING_TIERS) if (opensLastHour >= t.minOpens) { wait = t.wait; break; }
  if (wait > 0) wait = Math.round(wait * (0.75 + Math.random() * 0.5)); // jitter ±25%

  let cooldownRemaining = 0;
  if (lastOpenAt) {
    const until = hardStop
      ? lastOpenAt.getTime() + 60 * 60_000
      : wait > 0 ? lastOpenAt.getTime() + wait * 1000 : 0;
    cooldownRemaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  }

  return {
    opensLastHour,
    sentToday,
    dailyCap,
    cooldownRemaining,
    dailyCapped: sentToday >= dailyCap,
    lastOpenAt: lastOpenAt?.toISOString() ?? null,
  };
}

/** ثواني لحد منتصف الليل (وقت السيرفر) — للسقف اليومي */
function secondsUntilMidnight(): number {
  const end = new Date(); end.setHours(24, 0, 0, 0);
  return Math.max(1, Math.ceil((end.getTime() - Date.now()) / 1000));
}

/** الدفعة المعروضة: آخر دفعة لسه فيها شغل، وإلا آخر دفعة خالص */
async function resolveBatch(centerId: string, batchId: string | null): Promise<{ batchId: string; batchLabel: string } | null> {
  if (batchId) {
    const item = await db.messageQueueItem.findFirst({ where: { centerId, batchId }, select: { batchId: true, batchLabel: true } });
    return item ? { batchId: item.batchId, batchLabel: item.batchLabel } : null;
  }
  const active = await db.messageQueueItem.findFirst({
    where: { centerId, status: { in: ["QUEUED", "SENDING"] } },
    orderBy: { createdAt: "desc" },
    select: { batchId: true, batchLabel: true },
  });
  if (active) return { batchId: active.batchId, batchLabel: active.batchLabel };
  const latest = await db.messageQueueItem.findFirst({
    where: { centerId },
    orderBy: { createdAt: "desc" },
    select: { batchId: true, batchLabel: true },
  });
  return latest ? { batchId: latest.batchId, batchLabel: latest.batchLabel } : null;
}

/** GET /api/queue — الطابور الحالي + إحصائياته + آخر دفعة */
export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  const url = new URL(req.url);
  const batchId = url.searchParams.get("batchId");

  const safety = await queueSafety(user.centerId);
  const batch = await resolveBatch(user.centerId, batchId);

  if (!batch) {
    return ok({ batch: null, stats: null, current: null, items: [], waUrl: null, safety });
  }

  const items = await db.messageQueueItem.findMany({
    where: { centerId: user.centerId, batchId: batch.batchId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const stats = {
    total: items.length,
    queued: items.filter((i) => i.status === "QUEUED").length,
    sending: items.filter((i) => i.status === "SENDING").length, // تم فتح واتساب
    sent: items.filter((i) => i.status === "SENT").length,
    failed: items.filter((i) => i.status === "FAILED").length,
    skipped: items.filter((i) => i.status === "SKIPPED").length,
    cancelled: items.filter((i) => i.status === "CANCELLED").length,
  };

  // الرسالة الحالية = أول QUEUED (اللي لسه) — لو مفيش، آخر SENDING للتأكيد
  const currentItem =
    items.find((i) => i.status === "QUEUED") ??
    [...items].reverse().find((i) => i.status === "SENDING") ??
    null;
  // آخر رسالة اتبعتت (لشريط «الرقم غلط؟ رجّعها» في واجهة الضغطة الواحدة)
  const lastSentItem =
    [...items].reverse().find((i) => i.status === "SENT" && i.sentAt) ?? null;

  return ok({
    batch,
    stats,
    safety,
    current: currentItem
      ? {
          id: currentItem.id,
          recipientName: currentItem.recipientName,
          recipientPhone: currentItem.recipientPhone,
          templateKey: currentItem.templateKey,
          messageText: currentItem.messageText,
          status: currentItem.status,
          handoffCount: currentItem.handoffCount,
          waUrl: waUrl(currentItem.recipientPhone, currentItem.messageText),
        }
      : null,
    lastSent: lastSentItem
      ? { id: lastSentItem.id, recipientName: lastSentItem.recipientName, recipientPhone: lastSentItem.recipientPhone }
      : null,
    items: items.slice(0, 200).map((i) => ({
      id: i.id,
      recipientName: i.recipientName,
      recipientPhone: i.recipientPhone,
      status: i.status,
      attempts: i.attempts,
      handoffCount: i.handoffCount,
      lastError: i.lastError,
      messageText: i.messageText,
      createdAt: i.createdAt,
    })),
  });
});

type CreateBody = {
  source?: "low_balance" | "group" | "all";
  groupId?: string;
  templateKey?: string;
  customTitle?: string;
};

/** POST /api/queue — إنشاء دفعة رسائل (مدير أو استقبال) */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  const center = user.center!;
  const body = await readJson<CreateBody>(req);
  const source = body.source === "group" ? "group" : body.source === "all" ? "all" : "low_balance";

  // اختيار الطلاب حسب المصدر
  let students = await db.student.findMany({
    where: { centerId: user.centerId, status: { not: "ARCHIVED" } },
    include: { grade: { select: { name: true } } },
    orderBy: { name: "asc" },
  });

  if (source === "group" && body.groupId) {
    const regs = await db.studentGroup.findMany({
      where: { groupId: String(body.groupId), status: "ACTIVE" },
      select: { studentId: true },
    });
    const ids = new Set(regs.map((r) => r.studentId));
    students = students.filter((s) => ids.has(s.id));
  }

  // low_balance: رصيد سالب بس + لازم التنبيه مفعّل من الإعدادات
  if (source === "low_balance") {
    if (!center.waLowBalanceEnabled) {
      throw new ApiError("تنبيهات الرصيد مقفولة — شغّلها الأول من الإعدادات ← تنبيهات الواتساب.", 403);
    }
    const withBalance = await Promise.all(
      students.map(async (s) => ({ s, balance: await studentBalance(s.id) })),
    );
    students = withBalance.filter((x) => x.balance < 0).map((x) => x.s);
  }

  if (students.length === 0) {
    throw new ApiError("مفيش طلاب في الفلتر ده — غيّر المصدر وجرّب تاني.");
  }

  // فلترة الأرقام المشوهة/الناقصة قبل الإنشاء
  const valid = students.filter((s) => /^01[0125]\d{8}$/.test(cleanRaw(s.parentPhone ?? "")));
  const invalidCount = students.length - valid.length;
  if (valid.length === 0) {
    throw new ApiError("كل الأرقام ناقصة أو مش صحيحة — راجع أرقام أولياء الأمور في ملفات الطلاب.");
  }

  // dedupe: نفس الطالب + القالب + الشهر = مفيش تكرار
  const period = new Date().toISOString().slice(0, 7); // YYYY-MM
  const batchId = `B${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const templateKey = source === "low_balance" ? "low_balance" : "campaign";
  const batchLabel =
    body.customTitle?.trim() ||
    (source === "low_balance"
      ? `تنبيه رصيد — ${new Date().toLocaleDateString("ar-EG", { month: "long", year: "numeric" })}`
      : source === "group"
        ? `رسالة مجموعة — ${new Date().toLocaleDateString("ar-EG", { day: "numeric", month: "long" })}`
        : `حملة عامة — ${new Date().toLocaleDateString("ar-EG", { day: "numeric", month: "long" })}`);

  // الرسائل مبنية من قالب السنتر (fallback الافتراضي في messages.ts)
  const withMessages = await Promise.all(
    valid.map(async (s) => ({
      student: s,
      message: await buildCampaignMessage({ center, student: s, templateKey }),
    })),
  );

  const existing = await db.messageQueueItem.findMany({
    where: {
      centerId: user.centerId,
      templateKey,
      createdAt: { gte: new Date(`${period}-01T00:00:00.000Z`) },
    },
    select: { dedupeKey: true },
  });
  const doneKeys = new Set(existing.map((e) => e.dedupeKey));

  let created = 0;
  let deduped = 0;

  for (const { student: s, message } of withMessages) {
    const dedupeKey = `${user.centerId}:${s.id}:${templateKey}:${period}`;
    if (doneKeys.has(dedupeKey)) { deduped++; continue; }

    try {
      await db.messageQueueItem.create({
        data: {
          centerId: user.centerId,
          batchId,
          batchLabel,
          studentId: s.id,
          recipientPhone: cleanRaw(s.parentPhone!),
          recipientName: s.parentName || s.name,
          channel: "WA_HANDOFF",
          templateKey,
          messageText: message,
          dedupeKey,
          status: "QUEUED",
          createdBy: user.id,
        },
      });
      created++;
    } catch {
      // unique constraint — اتبعت قبل كده
      deduped++;
    }
  }

  await logAudit({
    user,
    action: AUDIT.QUEUE_CREATED,
    entity: "MESSAGE_QUEUE",
    entityId: batchId,
    after: { batchLabel, created, deduped, invalidCount, source },
  });

  return ok({ batchId, batchLabel, created, deduped, invalidCount, total: created }, { status: 201 });
});

type ActionBody = {
  action?: "open" | "quick-send" | "skip" | "confirm-sent" | "fail" | "retry-failed" | "stop" | "retry-item" | "edit-text" | "rebuild-texts";
  itemId?: string;
  error?: string;
  text?: string;
  batchId?: string;
};

/** PATCH /api/queue — أفعال الطابور (واحدة لكل رسالة أو أفعال جماعية) */
export const PATCH = handler(async (req: Request) => {
  const user = await requireCenterUser();
  const body = await readJson<ActionBody>(req);
  const action = body.action;

  // ---- أفعال على عنصر واحد ----
  if (action === "open" || action === "quick-send" || action === "skip" || action === "confirm-sent" || action === "fail" || action === "retry-item") {
    const item = await db.messageQueueItem.findFirst({
      where: { id: String(body.itemId ?? ""), centerId: user.centerId },
    });
    if (!item) throw new ApiError("الرسالة دي مش موجودة في الطابور.", 404);

    if (action === "quick-send") {
      // الضغطة الواحدة (قرار المالك 26/12/2026 — «أسرع طريق يدوي»):
      // فتح واتساب + تسجيل الإرسال في نفس النبضة — بنفس حماية الرقم بالظبط
      // (استراحة التبريد + السقف اليومي)، والتراجع متاح من الشاشة بعد النبضة
      // (retry-item بقى بيرجع SENT → QUEUED عن قصد).
      if (item.status === "SENT") throw new ApiError("الرسالة دي متسجلة مرسلة بالفعل.");
      if (item.status === "CANCELLED" || item.status === "SKIPPED") {
        throw new ApiError("الرسالة دي ملغية/متخطاة — اعمل دفعة جديدة أو أعدها من الفاشل.");
      }
      const safety = await queueSafety(user.centerId);
      if (safety.dailyCapped) {
        return ok({ ok: false, blocked: true, reason: "daily", waitSeconds: secondsUntilMidnight(), safety });
      }
      if (safety.cooldownRemaining > 0) {
        return ok({ ok: false, blocked: true, reason: "pacing", waitSeconds: safety.cooldownRemaining, safety });
      }
      await db.messageQueueItem.update({
        where: { id: item.id },
        data: {
          status: "SENT",
          sentAt: new Date(),
          attempts: { increment: 1 },
          handoffCount: { increment: 1 },
          lockedAt: new Date(),
          lastError: null,
        },
      });
      await logAudit({
        user,
        action: AUDIT.QUEUE_SENT,
        entity: "MESSAGE_QUEUE",
        entityId: item.id,
        after: { recipient: item.recipientName, mode: "quick-send" },
      });
      return ok({
        ok: true,
        status: "SENT",
        waUrl: waUrl(item.recipientPhone, item.messageText),
        safety: await queueSafety(user.centerId),
      });
    }
    if (action === "open") {
      // حماية الرقم الأول — لو في تبريد لسه أو السقف اليومي اتقفل، الفتح بيرجع مؤجل (من غير ما نفتح واتساب)
      const safety = await queueSafety(user.centerId);
      if (safety.dailyCapped) {
        return ok({ ok: false, blocked: true, reason: "daily", waitSeconds: secondsUntilMidnight(), safety });
      }
      if (safety.cooldownRemaining > 0) {
        return ok({ ok: false, blocked: true, reason: "pacing", waitSeconds: safety.cooldownRemaining, safety });
      }
      // الموظف داس «فتح واتساب» — الحالة الصادقة: SENDING (اتفتحت المحادثة)
      await db.messageQueueItem.update({
        where: { id: item.id },
        data: {
          status: "SENDING",
          attempts: { increment: 1 },
          handoffCount: { increment: 1 },
          lockedAt: new Date(),
          lastError: null,
        },
      });
      return ok({ ok: true, status: "SENDING", safety: await queueSafety(user.centerId) });
    }
    if (action === "skip") {
      await db.messageQueueItem.update({ where: { id: item.id }, data: { status: "SKIPPED" } });
      return ok({ ok: true, status: "SKIPPED" });
    }
    if (action === "confirm-sent") {
      // تأكيد صريح من الموظف إن الرسالة اتبعتت فعلًا — دي الحالة الوحيدة لـ SENT
      await db.messageQueueItem.update({
        where: { id: item.id },
        data: { status: "SENT", sentAt: new Date() },
      });
      await logAudit({ user, action: AUDIT.QUEUE_SENT, entity: "MESSAGE_QUEUE", entityId: item.id, after: { recipient: item.recipientName } });
      return ok({ ok: true, status: "SENT" });
    }
    if (action === "fail") {
      await db.messageQueueItem.update({
        where: { id: item.id },
        data: { status: "FAILED", lastError: (body.error ?? "فشل التسليم اليدوي").slice(0, 200) },
      });
      return ok({ ok: true, status: "FAILED" });
    }
    // retry-item — التراجع مسموح حتى على SENT (مسار «الرقم غلط؟ رجّعها»
    // بعد الضغطة الواحدة) — بيرجّعها QUEUED ويمسح صلة الإرسال.
    await db.messageQueueItem.update({
      where: { id: item.id },
      data: { status: "QUEUED", lastError: null, sentAt: null },
    });
    return ok({ ok: true, status: "QUEUED" });
  }

  // ---- تعديل نص رسالة واحدة (قبل الإرسال بس) ----
  if (action === "edit-text") {
    const item = await db.messageQueueItem.findFirst({
      where: { id: String(body.itemId ?? ""), centerId: user.centerId },
    });
    if (!item) throw new ApiError("الرسالة دي مش موجودة في الطابور.", 404);
    if (item.status !== "QUEUED" && item.status !== "FAILED") {
      throw new ApiError("التعديل متاح للرسايل اللي في الانتظار أو الفاشلة بس — اللي اتبعتت بتفضل زي ما اتبعتت.", 400);
    }
    const text = String(body.text ?? "").trim();
    if (text.length < 2 || text.length > 2000) {
      throw new ApiError("نص الرسالة لازم يكون بين 2 و 2000 حرف.");
    }
    await db.messageQueueItem.update({ where: { id: item.id }, data: { messageText: text } });
    await logAudit({
      user, action: AUDIT.QUEUE_TEXT_EDITED, entity: "MESSAGE_QUEUE", entityId: item.id,
      before: { chars: item.messageText.length },
      after: { recipient: item.recipientName, chars: text.length },
    });
    return ok({ ok: true });
  }

  // ---- إعادة بناء نصوص الانتظار من قالب السنتر الحالي ----
  if (action === "rebuild-texts") {
    const batch = await resolveBatch(user.centerId, body.batchId ? String(body.batchId) : null);
    if (!batch) throw new ApiError("مفيش دفعة لتحديث نصوصها.", 400);
    const items = await db.messageQueueItem.findMany({
      where: { centerId: user.centerId, batchId: batch.batchId, status: { in: ["QUEUED", "FAILED"] } },
      select: { id: true, studentId: true, templateKey: true },
    });
    const studentIds = items.map((i) => i.studentId).filter((v): v is string => !!v);
    const students = studentIds.length
      ? await db.student.findMany({ where: { id: { in: studentIds } } })
      : [];
    const byId = new Map(students.map((s) => [s.id, s]));
    let updated = 0;
    for (const it of items) {
      const s = it.studentId ? byId.get(it.studentId) : undefined;
      if (!s) continue;
      const msg = await buildCampaignMessage({ center: user.center!, student: s, templateKey: it.templateKey });
      await db.messageQueueItem.update({ where: { id: it.id }, data: { messageText: msg } });
      updated++;
    }
    await logAudit({
      user, action: AUDIT.QUEUE_TEXTS_REBUILT, entity: "MESSAGE_QUEUE", entityId: batch.batchId,
      after: { batch: batch.batchLabel, updated },
    });
    return ok({ ok: true, updated });
  }

  // ---- أفعال جماعية ----
  if (action === "retry-failed") {
    const r = await db.messageQueueItem.updateMany({
      where: { centerId: user.centerId, status: "FAILED" },
      data: { status: "QUEUED", lastError: null },
    });
    return ok({ ok: true, reset: r.count });
  }

  if (action === "stop") {
    // إيقاف الطابور: كل اللي لسه QUEUED/SENDING يتعلم CANCELLED
    const r = await db.messageQueueItem.updateMany({
      where: { centerId: user.centerId, status: { in: ["QUEUED", "SENDING"] } },
      data: { status: "CANCELLED" },
    });
    await logAudit({
      user,
      action: AUDIT.QUEUE_STOPPED,
      entity: "MESSAGE_QUEUE",
      after: { cancelled: r.count },
    });
    return ok({ ok: true, cancelled: r.count });
  }

  throw new ApiError("العملية دي مش معروفة.");
});
