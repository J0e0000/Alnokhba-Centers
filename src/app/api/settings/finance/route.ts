import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireManager, ApiError } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { NEGATIVE_LIMIT_KEY, NEGATIVE_LIMIT_DEFAULT_PI, getNegativeLimitPi } from "@/lib/wallet-limits";

export const dynamic = "force-dynamic";

/* ============================================================
   بند ٨ من برومبت الإصلاح — الإعدادات ← المالية
   «حد السالب المسموح للطالب» — افتراضي ٥٠٠ ج.م وقابل للتعديل.
   التخزين في CenterCapability (مفتاح مخصص + config JSON) — بدون أي migration.
============================================================ */

/** GET /api/settings/finance — قراءة حد السالب المسموح (مدير) */
export const GET = handler(async () => {
  const user = await requireManager();
  const limitPi = await getNegativeLimitPi(user.centerId);
  return ok({
    negativeLimit: {
      limitPi,
      limitEgp: Math.round(limitPi / 100),
      defaultEgp: Math.round(NEGATIVE_LIMIT_DEFAULT_PI / 100),
      isDefault: limitPi === NEGATIVE_LIMIT_DEFAULT_PI,
    },
  });
});

type FinanceBody = { limitEgp?: number | string };

/** PATCH /api/settings/finance — تعديل حد السالب المسموح (مدير) */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<FinanceBody>(req);
  const egp = Number(body.limitEgp);
  if (!Number.isFinite(egp) || egp < 0 || egp > 100000) {
    throw new ApiError("اكتب قيمة صحيحة بين 0 و 100,000 ج.م.", 400);
  }
  const limitPi = Math.round(egp * 100);
  const before = await getNegativeLimitPi(user.centerId);
  await db.centerCapability.upsert({
    where: { centerId_key: { centerId: user.centerId, key: NEGATIVE_LIMIT_KEY } },
    create: { centerId: user.centerId, key: NEGATIVE_LIMIT_KEY, enabled: true, config: JSON.stringify({ limitPi }) },
    update: { enabled: true, config: JSON.stringify({ limitPi }) },
  });
  await logAudit({
    user,
    action: "تعديل حد السالب المسموح للطلاب",
    entity: "CENTER",
    entityId: user.centerId,
    before: { limitPi: before },
    after: { limitPi },
    reason: "الإعدادات ← المالية (بند ٨ — برومبت الإصلاح)",
  });
  return ok({ ok: true, limitPi, limitEgp: Math.round(limitPi / 100) });
});
