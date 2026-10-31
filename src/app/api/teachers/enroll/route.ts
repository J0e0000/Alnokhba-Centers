import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireModule, assertStudentQuotaTx } from "@/lib/entitlements";
import { requireCenterUser, canRegisterStudents, generateStudentCode, generateQrToken, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { normalizeDigits, validateOptionalPhone } from "@/lib/normalize";
import { notifyStaff } from "@/lib/staff-notify";
import { isSingleTenantMode } from "@/lib/tenant";
import { PRICING } from "@/lib/pricing";

export const dynamic = "force-dynamic";

type EnrollRow = {
  name?: string; phone?: string; parentName?: string; parentPhone?: string; groupId?: string;
};

/**
 * POST /api/teachers/enroll — تسجيل تلميذ/تلاميذ جدد مع مدرس من كارت المدرس
 * ------------------------------------------------------------
 * فايدة نسخ السنترات المباعة بس (NK_SINGLE_TENANT=1) — المنصة الأساسية بترفضها.
 *
 * السيناريو: الموظف يدوس على كارت المدرس → فورم تلميذ واحد أو أكتر →
 * البيانات بتتحقق وتتسجل في الداتابيز (طالب + عضوية في مجموعة من مجموعات المدرس)
 * → إشعار لحظي للكاشير (الاستقبال) والمدير يكمل معاهم إجراءات القبض/الكارت.
 *
 * قواعد الأمان (نفس فلسفة /api/students/bulk):
 * - التحقق من الفورم كله قبل أي كتابة (all-or-nothing) — أي صف غلط = صفر تسجيل.
 * - المجموعة لازم تكون من مجموعات المدرس نفسه (سيرفري مش معتمد على الواجهة).
 * - المرحلة بتتورث من المجموعة («المجموعة هي المرجع»).
 * - منع التكرار جوّه الفورم ومع الطلاب الموجودين (موبايل / اسم+موبايل ولي الأمر).
 * - الكود (5 أرقام) بيتولد أوتوماتيك جوه المعاملة عبر tx (الـ deadlock التعليمي 2026-10-15).
 */
export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  if (!isSingleTenantMode()) {
    throw new ApiError("الفايدة دي متاحة في نسخ السنترات المباعة بس.", 403);
  }
  await requireModule(user.centerId, "students", user);
  if (!canRegisterStudents(user)) {
    throw new ApiError("مسموح للإضافة بس المدير أو موظف عنده صلاحية الإضافة.", 403);
  }

  const body = await readJson<{ teacherId?: string; students?: EnrollRow[] }>(req);
  const teacherId = String(body.teacherId ?? "");
  const rows = Array.isArray(body.students) ? body.students : [];
  if (!teacherId) throw new ApiError("حدد المدرس الأول.");
  if (rows.length === 0) throw new ApiError("مفيش تلاميذ في الفورم — اكتب بيانات تلميذ واحد على الأقل.");
  if (rows.length > 50) throw new ApiError("الحد الأقصى 50 تلميذ في المرة الواحدة.");

  const teacher = await db.teacher.findFirst({ where: { id: teacherId, centerId: user.centerId } });
  if (!teacher) throw new ApiError("المدرس ده مش موجود في السنتر ده.", 404);

  const teacherGroups = await db.group.findMany({
    where: { centerId: user.centerId, teacherId: teacher.id, isActive: true },
    include: { grade: true },
    orderBy: { createdAt: "asc" },
  });
  if (teacherGroups.length === 0) {
    throw new ApiError(`المدرس ${teacher.name} ملوش مجموعات شغالة — اعمل له مجموعة من تاب المجموعات الأول واربطها بيه.`, 409);
  }
  const groupById = new Map(teacherGroups.map((g) => [g.id, g]));

  // ===== سعة الحساب (زي /api/students) =====
  const nonArchived = await db.student.count({ where: { centerId: user.centerId, status: { not: "ARCHIVED" } } });
  if (nonArchived + rows.length > PRICING.hardLimitStudents) {
    throw new ApiError(
      `الفورم ده هيعدّي الحد الأقصى للحساب (${PRICING.hardLimitStudents.toLocaleString("en-EG")} طالب) — المتبقي ${(PRICING.hardLimitStudents - nonArchived).toLocaleString("en-EG")} مكان بس.`,
      409,
    );
  }

  // ===== التحقق صف بصف (قبل أي كتابة) — الترقيم هو رقم التلميذ الأصلي في الفورم =====
  type ValidRow = {
    origRow: number; name: string; phone: string; parentName: string; parentPhone: string; groupId: string;
  };
  const errors: { row: number; message: string }[] = [];
  const valid: ValidRow[] = [];
  const seenPhone = new Map<string, number>();
  const seenNameParent = new Map<string, number>();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rowNo = i + 1;

    const name = normalizeDigits(String(r.name ?? "")).replace(/\s+/g, " ").trim();
    if (!name || name.length < 5) {
      errors.push({ row: rowNo, message: "الاسم كامل مطلوب (3 أسماء على الأقل زي: أحمد محمد علي)." });
      continue;
    }

    // رقم واحد على الأقل — والاحتياطي بينقذ الصف (فلسفة الدفعة السريعة)
    const phoneCheck = validateOptionalPhone(String(r.phone ?? ""), "موبايل الطالب");
    if (!phoneCheck.ok) { errors.push({ row: rowNo, message: `موبايل الطالب: ${phoneCheck.error}` }); continue; }
    const parentPhoneCheck = validateOptionalPhone(String(r.parentPhone ?? ""), "موبايل ولي الأمر");
    if (!parentPhoneCheck.ok) { errors.push({ row: rowNo, message: `موبايل ولي الأمر: ${parentPhoneCheck.error}` }); continue; }
    let phone = phoneCheck.normalized;
    let parentPhone = parentPhoneCheck.normalized;
    if (!phone && !parentPhone) {
      errors.push({ row: rowNo, message: "اكتب رقم موبايل واحد على الأقل (طالب أو ولي أمر)." });
      continue;
    }
    if (!phone) phone = parentPhone;
    if (!parentPhone) parentPhone = phone;

    // اسم ولي الأمر: استنتاج تلقائي (الكلمة التانية = اسم الأب) — نفس استنتاج الإضافة الفردية
    let parentName = String(r.parentName ?? "").replace(/\s+/g, " ").trim();
    if (!parentName) {
      const parts = name.split(" ").filter(Boolean);
      parentName = parts.length >= 2 ? parts[1] : parts[0] ?? "";
    }

    // المجموعة: من مجموعات المدرس بس — فاضية = أول مجموعة ليه (الأقدم)
    const gid = String(r.groupId ?? "").trim() || teacherGroups[0].id;
    if (!groupById.has(gid)) {
      errors.push({ row: rowNo, message: "المجموعة المختارة مش من مجموعات المدرس ده." });
      continue;
    }

    // تكرار جوّه الفورم (بعد الاحتياطيات — القيم النهائية هي اللي بتتقارن)
    if (seenPhone.has(phone)) {
      errors.push({ row: rowNo, message: `نفس الموبايل متكرر (تلميذ ${seenPhone.get(phone)}).` });
      continue;
    }
    const np = `${name}|${parentPhone}`;
    if (seenNameParent.has(np)) {
      errors.push({ row: rowNo, message: `نفس التلميذ (الاسم + موبايل ولي الأمر) متكرر (تلميذ ${seenNameParent.get(np)}).` });
      continue;
    }
    seenPhone.set(phone, rowNo);
    seenNameParent.set(np, rowNo);
    valid.push({ origRow: rowNo, name, phone, parentName, parentPhone, groupId: gid });
  }

  // ===== تكرار مع الطلاب الموجودين (مانع — مش بنعمل طالب مكرر في الداتابيز) =====
  if (valid.length > 0) {
    const phones = valid.map((v) => v.phone);
    const existingByPhone = await db.student.findMany({
      where: { centerId: user.centerId, phone: { in: phones } },
      select: { phone: true, name: true },
    });
    const phoneName = new Map(existingByPhone.map((s) => [s.phone, s.name]));
    const nameParents = valid.map((v) => `${v.name}|${v.parentPhone}`);
    const existingByNameParent = await db.student.findMany({
      where: { centerId: user.centerId },
      select: { name: true, parentPhone: true },
    });
    const npSet = new Set(existingByNameParent.map((s) => `${s.name}|${s.parentPhone}`));

    const still: ValidRow[] = [];
    for (const v of valid) {
      if (phoneName.has(v.phone)) {
        errors.push({ row: v.origRow, message: `في طالب مسجل بنفس الموبايل ده (${phoneName.get(v.phone)}) — استخدم صفحة الطلاب لإضافته لمجموعة.` });
        continue;
      }
      if (npSet.has(`${v.name}|${v.parentPhone}`)) {
        errors.push({ row: v.origRow, message: "التلميذ ده مسجل خلاص (نفس الاسم + موبايل ولي الأمر) — استخدم صفحة الطلاب لإضافته لمجموعة." });
        continue;
      }
      still.push(v);
    }
    valid.length = 0;
    valid.push(...still);
  }

  // أي خطأ = مفيش إنشاء خالص (الفورم كله أو ولا حاجة)
  if (errors.length > 0) {
    const top = errors.slice(0, 3).map((e) => `تلميذ ${e.row}: ${e.message}`).join(" · ");
    return ok(
      { created: 0, errors, error: `الفورم فيه ${errors.length} مشكلة — محدش اتسجل خالص. ${top}${errors.length > 3 ? ` … و${errors.length - 3} كمان` : ""}` },
      { status: 422 },
    );
  }

  // ===== الإنشاء — معاملة واحدة (كل الفورم أو لا شيء) =====
  const created = await db.$transaction(async (tx) => {
    const out: { id: string; name: string; code: string; qrToken: string; phone: string; groupId: string }[] = [];
    for (const v of valid) {
      // حصة الطلاب من الخطة جوه المعاملة لمنع السباق (Master Prompt §5)
      await assertStudentQuotaTx(tx, user.centerId);
      // ⚠️ الكود بيتولد عبر tx — generateStudentCode على db العام جوه المعاملة
      // بيعمل deadlock على pool باتصال واحد (عطل إنتاج حقيقي 2026-10-15)
      const code = await generateStudentCode(user.centerId, tx);
      const st = await tx.student.create({
        data: {
          centerId: user.centerId,
          code,
          qrToken: generateQrToken(),
          name: v.name,
          phone: v.phone,
          parentName: v.parentName,
          parentPhone: v.parentPhone,
          // المرحلة بتتورث من المجموعة («المجموعة هي المرجع»)
          gradeId: groupById.get(v.groupId)!.gradeId,
          status: "ACTIVE",
        },
      });
      await tx.studentGroup.create({
        data: { studentId: st.id, groupId: v.groupId, registeredBy: user.id },
      });
      out.push({ id: st.id, name: st.name, code: st.code, qrToken: st.qrToken, phone: st.phone ?? "", groupId: v.groupId });
    }
    return out;
  });

  // ===== إشعار الكاشير (الاستقبال) + المدير — غير اللي عمل العملية بنفسه =====
  // الإشعار best-effort — فشله عمره ما بيكسر التسجيل (staff-notify بيمسك بنفسه)
  const groupNames = [...new Set(created.map((c) => groupById.get(c.groupId)?.name ?? ""))].filter(Boolean).join("، ");
  const details = created.slice(0, 3).map((c) => `${c.name} (كود ${c.code})`).join(" · ");
  const more = created.length > 3 ? ` و${created.length - 3} كمان` : "";
  await notifyStaff(
    user.centerId,
    {
      type: "ENROLLMENT",
      title: `تلاميذ جدد مع المدرس ${teacher.name} — محتاجين إجراءات الكاشير`,
      body: `${user.name} سجّل ${created.length} تلميذ جديد مع المدرس ${teacher.name}${groupNames ? ` في (${groupNames})` : ""} — ${details}${more}. الكاشير يكمل معاهم: تحصيل أول حصة/اشتراك وطباعة الكارت.`,
      link: "students",
      refId: `teacher-enroll-${teacher.id}`,
    },
    { roles: ["RECEPTIONIST", "MANAGER"], exceptUserId: user.id },
  );

  await logAudit({
    user,
    action: AUDIT.STUDENT_CREATED,
    entity: "STUDENT",
    entityId: "teacher-enroll",
    after: { teacher: teacher.name, count: created.length, groups: groupNames, names: created.map((c) => `${c.code} ${c.name}`) },
  });

  return ok(
    {
      created: created.length,
      teacher: { id: teacher.id, name: teacher.name },
      students: created,
    },
    { status: 201 },
  );
});
