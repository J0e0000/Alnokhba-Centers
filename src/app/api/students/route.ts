import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireModule } from "@/lib/entitlements";
import { assertStudentQuotaTx } from "@/lib/entitlements";
import { requireCenterUser, canRegisterStudents, generateQrToken, ApiError } from "@/lib/auth";
import { enrollStudentTx } from "@/lib/academic";
import { generateStudentCodeInTx } from "@/lib/student-codes";
import { hasCapability } from "@/lib/center-capabilities";
import { hasPermission } from "@/lib/permissions";
import { logAudit, AUDIT } from "@/lib/audit";
import { cleanRaw, normalizeDigits, validateEgyptianPhone, toPiastres } from "@/lib/normalize";
import { recordUndo } from "@/lib/undo";
import { manyBalances, groupsAtCapacity } from "@/lib/finance";
import { PRICING } from "@/lib/pricing";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/** GET /api/students?q=&status=&gradeId=&groupId=&page= — search & list (tenant-scoped)
 *  Server-side pagination — الحد الأقصى 50/صفحة وترتيب ثابت (deterministic)
 *  فلاتر المرحلة والمجموعة (فكرة الريبو المرجعي: فلتر مرحلة مقسّم + فلتر مجموعة)
 *  تدقيق المرحلة 2 #6: بيانات الطلاب (تليفونات/أرصدة) PII — القراءة محتاجة صلاحية صريحة */
export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (!hasPermission(user, "VIEW_STUDENTS")) {
    throw new ApiError("عرض الطلاب محتاج صلاحية «عرض الطلاب» — كلّم المدير يوزّها لك.", 403);
  }
  const url = new URL(req.url);
  const rawQ = url.searchParams.get("q") ?? "";
  const q = cleanRaw(rawQ).trim();
  const status = url.searchParams.get("status") ?? "";
  const groupId = url.searchParams.get("groupId") ?? "";
  const gradeId = url.searchParams.get("gradeId") ?? "";
  const page = Math.max(1, parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(50, Math.max(1, parseInt(url.searchParams.get("pageSize") ?? "24", 10) || 24));

  const where: Prisma.StudentWhereInput = { centerId: user.centerId };
  if (status) where.status = status;
  if (q) {
    // Arabic-Indic normalized: match code/external code/phone by digits, name by contains
    // بنود المالك 28/12 الجزء التاني بند ١٠: البحث بيلمق الكود الخارجي كمان — بصيغته
    // بالشرطة (زي 2024-078) وبصيغة الأرقام بس (2024078) عشان أي طريقة كتابة توصل
    const extQ = rawQ.trim().replace(/\s+/g, "");
    where.OR = [
      { code: { contains: q } },
      { externalCode: { contains: q } },
      ...(extQ && extQ !== q ? [{ externalCode: { contains: extQ } }] : []),
      { name: { contains: rawQ } },
      { phone: { contains: q } },
      { parentPhone: { contains: q } },
    ];
  }
  if (groupId) where.registrations = { some: { groupId, status: "ACTIVE" } };
  if (gradeId) where.gradeId = gradeId;

  // activeCount منفصل عن total عشان الأرقام تبقى صادقة في الواجهة:
  // total = كل الحالات (مش أساسي نشط)، والنشط بيظهر في الرئيسية — توحيد الأرقام (طلب 2026-11-30)
  const [total, activeCount, students] = await Promise.all([
    db.student.count({ where }),
    db.student.count({ where: { centerId: user.centerId, status: "ACTIVE" } }),
    db.student.findMany({
      where,
      // ترتيب ثابت (tiebreaker بالـ id) عشان الصفحات متتقلبش مع تواريخ متطابقة
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        grade: { select: { name: true } },
        registrations: {
          where: { status: "ACTIVE" },
          include: { group: { include: { subject: { select: { name: true } } } } },
        },
      },
    }),
  ]);

  const balances = await manyBalances(user.centerId, students.map((s) => s.id));

  return ok({
    total,
    activeCount,
    page,
    pageSize,
    students: students.map((s) => {
      const balance = balances.get(s.id) ?? 0;
      return {
        id: s.id,
        code: s.code,
        externalCode: s.externalCode,
        name: s.name,
        phone: s.phone,
        parentPhone: s.parentPhone,
        // توكن بورتال الطالب — صف «بوابة الطالب» في كارت القايمة بيعتمد عليه
        // (ملاحظة الإنتاج 2026-12-01: كان ناقص من الـmapping فالصف مكانش بيظهر أبدًا)
        qrToken: s.qrToken,
        grade: s.grade?.name ?? null,
        status: s.status,
        subjects: s.registrations.map((r) => r.group.subject.name),
        balance,
        createdAt: s.createdAt,
      };
    }),
  });
});

type CreateBody = {
  name?: string; phone?: string; parentName?: string; parentPhone?: string;
  gradeId?: string; school?: string; groupIds?: string[]; status?: string; notes?: string; code?: string;
  // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي — المدير بس (نفس قاعدة الكود اليدوي)
  externalCode?: string;
  subjects?: unknown; // §1 مواد الطالب (array أسماء) — اختياري
  // Batch 2: شعبة/مسار الطالب (إجباري في الواجهة لصفوف الثانوي — سيرفريًا بيتحقق إنه من الصف)
  streamId?: string;
  // بنود المالك 28/12 (الجزء التاني بند ١-٢): الدفعة الافتتاحية — الحساب سيرفريًا
  paidNow?: number;
};

/** POST /api/students — register new student with smart validation */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  await requireModule(user.centerId, "students", user);
  if (!canRegisterStudents(user)) {
    throw new ApiError("مسموح للإضافة بس المدير أو موظف عنده صلاحية الإضافة.", 403);
  }
  const body = await readJson<CreateBody>(req);

  // حد الحساب الصارم: 10,000 طالب (تسعير النخبة)
  const nonArchived = await db.student.count({ where: { centerId: user.centerId, status: { not: "ARCHIVED" } } });
  if (nonArchived >= PRICING.hardLimitStudents) {
    throw new ApiError(
      `وصلت الحد الأقصى للحساب (${PRICING.hardLimitStudents.toLocaleString("en-EG")} طالب) — أرشفة طلاب قبل ما تسجّل من جديد.`,
      409,
    );
  }

  const name = normalizeDigits(String(body.name ?? "")).replace(/\s+/g, " ").trim();
  if (!name || name.length < 5) {
    throw new ApiError("اكتب اسم الطالب كامل (3 أسماء على الأقل زي: أحمد محمد علي).");
  }

  const phoneCheck = validateEgyptianPhone(String(body.phone ?? ""));
  if (!phoneCheck.ok) throw new ApiError(phoneCheck.error);

  const parentName = String(body.parentName ?? "").trim();
  if (!parentName) throw new ApiError("اسم ولي الأمر مطلوب.");

  const parentPhoneCheck = validateEgyptianPhone(String(body.parentPhone ?? ""), true);
  if (!parentPhoneCheck.ok) throw new ApiError(parentPhoneCheck.error);

  const gradeId = String(body.gradeId ?? "");
  if (!gradeId) throw new ApiError("اختار مرحلة الطالب.");
  const grade = await db.grade.findFirst({ where: { id: gradeId, centerId: user.centerId } });
  if (!grade) throw new ApiError("المرحلة اللي اخترتها مش موجودة في السنتر ده.");

  // Batch 2: شعبة الطالب — لازم تكون من صفه فعلًا (الفلترة كلها بتتقيد بيها)
  const streamId = String(body.streamId ?? "");
  if (streamId) {
    const stream = await db.stream.findFirst({ where: { id: streamId, centerId: user.centerId, gradeId, isActive: true } });
    if (!stream) throw new ApiError("الشعبة اللي اخترتها مش من الصف ده.", 422);
  }

  const groupIds = Array.isArray(body.groupIds) ? body.groupIds.map(String) : [];
  const groups = groupIds.length
    ? await db.group.findMany({ where: { id: { in: groupIds }, centerId: user.centerId, isActive: true } })
    : [];
  if (groupIds.length !== groups.length) throw new ApiError("في مجموعة من اللي اخترتها مش موجودة.");
  // قيد الصف (مراجعة 28/12 13:45-٢): الطالب الجديد بيتسجل في مجموعات صفه بس — مرفوض سيرفريًا
  if (gradeId) {
    const wrongGrade = groups.find((g) => g.gradeId !== gradeId);
    if (wrongGrade) {
      const gGrade = await db.grade.findUnique({ where: { id: wrongGrade.gradeId }, select: { name: true } });
      const sGrade = await db.grade.findUnique({ where: { id: gradeId }, select: { name: true } });
      throw new ApiError(
        `مجموعة «${wrongGrade.name}» بتاعة «${gGrade?.name ?? "صف تاني"}» والطالب في «${sGrade?.name ?? gradeId}» — ممنوع التسجيل في مجموعة صف تاني.`,
        422,
      );
    }
  }

  // بنود المالك 28/12 (الجزء التاني بند ١-٢): الدفعة الافتتاحية — الحساب سيرفريًا بس
  const paidNowEgp = Number(body.paidNow ?? 0);

  // §1: تطبيع مواد الطالب — أسماء نصية، ≤10 مواد، JSON string (نفس نمط السكيما)
  function subjectsJson(raw: unknown): string | null {
    if (!Array.isArray(raw)) return null;
    const names = [...new Set(raw.map((s) => String(s).replace(/\s+/g, " ").trim().slice(0, 40)).filter(Boolean))].slice(0, 10);
    return names.length ? JSON.stringify(names) : null;
  }

  const status = ["ACTIVE", "PAUSED", "ARCHIVED"].includes(body.status ?? "") ? body.status! : "ACTIVE";

  // الكود: يدوي للمدير (4-10 أرقام — يساعد نقل كود هرمي/خارجي) أو توليد تلقائي
  let manualCode: string | null = null;
  if (body.code && cleanRaw(body.code)) {
    const raw = cleanRaw(String(body.code));
    if (!/^\d{4,10}$/.test(raw)) {
      throw new ApiError(`كود الطالب لازم أرقام من 4 لـ 10 خانات — اللي كتبته ${raw.length} خانة.`);
    }
    if (user.role !== "MANAGER") {
      throw new ApiError("تغيير الكود اليدوي للمدير بس — الكود بيتولد أوتوماتيك.", 403);
    }
    const exists = await db.student.findUnique({ where: { centerId_code: { centerId: user.centerId, code: raw } } });
    if (exists) throw new ApiError(`الكود ${raw} مستخدم لطالب تاني في نفس السنتر — اختار كود تاني.`);
    manualCode = raw;
  }

  // بنود المالك 28/12 الجزء التاني بند ١٠: الكود الخارجي — عمود منفصل عن الكود الداخلي.
  // ده الكود اللي الطالب جاي بيه من سنتر تاني أو من الورق: حروف وأرقام وشرطة مقبولة،
  // فريد جوه السنتر، وللكتابة المدير بس. الرفض لو متكرر بيقول اسم الطالب اللي أخده.
  let externalCodeNorm: string | null = null;
  if (body.externalCode && cleanRaw(String(body.externalCode))) {
    if (user.role !== "MANAGER") {
      throw new ApiError("الكود الخارجي للمدير بس — الكود الداخلي بيتولد أوتوماتيك.", 403);
    }
    const extRaw = normalizeDigits(String(body.externalCode)).replace(/\s+/g, "").trim();
    if (!/^[0-9A-Za-z-]{2,20}$/.test(extRaw)) {
      throw new ApiError("الكود الخارجي لازم من 2 لـ 20 خانة (حروف إنجليزي وأرقام وشرطة بس) — زي: 2024-078.");
    }
    const extExists = await db.student.findFirst({
      where: { centerId: user.centerId, externalCode: extRaw },
      select: { name: true, code: true },
    });
    if (extExists) {
      throw new ApiError(`الكود الخارجي ${extRaw} مستخدم بالفعل للطالب «${extExists.name}» (كود داخلي ${extExists.code}) — مش ممكن تتكرر.`);
    }
    externalCodeNorm = extRaw;
  }

  // التسجيل جوه معاملة — التوليد الهرمي بنفس المعاملة (عدّاد ذرّي) + إعادة محاولة على سباق الكود
  const isP2002 = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";
  // فحص القدرة بره المعاملة (قراءة الكاش ممكن تعمل بذر أول مرة — nested write جوه tx = deadlock SQLite)
  const hierEnabled = gradeId ? await hasCapability(user.centerId, "hierarchical_codes") : false;
  const phoneNorm = phoneCheck.normalized; // القيم المطبّعة تتثبت قبل المعاملة (narrowing)
  const parentPhoneNorm = parentPhoneCheck.normalized;
  async function createStudentTx(tx: import("@prisma/client").Prisma.TransactionClient) {
    // حصة الطلاب من الخطة (Master Prompt §5) — جوه الـ transaction لمنع السباق
    await assertStudentQuotaTx(tx, user.centerId);
    let code = manualCode;
    let hier = false;
    if (!code) {
      const gen = await generateStudentCodeInTx(tx, user.centerId, gradeId, { hierarchical: hierEnabled });
      code = gen.code;
      hier = gen.hierarchical;
    }
    const st = await tx.student.create({
      data: {
        centerId: user.centerId,
        code,
        ...(externalCodeNorm ? { externalCode: externalCodeNorm } : {}),
        qrToken: generateQrToken(),
        name,
        phone: phoneNorm,
        parentName,
        parentPhone: parentPhoneNorm,
        gradeId,
        ...(streamId ? { streamId } : {}),
        school: body.school?.trim() || null,
        // §1 مواد الطالب (JSON أسماء) — بتحدد المجموعات المؤهلة والجدول
        ...(subjectsJson(body.subjects) ? { subjects: subjectsJson(body.subjects) } : {}),
        status,
        notes: body.notes?.trim() || null,
      },
    });
    // §8 سعة المجموعة — جوه نفس المعاملة: آخر فحص قبل الإنشاء هو اللي بيمنع السباق
    const full = await groupsAtCapacity(tx, { centerId: user.centerId, groupIds: groups.map((g) => g.id) });
    if (full.length > 0) {
      throw new ApiError(
        `المجموعة «${full[0].name}» كملت (${full[0].capacity} مقعد) — مفيش أماكن متاحة. زوّد السعة من إعدادات المجموعات.`,
        422
      );
    }
    // Batch 2 §7.3: مسار الكتابة الموحد — عضوية المجموعة + المادة بالمصفوفة + المرآة
    // من enrollStudentTx (نفس المسار اللي بيستخدمه التسجيل الذاتي والموافقة بضغطة)
    for (const g of groups) {
      await enrollStudentTx(tx, user.centerId, {
        studentId: st.id,
        groupId: g.id,
        approved: true,
        registeredBy: user.id,
        streamId: streamId || null,
      });
      // بنود المالك 28/12 (الجزء التاني بند ١-٣): سعر الطالب يتثبّت وقت التسجيل —
      // snapshot على التسجيل = سعر المجموعة لحظة التسجيل، والتحميل بيقرا منه.
      // تعديل سعر المجموعة بعد كده بيسري على التسجيلات الجديدة بس.
      await tx.studentGroup.update({
        where: { studentId_groupId: { studentId: st.id, groupId: g.id } },
        data: { priceOverride: g.sessionPrice },
      });
    }
    // بنود المالك 28/12 (الجزء التاني بند ١-٢): الدفعة الافتتاحية سيرفريًا بالكامل —
    // الواجهة بتبعت paidNow (اختياري) والسيرفر بيحسب ويكتب PAYMENT بنفس المعاملة
    // (idempotency autocash:<studentId> موجود بالفعل) — مفيش حساب في الواجهة.
    if (paidNowEgp > 0) {
      const amt = Math.round(paidNowEgp * 100);
      if (amt > 0) {
        await tx.studentTransaction.create({
          data: {
            centerId: user.centerId, studentId: st.id, type: "PAYMENT",
            amount: amt, method: "CASH", createdBy: user.id,
            reason: `تحصيل عند التسجيل — المستحق ${groups.reduce((s, g) => s + g.sessionPrice, 0) / 100} ج`,
            idemKey: `autocash:${st.id}`,
          },
        });
      }
    }
    return { st, hier };
  }
  let student: import("@prisma/client").Student | undefined;
  let hierarchical = false;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await db.$transaction(createStudentTx);
      student = res.st;
      hierarchical = res.hier;
      break;
    } catch (e) {
      // سباق الكود (مثال: كود يدوي قديم اتفادى العدّاد بالصدفة) — محاولة جديدة برقم تسلسلي أعد
      if (attempt < 3 && !manualCode && isP2002(e)) continue;
      throw e;
    }
  }
  if (!student) throw new ApiError("حصل خطأ غير متوقع في التسجيل — جرب تاني.", 500);

  // ===== Smart detection: احتمال تكرار (نفس رقم الطالب / نفس رقم ولي الأمر) =====
  // مش مانع التسجيل — التوأم والإخوة بيشاركوا رقم ولي أمر فعلاً — بس بننبّه فورًا:
  // تحذير في رد الـ API للموظف + إشعار لحظي لكل مدراء السنتر (refId للطالب الجديد).
  const dupWarnings: string[] = [];
  const dupMatches = await db.student.findMany({
    where: {
      centerId: user.centerId,
      status: "ACTIVE",
      id: { not: student.id },
      OR: [
        ...(phoneCheck.normalized ? [{ phone: phoneCheck.normalized }] : []),
        { parentPhone: parentPhoneCheck.normalized },
      ],
    },
    select: { id: true, name: true, code: true, phone: true, parentPhone: true },
    take: 6,
  });
  for (const d of dupMatches) {
    if (phoneCheck.normalized && d.phone === phoneCheck.normalized) {
      dupWarnings.push(`نفس رقم موبايل الطالب: ${d.name} (كود ${d.code})`);
    } else if (d.parentPhone === parentPhoneCheck.normalized) {
      dupWarnings.push(`نفس رقم ولي الأمر: ${d.name} (كود ${d.code})`);
    }
  }
  if (dupWarnings.length > 0) {
    const managers = await db.user.findMany({
      where: { centerId: user.centerId, role: "MANAGER" },
      select: { id: true },
    });
    if (managers.length > 0) {
      await db.staffNotification.createMany({
        data: managers.map((m) => ({
          centerId: user.centerId,
          userId: m.id,
          type: "SYSTEM",
          title: "احتمال تكرار في تسجيل طالب",
          body: `الطالب الجديد «${student.name}» (كود ${student.code}) — ${dupWarnings.join(" · ")}. راجع الملفين لو كان تكرار بالغلط.`,
          link: "students",
          refId: `dup-student-${student.id}`,
        })),
      });
    }
  }

  await logAudit({
    user,
    action: AUDIT.STUDENT_CREATED,
    entity: "STUDENT",
    entityId: student.id,
    after: { code: student.code, name: student.name, groups: groups.map((g) => g.name), hierarchicalCode: hierarchical },
  });
  // قابل للتراجع (spec §13) — التراجع بيرجّع الطالب للأرشفة (مش مسح)
  await recordUndo({
    user, entity: "STUDENT", entityId: student.id, action: "CREATE",
    label: `إضافة الطالب ${student.name} (كود ${student.code})`,
    forward: { id: student.id },
    inverse: { id: student.id, status: "ACTIVE" },
  });

  return ok({
    student: { id: student.id, code: student.code, externalCode: student.externalCode, name: student.name, qrToken: student.qrToken, hierarchical },
    warnings: dupWarnings,
    // بنود المالك 28/12 (الجزء التاني بند ١-٢): الأرقام النهائية من السيرفر — الشاشة تعرضها زي ما هي
    totals: { due: groups.reduce((s, g) => s + g.sessionPrice, 0), paidNowPi: Math.round(paidNowEgp * 100) },
  }, { status: 201 });
});

/** PUT /api/students — quick helper: price override for a registration (manager) */
export const PUT = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (user.role !== "MANAGER") throw new ApiError("تسعير الطالب ده للمدير بس.", 403);
  const body = await readJson<{ studentId?: string; groupId?: string; priceOverride?: number | null }>(req);
  const studentId = String(body.studentId ?? "");
  const groupId = String(body.groupId ?? "");
  const reg = await db.studentGroup.findUnique({
    where: { studentId_groupId: { studentId, groupId } },
    include: { group: true, student: true },
  });
  if (!reg || reg.student.centerId !== user.centerId) throw new ApiError("التسجيل ده مش موجود.", 404);

  let priceOverride: number | null = null;
  if (body.priceOverride !== null && body.priceOverride !== undefined && (body.priceOverride as unknown) !== "") {
    priceOverride = toPiastres(Number(body.priceOverride));
    if (priceOverride <= 0) throw new ApiError("السعر لازم يكون رقم أكبر من صفر.");
  }

  await db.studentGroup.update({ where: { id: reg.id }, data: { priceOverride } });
  await logAudit({
    user,
    action: AUDIT.PRICE_CHANGED,
    entity: "STUDENT_GROUP",
    entityId: reg.id,
    before: { priceOverride: reg.priceOverride },
    after: { priceOverride },
    reason: `تسعير خاص للطالب ${reg.student.name} في ${reg.group.name}`,
  });
  return ok({ ok: true });
});
