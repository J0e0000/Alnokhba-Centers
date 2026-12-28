import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireAdmin, createSupportSession, ApiError, hashPassword } from "@/lib/auth";
import { randomInt } from "crypto";
import { logAudit, AUDIT } from "@/lib/audit";
import { todayStr, toPiastres } from "@/lib/normalize";
import { pricingBreakdown, monthlyBillPiastres, PRICING } from "@/lib/pricing";
import { recordSubEvent, GRACE_DAYS_DEFAULT, deriveSubStatus, EXPIRY_WARNING_DAYS } from "@/lib/subscription";
import { MODULE_CATALOG, MODULE_KEYS, isModuleKey, moduleOverrideKey, type ModuleKey } from "@/lib/modules";
import { invalidateEntitlements, planFeaturesList, safePlanFeaturesRaw, parseUserModuleGrants } from "@/lib/entitlements";
import { PERMISSION_CATALOG, resolvePermissions, type PermissionId } from "@/lib/permissions";
import { invalidateCenterCapabilities } from "@/lib/center-capabilities";
import { seedCenterCurriculum } from "@/lib/curriculum-seed";
import { ensureAcademicLadder } from "@/lib/academic-ladder";

export const dynamic = "force-dynamic";

/** GET /api/admin — platform overview: centers, subscriptions, billing, monitoring */
export const GET = handler(async () => {
  const user = await requireAdmin();
  const today = todayStr();

  const moduleOverrideRows = await db.centerCapability.findMany({ where: { key: { startsWith: "module:" } } });
  const moduleOverridesByCenter: Record<string, Record<string, boolean>> = {};
  for (const r of moduleOverrideRows) {
    const k = r.key.slice("module:".length);
    if (!isModuleKey(k)) continue;
    (moduleOverridesByCenter[r.centerId] ??= {})[k] = r.enabled;
  }

  const [centers, plans, billings, recentLogs, teams, joinRequests, unreadNotifs] = await Promise.all([
    db.center.findMany({
      include: {
        // select صريح من غير features — انفصام السكيما ميوقعش لوحة الأدمن كلها
        subscription: {
          select: {
            id: true, planId: true, status: true, pricePerStudent: true, renewalDate: true,
            paymentStatus: true, billingPeriod: true, trialEndsAt: true, graceUntil: true,
            lastRenewedAt: true, cancelledAt: true,
            plan: { select: { id: true, name: true, maxStudents: true } },
          },
        },
        _count: {
          select: {
            students: { where: { status: "ACTIVE" } },
            sessions: { where: { date: today } },
            users: true,
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    // قراءة آمنة للخطط — لو عمود features لسه متزامتش (db push معلّق) نرجّع القايمة من غير ميزات
    db.subscriptionPlan
      .findMany({ where: { isActive: true }, orderBy: { pricePerStudent: "asc" } })
      .then((rows) => rows.map((p) => ({ id: p.id, name: p.name, pricePerStudent: p.pricePerStudent, maxStudents: p.maxStudents, features: p.features ?? null })))
      .catch(async (e) => {
        console.error("[admin] plans read failed (schema drift?) — fallback without features:", e instanceof Error ? e.message : e);
        const rows = await db.subscriptionPlan.findMany({
          where: { isActive: true }, orderBy: { pricePerStudent: "asc" },
          select: { id: true, name: true, pricePerStudent: true, maxStudents: true },
        });
        return rows.map((p) => ({ ...p, features: null }));
      }),
    db.platformBilling.findMany({ orderBy: { createdAt: "desc" }, take: 30, include: { center: { select: { name: true } } } }),
    db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 25 }),
    db.team.findMany({
      orderBy: { createdAt: "asc" },
      include: {
        members: {
          orderBy: { addedAt: "asc" },
          include: { user: { select: { id: true, name: true, username: true, role: true, centerId: true } } },
        },
      },
    }),
    // طلبات الانضمام المستنية — عشان الأدمن يعيّنهم لسنتر
    db.user.findMany({
      where: { role: "PENDING" },
      select: { id: true, name: true, username: true, phone: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    // إشعارات الأدمن غير المقروءة (طلبات انضمام جديدة وغيرها)
    db.staffNotification.count({ where: { userId: user.id, readAt: null } }),
  ]);

  // موظفي كل سنتر — لزرار «دعم فني» + محرر الصلاحيات والأقسام لكل حساب (بدون أي بيانات سرية)
  const users = await db.user.findMany({
    where: { centerId: { not: null } },
    select: {
      id: true, name: true, username: true, role: true, isActive: true, centerId: true, permissions: true, modules: true,
      // شاشة الحسابات: كلمة سر مؤقتة معلّقة (إجبار تغيير عند أول دخول) + حساب مدرس مربوط بكيانه
      mustChangePassword: true, teacherRefId: true, teacherRef: { select: { name: true } },
      createdAt: true,
    },
    orderBy: { centerId: "asc" },
  });
  // Batch 2: حسابات أدمن المنصة (centerId = null) — لشاشة «حسابات الأدمن»
  const platformAdmins = await db.user.findMany({
    where: { role: "ADMIN", centerId: null },
    select: { id: true, name: true, username: true, role: true, isActive: true, centerId: true, mustChangePassword: true },
    orderBy: { createdAt: "asc" },
  });
  const allUsers = [...platformAdmins, ...users];
  const centerNameById = new Map(centers.map((c) => [c.id, c.name]));
  // شاشة الحسابات — مدرسو كل سنتر بورتال (كود الدخول) + هل ليه حساب موظف مربوط
  const teachers = await db.teacher.findMany({
    select: {
      id: true, name: true, phone: true, loginCode: true, isActive: true, centerId: true,
      staffAccount: { select: { username: true, isActive: true } },
    },
    orderBy: [{ centerId: "asc" }, { name: "asc" }],
  });
  // الصلاحيات المحسومة + الأقسام الفعلية لكل حساب (لعرضها في محرر الأدمن) — pure على حالة كل سنتر
  const { getEffectiveModules, applyUserModuleGrants, parseUserModuleGrants } = await import("@/lib/entitlements");
  const centerModulesById = new Map<string, Awaited<ReturnType<typeof getEffectiveModules>>["modules"]>();
  await Promise.all(centers.map(async (c) => {
    const { modules } = await getEffectiveModules(c.id);
    centerModulesById.set(c.id, modules);
  }));

  // ميزات الخطط الفعلية — قراءة آمنة (null = خطة كاملة لو السكيما لسه متزامتش)
  const planIds = [...new Set(centers.map((c) => c.subscription?.planId).filter((x): x is string => !!x))];
  const featureLists = await Promise.all(planIds.map((id) => planFeaturesList(id)));
  const featuresByPlan = new Map<string, string[] | null>(planIds.map((id, i) => [id, featureLists[i]]));

  // Per-center activity stats (last 30 days)
  const since = today.slice(0, 8) + "01";
  const stats = await Promise.all(
    centers.map(async (c) => {
      const [activeStudents, totalStudents, monthRevenue, monthPayments, teachers, groups] = await Promise.all([
        db.student.count({ where: { centerId: c.id, status: "ACTIVE" } }),
        db.student.count({ where: { centerId: c.id, status: { not: "ARCHIVED" } } }),
        db.sessionInstance.aggregate({ _sum: { totalRevenue: true }, where: { centerId: c.id, status: "CLOSED", date: { gte: since, lte: today } } }),
        db.studentTransaction.aggregate({ _sum: { amount: true }, where: { centerId: c.id, type: "PAYMENT", createdAt: { gte: new Date(`${since}T00:00:00.000Z`) } } }),
        db.teacher.count({ where: { centerId: c.id, isActive: true } }),
        db.group.count({ where: { centerId: c.id, isActive: true } }),
      ]);
      return { centerId: c.id, activeStudents, totalStudents, monthRevenue: monthRevenue._sum.totalRevenue ?? 0, monthPayments: monthPayments._sum.amount ?? 0, teachers, groups };
    })
  );

  const totals = {
    centers: centers.length,
    activeCenters: centers.filter((c) => c.status === "ACTIVE").length,
    totalActiveStudents: stats.reduce((a, s) => a + s.activeStudents, 0),
    platformRevenue: billings.filter((b) => b.status === "PAID").reduce((a, b) => a + b.amount, 0),
    expiringSoon: centers.filter((c) => {
      const sub = c.subscription;
      if (!sub || sub.status !== "ACTIVE") return false;
      const days = Math.ceil((new Date(sub.renewalDate).getTime() - new Date(today).getTime()) / 86400000);
      return days <= 10;
    }).length,
  };

  return ok({
    totals,
    unreadNotifs,
    joinRequests: joinRequests.map((r) => ({
      id: r.id, name: r.name, username: r.username, phone: r.phone, createdAt: r.createdAt,
    })),
    plans: plans.map((p) => ({ id: p.id, name: p.name, pricePerStudent: p.pricePerStudent, maxStudents: p.maxStudents, features: p.features ? (JSON.parse(p.features) as string[]) : null })),
    moduleCatalog: MODULE_KEYS.map((k) => ({ key: k, ...MODULE_CATALOG[k] })),
    moduleOverrides: moduleOverridesByCenter,
    pricingRules: {
      baseMonthly: PRICING.baseMonthly,
      baseIncludedStudents: PRICING.baseIncludedStudents,
      hardLimitStudents: PRICING.hardLimitStudents,
      tiers: PRICING.tiers.map((t) => ({ from: t.from, to: t.to, unit: t.unit, label: t.label })),
    },
    centers: centers.map((c) => {
      const st = stats.find((s) => s.centerId === c.id)!;
      const sub = c.subscription;
      // الفوترة على كل الطلاب المسجلين غير الأرشيف (متصلين أو أونلاين) — مش «النشطين» بس
      const pricing = pricingBreakdown(st.totalStudents);
      return {
        id: c.id,
        name: c.name,
        slug: c.slug,
        status: c.status,
        primaryColor: c.primaryColor,
        phone: c.phone,
        createdAt: c.createdAt,
        activeStudents: st.activeStudents,
        totalStudents: st.totalStudents,
        staff: c._count.users,
        todaySessions: c._count.sessions,
        monthRevenue: st.monthRevenue,
        teachers: st.teachers,
        groups: st.groups,
        pricing,
        subscription: sub
          ? (() => {
              const derived = deriveSubStatus(sub);
              return {
                id: sub.id, plan: sub.plan.name, planId: sub.planId,
                status: sub.status, pricePerStudent: sub.pricePerStudent,
                renewalDate: sub.renewalDate, paymentStatus: sub.paymentStatus,
                billingPeriod: sub.billingPeriod,
                currentAmount: pricing.total,
                maxStudents: sub.plan.maxStudents,
                overLimit: st.totalStudents >= PRICING.hardLimitStudents,
                // lifecycle (spec §7)
                effectiveStatus: derived.effective,
                daysLeft: derived.daysLeft,
                expiringSoon: derived.expiringSoon,
                renewalDue: derived.renewalDue,
                trialEndsAt: sub.trialEndsAt,
                graceUntil: sub.graceUntil,
                lastRenewedAt: sub.lastRenewedAt,
                cancelledAt: sub.cancelledAt,
                // استحقاقات الخطة (Master Prompt §5) — features null = كل الأقسام
                planFeatures: featuresByPlan.get(sub.planId) ?? null,
                warningDays: EXPIRY_WARNING_DAYS,
              };
            })()
          : null,
      };
    }),
    billings: billings.map((b) => ({
      id: b.id, centerName: b.center?.name ?? "—", students: b.students,
      pricePerStudent: b.pricePerStudent, amount: b.amount,
      periodStart: b.periodStart, periodEnd: b.periodEnd, status: b.status, createdAt: b.createdAt,
    })),
    recentLogs: recentLogs.map((l) => ({
      id: l.id, userName: l.userName, action: l.action, reason: l.reason,
      createdAt: l.createdAt, centerId: l.centerId,
    })),
    users: allUsers.map((u) => {
      const cm = u.centerId ? centerModulesById.get(u.centerId) : undefined;
      // أدمن المنصة بيجي من query منفصل بدون permissions/modules — null = الافتراضي للدور
      const perms = "permissions" in u ? (u.permissions as string | null) : null;
      const mods = "modules" in u ? (u.modules as string | null) : null;
      return {
        id: u.id, name: u.name, username: u.username, role: u.role,
        isActive: u.isActive, centerId: u.centerId, centerName: centerNameById.get(u.centerId ?? "") ?? (u.centerId ? "—" : "المنصة"),
        // شاشة الحسابات — المدرس المرتبط (لحسابات role=TEACHER) — الأدمن من الاستعلام المنفصل بدونها فnull
        teacherRefId: "teacherRefId" in u ? (u.teacherRefId as string | null) : null,
        teacherRefName: (u as { teacherRef?: { name: string } | null }).teacherRef?.name ?? null,
        createdAt: "createdAt" in u ? (u.createdAt as Date) : null,
        // محرر الصلاحيات/الأقسام في لوحة الأدمن — نفس نظام المدير بالظبط
        permissions: [...resolvePermissions({ role: u.role, permissions: perms })].sort(),
        modules: cm ? applyUserModuleGrants(cm, u.role, mods) : null,
        moduleGrants: parseUserModuleGrants(mods),
      };
    }),
    teams: teams.map((t) => ({
      id: t.id, name: t.name, description: t.description, isActive: t.isActive, createdAt: t.createdAt,
      members: t.members.map((m) => ({
        id: m.id, userId: m.user.id, name: m.user.name, username: m.user.username,
        role: m.user.role, centerName: m.user.centerId ? centerNameById.get(m.user.centerId) ?? "—" : "—",
      })),
    })),
    // شاشة الحسابات — مدرسو السنترات (كود بورتال المدرس + حساب الموظف المربوط إن وجد)
    teachers: teachers.map((tc) => ({
      id: tc.id, name: tc.name, phone: tc.phone, loginCode: tc.loginCode,
      isActive: tc.isActive, centerId: tc.centerId,
      centerName: centerNameById.get(tc.centerId) ?? "—",
      staffUsername: tc.staffAccount?.username ?? null,
      staffActive: tc.staffAccount?.isActive ?? null,
    })),
  });
});

type AdminAction = {
  action?: "renew" | "set-plan" | "set-status" | "support-start"
    | "team-create" | "team-rename" | "team-set-status" | "team-add-member" | "team-remove-member" | "team-set-description"
    | "admin-set-password"
    | "request-assign" | "request-reject"
    | "sub-lifecycle" | "sub-events"
    | "set-plan-features" | "set-center-modules"
    | "set-user-permissions" | "set-user-modules" | "set-user-status"
    | "center-create" | "admin-create" | "admin-remove"
    | "center-create-staff" | "center-seed-curriculum"
    | "center-cleanup-demo" | "center-update-info" | "set-user-name"
    | "set-user-username" | "transfer-user-center" | "link-teacher-ref";
  centerId?: string; planId?: string; months?: number;
  status?: string; markPaid?: boolean;
  // support access
  targetUserId?: string; reason?: string;
  // teams
  teamId?: string; name?: string; description?: string; userId?: string;
  // join requests
  requestRole?: string;
  // subscription lifecycle
  op?: string; days?: number; note?: string;
  // entitlements (Master Prompt §5)
  features?: string[]; // plan features — null/undefined معناها «الخطة الكاملة»
  clearFeatures?: boolean; // رجّع الخطة لكل الأقسام
  modules?: Array<{ key?: string; enabled?: boolean }> | Record<string, boolean>; // set-center-modules قوايم — set-user-modules خريطة
  // تحرير حساب موظف من لوحة الأدمن (لكل حساب — مش عرض بس)
  permissions?: Record<string, boolean>; // أي صلاحية من الكتالوج
  userStatus?: boolean; // isActive للحساب
  // Batch 2 — إضافة سنتر مباشر
  slug?: string; fullCurriculum?: boolean;
  managerUsername?: string; managerPassword?: string;
  // Batch 2 — إدارة حسابات الأدمن
  newUsername?: string; newName?: string; newPassword?: string;
  // شاشة الحسابات — تعيين كلمة سر أي حساب (generate=true ⇒ توليد قوي ويرجع مرة واحدة)
  generate?: boolean;
  // إجبار تغيير الكلمة المؤقتة عند أول دخول (brief الإنتاج ١.٢) — undefined ⇒ true مع التوليد
  mustChange?: boolean;
  // إنشاء حساب موظف لسنتر موجود
  username?: string; role?: string;
  // مراجعة 28/12 13:20 — نقل حساب بين سنترات + ربط حساب مدرس بمدرس
  toCenterId?: string; teacherRefId?: string | null;
  // بذر المنهج للسنتر الموجود — dryRun بيجيب الأرقام من غير كتابة
  dryRun?: boolean;
  // تعديل هوية السنتر + تنظيف بيانات الاختبار
  address?: string; phone?: string; slogan?: string;
};

/** POST /api/admin — renew / plan / status / support access / teams */
export const POST = handler(async (req: Request) => {
  const user = await requireAdmin();
  const body = await readJson<AdminAction>(req);
  const today = todayStr();

  // =================== طلبات الانضمام (حسابات بتسجل من الصفحة العامة) ===================
  if (body.action === "request-assign" || body.action === "request-reject") {
    const target = await db.user.findUnique({ where: { id: String(body.targetUserId ?? "") } });
    if (!target) throw new ApiError("الحساب ده مش موجود.", 404);
    if (target.role !== "PENDING") throw new ApiError("الحساب ده مش طلب انضمام مستني.", 400);

    if (body.action === "request-reject") {
      const reason = String(body.reason ?? "").trim();
      if (reason.length < 3) throw new ApiError("اكتب سبب الرفض (3 حروف على الأقل).");
      await db.user.update({ where: { id: target.id }, data: { role: "REJECTED", isActive: false } });
      // اقفل إشعارات طلب الانضمام لكل الأدمن — اتعمل فيها قرار
      await db.staffNotification.updateMany({
        where: { refId: target.id, type: "SIGNUP_REQUEST", readAt: null },
        data: { readAt: new Date() },
      });
      await logAudit({
        user, action: "رفض طلب انضمام", entity: "USER", entityId: target.id,
        before: { role: "PENDING", name: target.name, username: target.username },
        after: { role: "REJECTED" }, reason,
      });
      return ok({ ok: true, rejected: true });
    }

    // request-assign: عيّنه لسنتر + دور
    const role = body.requestRole === "MANAGER" ? "MANAGER" : "RECEPTIONIST";
    const center = await db.center.findUnique({ where: { id: String(body.centerId ?? "") } });
    if (!center) throw new ApiError("السنتر ده مش موجود.", 404);
    if (center.status !== "ACTIVE") throw new ApiError("السنتر ده متوقف — مينفعش تضيف له موظفين.", 400);
    if (role === "MANAGER") {
      const managerCount = await db.user.count({ where: { centerId: center.id, role: "MANAGER", isActive: true } });
      if (managerCount >= 1) throw new ApiError("السنتر ده عنده مدير خلاص — عيّنه موظف استقبال أو شيل المدير القديم.", 409);
    }
    await db.user.update({
      where: { id: target.id },
      data: { role, centerId: center.id, isActive: true, permissions: null },
    });
    await db.staffNotification.updateMany({
      where: { refId: target.id, type: "SIGNUP_REQUEST", readAt: null },
      data: { readAt: new Date() },
    });
    await logAudit({
      user: { ...user, centerId: center.id },
      action: "اعتماد طلب انضمام",
      entity: "USER", entityId: target.id,
      before: { role: "PENDING", name: target.name },
      after: { role, center: center.name, username: target.username },
      reason: `تعيين ${target.name} (${target.username}) لـ ${center.name}`,
    });
    return ok({ ok: true, assigned: true, centerName: center.name, role });
  }

  // =================== دعم فني — دخول باسم مستخدم ===================
  if (body.action === "support-start") {
    const targetUserId = String(body.targetUserId ?? "");
    const reason = String(body.reason ?? "");
    const target = await db.user.findUnique({ where: { id: targetUserId } });
    if (!target) throw new ApiError("المستخدم ده مش موجود.", 404);
    const { supportId, expiresAt } = await createSupportSession(user, targetUserId, reason);
    await logAudit({
      user: { ...user, centerId: target.centerId },
      action: AUDIT.SUPPORT_ACCESS_STARTED,
      entity: "SUPPORT_SESSION",
      entityId: supportId,
      after: { targetUser: target.name, targetUsername: target.username, reason: reason.trim(), expiresAt, minutes: 30 },
      reason: `دخول باسم ${target.name} (${target.username})`,
    });
    return ok({ ok: true, supportId, expiresAt });
  }

  // =================== الفرق (تنظيمية — بدون أي صلاحيات) ===================
  if (body.action?.startsWith("team-")) {
    const teamAction = body.action as "team-create" | "team-rename" | "team-set-status" | "team-add-member" | "team-remove-member" | "team-set-description";
    return teamActions(teamAction, body, user);
  }

  // تعديل الاسم المعروض لأي حساب (بما فيه مدير السنتر) — brief العرض ٤.٣: اسم واقعي بدل أكواد الاختبار
  if (body.action === "set-user-name") {
    const target = await db.user.findUnique({ where: { id: String(body.targetUserId ?? "") } });
    if (!target) throw new ApiError("الحساب مش موجود.", 404);
    const newName = String(body.newName ?? "").trim();
    if (newName.length < 3) throw new ApiError("الاسم قصير — 3 حروف على الأقل.", 422);
    await db.user.update({ where: { id: target.id }, data: { name: newName } });
    await logAudit({
      user, action: "تعديل الاسم المعروض لحساب",
      entity: "USER", entityId: target.id,
      before: { name: target.name }, after: { name: newName, username: target.username },
    });
    return ok({ ok: true });
  }

  // =================== مراجعة 28/12 13:20 — الأدمن يعدّل أي حساب من نفس الشاشة ===================
  // تغيير اسم الدخول — فريد على مستوى المنصة، والعملية بتتسجل بدون أي كلمة سر
  if (body.action === "set-user-username") {
    const target = await db.user.findUnique({ where: { id: String(body.targetUserId ?? "") } });
    if (!target) throw new ApiError("الحساب مش موجود.", 404);
    const uname = String(body.newUsername ?? "").trim().toLowerCase();
    if (!/^[a-z0-9_.@-]{3,32}$/.test(uname)) {
      throw new ApiError("اسم المستخدم: حروف إنجليزية/أرقام و . _ @ - (3-32 خانة) من غير مسافات.", 422);
    }
    const clash = await db.user.findUnique({ where: { username: uname } });
    if (clash && clash.id !== target.id) throw new ApiError(`اسم المستخدم «${uname}» مستخدم لحساب تاني.`, 409);
    if (uname === target.username) return ok({ ok: true, username: uname });
    await db.user.update({ where: { id: target.id }, data: { username: uname } });
    await logAudit({
      user, action: "تغيير اسم الدخول لحساب",
      entity: "USER", entityId: target.id,
      before: { name: target.name, username: target.username },
      after: { username: uname, note: "الجلسات المفتوحة فضلت شغالة — الدخول الجاي باسم المستخدم الجديد" },
    });
    return ok({ ok: true, username: uname });
  }

  // نقل حساب من سنتر لسنتر — الحساب نفسه (اسم الدخول/الكلمة/الصلاحيات/الأقسام) بينتقل،
  // وارتباطات البيانات بتفضل في سنترها الأصلي (تفصيلها في التقرير). نقل مدير = السنتر الهدف لازم يكون من غير مدير نشط.
  if (body.action === "transfer-user-center") {
    const target = await db.user.findUnique({ where: { id: String(body.targetUserId ?? "") } });
    if (!target) throw new ApiError("الحساب مش موجود.", 404);
    if (target.role === "ADMIN") throw new ApiError("حساب أدمن المنصة ملوش سنتر أصلًا — مفيش نقل.", 400);
    if (!target.centerId) throw new ApiError("الحساب ملوش سنتر حالي (طلب انضمام؟) — عيّنه الأول.", 400);
    const toCenterId = String(body.toCenterId ?? "");
    const toCenter = await db.center.findUnique({ where: { id: toCenterId }, select: { id: true, name: true, status: true } });
    if (!toCenter) throw new ApiError("السنتر الهدف مش موجود.", 404);
    if (toCenter.id === target.centerId) throw new ApiError("الحساب أصلًا في السنتر ده.", 400);
    const fromCenter = await db.center.findUnique({ where: { id: target.centerId }, select: { name: true } });

    const data: Record<string, unknown> = { centerId: toCenter.id };
    if (target.role === "MANAGER") {
      const mgrCount = await db.user.count({ where: { centerId: toCenter.id, role: "MANAGER", isActive: true, NOT: { id: target.id } } });
      if (mgrCount >= 1) throw new ApiError(`السنتر «${toCenter.name}» عليه مدير نشط خلاص — المدير الواحد للسنتر.`, 409);
    }
    // حساب مدرس مربوط بمدرس في السنتر القديم: الربط بيفك (كيان المدرس ومجموعاته وتسجيلاته
    // بتاعة السنتر القديم بتفضل مكانها) — والأدمن يقدر يربطه بمدرس في السنتر الجديد من نفس الشاشة.
    if (target.role === "TEACHER" && target.teacherRefId) {
      data.teacherRefId = null;
    }
    await db.user.update({ where: { id: target.id }, data: data as never });
    await logAudit({
      user, action: "نقل حساب بين سنترات",
      entity: "USER", entityId: target.id,
      before: { name: target.name, username: target.username, role: target.role, centerId: target.centerId, centerName: fromCenter?.name ?? "", teacherRefId: target.teacherRefId },
      after: { centerId: toCenter.id, centerName: toCenter.name, teacherRefId: data.teacherRefId ?? null, permissions: "اتنقلت مع الحساب", modules: "اتنقلت مع الحساب" },
      reason: "من لوحة المنصة (مراجعة 28/12 13:20-٤)",
    });
    return ok({ ok: true, toCenter: toCenter.name, unlinkedTeacherRef: data.teacherRefId === null });
  }

  // ربط/فك ربط حساب مدرس بمدرس من الجدول — نفس قواعد شاشة الموظفين بس من لوحة المنصة
  if (body.action === "link-teacher-ref") {
    const target = await db.user.findUnique({ where: { id: String(body.targetUserId ?? "") } });
    if (!target) throw new ApiError("الحساب مش موجود.", 404);
    if (!target.centerId) throw new ApiError("الحساب ملوش سنتر — الربط محتاج سنتر.", 400);
    if (target.role !== "TEACHER") throw new ApiError("الربط بمدرس لحسابات المدرسين بس (الدور = مدرس).", 400);
    const rawRef = body.teacherRefId == null ? null : String(body.teacherRefId);
    if (rawRef === null || rawRef === "") {
      // فك الربط
      if (!target.teacherRefId) return ok({ ok: true, teacherRefId: null });
      await db.user.update({ where: { id: target.id }, data: { teacherRefId: null } });
      await logAudit({
        user, action: "فك ربط حساب مدرس",
        entity: "USER", entityId: target.id,
        before: { name: target.name, teacherRefId: target.teacherRefId },
        after: { teacherRefId: null, note: "الحساب بقى بيشوف جدول السنتر كله" },
      });
      return ok({ ok: true, teacherRefId: null });
    }
    const teacher = await db.teacher.findFirst({ where: { id: rawRef, centerId: target.centerId } });
    if (!teacher) throw new ApiError("المدرس ده مش موجود في سنتر الحساب.", 404);
    const clash = await db.user.findFirst({
      where: { teacherRefId: teacher.id, NOT: { id: target.id } },
      select: { id: true, name: true, username: true },
    });
    if (clash) throw new ApiError(`المدرس ده مربوط بحساب «${clash.name}» (${clash.username}) — افكه الأول.`, 409);
    await db.user.update({ where: { id: target.id }, data: { teacherRefId: teacher.id } });
    await logAudit({
      user, action: "ربط حساب مدرس بمدرس",
      entity: "USER", entityId: target.id,
      before: { name: target.name, username: target.username, teacherRefId: target.teacherRefId },
      after: { teacherRefId: teacher.id, teacherName: teacher.name },
    });
    return ok({ ok: true, teacherRefId: teacher.id, teacherName: teacher.name });
  }

  // =================== تحرير حساب موظف من لوحة الأدمن (لكل حساب) ===================
  // نفس قواعد /api/staff بالظبط — بس من لوحة المنصة (كل حاجة مُدفوعة في سجل العمليات)
  if (body.action === "set-user-permissions" || body.action === "set-user-modules" || body.action === "set-user-status") {
    const target = await db.user.findUnique({ where: { id: String(body.targetUserId ?? "") } });
    if (!target || !target.centerId) throw new ApiError("الحساب ده مش موجود أو ملوش سنتر.", 404);
    if (target.role === "MANAGER") {
      throw new ApiError("حساب المدير بيتحكم من مدير السنتر نفسه — صلاحيات المدير كاملة دايمًا.", 400);
    }

    const data: Record<string, unknown> = {};

    if (body.action === "set-user-permissions") {
      const perms = body.permissions;
      if (!perms || typeof perms !== "object") throw new ApiError("مفيش صلاحيات في الطلب.");
      const validKeys = (Object.keys(perms) as PermissionId[]).filter((k) => k in PERMISSION_CATALOG);
      if (validKeys.length === 0) throw new ApiError("مفيش صلاحيات معروفة في الطلب.");
      const current = JSON.parse(target.permissions ?? "{}") as { grants?: Record<string, boolean> };
      const grants: Record<string, boolean> = current.grants ?? {};
      for (const k of validKeys) grants[k] = perms[k] === true;
      data.permissions = JSON.stringify({ grants });
      if ("ADD_STUDENT" in perms) data.canAddStudents = perms.ADD_STUDENT === true;
    }

    if (body.action === "set-user-modules") {
      const mods = body.modules as Record<string, boolean> | undefined;
      if (!mods || typeof mods !== "object") throw new ApiError("مفيش أقسام في الطلب.");
      const keys = Object.keys(mods).filter(isModuleKey);
      if (keys.length === 0) throw new ApiError("مفيش أقسام معروفة في الطلب.");
      const current = parseUserModuleGrants(target.modules);
      for (const k of keys as ModuleKey[]) {
        if (mods[k] === false) current[k] = false;
        else delete current[k];
      }
      data.modules = Object.keys(current).length ? JSON.stringify({ grants: current }) : null;
    }

    if (body.action === "set-user-status") {
      data.isActive = body.userStatus === true;
      if (target.id === user.id) throw new ApiError("مينفعش تقفل حسابك بنفسك.");
    }

    const targetCenterName = (await db.center.findUnique({ where: { id: target.centerId }, select: { name: true } }))?.name ?? "";
    await db.user.update({ where: { id: target.id }, data: data as never });
    const actionLabel =
      body.action === "set-user-permissions" ? "تعديل صلاحيات حساب" :
      body.action === "set-user-modules" ? "تعديل أقسام حساب" : "تغيير حالة حساب";
    await logAudit({
      user: { ...user, centerId: target.centerId },
      action: actionLabel, entity: "USER", entityId: target.id,
      before: { name: target.name, username: target.username, role: target.role, permissions: target.permissions, modules: target.modules, isActive: target.isActive },
      after: { ...data, name: target.name, username: target.username, role: target.role },
      reason: `من لوحة المنصة — ${target.name} (${targetCenterName})`,
    });
    return ok({ ok: true, action: body.action });
  }

  // =================== Batch 2 — طلبات المالك: إضافة سنتر مباشرة + إدارة حسابات الأدمن ===================
  if (body.action === "center-create") {
    // المالك بيضيف سنتر بنفسه من لوحة الأدمن — سنتر + سلّم/منهج + مدير اختياري في معاملة منطقية واحدة
    const name = String(body.name ?? "").trim();
    if (name.length < 3) throw new ApiError("اسم السنتر قصير — 3 حروف على الأقل.", 422);
    const rawSlug = String(body.slug ?? "")
      .trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
    let slug = rawSlug || `center-${Date.now().toString(36)}`;
    const slugClash = await db.center.findUnique({ where: { slug } });
    if (slugClash) throw new ApiError(`المعرف «${slug}» مستخدم لسنتر تاني — اختار معرف تاني.`, 409);

    const managerUsername = String(body.managerUsername ?? "").trim().toLowerCase();
    const managerPassword = String(body.managerPassword ?? "");
    if (managerUsername && managerUsername.length < 3) throw new ApiError("اسم مستخدم المدير قصير — 3 حروف على الأقل.", 422);
    if (managerPassword && managerPassword.length < 8) throw new ApiError("كلمة سر المدير لازم تكون 8 حروف على الأقل.", 422);
    if (managerUsername && !managerPassword) throw new ApiError("اكتب كلمة سر للمدير (8 حروف على الأقل).", 422);
    if (managerUsername) {
      const unameClash = await db.user.findUnique({ where: { username: managerUsername } });
      if (unameClash) throw new ApiError(`اسم المستخدم «${managerUsername}» مستخدم قبل كده — اختار تاني.`, 409);
    }

    const center = await db.center.create({
      data: { name, slug, status: "ACTIVE", codeScheme: "STAGE_GRADE_5" },
    });
    // السلّم القياسي أو المنهج المصري الكاني (القرار: مين يختار — المالك من نفس الفورم)
    const fullCurriculum = body.fullCurriculum === true;
    let seedSummary: Record<string, number>;
    if (fullCurriculum) {
      const res = await seedCenterCurriculum(center.id);
      seedSummary = res.created;
    } else {
      const ladder = await ensureAcademicLadder(center.id);
      seedSummary = { stages: ladder.stages, grades: ladder.grades, subjects: ladder.subjects, streams: 0, subjectGrades: 0 };
    }
    if (managerUsername && managerPassword) {
      await db.user.create({
        data: {
          centerId: center.id,
          username: managerUsername,
          passwordHash: hashPassword(managerPassword),
          name: `${name} — مدير`,
          role: "MANAGER",
          isActive: true,
        },
      });
    }
    await logAudit({
      user,
      action: "إضافة سنتر مباشر من لوحة الأدمن",
      entity: "CENTER",
      entityId: center.id,
      after: { name, slug, curriculum: fullCurriculum ? "full-egypt" : "standard", seedSummary, manager: managerUsername || null },
    });
    return ok({
      ok: true,
      center: { id: center.id, name: center.name, slug: center.slug },
      seedSummary,
      managerCreated: Boolean(managerUsername && managerPassword),
    }, { status: 201 });
  }

  if (body.action === "admin-create") {
    // حساب أدمن منصة جديد — كلمة السر من المالك نفسه (عمره ما بيتولد ولا بيتخزن في أي لوج)
    const username = String(body.newUsername ?? "").trim().toLowerCase();
    const displayName = String(body.newName ?? "").trim();
    const password = String(body.newPassword ?? "");
    if (username.length < 3) throw new ApiError("اسم المستخدم قصير — 3 حروف على الأقل.", 422);
    if (!displayName) throw new ApiError("اكتب اسم صاحب الحساب.", 422);
    if (password.length < 8) throw new ApiError("كلمة السر لازم تكون 8 حروف على الأقل.", 422);
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      throw new ApiError("كلمة السر لازم فيها حروف وأرقام على الأقل.", 422);
    }
    const clash = await db.user.findUnique({ where: { username } });
    if (clash) throw new ApiError(`اسم المستخدم «${username}» مستخدم قبل كده — اختار تاني.`, 409);
    const created = await db.user.create({
      data: { username, passwordHash: hashPassword(password), name: displayName, role: "ADMIN", isActive: true },
      select: { id: true, username: true, name: true },
    });
    await logAudit({ user, action: "إنشاء حساب أدمن منصة", entity: "USER", entityId: created.id, after: { username } });
    return ok({ ok: true, admin: created }, { status: 201 });
  }

  if (body.action === "admin-remove") {
    // إزالة حساب أدمن قديم — بحمايات: مش نفسك، مش آخر أدمن نشط، وسجل التدقيق بيفضل (userName محفوظ)
    const target = await db.user.findUnique({ where: { id: String(body.targetUserId ?? "") } });
    if (!target) throw new ApiError("الحساب مش موجود.", 404);
    if (target.role !== "ADMIN" || target.centerId !== null) throw new ApiError("ده مش حساب أدمن منصة.", 400);
    if (target.id === user.id) throw new ApiError("مينفعش تمسح حسابك انت — ادخل بحساب تاني وامسحه من هناك.", 400);
    const activeAdmins = await db.user.count({ where: { role: "ADMIN", centerId: null, isActive: true } });
    if (activeAdmins <= 1) throw new ApiError("ده آخر حساب أدمن نشط — أنشئ حساب جديد الأول وبعدين امسح القديم.", 409);
    try {
      // تنظيف ما بيتمنعش بالحذف: جلسات الدعم (FK required) والجلسات الفعالة (Cascade أصلًا احتياط)
      await db.$transaction([
        db.supportSession.deleteMany({ where: { adminId: target.id } }),
        db.authSession.deleteMany({ where: { userId: target.id } }),
        db.user.delete({ where: { id: target.id } }),
      ]);
    } catch {
      throw new ApiError("الحساب مرتبط بسجلات اعتماد/فرق مش ممكن تتمسح معاها — اعمله غير نشط من نفس الشاشة بدل الحذف.", 409);
    }
    await logAudit({ user, action: "إزالة حساب أدمن منصة", entity: "USER", entityId: target.id, after: { username: target.username, deleted: true } });
    return ok({ ok: true });
  }

  if (body.action === "admin-set-password") {
    // شاشة الحسابات — تعيين كلمة سر أي حساب (أدمن منصة/موظف سنتر/حساب مدرس مربوط).
    // كلمة السر مشفّرة scrypt ولا تُسجَّل في أي لوج أبدًا — لو اتولدت تلقائيًا بترجع مرة واحدة في الرد ده بس.
    const target = await db.user.findUnique({ where: { id: String(body.targetUserId ?? "") } });
    if (!target) throw new ApiError("الحساب مش موجود.", 404);
    let password = String(body.newPassword ?? "");
    if (body.generate) {
      // توليد قوي: 16 خانة من أبجدية واضحة (بدون أحرف متشابهة) — حروف وأرقام مضمونة
      const alpha = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ";
      const digits = "23456789";
      const all = alpha + digits;
      const chars = [alpha[randomInt(alpha.length)], alpha[randomInt(alpha.length)], digits[randomInt(digits.length)], digits[randomInt(digits.length)]];
      for (let i = 0; i < 12; i++) chars.push(all[randomInt(all.length)]);
      // خلط فيشر-ييتس بـ randomInt
      for (let i = chars.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
      }
      password = chars.join("");
    }
    if (password.length < 8) throw new ApiError("كلمة السر لازم 8 حروف على الأقل.", 422);
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new ApiError("كلمة السر لازم فيها حروف وأرقام على الأقل.", 422);
    await db.$transaction([
      db.user.update({
        where: { id: target.id },
        data: {
          passwordHash: hashPassword(password),
          // إجبار تغيير الكلمة المؤقتة عند أول دخول — افتراضيًا مع التوليد، واليدوي بقرار الأدمن (brief الإنتاج ١.٢)
          mustChangePassword: body.mustChange === undefined ? body.generate === true : body.mustChange === true,
        },
      }),
      // قفل أي جلسة مفتوحة بالحساب — كلمة السر الجديدة هي المفتاح الوحيد
      db.authSession.deleteMany({ where: { userId: target.id } }),
    ]);
    await logAudit({
      user, action: target.id === user.id ? "تغيير كلمة سر حسابي" : "تعيين كلمة سر حساب",
      entity: "USER", entityId: target.id,
      after: { username: target.username, generated: body.generate === true, mustChange: body.mustChange === undefined ? body.generate === true : body.mustChange === true }, // الباسورد نفسه عمره ما بيتخزن في اللوج
    });
    return ok({ ok: true, ...(body.generate ? { password } : {}) });
  }

  if (body.action === "center-create-staff") {
    // إنشاء حساب مدير/موظف لسنتر موجود من لوحة الأدمن — كلمة سر مؤقتة تظهر مرة واحدة
    // + إجبار تغييرها عند أول دخول (brief الإنتاج ١.٢). الكلمة عمره ما بتتخزن في أي لوج.
    const centerStaff = await db.center.findUnique({ where: { id: String(body.centerId ?? "") } });
    if (!centerStaff) throw new ApiError("السنتر ده مش موجود.", 404);
    const name = String(body.name ?? "").trim();
    const username = String(body.username ?? "").trim().toLowerCase();
    const role = String(body.role ?? "MANAGER").toUpperCase();
    if (name.length < 3) throw new ApiError("اكتب اسم صاحب الحساب (3 حروف على الأقل).", 422);
    if (!/^[a-z0-9_.]{3,20}$/.test(username)) {
      throw new ApiError("اسم المستخدم لازم يكون حروف إنجليزية أو أرقام (3-20 حرف) من غير مسافات.", 422);
    }
    if (!["MANAGER", "RECEPTIONIST"].includes(role)) throw new ApiError("الوظيفة لازم تكون مدير أو استقبال.", 422);
    const unameClash = await db.user.findUnique({ where: { username } });
    if (unameClash) throw new ApiError(`اسم المستخدم «${username}» مستخدم قبل كده — اختار تاني.`, 409);
    if (role === "MANAGER") {
      const activeManager = await db.user.count({ where: { centerId: centerStaff.id, role: "MANAGER", isActive: true } });
      if (activeManager >= 1) throw new ApiError("السنتر ده عليه مدير نشط بالفعل — عايز تعيين كلمة سر له من شاشة الحسابات بدل ده.", 409);
    }
    let password = String(body.newPassword ?? "");
    const generated = body.generate === true || !password;
    if (generated) {
      // نفس مولّد تعيين الكلمة: 16 خانة بدون أحرف متشابهة — حروف وأرقام مضمونة
      const alpha = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ";
      const digits = "23456789";
      const all = alpha + digits;
      const chars = [alpha[randomInt(alpha.length)], alpha[randomInt(alpha.length)], digits[randomInt(digits.length)], digits[randomInt(digits.length)]];
      for (let i = 0; i < 12; i++) chars.push(all[randomInt(all.length)]);
      for (let i = chars.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
      }
      password = chars.join("");
    } else {
      if (password.length < 8) throw new ApiError("كلمة السر لازم 8 حروف على الأقل.", 422);
      if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new ApiError("كلمة السر لازم فيها حروف وأرقام على الأقل.", 422);
    }
    const created = await db.user.create({
      data: {
        centerId: centerStaff.id,
        username,
        name,
        role,
        passwordHash: hashPassword(password),
        isActive: true,
        canAddStudents: true,
        mustChangePassword: true, // الكلمة المؤقتة بتتغير إجباريًا عند أول دخول
      },
      select: { id: true, username: true, name: true, role: true },
    });
    await logAudit({
      user, action: "إنشاء حساب موظف سنتر من لوحة الأدمن",
      entity: "USER", entityId: created.id,
      after: { username, role, centerId: centerStaff.id, center: centerStaff.name, generated }, // الكلمة المؤقتة مش بتتسجل
    });
    return ok({ ok: true, staff: created, password }, { status: 201 });
  }

  const center = await db.center.findUnique({ where: { id: String(body.centerId ?? "") } });
  if (!center) throw new ApiError("السنتر ده مش موجود.", 404);

  if (body.action === "center-cleanup-demo") {
    // تنظيف بيانات العرض/الاختبار من سنتر واحد محدد بالحرف (brief العرض ٢ + الإنتاج ٣.٢/٣.٣):
    // - المجموعات والمدرسون بأسماء اختبار → أرشفة (soft delete) مع أعداد السجلات المرتبطة
    // - الطلاب بأسماء اختبار → أرشفة فقط لو مفيش أي حركة مالية/حضور عليهم، وإلا بيتعرضوا للقرار اليدوي
    // - الإعلانات التالفة (نص غير مفهوم/اختبار) → حذف فعلي (الإشعارات والصور بتتمسح معاه بالسكيما)
    // - إشعارات الموظفين غير المقروءة → تتقفل (٢.٤)
    // dryRun=true يرجّع القايمة كاملة (اسم + ID + الأعداد) بدون أي كتابة — القايمة دي بتتحفظ في التقرير.
    const target = await db.center.findUnique({ where: { id: String(body.centerId ?? "") } });
    if (!target) throw new ApiError("السنتر مش موجود.", 404);
    const dryRun = body.dryRun === true;
    const JUNK = /(test|qae|تجربة|اختبار|فحص|لنبتشلتت)/i;

    // المجموعات المرشحة + أعداد الارتباط
    const groupsRaw = await db.group.findMany({
      where: { centerId: target.id },
      select: { id: true, name: true, isActive: true, _count: { select: { students: true, sessions: true, schedules: true } } },
    });
    const junkGroups = groupsRaw.filter((g) => JUNK.test(g.name) && g.isActive);
    const studentsRaw = await db.student.findMany({
      where: { centerId: target.id, status: { not: "ARCHIVED" } },
      select: { id: true, name: true, status: true, _count: { select: { txns: true, attendance: true, registrations: true } } },
    });
    const junkStudents = studentsRaw.filter((s) => JUNK.test(s.name));
    const safeStudents = junkStudents.filter((s) => s._count.txns === 0 && s._count.attendance === 0);
    const riskyStudents = junkStudents.filter((s) => s._count.txns > 0 || s._count.attendance > 0);
    const teachersRaw = await db.teacher.findMany({
      where: { centerId: target.id },
      select: { id: true, name: true, isActive: true, _count: { select: { groups: true, settlements: true } } },
    });
    const junkTeachers = teachersRaw.filter((t) => JUNK.test(t.name) && t.isActive);
    const safeTeachers = junkTeachers.filter((t) => t._count.groups === 0 && t._count.settlements === 0);
    const riskyTeachers = junkTeachers.filter((t) => t._count.groups > 0 || t._count.settlements > 0);
    // الإعلانات التالفة: نص غير مفهوم أو أسماء اختبار
    const announcementsRaw = await db.announcement.findMany({
      where: { centerId: target.id },
      select: { id: true, title: true, body: true, recipients: true, _count: { select: { notifications: true, images: true } } },
    });
    const junkAnnouncements = announcementsRaw.filter((a) => JUNK.test(a.title) || JUNK.test(a.body) || a.body.trim().length < 8);
    // إشعارات الموظفين غير المقروءة
    const unreadNotifs = await db.staffNotification.count({ where: { readAt: null, user: { centerId: target.id } } });

    const list = {
      center: { id: target.id, name: target.name },
      groups: junkGroups.map((g) => ({ id: g.id, name: g.name, students: g._count.students, sessions: g._count.sessions, schedules: g._count.schedules })),
      studentsSafe: safeStudents.map((s) => ({ id: s.id, name: s.name })),
      studentsRisky: riskyStudents.map((s) => ({ id: s.id, name: s.name, transactions: s._count.txns, attendances: s._count.attendance })),
      teachersSafe: safeTeachers.map((t) => ({ id: t.id, name: t.name })),
      teachersRisky: riskyTeachers.map((t) => ({ id: t.id, name: t.name, groups: t._count.groups, settlements: t._count.settlements })),
      announcements: junkAnnouncements.map((a) => ({ id: a.id, title: a.title, notifications: a._count.notifications, images: a._count.images })),
      unreadNotifs,
    };

    if (dryRun) return ok({ ok: true, dryRun: true, list, plan: { archiveGroups: list.groups.length, archiveStudents: list.studentsSafe.length, archiveTeachers: list.teachersSafe.length, deleteAnnouncements: list.announcements.length, markNotifs: unreadNotifs, manualReview: [...list.studentsRisky, ...list.teachersRisky].length } });

    // التنفيذ — كل الحذف/الأرشفة محصور بالسنتر اللي باتخد بالـ centerId
    const [archivedGroups, archivedStudents, archivedTeachers, deletedAnnouncements, markedNotifs] = await db.$transaction([
      ...junkGroups.map((g) => db.group.update({ where: { id: g.id }, data: { isActive: false } })),
      ...safeStudents.map((s) => db.student.update({ where: { id: s.id }, data: { status: "ARCHIVED" } })),
      ...safeTeachers.map((t) => db.teacher.update({ where: { id: t.id }, data: { isActive: false } })),
      ...junkAnnouncements.map((a) => db.announcement.delete({ where: { id: a.id } })),
      db.staffNotification.updateMany({ where: { readAt: null, user: { centerId: target.id } }, data: { readAt: new Date() } }),
    ]);
    await logAudit({
      user, action: "تنظيف بيانات الاختبار من سنتر (أرشفة وحذف إعلانات تالفة)",
      entity: "CENTER", entityId: target.id,
      after: {
        center: target.name,
        archivedGroups: junkGroups.length, archivedStudents: safeStudents.length, archivedTeachers: safeTeachers.length,
        deletedAnnouncements: junkAnnouncements.length, markedNotifs,
        manualReview: [...riskyStudents, ...riskyTeachers].map((r) => ("name" in r ? r.name : "")),
      },
    });
    return ok({
      ok: true,
      archivedGroups: junkGroups.length, archivedStudents: safeStudents.length, archivedTeachers: safeTeachers.length,
      deletedAnnouncements: junkAnnouncements.length, markedNotifs,
      manualReview: {
        students: list.studentsRisky, teachers: list.teachersRisky,
        note: "سجلات عليها حركات مالية/حضور — محتاجة قرار يدوي من صاحب المنتج، ممنوع المسح التلقائي.",
      },
    });
  }

  if (body.action === "center-update-info") {
    // تعديل هوية السنتر (الاسم/العنوان/التليفون/الوصف) من لوحة الأدمن — من الإعدادات مش من الكود (brief العرض ٤.١/٤.٢)
    const name = body.name !== undefined ? String(body.name).trim() : undefined;
    const address = body.address !== undefined ? String(body.address).trim() : undefined;
    const phone = body.phone !== undefined ? String(body.phone).trim() : undefined;
    const slogan = body.slogan !== undefined ? String(body.slogan).trim() : undefined;
    if (name !== undefined && name.length < 3) throw new ApiError("اسم السنتر قصير — 3 حروف على الأقل.", 422);
    const data: Record<string, string> = {};
    if (name !== undefined && name) data.name = name;
    if (address !== undefined) data.address = address || null as unknown as string;
    if (phone !== undefined) data.phone = phone || null as unknown as string;
    if (slogan !== undefined) data.slogan = slogan || null as unknown as string;
    if (!Object.keys(data).length) throw new ApiError("مفيش أي تغييرات.", 422);
    await db.center.update({ where: { id: center.id }, data });
    await logAudit({
      user, action: "تعديل هوية سنتر من لوحة الأدمن",
      entity: "CENTER", entityId: center.id,
      after: { center: center.name, fields: Object.keys(data) }, // القيم القديمة/الجديدة للنصوص فقط — بدون أي أسرار
    });
    return ok({ ok: true });
  }

  if (body.action === "center-seed-curriculum") {
    // بذر المنهج المصري الكامل لسنتر موجود (brief الإنتاج ٢.٤): مراحل + 12 صف + شعب + مواد + مصفوفة.
    // آمن بالكامل: البذر idempotent على مستوى العنصر — بيضيف الناقص بس وبيسجل الموجود في skipped،
    // والرفض النهائي بس لما المنهج يبقى مكتمل (مراجعة 28/12 بند ٥: سنتر جزئي زي QAE1 يكمّل 12 صف).
    const dryRun = body.dryRun === true;
    const res = await seedCenterCurriculum(center.id, dryRun);
    // الرفض الواضح بس لما مفيش أي حاجة ناقصة (التشغيل التاني على سنتر مكتمل)
    const nothingToAdd = res.created.grades === 0 && res.created.subjects === 0 && res.created.stages === 0;
    if (nothingToAdd && !dryRun) {
      throw new ApiError(
        `«${center.name}» عليه المنهج الكامل خلاص (12 صف + المواد) — مفيش حاجة تتزرع. التشغيل التاني مرفوض عشان مفيش تكرار.`,
        409,
      );
    }
    if (!dryRun) {
      await logAudit({
        user, action: "بذر المنهج المصري الكامل للسنتر",
        entity: "CENTER", entityId: center.id,
        after: { center: center.name, created: res.created, skipped: res.skipped.length },
      });
    }
    return ok({ ok: true, dryRun, created: res.created, skipped: res.skipped });
  }

  if (body.action === "renew") {
    const sub = await db.subscription.findUnique({ where: { centerId: center.id } });
    if (!sub) throw new ApiError("السنتر ده ملوش اشتراك.", 404);

    // الفوترة على كل الطلاب المسجلين غير الأرشيف — بتسعير شرائح النخبة
    const totalStudents = await db.student.count({ where: { centerId: center.id, status: { not: "ARCHIVED" } } });
    if (totalStudents >= PRICING.hardLimitStudents) {
      throw new ApiError(`السنتر ده وصل الحد الأقصى (${PRICING.hardLimitStudents.toLocaleString("en-EG")} طالب) — مينفعش تجدد قبل أرشفة طلاب.`, 409);
    }
    const amount = monthlyBillPiastres(totalStudents) * Math.min(Math.max(Number(body.months ?? 1), 1), 12);
    const avgPerStudent = totalStudents > 0 ? Math.round(amount / totalStudents) : 0;
    const months = Math.min(Math.max(Number(body.months ?? 1), 1), 12);
    const renewal = new Date(sub.renewalDate);
    // renewal counts from the later of (today, current renewal)
    const base = renewal > new Date(today) ? renewal : new Date(today);
    const newRenewal = new Date(base.getTime() + months * 30 * 86400000).toISOString().slice(0, 10);

    await db.$transaction(async (tx) => {
      await tx.subscription.update({
        where: { centerId: center.id },
        data: {
          status: "ACTIVE", renewalDate: newRenewal,
          paymentStatus: body.markPaid === false ? "PENDING" : "PAID",
          pricePerStudent: avgPerStudent,
          lastRenewedAt: new Date(), graceUntil: null, cancelledAt: null,
        },
      });
      await tx.platformBilling.create({
        data: {
          centerId: center.id, students: totalStudents, pricePerStudent: avgPerStudent,
          amount, periodStart: today, periodEnd: newRenewal,
          status: body.markPaid === false ? "PENDING" : "PAID", createdBy: user.id,
        },
      });
      // Make sure center is active again
      await tx.center.update({ where: { id: center.id }, data: { status: "ACTIVE" } });
    });

    // سجل حياة الاشتراك (spec §7)
    await recordSubEvent({
      subscriptionId: sub.id, centerId: center.id, type: "RENEWED",
      fromStatus: sub.status, toStatus: "ACTIVE", amount,
      note: `تجديد ${months} شهر لغاية ${newRenewal} (${body.markPaid === false ? "غير مدفوع" : "مدفوع"})`,
      userId: user.id, userName: user.name,
    });

    await logAudit({
      user: { ...user, centerId: center.id },
      action: AUDIT.SUBSCRIPTION_RENEWED,
      entity: "SUBSCRIPTION",
      entityId: sub.id,
      before: { renewalDate: sub.renewalDate, status: sub.status },
      after: { renewalDate: newRenewal, amount, students: totalStudents, months, pricing: "tiered" },
    });
    return ok({ renewed: true, renewalDate: newRenewal, amount, students: totalStudents, months });
  }

  if (body.action === "set-plan") {
    const plan = await db.subscriptionPlan.findUnique({
      where: { id: String(body.planId ?? "") },
      select: { id: true, name: true, pricePerStudent: true },
    });
    if (!plan) throw new ApiError("الخطة دي مش موجودة.", 404);
    const sub = await db.subscription.findUnique({ where: { centerId: center.id } });
    if (!sub) throw new ApiError("السنتر ده ملوش اشتراك.", 404);
    await db.subscription.update({
      where: { centerId: center.id },
      data: { planId: plan.id, pricePerStudent: plan.pricePerStudent },
    });
    await recordSubEvent({
      subscriptionId: sub.id, centerId: center.id, type: "PLAN_CHANGE",
      note: `تغيير الخطة لـ ${plan.name} (${plan.pricePerStudent} قرش/طالب/شهر)`,
      userId: user.id, userName: user.name,
    });
    await logAudit({
      user: { ...user, centerId: center.id },
      action: AUDIT.SUBSCRIPTION_RENEWED,
      entity: "SUBSCRIPTION",
      entityId: sub.id,
      before: { plan: sub.planId, pricePerStudent: sub.pricePerStudent },
      after: { plan: plan.name, pricePerStudent: plan.pricePerStudent },
      reason: "تغيير خطة",
    });
    return ok({ ok: true });
  }

  if (body.action === "set-status") {
    const status = body.status === "ACTIVE" ? "ACTIVE" : "SUSPENDED";
    await db.center.update({ where: { id: center.id }, data: { status } });
    await logAudit({
      user: { ...user, centerId: center.id },
      action: AUDIT.CENTER_STATUS_CHANGED,
      entity: "CENTER",
      entityId: center.id,
      before: { status: center.status },
      after: { status },
    });
    return ok({ ok: true, status });
  }

  // =================== استحقاقات الأقسام (Master Prompt §3/§5) ===================
  // ملاحظة أمنية: الأكشنز دي للأدمن (منصة) بس — مدير السنتر ميعرفش يفتح قسم
  // مستثنى من خطته (override السنتر بيطفي بس — التقييم في entitlements.ts).
  if (body.action === "set-plan-features") {
    // قراءة آمنة لعمود features — لو السكيما لسه متزامتش نقول بوضوح بدل 500 صامت
    const planId = String(body.planId ?? "");
    const beforeRaw = await safePlanFeaturesRaw(planId);
    if (beforeRaw === null && planId && !(await db.subscriptionPlan.findUnique({ where: { id: planId }, select: { id: true } }))) {
      throw new ApiError("الخطة دي مش موجودة.", 404);
    }
    const plan = { id: planId, features: beforeRaw };
    try {
      if (body.clearFeatures) {
        // الخطة الكاملة — كل الأقسام
        await db.subscriptionPlan.update({ where: { id: plan.id }, data: { features: null } });
      } else {
        const feats = Array.isArray(body.features) ? body.features : [];
        if (!feats.length) throw new ApiError("اختار قسم واحد على الأقل — أو استخدم «الخطة الكاملة».", 400);
        for (const f of feats) if (!isModuleKey(f)) throw new ApiError(`قسم مش معروف: ${f}.`, 400);
        await db.subscriptionPlan.update({
          where: { id: plan.id },
          data: { features: JSON.stringify(MODULE_KEYS.filter((k) => feats.includes(k))) },
        });
      }
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError("تعديل ميزات الخطة محتاج مزامنة قاعدة البيانات الأول — جرب تاني بعد إعادة النشر.", 503);
    }
    // إلغاء كاش الاستحقاق لكل السنترات على الخطة دي + تدقيق
    const affected = await db.subscription.findMany({ where: { planId: plan.id }, select: { centerId: true } });
    for (const a of affected) invalidateEntitlements(a.centerId);
    await logAudit({
      user,
      action: "PLAN_FEATURES_CHANGED",
      entity: "SUBSCRIPTION_PLAN",
      entityId: plan.id,
      before: { features: plan.features },
      after: { features: body.clearFeatures ? null : JSON.stringify(body.features ?? []) },
      reason: body.reason ?? "تعديل ميزات الخطة",
    });
    return ok({ ok: true, affectedCenters: affected.length });
  }

  if (body.action === "set-center-modules") {
    const updates = Array.isArray(body.modules) ? body.modules : [];
    if (!updates.length) throw new ApiError("مفيش تغييرات — حدد الأقسام.", 400);
    const before = await db.centerCapability.findMany({ where: { centerId: center.id, key: { startsWith: "module:" } } });
    for (const u of updates) {
      const key = String(u.key ?? "");
      if (!isModuleKey(key)) throw new ApiError(`قسم مش معروف: ${key}.`, 400);
      const okey = moduleOverrideKey(key as ModuleKey);
      if (u.enabled === true) {
        // إزالة override (القسم يرجع لحكم الخطة/الافتراضي)
        await db.centerCapability.deleteMany({ where: { centerId: center.id, key: okey } });
      } else {
        await db.centerCapability.upsert({
          where: { centerId_key: { centerId: center.id, key: okey } },
          create: { centerId: center.id, key: okey, enabled: false },
          update: { enabled: false },
        });
      }
    }
    invalidateEntitlements(center.id);
    invalidateCenterCapabilities(center.id);
    await logAudit({
      user: { ...user, centerId: center.id },
      action: "CENTER_MODULES_CHANGED",
      entity: "CENTER",
      entityId: center.id,
      before: { overrides: before.map((b) => ({ key: b.key, enabled: b.enabled })) },
      after: { updates },
      reason: body.reason ?? "تعديل أقسام السنتر من لوحة المنصة",
    });
    return ok({ ok: true });
  }

  // =================== دورة حياة الاشتراك (spec §7) ===================
  // كل انتقال بيتسجل في SubscriptionEvent — ومفيش أي حذف بيانات سنتر أبدًا.
  if (body.action === "sub-lifecycle") {
    const sub = await db.subscription.findUnique({ where: { centerId: center.id } });
    if (!sub) throw new ApiError("السنتر ده ملوش اشتراك.", 404);
    const op = String(body.op ?? "");
    const note = body.note ? String(body.note).trim() || null : null;
    const today = todayStr();

    if (op === "start-trial") {
      const days = Math.min(Math.max(Number(body.days ?? 14), 1), 60);
      const trialEnds = new Date(Date.now() + days * 86400000);
      const renewal = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
      await db.subscription.update({
        where: { centerId: center.id },
        data: { status: "TRIAL", trialEndsAt: trialEnds, renewalDate: renewal, graceUntil: null, cancelledAt: null },
      });
      await recordSubEvent({ subscriptionId: sub.id, centerId: center.id, type: "TRIAL_START", fromStatus: sub.status, toStatus: "TRIAL", note: note ?? `تجربة ${days} يوم لغاية ${renewal}`, userId: user.id, userName: user.name });
      await logAudit({ user: { ...user, centerId: center.id }, action: AUDIT.CENTER_STATUS_CHANGED, entity: "SUBSCRIPTION", entityId: sub.id, before: { status: sub.status }, after: { status: "TRIAL" }, reason: note ?? "بدء تجربة" });
      return ok({ ok: true, status: "TRIAL" });
    }

    if (op === "apply-grace") {
      const days = Math.min(Math.max(Number(body.days ?? GRACE_DAYS_DEFAULT), 1), 30);
      const graceUntil = new Date(Date.now() + days * 86400000);
      await db.subscription.update({
        where: { centerId: center.id },
        data: { status: "GRACE", graceUntil, trialEndsAt: null, cancelledAt: null },
      });
      await recordSubEvent({ subscriptionId: sub.id, centerId: center.id, type: "GRACE_APPLIED", fromStatus: sub.status, toStatus: "GRACE", note: note ?? `فترة سماح ${days} يوم`, userId: user.id, userName: user.name });
      await logAudit({ user: { ...user, centerId: center.id }, action: AUDIT.CENTER_STATUS_CHANGED, entity: "SUBSCRIPTION", entityId: sub.id, before: { status: sub.status }, after: { status: "GRACE" }, reason: note ?? "منح فترة سماح" });
      return ok({ ok: true, status: "GRACE" });
    }

    if (op === "cancel") {
      await db.subscription.update({
        where: { centerId: center.id },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });
      await recordSubEvent({ subscriptionId: sub.id, centerId: center.id, type: "CANCELLED", fromStatus: sub.status, toStatus: "CANCELLED", note: note ?? "إلغاء الاشتراك — بيانات السنتر محفوظة ومفيش أي حذف تلقائي", userId: user.id, userName: user.name });
      await logAudit({ user: { ...user, centerId: center.id }, action: AUDIT.CENTER_STATUS_CHANGED, entity: "SUBSCRIPTION", entityId: sub.id, before: { status: sub.status }, after: { status: "CANCELLED" }, reason: note ?? "إلغاء اشتراك" });
      return ok({ ok: true, status: "CANCELLED" });
    }

    if (op === "expire") {
      // انتهاء صريح — بدون أي حذف/تعطيل تلقائي (spec §7 CRITICAL)
      await db.subscription.update({
        where: { centerId: center.id },
        data: { status: "EXPIRED", graceUntil: null },
      });
      await recordSubEvent({ subscriptionId: sub.id, centerId: center.id, type: "STATUS_CHANGE", fromStatus: sub.status, toStatus: "EXPIRED", note: note ?? "تحديد الحالة منتهي — مفيش أي حذف بيانات", userId: user.id, userName: user.name });
      await logAudit({ user: { ...user, centerId: center.id }, action: AUDIT.CENTER_STATUS_CHANGED, entity: "SUBSCRIPTION", entityId: sub.id, before: { status: sub.status }, after: { status: "EXPIRED" }, reason: note ?? "تحديد اشتراك منتهي" });
      return ok({ ok: true, status: "EXPIRED" });
    }

    throw new ApiError("عملية الاشتراك دي مش معروفة.", 400);
  }

  // سجل حياة الاشتراك للعرض
  if (body.action === "sub-events") {
    const sub = await db.subscription.findUnique({ where: { centerId: center.id } });
    if (!sub) throw new ApiError("السنتر ده ملوش اشتراك.", 404);
    const events = await db.subscriptionEvent.findMany({
      where: { subscriptionId: sub.id },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return ok({ events });
  }

  throw new ApiError("العملية دي مش معروفة.");
});

/** عمليات الفرق — كلها أدمن، وتنظيمية بحتة (مش بتغير أي صلاحيات) */
async function teamActions(
  action: "team-create" | "team-rename" | "team-set-status" | "team-add-member" | "team-remove-member" | "team-set-description",
  body: AdminAction,
  user: Awaited<ReturnType<typeof requireAdmin>>,
) {
  if (action === "team-create") {
    const name = String(body.name ?? "").trim();
    if (name.length < 2) throw new ApiError("اكتب اسم الفريق (حرفين على الأقل).");
    const exists = await db.team.findUnique({ where: { name } });
    if (exists) throw new ApiError("فيه فريق بنفس الاسم خلاص.", 409);
    const team = await db.team.create({
      data: { name, description: body.description?.trim() || null },
    });
    await logAudit({ user, action: AUDIT.TEAM_CREATED, entity: "TEAM", entityId: team.id, after: { name } });
    return ok({ team: { id: team.id, name: team.name } }, { status: 201 });
  }

  const team = await db.team.findUnique({
    where: { id: String(body.teamId ?? "") },
    include: { members: { include: { user: { select: { name: true, username: true } } } } },
  });
  if (!team) throw new ApiError("الفريق ده مش موجود.", 404);

  if (action === "team-rename") {
    const name = String(body.name ?? "").trim();
    if (name.length < 2) throw new ApiError("اكتب اسم الفريق (حرفين على الأقل).");
    const exists = await db.team.findFirst({ where: { name, id: { not: team.id } } });
    if (exists) throw new ApiError("فيه فريق تاني بنفس الاسم.", 409);
    await db.team.update({ where: { id: team.id }, data: { name } });
    await logAudit({ user, action: AUDIT.TEAM_RENAMED, entity: "TEAM", entityId: team.id, before: { name: team.name }, after: { name } });
    return ok({ ok: true });
  }

  if (action === "team-set-description") {
    const description = String(body.description ?? "").trim() || null;
    await db.team.update({ where: { id: team.id }, data: { description } });
    await logAudit({ user, action: AUDIT.TEAM_RENAMED, entity: "TEAM", entityId: team.id, before: { description: team.description }, after: { description } });
    return ok({ ok: true });
  }

  if (action === "team-set-status") {
    const isActive = body.status === "ACTIVE";
    await db.team.update({ where: { id: team.id }, data: { isActive } });
    await logAudit({ user, action: AUDIT.TEAM_STATUS_CHANGED, entity: "TEAM", entityId: team.id, before: { isActive: team.isActive }, after: { isActive } });
    return ok({ ok: true, isActive });
  }

  if (action === "team-add-member") {
    const member = await db.user.findUnique({ where: { id: String(body.userId ?? "") } });
    if (!member) throw new ApiError("المستخدم ده مش موجود.", 404);
    const exists = await db.teamMember.findUnique({
      where: { teamId_userId: { teamId: team.id, userId: member.id } },
    });
    if (exists) throw new ApiError(`${member.name} عضو في الفريق ده خلاص.`, 409);
    await db.teamMember.create({
      data: { teamId: team.id, userId: member.id, addedById: user.id },
    });
    await logAudit({
      user, action: AUDIT.TEAM_MEMBER_ADDED, entity: "TEAM", entityId: team.id,
      after: { member: member.name, username: member.username },
    });
    return ok({ ok: true }, { status: 201 });
  }

  if (action === "team-remove-member") {
    const membership = await db.teamMember.findFirst({
      where: { teamId: team.id, userId: String(body.userId ?? "") },
      include: { user: { select: { name: true, username: true } } },
    });
    if (!membership) throw new ApiError("العضو ده مش في الفريق ده.", 404);
    await db.teamMember.delete({ where: { id: membership.id } });
    await logAudit({
      user, action: AUDIT.TEAM_MEMBER_REMOVED, entity: "TEAM", entityId: team.id,
      before: { member: membership.user.name, username: membership.user.username },
    });
    return ok({ ok: true });
  }

  throw new ApiError("العملية دي مش معروفة.");
}

/** PUT /api/admin — create a plan (platform config) */
export const PUT = handler(async (req: Request) => {
  const user = await requireAdmin();
  const body = await readJson<{ name?: string; pricePerStudent?: number; maxStudents?: number | null }>(req);
  const name = String(body.name ?? "").trim();
  if (!name) throw new ApiError("اكتب اسم الخطة.");
  const price = toPiastres(Number(body.pricePerStudent ?? 0));
  if (price <= 0) throw new ApiError("سعر الطالب لازم يكون أكبر من صفر.");
  const plan = await db.subscriptionPlan.create({
    data: { name, pricePerStudent: price, maxStudents: body.maxStudents ?? null },
  });
  return ok({ plan: { id: plan.id } }, { status: 201 });
});
