import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, rateLimit, canRegisterStudents } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { extractStudentQrToken, cairoDateStr, normalizeDigits } from "@/lib/normalize";
import { studentBalance, effectivePrice, amountDueToday } from "@/lib/finance";
import { hasCapability } from "@/lib/center-capabilities";
import { logAudit, AUDIT } from "@/lib/audit";
import { assertNoSessionConflicts, autoTeacherAttendance } from "@/lib/sessions-core";

export const dynamic = "force-dynamic";

type ScanBody = { query?: string; sessionId?: string; autoRoute?: boolean; restoreArchived?: boolean };

/** الدقايق من منتصف الليل بتوقيت القاهرة — عشان نختار الحصة المفتوحة الجارية دلوقتي */
function cairoNowMin(): number {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const [h, m] = f.format(new Date()).split(":").map(Number);
  return h * 60 + m;
}

/** مرشح حصة للـ Smart Detection — لما أكتر من حصة مؤهلة تكون شغالة بالتوازي */
type CandidateInfo = {
  sessionId: string; subject: string; groupName: string; grade: string;
  teacher: string | null; startTime: string; room: string | null;
  price: number; live: boolean; registered: boolean; alreadyAttended: boolean;
};

/** تلميح للوحة الحضور الموحدة لما مفيش حصة مفتوحة تناسب الطالب */
type AutoHint = {
  kind: "CLOSED" | "CANCELLED" | "NONE_TODAY";
  message: string;
  sessions: { subject: string; groupName: string; grade: string; status: string; startTime: string }[];
  /** بند ٣ من برومبت الإصلاح: الزرار بيتعرض في البوكس للي معاه صلاحية فتح الحصص */
  openable?: boolean;
};

/**
 * POST /api/attendance/scan — resolve a scan (QR token or 5-digit code) against a session.
 * Returns the GREEN / ORANGE / RED status card with balance & amount due.
 * Pure read — records nothing (mark endpoint does the write).
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  rateLimit(`scan:${user.id}`, 60, 60_000);
  const body = await readJson<ScanBody>(req);

  const raw = String(body.query ?? "").trim();
  // بيفهم التوكن الخام (كروت قديمة) ولينك البورتال الكامل من كاميرا موبايل خارجية
  const q = extractStudentQrToken(raw);
  if (!q) return ok({ status: "RED", message: "امسح الكود أو اكتب كود الطالب." });

  // تدقيق المرحلة 2 #6: المسح بيحلّل هوية الطالب (اسم/رصيد) — محتاج صلاحية عرض الطلاب.
  // نفس نمط الكارت الأحمر بتاع البوابة عشان الشاشة تعرضه بشكل طبيعي من غير خطأ API
  if (!hasPermission(user, "VIEW_STUDENTS")) {
    return ok({ status: "RED", message: "مسح الحضور محتاج صلاحية «عرض الطلاب» — كلّم المدير يوزّها لك." });
  }

  // بوابة قدرات المركز: مسح توكن الكارت = static_qr — كتابة الكود = static_qr أو name_attendance
  const tokenLike = q.length >= 16 && /^[0-9a-f]+$/i.test(q);
  if (tokenLike) {
    if (!(await hasCapability(user.centerId, "static_qr"))) {
      return ok({ status: "RED", message: "مسح كروت الطلاب مقفول في المركز ده — كلّم المدير." });
    }
  } else if (!(await hasCapability(user.centerId, "static_qr")) && !(await hasCapability(user.centerId, "name_attendance"))) {
    return ok({ status: "RED", message: "حضور الطلاب بالكود/الاسم مقفول في المركز ده — كلّم المدير." });
  }

  // Resolve: QR token (long hex) → exact, else 5-digit code → exact
  // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي (حروف/أرقام/شرطة زي 2024-078)
  // — حضور بيكتب الكود الخارجي بيلمق الطالب كمان بعد الكود الداخلي.
  const isToken = q.length >= 16 && /^[0-9a-f]+$/i.test(q);
  const isCode = q.length === 5 && /^\d+$/.test(q);
  const extQ = normalizeDigits(q).replace(/\s+/g, "");
  const extLike = !isToken && /^[0-9A-Za-z-]{2,20}$/.test(extQ) && /\d/.test(extQ);
  // بنود المالك 28/12 الجزء التاني بند ١٠: صيغ الكود الخارجي — extractStudentQrToken بيشيل
  // الشرطة، فبنجرب الصيغة الأصلية (بالشرطة) كمان عشان أي طريقة كتابة توصل
  const extVariants = [...new Set([extQ, normalizeDigits(String(body.query ?? "")).replace(/\s+/g, "")].filter((v) => v && v.length >= 2 && v.length <= 20))];
  if (!isToken && !isCode && !extLike) {
    if (/^\d+$/.test(q)) {
      return ok({
        status: "RED",
        message: `الكود لازم 5 أرقام بالظبط — اللي كتبته ${q.length} رقم.`,
      });
    }
    return ok({ status: "RED", message: "الكود ده مش شكله كود طالب — امسح الـ QR أو اكتب 5 أرقام." });
  }

  let student = await db.student.findFirst({
    where: isToken ? { centerId: user.centerId, qrToken: q } : { centerId: user.centerId, code: q },
    include: {
      grade: { select: { name: true } },
      registrations: {
        where: { status: "ACTIVE" },
        include: { group: { include: { subject: true, teacher: true, grade: true } } },
      },
    },
  });
  // بنود المالك 28/12 الجزء التاني بند ١٠: مفيش طالب بالكود الداخلي → نجرب الكود الخارجي بالظبط
  let matchedCode: "داخلي" | "خارجي" = "داخلي";
  if (!student && !isToken) {
    for (const v of extVariants) {
      const ext = await db.student.findFirst({
        where: { centerId: user.centerId, externalCode: v },
        include: {
          grade: { select: { name: true } },
          registrations: {
            where: { status: "ACTIVE" },
            include: { group: { include: { subject: true, teacher: true, grade: true } } },
          },
        },
      });
      if (ext) {
        student = ext;
        matchedCode = "خارجي";
        break;
      }
    }
  }

  // بنود المالك (برومبت إصلاح بند ١): المسح بيلمق الطالب المؤرشف — الرسالة بقت «الطالب مؤرشف»
  // مع بياناته، ولو النداء جاي بـrestoreArchived (زرار «رجّعه من الأرشيف») بيرجع طالب نشط
  // في نفس النداء ويكمل مسار الحضور عادي — نفس الخطوة بالظبط زي ما المالك طلب.
  if (!student || (student.status === "ARCHIVED" && body.restoreArchived !== true)) {
    return ok({
      status: "RED",
      message: student?.status === "ARCHIVED" ? "الطالب مؤرشف" : "الطالب مش موجود في النظام",
      hint: student?.status === "ARCHIVED"
        ? "الطالب ده مؤرشف من النظام — زرار «رجّعه من الأرشيف» بيرجّعه ويسجل حضوره في نفس الخطوة."
        : undefined,
      archived: student?.status === "ARCHIVED"
        ? { id: student.id, name: student.name, code: student.code, externalCode: student.externalCode }
        : undefined,
    });
  }
  // فك الأرشفة داخل نفس النداء — بعدها كل المنطق تحت يشتغل عادي (توجيه + فتح تلقائي + تسجيل)
  if (student.status === "ARCHIVED") {
    if (!canRegisterStudents(user)) {
      return ok({
        status: "RED",
        message: "الطالب مؤرشف — الرجوع من الأرشيف محتاج صلاحية «تسجيل طلاب». كلّم المدير.",
        archived: { id: student.id, name: student.name, code: student.code, externalCode: student.externalCode },
      });
    }
    await db.student.update({ where: { id: student.id }, data: { status: "ACTIVE" } });
    student.status = "ACTIVE";
    await logAudit({
      user,
      action: AUDIT.STUDENT_STATUS_CHANGED,
      entity: "STUDENT",
      entityId: student.id,
      before: { status: "ARCHIVED" },
      after: { status: "ACTIVE" },
      reason: `رجّعه من الأرشيف من شاشة الحضور (كود ${student.code}) — الحضور بيتسجل في نفس الخطوة`,
    });
  }

  const balance = await studentBalance(student.id);

  // Session context
  let session: {
    id: string; startTime: string; endTime: string; status: string; date: string;
    subject: string; groupName: string; grade: string; teacher: string | null; groupId: string;
    price: number; room: string | null;
  } | null = null;
  let registration: { groupId: string; priceOverride: number | null; subject: string } | null = null;
  let alreadyAttended = false;
  let attendanceStatus: string | null = null;
  // مطابقة المرحلة: الطالب مش مسجل في المجموعة بس مرحلته هي دي — حضور مباشر مسموح
  // (قرار منتج 2026-11-19: الشعبة عمليًا بتتشكّل كصف منفصل عربي/لغات، فمطابقة
  // الـ grade هي مطابقة المرحلة والشعبة معًا — mark بيسجّله في المجموعة تلقائيًا).
  let gradeMatch = false;

  if (body.sessionId) {
    const sess = await db.sessionInstance.findFirst({
      where: { id: String(body.sessionId), centerId: user.centerId },
      include: { group: { include: { subject: true, grade: true, teacher: true } } },
    });
    if (sess) {
      // حصة ملغاة → رد واضح على طول بدل ما المحاولة تفشل برسالة غامضة
      if (sess.status === "CANCELLED") {
        return ok({
          status: "RED",
          message: "الحصة دي ملغاة",
          hint: "اختار حصة تانية من فوق، أو افتح حصة جديدة من الجدول.",
        });
      }
      // حصص الحضور المفتوح مالهاش كارت/كشف — المسح الموظف بيطبق على الكشف بس
      if (sess.studentSource === "OPEN" || !sess.groupId) {
        return ok({
          status: "RED",
          message: "الحصة دي حضور مفتوح — الحضور بيتسجل من الـ QR بس (الطالب يمسح الكود بكاميرا موبايله).",
          hint: "اختار حصة تانية من فوق، أو خلّي الطلاب يسجلوا من كود الحصة.",
        });
      }
      session = {
        id: sess.id, startTime: sess.startTime, endTime: sess.endTime, status: sess.status, date: sess.date,
        subject: sess.group?.subject.name ?? sess.name ?? "حصة", groupName: sess.group?.name ?? "—", grade: sess.group?.grade.name ?? "—",
        teacher: sess.group?.teacher?.name ?? null, groupId: sess.groupId, price: sess.price, room: sess.room,
      };
      const reg = student.registrations.find((r) => r.groupId === sess.groupId);
      registration = reg ? { groupId: reg.groupId, priceOverride: reg.priceOverride, subject: reg.group.subject.name } : null;
      if (!registration && sess.group?.gradeId && student.gradeId && student.gradeId === sess.group.gradeId) {
        gradeMatch = true;
      }
      const att = await db.attendance.findUnique({
        where: { sessionId_studentId: { sessionId: sess.id, studentId: student.id } },
      });
      alreadyAttended = !!att;
      attendanceStatus = att?.status ?? null;
    }
  }

  // ==================== اللوحة الموحدة: التوجيه التلقائي الذكي ====================
  // قواعد حتمية قابلة للشرح — النظام ميخمّش أبداً لما ميعرفش:
  //  1) المرشح = حصة OPEN النهاردة + الطالب مسجل في مجموعتها.
  //  2) المرشح اللي حضره الطالب فعلاً بيتشال من القايمة لو فيه مرشح تاني متاح
  //     (طالب مسجل في مجموعتين وحضر واحدة → ميترفضش غلط بـ«متسجل من قبل»).
  //  3) مرشح واحد → تسجيل تلقائي (UNIQUE). أكتر من واحد → قايمة مرشحين (MULTIPLE)
  //     مع الأولوية للحصة الجارية دلوقتي. ولا حاجة → شرح السبب (autoHint).
  let autoHint: AutoHint | null = null;
  let candidates: CandidateInfo[] = [];
  let routeKind: "UNIQUE" | "MULTIPLE" | "HINT" = "HINT";
  // حصص اتفتحت تلقائي أثناء المسح — بتترجع للواجهة عشان تعرض إشعار شفافية
  const autoOpened: { subject: string; groupName: string; grade: string; startTime: string }[] = [];
  if (body.autoRoute && !body.sessionId) {
    const regGroupIds = [...new Set(student.registrations.map((r) => r.groupId))];
    // مجموعات نفس مرحلة الطالب — قرار منتج: الحضور ميحبسش على تسجيل المجموعة،
    // مطابقة المرحلة (الشعبة عمليًا) كفاية للتوجيه والفتح التلقائي والتسجيل.
    const sameGradeGroupIds = student.gradeId
      ? (await db.group.findMany({
          where: { centerId: user.centerId, gradeId: student.gradeId, isActive: true },
          select: { id: true },
        })).map((x) => x.id)
      : [];
    const routeGroupIds = [...new Set([...regGroupIds, ...sameGradeGroupIds])];
    const gradeOnlyGroupIds = sameGradeGroupIds.filter((id) => !regGroupIds.includes(id));
    const today = cairoDateStr(new Date());
    const loadTodays = () => db.sessionInstance.findMany({
      where: {
        centerId: user.centerId, date: today, groupId: { in: routeGroupIds },
        studentSource: { not: "OPEN" }, // الحضور المفتوح مالوش كشف — مش هدف للتوجيه
      },
      include: { group: { include: { subject: true, grade: true, teacher: true } } },
      orderBy: { startTime: "asc" },
    });
    let todays = routeGroupIds.length > 0 ? await loadTodays() : [];

    let openSessions = todays.filter((s) => s.status === "OPEN" && s.groupId);

    // ===== الفتح التلقائي لحصة اليوم =====
    // القاعدة الحتمية: مجموعة من مجموعة الطالب (المسجّلة أو نفس المرحلة) حصتها
    // مجدولة النهارده (يومها بضبط) ومتفتحتش → موظف عنده صلاحية «فتح حصص» يسحب
    // كود الطالب → الحصة بتتفتح لوحدها والتوجيه يكمل عادي — من غير ما الموظف
    // يفتحها يدوي. بيتجاوز: حصص متلغاة/مقفولة النهارده (قرار بشري مقصود
    // مبيتعادش فتحه تلقائي)، وموظفين من غير START_SESSION (بياخدوا التلميح).
    const canStart = await hasPermission(user, "START_SESSION");
    const tryAutoOpen = async (groupIds: string[]): Promise<void> => {
      if (!canStart || groupIds.length === 0 || openSessions.length > 0) return;
      const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
      const slots = await db.scheduleSlot.findMany({
        where: { centerId: user.centerId, dayOfWeek: dow, isActive: true, groupId: { in: groupIds } },
        include: { group: { include: { subject: true, grade: true, teacher: true } } },
        orderBy: { startTime: "asc" },
      });
      if (slots.length === 0) return;
      const existing = await db.sessionInstance.findMany({
        where: { centerId: user.centerId, date: today, scheduleId: { in: slots.map((s) => s.id) } },
        select: { scheduleId: true },
      });
      const taken = new Set(existing.map((x) => x.scheduleId));
      for (const slot of slots) {
        if (taken.has(slot.id) || !slot.groupId || !slot.group) continue;
        // فحص وجود أخير قبل الإنشاء — بيضيّق نافذة سباق جهازين يسحبوا في نفس اللحظة
        const dupe = await db.sessionInstance.findFirst({
          where: { centerId: user.centerId, date: today, scheduleId: slot.id },
          select: { id: true },
        });
        if (dupe) continue;
        // تعارض قاعة/مدرس → المسح ميتدخّلش، الفتح اليدوي يفضل متاح يفصل في التعارض
        try {
          await assertNoSessionConflicts({
            centerId: user.centerId, date: today,
            startTime: slot.startTime, endTime: slot.endTime,
            room: slot.room, teacherId: slot.group.teacherId,
          });
        } catch { continue; }
        const created = await db.sessionInstance.create({
          data: {
            centerId: user.centerId, groupId: slot.groupId, date: today, scheduleId: slot.id,
            startTime: slot.startTime, endTime: slot.endTime, room: slot.room,
            price: slot.group.sessionPrice, teacherPercent: slot.group.teacherPercent,
            studentSource: "ROSTER",
            status: "OPEN", openedBy: user.id,
          },
        });
        await logAudit({
          user, action: AUDIT.SESSION_OPENED, entity: "SESSION", entityId: created.id,
          after: { group: slot.group.name, date: today, startTime: slot.startTime, autoOpened: true },
          reason: "فتح تلقائي — تسجيل حضور طالب من المسح/الكود",
        });
        // نفس سلوك الفتح اليدوي: حضور المدرس التلقائي لو القدرة مفعّلة
        await autoTeacherAttendance({
          centerId: user.centerId, sessionId: created.id,
          teacher: slot.group.teacher, openerName: user.name,
        });
        autoOpened.push({
          subject: slot.group.subject.name, groupName: slot.group.name,
          grade: slot.group.grade?.name ?? "—", startTime: slot.startTime,
        });
      }
      if (autoOpened.length > 0) {
        todays = await loadTodays();
        openSessions = todays.filter((s) => s.status === "OPEN" && s.groupId);
      }
    };
    // المرحلة 1: مجموعات الطالب المسجّلة (السلوك الأصلي زي ما هو)
    await tryAutoOpen(regGroupIds);
    // المرحلة 2 (مطابقة المرحلة): لسه مفيش حصة مفتوحة → افتح حصة مجموعة نفس
    // مرحلته عشان الطالب يسجل على طول من غير ما الموظف يفتح الحصة يدوي.
    await tryAutoOpen(gradeOnlyGroupIds);

    if (openSessions.length > 0) {
      const nowMin = cairoNowMin();
      const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
      const isLive = (s: typeof openSessions[number]) =>
        nowMin >= toMin(s.startTime) && nowMin <= toMin(s.endTime) + 15;

      // المرشحون المؤهلون = مسجل في مجموعتها + لسه محضرش فيها
      const attendedIn = await db.attendance.findMany({
        where: { sessionId: { in: openSessions.map((s) => s.id) }, studentId: student.id },
        select: { sessionId: true, status: true },
      });
      const attendedSet = new Set(attendedIn.map((a) => a.sessionId));
      const eligible = openSessions.filter((s) => !attendedSet.has(s.id));

      if (eligible.length > 0) {
        // الأولوية الحتمية: الجارية دلوقتي الأول (الوقت يشمل الآن + هامش 15د) — ثم بترتيب الوقت
        const ordered = [...eligible].sort((a, b) => {
          const la = isLive(a) ? 0 : 1, lb = isLive(b) ? 0 : 1;
          if (la !== lb) return la - lb;
          return toMin(a.startTime) - toMin(b.startTime);
        });
        const liveCount = ordered.filter(isLive).length;
        const unique = liveCount === 1 || ordered.length === 1;
        if (unique) {
          // مرشح واحد (أو جارية واحدة بس) → تسجيل تلقائي قابل للشرح
          const pick = ordered[0];
          const reg = student.registrations.find((r) => r.groupId === pick.groupId);
          registration = reg ? { groupId: reg.groupId, priceOverride: reg.priceOverride, subject: reg.group.subject.name } : null;
          gradeMatch = !reg && !!pick.group?.gradeId && !!student.gradeId && student.gradeId === pick.group.gradeId;
          session = {
            id: pick.id, startTime: pick.startTime, endTime: pick.endTime, status: pick.status, date: pick.date,
            subject: pick.group?.subject.name ?? pick.name ?? "حصة", groupName: pick.group?.name ?? "—",
            grade: pick.group?.grade.name ?? "—", teacher: pick.group?.teacher?.name ?? null,
            groupId: pick.groupId!, price: pick.price, room: pick.room,
          };
          attendanceStatus = attendedIn.find((a) => a.sessionId === pick.id)?.status ?? null;
          autoHint = null;
          routeKind = "UNIQUE";
        } else {
          // أكتر من حصة مؤهلة بالتوازي → مفيش تخمين: قايمة مرشحين للموظف يختار منها
          routeKind = "MULTIPLE";
          candidates = ordered.slice(0, 8).map((s) => {
            const reg = student.registrations.find((r) => r.groupId === s.groupId);
            return {
              sessionId: s.id, subject: s.group?.subject.name ?? s.name ?? "حصة",
              groupName: s.group?.name ?? "—", grade: s.group?.grade.name ?? "—",
              teacher: s.group?.teacher?.name ?? null, startTime: s.startTime, room: s.room,
              price: effectivePrice(reg?.priceOverride ?? null, null, s.price),
              live: isLive(s), registered: !!reg, alreadyAttended: false,
            };
          });
          // كارت النتيجة يعرض الطالب من غير حصة محددة — الاختيار من candidates
          registration = null;
        }
      } else {
        // كل حصصه المفتوحة حضرها بالفعل → أول واحدة كحالة «متسجل من قبل» (بدون ازدواج)
        const pick = openSessions.find((s) => attendedSet.has(s.id)) ?? openSessions[0];
        const reg = student.registrations.find((r) => r.groupId === pick.groupId);
        registration = reg ? { groupId: reg.groupId, priceOverride: reg.priceOverride, subject: reg.group.subject.name } : null;
        gradeMatch = !reg && !!pick.group?.gradeId && !!student.gradeId && student.gradeId === pick.group.gradeId;
        session = {
          id: pick.id, startTime: pick.startTime, endTime: pick.endTime, status: pick.status, date: pick.date,
          subject: pick.group?.subject.name ?? pick.name ?? "حصة", groupName: pick.group?.name ?? "—",
          grade: pick.group?.grade.name ?? "—", teacher: pick.group?.teacher?.name ?? null,
          groupId: pick.groupId!, price: pick.price, room: pick.room,
        };
        alreadyAttended = true;
        attendanceStatus = attendedIn.find((a) => a.sessionId === pick.id)?.status ?? null;
        autoHint = null;
        routeKind = "UNIQUE";
      }
    } else if (todays.length > 0) {
      // حصص ليه النهاردة بس مفيش مفتوحة: خلصت أو اتلغت (الفتح التلقائي اتخطاه مقصود)
      const cancelled = todays.find((s) => s.status === "CANCELLED");
      autoHint = {
        kind: cancelled ? "CANCELLED" : "CLOSED",
        message: cancelled
          ? "حصته النهاردة اتلغت — مفيش حضور تتسجله عليها."
          : "حصته خلصت النهاردة (مقفولة) — لو لازم تعديل كلّم المدير يعيد فتحها.",
        sessions: todays.map((s) => ({
          subject: s.group?.subject.name ?? s.name ?? "حصة", groupName: s.group?.name ?? "—",
          grade: s.group?.grade.name ?? "—", status: s.status, startTime: s.startTime,
        })),
        openable: canStart && !cancelled,
      };
    } else {
      autoHint = {
        kind: "NONE_TODAY",
        // بند ٣ من برومبت الإصلاح — رسالة واضحة + زرار «افتح حصة» في نفس البوكس
        message: regGroupIds.length > 0 || sameGradeGroupIds.length > 0
          ? (canStart
            // وصل هنا مع صلاحية الفتح = مفيش slot مجدول النهارده أصلاً، أو التعارض منع الفتح
            ? "مفيش حصة مجدولة النهارده لحصته تتفتح تلقائيًا — دوس «افتح حصة» هنا وهروحلك لشاشة حصص اليوم تفتحها يدوي أو تعمل حصة جديدة."
            : "حصته النهاردة لسه متفتحتش — وانت مش عندك صلاحية فتح حصص. كلّم المدير أو اللي عنده الصلاحية يفتحها.")
          : "الطالب ده مش مسجل في أي مجموعة أصلًا — سجّله في مجموعة الأول.",
        sessions: [],
        openable: canStart,
      };
    }
  }

  // السعر والمستحق بيتحسبوا هنا — بعد ما التوجيه الذكي يحدد الحصة (الـautoRoute
  // بيحدد الجلسة جوه البلوك ده فالحساب لازم ييجي بعده، وإلا بيطلع stale/null).
  const price = session ? effectivePrice(registration?.priceOverride, null, session.price) : 0;
  // لو الطالب حضر خلاص: سعر الحصة اتخصم بالفعل من رصيده — المطلوب = الدين بس
  // (من غير كده كان بيحسب سعر الحصة مرتين ويطلّع الباقي غلط)
  const due = session && (registration || gradeMatch)
    ? (alreadyAttended ? Math.max(-balance, 0) : amountDueToday(price, balance))
    : null;

  const routedStatus = candidates.length > 0
    ? "GREEN" // مرشحون متعددون: الطالب معروف ومسجل — الاختيار قائمة قرار مش خطأ
    : session
      ? (registration || gradeMatch ? "GREEN" : "ORANGE") // مطابقة المرحلة = أخضر (التسجيل تلقائي)
      : (body.autoRoute ? "GREEN" : "ORANGE"); // autoRoute من غير حصة: الطالب معروف بس مفيش حصة

  return ok({
    status: routedStatus,
    route: body.autoRoute && !body.sessionId ? routeKind : undefined,
    candidates: candidates.length > 0 ? candidates : undefined,
    message: candidates.length > 0
      ? "اختار الحصة المناسبة من القايمة — كلها حصص مسجّله أو من مرحلته"
      : registration
        ? "الطالب مسجل في المجموعة دي"
        : gradeMatch
          ? "مش مسجل في المجموعة دي — بس مرحلته متطابقة، التسجيل هيتم تلقائيًا مع الحضور"
          : "الطالب مش مسجل في المجموعة دي",
    student: {
      id: student.id,
      name: student.name,
      code: student.code,
      externalCode: student.externalCode,
      // بنود المالك 28/12 الجزء التاني بند ١٠: أنهي كود اتطابق (داخلي/خارجي)
      matchedCode,
      phone: student.phone,
      parentName: student.parentName,
      parentPhone: student.parentPhone,
      grade: student.grade?.name ?? null,
      status: student.status,
      subjects: student.registrations.map((r) => r.group.subject.name),
      groups: student.registrations.map((r) => ({ id: r.groupId, name: r.group.name, subject: r.group.subject.name })),
    },
    session,
    registered: !!registration,
    gradeMatch: gradeMatch || undefined,
    price,
    balance,
    amountDue: due,
    alreadyAttended,
    attendanceStatus,
    sessionClosed: session?.status === "CLOSED",
    autoHint,
    autoOpened: autoOpened.length > 0 ? autoOpened : undefined,
    // Receptionist cannot register a student into a group without permission
    canRegister: user.role === "MANAGER" || user.canAddStudents,
  });
});
