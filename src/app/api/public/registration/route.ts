import { db } from "@/lib/db";
import { ok, fail, handler, readJson } from "@/lib/api";
import { generateStudentCode, rateLimit, durableRateLimit } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { normalizeDigits, validateEgyptianPhone, validateOptionalPhone } from "@/lib/normalize";
import { randomBytes } from "node:crypto";
import { requestOrigin } from "@/lib/req-origin";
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
  streamId?: string; // بند ٤-أ: التخصص/الشعبة (id من شعب الصف)
  school?: string;
  note?: string;
  entityType?: string; // §8: STUDENT (افتراضي) | TEACHER
  phone?: string; // موبايل المدرس (§8)
  subjectName?: string; // مادة المدرس (§8)
  subjects?: unknown; // §1 مواد الطالب المختارة (array أسماء)
  teachers?: unknown; // §5 المدرسين المختارين (array أسماء، اختياري)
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
    return fail("اكتب الاسم الكامل (3 أسماء على الأقل زي: أحمد محمد علي).", 422);
  }
  if (name.length > 120) return fail("الاسم طويل جدًا.", 422);

  // §8 نوع التسجيل — بيتحسب بدري عشان قواعد الحقول تختلف: المدرس موبايله هو إلزامي
  const entityType = String(body.entityType ?? "STUDENT").trim().toUpperCase() === "TEACHER" ? "TEACHER" : "STUDENT";

  let parentPhone = "";
  let studentPhone = "";
  if (entityType === "STUDENT") {
    const parentCheck = validateEgyptianPhone(String(body.parentPhone ?? ""), true);
    if (!parentCheck.ok) return fail(parentCheck.error, 422);
    parentPhone = parentCheck.normalized;

    const studentCheck = validateOptionalPhone(String(body.studentPhone ?? ""), "موبايل الطالب");
    if (!studentCheck.ok) return fail(studentCheck.error ?? "موبايل الطالب مش صح.", 422);
    // نفس احتياطي الموظفين: من غير موبايل طالب → موبايل ولي الأمر
    studentPhone = studentCheck.normalized || parentPhone;
  }

  let parentName = normalizeDigits(String(body.parentName ?? "")).replace(/\s+/g, " ").trim().slice(0, 80);
  if (!parentName) {
    const parts = name.split(" ").filter(Boolean);
    parentName = parts.length >= 2 ? parts[1] : parts[0] ?? "";
  }

  const gradeName = String(body.gradeName ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || null;
  // بنود المالك 28/12 (بند ٤-أ): التخصص/الشعبة — لازم تكون شعبة فعلية للصف المختار
  let streamId: string | null = null;
  if (entityType === "STUDENT" && body.streamId) {
    const sid = String(body.streamId);
    const st = await db.stream.findFirst({ where: { id: sid, centerId: link.centerId, isActive: true }, select: { id: true, grade: { select: { name: true } } } });
    if (!st) return fail("التخصص المختار مش موجود في السنتر.", 422);
    if (gradeName && st.grade?.name !== gradeName) return fail("التخصص المختار مش من الصف المختار.", 422);
    streamId = st.id;
  }
  const school = String(body.school ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || null;
  const note = String(body.note ?? "").trim().slice(0, 200) || null;

  // ===== §8 تسجيل مدرس من نفس اللينك — استثناء من غير أي صلاحيات تلقائية =====
  // entityType اتحسب فوق — هنا بس موبايل المدرس ومادته

  // §1 مواد الطالب المختارة وقت التسجيل (اختياري) — بتتخزن في ملف الطالب بعد الاعتماد
  const subjectsJson = entityType === "STUDENT" && Array.isArray(body.subjects)
    ? (() => {
        const names = [...new Set((body.subjects as unknown[]).map((s) => String(s).replace(/\s+/g, " ").trim().slice(0, 40)).filter(Boolean))].slice(0, 10);
        return names.length ? JSON.stringify(names) : null;
      })()
    : null;

  // §5 المدرسين المختارين (اختياري) — بيتستخدموا وقت الاعتماد لتحديد مجموعة الالتحاق
  const teachersJson = entityType === "STUDENT" && Array.isArray(body.teachers)
    ? (() => {
        const names = [...new Set((body.teachers as unknown[]).map((s) => String(s).replace(/\s+/g, " ").trim().slice(0, 60)).filter(Boolean))].slice(0, 10);
        return names.length ? JSON.stringify(names) : null;
      })()
    : null;

  let phone: string | null = null;
  let subjectName: string | null = null;
  let contactPhone = parentPhone; // موبايل التواصل المحفوظ في parentPhone (مطلوب بالسكيما)
  if (entityType === "TEACHER") {
    // المدرس: موبايله الشخصي إلزامي + المادة اختيارية — والدفع/الأولياء مش منطبقين عليه
    const teacherCheck = validateEgyptianPhone(String(body.phone ?? ""), true);
    if (!teacherCheck.ok) return fail("اكتب موبايل المدرس بشكل صحيح (01xxxxxxxxx).", 422);
    phone = teacherCheck.normalized;
    contactPhone = phone;
    subjectName = String(body.subjectName ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || null;
  }

  // ===== منع التكرار على مستوى الداتابيز (idemKey) =====
  const idemKey = entityType === "TEACHER"
    ? `${link.centerId}:TEACHER:${name}|${contactPhone}`
    : `${link.centerId}:${name}|${parentPhone}`;

  // الكود المحجوز — الطالب شايفه فورًا حتى قبل المزامنة
  const reservedCode = entityType === "STUDENT" ? await generateStudentCode(link.centerId) : "";

  try {
    // بنود المالك 28/12 (بند ٢): توكن مؤقت للبورتال المحدود — لينك الطالب يظهر من أول تسجيل،
    // وبيفتح بيانات التسجيل وحالتها بس (صفر فلوس وصفر حضور)، وبعد الاعتماد بيحول للبورتال الكامل.
    const pendingToken = randomBytes(32).toString("hex");
    const sub = await db.registrationSubmission.create({
      data: {
        centerId: link.centerId,
        linkId: link.id,
        idemKey,
        pendingToken,
        entityType,
        name,
        studentPhone: entityType === "STUDENT" ? studentPhone : null,
        phone,
        subjectName,
        subjects: subjectsJson,
        teachers: teachersJson,
        parentName,
        parentPhone: contactPhone,
        // بند ٢ (المالك 28/12): مرحلة المدرس بتتخزن برضه — بتظهر للاستقبال في الموافقات
        gradeName,
        streamId, // بند ٤-أ: التخصص المختار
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
      entityType === "TEACHER"
        ? {
            type: "SIGNUP_REQUEST",
            title: `طلب تسجيل مدرس — ${name}`,
            body: `${name} (${contactPhone})${gradeName ? ` — ${gradeName}` : ""}${subjectName ? ` — مادة ${subjectName}` : ""} بعت طلب تسجيل مدرس من رابط التسجيل. محتاج مراجعة واعتماد من الإدارة قبل التفعيل.`,
            link: "approvals",
            refId: `reg-${sub.id}`,
          }
        : {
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

    const origin = requestOrigin(req);
    const pendingUrl = origin ? `${origin}/portal?pending=${pendingToken}` : `/portal?pending=${pendingToken}`;
    return ok(
      {
        status: "created",
        name,
        code: reservedCode,
        state: "PENDING",
        centerName: link.center.name,
        pendingUrl,
      },
      { status: 201 },
    );
  } catch (e) {
    // unique(idemKey) → التسجيل ده موجود قبل كده — رجّعه بنفس بياناته (بدون تسريب أي حاجة جديدة)
    if (/unique constraint|Unique constraint/i.test(e instanceof Error ? e.message : String(e))) {
      const existing = await db.registrationSubmission.findUnique({
        where: { idemKey },
        select: { status: true, reservedCode: true, studentCode: true, name: true, pendingToken: true },
      });
      if (existing) {
        const finalCode = existing.studentCode ?? existing.reservedCode;
        const synced = existing.status === "SYNCED" || existing.status === "SKIPPED_DUPLICATE";
        const origin = requestOrigin(req);
        return ok({
          status: "existing",
          name: existing.name,
          code: finalCode,
          state: synced ? "SYNCED" : existing.status,
          centerName: link.center.name,
          ...(existing.pendingToken && origin ? { pendingUrl: `${origin}/portal?pending=${existing.pendingToken}` } : {}),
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
      centerId: true,
      isActive: true,
      center: {
        select: {
          name: true, slogan: true, status: true,
          primaryColor: true, secondaryColor: true, accentColor: true, logo: true,
          phone: true, whatsapp: true, // بند ٤-د «كلم الإدارة» + بند ١٠ (رقم واتساب السنتر)
          grades: { orderBy: { order: "asc" }, select: { name: true } },
          subjects: { select: { name: true } }, // §1 قايمة مواد السنتر لاختيار الطالب في الفورم
        },
      },
    },
  });
  if (!link) return fail("رابط التسجيل ده مش موجود.", 404);
  // §5 المدرسين لكل مادة — من مجموعات السنتر الشغالة؛ الطالب يقدر يختار المدرس بعد المادة (اختياري)
  // مراجعة 28/12 13:40-١/٢: الفانل الكامل مرحلة ← مواد الصف ← مدرس ← مجموعة بمواعيدها وقاعتها —
  // ومفيش سعر للطالب (13:45-١)
  // بنود المالك 28/12 (بند ٤-أ): شعب الصفوف للتخصص — للصف الثانوي بس بيظهر اختيار التخصص
  const streams = await db.stream.findMany({
    where: { centerId: link.centerId, isActive: true },
    select: { id: true, key: true, name: true, grade: { select: { name: true } } },
    orderBy: { id: "asc" },
  });
  const centerGroups = await db.group.findMany({
    where: { centerId: link.centerId, isActive: true },
    select: {
      id: true, room: true, order: true, sessionPrice: true,
      subject: { select: { name: true } },
      teacher: { select: { name: true } },
      grade: { select: { name: true } },
      // شعبة المجموعة جاية من صلة المادة×الصف (المجموعة نفسها ملهاش streamId)
      subjectGrade: { select: { stream: { select: { name: true } } } },
      schedules: { where: { isActive: true }, orderBy: { startTime: "asc" }, select: { dayOfWeek: true, startTime: true, endTime: true, room: true } },
    },
  });
  const DAY_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  const groups = centerGroups
    .filter((g) => g.grade?.name)
    .map((g) => {
      const slots = g.schedules.map((s) => `${DAY_AR[s.dayOfWeek] ?? ""} ${s.startTime.slice(0, 5)}-${s.endTime.slice(0, 5)}`);
      const streamName = g.subjectGrade?.stream?.name ?? null;
      return {
        grade: g.grade?.name ?? "",
        subject: g.subject.name,
        teacher: g.teacher?.name ?? "",
        room: g.room ?? g.schedules[0]?.room ?? "",
        schedule: slots.join(" · "),
        // بنود المالك 28/12 (بند ٤-ب): السعر يرجع للطالب — قرار 13:45-١ اتلغى بقرار المالك
        price: g.sessionPrice / 100,
        streamName,
      };
    });
  const subjTeachers = new Map<string, Set<string>>();
  for (const g of centerGroups) {
    if (!g.teacher) continue;
    const set = subjTeachers.get(g.subject.name) ?? new Set<string>();
    set.add(g.teacher.name);
    subjTeachers.set(g.subject.name, set);
  }
  // بنود المالك 28/12 (بند ٣): مواعيد المدرس تظهر أول ما يختار — مربوطة بيه مباشرة
  // من مجموعاته الشغالة (يوم + من/إلى + المادة + الصف)
  const teacherScheduleMap = new Map<string, string[]>();
  for (const g of centerGroups) {
    if (!g.teacher) continue;
    const slots = g.schedules.map((s) => `${DAY_AR[s.dayOfWeek] ?? ""} ${s.startTime.slice(0, 5)}-${s.endTime.slice(0, 5)} — ${g.subject.name} · ${g.grade?.name ?? ""}`);
    const list = teacherScheduleMap.get(g.teacher.name) ?? [];
    for (const s of slots) if (!list.includes(s)) list.push(s);
    teacherScheduleMap.set(g.teacher.name, list);
  }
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
    subjects: link.center.subjects.map((s) => s.name),
    subjectTeachers: [...subjTeachers.entries()].map(([subject, ts]) => ({ subject, teachers: [...ts] })),
    // بند ٤-أ: شعب الصفوف — الحقل بيظهر للصف اللي ليه شعب بس
    streamsByGrade: streams.reduce<Record<string, { id: string; name: string }[]>>((acc, s) => {
      const gn = s.grade?.name;
      if (!gn) return acc;
      (acc[gn] ??= []).push({ id: s.id, name: s.name });
      return acc;
    }, {}),
    // بند ٤-د: زرار «كلم الإدارة» + بند ١٠
    phone: link.center.phone,
    whatsapp: link.center.whatsapp,
    teacherSchedules: [...teacherScheduleMap.entries()].map(([teacher, schedule]) => ({ teacher, schedule })),
    groups, // مجموعات الصف بمواعيدها وقاعتها — من غير سعر (13:45-١)
  });
});
