import { db } from "@/lib/db";
import { ok, handler } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { todayStr, cairoDateStr } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/* ============================================================
   GET /api/extras/star — نجم الأسبوع (NK+ weeklyStar)
   أعلى ٣ طلاب حضورًا آخر ٧ أيام (PRESENT/LATE، من حصص غير ملغاة).
   - للمدير فقط (التحليلات التشغيلية).
   - بدون أي تغيير سكيما: groupBy واحد على الفهرس + جلب أسماء.
   - ميكرو-كاش 60 ثانية لكل سنتر — الحساب مش حرج بدقيقة.
============================================================ */

type StarEntry = { at: number; payload: unknown };
const cache = new Map<string, StarEntry>();
const TTL_MS = 60_000;

export const GET = handler(async () => {
  const user = await requireCenterUser();
  if (user.role !== "MANAGER") {
    throw new ApiError("نجم الأسبوع للمدير فقط.", 403);
  }
  const centerId = user.centerId;

  const hit = cache.get(centerId);
  if (hit && Date.now() - hit.at < TTL_MS) return ok(hit.payload);

  const today = todayStr();
  const dRef = new Date(`${today}T12:00:00Z`);
  const d7 = cairoDateStr(new Date(dRef.getTime() - 6 * 86400000));

  const [rows, sessionRows] = await Promise.all([
    db.attendance.groupBy({
      by: ["studentId"],
      _count: { _all: true },
      where: {
        centerId,
        studentId: { not: null },
        status: { in: ["PRESENT", "LATE"] },
        session: { date: { gte: d7, lte: today }, status: { not: "CANCELLED" } },
      },
    }),
    db.sessionInstance.findMany({
      where: { centerId, date: { gte: d7, lte: today }, status: { not: "CANCELLED" } },
      select: { id: true },
    }),
  ]);

  const totalSessions = sessionRows.length;

  // أعلى ٣ بعد استبعاد الـ null (الحضور المفتوح مش مرشّح نجم — مش طالب مسجل)
  const top = rows
    .filter((r): r is typeof r & { studentId: string } => !!r.studentId)
    .sort((a, b) => b._count._all - a._count._all)
    .slice(0, 3);

  const ids = top.map((t) => t.studentId);
  const students = ids.length
    ? await db.student.findMany({
        where: { id: { in: ids }, centerId },
        select: { id: true, name: true, code: true, status: true },
      })
    : [];

  const payload = {
    weekStart: d7,
    today,
    totalSessions,
    top: top
      .map((t) => {
        const s = students.find((x) => x.id === t.studentId);
        if (!s || s.status !== "ACTIVE") return null;
        return { id: s.id, name: s.name, code: s.code, count: t._count._all };
      })
      .filter((x): x is { id: string; name: string; code: string; count: number } => !!x),
  };

  cache.set(centerId, { at: Date.now(), payload });
  if (cache.size > 100) cache.clear();
  return ok(payload);
});
