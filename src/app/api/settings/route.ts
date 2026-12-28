import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireManager , ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { cleanRaw } from "@/lib/normalize";
import { normalizeCenterBranding } from "@/lib/branding";
import { isSingleTenantMode } from "@/lib/tenant";
import { UI_THEMES, invalidateUiThemeCache } from "@/lib/ui-theme";
import { resetLLMCache } from "@/ai/providers";

export const dynamic = "force-dynamic";

const HEX = /^#[0-9a-fA-F]{6}$/;

/** GET /api/settings — branding + WhatsApp alert config (manager view) */
export const GET = handler(async () => {
  const user = await requireManager();
  const center = await db.center.findUnique({ where: { id: user.centerId } });
  // القيم الافتراضية القديمة بتتقرا كهوية اللوجو الرسمية — والفورم بيتخزن بالنظيفة فقاعدة الداتا بتتشفى مع أول حفظ
  const b = normalizeCenterBranding(center);
  return ok({
    // ثيم ألوان الواجهة (نسخ السنترات بس) — فاضي = الكلاسيكي الفاتح (الافتراضي الجديد)
    uiTheme: center?.uiTheme ?? (isSingleTenantMode() ? "classic" : "orbit"),
    branding: b
      ? {
          name: b.name, logo: b.logo, primaryColor: b.primaryColor,
          secondaryColor: b.secondaryColor, accentColor: b.accentColor,
          phone: b.phone, whatsapp: b.whatsapp, address: b.address,
          slogan: b.slogan, signature: b.signature, social: b.social ? JSON.parse(b.social) : {},
        }
      : null,
    // تنبيهات الواتساب — opt-in من المدير + سجل الموافقة (شيفا)
    whatsappAlerts: center
      ? {
          waPaymentsEnabled: center.waPaymentsEnabled,
          waLowBalanceEnabled: center.waLowBalanceEnabled,
          waLowBalanceThreshold: center.waLowBalanceThreshold,
          waConsentNote: center.waConsentNote,
        }
      : null,
    // زكي — العقل الذكي: إعدادات الموديل. المفتاح مش بيرجع للعميل أبدًا (الذيل بس للعرض)
    agentLlm: {
      baseUrl: center?.agentLlmBaseUrl ?? "",
      model: center?.agentLlmModel ?? "",
      hasKey: !!center?.agentLlmApiKey,
      keyTail: center?.agentLlmApiKey ? center.agentLlmApiKey.slice(-4) : "",
      envConfigured: !!(process.env.AGENT_LLM_BASE_URL?.trim() && process.env.AGENT_LLM_MODEL?.trim()) || !!process.env.GROQ_API_KEY?.trim(),
      // مفتاح عقل GLM المدمج من البيئة (ZAI_API_KEY) — حالة منفصلة عشان الواجهة تعرضها صح
      zaiKeyConfigured: !!process.env.ZAI_API_KEY?.trim(),
    },
    // تحويل الصوت لنص (whisper) — نفس مفتاح العقل بيشتغل، الموديل قابل للتهيئة
    // (agentSttModel ممكن يكون لسه مش متزامن على الإنتاج — بنرجع فاضي بدل ما نكسر GET)
    agentStt: (() => {
      try {
        return { model: (center as unknown as { agentSttModel?: string | null })?.agentSttModel ?? "", envConfigured: !!(process.env.AGENT_STT_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim()) };
      } catch {
        return { model: "", envConfigured: !!(process.env.AGENT_STT_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim()) };
      }
    })(),
  });
});

type BrandBody = {
  name?: string; logo?: string | null; primaryColor?: string; secondaryColor?: string;
  accentColor?: string | null; phone?: string; whatsapp?: string; address?: string;
  slogan?: string; signature?: string; social?: Record<string, string>;
  // ثيم ألوان الواجهة (نسخ السنترات بس — orbit/purple/yellow/white)
  uiTheme?: string | null;
  // تنبيهات الواتساب (opt-in)
  waPaymentsEnabled?: boolean; waLowBalanceEnabled?: boolean;
  waLowBalanceThreshold?: number; waConsentNote?: string | null;
  // زكي — العقل الذكي (OpenAI-compatible) — المفتاح سيرفري بس ومش بيرجع للعرض
  agentLlmBaseUrl?: string; agentLlmModel?: string; agentLlmApiKey?: string; agentLlmClearKey?: boolean;
  agentSttModel?: string;
};

/** PATCH /api/settings — update center branding (manager) */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  const body = await readJson<BrandBody>(req);
  const center = await db.center.findUnique({ where: { id: user.centerId } });
  if (!center) throw new Error("center missing");

  const data: Record<string, string | null> = {};
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (name.length < 3) throw new Error("اسم السنتر قصير جداً — اكتب 3 حروف على الأقل.");
    data.name = name;
  }
  if (body.primaryColor !== undefined) {
    if (!HEX.test(body.primaryColor)) throw new Error("اللون الأساسي مش مكتوب صح (مثال: #0B1B4F).");
    data.primaryColor = body.primaryColor;
  }
  if (body.secondaryColor !== undefined) {
    if (!HEX.test(body.secondaryColor)) throw new Error("اللون الثانوي مش مكتوب صح.");
    data.secondaryColor = body.secondaryColor;
  }
  if (body.accentColor !== undefined) {
    if (body.accentColor === null || body.accentColor === "") data.accentColor = null;
    else {
      if (!HEX.test(body.accentColor)) throw new Error("لون التمييز مش مكتوب صح.");
      data.accentColor = body.accentColor;
    }
  }
  if (body.logo !== undefined) {
    // data URL, limit ~400KB — MIME allowlist صريح (png/jpeg/webp بس)
    if (body.logo === null || body.logo === "") data.logo = null;
    else {
      if (typeof body.logo !== "string" || !/^data:image\/(png|jpe?g|webp);/i.test(body.logo)) {
        throw new Error("اللوجو لازم يكون صورة (PNG أو JPG أو WEBP).");
      }
      if (body.logo.length > 550_000) throw new Error("اللوجو كبير جداً — ارفع صورة أصغر (أقل من 400KB).");
      data.logo = body.logo;
    }
  }
  if (body.phone !== undefined) data.phone = cleanRaw(String(body.phone)) || null;
  if (body.whatsapp !== undefined) {
    const wa = cleanRaw(String(body.whatsapp)) || null;
    // بنود المالك 28/12 (بند ١٠-٤): تحقق قبل الحفظ — الرقم بيظهر للناس فلازم يكون صح
    if (wa && !/^01[0125]\d{8}$/.test(wa.replace(/\D/g, ""))) {
      throw new ApiError("رقم الواتساب لازم 11 رقم مصري يبدأ بـ 010/011/012/015 — الرقم ده بيظهر لأولياء الأمور والطلاب.", 422);
    }
    data.whatsapp = wa;
  }
  if (body.address !== undefined) data.address = String(body.address).trim() || null;
  if (body.slogan !== undefined) data.slogan = String(body.slogan).trim() || null;
  if (body.signature !== undefined) data.signature = String(body.signature).trim() || null;
  if (body.social !== undefined) data.social = body.social && Object.keys(body.social).length ? JSON.stringify(body.social) : null;
  // ثيم ألوان الواجهة — للنسخ المفردة بس (NK_SINGLE_TENANT=1)؛ المنصة الأساسية بتفاهله
  if (body.uiTheme !== undefined && isSingleTenantMode()) {
    const t = body.uiTheme === null || String(body.uiTheme).trim() === "" ? null : String(body.uiTheme).trim();
    if (t && !(UI_THEMES as readonly string[]).includes(t)) throw new Error("الثيم مش معروف — اختار من القايمة.");
    data.uiTheme = t;
  }

  // تنبيهات الواتساب — تحديث منفصل لأنه boolean/number مش string|null
  const waData: Record<string, boolean | number | string | null> = {};
  if (body.waPaymentsEnabled !== undefined) waData.waPaymentsEnabled = !!body.waPaymentsEnabled;
  if (body.waLowBalanceEnabled !== undefined) waData.waLowBalanceEnabled = !!body.waLowBalanceEnabled;
  if (body.waLowBalanceThreshold !== undefined) {
    const t = Math.trunc(Number(body.waLowBalanceThreshold));
    if (!Number.isFinite(t) || t < 0 || t > 1_000_000) throw new Error("حد الرصيد لازم يكون رقم منطقي (بالقروش).");
    waData.waLowBalanceThreshold = t;
  }
  if (body.waConsentNote !== undefined) waData.waConsentNote = String(body.waConsentNote).trim() || null;
  if (Object.keys(waData).length) {
    await db.center.update({ where: { id: center.id }, data: waData as never });
    await logAudit({
      user, action: AUDIT.BRANDING_UPDATED, entity: "CENTER", entityId: center.id,
      before: {
        waPaymentsEnabled: center.waPaymentsEnabled, waLowBalanceEnabled: center.waLowBalanceEnabled,
        waLowBalanceThreshold: center.waLowBalanceThreshold,
      },
      after: waData, reason: "إعدادات تنبيهات الواتساب",
    });
  }

  // زكي — العقل الذكي: رابط/موديل/مفتاح (OpenAI-compatible). المفتاح بيتخزن ومش بيرجع للعرض
  const agentData: Record<string, string | null> = {};
  if (body.agentLlmBaseUrl !== undefined) {
    const u = String(body.agentLlmBaseUrl).trim().replace(/\/+$/, "");
    if (u && !/^https?:\/\//i.test(u)) throw new Error("رابط الموديل لازم يبدأ بـ http:// أو https://");
    if (u && !u.includes("://")) throw new Error("رابط الموديل مش مكتوب صح.");
    agentData.agentLlmBaseUrl = u || null;
  }
  if (body.agentLlmModel !== undefined) {
    const m = String(body.agentLlmModel).trim();
    if (m.length > 120) throw new Error("اسم الموديل طويل جدًا.");
    agentData.agentLlmModel = m || null;
  }
  if (body.agentLlmApiKey !== undefined && String(body.agentLlmApiKey).trim() !== "") {
    const k = String(body.agentLlmApiKey).trim();
    if (k.length > 400) throw new Error("المفتاح طويل جدًا.");
    agentData.agentLlmApiKey = k;
  }
  if (body.agentLlmClearKey === true) agentData.agentLlmApiKey = null;
  if (body.agentSttModel !== undefined) {
    const m = String(body.agentSttModel).trim();
    if (m.length > 120) throw new Error("اسم موديل الصوت طويل جدًا.");
    if (m && !/^[a-zA-Z0-9._\/-]+$/.test(m)) throw new Error("اسم موديل الصوت مش مكتوب صح.");
    agentData.agentSttModel = m || null;
  }
  if (Object.keys(agentData).length) {
    try {
      await db.center.update({ where: { id: center.id }, data: agentData as never });
    } catch {
      // agentSttModel لسه مش متزامن على قاعدة الإنتاج (db push بيتعطل أحيانًا على pgbouncer) —
      // بنفصل العمود الجديد: بقية الإعدادات تتحفظ عادي، والموديل بيتكتب أول ما العمود يتضاف.
      const { agentSttModel: _stt, ...rest } = agentData as Record<string, string | null>;
      if (Object.keys(rest).length) {
        await db.center.update({ where: { id: center.id }, data: rest as never });
      }
      if (_stt !== undefined) {
        throw new Error("موديل الصوت محتاج مزامنة قاعدة البيانات الأول (npx prisma db push) — باقي الإعدادات اتحفظت.");
      }
    }
    resetLLMCache(); // التغيير يبقى شغال فورًا من غير ما نستنى التخزين المؤقت
    await logAudit({
      user, action: AUDIT.BRANDING_UPDATED, entity: "CENTER", entityId: center.id,
      after: {
        agentLlmBaseUrl: agentData.agentLlmBaseUrl ?? undefined,
        agentLlmModel: agentData.agentLlmModel ?? undefined,
        agentLlmApiKey: agentData.agentLlmApiKey ? "***" : undefined,
        agentLlmClearKey: body.agentLlmClearKey === true ? true : undefined,
        agentSttModel: agentData.agentSttModel ?? undefined,
      },
      reason: "إعدادات العقل الذكي لزكي",
    });
  }

  await db.center.update({ where: { id: center.id }, data: data as never });
  if (data.uiTheme !== undefined) invalidateUiThemeCache(); // الرندر السيرفري يشوف الثيم الجديد فورًا

  const before: Record<string, unknown> = {};
  for (const k of Object.keys(data)) before[k] = (center as unknown as Record<string, unknown>)[k];

  await logAudit({ user, action: AUDIT.BRANDING_UPDATED, entity: "CENTER", entityId: center.id, before, after: data });

  const updated = await db.center.findUnique({ where: { id: center.id } });
  return ok({
    branding: {
      name: updated!.name, logo: updated!.logo, primaryColor: updated!.primaryColor,
      secondaryColor: updated!.secondaryColor, accentColor: updated!.accentColor,
      phone: updated!.phone, whatsapp: updated!.whatsapp, address: updated!.address,
      slogan: updated!.slogan, signature: updated!.signature,
      social: updated!.social ? JSON.parse(updated!.social) : {},
    },
  });
});
