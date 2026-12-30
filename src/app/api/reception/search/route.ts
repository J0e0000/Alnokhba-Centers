import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireCenterUser, rateLimit, canRegisterStudents, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getCenterCapabilities } from "@/lib/center-capabilities";
import { extractStudentQrToken, smartPhoneDigits, todayStr, normalizeDigits, cairoDayBounds } from "@/lib/normalize";
import { normalizeAr, nameMatchScore } from "@/lib/arabic";
import { classifyOptions, markOverlaps, windowsFromConfig, slotPhase } from "@/lib/reception-core";
import { studentBalance, manyBalances } from "@/lib/finance";

export const dynamic = "force-dynamic";

/**
 * GET /api/reception/search — البحث الواحد الذكي (قلب شاشة الاستقبال).
 * ------------------------------------------------------------
 * موظف الاستقبال يكتب مرة واحدة: اسم (بتطبيع عربي) / كود 5 أرقام / موبايل /
 * رمز QR (توكن أو لينك بورتال كامل) — والسيرفر بيحسم:
 *   UNIQUE       → حصة واحدة مناسبة → تسجيل مباشر بدون أسئلة.
 *   MULTIPLE     → أكتر من حصة (وداخل كل خيار تداخله الزمني) → الموظف يختار،
 *                  ولو اختار أكتر من حصة تتسجل كلهم صراحةً — مفيش تخمين أبدًا.
 *   NOT_ENROLLED → الطالب موجود لكن مش مسجل في الحصة المستهدفة (?sessionId=).
 *   AMBIGUOUS    → رقم ولي أمر مشترك لأكتر من طالب → قايمة اختيار.
 *   NONE_TODAY   → الطالب مسجل لكن مفيش حصة ليه النهاردة.
 *   DONE_TODAY   → حضّر كل حصصه المتاحة النهاردة (بدون ازدواج).
 *   NEW          → مش موجود أصلًا → تسجيل سريع.
 * قراءة خالصة — الكتابة في /api/reception/attend و /api/reception/quick-register.
 */
export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  rateLimit(`reception-search:${user.id}`, 120, 60_000);
  if (!hasPermission(user, "VIEW_STUDENTS") && !hasPermission(user, "SEARCH_STUDENTS")) {
    throw new ApiError("البحث محتاج صلاحية «عرض الطلاب» أو «بحث الطلاب» — كلّم المدير.", 403);
  }

  const url = new URL(req.url);
  const date = url.searchParams.get("date") || todayStr();
  const sessionIdParam = url.searchParams.get("sessionId") ?? "";
  const studentIdParam = url.searchParams.get("studentId") ?? "";
  const raw = String(url.searchParams.get("q") ?? "").trim();
  const canRegister = canRegisterStudents(user);

  const caps = await getCenterCapabilities(user.centerId);
  const windows = windowsFromConfig(caps.rec_auto_detect.config);

  // ── وضع الاقتراحات أثناء الكتابة (§10): نتايمة خفيفة بدون حلّ الحصة —
  //    rec_smart_suggest مقفولة → مفيش اقتراحات، البحث الكامل شغال زي ما هو.
  if (url.searchParams.get("suggest") === "1" && caps.rec_smart_suggest.enabled) {
    const suggQ = extractStudentQrToken(raw) || normalizeDigits(raw).trim();
    if (!suggQ || suggQ.length < 2) return ok({ kind: "SUGGESTIONS", students: [] });
    const isCode5 = /^\d{5}$/.test(suggQ);
    const digits = smartPhoneDigits(suggQ);
    const ors: Record<string, unknown>[] = [{ name: { contains: raw.replace(/\s+/g, " ").trim() } }];
    if (isCode5) ors.unshift({ code: suggQ });
    // بنود المالك 28/12 الجزء التاني بند ١٠: الاقتراحات بيلمق الكود الخارجي كمان
    if (suggQ.length >= 2) ors.push({ externalCode: { contains: suggQ } });
    if (digits && digits.length >= 8) ors.push({ phone: { contains: digits } }, { parentPhone: { contains: digits } });
    const pool = await db.student.findMany({
      where: { centerId: user.centerId, status: { not: "ARCHIVED" }, OR: ors },
      include: { grade: { select: { name: true } } },
      take: 40,
      orderBy: { name: "asc" },
    });
    // التقييم بالاسم الخام بمسافاته — cleanRaw بيشيل المسافات فيكسر المطابقة العربية
    const nq = normalizeAr(raw.replace(/\s+/g, " ").trim());
    const rankedRaw = pool
      .map((p) => ({ p, score: nameMatchScore(nq, normalizeAr(p.name)) + (p.code === suggQ ? 100 : 0) + (p.externalCode === suggQ ? 100 : 0) }))
      .filter((x) => x.score >= 60 || x.p.code === suggQ || x.p.externalCode === suggQ)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
    // بند ٣٠ ديسمبر: شارة الرصيد جوه سطر الاقتراح — استعلام واحد لكل الطلاب الظاهرين
    const finVisible = hasPermission(user, "VIEW_STUDENT_FINANCIAL_STATUS");
    const balMap = finVisible ? await manyBalances(user.centerId, rankedRaw.map((x) => x.p.id)) : new Map<string, number>();
    const ranked = rankedRaw.map((x) => ({
      id: x.p.id, name: x.p.name, code: x.p.code, grade: x.p.grade?.name ?? null,
      balance: finVisible ? (balMap.get(x.p.id) ?? 0) : null,
    }));
    return ok({ kind: "SUGGESTIONS", students: ranked });
  }

  // ───────────────────────── تحديد الطالب ─────────────────────────
  let student: {
    id: string; name: string; code: string; externalCode: string | null; phone: string | null; parentPhone: string | null;
    parentName: string | null; status: string; gradeId: string | null; gradeName: string | null;
  } | null = null;
  let ambiguous: { id: string; name: string; code: string; grade: string | null }[] | null = null;
  // بنود المالك 28/12 الجزء التاني بند ١٠: النتيجة بتوضح أنهي كود اللي اتطابق (داخلي/خارجي)
  let matchedCode: "داخلي" | "خارجي" | null = null;

  if (studentIdParam) {
    const s = await db.student.findFirst({
      where: { id: studentIdParam, centerId: user.centerId },
      include: { grade: { select: { name: true } } },
    });
    if (s) student = shapeStudent(s);
  } else {
    const q = extractStudentQrToken(raw) || normalizeDigits(raw).trim();
    const isToken = /^[0-9a-f]{16,}$/i.test(q);
    const isCode = /^\d{5}$/.test(q);
    const digits = smartPhoneDigits(q);
    // بنود المالك 28/12 الجزء التاني بند ١٠: صيغ الكود الخارجي — بالشرطة وبغيرها
    // (extractStudentQrToken بيشيل الشرطة، فالبحث بيجرب الصيغتين عشان أي طريقة كتابة توصل)
    const extVariants = [...new Set([raw.replace(/\s+/g, ""), q].filter((v) => v.length >= 2 && v.length <= 20))];

    if (!q) {
      return ok({ kind: "EMPTY", canRegister, message: "اكتب اسم الطالب أو كوده أو رقم موبايله، أو امسح الكارت." });
    }

    if (isToken) {
      const s = await db.student.findFirst({ where: { centerId: user.centerId, qrToken: q }, include: { grade: { select: { name: true } } } });
      student = s ? shapeStudent(s) : null;
      if (!student) return ok({ kind: "NEW", canRegister, message: "الكارت ده مش مربوط بأي طالب — سجّل طالب جديد.", scanned: "TOKEN" });
    } else if (isCode) {
      // الكود الداخلي الأول (5 أرقام)، ولو مفيش طالب بيه بنجرب الكود الخارجي بنفس الرقم
      const s = await db.student.findFirst({ where: { centerId: user.centerId, code: q }, include: { grade: { select: { name: true } } } });
      if (s) {
        student = shapeStudent(s);
        matchedCode = "داخلي";
      } else {
        for (const v of extVariants) {
          const ext = await db.student.findFirst({ where: { centerId: user.centerId, externalCode: v }, include: { grade: { select: { name: true } } } });
          if (ext) {
            student = shapeStudent(ext);
            matchedCode = "خارجي";
            break;
          }
        }
      }
      if (!student) return ok({ kind: "NEW", canRegister, message: "مفيش طالب بالكود ده — سجّل طالب جديد.", scanned: "CODE" });
    } else if (digits && digits.length >= 8) {
      const matches = await db.student.findMany({
        where: {
          centerId: user.centerId, status: { not: "ARCHIVED" },
          OR: [{ phone: { contains: digits } }, { parentPhone: { contains: digits } }],
        },
        include: { grade: { select: { name: true } } },
        orderBy: { name: "asc" },
        take: 6,
      });
      if (matches.length === 1) student = shapeStudent(matches[0]);
      else if (matches.length > 1) {
        ambiguous = matches.map((m) => ({ id: m.id, name: m.name, code: m.code, grade: m.grade?.name ?? null }));
      }
    }

    // البحث بالاسم — تطبيع عربي: contains خام أولًا (فهرس)، ولو مفيش نتيجة
    // نقارن بالتطبيع الكامل على طلاب السنتر (مئات الصفوف — حمل تافه).
    if (!student && !ambiguous) {
      const nameQ = raw.replace(/\s+/g, " ").trim();
      if (nameQ.length >= 2) {
        let candidates = await db.student.findMany({
          where: { centerId: user.centerId, status: { not: "ARCHIVED" }, name: { contains: nameQ } },
          include: { grade: { select: { name: true } } },
          take: 20,
          orderBy: { name: "asc" },
        });
        if (candidates.length === 0) {
          const pool = await db.student.findMany({
            where: { centerId: user.centerId, status: { not: "ARCHIVED" } },
            include: { grade: { select: { name: true } } },
            take: 2500,
          });
          const nq = normalizeAr(nameQ);
          candidates = pool
            .map((p) => ({ p, score: nameMatchScore(nq, normalizeAr(p.name)) }))
            .filter((x) => x.score >= 60)
            .sort((a, b) => b.score - a.score)
            .slice(0, 20)
            .map((x) => x.p);
        } else {
          // رتّب النتائج الخام بنفس المُعامل عشان الأقرب يطلع الأول
          const nq = normalizeAr(nameQ);
          candidates = candidates
            .map((p) => ({ p, score: nameMatchScore(nq, normalizeAr(p.name)) }))
            .sort((a, b) => b.score - a.score)
            .map((x) => x.p);
        }
        if (candidates.length === 1) student = shapeStudent(candidates[0]);
        else if (candidates.length > 1) {
          return ok({
            kind: "AMBIGUOUS", canRegister,
            students: candidates.slice(0, 8).map((c) => ({ id: c.id, name: c.name, code: c.code, grade: c.grade?.name ?? null })),
            message: `لقينا ${candidates.length} طلاب شبه الاسم ده — اختار الطالب الصح.`,
          });
        }
      }
    }

    // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي (زي 2024-078) — مطابقة بالظبط
    // بعد الاسم والفون، عشان الكود اللي جاي من سنتر تاني أو من الورق يوصل لصاحبه.
    if (!student && !ambiguous) {
      for (const v of extVariants) {
        const ext = await db.student.findFirst({
          where: { centerId: user.centerId, status: { not: "ARCHIVED" }, externalCode: v },
          include: { grade: { select: { name: true } } },
        });
        if (ext) {
          student = shapeStudent(ext);
          matchedCode = "خارجي";
          break;
        }
      }
    }
  }

  if (ambiguous) {
    return ok({ kind: "AMBIGUOUS", canRegister, students: ambiguous, message: "رقم الموبايل مشترك لأكتر من طالب — اختار الطالب الصح." });
  }
  if (!student) {
    // §7: بحث بكود مجموعة — الكاشير يكتب كود المجموعة (مثال 111/91A2) يطلع له كارتها
    // على طول عشان يفتح حصتها ويسجل — أكواد سريعة لتحديد المجموعات.
    const codeQ = raw.trim().toUpperCase().replace(/\s+/g, "");
    if (codeQ.length >= 2 && codeQ.length <= 10) {
      const gc = await db.groupCode.findFirst({
        where: { centerId: user.centerId, code: codeQ },
        include: {
          group: {
            select: {
              id: true, name: true, sessionPrice: true, isActive: true,
              subject: { select: { name: true } },
              grade: { select: { name: true } },
              teacher: { select: { name: true } },
              schedules: { where: { isActive: true }, select: { dayOfWeek: true, startTime: true } },
            },
          },
        },
      });
      if (gc?.group.isActive) {
        return ok({
          kind: "GROUP_HIT",
          canRegister,
          group: {
            id: gc.group.id, name: gc.group.name, code: gc.code,
            subject: gc.group.subject.name, grade: gc.group.grade?.name ?? null,
            teacher: gc.group.teacher?.name ?? null,
            price: gc.group.sessionPrice,
            nextDay: gc.group.schedules[0]?.dayOfWeek ?? null,
            nextTime: gc.group.schedules[0]?.startTime ?? null,
          },
          message: `كود مجموعة ${gc.code} — ${gc.group.grade?.name ?? ""} ${gc.group.subject.name} (مجموعة ${gc.group.name}).`,
        });
      }
    }
    return ok({ kind: "NEW", canRegister, message: "الطالب مش موجود في النظام — سجّل طالب جديد." });
  }

  // ───────────────────── حصص اليوم المناسبة للطالب ─────────────────────
  const regs = await db.studentGroup.findMany({
    where: { studentId: student.id, status: "ACTIVE" },
    select: {
      groupId: true, priceOverride: true,
      group: { select: { name: true, sessionPrice: true, isActive: true, subject: { select: { name: true } } } },
    },
  });
  const regMap = new Map(regs.map((r) => [r.groupId, r]));
  const groupIds = regs.map((r) => r.groupId);

  // مدفوعات الطالب — مرئية قبل التسجيل (مراجعة 28/12 بند ٣٠) — بصلاحية المالية
  const finVisible = hasPermission(user, "VIEW_STUDENT_FINANCIAL_STATUS");
  const balance = finVisible ? await studentBalance(student.id) : null;
  // «دفع إيه النهاردة» — تحصيلات اليوم بتوقيت القاهرة (نفس حدود expectedCash)
  let paidToday: { amount: number; method: string | null; createdAt: string }[] = [];
  if (finVisible) {
    const bounds = cairoDayBounds(date);
    const pays = await db.studentTransaction.findMany({
      where: { studentId: student.id, centerId: user.centerId, type: "PAYMENT", createdAt: { gte: bounds.start, lte: bounds.end } },
      select: { amount: true, method: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 6,
    });
    paidToday = pays.map((p) => ({ amount: p.amount, method: p.method, createdAt: p.createdAt.toISOString() }));
  }

  // ───────── «إضافة طالب لمجموعة» (طلب المالك 28/12): الطالب مش مسجل في أي مجموعة ─────────
  // ما نقفلش على كده — نرجّع قايمة مجموعات صفه بس (أي شعبة)، كل واحدة بمواعيدها ومدرسها
  // وقاعتها وعدد المسجلين، والاختيار بيلحقه في الجدول والحضور والمالية. ممنوع صف تاني.
  if (groupIds.length === 0) {
    const eligible = student.gradeId
      ? await db.group.findMany({
          where: { centerId: user.centerId, gradeId: student.gradeId, isActive: true },
          include: {
            subject: { select: { name: true } },
            teacher: { select: { name: true } },
            grade: { select: { name: true } },
            roomRef: { select: { name: true } },
            schedules: { where: { isActive: true }, orderBy: [{ dayOfWeek: "asc" }, { startMin: "asc" }] },
            _count: { select: { students: { where: { status: "ACTIVE" } } } },
          },
          orderBy: [{ order: "asc" }, { name: "asc" }],
        })
      : [];
    return ok({
      kind: "NO_GROUPS" as const,
      canRegister,
      student,
      matchedCode,
      balance,
      paidToday,
      gradeName: student.gradeName,
      canManageGroups: user.role === "MANAGER",
      eligibleGroups: eligible.map((g) => ({
        id: g.id, name: g.name, subject: g.subject.name,
        teacher: g.teacher?.name ?? null,
        room: g.roomRef?.name ?? g.room ?? null,
        price: g.sessionPrice,
        capacity: g.capacity,
        enrolled: g._count.students,
        schedule: g.schedules.map((s) => ({ dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime })),
      })),
      message: student.gradeId
        ? `«${student.name}» مش مسجل في أي مجموعة — دي مجموعات صفه (${student.gradeName}). اختار واحدة وهيدخل فيها على طول.`
        : `«${student.name}» مش مسجل في أي مجموعة وملوش صف مسجل — حدد صفه الأول من بياناته.`,
    });
  }

  const sessionsToday = groupIds.length
    ? await db.sessionInstance.findMany({
        where: {
          centerId: user.centerId, date, groupId: { in: groupIds },
          studentSource: { not: "OPEN" }, status: { not: "CANCELLED" },
        },
        include: { group: { include: { subject: { select: { name: true } }, grade: { select: { name: true } }, teacher: { select: { name: true } } } } },
        orderBy: { startTime: "asc" },
      })
    : [];

  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  const slotsToday = groupIds.length
    ? await db.scheduleSlot.findMany({
        where: { centerId: user.centerId, dayOfWeek: dow, isActive: true, groupId: { in: groupIds } },
        include: { group: { include: { subject: { select: { name: true } }, grade: { select: { name: true } }, teacher: { select: { name: true } } } } },
        orderBy: { startTime: "asc" },
      })
    : [];
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const [nh, nm] = f.format(new Date()).split(":").map(Number);
  const nowMin = nh * 60 + nm;
  const nowMinRef = { nowMin };

    const takenSlotIds = new Set(sessionsToday.map((s) => s.scheduleId).filter(Boolean));
  // مطابقة الجدول الذكية (§3): حصص الطالب المجدولة بتظهر حسب نوافذ التسجيل —
  // AVAILABLE دايمًا، EARLY بس لو upcomingVisible، وGONE مستبعدة.
  // rec_auto_detect مقفولة → مفيش مطابقة تلقائية من الجدول (الحصص المفتوحة بس).
  const unmaterialized = caps.rec_auto_detect.enabled
    ? slotsToday
        .filter((s) => !takenSlotIds.has(s.id))
        .filter((s) => {
          const phase = slotPhase(s.startTime, s.endTime, windows, nowMinRef.nowMin);
          return phase === "AVAILABLE" || (phase === "EARLY" && windows.upcomingVisible);
        })
        .map((s) => ({ ...s, phase: slotPhase(s.startTime, s.endTime, windows, nowMinRef.nowMin) }))
    : [];

  const attended = await db.attendance.findMany({
    where: { sessionId: { in: sessionsToday.map((s) => s.id) }, studentId: student.id },
    select: { sessionId: true, id: true, status: true, checkoutAt: true },
  });
  const attMap = new Map(attended.map((a) => [a.sessionId, a]));



  function optionFromSession(s: (typeof sessionsToday)[number]) {
    const a = attMap.get(s.id);
    return {
      kind: "SESSION" as const, id: s.id, sessionId: s.id, scheduleSlotId: null as string | null,
      groupId: s.groupId!, groupName: s.group?.name ?? "—", subject: s.group?.subject.name ?? s.name ?? "حصة",
      grade: s.group?.grade?.name ?? "—", teacher: s.group?.teacher?.name ?? null,
      startTime: s.startTime, endTime: s.endTime, room: s.room, price: s.price,
      status: s.status as string, registered: regMap.has(s.groupId!), alreadyAttended: !!a,
      attendanceId: a?.id ?? null, attendanceStatus: a?.status ?? null, checkedOut: !!a?.checkoutAt,
    };
  }
  function optionFromSlot(s: (typeof unmaterialized)[number]) {
    return {
      kind: "SLOT" as const, id: s.id, sessionId: null as string | null, scheduleSlotId: s.id,
      groupId: s.groupId, groupName: s.group.name, subject: s.group.subject.name,
      grade: s.group.grade?.name ?? "—", teacher: s.group.teacher?.name ?? null,
      startTime: s.startTime, endTime: s.endTime, room: s.room, price: s.group.sessionPrice,
      status: "SCHEDULED", phase: (s as { phase?: string }).phase ?? "AVAILABLE",
      registered: regMap.has(s.groupId), alreadyAttended: false,
      attendanceId: null, attendanceStatus: null, checkedOut: false,
    };
  }

  // سيناريو C: الحصة المستهدفة محددة صراحةً من الكارت — والطالب مش مسجل فيها.
  // الحصة المستهدفة بتتحمل بالـid مباشرةً (مش من حصص الطالب — هو أصلًا مش مسجل فيها!)
  if (sessionIdParam) {
    const scoped = await db.sessionInstance.findFirst({
      where: { id: sessionIdParam, centerId: user.centerId },
      include: { group: { include: { subject: { select: { name: true } }, grade: { select: { name: true } }, teacher: { select: { name: true } } } } },
    });
    if (scoped && scoped.groupId && scoped.status !== "CANCELLED" && scoped.studentSource !== "OPEN" && !regMap.has(scoped.groupId)) {
      const o = optionFromSession(scoped as unknown as (typeof sessionsToday)[number]);
      return ok({
        kind: "NOT_ENROLLED", canRegister,
        student, balance: null,
        option: { ...o, overlap: [] },
        message: "الطالب مسجل في النظام لكنه مش مسجل في المجموعة دي — تحب تضيفه وتسجل حضوره؟",
      });
    }
  }

  let options = [...sessionsToday.map(optionFromSession), ...unmaterialized.map(optionFromSlot)];

  // لو فيه حصة مستهدفة صراحةً واكتملت التسجيل — ركّز عليها أولًا لكن اعرض الباقي
  if (sessionIdParam) {
    options = options.sort((a, b) => (a.sessionId === sessionIdParam ? -1 : b.sessionId === sessionIdParam ? 1 : 0));
  }

  const overlapMap = markOverlaps(options.map((o) => ({ id: o.id, startTime: o.startTime, endTime: o.endTime })));
  const optionsWithOverlap = options.map((o) => ({ ...o, overlap: overlapMap.get(o.id) ?? [] }));

  let kind = classifyOptions(options.map((o) => ({ id: o.id, alreadyAttended: o.alreadyAttended })));
  // rec_auto_group مقفولة → حتى الحصة الفريدة بتتعرض للاختيار اليدوي (مفيش تحديد تلقائي)
  if (kind === "UNIQUE" && !caps.rec_auto_group.enabled) kind = "MULTIPLE";

  return ok({
    kind,
    student,
    // بنود المالك 28/12 الجزء التاني بند ١٠: أنهي كود اتطابق (داخلي/خارجي)
    matchedCode,
    balance,
    paidToday,
    // مجموعات الطالب النشطة — الواجهة بتشتق منها «حصص استثنائية» للمجموعات
    // اللي ملهاش حصة مجدولة النهاردة (تسجيل بالمجموعة مباشرة: target groupId)
    registrations: regs
      .filter((r) => r.group.isActive)
      .map((r) => ({
        groupId: r.groupId,
        groupName: r.group.name,
        subject: r.group.subject.name,
        price: r.priceOverride ?? r.group.sessionPrice,
      })),
    // الهدف المفرد للسيناريو A (التسجيل المباشر بدون أسئلة)
    option: kind === "UNIQUE" ? (optionsWithOverlap.find((o) => !o.alreadyAttended) ?? optionsWithOverlap[0]) : undefined,
    options: optionsWithOverlap,
    canRegister,
    message:
      kind === "UNIQUE" ? "حصة واحدة مناسبة — تسجيل مباشر."
      : kind === "MULTIPLE" ? "الطالب مسجل في أكتر من حصة — اختار الحصة الصح."
      : kind === "DONE_TODAY" ? "حضّر كل حصصه المتاحة النهاردة — مفيش حاجة تتسجل تاني."
      : "مفيش حصة مناسبة ليه النهاردة في الحصص المعروضة.",
  });
});

function shapeStudent(s: {
  id: string; name: string; code: string; externalCode: string | null; phone: string | null; parentPhone: string | null;
  parentName: string | null; status: string; gradeId: string | null; grade: { name: string } | null;
}) {
  return {
    id: s.id, name: s.name, code: s.code, externalCode: s.externalCode, phone: s.phone, parentPhone: s.parentPhone,
    parentName: s.parentName, status: s.status, gradeId: s.gradeId, gradeName: s.grade?.name ?? null,
  };
}
