import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireUser, ApiError } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { isCapabilityKey } from "@/lib/capabilities";
import { invalidateCenterCapabilities } from "@/lib/center-capabilities";
import { centerSiteFlags, normalizeCenterProfile } from "@/lib/center-site";

export const dynamic = "force-dynamic";

/* ============================================================
   إعداد الموقع العام للسنتر (محتوى /center-home)
   ------------------------------------------------------------
   GET   → محتوى الموقع + حالة أقسامه. أي موظف مسجّل يقرا سنتره،
           وأدمن المنصة يقرا أي سنتر (?centerId= أو ?slug=).
   PATCH → محتوى/أقسام. مدير السنتر = سنتره فقط، وأدمن المنصة = أي سنتر.
           - profile: JSON المحتوى — بيتطبّع بـ whitelist صارم قبل التخزين (سقف 80KB).
           - flags: إظهار/إخفاء أقسام الموقع (مفاتيح site_* فقط في CenterCapability).
   كل تعديل بيتسجل في الـ audit + بيفضّي كاش القدرات فورًا.
============================================================ */

const SITE_FLAG_KEYS = ["site_teachers", "site_groups", "site_payments", "site_services"] as const;
const PROFILE_MAX_CHARS = 80_000;

async function resolveCenterId(
  user: { role: string; centerId: string | null },
  opts: { centerId?: string | null; slug?: string | null },
): Promise<string> {
  if (user.role === "ADMIN") {
    if (opts.centerId) return opts.centerId;
    if (opts.slug) {
      const c = await db.center.findUnique({ where: { slug: opts.slug }, select: { id: true } });
      if (!c) throw new ApiError("مفيش سنتر بالـ slug ده.", 404);
      return c.id;
    }
    throw new ApiError("كأدمن: حدد centerId أو slug للسنتر المقصود.", 400);
  }
  if (user.role === "MANAGER" && user.centerId) return user.centerId;
  if (user.role !== "MANAGER") {
    throw new ApiError("إعداد الموقع العام لمدير السنتر أو أدمن المنصة بس.", 403);
  }
  throw new ApiError("حسابك مش مرتبط بسنتر.", 400);
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export const GET = handler(async (req: Request) => {
  const user = await requireUser();
  const url = new URL(req.url);
  // أي موظف بقرا سنتره — الأدمن بس اللي بقرا سنترات تانية
  const centerId = user.role === "ADMIN"
    ? await resolveCenterId(user, { centerId: url.searchParams.get("centerId"), slug: url.searchParams.get("slug") })
    : user.centerId;
  if (!centerId) throw new ApiError("حسابك مش مرتبط بسنتر.", 400);
  const center = await db.center.findUnique({
    where: { id: centerId },
    select: { id: true, slug: true, profile: true },
  });
  if (!center) throw new ApiError("مفيش سنتر بالمعرف ده.", 404);
  return ok({
    centerId: center.id,
    slug: center.slug,
    profile: normalizeCenterProfile(center.profile ? safeParse(center.profile) : null),
    flags: await centerSiteFlags(center.id),
    flagKeys: SITE_FLAG_KEYS,
  });
});

type PatchBody = {
  centerId?: string;
  slug?: string;
  profile?: unknown;
  flags?: Array<{ key?: string; enabled?: boolean }>;
};

export const PATCH = handler(async (req: Request) => {
  const user = await requireUser();
  const body = await readJson<PatchBody>(req);
  const centerId = await resolveCenterId(user, { centerId: body.centerId, slug: body.slug });

  const center = await db.center.findUnique({ where: { id: centerId }, select: { id: true, slug: true } });
  if (!center) throw new ApiError("مفيش سنتر بالمعرف ده.", 404);

  let storedProfile: string | undefined;
  if (body.profile !== undefined) {
    const normalized = normalizeCenterProfile(body.profile);
    storedProfile = JSON.stringify(normalized);
    if (storedProfile.length > PROFILE_MAX_CHARS) {
      throw new ApiError("محتوى الموقع كبير أوي — قلل القوائم (فروع/مدرسين/خدمات).", 413);
    }
    await db.center.update({ where: { id: centerId }, data: { profile: storedProfile } });
  }

  const flagUpdates: Record<string, boolean> = {};
  if (Array.isArray(body.flags)) {
    for (const f of body.flags) {
      const key = String(f?.key ?? "");
      if (!(SITE_FLAG_KEYS as readonly string[]).includes(key)) {
        throw new ApiError(`مفتاح موقع مش معروف: ${key || "(فاضي)"}.`, 400);
      }
      if (!isCapabilityKey(key)) throw new ApiError(`مفتاح مش معروف: ${key}.`, 400);
      const enabled = f.enabled === undefined ? undefined : !!f.enabled;
      if (enabled === undefined) continue;
      await db.centerCapability.upsert({
        where: { centerId_key: { centerId, key } },
        create: { centerId, key, enabled },
        update: { enabled },
      });
      flagUpdates[key] = enabled;
    }
    if (Object.keys(flagUpdates).length) invalidateCenterCapabilities(centerId);
  }

  if (storedProfile === undefined && !Object.keys(flagUpdates).length) {
    throw new ApiError("مفيش تغييرات — ابعت profile أو flags.", 400);
  }

  await logAudit({
    user,
    action: "CENTER_SITE_UPDATED",
    entity: "CENTER",
    entityId: centerId,
    after: { profile: storedProfile !== undefined, flags: flagUpdates },
    reason: "تحديث الموقع العام للسنتر",
  });

  return ok({
    centerId,
    slug: center.slug,
    profile: storedProfile !== undefined ? normalizeCenterProfile(JSON.parse(storedProfile)) : undefined,
    flags: await centerSiteFlags(centerId),
  });
});
