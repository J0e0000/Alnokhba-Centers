import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, requireManager, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { getCenterCapabilities, invalidateCenterCapabilities, capabilityNumber } from "@/lib/center-capabilities";
import { clearPeekCache } from "@/lib/peek-cache";
import { CAPABILITY_CATALOG, defaultCapabilityConfig, isCapabilityKey } from "@/lib/capabilities";
import { getEffectiveModules, getEffectiveModulesForUser, invalidateEntitlements } from "@/lib/entitlements";
import { isModuleKey, moduleOverrideKey, MODULE_CATALOG } from "@/lib/modules";
import { isSingleTenantMode } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/**
 * GET /api/center/capabilities — قدرات المركز (لأي موظف مسجّل).
 * الواجهات بتتكيف بيها: كل شاشة بتعرض بس الميزات المفعّلة.
 */
export const GET = handler(async () => {
  const user = await requireCenterUser();
  const caps = await getCenterCapabilities(user.centerId);
  const ent = await getEffectiveModules(user.centerId);
  // أقسام المنتج *للحساب ده* — قيود الحساب (User.modules) بتطبق فوق حالة السنتر
  // (المدير شايف السنتر زي ما هو — قيود الحساب مش بتنطبق عليه)
  const userModules = await getEffectiveModulesForUser(user.centerId, user);
  return ok({
    capabilities: caps,
    catalog: CAPABILITY_CATALOG,
    canManage: user.role === "MANAGER",
    // نسخة السنتر (NK_SINGLE_TENANT=1): أقسام المنتج بيتحكم فيها أدمن المنصة بس —
    // الواجهة بتخفي تاب «أقسام المنتج» عن المدير (والسيرفر بيرفض تعديلاته برضه)
    singleTenant: isSingleTenantMode(),
    // أقسام المنتج الفعلية للسنتر (استحقاق الخطة/الاشتراك/السنتر) — Master Prompt §8
    modules: ent.modules,
    // أقسام المنتج الفعلية *للحساب ده* — الواجهة بتتكيف بيها (شيل/hiding على مستوى الموظف)
    userModules,
    moduleCatalog: MODULE_CATALOG,
    subscription: ent.subscription,
  });
});

type PatchBody = {
  capabilities?: Array<{ key?: string; enabled?: boolean; config?: Record<string, unknown> }>;
  modules?: Array<{ key?: string; enabled?: boolean }>;
};

/**
 * PATCH /api/center/capabilities — تفعيل/إيقاف قدرات المركز (المدير فقط).
 * الحساب (Account permissions) منفصل عن قدرات المركز — الفحص النهائي بيخلط الاتنين.
 */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<PatchBody>(req);
  const updates = Array.isArray(body.capabilities) ? body.capabilities : [];
  const moduleUpdatesEarly = Array.isArray(body.modules) ? body.modules : [];
  if (!updates.length && !moduleUpdatesEarly.length) throw new ApiError("مفيش تغييرات — حدّد الميزات اللي هتتعدل.");
  // نسخة السنتر (NK_SINGLE_TENANT=1): أقسام المنتج لأدمن المنصة بس (من لوحة الأدمن
  // ← الأقسام والميزات) — المدير مش بيتحكم فيها من إعدادات السنتر.
  // الفحص بدري قبل أي كتابة عشان ميتنفذش تعديل جزئي.
  if (isSingleTenantMode() && moduleUpdatesEarly.length) {
    throw new ApiError("أقسام المنتج بيتحكم فيها أدمن المنصة بس في النسخة دي — كلم إدارة AlNokhba Management.", 403);
  }

  const before = await getCenterCapabilities(user.centerId);
  const after: Record<string, { enabled: boolean; config: Record<string, unknown> }> = {};

  for (const u of updates) {
    const key = String(u.key ?? "");
    if (!isCapabilityKey(key)) throw new ApiError(`ميزة مش معروفة: ${key}.`, 400);
    const current = before[key];
    let enabled = current.enabled;
    let config = { ...defaultCapabilityConfig(key), ...current.config };

    if (u.enabled !== undefined) enabled = !!u.enabled;

    // قواعد الـ config لكل قدرة (حدود أمان صارمة)
    if (u.config && typeof u.config === "object") {
      if (key === "fingerprint") {
        if (u.config.maxUsers !== undefined) {
          config.maxUsers = capabilityNumber(u.config, "maxUsers", 3, 1, 10);
        }
      } else if (key === "staff_qr_checkin") {
        if (u.config.slotSeconds !== undefined) {
          config.slotSeconds = capabilityNumber(u.config, "slotSeconds", 10, 5, 30);
        }
      } else if (key === "teacher_auto_attendance") {
        if (u.config.requireCenterPresence !== undefined) {
          config.requireCenterPresence = !!u.config.requireCenterPresence;
        }
      } else if (key === "rec_auto_detect") {
        // نوافذ حضور الحصص المجدولة — بحدود أمان (0..240 دقيقة)
        if (u.config.earlyMin !== undefined) config.earlyMin = capabilityNumber(u.config, "earlyMin", 30, 0, 240);
        if (u.config.lateMin !== undefined) config.lateMin = capabilityNumber(u.config, "lateMin", 45, 0, 240);
        if (u.config.upcomingVisible !== undefined) config.upcomingVisible = !!u.config.upcomingVisible;
      } else if (key === "rec_walkin") {
        // سياسة الزائر — أدوار مقيّدة بكتالوج الأدوار + وضع سليم + قرار مالي صريح
        if (u.config.roles !== undefined) {
          const roles = String(u.config.roles ?? "").toUpperCase().split(",").map((r) => r.trim()).filter((r) => ["MANAGER", "RECEPTIONIST", "TEACHER"].includes(r));
          config.roles = roles.length > 0 ? roles.join(",") : "MANAGER,RECEPTIONIST";
        }
        if (u.config.approval !== undefined) config.approval = !!u.config.approval;
        if (u.config.mode !== undefined) config.mode = u.config.mode === "ONCE" || u.config.mode === "PERMANENT" ? u.config.mode : "ASK";
        if (u.config.charge !== undefined) config.charge = !!u.config.charge;
      } else if (key === "rec_instant_pay") {
        // التحصيل الفوري: مفاتيح الاختصارات + تشغيلها — قيم جنيه منطقية بترتيب الظهور
        if (u.config.shortcutsEnabled !== undefined) config.shortcutsEnabled = !!u.config.shortcutsEnabled;
        if (u.config.shortcuts !== undefined) {
          const raw = Array.isArray(u.config.shortcuts) ? u.config.shortcuts : [];
          config.shortcuts = raw
            .map((v) => Math.round(Number(v) * 100) / 100)
            .filter((v) => Number.isFinite(v) && v > 0 && v <= 100000)
            .slice(0, 8);
        }
      }
      // مفاتيح تانية: مفيش config مسموح — تجاهل صامت
    }

    await db.centerCapability.upsert({
      where: { centerId_key: { centerId: user.centerId, key } },
      create: { centerId: user.centerId, key, enabled, config: JSON.stringify(config) },
      update: { enabled, config: JSON.stringify(config) },
    });
    after[key] = { enabled, config };
  }

  // الكاش بيتقري في كل نداء حضور — أي تعديل من المدير بيلغيه فورًا (توسعة Task R)
  invalidateCenterCapabilities(user.centerId);
  // كاش الـ peek كمان — عشان تبديل dynamic_qr يبان للطلاب فورًا (من غير نافذة 3ث قديمة)
  clearPeekCache();

  await logAudit({
    user,
    action: AUDIT.CAPABILITIES_UPDATED,
    entity: "CENTER",
    entityId: user.centerId,
    before: Object.fromEntries(Object.keys(after).map((k) => [k, before[k as keyof typeof before]])),
    after,
    reason: "تحديث ميزات المركز (الحضور والpresence)",
  });

  const caps = await getCenterCapabilities(user.centerId);

  // أقسام المنتج (modules) — المدير يقدر يقفل قسم مشمول، أو يرجّع override —
  // ميعرفش يفتح قسم مستثنى من الخطة (السقف عند الخطة — التقييم سيرفري)
  // (في نسخة السنتر الفحص اتعمل بدري فوق — مفيش تعديلات modules هنا أصلًا)
  const moduleUpdates = moduleUpdatesEarly;
  const moduleAfter: Record<string, boolean> = {};
  for (const u of moduleUpdates) {
    const key = String(u.key ?? "");
    if (!isModuleKey(key)) throw new ApiError(`قسم مش معروف: ${key}.`, 400);
    const okey = moduleOverrideKey(key);
    if (u.enabled === true) {
      await db.centerCapability.deleteMany({ where: { centerId: user.centerId, key: okey } });
      moduleAfter[key] = true; // رجع لحكم الخطة/الافتراضي
    } else {
      await db.centerCapability.upsert({
        where: { centerId_key: { centerId: user.centerId, key: okey } },
        create: { centerId: user.centerId, key: okey, enabled: false },
        update: { enabled: false },
      });
      moduleAfter[key] = false;
    }
  }
  if (moduleUpdates.length) invalidateEntitlements(user.centerId);

  if (moduleUpdates.length) {
    await logAudit({
      user,
      action: "CENTER_MODULES_UPDATED",
      entity: "CENTER",
      entityId: user.centerId,
      after: moduleAfter,
      reason: "تحديث أقسام المنتج (استحقاقات الخطة)",
    });
  }

  return ok({ capabilities: caps, modules: moduleAfter });
});
