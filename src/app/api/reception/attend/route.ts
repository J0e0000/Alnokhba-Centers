import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, rateLimit, canRegisterStudents, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getCenterCapabilities } from "@/lib/center-capabilities";
import { logAudit, AUDIT } from "@/lib/audit";
import { effectivePrice, activeExemptionFor } from "@/lib/finance";
import { applyExemption, chargeReasonWithExemption } from "@/lib/finance-exemption";
import { notifyStudentsAttendance } from "@/lib/notify";
import { sendPushToStudents } from "@/lib/push";
import { assertAttendanceMethodAllowed, assertAttendanceStatusAllowed, recordAttendanceEvent, unifiedMethodFromTableMethod } from "@/lib/attendance-core";
import { assertNoSessionConflicts, autoTeacherAttendance } from "@/lib/sessions-core";
import { requireModule } from "@/lib/entitlements";
import { todayStr, toPiastres, toEGP } from "@/lib/normalize";
import { RECEPTION_STATUSES, STATUS_LABEL_AR, windowsFromConfig, slotPhase, walkinRoleAllowed, walkinModeFrom, type ReceptionStatus, type WalkinMode } from "@/lib/reception-core";

export const dynamic = "force-dynamic";

type AttendTarget = { sessionId?: string; scheduleSlotId?: string; groupId?: string };
type AttendBody = {
  studentId?: string;
  /** تحضير جماعي صريح (rec_batch) — نفس العملية الذرية لكل الطلاب */
  studentIds?: string[];
  status?: string;
  targets?: AttendTarget[];
  /** سيناريو C: أضف الطلاب للمجموعة وسجّل حضورهم في نفس العملية الذرية */
  enroll?: boolean;
  /** الزائر (rec_walkin): حضور بدون تسجيل دائم — السياسة من إعدادات المركز */
  walkin?: boolean;
  walkinMode?: "ONCE" | "PERMANENT";
  /**
   * دفع مدموج في نفس العملية الذرية (حضور + دفعة = عملية واحدة):
   * amount = المبلغ الإجمالي بالجنيه، wallet = الجزء المدفوع من محفظة C بالجنيه
   * (بيتقص على الرصيد المتاح — الباقي كاش تلقائيًا، مفيش سؤال «الباقي فين»).
   * surplusTo = «الباقي يروح فين» لو الكاش المدفوع أكبر من المستحق:
   *   "WALLET" (الافتراضي) → بيتسجل كله والزيادة credit في محفظة الطالب.
   *   "CHANGE" → بيتسجل اللي يغطي تحميل النهاردة + أي دين قديم بس، والزيادة
   *     بترد للولي كاش فكًّا (change في الرد — بدون أي تسجيل مالي ليها).
   * طالب واحد + هدف واحد بس — الدفع المدموج مع الدفعة/الأكتر مرفوض.
   */
  pay?: { amount?: number | string; wallet?: number | string; surplusTo?: "WALLET" | "CHANGE" } | null;
  /**
   * §2 وضع التحصيل مع الحضور (افتراضي واجهة الكاشير الجديدة — ضغطة واحدة):
   *  AUTO_CASH → بعد تحميل أجرة الحصة، بيتسجل تحصيل نقدي بنفس المبلغ فورًا
   *              (حضور = الطالب سدد نقدًا — من غير اختيار طريقة ولا تأكيد).
   *  WALLET    → سداد أجرة الحصة من محفظة C — بيتطلب رصيد كافي (422 لو مش كافي).
   *  NONE      → حضور بدون أي تحصيل (نفس السلوك القديم الافتراضي).
   * لو pay موجود مدموج → مرفوض (الاتنين مع بعض = غموض). طالب واحد × هدف واحد بس.
   */
  payMode?: "AUTO_CASH" | "WALLET" | "NONE";
  idemKey?: string;
  method?: "MANUAL" | "QR_SCAN";
};

type AuditEntry = Parameters<typeof logAudit>[0];
type EventEntry = Parameters<typeof recordAttendanceEvent>[0];

const FREE_STATUSES = new Set(["EXCUSED", "ABSENT"]);

/**
 * POST /api/reception/attend — تسجيل حضور موحّد ذرّي من شاشة الاستقبال.
 * ------------------------------------------------------------
 * عملية واحدة منطقية مهما كان عدد الطلاب أو الأهداف:
 *  ① فتح الحصة المجدولة تلقائيًا (rec_auto_open + نوافذ rec_auto_detect) — جوه الترانزاكشن،
 *    وبتتسجل لحظة أول حضور فعلًا في firstAttendanceAt (منفصلة عن موعد الجدول ولحظة الفتح).
 *  ② إضافة الطالب للمجموعة (enroll) أو حضور الزائر (walkin) — جوه نفس الترانزاكشن.
 *  ③ إنشاء/تصحيح الحضور + التحميل المالي مع الإعفاءات — جوه نفس الترانزاكشن.
 *  ④ الدفع المدموج (pay): مبلغ إجمالي + جزء من محفظة C (بيتقص على الرصيد المتاح — مفيش
 *    رفض «الرصيد مش كفاية») والباقي كاش بإيصال تسلسلي — جوه نفس الترانزاكشن، بنمط
 *    PAYMENT(+W) + ADJUSTMENT(−W) الموثق في attendance/mark. الرد بيضم التقسيم الفعلي.
 *  ⑤ الهدف ممكن يكون بالمجموعة مباشرة ({ groupId }): حصة اليوم المجدولة بتتحل وتتفتح
 *    لوحدها، والمجموعة اللي ملهاش حصة النهاردة بتفتح حصة استثنائية (scheduleId=null)
 *    على طول — الكاشير مش محتاج يفتح/يدور على حصة قبل ما يسجل.
 * فشل أي جزء → تراجع كل شيء.
 *
 * منع الازدواج: idemKey (مشتق لكل طالب/هدف) + قيد @@unique([sessionId, studentId])
 * + قيد @@unique([date, scheduleId]) ضد ازدواج الحصص نفسها (تحديث صفحة/سباق/retry).
 *
 * تصحيح الحالة بعدالة الفلوس + تدقيق before/after. الغياب ABSENT صريح بدون تحميل،
 * و«لم يُسجل» عمره ما بيتحول غائب تلقائيًا.
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  rateLimit(`reception-attend:${user.id}`, 120, 60_000);

  if (!hasPermission(user, "EDIT_ATTENDANCE")) {
    throw new ApiError("تسجيل الحضور محتاج صلاحية «تعديل الحضور» — كلّم المدير يوزّها لك.", 403);
  }

  const body = await readJson<AttendBody>(req);
  const status = (String(body.status ?? "PRESENT") as ReceptionStatus);
  const targets = Array.isArray(body.targets) ? body.targets.slice(0, 6) : [];
  const idemKey = body.idemKey?.trim() || null;
  const attMethod = body.method === "QR_SCAN" ? "QR_SCAN" : "MANUAL";
  const payMode = body.payMode === "AUTO_CASH" || body.payMode === "WALLET" || body.payMode === "NONE" ? body.payMode : null;
  if (payMode && payMode !== "NONE" && body.pay) {
    throw new ApiError("مش ممكن payMode مع دفعة مدموجة — اختار واحد منهم بس.", 400);
  }
  if (payMode && payMode !== "NONE") {
    const single = !Array.isArray(body.studentIds) && targets.length === 1;
    if (!single) throw new ApiError("التحصيل التلقائي/المحفظة لطالب واحد في هدف واحد بس.", 422);
  }

  if (!RECEPTION_STATUSES.includes(status)) throw new ApiError("حالة الحضور دي مش معروفة.", 400);
  await assertAttendanceMethodAllowed(user.centerId, attMethod);
  await assertAttendanceStatusAllowed(user.centerId, status);
  if (targets.length === 0) throw new ApiError("حدد الحصة المطلوبة.", 400);

  const caps = await getCenterCapabilities(user.centerId);
  const windows = windowsFromConfig(caps.rec_auto_detect.config);

  // ── rec_multi_group: التسجيل في أكتر من حصة في نفس العملية (اختيار صريح دايمًا)
  if (targets.length > 1 && !caps.rec_multi_group.enabled) {
    throw new ApiError("التسجيل في أكتر من حصة مقفول من إعدادات الاستقبال — سجّل حصة واحدة.", 400);
  }

  // ── الزائر (walk-in): قدرة المركز + دور مسموح + موافقة المدير لو مفعّلة
  let walkinMode: WalkinMode | null = null;
  let walkinCharge = true;
  if (body.walkin === true) {
    if (!caps.rec_walkin.enabled) {
      throw new ApiError("حضور الزائر مقفول من إعدادات المركز — كلّم المدير.", 403);
    }
    const cfg = caps.rec_walkin.config;
    if (!walkinRoleAllowed(user.role, String(cfg.roles ?? "MANAGER,RECEPTIONIST"))) {
      throw new ApiError("دورك مش مسموح له بحضور الزائر — كلّم المدير.", 403);
    }
    if (cfg.approval === true && user.role !== "MANAGER") {
      throw new ApiError("حضور الزائر محتاج موافقة المدير — كلّم المدير يسجلّه.", 403);
    }
    walkinCharge = cfg.charge !== false;
    const cfgMode = walkinModeFrom(cfg.mode);
    if (cfgMode === "ASK") {
      walkinMode = body.walkinMode === "ONCE" || body.walkinMode === "PERMANENT" ? body.walkinMode : null;
      if (!walkinMode) {
        throw new ApiError("حدد نوع حضور الزائر: زائر مرة واحدة أو إضافة دائمة للمجموعة.", 400);
      }
    } else {
      walkinMode = cfgMode; // سياسة المركز بتحدد — مفيش سؤال للاستقبال
    }
  }
  const needsEnroll = body.enroll === true || walkinMode === "PERMANENT";
  if (needsEnroll && !canRegisterStudents(user)) {
    throw new ApiError("تسجيل طالب في مجموعة جديدة — المدير أو موظف مصرح له بس.", 403);
  }

  // الطلاب: مفرد أو دفعة (rec_batch — تحديد صريح من تفاصيل الحصة)
  const batchIds = Array.isArray(body.studentIds) ? body.studentIds.map(String).filter(Boolean).slice(0, 50) : [];
  const singleId = String(body.studentId ?? "");
  if (!singleId && batchIds.length === 0) throw new ApiError("حدد الطالب أو قائمة الطلاب.", 400);
  if (singleId && batchIds.length > 0) throw new ApiError("اختار طالب واحد أو قائمة — مش الاتنين.", 400);
  if (batchIds.length > 1 && !caps.rec_batch.enabled) {
    throw new ApiError("التحضير الجماعي مقفول من إعدادات الاستقبال.", 400);
  }
  const ids = singleId ? [singleId] : batchIds;
  const students = await db.student.findMany({
    where: { id: { in: ids }, centerId: user.centerId },
    include: { registrations: { where: { status: "ACTIVE" } } },
  });
  if (students.length !== ids.length) throw new ApiError("فيه طالب من المحددين مش موجود في السنتر ده.", 404);
  for (const st of students) {
    if (st.status === "ARCHIVED") throw new ApiError(`الطالب «${st.name}» مؤرشف — مينفعش يسجل حضور.`);
  }

  // ───────────────────── حلّ الأهداف إلى حصص (وفتح المجدولة تلقائيًا) ─────────────────────
  const date = todayStr();
  type SlotRow = NonNullable<Awaited<ReturnType<typeof loadSlot>>>;
  async function loadSlot(id: string) {
    return db.scheduleSlot.findFirst({
      where: { id, centerId: user.centerId, isActive: true },
      include: { group: { include: { subject: true, teacher: true } } },
    });
  }
  type AdhocGroup = NonNullable<Awaited<ReturnType<typeof loadGroup>>>;
  async function loadGroup(id: string) {
    return db.group.findFirst({
      where: { id, centerId: user.centerId, isActive: true },
      include: { subject: true, teacher: true },
    });
  }
  const resolved: {
    inputId: string; sessionId: string | null; slotId: string | null; toOpen: SlotRow | null;
    /** حصة استثنائية: المجموعة ملهاش حصة مجدولة النهاردة — بتتفتح على طول بأول حضور */
    adhocGroup?: AdhocGroup; adhocStart?: string; adhocEnd?: string;
  }[] = [];

  const seenSessions = new Set<string>();
  const seenInputs = new Set<string>();

  // منطق الحصة المجدولة المشترك (slotId صريح أو مشتق من المجموعة):
  // حصة مفتوحة النهاردة → استخدمها، مقفولة/ملغاة → ارفض، مش موجودة → فتح تلقائي
  // بوابة rec_auto_open + نوافذ rec_auto_detect (المفتوحة فعلًا بتتعدي من غير فحص نافذة)
  async function resolveSlotTarget(slot: SlotRow, inputId: string) {
    if (!slot || !slot.groupId) throw new ApiError("الحصة المجدولة دي مش موجودة.", 404);
    const existing = await db.sessionInstance.findFirst({
      where: { centerId: user.centerId, date, scheduleId: slot.id },
    });
    if (existing && existing.status === "CANCELLED") {
      throw new ApiError("حصة المجموعة دي ملغاة النهاردة — افتحها من الجدول الأول.", 400);
    }
    if (existing && existing.status === "CLOSED") {
      throw new ApiError("حصة المجموعة دي مقفولة النهاردة — المدير بس يقدر يفتحها تاني.", 400);
    }
    if (!existing) {
      if (!caps.rec_auto_open.enabled) {
        throw new ApiError("الحصة لسه متفتحتش والفتح التلقائي مقفول من الإعدادات — افتحها من الكارت الأول.", 400);
      }
      const phase = slotPhase(slot.startTime, slot.endTime, windows, await cairoNowMin());
      if (phase === "EARLY") {
        const opensMin = Math.max(0, hhmm(slot.startTime) - windows.earlyMin);
        throw new ApiError(`نافذة حضور «${slot.group.name}» لسه متفتحتش — بتتاح الساعة ${formatMin12(opensMin)} (قبل البداية بـ${windows.earlyMin} دقيقة).`, 400);
      }
      // §6: عدّت النافذة (GONE) مش بمنع — المجموعة تفضل متاحة للتسجيل كل اليوم
      // (مراقبة يومية مستمرة) لحد ما الكاشير يقفلها يدويًا؛ القفل اليدوي هو اللي بيمنع (فوق).
    }
    resolved.push({ inputId, sessionId: existing?.id ?? null, slotId: slot.id, toOpen: existing ? null : slot });
  }

  for (const t of targets) {
    if (t.sessionId) {
      const sid = String(t.sessionId);
      if (seenSessions.has(sid)) continue;
      const s = await db.sessionInstance.findFirst({
        where: { id: sid, centerId: user.centerId },
        include: { group: { include: { subject: true, teacher: true } } },
      });
      if (!s) throw new ApiError("الحصة دي مش موجودة.", 404);
      if (s.status === "CANCELLED") throw new ApiError("الحصة دي ملغاة.", 400);
      if (s.status === "CLOSED") throw new ApiError("الحصة دي مقفولة — المدير بس يقدر يفتحها تاني من الجدول.", 400);
      if (s.studentSource === "OPEN" || !s.groupId) {
        throw new ApiError("الحصة دي حضور مفتوح — مفيش كشف استقبال عليها.", 400);
      }
      seenSessions.add(sid);
      resolved.push({ inputId: sid, sessionId: sid, slotId: null, toOpen: null });
    } else if (t.scheduleSlotId) {
      const inputId = String(t.scheduleSlotId);
      if (seenInputs.has(inputId)) continue;
      seenInputs.add(inputId);
      await resolveSlotTarget((await loadSlot(inputId)) as SlotRow, inputId);
    } else if (t.groupId) {
      // تسجيل بالمجموعة مباشرة — من غير ما الكاشير يفتح/يدور على حصة:
      // فيه حصة مجدولة النهاردة؟ نفس منطق scheduleSlotId بالظبط.
      // ملهاش حصة النهاردة؟ حصة استثنائية بتتفتح على طول (نفس اليوم، بدون جدول).
      const gid = String(t.groupId);
      const inputId = `g:${gid}`;
      if (seenInputs.has(inputId)) continue;
      seenInputs.add(inputId);
      const g = await loadGroup(gid);
      if (!g) throw new ApiError("المجموعة دي مش موجودة أو مش مفعّلة.", 404);
      const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
      const slot = await db.scheduleSlot.findFirst({
        where: { groupId: gid, centerId: user.centerId, isActive: true, dayOfWeek: dow },
        orderBy: { startTime: "asc" },
        include: { group: { include: { subject: true, teacher: true } } },
      });
      if (!slot) {
        const startMin = await cairoNowMin();
        const endMin = Math.min(startMin + 90, 23 * 60 + 59);
        resolved.push({
          inputId, sessionId: null, slotId: null, toOpen: null,
          adhocGroup: g, adhocStart: minToHHMM(startMin), adhocEnd: minToHHMM(endMin),
        });
      } else {
        await resolveSlotTarget(slot, inputId);
      }
    } else {
      throw new ApiError("هدف حضور غير صالح.", 400);
    }
  }
  if (resolved.length === 0) throw new ApiError("حدد حصة واحدة على الأقل.", 400);

  // ── الدفع المدموج: حضور + دفعة في عملية واحدة (محفظة C تقتط بالرصيد والباقي كاش) ──
  // قبل فحوص التعارض — فشل سريع بدل شغل تعارض لدفع هيترفض أصلًا
  let payPi = 0;
  let walletWanted = 0;
  let surplusTo: "WALLET" | "CHANGE" = "WALLET";
  if (body.pay != null) {
    if (!hasPermission(user, "RECORD_PAYMENT")) {
      throw new ApiError("تسجيل الدفعات محتاج صلاحية «تسجيل الدفعات» — كلّم المدير.", 403);
    }
    await requireModule(user.centerId, "finance", user);
    const egp = Number(body.pay.amount);
    if (!Number.isFinite(egp) || egp <= 0) throw new ApiError("اكتب مبلغ الدفعة صح — أرقام أكبر من صفر بس.", 400);
    if (egp > 100000) throw new ApiError("المبلغ ده كبير بشكل غير منطقي — راجعه تاني.", 400);
    payPi = toPiastres(egp);
    // القص الذكي: محفظة أكبر من المبلغ بتتقص على المبلغ — مفيش أسئلة ولا رفض
    walletWanted = Math.max(0, Math.min(toPiastres(Number(body.pay.wallet ?? 0) || 0), payPi));
    // «الباقي يروح فين» — محفظة الطالب (الافتراضي) أو رد كاش فكّّ للولي
    surplusTo = body.pay.surplusTo === "CHANGE" ? "CHANGE" : "WALLET";
    if (ids.length !== 1 || resolved.length !== 1) {
      throw new ApiError("الدفعة المدموجة لطالب واحد في حصة واحدة — سجّل الحضور من غير دفعة للأكتر.", 400);
    }
  }

  // فحص تعارض القاعة/المدرس للحصص اللي هتتفتح (المجدولة والاستثنائية) — بره الترانزاكشن
  // عشان التعارض مش حاجة تتقامد جوه معاملة، والقيد الفريد هو حصن السباق الأخير
  for (const r of resolved) {
    if (r.toOpen) {
      await assertNoSessionConflicts({
        centerId: user.centerId, date,
        startTime: r.toOpen.startTime, endTime: r.toOpen.endTime,
        room: r.toOpen.room, teacherId: r.toOpen.group.teacherId,
      });
    } else if (r.adhocGroup) {
      // الحصة الاستثنائية موجودة بالفعل (بتتعاد) → من غير فحص تعارض — زي مسار
      // الحصص المجدولة بالظبط: الحصة المفتوحة بتتعدي من غير بوابات
      const existingAdhoc = await db.sessionInstance.findFirst({
        where: { centerId: user.centerId, date, groupId: r.adhocGroup.id, scheduleId: null, status: "OPEN" },
      });
      if (existingAdhoc) continue;
      await assertNoSessionConflicts({
        centerId: user.centerId, date,
        startTime: r.adhocStart!, endTime: r.adhocEnd!,
        room: r.adhocGroup.room, teacherId: r.adhocGroup.teacherId,
      });
    }
  }

  const needsOpen = resolved.some((r) => r.toOpen || r.adhocGroup);
  if (needsOpen && !(await hasPermission(user, "START_SESSION"))) {
    throw new ApiError("الحصة لسه متفتحتش وانت مش عندك صلاحية فتح الحصص — كلّم المدير.", 403);
  }

  // ───────────────────────────── المعاملة الذرّية ─────────────────────────────
  type TargetResult = {
    inputId: string; sessionId: string; groupId: string; subject: string;
    studentId: string; studentName: string;
    attendanceId: string; status: string; charged: number; alreadyAttended: boolean; corrected: boolean;
  };
  const results: TargetResult[] = [];
  const autoOpened: { sessionId: string; groupName: string; subject: string; adhoc?: boolean }[] = [];
  const auditQueue: AuditEntry[] = [];
  const eventQueue: EventEntry[] = [];
  const notifyQueue: { studentId: string; status: string; subject: string }[] = [];
  const teacherAutoQueue: { sessionId: string; teacher: Parameters<typeof autoTeacherAttendance>[0]["teacher"] }[] = [];
  const enrolledList: { studentId: string; groupId: string; groupName: string }[] = [];
  const firstAttendanceSet = new Set<string>();

  /** ناتج الدفعة المدموجة — المبالغ بالبياستر (سالبة مش هتحصل هنا: دفع دايمًا موجب) */
  type PayOutcome = {
    amount: number; walletUsed: number; cash: number;
    /** الكاش اللي بيرد للولي فكًّا (surplusTo=CHANGE فقط — بدون تسجيل) */
    change: number;
    /** المستحق الفعلي: تحميل النهاردة + أي دين قديم — اللي فوقه change */
    needed: number;
    receipt: { id: string; number: string } | null;
    balanceAfter: number | null; replay: boolean;
    /** §2 تحصيل تلقائي مع الحضور (AUTO_CASH/WALLET) — بضغطة واحدة بدون دايلوج */
    auto?: boolean;
  };
  let payResult: PayOutcome | null = null;
  // §2 إشعار التحصيل التلقائي — بيتجهز جوه الترانزاكشن وبينطلع بعدها (fire-safe)
  let autoPayNotif: { studentId: string; title: string; body: string; tag: string } | null = null;

  // سباق ترقيم الإيصالات على Postgres (max+1 بين طلبات متزامنة على @@unique([centerId, seq]))
  // → إعادة المعاملة كاملة: الحضور idempotent (idemKey/@@unique) والدفعة بمفتاحها المشتق
  // بترجع بالأصل — مفيش تسجيل مزدوج حتى بعد retry (نفس نمط POST /api/payments).
  for (let txAttempt = 1; ; txAttempt++) {
    results.length = 0; autoOpened.length = 0; auditQueue.length = 0; eventQueue.length = 0;
    notifyQueue.length = 0; teacherAutoQueue.length = 0; enrolledList.length = 0;
    firstAttendanceSet.clear(); payResult = null;
  try {
    await db.$transaction(async (tx) => {
      // الحصص بتتحل وتتفتح مرة واحدة — وكل الطلاب بيتحضروا على نفس الحصص
      const sessionCache = new Map<string, { sessionId: string; sessionRow: NonNullable<Awaited<ReturnType<typeof loadSessionTx>>> }>();
      async function loadSessionTx(id: string) {
        return tx.sessionInstance.findFirst({ where: { id, centerId: user.centerId }, include: { group: { include: { subject: true } } } });
      }

      for (const r of resolved) {
        let sessionId = r.sessionId;
        let sessionRow = sessionId ? await loadSessionTx(sessionId) : null;
        if (!sessionRow && r.toOpen) {
          const slot = r.toOpen;
          // آخر فحص سباق جوه الترانزاكشن — والقيد @@unique([date, scheduleId]) حصن أخير.
          // فحص التعارض اتعمل بره الترانزاكشن (استدعاء db العام جوه المعاملة = انسداد موثق P2028).
          const dupe = await tx.sessionInstance.findFirst({ where: { centerId: user.centerId, date, scheduleId: slot.id } });
          if (dupe) {
            if (dupe.status !== "OPEN") throw new ApiError("حصة المجموعة دي مش مفتوحة النهاردة.", 400);
            sessionId = dupe.id;
            // بنفس شكل loadSessionTx (مع include المجموعة) عشان النوع يتطابق
            sessionRow = await loadSessionTx(dupe.id);
          } else {
            let created;
            try {
              created = await tx.sessionInstance.create({
                data: {
                  centerId: user.centerId, groupId: slot.groupId, date, scheduleId: slot.id,
                  startTime: slot.startTime, endTime: slot.endTime, room: slot.room,
                  price: slot.group.sessionPrice, teacherPercent: slot.group.teacherPercent,
                  studentSource: "ROSTER", status: "OPEN", openedBy: user.id,
                },
              });
            } catch {
              // سباق موظفين فتحوا نفس الحصة المجدولة — القيد @@unique([date, scheduleId])
              // قبض التكرار → استخدم الحصة الفائزة فورًا (بدون ازدواج)
              const winner = await tx.sessionInstance.findFirst({ where: { centerId: user.centerId, date, scheduleId: slot.id } });
              if (!winner || winner.status !== "OPEN") throw new ApiError("تعذر فتح الحصة — جرب تاني.", 500);
              created = winner;
            }
            sessionId = created.id;
            sessionRow = await loadSessionTx(created.id);
            autoOpened.push({ sessionId: created.id, groupName: slot.group.name, subject: slot.group.subject.name });
            auditQueue.push({
              user, action: AUDIT.SESSION_OPENED, entity: "SESSION", entityId: created.id,
              after: { group: slot.group.name, date, startTime: slot.startTime, autoOpened: true },
              reason: "فتح تلقائي — أول حضور في حصة مجدولة",
            });
            teacherAutoQueue.push({ sessionId: created.id, teacher: slot.group.teacher });
          }
        }
        if (!sessionRow && r.adhocGroup) {
          // حصة استثنائية — مجموعة من غير حصة مجدولة النهاردة: بتتفتح على طول.
          // إعادة استخدام حصة استثنائية مفتوحة لنفس المجموعة (scheduleId=null مش
          // متغطي بقيد فريد — فحص صريح بدل ازدواج).
          const g = r.adhocGroup;
          const dupe = await tx.sessionInstance.findFirst({
            where: { centerId: user.centerId, date, groupId: g.id, scheduleId: null, status: "OPEN" },
          });
          let created = dupe;
          if (!created) {
            created = await tx.sessionInstance.create({
              data: {
                centerId: user.centerId, groupId: g.id, date, scheduleId: null,
                startTime: r.adhocStart!, endTime: r.adhocEnd!, room: g.room,
                price: g.sessionPrice, teacherPercent: g.teacherPercent,
                studentSource: "ROSTER", status: "OPEN", openedBy: user.id,
              },
            });
            autoOpened.push({ sessionId: created.id, groupName: g.name, subject: g.subject.name, adhoc: true });
            auditQueue.push({
              user, action: AUDIT.SESSION_OPENED, entity: "SESSION", entityId: created.id,
              after: { group: g.name, date, startTime: r.adhocStart, autoOpened: true, adhoc: true },
              reason: "حصة استثنائية — أول حضور لمجموعة ملهاش حصة مجدولة النهاردة",
            });
            teacherAutoQueue.push({ sessionId: created.id, teacher: g.teacher });
          }
          sessionId = created.id;
          sessionRow = await loadSessionTx(created.id);
        }
        if (!sessionId || !sessionRow) throw new ApiError("تعذر تجهيز الحصة — جرب تاني.", 500);
        sessionCache.set(r.inputId, { sessionId, sessionRow });
        const groupId = sessionRow.groupId!;
        const subjectName = sessionRow.group?.subject.name ?? "حصة";

        for (const st of students) {
          // ② التسجيل في المجموعة / الزائر الدائم — جوه نفس الترانزاكشن
          let registration = st.registrations.find((x) => x.groupId === groupId) ?? null;
          if (!registration && needsEnroll) {
            // قيد الصف (مراجعة 28/12 13:45-٢): التسجيل الدائم في مجموعة صف تاني مرفوض سيرفريًا —
            // الاستقبال يستخدم قايمة مجموعات صف الطالب (شاشة تسجيل الحضور) بدل المرحلة الغلط.
            if (st.gradeId && sessionRow.group && sessionRow.group.gradeId !== st.gradeId) {
              const gGrade = await tx.grade.findUnique({ where: { id: sessionRow.group.gradeId }, select: { name: true } });
              const sGrade = await tx.grade.findUnique({ where: { id: st.gradeId }, select: { name: true } });
              throw new ApiError(
                `«${st.name}» في «${sGrade?.name ?? "صفه"}» ومجموعة «${sessionRow.group.name}» بتاعة «${gGrade?.name ?? "صف تاني"}» — ممنوع التسجيل الدائم في مجموعة صف تاني.`,
                422,
              );
            }
            try {
              registration = await tx.studentGroup.create({
                data: { studentId: st.id, groupId, registeredBy: user.id },
              });
              enrolledList.push({ studentId: st.id, groupId, groupName: sessionRow.group?.name ?? "" });
              auditQueue.push({
                user, action: AUDIT.STUDENT_REGISTERED, entity: "STUDENT", entityId: st.id,
                after: { group: sessionRow.group?.name ?? "", subject: subjectName, source: walkinMode === "PERMANENT" ? "reception-walkin" : "reception" },
              });
            } catch {
              // سباق موظفين سجّلوه في نفس اللحظة → القيد الفريد قبضه — استخدم التسجيل الفعلي
              registration = await tx.studentGroup.findUnique({
                where: { studentId_groupId: { studentId: st.id, groupId } },
              });
              if (!registration) throw new ApiError("تعذر تسجيل الطالب في المجموعة — جرب تاني.", 500);
            }
          }

          // ③ الحضور: idemKey مشتق (طالب/هدف) → قيد فريد → إنشاء/تصحيح + عدالة الفلوس
          const walkinOnce = walkinMode === "ONCE";
          if (!registration && !walkinOnce) {
            throw new ApiError(
              `«${st.name}» مش مسجل في مجموعة «${sessionRow.group?.name ?? ""}»` +
              (caps.rec_walkin.enabled ? " — استخدم «حضور زائر» أو «إضافة للمجموعة»." : " — سجّله في المجموعة الأول."),
              409,
            );
          }
          const price = walkinOnce
            ? sessionRow.price
            : effectivePrice(registration?.priceOverride ?? null, null, sessionRow.price);
          const freeStatus = FREE_STATUSES.has(status) || (walkinOnce && !walkinCharge);
          const targetIdem = idemKey ? `${idemKey}:${st.id}:${r.inputId}` : null;

          if (targetIdem) {
            const byKey = await tx.attendance.findUnique({ where: { idemKey: targetIdem } });
            if (byKey && byKey.centerId === user.centerId) {
              results.push({
                inputId: r.inputId, sessionId, groupId, subject: subjectName,
                studentId: st.id, studentName: st.name,
                attendanceId: byKey.id, status: byKey.status, charged: byKey.charged ?? 0,
                alreadyAttended: true, corrected: false,
              });
              continue;
            }
          }

          let att = await tx.attendance.findUnique({
            where: { sessionId_studentId: { sessionId, studentId: st.id } },
          });

          if (att && att.status === status) {
            results.push({
              inputId: r.inputId, sessionId, groupId, subject: subjectName,
              studentId: st.id, studentName: st.name,
              attendanceId: att.id, status: att.status, charged: att.charged ?? 0,
              alreadyAttended: true, corrected: false,
            });
            continue;
          }

          if (att) {
            // ===== تصحيح حالة موجود — عدالة الفلوس زي PATCH mark بالظبط =====
            const wasCharged = att.charged ?? 0;
            let newCharged = wasCharged;
            let reversal = 0;
            let recharge = 0;
            if (freeStatus && wasCharged > 0) {
              newCharged = 0;
              reversal = wasCharged;
            } else if (!freeStatus && wasCharged === 0 && FREE_STATUSES.has(att.status)) {
              const exemption = await activeExemptionFor(tx, {
                centerId: user.centerId, studentId: st.id,
                groupId, subjectId: sessionRow.group?.subjectId ?? null, date: sessionRow.date,
              });
              const newPrice = applyExemption(price, exemption);
              if (newPrice > 0) {
                newCharged = newPrice;
                recharge = newPrice;
              }
            }
            const updated = await tx.attendance.update({ where: { id: att.id }, data: { status, charged: newCharged } });
            if (reversal > 0) {
              await tx.studentTransaction.create({
                data: {
                  centerId: user.centerId, studentId: st.id, sessionId,
                  type: "CHARGE", amount: reversal,
                  reason: `إلغاء تحميل حصة (${subjectName}) — تغيير الحالة إلى ${STATUS_LABEL_AR[status]}`,
                  createdBy: user.id,
                },
              });
            }
            if (recharge > 0) {
              await tx.studentTransaction.create({
                data: {
                  centerId: user.centerId, studentId: st.id, sessionId,
                  type: "CHARGE", amount: -recharge,
                  reason: chargeReasonWithExemption(`حصة ${subjectName} (بعد تصحيح الحضور)`, null),
                  createdBy: user.id,
                },
              });
            }
            results.push({
              inputId: r.inputId, sessionId, groupId, subject: subjectName,
              studentId: st.id, studentName: st.name,
              attendanceId: updated.id, status, charged: newCharged,
              alreadyAttended: false, corrected: true,
            });
            auditQueue.push({
              user, action: AUDIT.ATTENDANCE_UPDATED, entity: "ATTENDANCE", entityId: att.id,
              before: { status: att.status, charged: wasCharged },
              after: { status, charged: newCharged },
              reason: `تصحيح من شاشة الاستقبال — ${st.name} / ${subjectName}`,
            });
            continue;
          }

          // ===== إنشاء جديد + أول حضور فعلًا للحصة =====
          const exemption = freeStatus ? null : await activeExemptionFor(tx, {
            centerId: user.centerId, studentId: st.id,
            groupId, subjectId: sessionRow.group?.subjectId ?? null, date: sessionRow.date,
          });
          const charge = freeStatus ? 0 : applyExemption(price, exemption);
          let created;
          try {
            created = await tx.attendance.create({
              data: {
                centerId: user.centerId, sessionId, studentId: st.id,
                status, charged: charge, recordedBy: user.id, idemKey: targetIdem, method: attMethod,
              },
            });
          } catch {
            // سباق موظفين/دبل-كليك — القيد الفريد قبض التكرار: رجّع الحالة المحفوظة فعليًا
            const winner = await tx.attendance.findUnique({
              where: { sessionId_studentId: { sessionId, studentId: st.id } },
            });
            if (!winner) throw new ApiError("تعذر تسجيل الحضور — جرب تاني.", 500);
            results.push({
              inputId: r.inputId, sessionId, groupId, subject: subjectName,
              studentId: st.id, studentName: st.name,
              attendanceId: winner.id, status: winner.status, charged: winner.charged ?? 0,
              alreadyAttended: true, corrected: false,
            });
            continue;
          }
          if (charge > 0) {
            await tx.studentTransaction.create({
              data: {
                centerId: user.centerId, studentId: st.id, sessionId,
                type: "CHARGE", amount: -charge,
                reason: chargeReasonWithExemption(`حصة ${subjectName}${walkinOnce ? " (زائر)" : ""}`, exemption),
                createdBy: user.id,
              },
            });
          }
          if (!firstAttendanceSet.has(sessionId) && !sessionRow.firstAttendanceAt) {
            await tx.sessionInstance.update({ where: { id: sessionId }, data: { firstAttendanceAt: new Date() } });
            firstAttendanceSet.add(sessionId);
          }
          results.push({
            inputId: r.inputId, sessionId, groupId, subject: subjectName,
            studentId: st.id, studentName: st.name,
            attendanceId: created.id, status, charged: charge,
            alreadyAttended: false, corrected: false,
          });
          eventQueue.push({
            centerId: user.centerId, personType: "STUDENT",
            method: unifiedMethodFromTableMethod(attMethod), status,
            studentId: st.id, displayName: st.name, role: "STUDENT",
            sessionId, metadata: { charged: charge, source: walkinOnce ? "reception-walkin" : "reception" },
          });
          auditQueue.push({
            user, action: AUDIT.ATTENDANCE_RECORDED, entity: "ATTENDANCE", entityId: created.id,
            after: { student: st.name, session: subjectName, status, charged: charge, source: walkinOnce ? "reception-walkin" : "reception" },
          });
          notifyQueue.push({ studentId: st.id, status, subject: subjectName });
        }
      }

      // ── ④ الدفع المدموج (طالب واحد × هدف واحد): نفس المعاملة = عملية واحدة فعلًا ──
      // المحفظة الأول بالرصيد المتاح (قص ذكي — مفيش رفض «الرصيد مش كفاية»)، والباقي
      // كاش بإيصال تسلسلي. مفيش سؤال «الباقي يرجع المحفظة ولا لأ» — اللي دفع محفظة
      // خلص. نمط المحفظة الموثق (attendance/mark): PAYMENT(+W) + ADJUSTMENT(−W)
      // والصافي على الرصيد = الكاش بس.
      if (payPi > 0) {
        const st = students[0];
        const firstTarget = sessionCache.get(resolved[0].inputId);
        if (!firstTarget) throw new ApiError("تعذر تجهيز الدفعة — جرب تاني.", 500);
        const paySubject = firstTarget.sessionRow.group?.subject.name ?? "حصة";
        const payIdem = idemKey
          ? `${idemKey}:${st.id}:pay`
          : `recpay-${date}-${st.id}-${resolved[0].inputId}-${payPi}`;
        const replay = await tx.studentTransaction.findFirst({
          where: { idemKey: { in: [payIdem, `${payIdem}:w`] }, centerId: user.centerId },
          include: { receipt: { select: { id: true, number: true } } },
        });
        if (replay) {
          payResult = { amount: payPi, walletUsed: 0, cash: 0, change: 0, needed: 0, receipt: replay.receipt, balanceAfter: null, replay: true };
        } else {
          const agg = await tx.studentTransaction.aggregate({ where: { studentId: st.id }, _sum: { amount: true } });
          const before = agg._sum.amount ?? 0;
          // الرصيد المتاح للمحفظة: لو تحميل الحصة اتكتب في نفس المعاملة (حضور جديد مش
          // تصحيح) بنرجّعه مؤقتًا قبل ما الدفع يخصم منه — نفس معادلة attendance/mark
          // الموثقة (available = agg + charge) عشان الطالب اللي هيصفر النهاردة مايتحرمش
          // من محفظته بسبب ترتيب القيود.
          const firstResult = results.find((x) => x.studentId === st.id) ?? results[0];
          const chargeNow = firstResult && !firstResult.alreadyAttended && !firstResult.corrected ? firstResult.charged : 0;
          const available = Math.max(before + chargeNow, 0);
          const walletUsed = Math.min(walletWanted, available, payPi);
          // ── «الباقي يروح فين» ──
          // المستحق (needed) = تحميل النهاردة + تسديد أي دين قديم (رصيد سالب قبل تحميل النهاردة).
          // WALLET (الافتراضي): كل الكاش بيتسجل والزيادة credit محفظة.
          // CHANGE: بيتسجل اللي يغطي المستحق بس (بعد المحفظة)، والزيادة بترد للولي نقدًا بدون تسجيل.
          const preCharge = before + chargeNow; // رصيد الطالب قبل تحميل حصة النهاردة
          const debt = Math.max(0, -preCharge);
          const needed = chargeNow + debt;
          const cashWanted = payPi - walletUsed;
          const cash = surplusTo === "CHANGE"
            ? Math.min(cashWanted, Math.max(0, needed - walletUsed))
            : cashWanted;
          const change = cashWanted - cash;
          let walletTxnId: string | null = null;
          if (walletUsed > 0) {
            const wTxn = await tx.studentTransaction.create({
              data: {
                centerId: user.centerId, studentId: st.id, sessionId: firstTarget.sessionId,
                type: "PAYMENT", amount: walletUsed, method: "WALLET",
                reason: `سداد من محفظة C — حصة ${paySubject}`, createdBy: user.id,
                idemKey: `${payIdem}:w`,
              },
            });
            walletTxnId = wTxn.id;
            await tx.studentTransaction.create({
              data: {
                centerId: user.centerId, studentId: st.id, sessionId: null,
                type: "ADJUSTMENT", amount: -walletUsed, method: "WALLET",
                reason: `خصم من محفظة C (رصيد سابق) — حصة ${paySubject}`, createdBy: user.id,
              },
            });
          }
          let receipt: { id: string; number: string } | null = null;
          if (cash > 0) {
            const cashTxn = await tx.studentTransaction.create({
              data: {
                centerId: user.centerId, studentId: st.id, sessionId: firstTarget.sessionId,
                type: "PAYMENT", amount: cash, method: "CASH",
                reason: `دفعة كاش مع الحضور — حصة ${paySubject}`, createdBy: user.id,
                idemKey: payIdem,
              },
            });
            // إيصال تسلسلي — سباق الترقيم بيعادله retry المعاملة كاملة فوق
            const last = await tx.receipt.findFirst({ where: { centerId: user.centerId }, orderBy: { seq: "desc" }, select: { seq: true } });
            const seq = (last?.seq ?? 0) + 1;
            const rcr = await tx.receipt.create({
              data: {
                centerId: user.centerId, seq, number: `RC-${String(seq).padStart(6, "0")}`,
                txnId: cashTxn.id, studentId: st.id, amount: cash, method: "CASH",
                balanceBefore: before, balanceAfter: before + cash,
                sessionId: firstTarget.sessionId, issuedBy: user.id, issuedByName: user.name,
                date: todayStr(),
              },
            });
            receipt = { id: rcr.id, number: rcr.number };
            auditQueue.push({
              user, action: AUDIT.PAYMENT_RECORDED, entity: "STUDENT_TRANSACTION", entityId: cashTxn.id,
              after: { student: st.name, type: "PAYMENT", amount: cash, method: "CASH", receipt: rcr.number, combinedWithAttendance: true },
            });
          }
          if (walletTxnId) {
            auditQueue.push({
              user, action: AUDIT.PAYMENT_RECORDED, entity: "STUDENT_TRANSACTION", entityId: walletTxnId,
              after: { student: st.name, type: "PAYMENT", amount: walletUsed, method: "WALLET", combinedWithAttendance: true },
            });
          }
          payResult = { amount: payPi, walletUsed, cash, change, needed, receipt, balanceAfter: before + cash, replay: false };
        }
      }

      // ── ⑥ §2 التحصيل النقدي التلقائي / سداد المحفظة مع الحضور (ضغطة واحدة) ──
      // AUTO_CASH: حضور = أجرة الحصة اتسجلت مدفوعة نقدًا فورًا — من غير دايلوج ولا تأكيد.
      // WALLET: سداد من محفظة C — بيتطلب رصيد كافي (واجهة الكاشير بتوري أخضر/أحمر قبلها).
      // الاتنين بس لطالب واحد × هدف واحد، لحضور جديد (مش تصحيح ولا تكرار)، وممنوع مع pay مدموج.
      if ((payMode === "AUTO_CASH" || payMode === "WALLET") && students.length === 1 && resolved.length === 1) {
        const st = students[0];
        const fresh = results.find((x) => x.studentId === st.id && !x.alreadyAttended && !x.corrected);
        const firstTarget = sessionCache.get(resolved[0].inputId);
        const chargeNow = fresh?.charged ?? 0;
        if (firstTarget && chargeNow > 0) {
          const sessionIdPay = firstTarget.sessionId;
          const paySubject = firstTarget.sessionRow.group?.subject.name ?? "حصة";
          const modeIdem = idemKey
            ? `${idemKey}:${st.id}:${payMode === "AUTO_CASH" ? "ac" : "wp"}`
            : `${payMode === "AUTO_CASH" ? "ac" : "wp"}-${date}-${st.id}-${sessionIdPay}-${chargeNow}`;
          const replayAuto = await tx.studentTransaction.findFirst({
            where: { idemKey: modeIdem, centerId: user.centerId },
            include: { receipt: { select: { id: true, number: true } } },
          });
          if (replayAuto) {
            const aggR = await tx.studentTransaction.aggregate({ where: { studentId: st.id }, _sum: { amount: true } });
            payResult = { amount: chargeNow, walletUsed: payMode === "WALLET" ? chargeNow : 0, cash: payMode === "AUTO_CASH" ? chargeNow : 0, change: 0, needed: chargeNow, receipt: replayAuto.receipt, balanceAfter: aggR._sum.amount ?? null, replay: true, auto: true };
          } else {
            const aggA = await tx.studentTransaction.aggregate({ where: { studentId: st.id }, _sum: { amount: true } });
            const afterCharge = aggA._sum.amount ?? 0; // الرصيد بعد كتابة تحميل الحصة
            if (payMode === "AUTO_CASH") {
              const cashTxn = await tx.studentTransaction.create({
                data: {
                  centerId: user.centerId, studentId: st.id, sessionId: sessionIdPay,
                  type: "PAYMENT", amount: chargeNow, method: "CASH",
                  reason: `تحصيل نقدي تلقائي مع الحضور — حصة ${paySubject}`, createdBy: user.id,
                  idemKey: modeIdem,
                },
                select: { id: true },
              });
              const last = await tx.receipt.findFirst({ where: { centerId: user.centerId }, orderBy: { seq: "desc" }, select: { seq: true } });
              const seq = (last?.seq ?? 0) + 1;
              const rcr = await tx.receipt.create({
                data: {
                  centerId: user.centerId, seq, number: `RC-${String(seq).padStart(6, "0")}`,
                  txnId: cashTxn.id, studentId: st.id, amount: chargeNow, method: "CASH",
                  balanceBefore: afterCharge, balanceAfter: afterCharge,
                  sessionId: sessionIdPay, issuedBy: user.id, issuedByName: user.name,
                  date: todayStr(),
                },
              });
              auditQueue.push({
                user, action: AUDIT.PAYMENT_RECORDED, entity: "STUDENT_TRANSACTION", entityId: cashTxn.id,
                after: { student: st.name, type: "PAYMENT", amount: chargeNow, method: "CASH", receipt: rcr.number, autoCashWithAttendance: true },
              });
              payResult = { amount: chargeNow, walletUsed: 0, cash: chargeNow, change: 0, needed: chargeNow, receipt: { id: rcr.id, number: rcr.number }, balanceAfter: afterCharge, replay: false, auto: true };
              autoPayNotif = { studentId: st.id, title: "تم دفع أجرة الحصة", body: `اتحصلت ${toEGP(chargeNow)} ج نقدًا مع حضورك — حصة ${paySubject}.`, tag: `ac-${cashTxn.id}` };
            } else {
              // WALLET — لازم رصيد كافي بعد التحميل (الواجهة بتوري الأخضر/الأحمر قبل التأكيد)
              if (afterCharge < 0) {
                throw new ApiError(`رصيد المحفظة مش كافي لسداد الحصة — المتاح ${toEGP(Math.max(afterCharge + chargeNow, 0))} ج قبل تحميل الحصة (${toEGP(chargeNow)} ج). ودي استثناء — سجّل حضور عادي وسدد كاش، أو اشحن المحفظة الأول.`, 422);
              }
              const wTxn = await tx.studentTransaction.create({
                data: {
                  centerId: user.centerId, studentId: st.id, sessionId: sessionIdPay,
                  type: "PAYMENT", amount: chargeNow, method: "WALLET",
                  reason: `سداد أجرة الحصة من محفظة C — ${paySubject}`, createdBy: user.id,
                  idemKey: modeIdem,
                },
                select: { id: true },
              });
              await tx.studentTransaction.create({
                data: {
                  centerId: user.centerId, studentId: st.id, sessionId: null,
                  type: "ADJUSTMENT", amount: -chargeNow, method: "WALLET",
                  reason: `خصم أجرة الحصة من محفظة C — ${paySubject}`, createdBy: user.id,
                },
              });
              auditQueue.push({
                user, action: AUDIT.PAYMENT_RECORDED, entity: "STUDENT_TRANSACTION", entityId: wTxn.id,
                after: { student: st.name, type: "PAYMENT", amount: chargeNow, method: "WALLET", walletWithAttendance: true },
              });
              payResult = { amount: chargeNow, walletUsed: chargeNow, cash: 0, change: 0, needed: chargeNow, receipt: null, balanceAfter: afterCharge - chargeNow, replay: false, auto: true };
              autoPayNotif = { studentId: st.id, title: "سداد من المحفظة", body: `اتخصم ${toEGP(chargeNow)} ج من محفظتك لأجرة حصة ${paySubject} — رصيدك بقى ${toEGP(afterCharge - chargeNow).toLocaleString("en-EG")} ج.`, tag: `wp-${wTxn.id}` };
            }
          }
        }
      }
    }, { timeout: 20000, maxWait: 10000 });
    break; // نجحت المعاملة — خروج من حلقة المحاولات
  } catch (e) {
    const isP2002 = typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
    if (isP2002 && txAttempt < 3) continue; // سباق قيد (ترقيم إيصال غالبًا) — إعادة المعاملة كاملة
    // سباق على مستوى القيد خارج نقاط القبض (نادر بعد المحاولات) → جرب نحسمه كتكرار وديع
    if (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002") {
      const first = resolved[0];
      const sid = first.sessionId ?? (sessionHint(first.inputId));
      if (sid) {
        const winner = await db.attendance.findUnique({
          where: { sessionId_studentId: { sessionId: sid, studentId: students[0].id } },
        });
        if (winner) {
          return ok({
            results: [{
              inputId: first.inputId, sessionId: sid, groupId: "", subject: "",
              studentId: students[0].id, studentName: students[0].name,
              attendanceId: winner.id, status: winner.status, charged: winner.charged ?? 0,
              alreadyAttended: true, corrected: false,
            }],
            autoOpened: [], enrolled: [], firstAttendanceAt: null,
          });
        }
      }
    }
    throw e;
  } // نهاية catch
  } // نهاية حلقة محاولات المعاملة (txAttempt)

  function sessionHint(inputId: string): string | null {
    const r = resolved.find((x) => x.inputId === inputId);
    return r?.sessionId ?? null;
  }

  // ─────────────── ما بعد الترانزاكشن: أحداث + تدقيق + إشعارات (fire-safe) ───────────────
  for (const ev of eventQueue) await recordAttendanceEvent(ev).catch(() => {});
  for (const a of auditQueue) await logAudit(a);
  for (const t of teacherAutoQueue) {
    await autoTeacherAttendance({
      centerId: user.centerId, sessionId: t.sessionId,
      teacher: t.teacher, openerName: user.name,
    }).catch(() => {});
  }
  if (notifyQueue.length > 0) {
    void notifyStudentsAttendance(
      user.centerId,
      [...new Set(notifyQueue.map((n) => n.studentId))],
      "تحديث حالة الحضور",
      `حصتك — ${[...new Set(notifyQueue.map((n) => STATUS_LABEL_AR[n.status] ?? n.status))].join(" / ")}.`,
    ).catch(() => {});
  }
  if (autoPayNotif) {
    // إشعار التحصيل التلقائي — best-effort زي كل إشعارات الفلوس
    void (async () => {
      try {
        await db.studentNotification.create({
          data: { centerId: user.centerId, studentId: autoPayNotif.studentId, type: "PAYMENT", title: autoPayNotif.title, body: autoPayNotif.body },
        });
        void sendPushToStudents(user.centerId, [autoPayNotif.studentId], { title: autoPayNotif.title, body: autoPayNotif.body, url: "/portal", tag: autoPayNotif.tag }).catch(() => {});
      } catch { /* الإشعار ممنوع يأثر على العملية */ }
    })();
  }

  const firstAttSessionId = [...firstAttendanceSet][0];
  const firstAtt = firstAttSessionId
    ? (await db.sessionInstance.findUnique({ where: { id: firstAttSessionId }, select: { firstAttendanceAt: true } }))?.firstAttendanceAt?.toISOString() ?? null
    : null;

  return ok({
    results,
    autoOpened: autoOpened.length > 0 ? autoOpened : undefined,
    enrolled: enrolledList.length > 0 ? enrolledList : undefined,
    walkin: walkinMode ? { mode: walkinMode, charged: walkinCharge } : undefined,
    firstAttendanceAt: firstAtt ?? undefined,
    pay: payResult ?? undefined,
    student: students.length === 1 ? { id: students[0].id, name: students[0].name, code: students[0].code } : undefined,
    batch: batchIds.length > 0 ? { total: students.length, marked: results.filter((r) => !r.alreadyAttended && !r.corrected).length } : undefined,
  });
});

/** دقايق الآن بتوقيت القاهرة */
async function cairoNowMin(): Promise<number> {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const [h, m] = f.format(new Date()).split(":").map(Number);
  return h * 60 + m;
}
/** دقايق من منتصف الليل → "HH:MM" (لحصة استثنائية بتتفتح لحظة التسجيل) */
function minToHHMM(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
function hhmm(t: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t ?? "").trim());
  if (!m) return NaN;
  return Number(m[1]) * 60 + Number(m[2]);
}
/** دقايق من منتصف الليل → صيغة 12 ساعة عربية */
function formatMin12(min: number): string {
  const h24 = Math.floor(min / 60) % 24, m = min % 60;
  const period = h24 < 12 ? "ص" : "م";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}
