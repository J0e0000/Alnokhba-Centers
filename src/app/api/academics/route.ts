import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, requireManager, ApiError } from "@/lib/auth";
import { advanceGradeCounter } from "@/lib/student-codes";
import { logAudit, AUDIT } from "@/lib/audit";
import { toPiastres, cleanRaw } from "@/lib/normalize";
import { generateTeacherCode } from "@/lib/teacher-auth";
import { bumpScheduleCache } from "@/lib/schedule-cache";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/** المراحل التعليمية المعتمدة في السنتر (اختيارية على الصف — للعرض والتجميع والمقترحات) */
const STAGE_OPTIONS = ["ابتدائي", "إعدادي", "ثانوي", "أخرى"] as const;

/**
 * لينك جروب واتساب أولياء الأمور — مسموح بس دواعي/قنوات واتساب الرسمية (https فقط).
 * فاضي/ناقص = null (مسح). أي حاجة تانية = رفض (منع javascript: أو لينكات تصيّد).
 *
 * بيتسامح مع كل صيغ اللصق الشائعة من تطبيق واتساب (كانت بتترفض وده شكوى المالك):
 *  - نص المشاركة الكامل: «انضم إلى مجموعة واتساب: https://chat.whatsapp.com/xxx?mode=r_t»
 *  - query في الآخر (?mode=... / ?text=...) · المسار القديم /invite/ · www. · حروف كبيرة
 *  - علامات RTL/LTR مخفية (U+200E/U+200F) من نسخ الموبايل — بتتقاص بره الماتش
 * الاستخراج بيرجّع اللينك النضيف بس — والدومين محصور على واتساب الرسمي (https فقط).
 */
const WA_LINK_RE =
  /https:\/\/(?:www\.)?(?:chat\.whatsapp\.com\/(?:invite\/)?[A-Za-z0-9_-]+|whatsapp\.com\/channel\/[A-Za-z0-9_.-]+|wa\.me\/\d{6,15})(?:[/?#][^\s]*)?/i;

export function normalizeWhatsapp(raw: string | undefined | null): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const m = s.match(WA_LINK_RE);
  if (!m) {
    throw new ApiError("لينك واتساب مش صالح — الصق لينك الدعوة اللي شكله https://chat.whatsapp.com/xxxx");
  }
  return m[0];
}

/**
 * §8 سعة المجموعة — تطبيع قيمة capacity:
 * - "" / null / undefined → undefined (مش جزء من التعديل) أو null (مسح الحد) حسب السياق
 * - قاعدة: عدد صحيح 0..10000 — أي قيمة تانية تترفض برسالة واضحة
 * (undefined = مفيش تغيير، null = بدون حد، رقم = حد)
 */
export function parseCapacity(raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "" || raw === "null") return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 10000) {
    throw new ApiError("سعة المجموعة لازم تكون عدد صحيح من 0 لـ 10000 (أو فاضية = بدون حد).");
  }
  return n;
}

/** GET /api/academics — all academic references for the center
 *
 * فلاتر اختيارية بتأثر على قايمة المجموعات بس (الباقي زي ما هو):
 * - q: بحث حر في اسم المجموعة + المادة + المرحلة + المدرس
 *   (SQLite بيتعامل مع contains كـ LIKE — ASCII صغير/كبير تلقائي، والعربي أصلاً ملوش حالة)
 * - status: all (شغالة + موقوفة) | active | inactive — الافتراضي active زي ما كان
 *   عشان بقية المستهلكين (الطلاب/التسجيل السريع/اليوم) تفضل تشوف الشغال بس
 * - sort: order (الافتراضي، الترتيب المحفوظ) | name | price | students
 */
export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const status = url.searchParams.get("status") ?? "";
  const sort = url.searchParams.get("sort") ?? "order";

  const where: Prisma.GroupWhereInput = { centerId: user.centerId };
  if (status === "all") {
    // الكل — شغالة وموقوفة (لإدارة المجموعات بس)
  } else if (status === "inactive") {
    where.isActive = false;
  } else {
    where.isActive = true; // الافتراضي — نفس سلوك القايمة القديمة بالظبط
  }
  if (q) {
    where.OR = [
      { name: { contains: q } },
      { subject: { name: { contains: q } } },
      { grade: { name: { contains: q } } },
      { teacher: { name: { contains: q } } },
    ];
  }

  // كل الترتيبات بتتكسر بالاسم عشان الصف يبقى ثابت لو القيم متطابقة
  const orderBy: Prisma.GroupOrderByWithRelationInput[] =
    sort === "name" ? [{ name: "asc" }, { id: "asc" }]
    : sort === "price" ? [{ sessionPrice: "asc" }, { name: "asc" }]
    : sort === "students" ? [{ students: { _count: "asc" } }, { name: "asc" }]
    : [{ order: "asc" }, { name: "asc" }]; // الترتيب المحفوظ (سحب وإفلات بيتحفظ في القاعدة)

  const [grades, subjects, teachers, groups, counters, teacherUsers] = await Promise.all([
    db.grade.findMany({ where: { centerId: user.centerId }, orderBy: { order: "asc" } }),
    db.subject.findMany({ where: { centerId: user.centerId }, orderBy: { name: "asc" } }),
    db.teacher.findMany({ where: { centerId: user.centerId }, orderBy: { name: "asc" } }),
    db.group.findMany({
      where,
      include: {
        subject: true, grade: true, teacher: true,
        codes: { select: { code: true } }, // §7 أكواد المجموعة
        // عدّاد الطلاب النشط فعلًا: تسجيل بحالة ACTIVE لطالب مش مؤرشف/موقوف —
        // توحيد الأرقام مع الرئيسية وصفحة الطلاب (طلب 3/12: عدّادات متسقة + إصلاح off-by-one)
        _count: { select: {
          schedules: true,
          students: { where: { status: "ACTIVE", student: { status: "ACTIVE" } } },
        } },
      },
      orderBy,
    }),
    // عدّادات الأكواد الهرمية — الرقم الجاي لكل صف (للعرض في إعدادات المراحل)
    db.gradeCodeCounter.findMany({ where: { centerId: user.centerId }, select: { gradeId: true, next: true } }),
    // §9: أي مدرس له حساب موظف مربوط — عشان زر «عمل حساب» يظهر بس للي مفيش حساب
    db.user.findMany({ where: { centerId: user.centerId, teacherRefId: { not: null } }, select: { teacherRefId: true } }),
  ]);
  const teacherIdsWithUser = new Set(teacherUsers.map((u) => u.teacherRefId as string));

  return ok({
    grades: grades.map((g) => ({ id: g.id, name: g.name, order: g.order, code: g.code, stage: g.stage })),
    counters: Object.fromEntries(counters.map((c) => [c.gradeId, c.next])),
    subjects: subjects.map((s) => ({ id: s.id, name: s.name })),
    // كود دخول المدرس للبورتال بيتوزع للمدير بس — موظف الاستقبال/الامتحانات ميشوفوش
    teachers: teachers.map((t) => ({
      id: t.id, name: t.name, phone: t.phone, isActive: t.isActive,
      // §9: هل للمدرس حساب موظف مربوط (زر «عمل حساب» بيظهر للمدير بس لما يبقى false)
      hasUser: teacherIdsWithUser.has(t.id),
      ...(user.role === "MANAGER" ? { loginCode: t.loginCode } : {}),
    })),
    groups: groups.map((g) => ({
      id: g.id, name: g.name,
      subject: g.subject.name, subjectId: g.subjectId,
      grade: g.grade.name, gradeId: g.gradeId,
      teacher: g.teacher?.name ?? null, teacherId: g.teacherId,
      price: g.sessionPrice, teacherPercent: g.teacherPercent, room: g.room,
      whatsapp: g.whatsappUrl,
      // §8 السعة: المقاعد المطلوبة (null = بلا حد) + المتاح = السعة − المسجلين النشطين
      capacity: g.capacity,
      seatsFree: g.capacity == null ? null : Math.max(0, g.capacity - g._count.students),
      codes: g.codes.map((c) => c.code),
      students: g._count.students, schedules: g._count.schedules,
      // الحقول الجديدة: ترتيب العرض المحفوظ + عدد الطلاب (نفس القيمة) + الحالة
      order: g.order, studentsCount: g._count.students, isActive: g.isActive,
    })),
  });
});

type CreateBody = {
  type?: "group" | "subject" | "grade" | "teacher" | "reorder";
  name?: string;
  // group
  gradeId?: string; subjectId?: string; teacherId?: string;
  price?: number; teacherPercent?: number; room?: string;
  whatsapp?: string; // لينك جروب واتساب أولياء الأمور (فاضي = مسح)
  codes?: string[]; // §7 أكواد المجموعة (متعددة) — فريدة داخل السنتر
  capacity?: number | null; // §8 سعة المجموعة (عدد المقاعد — null = بدون حد)
  // grade
  code?: string; // بادئة كود المرحلة (مثال: 11 / 21 / 91 — أمثلة مش قيم ثابتة)
  stage?: string; // المرحلة التعليمية: ابتدائي | إعدادي | ثانوي | أخرى
  nextSeq?: number; // إزاحة عدّاد الأكواد الهرمية للأمام فقط (إدارة المدير)
  // teacher
  phone?: string;
  regenCode?: boolean; // توليد كود جديد لبورتال المدرس
  // reorder — إعادة ترتيب المجموعات (سحب وإفلات)
  action?: "reorder";
  orderedIds?: string[];
};

/** تطبيع كود مجموعة/مرحلة: أرقام وحروف لاتينية فقط، من غير مسافات */
function normalizeCode(raw: string): string {
  return String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

/** مزامنة أكواد مجموعة (§7) — إضافة الجديد + حذف المحذوف + رفض المكرر داخل السنتر */
async function syncGroupCodes(centerId: string, groupId: string, rawCodes: unknown): Promise<void> {
  if (rawCodes === undefined) return;
  const list = Array.isArray(rawCodes)
    ? [...new Set(rawCodes.map((c) => normalizeCode(String(c))).filter(Boolean))].slice(0, 8)
    : [];
  const existing = await db.groupCode.findMany({ where: { centerId, groupId }, select: { id: true, code: true } });
  const existingCodes = new Set(existing.map((e) => e.code));
  const nextCodes = new Set(list);
  const toAdd = list.filter((c) => !existingCodes.has(c));
  const toRemove = existing.filter((e) => !nextCodes.has(e.code));
  if (toAdd.length) {
    const clash = await db.groupCode.findFirst({ where: { centerId, code: { in: toAdd } }, select: { code: true } });
    if (clash) throw new ApiError(`الكود «${clash.code}» مستخدم لمجموعة تانية في السنتر — اختار كود تاني.`, 422);
    try {
      await db.groupCode.createMany({ data: toAdd.map((code) => ({ centerId, groupId, code })) });
    } catch {
      throw new ApiError("في كودين متكررين أو كود اتخد في نفس اللحظة — راجع الأكواد.", 422);
    }
  }
  if (toRemove.length) {
    await db.groupCode.deleteMany({ where: { centerId, id: { in: toRemove.map((e) => e.id) } } });
  }
}

/** POST /api/academics — create {group|subject|grade|teacher} (manager) + action reorder */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<CreateBody>(req);

  // ===== إعادة ترتيب المجموعات — نفس صلاحية إنشاء/تعديل المجموعات (مدير بس) =====
  // لازم قبل فحص الاسم لأنها مش عنصر جديد. body: { type|action: "reorder", orderedIds: [...] }
  if (body.type === "reorder" || body.action === "reorder") {
    const ids = Array.isArray(body.orderedIds)
      ? body.orderedIds.map((v) => String(v).trim()).filter(Boolean)
      : [];
    const orderedIds = [...new Set(ids)]; // مفيش تكرار — كل id بياخد بندكس واحد
    if (orderedIds.length === 0) throw new ApiError("مفيش ترتيب جديد يتسجل.");
    if (orderedIds.length > 500) throw new ApiError("عدد المجموعات المتبعت كبير بشكل غير منطقي.");

    // كل الـ ids لازم تكون ملك السنتر ده — أي id غريب = رفض (منع العبث بسنترات تانية)
    const owned = await db.group.findMany({
      where: { centerId: user.centerId, id: { in: orderedIds } },
      select: { id: true },
    });
    if (owned.length !== orderedIds.length) {
      throw new ApiError("فيه مجموعة من الترتيب المتبعت مش موجودة في السنتر.");
    }

    // معاملة واحدة: order = بندكس الصف الجديد، بـ updateMany محصور بالسنتر
    const results = await db.$transaction(
      orderedIds.map((id, i) =>
        db.group.updateMany({ where: { id, centerId: user.centerId }, data: { order: i } }),
      ),
    );
    const updated = results.reduce((sum, r) => sum + r.count, 0);

    await logAudit({
      user, action: AUDIT.GROUP_UPDATED, entity: "GROUP",
      after: { reordered: orderedIds.length, order: orderedIds },
    });
    return ok({ ok: true, updated });
  }

  const name = String(body.name ?? "").trim();
  if (!name) throw new ApiError("الاسم مطلوب.");

  if (body.type === "grade") {
    const exists = await db.grade.findFirst({ where: { centerId: user.centerId, name } });
    if (exists) throw new ApiError(`المرحلة "${name}" موجودة قبل كده.`);
    const code = normalizeCode(String(body.code ?? ""));
    if (code) {
      const codeClash = await db.grade.findFirst({ where: { centerId: user.centerId, code } });
      if (codeClash) throw new ApiError(`بادئة الكود «${code}» مستخدمة لمرحلة تانية.`, 422);
    }
    const order = await db.grade.count({ where: { centerId: user.centerId } });
    const stage = STAGE_OPTIONS.includes(String(body.stage ?? "") as (typeof STAGE_OPTIONS)[number])
      ? String(body.stage).trim()
      : null;
    const grade = await db.grade.create({ data: { centerId: user.centerId, name, order, stage, ...(code ? { code } : {}) } });
    await logAudit({ user, action: AUDIT.GRADE_CREATED, entity: "GRADE", entityId: grade.id, after: { name, stage, code: code || null } });
    return ok({ grade: { id: grade.id } }, { status: 201 });
  }

  if (body.type === "subject") {
    const exists = await db.subject.findFirst({ where: { centerId: user.centerId, name } });
    if (exists) throw new ApiError(`المادة "${name}" موجودة قبل كده.`);
    const subject = await db.subject.create({ data: { centerId: user.centerId, name } });
    await logAudit({ user, action: AUDIT.SUBJECT_CREATED, entity: "SUBJECT", entityId: subject.id, after: { name } });
    return ok({ subject: { id: subject.id } }, { status: 201 });
  }

  if (body.type === "teacher") {
    const loginCode = await generateTeacherCode(user.centerId);
    const teacher = await db.teacher.create({
      data: { centerId: user.centerId, name, phone: cleanRaw(String(body.phone ?? "")) || null, loginCode },
    });
    // التدقيق أنواع وIDs بس — الكود نفسه عمره ما يتسجل (موافقة المالك 2026-12-01)
    await logAudit({ user, action: AUDIT.TEACHER_CREATED, entity: "TEACHER", entityId: teacher.id, after: { event: "teacher-code-issued" } });
    return ok({ teacher: { id: teacher.id, loginCode } }, { status: 201 });
  }

  if (body.type === "group") {
    const grade = await db.grade.findFirst({ where: { id: String(body.gradeId), centerId: user.centerId } });
    if (!grade) throw new ApiError("اختار المرحلة.");
    const subject = await db.subject.findFirst({ where: { id: String(body.subjectId), centerId: user.centerId } });
    if (!subject) throw new ApiError("اختار المادة.");
    const teacher = body.teacherId
      ? await db.teacher.findFirst({ where: { id: String(body.teacherId), centerId: user.centerId } })
      : null;
    if (body.teacherId && !teacher) throw new ApiError("المدرس ده مش موجود.");

    const price = toPiastres(Number(body.price ?? 0));
    if (price <= 0) throw new ApiError("سعر الحصة لازم يكون أكبر من صفر.");
    if (price > toPiastres(2000)) throw new ApiError("سعر الحصة كبير بشكل غير منطقي — راجعه.");

    const pct = Number(body.teacherPercent ?? 50);
    if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new ApiError("نسبة المدرس لازم تكون رقم صحيح من 0 لـ 100.");

    // §8 السعة الاختيارية — عدد صحيح ≥ 0 أو null (بدون حد)
    const capacity = parseCapacity(body.capacity);

    const group = await db.group.create({
      data: {
        centerId: user.centerId, name,
        gradeId: grade.id, subjectId: subject.id, teacherId: teacher?.id ?? null,
        sessionPrice: price, teacherPercent: pct, room: body.room?.trim() || null,
        whatsappUrl: normalizeWhatsapp(body.whatsapp),
        ...(capacity !== undefined ? { capacity } : {}),
      },
    });
    await logAudit({
      user, action: AUDIT.GROUP_CREATED, entity: "GROUP", entityId: group.id,
      after: { name, subject: subject.name, grade: grade.name, price, teacherPercent: pct },
    });
    // §7 أكواد المجموعة — فريدة داخل السنتر (بتترفض برسالة واضحة لو مكررة)
    await syncGroupCodes(user.centerId, group.id, body.codes);
    bumpScheduleCache(user.centerId); // المجموعة الجديدة ممكن تاخد سلوتات — إبطال فوري
    return ok({ group: { id: group.id } }, { status: 201 });
  }

  throw new ApiError("نوع العنصر مش معروف.");
});

type UpdateBody = CreateBody & { id?: string };

/** PATCH /api/academics — update (manager) */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<UpdateBody>(req);
  const id = String(body.id ?? "");
  if (!id) throw new ApiError("العنصر مش موجود.");

  if (body.type === "group") {
    const group = await db.group.findFirst({ where: { id, centerId: user.centerId } });
    if (!group) throw new ApiError("المجموعة مش موجودة.", 404);
    const data: Record<string, unknown> = {};
    if (body.name !== undefined && body.name.trim()) data.name = body.name.trim();
    if (body.gradeId !== undefined) {
      const grade = await db.grade.findFirst({ where: { id: String(body.gradeId), centerId: user.centerId } });
      if (!grade) throw new ApiError("المرحلة مش موجودة.");
      data.gradeId = grade.id;
    }
    if (body.subjectId !== undefined) {
      const subject = await db.subject.findFirst({ where: { id: String(body.subjectId), centerId: user.centerId } });
      if (!subject) throw new ApiError("المادة مش موجودة.");
      data.subjectId = subject.id;
    }
    if (body.teacherId !== undefined) {
      const teacher = body.teacherId ? await db.teacher.findFirst({ where: { id: String(body.teacherId), centerId: user.centerId } }) : null;
      if (body.teacherId && !teacher) throw new ApiError("المدرس مش موجود.");
      data.teacherId = teacher?.id ?? null;
    }
    if (body.price !== undefined && body.price !== null && body.price !== ("" as unknown)) {
      const price = toPiastres(Number(body.price));
      if (price <= 0) throw new ApiError("سعر الحصة لازم يكون أكبر من صفر.");
      data.sessionPrice = price;
    }
    if (body.teacherPercent !== undefined && body.teacherPercent !== null) {
      const pct = Number(body.teacherPercent);
      if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new ApiError("نسبة المدرس لازم تكون رقم صحيح من 0 لـ 100.");
      data.teacherPercent = pct;
    }
    if (body.room !== undefined) data.room = body.room?.trim() || null;
    if (body.whatsapp !== undefined) data.whatsappUrl = normalizeWhatsapp(body.whatsapp);
    // §8 السعة — تغييرها لقيمة أقل من المسجلين الحاليين مسموح لكن مش بيلغي حد (بيمنع الجديد بس)
    if (body.capacity !== undefined) data.capacity = parseCapacity(body.capacity);

    await db.group.update({ where: { id }, data: data as never });
    // §7 مزامنة الأكواد (إضافة/حذف/رفض مكرر)
    await syncGroupCodes(user.centerId, id, body.codes);
    await logAudit({
      user, action: AUDIT.GROUP_UPDATED, entity: "GROUP", entityId: id,
      before: { name: group.name, sessionPrice: group.sessionPrice, teacherPercent: group.teacherPercent },
      after: data,
    });
    bumpScheduleCache(user.centerId); // اسم/مدرس/قاعة المجموعة داخل الكاش — إبطال فوري
    return ok({ ok: true });
  }

  if (body.type === "teacher") {
    const teacher = await db.teacher.findFirst({ where: { id, centerId: user.centerId } });
    if (!teacher) throw new ApiError("المدرس مش موجود.", 404);
    const data: Record<string, unknown> = {};
    if (body.name?.trim()) data.name = body.name.trim();
    if (body.phone !== undefined) data.phone = cleanRaw(String(body.phone)) || null;
    // كود جديد لبورتال المدرس (بطلب صريح من الإدارة)
    if (body.regenCode) {
      data.loginCode = await generateTeacherCode(user.centerId);
    }
    await db.teacher.update({ where: { id }, data: data as never });
    // التدقيق أنواع وIDs بس — الكود القديم والجديد عمرهما ما يتسجلوا
    await logAudit({ user, action: AUDIT.GROUP_UPDATED, entity: "TEACHER", entityId: id, after: data.loginCode ? { event: "teacher-code-regenerated" } : data });
    return ok({ ok: true, loginCode: (data.loginCode as string) ?? teacher.loginCode });
  }

  if (body.type === "grade" && (body.name?.trim() || body.code !== undefined || body.stage !== undefined || body.nextSeq !== undefined)) {
    const g = await db.grade.findFirst({ where: { id, centerId: user.centerId } });
    if (!g) throw new ApiError("المرحلة مش موجودة.", 404);
    const data: Record<string, unknown> = {};
    if (body.name?.trim()) data.name = body.name.trim();
    if (body.code !== undefined) {
      const code = normalizeCode(String(body.code ?? ""));
      if (code) {
        if (!/^\d{1,4}$/.test(code)) throw new ApiError("البادئة لازم أرقام من 1 لـ 4 خانات (مثال: 10 / 15 / 22).", 422);
        const clash = await db.grade.findFirst({ where: { centerId: user.centerId, code, id: { not: id } } });
        if (clash) throw new ApiError(`البادئة «${code}» مستخدمة لمرحلة تانية في السنتر — كل صف لازم بادئة مختلفة.`, 422);
      }
      data.code = code || null; // مسح البادئة = الصف يرجع للنظام العادي (الأكواد الصادرة بتفضل صالحة)
    }
    if (body.stage !== undefined) {
      const stage = String(body.stage ?? "").trim();
      data.stage = (STAGE_OPTIONS as readonly string[]).includes(stage) ? stage : null;
    }
    await db.grade.update({ where: { id }, data: data as never });
    // عدّاد الأكواد الهرمية — للأمام بس (الرجوع لورا ممنوع = مفيش إعادة استخدام أكواد)
    let next: number | null = null;
    if (body.nextSeq !== undefined && body.nextSeq !== null && (body.nextSeq as unknown) !== "") {
      next = (await advanceGradeCounter(user.centerId, id, Number(body.nextSeq))).next;
    }
    await logAudit({
      user, action: AUDIT.GRADE_UPDATED, entity: "GRADE", entityId: id,
      before: { name: g.name, code: g.code, stage: g.stage },
      after: { ...data, ...(next !== null ? { counterNext: next } : {}) },
    });
    return ok({ ok: true, next });
  }

  if (body.type === "subject") {
    if (body.name?.trim()) {
      const s = await db.subject.findFirst({ where: { id, centerId: user.centerId } });
      if (!s) throw new ApiError("المادة مش موجودة.", 404);
      await db.subject.update({ where: { id }, data: { name: body.name.trim() } });
      await logAudit({ user, action: AUDIT.SUBJECT_CREATED, entity: "SUBJECT", entityId: id, after: { name: body.name.trim() } });
      return ok({ ok: true });
    }
  }

  if (body.type === "grade") {
    if (body.name?.trim()) {
      const g = await db.grade.findFirst({ where: { id, centerId: user.centerId } });
      if (!g) throw new ApiError("المرحلة مش موجودة.", 404);
      await db.grade.update({ where: { id }, data: { name: body.name.trim() } });
      await logAudit({ user, action: AUDIT.GRADE_UPDATED, entity: "GRADE", entityId: id, after: { name: body.name.trim() } });
      return ok({ ok: true });
    }
  }

  throw new ApiError("نوع العنصر مش معروف.");
});

/** DELETE /api/academics?type=&id= — deactivate (manager; safe: keeps history) */
export const DELETE = handler(async (req: Request) => {
  const user = await requireManager();
  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? "";
  const id = url.searchParams.get("id") ?? "";

  if (type === "group") {
    const group = await db.group.findFirst({ where: { id, centerId: user.centerId }, include: { _count: { select: { students: true } } } });
    if (!group) throw new ApiError("المجموعة مش موجودة.", 404);
    if (group._count.students > 0) throw new ApiError("المجموعة دي فيها طلاب مسجلين — مينفعش تتمسح. انقل الطلاب الأول.");
    await db.group.update({ where: { id }, data: { isActive: false } });
    bumpScheduleCache(user.centerId); // المجموعة طلعت من الجدول — إبطال فوري
    await logAudit({ user, action: AUDIT.GROUP_UPDATED, entity: "GROUP", entityId: id, after: { isActive: false } });
    return ok({ ok: true });
  }
  if (type === "teacher") {
    const teacher = await db.teacher.findFirst({ where: { id, centerId: user.centerId }, include: { _count: { select: { groups: true } } } });
    if (!teacher) throw new ApiError("المدرس مش موجود.", 404);
    if (teacher._count.groups > 0) throw new ApiError("المدرس ده مربوط بمجموعات — انقله من المجموعات الأول.");
    await db.teacher.update({ where: { id }, data: { isActive: false } });
    return ok({ ok: true });
  }
  throw new ApiError("النوع ده مينفعش يتمسح.");
});
