import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, requireManager, ApiError } from "@/lib/auth";
import { advanceGradeCounter } from "@/lib/student-codes";
import { logAudit, AUDIT } from "@/lib/audit";
import { toPiastres, cleanRaw } from "@/lib/normalize";
import { generateTeacherCode } from "@/lib/teacher-auth";
import { bumpScheduleCache } from "@/lib/schedule-cache";
import { createGroup, setTeacherScope, applyTeacherScopeInTx, createGroupInTx } from "@/lib/academic";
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

  const [grades, subjects, teachers, groups, counters, teacherUsers, stages, streams, subjectGrades, teacherScopeRows, teacherSubjectRows, rooms] = await Promise.all([
    db.grade.findMany({ where: { centerId: user.centerId }, orderBy: { order: "asc" } }),
    db.subject.findMany({ where: { centerId: user.centerId }, orderBy: [{ order: "asc" }, { name: "asc" }] }),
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
    // ===== Batch 2 — النموذج المترابط للواجهات =====
    db.stage.findMany({ where: { centerId: user.centerId }, orderBy: { order: "asc" } }),
    db.stream.findMany({ where: { centerId: user.centerId }, orderBy: [{ order: "asc" }, { name: "asc" }] }),
    db.subjectGrade.findMany({
      where: { centerId: user.centerId },
      orderBy: { order: "asc" },
      select: {
        id: true, gradeId: true, subjectId: true, streamId: true,
        counted: true, marks: true, periods: true, isOffered: true, electiveGroup: true, order: true,
      },
    }),
    db.teacherGrade.findMany({ where: { centerId: user.centerId }, select: { teacherId: true, gradeId: true } }),
    db.teacherSubject.findMany({ where: { centerId: user.centerId }, select: { teacherId: true, subjectId: true } }),
    db.room.findMany({ where: { centerId: user.centerId, isActive: true }, orderBy: { order: "asc" }, select: { id: true, name: true, capacity: true } }),
  ]);
  const teacherIdsWithUser = new Set(teacherUsers.map((u) => u.teacherRefId as string));

  return ok({
    grades: grades.map((g) => ({ id: g.id, name: g.name, order: g.order, code: g.code, stage: g.stage })),
    counters: Object.fromEntries(counters.map((c) => [c.gradeId, c.next])),
    subjects: subjects.map((s) => ({ id: s.id, name: s.name, key: s.key, isActive: s.isActive, order: s.order })),
    // ===== Batch 2 — النموذج المترابط =====
    stages: stages.map((s) => ({ id: s.id, name: s.name, code: s.code, order: s.order })),
    // شعب كل صف — قايمة «الشعبة» بتختار لوحدها لما يكون فيه واحدة بس
    streamsByGrade: streams.reduce<Record<string, { id: string; key: string; name: string; system: string | null; isActive: boolean }[]>>((acc, s) => {
      (acc[s.gradeId] ??= []).push({ id: s.id, key: s.key, name: s.name, system: s.system, isActive: s.isActive });
      return acc;
    }, {}),
    // مصفوفة الصف→مادة — فلتر المادة/المدرس/المجموعة في كل الشاشات
    subjectGrades: subjectGrades.map((r) => ({
      id: r.id, gradeId: r.gradeId, subjectId: r.subjectId, streamId: r.streamId,
      counted: r.counted, marks: r.marks, periods: r.periods,
      isOffered: r.isOffered, electiveGroup: r.electiveGroup, order: r.order,
    })),
    // نطاق كل مدرس — بطاقة «رياضيات — إعدادي وثانوي — عربي» وفلتر إنشاء المجموعات
    teacherScopes: teacherScopeRows.reduce<Record<string, string[]>>((acc, r) => {
      (acc[r.teacherId] ??= []).push(r.gradeId);
      return acc;
    }, {}),
    teacherSubjectScopes: teacherSubjectRows.reduce<Record<string, string[]>>((acc, r) => {
      (acc[r.teacherId] ??= []).push(r.subjectId);
      return acc;
    }, {}),
    rooms: rooms.map((r) => ({ id: r.id, name: r.name, capacity: r.capacity })),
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
      installments: g.installments,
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
  installments?: number | null; // بنود المالك 28/12 — عدد أقساط سعر الحصة
  gradeGroups?: { gradeId: string; price: number; teacherRate?: number | null; installments?: number | null; slots: { dayOfWeek: unknown; start: unknown; end: unknown }[] }[];
  // بنود المالك 28/12 (الجزء التاني بند ٣): تفاصيل المادة + صفوفها
  gradeIds?: string[]; counted?: boolean; marks?: number | null; periods?: number | null; electiveGroup?: string | null; isOffered?: boolean;
  whatsapp?: string; // لينك جروب واتساب أولياء الأمور (فاضي = مسح)
  codes?: string[]; // §7 أكواد المجموعة (متعددة) — فريدة داخل السنتر
  capacity?: number | null; // §8 سعة المجموعة (عدد المقاعد — null = بدون حد)
  // Batch 2: مواعيد المجموعة الإجبارية (يوم 0..6 + وقت HH:MM) — مجموعة من غير وقت = رفض
  slots?: { dayOfWeek: number; start: string; end: string }[];
  roomId?: string | null;
  // teacher — نطاق المدرس (Batch 2 §5): صفوف + مواد + شعب + قسم لغوي
  grades?: string[];
  subjectIds?: string[];
  streamKeys?: string[];
  languageSection?: string; // ARABIC | ENGLISH | BOTH
  phone?: string;
  regenCode?: boolean; // توليد كود جديد لبورتال المدرس
  // grade
  code?: string; // بادئة كود المرحلة (مثال: 11 / 21 / 91 — أمثلة مش قيم ثابتة)
  stage?: string; // المرحلة التعليمية: ابتدائي | إعدادي | ثانوي | أخرى
  nextSeq?: number; // إزاحة عدّاد الأكواد الهرمية للأمام فقط (إدارة المدير)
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
    // بنود المالك 28/12 (الجزء التاني بند ٣): المادة بتتكريت بصفوفها وتفاصيلها —
    // مفيش مادة معلّقة من غير صف. لو موجودة بالاسم → بنضيف لها الصفوف بدل التكرار
    // (نفس منطق «المادة سجل واحد» في كومنت السكيما).
    const gradeIds = [...new Set((Array.isArray(body.gradeIds) ? body.gradeIds : []).map(String))].filter(Boolean);
    if (gradeIds.length === 0) {
      throw new ApiError("المادة لازم صف واحد على الأقل — اختار المرحلة/الصفوف اللي بتتدرّس فيها.", 422);
    }
    const grades = await db.grade.findMany({ where: { centerId: user.centerId, id: { in: gradeIds } }, select: { id: true, name: true } });
    if (grades.length !== gradeIds.length) throw new ApiError("فيه صف من المختارة مش موجود في السنتر.", 422);

    const counted = body.counted === undefined ? true : body.counted === true;
    const marks = body.marks == null || Number(body.marks) <= 0 ? null : Math.round(Number(body.marks));
    const periods = body.periods == null || Number(body.periods) <= 0 ? null : Math.round(Number(body.periods));
    const electiveGroup = body.electiveGroup ? String(body.electiveGroup).trim().slice(0, 40) : null;
    const isOffered = body.isOffered === undefined ? true : body.isOffered === true;

    const created = await db.$transaction(async (tx) => {
      let subject = await tx.subject.findFirst({ where: { centerId: user.centerId, name } });
      let isNew = false;
      if (!subject) {
        subject = await tx.subject.create({ data: { centerId: user.centerId, name } });
        isNew = true;
      }
      // صف SubjectGrade لكل صف مختار — السطر الموجود بيتحدث تفاصيله (idempotent)
      for (const gid of gradeIds) {
        const existing = await tx.subjectGrade.findFirst({
          where: { centerId: user.centerId, gradeId: gid, subjectId: subject!.id, streamId: null },
        });
        if (existing) {
          await tx.subjectGrade.update({
            where: { id: existing.id },
            data: { counted, marks, periods, electiveGroup, isOffered },
          });
        } else {
          await tx.subjectGrade.create({
            data: { centerId: user.centerId, gradeId: gid, subjectId: subject!.id, counted, marks, periods, electiveGroup, isOffered },
          });
        }
      }
      return { subject, isNew };
    });

    await logAudit({
      user, action: AUDIT.SUBJECT_CREATED, entity: "SUBJECT", entityId: created.subject.id,
      after: { name, isNew: created.isNew, grades: gradeIds.length, counted, marks, periods, electiveGroup, isOffered },
    });
    return ok({ subject: { id: created.subject.id }, isNew: created.isNew }, { status: 201 });
  }

  if (body.type === "teacher") {
    const loginCode = await generateTeacherCode(user.centerId);
    // بنود المالك 28/12 (بند ١): «مدرس جديد» بمجموعته لكل صف في معاملة واحدة —
    // لكل صف مختار: سعر الحصة + عدد الأقساط (اختياري) + مواعيد المحاضرات.
    // المدرس + النطاق + مجموعة لكل صف عبر createGroupInTx (فحص تعارض المدرس/القاعة
    // يفضل في مكان واحد) + سلوت لكل موعد — مفيش حفظ ناقص: صف من غير سعر أو موعد بيرفض.
    const gradeGroups = Array.isArray(body.gradeGroups) ? body.gradeGroups : null;
    const actor = { id: user.id, name: user.name, centerId: user.centerId };
    if (gradeGroups && gradeGroups.length > 0) {
      const grades = Array.isArray(body.grades) ? body.grades.map(String) : [];
      const normalized = gradeGroups.map((g: { gradeId?: unknown; price?: unknown; teacherRate?: unknown; installments?: unknown; slots?: unknown }) => {
        const gid = String(g.gradeId ?? "");
        const priceEgp = Number(g.price ?? 0);
        if (!gid) throw new ApiError("فيه صف من المختارة من غير تحديد — راجع الخطوة التانية.", 422);
        if (!Number.isFinite(priceEgp) || priceEgp <= 0) throw new ApiError(`اكتب سعر الحصة لكل صف — فيه صف من غير سعر.`, 422);
        if (priceEgp > 2000) throw new ApiError("سعر الحصة كبير بشكل غير منطقي — راجعه.", 422);
        const slots = Array.isArray(g.slots) ? g.slots : [];
        if (slots.length === 0) throw new ApiError(`لازم موعد واحد على الأقل لكل صف — فيه صف من غير موعد.`, 422);
        const inst = g.installments == null || String(g.installments).trim() === "" ? null : Number(g.installments);
        if (inst !== null && (!Number.isInteger(inst) || inst < 1)) {
          throw new ApiError("عدد الأقساط لازم رقم من 1 — أو سيبه فاضي.", 422);
        }
        const rateEgp = Number(g.teacherRate ?? 0);
        return {
          gradeId: gid, pricePi: toPiastres(priceEgp), installments: inst, slots,
          teacherRatePi: rateEgp > 0 ? toPiastres(rateEgp) : null,
        };
      });
      const missing = grades.filter((gid) => !normalized.some((n: { gradeId: string }) => n.gradeId === gid));
      if (missing.length > 0) throw new ApiError("فيه صف مختار من غير سعر ومواعيد — كمّل تفاصيله.", 422);

      const created = await db.$transaction(async (tx) => {
        const teacher = await tx.teacher.create({
          data: { centerId: user.centerId, name, phone: cleanRaw(String(body.phone ?? "")) || null, loginCode },
        });
        await applyTeacherScopeInTx(tx, user.centerId, teacher.id, {
          grades: Array.isArray(body.grades) ? body.grades.map(String) : [],
          subjects: Array.isArray(body.subjectIds) ? body.subjectIds.map(String) : [],
          streams: Array.isArray(body.streamKeys) ? body.streamKeys.map(String) : [],
          languageSection: String(body.languageSection ?? ""),
        });
        const groupsMade: { name: string; auditAfter: Record<string, unknown> }[] = [];
        for (const g of normalized) {
          const res = await createGroupInTx(tx, user.centerId, {
            gradeId: g.gradeId,
            subjectId: String(body.subjectIds?.[0] ?? ""),
            teacherId: teacher.id,
            slots: g.slots,
            price: g.pricePi,
            teacherPercent: Number(body.teacherPercent ?? 50),
            installments: g.installments,
            teacherRatePerSession: g.teacherRatePi,
          }, actor);
          groupsMade.push({ name: res.name, auditAfter: res.auditAfter });
        }
        return { teacher, groupsMade };
      }, { timeout: 20_000 }); // معاملة المدرس الويزارد: مدرس + نطاق + فحص تعارض لكل مجموعة
      // التدقيق بعد المعاملة (ممنوع db العام جوه معاملة) — كل مجموعة بسطرها
      for (const g of created.groupsMade) {
        await logAudit({ user, action: AUDIT.GROUP_CREATED, entity: "GROUP", after: g.auditAfter, reason: "من معاملة «مدرس جديد»" }).catch(() => {});
      }
      await logAudit({ user, action: AUDIT.TEACHER_CREATED, entity: "TEACHER", entityId: created.teacher.id, after: { event: "teacher-with-groups", groups: created.groupsMade.length } });
      bumpScheduleCache(user.centerId); // مجموعات جديدة بمواعيدها — الجدول بيتحدث فورًا
      return ok({ teacher: { id: created.teacher.id, loginCode }, groups: created.groupsMade.length }, { status: 201 });
    }
    // المسار القديم (من غير تفاصيل الصفوف) زي ما هو — التوافق مع أي مستدعي قديم
    const teacher = await db.teacher.create({
      data: { centerId: user.centerId, name, phone: cleanRaw(String(body.phone ?? "")) || null, loginCode },
    });
    // نطاق المدرس (Batch 2 §5.3): صفوف + مواد + شعب + قسم لغوي في معاملة واحدة —
    // رفض أي زوج غير صحيح قبل أي كتابة («فيزياء لأولى ابتدائي» مستحيلة).
    await setTeacherScope(user.centerId, teacher.id, {
      grades: Array.isArray(body.grades) ? body.grades.map(String) : [],
      subjects: Array.isArray(body.subjectIds) ? body.subjectIds.map(String) : [],
      streams: Array.isArray(body.streamKeys) ? body.streamKeys.map(String) : [],
      languageSection: String(body.languageSection ?? ""),
    }, actor);
    // التدقيق أنواع وIDs بس — الكود نفسه عمره ما يتسجل (موافقة المالك 2026-12-01)
    await logAudit({ user, action: AUDIT.TEACHER_CREATED, entity: "TEACHER", entityId: teacher.id, after: { event: "teacher-code-issued" } });
    return ok({ teacher: { id: teacher.id, loginCode } }, { status: 201 });
  }

  if (body.type === "group") {
    // Batch 2 §6.2 — القواعد كلها سيرفريًا عبر createGroup():
    // مادة معروضة في الصف (subjectGrade) + مدرس إجباري من نطاقه + موعد إجباري
    // + فحص تعارض مدرس/قاعة (409) + group+slot في معاملة واحدة.
    const price = toPiastres(Number(body.price ?? 0));
    if (price <= 0) throw new ApiError("سعر الحصة لازم يكون أكبر من صفر.");
    if (price > toPiastres(2000)) throw new ApiError("سعر الحصة كبير بشكل غير منطقي — راجعه.");

    const capacity = parseCapacity(body.capacity);
    const res = await createGroup(user.centerId, {
      gradeId: String(body.gradeId ?? ""),
      subjectId: String(body.subjectId ?? ""),
      teacherId: String(body.teacherId ?? ""),
      slots: Array.isArray(body.slots) ? body.slots : [],
      roomId: body.roomId ?? null,
      streamId: body.streamId ?? null,
      price,
      teacherPercent: Number(body.teacherPercent ?? 50),
      ...(body.installments != null && Number(body.installments) > 0 ? { installments: Number(body.installments) } : {}),
      name,
      whatsappUrl: normalizeWhatsapp(body.whatsapp),
      ...(capacity !== undefined ? { capacity } : {}),
    }, { id: user.id, name: user.name, centerId: user.centerId });
    // §7 أكواد المجموعة — فريدة داخل السنتر (بتترفض برسالة واضحة لو مكررة)
    await syncGroupCodes(user.centerId, res.groupId, body.codes);
    bumpScheduleCache(user.centerId); // الجدول بيتحدّث فورًا — المجموعة اتولدت بسلوتاتها
    return ok({ group: { id: res.groupId } }, { status: 201 });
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
    if (body.installments !== undefined) {
      const inst = body.installments == null || body.installments <= 0 ? null : Math.round(Number(body.installments));
      if (inst !== null && (inst < 1 || inst > 36)) throw new ApiError("عدد الأقساط لازم رقم من 1 لـ 36.", 422);
      data.installments = inst;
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
    // نطاق المدرس (Batch 2) — تبعت الصفوف والمواد كاملة = استبدال النطاق كله
    // بفحص التماسك (المادة معروضة في صف مختار + الشعب للصفوف الثانوية بس)
    if (Array.isArray(body.grades) || Array.isArray(body.subjectIds) || body.languageSection !== undefined) {
      await setTeacherScope(user.centerId, id, {
        grades: Array.isArray(body.grades) ? body.grades.map(String) : [],
        subjects: Array.isArray(body.subjectIds) ? body.subjectIds.map(String) : [],
        streams: Array.isArray(body.streamKeys) ? body.streamKeys.map(String) : [],
        languageSection: String(body.languageSection ?? ""),
      }, { id: user.id, name: user.name, centerId: user.centerId });
    }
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
