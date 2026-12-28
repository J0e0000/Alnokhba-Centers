import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireManager, hashPassword, generateStrongPassword, ApiError, SESSION_COOKIE } from "@/lib/auth";
import { cookies } from "next/headers";
import { logAudit, AUDIT } from "@/lib/audit";
import { cleanRaw, validateOptionalPhone } from "@/lib/normalize";
import { PERMISSION_CATALOG, resolvePermissions, type PermissionId } from "@/lib/permissions";
import { getEffectiveModules, applyUserModuleGrants, parseUserModuleGrants } from "@/lib/entitlements";
import { isModuleKey, MODULE_KEYS, type ModuleKey } from "@/lib/modules";

export const dynamic = "force-dynamic";

/** GET /api/staff — center staff list + صلاحيات كل واحد المحسومة + أقسامه الفعلية */
export const GET = handler(async () => {
  const user = await requireManager();
  const staff = await db.user.findMany({
    where: { centerId: user.centerId },
    select: { id: true, name: true, username: true, role: true, canAddStudents: true, isActive: true, createdAt: true, permissions: true, modules: true, phone: true, teacherRefId: true, teacherRef: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  // حالة أقسام السنتر مرة واحدة — وقيود كل موظف بتتطبق محليًا (pure) من غير استعلامات متكررة
  const { modules: centerModules } = await getEffectiveModules(user.centerId);
  return ok({
    staff: staff.map((s) => ({
      id: s.id, name: s.name, username: s.username, role: s.role,
      canAddStudents: s.canAddStudents, isActive: s.isActive, createdAt: s.createdAt,
      phone: s.phone,
      // ربط حساب المدرس بكيانه في الجدول (داشبورد المدرس المحدد)
      teacherRefId: s.teacherRefId,
      teacherRefName: s.teacherRef?.name ?? null,
      permissions: [...resolvePermissions(s)].sort(),
      // الأقسام الفعلية للحساب (سنتر + قيود الحساب) + القيود الخام للعرض في المحرر
      modules: applyUserModuleGrants(centerModules, s.role, s.modules),
      moduleGrants: parseUserModuleGrants(s.modules),
    })),
    centerModules,
  });
});

type StaffBody = {
  id?: string; name?: string; username?: string; password?: string;
  role?: string; canAddStudents?: boolean; isActive?: boolean; phone?: string;
  // ربط حساب TEACHER بكيان مدرس من الجدول (null/"" = فك الربط) — داشبورد المدرس بيفلتر بيه
  teacherRefId?: string | null;
  // مراجعة 28/12 بند ٤: كلمة سر مؤقتة سيرفريًا + إجبار تغييرها عند أول دخول — بتتعرض مرة واحدة في الرد
  forcePasswordChange?: boolean;
  permissions?: Record<string, boolean>; // أي صلاحية من الكتالوج: تفعيل/تعطيل فوق الافتراضي
  modules?: Record<string, boolean>; // أقسام المنتج للحساب: false = مقفول له، true = رجّع وراثة السنتر
};

/** تحقق ربط المدرس: موجود في نفس السنتر + شغال + مش مربوط بحساب تاني (1:1) */
async function resolveTeacherRef(centerId: string, teacherRefId: string | null | undefined): Promise<string | null> {
  if (teacherRefId == null || teacherRefId === "") return null;
  const t = await db.teacher.findFirst({
    where: { id: teacherRefId, centerId },
    include: { staffAccount: { select: { id: true } } },
  });
  if (!t) throw new ApiError("المدرس ده مش موجود في السنتر ده.", 404);
  if (!t.isActive) throw new ApiError("المدرس ده متوقف — فعّله الأول من شاشة المدرسين.", 400);
  if (t.staffAccount) throw new ApiError(`المدرس ده مربوط بحساب موظف تاني خلاص.`, 409);
  return t.id;
}

/** POST /api/staff — add staff (manager) */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<StaffBody>(req);

  const name = String(body.name ?? "").trim();
  const username = cleanRaw(String(body.username ?? "")).toLowerCase();
  const password = String(body.password ?? "");
  // TEACHER = مدرس بحساب موظف — بيشوف جدول الحصص بس (من غير فلوس ولا إعدادات)
  const role = body.role === "MANAGER" || body.role === "TEACHER" ? body.role : "RECEPTIONIST";

  if (name.length < 3) throw new ApiError("اكتب اسم الموظف.");
  if (!/^[a-z0-9_.]{3,20}$/.test(username)) {
    throw new ApiError("اسم المستخدم لازم يكون حروف إنجليزية أو أرقام (3-20 حرف) من غير مسافات.");
  }
  if (password.length < 8) throw new ApiError("كلمة السر لازم 8 حروف على الأقل — الأطول أقوى.");

  const exists = await db.user.findUnique({ where: { username } });
  if (exists) throw new ApiError(`اسم المستخدم "${username}" مستخدم خلاص — اختار واحد تاني.`);

  const managerCount = await db.user.count({ where: { centerId: user.centerId, role: "MANAGER", isActive: true } });
  if (role === "MANAGER" && managerCount >= 1) {
    throw new ApiError("في مدير واحد مسموح به للسنتر — ممكن تضيف موظفين استقبال.");
  }

  // ربط المدرس (للـ TEACHER بس — أي دور تاني بنمحيه)
  // مراجعة 28/12 بند ٤: حساب مدرس مش مربوط بمدرس ممنوع — إما تربطه أو تمنع الحفظ برسالة
  if (role === "TEACHER" && !body.teacherRefId) {
    throw new ApiError("حساب المدرس لازم يتربط بمدرس من الجدول — اختار المدرس أو غيّر الوظيفة.", 400);
  }
  const teacherRefId = role === "TEACHER" ? await resolveTeacherRef(user.centerId, body.teacherRefId) : null;

  // كلمة سر مؤقتة بتتولد سيرفريًا + إجبار تغييرها عند أول دخول (بتتعرض مرة واحدة في الرد — مش في أي لوج)
  const tempPassword = body.forcePasswordChange ? generateStrongPassword() : null;

  const staff = await db.user.create({
    data: {
      centerId: user.centerId, name, username,
      passwordHash: hashPassword(tempPassword ?? password), role,
      canAddStudents: role === "RECEPTIONIST" ? Boolean(body.canAddStudents ?? true) : true,
      teacherRefId,
      ...(body.forcePasswordChange ? { mustChangePassword: true } : {}),
    },
  });
  await logAudit({ user, action: AUDIT.STAFF_ADDED, entity: "USER", entityId: staff.id, after: { name, username, role, tempPassword: Boolean(tempPassword) } });
  return ok({ staff: { id: staff.id }, ...(tempPassword ? { oneTimePassword: tempPassword } : {}) }, { status: 201 });
});

/** PATCH /api/staff — update staff (manager) */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<StaffBody>(req);
  const target = await db.user.findFirst({ where: { id: String(body.id ?? ""), centerId: user.centerId } });
  if (!target) throw new ApiError("الموظف ده مش موجود.", 404);
  if (target.id === user.id && body.isActive === false) {
    throw new ApiError("مينفعش تقفل حسابك بنفسك.");
  }

  const data: Record<string, unknown> = {};
  if (body.name !== undefined && body.name.trim()) data.name = body.name.trim();
  if (body.password !== undefined && body.password !== "") {
    if (String(body.password).length < 8) throw new ApiError("كلمة السر الجديدة لازم 8 حروف على الأقل — الأطول أقوى.");
    data.passwordHash = hashPassword(String(body.password));
    // ⚡ أمان: تغيير كلمة السر يبطل أي جلسة قديمة مفتوحة للحساب — توكن مسروق يموت
    // فورًا بعد الرست بدل ما يفضل حي لحد 7 أيام. جلسة اللي بيعمل التغيير نفسه
    // محفوظة (مش يتسجل خروج لو غيّر كلمة سره هو).
    const actorToken = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
    await db.authSession.deleteMany({ where: { userId: target.id, token: { not: actorToken } } });
  }
  if (body.canAddStudents !== undefined) data.canAddStudents = Boolean(body.canAddStudents);
  if (body.isActive !== undefined) data.isActive = Boolean(body.isActive);
  if (body.role !== undefined) {
    if (!["MANAGER", "RECEPTIONIST", "TEACHER"].includes(String(body.role))) {
      throw new ApiError("الوظيفة دي مش معروفة.", 400);
    }
    const managerCount = await db.user.count({ where: { centerId: user.centerId, role: "MANAGER", isActive: true, NOT: { id: target.id } } });
    if (body.role === "MANAGER" && managerCount >= 1) throw new ApiError("في مدير واحد للسنتر.");
    if (target.id === user.id && body.role !== "MANAGER") throw new ApiError("مينفعش تنزل نفسك من مدير.");
    data.role = body.role;
  }

  // ===== ربط المدرس بكيانه (للحسابات اللي دورها TEACHER بعد التعديل) =====
  if (body.teacherRefId !== undefined) {
    const effectiveRole = (data.role as string | undefined) ?? target.role;
    if (effectiveRole !== "TEACHER" && body.teacherRefId !== null && body.teacherRefId !== "") {
      throw new ApiError("الربط بمدرس للحسابات اللي وظيفتها مدرس بس.", 400);
    }
    // فحص التكرار: نفس المدرس مش مفروض يتربط بحسابين
    const existing = await db.user.findFirst({
      where: { centerId: user.centerId, teacherRefId: body.teacherRefId || null, NOT: { id: target.id } },
      select: { id: true, name: true },
    });
    if (body.teacherRefId && existing) {
      throw new ApiError(`المدرس ده مربوط بحساب ${existing.name} خلاص.`, 409);
    }
    const resolved = effectiveRole === "TEACHER"
      ? await resolveTeacherRef(user.centerId, body.teacherRefId || null)
      : null;
    data.teacherRefId = resolved;
    // التبديل من مدرس لمدرس: resolveTeacherRef بيمنع لو مربوط — بس لو نفسه هو فالـ NOT فوق بيغطي
  }

  // مراجعة 28/12 بند ٤: حساب مدرس لازم يفضل مربوط بمدرس — منع الفك ومنع تحويل الدور لمدرس من غير ربط
  {
    const effectiveRole = (data.role as string | undefined) ?? target.role;
    const effectiveTeacherRef = "teacherRefId" in data ? (data.teacherRefId as string | null) : target.teacherRefId;
    if (effectiveRole === "TEACHER" && !effectiveTeacherRef) {
      throw new ApiError("حساب المدرس لازم يتربط بمدرس من الجدول — اختار المدرس أو غيّر الوظيفة.", 400);
    }
  }

  // ===== الصلاحيات الدقيقة (المدير بيتحكم فيها لكل موظف — الكتالوج كامل لأي دور غير المدير) =====
  if (body.permissions !== undefined && body.permissions !== null && typeof body.permissions === "object") {
    if (target.role === "MANAGER") throw new ApiError("المدير معاه كل الصلاحيات دايمًا — مفيش حاجة تتعدي.");
    // المفتاح لازم يكون من الكتالوج بس — ممنوع مفاتيح غريبة
    const validKeys = (Object.keys(body.permissions) as PermissionId[]).filter((k) => k in PERMISSION_CATALOG);
    if (validKeys.length === 0) throw new ApiError("مفيش صلاحيات معروفة في الطلب.");
    const current = JSON.parse(target.permissions ?? "{}") as { grants?: Record<string, boolean> };
    const grants: Record<string, boolean> = current.grants ?? {};
    for (const k of validKeys) grants[k] = body.permissions[k] === true;
    data.permissions = JSON.stringify({ grants });
    // محاكاة ADD_STUDENT في الحقل القديم (توافق عكسي مع الفحوصات القديمة)
    if ("ADD_STUDENT" in body.permissions) data.canAddStudents = body.permissions.ADD_STUDENT === true;
  }

  // ===== أقسام المنتج على مستوى الحساب (ميزات لكل موظف — فوق حالة السنتر) =====
  if (body.modules !== undefined && body.modules !== null && typeof body.modules === "object") {
    if (target.role === "MANAGER") throw new ApiError("مينفعش تقفل أقسام عن المدير — قيود الأقسام على الحسابات بس.");
    const keys = Object.keys(body.modules).filter(isModuleKey);
    if (keys.length === 0) throw new ApiError("مفيش أقسام معروفة في الطلب.");
    const current = parseUserModuleGrants(target.modules);
    for (const k of keys as ModuleKey[]) {
      if (body.modules[k] === false) current[k] = false; // قفل للحساب ده
      else delete current[k]; // true/أي قيمة تانية = رجّع وراثة السنتر
    }
    data.modules = Object.keys(current).length ? JSON.stringify({ grants: current }) : null;
  }

  await db.user.update({ where: { id: target.id }, data: data as never });
  await logAudit({
    user, action: AUDIT.STAFF_UPDATED, entity: "USER", entityId: target.id,
    before: { role: target.role, canAddStudents: target.canAddStudents, isActive: target.isActive, permissions: target.permissions, modules: target.modules },
    after: data,
  });
  // تغيير الصلاحيات نفسه يستاهل مفتاح تدقيق صريح (كان بيتسجل تحت «تعديل موظف» بس)
  if (data.permissions !== undefined || data.modules !== undefined) {
    await logAudit({
      user, action: AUDIT.PERMISSIONS_CHANGED, entity: "USER", entityId: target.id,
      before: { permissions: target.permissions, modules: target.modules },
      after: { permissions: data.permissions ?? target.permissions, modules: data.modules ?? target.modules },
      reason: `صلاحيات ${target.name} اتعدلت بواسطة ${user.name}`,
    });
  }
  return ok({ ok: true, permissions: data.permissions ? [...resolvePermissions({ ...target, ...data } as { role: string; permissions?: string | null; canAddStudents?: boolean })].sort() : undefined });
});
