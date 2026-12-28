/* ============================================================
   academic.ts — المسار الوحيد المسموح للكتابة على السلم الأكاديمي (Batch 2 §7.3)
   ------------------------------------------------------------
   «قاعدة بيانات مترابطة بالكامل»: كل شاشة بتعدّي من هنا — مفيش راوت
   بيكتب Grade/Stream/SubjectGrade/Teacher scope/Group/StudentSubject
   مباشرة. كل helper:
   - بيتحقق من كل الشرط السيرفري (مش بتاع الواجهة) وبرسالة عربية واضحة
   - بيكتب في معاملة واحدة (مفيش نصف مدرس ولا مجموعة من غير موعد)
   - بيكتب سطر تدقيق واحد بقادِم الطلب
   - بيرجع نتيجة معمولة النوع (typed result)
============================================================ */
import { db } from "@/lib/db";
import { ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import type { Prisma } from "@prisma/client";

/* ============================================================
   أدوات زمنية مشتركة (startMin/endMin — مصدر الحقيقة الجديد)
============================================================ */

/** "HH:MM" → دقائق من منتصف الليل 0..1439 — أي حاجة تانية تترفض */
export function hhmmToMin(raw: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw ?? "").trim());
  if (!m) throw new ApiError("الوقت لازم يكون بصيغة HH:MM (مثال: 16:30).", 422);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new ApiError("الوقت مش صح — ساعة 0..23 ودقيقة 0..59.", 422);
  return h * 60 + min;
}

/** دقائق من منتصف الليل → "HH:MM" */
export function minToHHmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

export type SlotInput = { dayOfWeek: number; startMin: number; endMin: number };

/** تطبيع وفحص سلوت واحد: يوم 0..6، وقت 0..1439، المدة 30..240 دقيقة، النهاية بعد البداية */
export function normalizeSlot(raw: { dayOfWeek: unknown; start: unknown; end: unknown }): SlotInput {
  const dayOfWeek = Number(raw.dayOfWeek);
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    throw new ApiError("اختار اليوم من الأسبوع (الأحد..السبت).", 422);
  }
  const startMin = typeof raw.start === "string" && raw.start.includes(":") ? hhmmToMin(raw.start as string) : Number(raw.start);
  const endMin = typeof raw.end === "string" && raw.end.includes(":") ? hhmmToMin(raw.end as string) : Number(raw.end);
  for (const [label, v] of [["بداية", startMin], ["نهاية", endMin]] as const) {
    if (!Number.isInteger(v) || v < 0 || v > 1439) throw new ApiError(`وقت ${label} الحصة لازم يكون بين 00:00 و 23:59.`, 422);
  }
  if (endMin <= startMin) throw new ApiError("نهاية الحصة لازم تكون بعد بدايتها.", 422);
  const dur = endMin - startMin;
  if (dur < 30 || dur > 240) throw new ApiError(`مدة الحصة لازم تكون من 30 دقيقة لـ 4 ساعات — دي ${dur} دقيقة.`, 422);
  return { dayOfWeek, startMin, endMin };
}

/** تقاطع زمني: [aStart, aEnd) و [bStart, bEnd) */
export function slotsOverlap(aS: number, aE: number, bS: number, bE: number): boolean {
  return aS < bE && bS < aE;
}

/* ============================================================
   1) resolveSubjectGrade — «المادة دي بتُدرَّس في الصف ده بأي شعبة؟»
============================================================ */

export type SubjectGradeRef = {
  id: string;
  gradeId: string;
  subjectId: string;
  streamId: string | null;
  isOffered: boolean;
  electiveGroup: string | null;
};

/**
 * لقطة (صف × مادة × شعبة؟): لو streamId محدد بنفضّل التطابق التام ثم سطر
 * «كل الشعب»، ولو مش محدد بنفضّل سطر كل الشعب. المادة المخفية (isOffered=false)
 * تترفض بنفس رسالة غير الموجود — مفيش فرق معلوماتي يسلّب للطالب.
 */
export async function resolveSubjectGrade(
  centerId: string,
  gradeId: string,
  subjectId: string,
  streamId?: string | null,
): Promise<SubjectGradeRef> {
  return resolveSubjectGradeTx(db, centerId, gradeId, subjectId, streamId);
}

/** نفس الفحص جوه معاملة مُمرّرة — لمسارات الحفظ المجمّع (مدرس جديد بمجموعاته) */
export async function resolveSubjectGradeTx(
  db: Prisma.TransactionClient,
  centerId: string,
  gradeId: string,
  subjectId: string,
  streamId?: string | null,
): Promise<SubjectGradeRef> {
  const rows = await db.subjectGrade.findMany({
    where: { centerId, gradeId, subjectId, isOffered: true },
    select: { id: true, gradeId: true, subjectId: true, streamId: true, isOffered: true, electiveGroup: true },
  });
  const exact = streamId ? rows.find((r) => r.streamId === streamId) : undefined;
  const anyStream = rows.find((r) => r.streamId === null);
  const hit = exact ?? anyStream;
  if (!hit) {
    // رسالة أدق: المادة موجودة في الصف بس مقيدة بشعب — مطلوب اختيار الشعبة الأول
    if (rows.length > 0) {
      throw new ApiError("المادة دي بتُدرَّس في الصف ده على شعب محددة — اختار الشعبة الأول.", 422);
    }
    throw new ApiError("المادة دي مش بتُدرَّس في الصف ده (أو مش مفعّلة للتسجيل).", 422);
  }
  return hit as SubjectGradeRef;
}

/* ============================================================
   2) setTeacherScope — نطاق المدرس كامل في معاملة واحدة
============================================================ */

export type TeacherScopeInput = {
  grades: string[];
  subjects: string[];
  streams?: string[];
  languageSection: string; // ARABIC | ENGLISH | BOTH
};

/**
 * قواعد التماسك (كلها سيرفريًا):
 * - صفوف ومواد وشعب مملوكة للسنتر + صف واحد ومادة واحدة على الأقل
 * - أي مادة لازم تكون معروضة في واحد على الأقل من صفوفه (SubjectGrade isOffered)
 * - الشعب للصفوف الثانوية المختارة بس — و«عام» مسموحة دايمًا (كل الشعب)
 * - القسم اللغوي ARABIC | ENGLISH | BOTH
 */
export async function setTeacherScope(
  centerId: string,
  teacherId: string,
  input: TeacherScopeInput,
  actor?: { id: string; name: string; centerId: string | null },
): Promise<{ grades: number; subjects: number; streams: number }> {
  const res = await db.$transaction((tx) => applyTeacherScopeInTx(tx, centerId, teacherId, input));
  await logAudit({
    user: actor ?? { id: "system", name: "النظام", centerId },
    action: AUDIT.TEACHER_CREATED,
    entity: "TEACHER",
    entityId: teacherId,
    after: { scope: res },
  });
  return res;
}

/** نفس القواعد جوه معاملة مُمرّرة — لمسار «مدرس جديد + نطاقه + مجموعاته» في معاملة واحدة */
export async function applyTeacherScopeInTx(
  tx: Prisma.TransactionClient,
  centerId: string,
  teacherId: string,
  input: TeacherScopeInput,
): Promise<{ grades: number; subjects: number; streams: number }> {
  const section = String(input.languageSection ?? "").toUpperCase();
  if (!["ARABIC", "ENGLISH", "BOTH"].includes(section)) {
    throw new ApiError("اختار القسم اللغوي: عربي أو إنجليزي أو الاثنين.", 422);
  }
  const gradeIds = [...new Set(input.grades.map(String))].filter(Boolean);
  const subjectIds = [...new Set(input.subjects.map(String))].filter(Boolean);
  const streamKeys = [...new Set((input.streams ?? []).map((s) => String(s).trim()).filter(Boolean))];
  if (gradeIds.length === 0) throw new ApiError("اختار صف واحد على الأقل للمدرس.", 422);
  if (subjectIds.length === 0) throw new ApiError("اختار مادة واحدة على الأقل للمدرس.", 422);

  const teacher = await tx.teacher.findFirst({ where: { id: teacherId, centerId }, select: { id: true, name: true } });
  if (!teacher) throw new ApiError("المدرس مش موجود في السنتر.", 404);

  const grades = await tx.grade.findMany({
    where: { centerId, id: { in: gradeIds } },
    select: { id: true, name: true, order: true, stageRef: { select: { order: true, name: true } } },
  });
  if (grades.length !== gradeIds.length) throw new ApiError("فيه صف من المختارة مش موجود في السنتر.", 422);

  // المواد لازم تكون معروضة في صف مختار على الأقل — القاعدة اللي بتمنع «فيزياء لأولى ابتدائي».
  // تحلّف ذكي للسنترات القديمة: لو مفيش أي مصفوفة مواد لأي صف من المختارة
  // (سنتر قبل البذر) الفحص بيتخطى — أول مصفوفة تيجي للصف يشتدّ الفحص عليه.
  const matrixCount = await tx.subjectGrade.count({ where: { centerId, gradeId: { in: gradeIds } } });
  if (matrixCount > 0) {
    const offered = await tx.subjectGrade.findMany({
      where: { centerId, subjectId: { in: subjectIds }, gradeId: { in: gradeIds }, isOffered: true },
      select: { subjectId: true, subject: { select: { name: true } } },
    });
    const offeredSet = new Set(offered.map((o) => o.subjectId));
    const missing = subjectIds.filter((s) => !offeredSet.has(s));
    if (missing.length > 0) {
      const names = await tx.subject.findMany({ where: { id: { in: missing } }, select: { name: true } });
      throw new ApiError(`${names.map((n) => n.name).join("، ")} مش بتُدرَّس في الصفوف المختارة — راجع الصفوف أو المواد.`, 422);
    }
  }

  // الشعب: للصفوف الثانوية المختارة بس — وأي «عام/general» مسموحة (كل الشعب)
  const secondaryGrades = grades.filter((g) => (g.stageRef?.order ?? 0) >= 3);
  const streamIds: string[] = [];
  if (secondaryGrades.length > 0) {
    const secondaryGradeIds = secondaryGrades.map((g) => g.id);
    const streams = await tx.stream.findMany({
      where: { centerId, gradeId: { in: secondaryGradeIds }, isActive: true },
      select: { id: true, key: true, name: true, gradeId: true },
    });
    if (streamKeys.length === 0) {
      throw new ApiError("اختار الشعبة للمدرس (ثانوي لازم شعبة — و«عام» معناها كل الشعب).", 422);
    }
    const general = streams.find((s) => s.key === "general");
    if (!streamKeys.includes("general")) {
      const wanted = streams.filter((s) => streamKeys.includes(s.key));
      if (wanted.length === 0) {
        throw new ApiError("الشعب المختارة مش من صفوف المدرس الثانوية.", 422);
      }
      streamIds.push(...wanted.map((s) => s.id));
    } else if (general) {
      streamIds.push(general.id);
    }
  } else if (streamKeys.length > 0) {
    throw new ApiError("الشعب بتخص الصفوف الثانوية بس — شيلها أو ضيف صف ثانوي.", 422);
  }

  await tx.teacher.update({ where: { id: teacherId }, data: { languageSection: section } });
  await tx.teacherGrade.deleteMany({ where: { teacherId } });
  await tx.teacherSubject.deleteMany({ where: { teacherId } });
  await tx.teacherStream.deleteMany({ where: { teacherId } });
  await tx.teacherGrade.createMany({ data: gradeIds.map((gradeId) => ({ centerId, teacherId, gradeId })) });
  await tx.teacherSubject.createMany({ data: subjectIds.map((subjectId) => ({ centerId, teacherId, subjectId })) });
  if (streamIds.length > 0) {
    await tx.teacherStream.createMany({ data: streamIds.map((streamId) => ({ centerId, teacherId, streamId })) });
  }

  return { grades: gradeIds.length, subjects: subjectIds.length, streams: streamIds.length };
}

/** سطر بطاقة المدرس: «رياضيات — إعدادي وثانوي — عربي» — مشتق، مش مخزن */
export function describeTeacherScope(
  subjectNames: string[],
  stageNames: string[],
  languageSection: string | null,
): string {
  const sectionLabel = languageSection === "ARABIC" ? "عربي" : languageSection === "ENGLISH" ? "إنجليزي" : languageSection === "BOTH" ? "عربي وإنجليزي" : "غير مكتمل";
  return `${subjectNames.join("، ") || "بدون مواد"} — ${stageNames.join(" و") || "بدون صفوف"} — ${sectionLabel}`;
}

/* ============================================================
   3) createGroup — مجموعة + أول موعد لها في معاملة واحدة
============================================================ */

export type CreateGroupInput = {
  gradeId: string;
  subjectId: string;
  teacherId: string;
  slots: { dayOfWeek: unknown; start: unknown; end: unknown }[];
  roomId?: string | null;
  price: number; // piastres
  teacherPercent?: number;
  name?: string;
  capacity?: number | null;
  whatsappUrl?: string | null;
  // بنود المالك 28/12: عدد الأقساط اللي سعر الحصة بتتقسم عليهم — null/undefined = من غير أقساط
  installments?: number | null;
  // الجزء التاني بند ٥: أجر المدرس بالحصة بالقروش — null = النسبة القديمة (بيانات قديمة زي ما هي)
  teacherRatePerSession?: number | null;
  codes?: string[];
  streamId?: string | null;
};

const DAY_NAMES = ["الأحد", "الإتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];

/**
 * القواعد المفروضة سيرفريًا (brief §6.2):
 * - ممنوع مجموعة بدون مادة معروضة في الصف + مدرس + موعد واحد على الأقل
 * - المدرس لازم يدرّس المادة في الصف ده (نطاقه) وشعبة الصف ضمن شعبه
 * - مفيش تعارض زمني لنفس المدرس/القاعة/المجموعة — 409 باسم المجموعة المتعارضة
 * - gradeId/subjectId بيتكتبوا من subjectGrade نفسها — مش من العميل
 */
export async function createGroup(
  centerId: string,
  input: CreateGroupInput,
  actor?: { id: string; name: string; centerId: string | null },
): Promise<{ groupId: string; name: string; slotCount: number; auditAfter: Record<string, unknown> }> {
  // الغلاف: نفس القواعد جوه معاملة واحدة — والقلب createGroupInTx بتقبل معاملة جاهزة
  // عشان مسارات زي «مدرس جديد بمجموعاته» تقدر تحفظ المدرس + النطاق + كل المجموعات
  // في معاملة واحدة من غير معاملة جوه معاملة (P2028).
  return db.$transaction((tx) => createGroupInTx(tx, centerId, input, actor)).then(async (res) => {
    // التدقيق بعد المعاملة — ممنوع كتابة بالـdb العام جوه معاملة (انسحاق SQLite)
    await logAudit({
      user: actor ?? { id: "system", name: "النظام", centerId },
      action: AUDIT.GROUP_CREATED,
      entity: "GROUP",
      entityId: res.groupId,
      after: res.auditAfter,
    }).catch(() => {});
    return res;
  });
}

export async function createGroupInTx(
  tx: Prisma.TransactionClient,
  centerId: string,
  input: CreateGroupInput,
  actor?: { id: string; name: string; centerId: string | null },
): Promise<{ groupId: string; name: string; slotCount: number; auditAfter: Record<string, unknown> }> {
  // كل القراءات والكتابة على الـtx المُمرّر — عشان المسارات اللي عندها معاملة
  // أعلى (مدرس جديد بمجموعاته) تفضل كلها في نفس المعاملة.
  const grade = await tx.grade.findFirst({ where: { id: input.gradeId, centerId }, select: { id: true, name: true } });
  if (!grade) throw new ApiError("اختار الصف.", 422);
  const subject = await tx.subject.findFirst({ where: { id: input.subjectId, centerId }, select: { id: true, name: true, isActive: true } });
  if (!subject || !subject.isActive) throw new ApiError("اختار المادة.", 422);
  const teacher = await tx.teacher.findFirst({ where: { id: input.teacherId, centerId, isActive: true }, select: { id: true, name: true } });
  if (!teacher) throw new ApiError("لازم تختار مدرس للمجموعة.", 422);

  if (input.price <= 0) throw new ApiError("سعر الحصة لازم يكون أكبر من صفر.", 422);
  const pct = input.teacherPercent ?? 50;
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new ApiError("نسبة المدرس لازم تكون من 0 لـ 100.", 422);
  // أقساط المالك 28/12: رقم صحيح ≥ 1 أو null (من غير أقساط)
  const installments = input.installments == null ? null : Math.round(Number(input.installments));
  if (installments !== null && (!Number.isInteger(installments) || installments < 1 || installments > 36)) {
    throw new ApiError("عدد الأقساط لازم رقم من 1 لـ 36 — أو سيبه فاضي لو مفيش تقسيم.", 422);
  }

  const slots = (input.slots ?? []).map(normalizeSlot);
  if (slots.length === 0) throw new ApiError("لازم وقت للمجموعة — حدد اليوم ووقت البداية والنهاية.", 422);

  // صلة المادة×الصف: لو الصف لسه من غير أي مصفوفة (سنتر قديم قبل البذر)
  // بننشئ سطر «كل الشعب» للمادة من غير اختراع منهج — أول مصفوفة تيجي للصف
  // يبقى الحكم صارم («المادة دي مش بتُدرَّس في الصف ده»).
  const gradeMatrixCount = await tx.subjectGrade.count({ where: { centerId, gradeId: grade.id } });
  let subjectGrade: SubjectGradeRef;
  if (gradeMatrixCount === 0) {
    subjectGrade = await tx.subjectGrade.create({
      data: { centerId, gradeId: grade.id, subjectId: subject.id, isOffered: true },
      select: { id: true, gradeId: true, subjectId: true, streamId: true, isOffered: true, electiveGroup: true },
    });
  } else {
    subjectGrade = await resolveSubjectGradeTx(tx, centerId, grade.id, subject.id, input.streamId ?? null);
  }

  // نطاق المدرس: بيدرّس المادة في الصف ده؟ — للمدرس «غير المكتمل» (من قبل
  // البذر، مفيش نطاق له خالص) بنتحلّف زي السلوك القديم بدل ما نكسر شغله،
  // وبنسيبه في شاشة صحة البيانات عشان الاستقبال يكمله.
  const [scopeGradeCount, scopeSubjectCount, teachesGrade] = await Promise.all([
    tx.teacherGrade.count({ where: { centerId, teacherId: teacher.id } }),
    tx.teacherSubject.count({ where: { centerId, teacherId: teacher.id } }),
    tx.teacherGrade.findFirst({ where: { centerId, teacherId: teacher.id, gradeId: grade.id } }),
  ]);
  if (scopeGradeCount > 0 || scopeSubjectCount > 0) {
    const teachesSubject = await tx.teacherSubject.findFirst({
      where: { centerId, teacherId: teacher.id, subjectId: subject.id },
    });
    if (!teachesSubject || !teachesGrade) {
      throw new ApiError(`المدرس ده مش بيدرّس ${subject.name} في ${grade.name}.`, 422);
    }
    // شعبة الصف ضمن شعب المدرس (أو مدرس «عام» بيدرّس الكل)
    if (subjectGrade.streamId) {
      const [teacherHasStream, teacherGeneral] = await Promise.all([
        tx.teacherStream.findFirst({ where: { centerId, teacherId: teacher.id, streamId: subjectGrade.streamId } }),
        tx.teacherStream.findFirst({
          where: { centerId, teacherId: teacher.id, stream: { key: "general", gradeId: grade.id } },
        }),
      ]);
      if (!teacherHasStream && !teacherGeneral) {
        throw new ApiError(`المدرس ده مش بيدرّس شعبة المادة المختارة في ${grade.name}.`, 422);
      }
    }
  }

  // القاعة: ملك السنتر وفعالة — وبتتسجل كـFK + label
  let roomLabel: string | null = null;
  if (input.roomId) {
    const room = await tx.room.findFirst({ where: { id: input.roomId, centerId, isActive: true }, select: { id: true, name: true } });
    if (!room) throw new ApiError("القاعة مش موجودة في السنتر.", 422);
    roomLabel = room.name;
  }

  const groupName = (input.name ?? "").trim() ||
    `${subject.name} — ${grade.name} — ${DAY_NAMES[slots[0].dayOfWeek]} ${minToHHmm(slots[0].startMin)}`;

  // التعارض بيتفحص جوه نفس المعاملة عشان مايبقاش سباق بين حفظين في نفس اللحظة
  const conflicts = await tx.scheduleSlot.findMany({
    where: {
      centerId,
      dayOfWeek: { in: [...new Set(slots.map((s) => s.dayOfWeek))] },
      isActive: true,
      OR: [
        { group: { teacherId: teacher.id } },
        ...(input.roomId ? [{ roomId: input.roomId }] : []),
      ],
    },
    select: {
      dayOfWeek: true, startMin: true, endMin: true, startTime: true, endTime: true,
      group: { select: { name: true } },
    },
  });
  for (const want of slots) {
    for (const have of conflicts) {
      if (have.dayOfWeek !== want.dayOfWeek) continue;
      const hS = have.startMin ?? hhmmToMin(have.startTime);
      const hE = have.endMin ?? hhmmToMin(have.endTime);
      if (slotsOverlap(want.startMin, want.endMin, hS, hE)) {
        throw new ApiError(
          `تعارض في المواعيد: المدرس/القاعة محجوزين ${DAY_NAMES[want.dayOfWeek]} ${minToHHmm(hS)}-${minToHHmm(hE)} مع مجموعة «${have.group?.name ?? "أخرى"}».`,
          409,
        );
      }
    }
  }

  const created = await tx.group.create({
    data: {
      centerId,
      name: groupName,
      gradeId: grade.id,
      subjectId: subject.id,
      subjectGradeId: subjectGrade.id,
      teacherId: teacher.id,
      sessionPrice: input.price,
      teacherPercent: pct,
      ...(installments !== null ? { installments } : {}),
      // الجزء التاني بند ٥: snapshot أجر المدرس الثابت على المجموعة
      ...(input.teacherRatePerSession != null ? { teacherRatePerSession: input.teacherRatePerSession } : {}),
      roomId: input.roomId || null,
      room: roomLabel,
      whatsappUrl: input.whatsappUrl || null,
      ...(input.capacity !== undefined && input.capacity !== null ? { capacity: input.capacity } : {}),
    },
    select: { id: true, name: true },
  });
  await tx.scheduleSlot.createMany({
    data: slots.map((s) => ({
      centerId,
      dayOfWeek: s.dayOfWeek,
      startMin: s.startMin,
      endMin: s.endMin,
      startTime: minToHHmm(s.startMin),
      endTime: minToHHmm(s.endMin),
      groupId: created.id,
      roomId: input.roomId || null,
      room: roomLabel,
    })),
  });

  // التدقيق بيرجع للنداء الأعلى (بعد الـcommit) — ممنوع db العام جوه المعاملة
  return {
    groupId: created.id,
    name: created.name,
    slotCount: slots.length,
    auditAfter: {
      name: created.name,
      subject: subject.name,
      grade: grade.name,
      teacher: teacher.name,
      slots: slots.length,
      ...(installments !== null ? { installments } : {}),
      ...(input.teacherRatePerSession != null ? { teacherRatePerSession: input.teacherRatePerSession } : {}),
      subjectGradeId: subjectGrade.id,
    },
  };
}

/* ============================================================
   4) enrollStudent — تسجيل طالب في مادة/مجموعة (المسار الوحيد)
   enrollStudentTx = القلب اللي بيشتغل جوه أي معاملة (الراوتات بتستدعيه
   جوه معاملاتها) — enrollStudent = الغلاف اللي بيفتح معاملة + تدقيق.
============================================================ */

export type EnrollInput = {
  studentId: string;
  /** المادة — إجبارية لو مفيش مجموعة (بتتشق من المجموعة لو متبعتش) */
  subjectId?: string;
  groupId?: string | null;
  /** false = PENDING (التسجيل الذاتي) — true = ACTIVE (الاستقبال) */
  approved?: boolean;
  registeredBy?: string | null;
  streamId?: string | null;
};

/** مسار واحد لتسجيل طالب في مادة/مجموعة — بيكتب StudentSubject + StudentGroup + المرآة */
export async function enrollStudentTx(
  tx: Prisma.TransactionClient,
  centerId: string,
  input: EnrollInput,
): Promise<{ studentGroupId: string | null; status: string; subjectId: string | null }> {
  const student = await tx.student.findFirst({
    where: { id: input.studentId, centerId, status: { not: "ARCHIVED" } },
    select: { id: true, name: true, gradeId: true, streamId: true, grade: { select: { name: true } } },
  });
  if (!student) throw new ApiError("الطالب مش موجود في السنتر.", 404);

  // المجموعة بتشق المادة والسنة — الـgradeId/subjectId عمره ما بيجوا من العميل
  let groupId: string | null = null;
  let status = input.approved ? "ACTIVE" : "PENDING";
  let subjectId = input.subjectId ?? null;

  if (input.groupId) {
    const group = await tx.group.findFirst({
      where: { id: input.groupId, centerId, isActive: true },
      select: {
        id: true, name: true, gradeId: true, subjectId: true, subjectGradeId: true, capacity: true, sessionPrice: true,
        grade: { select: { name: true } },
        subjectGrade: { select: { streamId: true } },
        _count: { select: { students: { where: { status: "ACTIVE", student: { status: "ACTIVE" } } } } },
      },
    });
    if (!group) throw new ApiError("المجموعة مش موجودة أو موقوفة.", 422);
    // قيد الصف (مراجعة 28/12 13:45-٢): الطالب ما ينفعش يتحط في مجموعة مش بتاعة صفه —
    // مرفوض من السيرفر برسالة واضحة في كل مسارات التسجيل (الطالب الجديد بيمر هنا بعد إنشائه).
    // قيد الـDB نفسه (constraint) محتاج migration بنسخة احتياطية — ده الحارس على مستوى كل الكود.
    if (student.gradeId && group.gradeId !== student.gradeId) {
      throw new ApiError(
        `«${student.name}» في «${student.grade?.name ?? "صفه"}» ومجموعة «${group.name}» بتاعة «${group.grade?.name ?? "صف تاني"}» — ممنوع تسجيله في مجموعة صف تاني. اختار مجموعة من صفه.`,
        422,
      );
    }
    subjectId = group.subjectId;
    if (group.capacity != null && group._count.students >= group.capacity) {
      throw new ApiError(`المجموعة «${group.name}» كملت عددها — فيه مجموعات تانية لنفس المادة.`, 409);
    }
    const sg = await tx.studentGroup.upsert({
      where: { studentId_groupId: { studentId: student.id, groupId: group.id } },
      create: {
        centerId,
        studentId: student.id,
        groupId: group.id,
        status,
        registeredBy: input.registeredBy ?? null,
      },
      update: { status },
      select: { id: true },
    });
    groupId = sg.id;
  }

  // المادة بالمصفوفة — لو الطالب من غير صف (سجل قديم) بنكتفى بعضوية المجموعة
  if (student.gradeId && subjectId) {
    const rows = await tx.subjectGrade.findMany({
      where: { centerId, gradeId: student.gradeId, subjectId, isOffered: true },
      select: { id: true, streamId: true },
    });
    const studentStream = input.streamId ?? student.streamId ?? null;
    const hit = (studentStream ? rows.find((r) => r.streamId === studentStream) : undefined) ?? rows.find((r) => r.streamId === null);
    if (hit) {
      await tx.studentSubject.upsert({
        where: { studentId_subjectId: { studentId: student.id, subjectId } },
        create: { centerId, studentId: student.id, subjectId },
        update: {},
        select: { id: true },
      });
    } else if (rows.length === 0) {
      // الصف من غير أي مصفوفة (سنتر قديم) — بيتنشأ سطر «كل الشعب» عضويًا
      const gradeMatrixCount = await tx.subjectGrade.count({ where: { centerId, gradeId: student.gradeId } });
      if (gradeMatrixCount === 0) {
        await tx.subjectGrade.create({
          data: { centerId, gradeId: student.gradeId, subjectId, isOffered: true },
        });
        await tx.studentSubject.upsert({
          where: { studentId_subjectId: { studentId: student.id, subjectId } },
          create: { centerId, studentId: student.id, subjectId },
          update: {},
          select: { id: true },
        });
      }
    }
    // المرآة القديمة (عرض بس) — بتتكتب من الإشارة في نفس المعاملة، وعمُر ما بتُقرأ للمنطق
    const subj = await tx.subject.findUnique({ where: { id: subjectId }, select: { name: true } });
    if (subj) {
      const studentRow = await tx.student.findUnique({ where: { id: student.id }, select: { subjects: true } });
      let names: string[] = [];
      try {
        names = studentRow?.subjects ? (JSON.parse(studentRow.subjects) as string[]) : [];
      } catch {
        names = [];
      }
      if (!names.includes(subj.name)) names.push(subj.name);
      await tx.student.update({ where: { id: student.id }, data: { subjects: JSON.stringify(names) } });
    }
  }

  return { studentGroupId: groupId, status, subjectId };
}

/** الغلاف: تحققات + معاملة واحدة + سطر تدقيق — للاستخدام من الراوتات اللي ماعندهاش معاملة جاهزة */
export async function enrollStudent(
  centerId: string,
  input: EnrollInput,
  actor?: { id: string; name: string; centerId: string | null },
): Promise<{ studentGroupId: string | null; status: string }> {
  const res = await db.$transaction((tx) => enrollStudentTx(tx, centerId, input));
  await logAudit({
    user: actor ?? { id: "system", name: "النظام", centerId },
    action: AUDIT.STUDENT_UPDATED,
    entity: "STUDENT",
    entityId: input.studentId,
    after: { enroll: { subjectId: res.subjectId, groupId: input.groupId ?? null, status: res.status } },
  });
  return { studentGroupId: res.studentGroupId, status: res.status };
}
