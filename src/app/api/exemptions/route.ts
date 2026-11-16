import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * الإعفاءات والخصومات (Master Prompt §8.5) — بيانات مالية: MANAGER/ADMIN بس.
 * - GET    ?studentId=… (اختياري) — القائمة (النشطة أولاً + المحجوزة للتاريخ)
 * - POST   إنشاء إعفاء: studentId + scope + kind/value + نافذة اختيارية + سبب إجباري
 * - PATCH  إلغاء soft (status=REVOKED) — مفيش حذف نهائي أبدًا، التاريخ محفوظ
 */

const SCOPES = ["ALL", "GROUP", "SUBJECT"] as const;
const KINDS = ["PERCENT", "FIXED"] as const;

async function requireFinanceManager() {
  const user = await requireCenterUser();
  if (user.role !== "MANAGER" && user.role !== "ADMIN") {
    throw new ApiError("الإعفاءات عملية مالية — للمدير بس.", 403);
  }
  return user;
}

export const GET = handler(async (req: Request) => {
  const user = await requireFinanceManager();
  const url = new URL(req.url);
  const studentId = url.searchParams.get("studentId");
  const rows = await db.exemption.findMany({
    where: { centerId: user.centerId, ...(studentId ? { studentId } : {}) },
    orderBy: [{ status: "desc" }, { createdAt: "desc" }],
    take: 200,
    include: {
      student: { select: { id: true, name: true, code: true } },
      group: { select: { name: true } },
      subject: { select: { name: true } },
    },
  });
  return ok({
    exemptions: rows.map((ex) => ({
      id: ex.id,
      student: ex.student,
      scope: ex.scope,
      groupName: ex.group?.name ?? null,
      subjectName: ex.subject?.name ?? null,
      kind: ex.kind,
      value: ex.value,
      startsOn: ex.startsOn,
      endsOn: ex.endsOn,
      reason: ex.reason,
      status: ex.status,
      createdAt: ex.createdAt,
      revokedAt: ex.revokedAt,
    })),
  });
});

export const POST = handler(async (req: Request) => {
  const user = await requireFinanceManager();
  const body = await readJson(req);

  const student = await db.student.findFirst({
    where: { id: String(body.studentId ?? ""), centerId: user.centerId },
    select: { id: true, name: true, code: true },
  });
  if (!student) throw new ApiError("الطالب مش موجود في السنتر.", 404);

  const scope = String(body.scope ?? "ALL");
  if (!SCOPES.includes(scope as (typeof SCOPES)[number])) {
    throw new ApiError("النطاق لازم يكون ALL أو GROUP أو SUBJECT.");
  }
  const kind = String(body.kind ?? "");
  if (!KINDS.includes(kind as (typeof KINDS)[number])) {
    throw new ApiError("نوع الإعفاء لازم يكون PERCENT أو FIXED.");
  }
  const value = Number(body.value ?? 0);
  if (!Number.isFinite(value) || value <= 0) throw new ApiError("قيمة الإعفاء لازم تكون رقم أكبر من صفر.");
  if (kind === "PERCENT" && (value < 1 || value > 100)) {
    throw new ApiError("نسبة الإعفاء لازم تكون بين 1 و 100.");
  }
  if (kind === "FIXED" && !Number.isInteger(value)) {
    throw new ApiError("القيمة الثابتة بالقرش — لازم تكون رقم صحيح (مثال: 500 = 5 ج).");
  }

  const groupId = scope === "GROUP" ? String(body.groupId ?? "") : null;
  const subjectId = scope === "SUBJECT" ? String(body.subjectId ?? "") : null;
  if (scope === "GROUP") {
    const group = await db.group.findFirst({ where: { id: groupId ?? undefined, centerId: user.centerId }, select: { id: true } });
    if (!group) throw new ApiError("المجموعة دي مش موجودة في السنتر.");
  }
  if (scope === "SUBJECT") {
    const subject = await db.subject.findFirst({ where: { id: subjectId ?? undefined, centerId: user.centerId }, select: { id: true } });
    if (!subject) throw new ApiError("المادة دي مش موجودة في السنتر.");
  }

  const startsOn = body.startsOn ? String(body.startsOn) : null;
  const endsOn = body.endsOn ? String(body.endsOn) : null;
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (startsOn && !dateRe.test(startsOn)) throw new ApiError("تاريخ البداية لازم يكون بصيغة YYYY-MM-DD.");
  if (endsOn && !dateRe.test(endsOn)) throw new ApiError("تاريخ النهاية لازم يكون بصيغة YYYY-MM-DD.");
  if (startsOn && endsOn && startsOn > endsOn) throw new ApiError("تاريخ البداية بعد تاريخ النهاية.");

  const reason = String(body.reason ?? "").trim();
  if (!reason) throw new ApiError("سبب الإعفاء إجباري — اكتب السبب عشان يظهر في التاريخ والتقارير.");

  const ex = await db.exemption.create({
    data: {
      centerId: user.centerId,
      studentId: student.id,
      scope,
      groupId: scope === "GROUP" ? groupId : null,
      subjectId: scope === "SUBJECT" ? subjectId : null,
      kind,
      value: Math.round(value),
      startsOn,
      endsOn,
      reason,
      createdBy: user.id,
    },
  });
  await logAudit({
    user,
    action: AUDIT.EXEMPTION_CREATED,
    entity: "EXEMPTION",
    entityId: ex.id,
    after: { student: student.name, code: student.code, scope, kind, value, startsOn, endsOn, reason },
  });
  return ok({ exemption: { id: ex.id } }, { status: 201 });
});

export const PATCH = handler(async (req: Request) => {
  const user = await requireFinanceManager();
  const body = await readJson(req);
  const id = String(body.id ?? "");
  const ex = await db.exemption.findFirst({ where: { id, centerId: user.centerId }, include: { student: { select: { name: true, code: true } } } });
  if (!ex) throw new ApiError("الإعفاء مش موجود.", 404);
  if (ex.status === "REVOKED") throw new ApiError("الإعفاء ده ملغي خلاص — التاريخ محفوظ.");
  if (String(body.action ?? "") !== "revoke") throw new ApiError("العملية المدعومة هنا هي revoke بس.");
  const reason = String(body.reason ?? "").trim();
  if (!reason) throw new ApiError("اكتب سبب الإلغاء — بيتدقق مع العملية.");
  const updated = await db.exemption.update({
    where: { id: ex.id },
    data: { status: "REVOKED", revokedAt: new Date(), revokedBy: user.id },
  });
  await logAudit({
    user,
    action: AUDIT.EXEMPTION_REVOKED,
    entity: "EXEMPTION",
    entityId: ex.id,
    before: { status: ex.status, reason: ex.reason },
    after: { status: "REVOKED", revokeReason: reason },
  });
  return ok({ exemption: { id: updated.id, status: updated.status } });
});
