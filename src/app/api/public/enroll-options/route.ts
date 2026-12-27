import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { rateLimit, ApiError } from "@/lib/auth";
import { isSingleTenantMode } from "@/lib/tenant";
import { loadCenterSiteByHost } from "@/lib/center-site";
import { minToHHmm } from "@/lib/academic";

export const dynamic = "force-dynamic";

/* ============================================================
   GET /api/public/enroll-options — خيارات التسجيل خطوة بخطوة
   ------------------------------------------------------------
   Batch 2 Phase 2a — «كل خطوة بتعرف بس اللي تابع للخطوة اللي قبلها»:
   مفيش قايمة مدرسين عامة — المدرسين بيجوا من نطاقهم (صفوف×مواد×شعب)
   والمجموعات بمواعيدها من الجدول الحي، وكلها سيرفريًا.
   - نفس حمايات /api/public/enroll: single-tenant فقط + السنتر من الدومين الموثق
   - rate limit خفيف (قراءة فقط، بدون PII)
   الخطوات:
     ?stage=                → grades المرحلة
     ?gradeId=              → streams + subjects المعروضة في الصف
     ?gradeId&subjectId     → teachers اللي بيدرّسوا المادة في الصف (نطاقهم + fallback مجموعات فعلية)
     ?gradeId&subjectId&teacherId → groups بمواعيدها (chips يوم/وقت)
============================================================ */

const DAY_NAMES = ["الأحد", "الإتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  const first = fwd.split(",")[0]?.trim();
  return first || req.headers.get("x-real-ip") || "unknown";
}

export const GET = handler(async (req: Request) => {
  if (!isSingleTenantMode()) throw new ApiError("صفحة غير متاحة.", 404);
  rateLimit(`enroll-opts:${clientIp(req)}`, 120, 5 * 60_000);

  const host = req.headers.get("x-nk-tenant-host") ?? req.headers.get("host") ?? "";
  const site = await loadCenterSiteByHost(host);
  if (!site) throw new ApiError("مش لاقي السنتر بتاع الدومين ده.", 404);
  const centerId = site.center.id;

  const url = new URL(req.url);
  const stage = url.searchParams.get("stage")?.trim() ?? "";
  const gradeId = url.searchParams.get("gradeId")?.trim() ?? "";
  const subjectId = url.searchParams.get("subjectId")?.trim() ?? "";
  const teacherId = url.searchParams.get("teacherId")?.trim() ?? "";

  // ===== الخطوة 1: المراحل (من سلّم السنتر الفعلي — مش نص حر) =====
  if (!gradeId) {
    const grades = await db.grade.findMany({
      where: { centerId },
      orderBy: { order: "asc" },
      select: { id: true, name: true, order: true, stage: true, stageRef: { select: { name: true, order: true } } },
    });
    const stageMap = new Map<string, number>();
    for (const g of grades) {
      const name = g.stageRef?.name ?? g.stage ?? "أخرى";
      if (!stageMap.has(name)) stageMap.set(name, g.stageRef?.order ?? 99);
    }
    const stages = [...stageMap.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([name]) => name);
    const gradeNames = stage
      ? grades.filter((g) => (g.stageRef?.name ?? g.stage ?? "أخرى") === stage).map((g) => ({ id: g.id, name: g.name }))
      : [];
    return ok({ stages, grades: gradeNames });
  }

  // الصف ده فعلاً في السنتر؟
  const grade = await db.grade.findFirst({ where: { id: gradeId, centerId }, select: { id: true, name: true } });
  if (!grade) throw new ApiError("اختار الصف من القايمة.", 422);

  // ===== الخطوة 2+3: الشعب + المواد المعروضة في الصف =====
  const streams = await db.stream.findMany({
    where: { centerId, gradeId, isActive: true },
    orderBy: { order: "asc" },
    select: { id: true, name: true },
  });
  const sgRows = await db.subjectGrade.findMany({
    where: { centerId, gradeId, isOffered: true },
    select: {
      subjectId: true, streamId: true, electiveGroup: true,
      subject: { select: { name: true } },
    },
  });
  // مادة ظاهرة لو ليها سطر «كل الشعب» أو سطر في أي شعبة نشطة — من غير تكرار
  const subjectByName = new Map<string, { subjectId: string; name: string; electiveGroup: string | null }>();
  for (const r of sgRows) {
    const key = r.subjectId;
    const prev = subjectByName.get(key);
    if (!prev) {
      subjectByName.set(key, { subjectId: key, name: r.subject.name, electiveGroup: r.electiveGroup });
    } else if (prev.electiveGroup && !r.electiveGroup) {
      subjectByName.set(key, { subjectId: key, name: r.subject.name, electiveGroup: null });
    }
  }

  // ===== الخطوة 4: المدرسين — من نطاقهم، مع fallback لمدرسين مجموعات فعلية (سنترات قبل البذر) =====
  // (لما teacherId يكون موجود بنساب للخطوة 5 — مجموعات المدرس بمواعيده)
  if (subjectId && !teacherId) {
    const scoped = await db.teacherSubject.findMany({
      where: { centerId, subjectId },
      select: {
        teacher: {
          select: {
            id: true, name: true, languageSection: true, isActive: true,
            teacherGrades: { where: { gradeId }, select: { gradeId: true } },
          },
        },
      },
    });
    const scopedTeachers = scoped
      .map((r) => r.teacher)
      .filter((t) => t.isActive && t.teacherGrades.length > 0)
      .map((t) => ({ id: t.id, name: t.name, section: t.languageSection ?? null }));

    if (scopedTeachers.length === 0) {
      // fallback: مدرسين عندهم مجموعات شغالة في المادة دي في الصف ده (سنتر قديم من غير نطاق)
      const groupTeachers = await db.group.findMany({
        where: { centerId, gradeId, subjectId, isActive: true, teacherId: { not: null } },
        select: { teacher: { select: { id: true, name: true, languageSection: true } } },
        distinct: ["teacherId"],
      });
      const fallback = groupTeachers.map((g) => ({
        id: g.teacher!.id, name: g.teacher!.name, section: g.teacher!.languageSection ?? null,
      }));
      return ok({ streams, subjects: [...subjectByName.values()], teachers: fallback, teachersFallback: true });
    }
    return ok({ streams, subjects: [...subjectByName.values()], teachers: scopedTeachers, teachersFallback: false });
  }

  // ===== الخطوة 5: مجموعات المدرس بمواعيدها (chips يوم/وقت) =====
  if (teacherId) {
    const groups = await db.group.findMany({
      where: { centerId, gradeId, subjectId: subjectId || undefined, teacherId, isActive: true },
      select: {
        id: true, name: true, sessionPrice: true, capacity: true,
        subject: { select: { name: true } },
        schedules: { where: { isActive: true }, select: { dayOfWeek: true, startMin: true, endMin: true, startTime: true, endTime: true, room: true } },
        _count: { select: { students: { where: { status: "ACTIVE", student: { status: "ACTIVE" } } } } },
      },
      orderBy: { order: "asc" },
    });
    const chips = groups.map((g) => ({
      groupId: g.id,
      groupName: g.name,
      subjectName: g.subject.name,
      price: g.sessionPrice / 100,
      seatsLeft: g.capacity == null ? null : Math.max(0, g.capacity - g._count.students),
      slots: g.schedules.map((s) => {
        const start = s.startMin != null ? minToHHmm(s.startMin) : s.startTime;
        const end = s.endMin != null ? minToHHmm(s.endMin) : s.endTime;
        return {
          day: s.dayOfWeek,
          label: `${DAY_NAMES[s.dayOfWeek]} ${start}–${end}`,
          room: s.room ?? null,
        };
      }),
    }));
    return ok({ streams, subjects: [...subjectByName.values()], teachers: [], groups: chips });
  }

  return ok({ streams, subjects: [...subjectByName.values()], teachers: [], groups: [] });
});

export const POST = handler(async () => {
  throw new ApiError("صفحة غير متاحة.", 404);
});

void readJson;
