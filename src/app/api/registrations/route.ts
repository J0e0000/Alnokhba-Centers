import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireManager, ApiError } from "@/lib/auth";
import { generateTeacherCode } from "@/lib/teacher-auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { syncRegistrations } from "@/lib/registrations";
import { notifyStaff } from "@/lib/staff-notify";

export const dynamic = "force-dynamic";

/* ============================================================
   صندوق التسجيلات الواردة (cloud registration queue inbox)
   ------------------------------------------------------------
   GET  — قايمة التسجيلات + الملخص. المزامنة بتتسمى أوتوماتيك أول ما
          الإدارة تفتح الشاشة (لما جهاز السنتر يبقى أونلاين) — ?nosync=1
          يوقفها (للعرض الخام).
   POST — مزامنة يدوية صريحة: كل المعلّق أو صف واحد { id }.
          آمنة للتكرار: التسجيل المزامن بيرجع نفس الطالب دايمًا.
   PATCH — رفض تسجيل وارد (سبام/بيانات بايظة) — قرار مدير مُدقّق.
============================================================ */

export const GET = handler(async (req: Request) => {
  const user = await requireManager();
  const url = new URL(req.url);

  /* مراجعة 28/12 13:40-٣: مفيش مزامنة تلقائية على القراءة — التسجيل بيفضل
     «في انتظار الموافقة» لحد ما المدير يعتمده بنفسه (مزامنة الآن / اعتماد صف).
     المزامنة التلقائية كانت بتسجل الطالب وتلحق المجموعات وتسجل دفعة أول ما
     حد يفتح الشاشة — من غير أي قرار موافقة فعلي. */
  void url;

  const [submissions, summary] = await Promise.all([
    db.registrationSubmission.findMany({
      where: { centerId: user.centerId },
      orderBy: { submittedAt: "desc" },
      take: 100,
      select: {
        id: true, name: true, studentPhone: true, parentName: true, parentPhone: true,
        entityType: true, phone: true, subjectName: true, subjects: true, teachers: true,
        gradeName: true, school: true, note: true, status: true, submittedAt: true,
        reservedCode: true, studentCode: true, studentId: true, syncAttempts: true,
        lastError: true, syncedAt: true, submitIp: true,
        link: { select: { label: true } },
      },
    }),
    db.registrationSubmission.groupBy({
      by: ["status"],
      where: { centerId: user.centerId },
      _count: { _all: true },
    }),
  ]);

  const counts: Record<string, number> = {};
  for (const s of summary) counts[s.status] = s._count._all;

  // §5 إثراء التسجيلات المتزامنة: قيمة الدفعة الكاش التلقائية + عدد المجموعات الالتحق بها
  const syncedIds = submissions.map((s) => s.studentId).filter((v): v is string => !!v);
  const cashByStudent = new Map<string, number>();
  const groupsByStudent = new Map<string, number>();
  if (syncedIds.length) {
    const [txns, grpRows] = await Promise.all([
      db.studentTransaction.findMany({
        where: { centerId: user.centerId, studentId: { in: syncedIds }, idemKey: { startsWith: "autocash:" } },
        select: { studentId: true, amount: true },
      }),
      // StudentGroup ملهاش centerId — العزل هنا بييجي من إن studentIds جاية من تسجيلات السنتر نفسه
      db.studentGroup.findMany({
        where: { studentId: { in: syncedIds }, status: "ACTIVE" },
        select: { studentId: true },
      }),
    ]);
    for (const t of txns) if (!cashByStudent.has(t.studentId)) cashByStudent.set(t.studentId, Math.abs(t.amount));
    for (const g of grpRows) groupsByStudent.set(g.studentId, (groupsByStudent.get(g.studentId) ?? 0) + 1);
  }
  const enriched = submissions.map((s) => ({
    ...s,
    autoCashPi: s.studentId ? (cashByStudent.get(s.studentId) ?? null) : null,
    enrolledGroups: s.studentId ? (groupsByStudent.get(s.studentId) ?? null) : null,
  }));

  return ok({
    submissions: enriched,
    counts,
    pending: counts["PENDING"] ?? 0,
    synced: counts["SYNCED"] ?? 0,
    duplicates: counts["SKIPPED_DUPLICATE"] ?? 0,
    rejected: counts["REJECTED"] ?? 0,
    lastSync: null,
  });
});

type SyncBody = { id?: string };

/** POST — مزامنة صريحة (زرار يدوي / polling من جهاز السنتر) */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<SyncBody>(req).catch(() => ({}) as SyncBody);
  const result = await syncRegistrations(user.centerId, user, body.id ? String(body.id) : undefined);
  return ok({ ok: true, result });
});

type RejectBody = { id?: string; reason?: string };

/** PATCH — رفض تسجيل وارد (مفيش طالب بيتعمل، والصف بيتقفل REJECTED) */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<RejectBody & { action?: string }>(req);
  // §9 تسوية ما بعد الاعتماد: إنشاء حساب موظف مربوط بالمدرس (role TEACHER) —
  // TEACHER أقل صلاحية موجودة (صلاحيات افتراضية = صفر، السيرفر بيفرض ملكية كل حاجة)،
  // فمش بتدي أي صلاحيات إدارية تلقائي. المدير بياخد كلمة السر الأولية مرة واحدة ويسلمها للمدرس.
  if (body.action === "create-teacher-user") {
    const teacherId = String(body.teacherId ?? "");
    const teacher = await db.teacher.findFirst({ where: { id: teacherId, centerId: user.centerId } });
    if (!teacher) throw new ApiError("المدرس مش موجود.", 404);
    const linked = await db.user.findFirst({ where: { teacherRefId: teacher.id } });
    if (linked) throw new ApiError(`المدرس ده ليه حساب أصلًا (${linked.username}) — كل واحد ياخد حساب واحد.`, 409);
    // مستخدم فريد: t.{كود البورتال} — الكود نفسه فريد داخل السنتر، واللواحق بتفادي أي تصادم عالمي
    let username = `t.${teacher.loginCode ?? ""}`;
    const taken = await db.user.findUnique({ where: { username } });
    if (taken) username = `t.${teacher.loginCode}${Math.floor(Math.random() * 90 + 10)}`;
    // كلمة سر أولية قوية (8 خانات) — بتتعرض مرة واحدة في الرد، ومش بتتخزن نصًا
    const initialPassword = Array.from({ length: 8 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[Math.floor(Math.random() * 31)]).join("");
    const { hashPassword } = await import("@/lib/auth");
    const newUser = await db.user.create({
      data: {
        centerId: user.centerId,
        username,
        passwordHash: hashPassword(initialPassword),
        name: teacher.name,
        role: "TEACHER",
        isActive: true,
        teacherRefId: teacher.id,
      },
      select: { id: true, username: true },
    });
    await logAudit({
      user, action: "إنشاء حساب مدرس مربوط بكيان المدرس", entity: "USER", entityId: newUser.id,
      after: { username: newUser.username, role: "TEACHER", teacherId: teacher.id, teacherName: teacher.name },
      reason: "تسوية ما بعد اعتماد تسجيل المدرس — صلاحيات TEACHER الافتراضية (صفر) بدون أي صلاحيات إدارية",
    });
    await notifyStaff(
      user.centerId,
      { type: "APPROVAL_DECIDED", title: `اتعمل حساب للمدرس ${teacher.name}`, body: `اسم المستخدم ${newUser.username} — صلاحيات المدرس الافتراضية.`, link: "teachers", refId: teacher.id },
      { roles: ["MANAGER"], exceptUserId: user.id },
    ).catch(() => {});
    return ok({ ok: true, userId: newUser.id, username: newUser.username, initialPassword });
  }

  const sub = await db.registrationSubmission.findFirst({
    where: { id: String(body.id ?? ""), centerId: user.centerId },
  });
  if (!sub) throw new ApiError("التسجيل الوارد ده مش موجود.", 404);
  if (sub.status === "SYNCED" || sub.status === "SKIPPED_DUPLICATE") {
    throw new ApiError("التسجيل ده اتزامن خلاص واتعمل منه طالب — مش قابل للرفض.", 409);
  }

  // §8 اعتماد تسجيل مدرس — من غير أي صلاحيات تلقائية: بننشئ سجل المدرس بكود
  // دخول بورتال بس، وحساب الموظف قرار منفصل صريح للمدير.
  if (body.action === "approve-teacher") {
    if (sub.entityType !== "TEACHER") throw new ApiError("التسجيل ده مش تسجيل مدرس.", 400);
    if (sub.status !== "PENDING") throw new ApiError("الطلب ده اتاخد عليه قرار خلاص.", 409);
    const phone = sub.phone ?? sub.parentPhone;
    const exists = await db.teacher.findFirst({ where: { centerId: user.centerId, phone } });
    if (exists) throw new ApiError("في مدرس بنفس الموبايل موجود بالفعل في السنتر.", 422);
    const loginCode = await generateTeacherCode(user.centerId);
    const teacher = await db.teacher.create({
      data: {
        centerId: user.centerId, name: sub.name, phone,
        loginCode,
        notes: `مادة ${sub.subjectName ?? "—"} — اتسجل من رابط التسجيل الذاتي`,
      },
      select: { id: true },
    });
    await db.registrationSubmission.update({
      where: { id: sub.id },
      data: { status: "SYNCED", syncedAt: new Date(), lastError: null },
    });
    await notifyStaff(
      user.centerId,
      { type: "APPROVAL_DECIDED", title: `اتعتمد تسجيل المدرس ${sub.name}`, body: "كود دخول البورتال اتولد — ابعته للمدرس بنفسك. حساب موظف لسه متعملش (قرار منفصل).", link: "teachers", refId: teacher.id },
      { roles: ["MANAGER"], exceptUserId: user.id },
    ).catch(() => {});
    await logAudit({
      user, action: "اعتماد تسجيل مدرس من رابط التسجيل", entity: "TEACHER", entityId: teacher.id,
      after: { name: sub.name, phone, subject: sub.subjectName, event: "teacher-code-issued" },
      reason: "اعتماد تسجيل ذاتي — من غير أي صلاحيات إدارية",
    });
    return ok({ ok: true, teacherId: teacher.id });
  }

  const reason = String(body.reason ?? "").trim().slice(0, 300);
  await db.registrationSubmission.update({
    where: { id: sub.id },
    data: { status: "REJECTED", lastError: reason || null },
  });
  await logAudit({
    user,
    action: AUDIT.REGISTRATION_SUBMISSION_REJECTED,
    entity: "REGISTRATION_SUBMISSION",
    entityId: sub.id,
    reason: reason || undefined,
    before: { status: sub.status },
    after: { status: "REJECTED", name: sub.name },
  });
  return ok({ ok: true });
});
