import { db } from "@/lib/db";
import { ok, fail, handler, readJson } from "@/lib/api";
import { generateStudentCode, rateLimit, durableRateLimit } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { normalizeDigits, validateEgyptianPhone, validateOptionalPhone } from "@/lib/normalize";
import { notifyStaff } from "@/lib/staff-notify";

export const dynamic = "force-dynamic";

/* ============================================================
   POST /api/public/registration — تسجيل ذاتي من رابط/QR السنتر
   ------------------------------------------------------------
   عام 24/7 على المنصة السحابية — شغال حتى لو جهاز السنتر مقفول،
   لأن التسجيل بيتخزن في طابور سحابي (RegistrationSubmission) على
   نفس قاعدة المنصة، والمزامنة مع قاعدة الطلاب بتحصل أول ما الإدارة
   تتاح (GET /api/registrations بتسحبها تلقائيًا).

   الأمن:
   - التوكن opaque هو اللي بيحل للسنتر — مفيش centerId من العميل.
   - Rate limit مزدوج: لكل IP (6/ساعة عبر عدّاد دائم) + لكل توكن (30/ساعة).
   - honeypot ضد البوتات (نجاح وهمي بدون كتابة).
   - idemKey فريد (سنتر + اسم + موبايل ولي الأمر) — إعادة الإرسال بترجع
     نفس التسجيل (منع التكرار على مستوى الداتابيز).
   - الكود بيتحجز فورًا (reservedCode) — الطالب شايف كوده في نفس اللحظة.
============================================================ */

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  const first = fwd.split(",")[0]?.trim();
  return first || req.headers.get("x-real-ip") || "unknown";
}

type Body = {
  token?: string;
  name?: string;
  studentPhone?: string;
  parentName?: string;
  parentPhone?: string;
  gradeName?: string;
  school?: string;
  note?: string;
  /** honeypot — لازم يفضل فاضي (بوت لو اتملأ) */
  website?: string;
};

export const POST = handler(async (req: Request) => {
  const ip = clientIp(req);
  // حماية الإساءة أولًا — عدّاد دائم قبل أي قراءة داتابيز
  await durableRateLimit(`reg-ip:${ip}`, 6, 60 * 60_000);

  const body = await readJson<Body>(req);

  // honeypot: بوت ملأ الحقل المخفي → نجاح وهمي بدون أي كتابة
  if (String(body.website ?? "").trim().length > 0) {
    return ok({ status: "created" }, { status: 201 });
  }

  const token = String(body.token ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{16,64}$/.test(token)) {
    return fail("رابط التسجيل مش صحيح — اطلب اللينك من السنتر تاني.", 400);
  }

  // السنتر من التوكن بس + اللينك لازم يكون مفعّل والسنتر شغال
  const link = await db.registrationLink.findUnique({
    where: { token },
    include: { center: { select: { id: true, name: true, status: true } } },
  });
  if (!link || link.revokedAt) return fail("رابط التسجيل ده مش موجود.", 404);
  if (!link.isActive) return fail("التسجيل مقفول حاليًا من إدارة السنتر.", 403);
  if (link.center.status !== "ACTIVE") return fail("السنتر متوقف حاليًا — راجع إدارة السنتر.", 403);

  rateLimit(`reg-link:${link.id}`, 30, 60 * 60_000);

  // ===== بيانات الطالب (نفس قواعد تسجيل الموظفين) =====
  const name = normalizeDigits(String(body.name ?? "")).replace(/\s+/g, " ").trim();
  if (name.length < 5) {
    return fail("اكتب اسم الطالب الكامل (3 أسماء على الأقل زي: أحمد محمد علي).", 422);
  }
  if (name.length > 120) return fail("الاسم طويل جدًا.", 422);

  const parentCheck = validateEgyptianPhone(String(body.parentPhone ?? ""), true);
  if (!parentCheck.ok) return fail(parentCheck.error, 422);
  const parentPhone = parentCheck.normalized;

  const studentCheck = validateOptionalPhone(String(body.studentPhone ?? ""), "موبايل الطالب");
  if (!studentCheck.ok) return fail(studentCheck.error ?? "موبايل الطالب مش صح.", 422);
  // نفس احتياطي الموظفين: من غير موبايل طالب → موبايل ولي الأمر
  const studentPhone = studentCheck.normalized || parentPhone;

  let parentName = normalizeDigits(String(body.parentName ?? "")).replace(/\s+/g, " ").trim().slice(0, 80);
  if (!parentName) {
    const parts = name.split(" ").filter(Boolean);
    parentName = parts.length >= 2 ? parts[1] : parts[0] ?? "";
  }

  const gradeName = String(body.gradeName ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || null;
  const school = String(body.school ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || null;
  const note = String(body.note ?? "").trim().slice(0, 200) || null;

  // ===== منع التكرار على مستوى الداتابيز (idemKey) =====
  const idemKey = `${link.centerId}:${name}|${parentPhone}`;

  // الكود المحجوز — الطالب شايفه فورًا حتى قبل المزامنة
  const reservedCode = await generateStudentCode(link.centerId);

  try {
    const sub = await db.registrationSubmission.create({
      data: {
        centerId: link.centerId,
        linkId: link.id,
        idemKey,
        name,
        studentPhone,
        parentName,
        parentPhone,
        gradeName,
        school,
        note,
        submitIp: ip.slice(0, 45),
        reservedCode,
      },
    });
    await db.registrationLink.update({
      where: { id: link.id },
      data: { useCount: { increment: 1 } },
    });

    // إشعار الكاشير/المدير — best-effort (فشله عمره ما بيكسر التسجيل)
    await notifyStaff(
      link.centerId,
      {
        type: "ENROLLMENT",
        title: `تسجيل ذاتي جديد — ${name} (كود مبدئي ${reservedCode})`,
        body: `${parentName} (${parentPhone}) سجّل من رابط التسجيل الذاتي${gradeName ? ` — ${gradeName}` : ""}${school ? ` — مدرسة ${school}` : ""}. الكود هيتأكد مع أول مزامنة للإدارة.`,
        link: "settings",
        refId: `reg-${sub.id}`,
      },
      { roles: ["RECEPTIONIST", "MANAGER"] },
    );

    await logAudit({
      user: { id: "anonymous", name: "رابط التسجيل الذاتي", centerId: link.centerId },
      action: AUDIT.REGISTRATION_SUBMITTED,
      entity: "REGISTRATION_SUBMISSION",
      entityId: sub.id,
      after: { name, parentPhone, gradeName, reservedCode, linkLabel: link.label },
    });

    return ok(
      {
        status: "created",
        name,
        code: reservedCode,
        state: "PENDING",
        centerName: link.center.name,
      },
      { status: 201 },
    );
  } catch (e) {
    // unique(idemKey) → التسجيل ده موجود قبل كده — رجّعه بنفس بياناته (بدون تسريب أي حاجة جديدة)
    if (/unique constraint|Unique constraint/i.test(e instanceof Error ? e.message : String(e))) {
      const existing = await db.registrationSubmission.findUnique({
        where: { idemKey },
        select: { status: true, reservedCode: true, studentCode: true, name: true },
      });
      if (existing) {
        const finalCode = existing.studentCode ?? existing.reservedCode;
        const synced = existing.status === "SYNCED" || existing.status === "SKIPPED_DUPLICATE";
        return ok({
          status: "existing",
          name: existing.name,
          code: finalCode,
          state: synced ? "SYNCED" : existing.status,
          centerName: link.center.name,
        });
      }
    }
    throw e;
  }
});

/** GET ?t=<token> — بيانات السنتر العامة للصفحة (اسم + ألوان + مراحل) — مفيش أي PII */
export const GET = handler(async (req: Request) => {
  const ip = clientIp(req);
  rateLimit(`reg-lookup:${ip}`, 60, 60 * 60_000);
  const token = new URL(req.url).searchParams.get("t") ?? "";
  if (!/^[0-9a-f]{16,64}$/i.test(token)) return fail("رابط التسجيل مش صحيح.", 400);
  const link = await db.registrationLink.findUnique({
    where: { token: token.toLowerCase() },
    select: {
      isActive: true,
      center: {
        select: {
          name: true, slogan: true, status: true,
          primaryColor: true, secondaryColor: true, accentColor: true, logo: true,
          grades: { orderBy: { order: "asc" }, select: { name: true } },
        },
      },
    },
  });
  if (!link) return fail("رابط التسجيل ده مش موجود.", 404);
  return ok({
    isActive: link.isActive,
    center: {
      name: link.center.name,
      slogan: link.center.slogan,
      status: link.center.status,
      primaryColor: link.center.primaryColor,
      secondaryColor: link.center.secondaryColor,
      accentColor: link.center.accentColor,
      logo: link.center.logo,
    },
    grades: link.center.grades.map((g) => g.name),
  });
});
