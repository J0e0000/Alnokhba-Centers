import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanRaw } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/**
 * GET /api/lookup?q= — resolve a student by QR token / 5-digit code / name / phone.
 * QR tokens are long hex strings; codes are exactly 5 digits; names/phones otherwise.
 */
export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  // تدقيق المرحلة 2 #6: البحث بيرجّع تليفونات وبانات طلاب — محتاج صلاحية صريحة
  if (!hasPermission(user, "SEARCH_STUDENTS")) {
    throw new ApiError("البحث عن الطلاب محتاج صلاحية «البحث عن الطلاب» — كلّم المدير.", 403);
  }
  const url = new URL(req.url);
  const raw = (url.searchParams.get("q") ?? "").trim();
  const q = cleanRaw(raw);
  if (!raw) return ok({ students: [] });

  // بند ٥ من برومبت الإصلاح: التليفون ببادئة + عشان يتفرّق عن الكود —
  // بس التليفونات متخزنة بدون + فبنبّه البادئة قبل البحث (بحث واحد خانة واحدة)
  const phoneQ = q.startsWith("+") ? q.slice(1) : q;

  const students = await db.student.findMany({
    where: {
      centerId: user.centerId,
      OR: [
        ...(q.length >= 8 && /^[0-9a-f]+$/i.test(q) ? [{ qrToken: q }] : []),
        ...(q.length === 5 && /^\d+$/.test(q) ? [{ code: q }] : []),
        { name: { contains: raw } },
        ...(phoneQ.length >= 3 ? [{ phone: { contains: phoneQ } }, { parentPhone: { contains: phoneQ } }] : []),
      ],
    },
    take: 30,
    include: {
      grade: { select: { name: true } },
      registrations: { where: { status: "ACTIVE" }, include: { group: { include: { subject: { select: { name: true } } } } } },
    },
  });

  // ترتيب الأدق الأول (بند ٥): مطابقة الكود → اسم يبدأ بالبحث → اسم فيه البحث
  // → تليفون يبدأ بالبحث → تليفون فيه البحث
  const exactCode = q.length === 5 && /^\d+$/.test(q) ? q : null;
  const isPhoneLike = phoneQ.length >= 3 && /^[+\d]/.test(q) && /^\d+$/.test(phoneQ);
  const ranked = students.sort((a, b) => {
    const score = (s: typeof a) => {
      if (exactCode && s.code === exactCode) return 0;
      if (!isPhoneLike && s.name.startsWith(raw)) return 1;
      if (!isPhoneLike && s.name.includes(raw)) return 2;
      if (isPhoneLike && (s.phone ?? "").startsWith(phoneQ)) return 3;
      if (isPhoneLike && (s.parentPhone ?? "").startsWith(phoneQ)) return 3;
      if (isPhoneLike && ((s.phone ?? "").includes(phoneQ) || (s.parentPhone ?? "").includes(phoneQ))) return 4;
      return 5;
    };
    return score(a) - score(b);
  });

  return ok({
    students: ranked.map((s) => ({
      id: s.id, code: s.code, name: s.name, phone: s.phone,
      grade: s.grade?.name ?? null, status: s.status,
      subjects: s.registrations.map((r) => r.group.subject.name),
    })),
  });
});
