import "server-only";
import { db } from "@/lib/db";
import { generateStudentCode, generateQrToken, ApiError, type SessionUser } from "@/lib/auth";
import { generateStudentCodeInTx } from "@/lib/student-codes";
import { hasCapability } from "@/lib/center-capabilities";
import { assertStudentQuotaTx } from "@/lib/entitlements";
import { logAudit, AUDIT } from "@/lib/audit";
import { todayStr } from "@/lib/normalize";

/* ============================================================
   طابور التسجيل الذاتي — المزامنة الـ idempotent مع قاعدة الطلاب
   ------------------------------------------------------------
   القواعد (spec: no duplicate students if synchronization is
   interrupted or retried):
   1. كل صف RegistrationSubmission ليه idemKey فريد على مستوى الداتابيز
      (centerId + الاسم + موبايل ولي الأمر) — إعادة الإرسال من الموقع
      بترجع نفس الصف مش صف جديد.
   2. studentId @unique — أول مزامنة ناجحة بتقفل الصف على الطالب
      المتعمل. أي retry بيرجع نفس الطالب من غير أي إنشاء جديد.
   3. حجز ذرّي للصف (claim): updateMany بشروط (PENDING + studentId:null)
      جوه المعاملة — مزامنتين متوازيتين مش هينجحوا الاتنين؛ التاني
      بيشوف الصف مقفول ويرجع نتيجته من الصف المحدّث. لو المعاملة
      قاطعت في النص → rollback كامل → الصف راجع PENDING وبيتعاد.
   4. الكود المحجوز (reservedCode) بيُعاد استخدامه وقت الإنشاء، ولو
      اتضرب بصراع نادر بيتولد بديل جوه نفس المعاملة.
   كل صف بيتعالج في معاملة مستقلة — فشل واحد مبيوقفش الباقي،
   والمحاولة الفاشلة بتتسجل (syncAttempts/lastError) وتترجع تاني.
============================================================ */

/** الممثل للمزامنة — نفس شكل جلسة الموظف (SessionUser) عشان logAudit يقبه زي أي عملية موظف */
export type RegistrationSyncActor = SessionUser;

export type SyncOutcome = {
  processed: number; // صفوف اتقفلت بنجاح (SYNCED + SKIPPED_DUPLICATE)
  created: number; // طلاب جدد اتعملوا فعلاً
  duplicates: number; // كانوا مسجلين بالفعل (نفس الاسم + موبايل ولي الأمر) أو اتزامنوا قبل كده
  failed: number; // أخطاء — الصف فاضل PENDING وهيتعاد لاحقًا
  errors: { id: string; name: string; error: string }[];
  enrolledGroups: number; // §5 مجموعات الطالب الجدد اتحطوا فيها تلقائيًا من اختيارهم
  autoCashPi: number | null; // §5 قيمة أول دفعة كاش تلقائية (تمن حصة) — null لو مفيش
};

type SyncOneResult = {
  outcome: "created" | "duplicate"; studentId: string; studentCode: string; name: string;
  enrolled: number; autoCashPi: number;
};

/** مزامنة صف واحد — ذرّية بالكامل (claim + إنشاء + تسجيل مجموعات + دفعة + قفل في معاملة واحدة) */
async function syncOne(subId: string, actor: RegistrationSyncActor): Promise<SyncOneResult> {
  return db.$transaction(async (tx) => {
    // حجز ذرّي: صف واحد بس يكسب — أي مزامنة متوازية/معادة بتشوف count=0
    const claim = await tx.registrationSubmission.updateMany({
      where: { id: subId, studentId: null, status: "PENDING" },
      data: { status: "SYNCING", syncAttempts: { increment: 1 }, lastSyncAt: new Date() },
    });
    if (claim.count === 0) {
      // مقفول قبل كده (retry بعد نجاح) — رجّع نفس الطالب من غير أي كتابة
      const done = await tx.registrationSubmission.findUnique({ where: { id: subId } });
      if (done?.studentId && (done.status === "SYNCED" || done.status === "SKIPPED_DUPLICATE")) {
        return { outcome: "duplicate" as const, studentId: done.studentId, studentCode: done.studentCode ?? "", name: done.name, enrolled: 0, autoCashPi: 0 };
      }
      throw new ApiError("التسجيل الوارد ده مش في حالة قابلة للمزامنة.", 409);
    }

    const sub = await tx.registrationSubmission.findUniqueOrThrow({ where: { id: subId } });

    // «لو مش مسجل بالفعل» — نفس مفتاح الهوية المعتمد (الاسم الكامل + موبايل ولي الأمر)
    const existing = await tx.student.findFirst({
      where: { centerId: sub.centerId, name: sub.name, parentPhone: sub.parentPhone, status: { not: "ARCHIVED" } },
      select: { id: true, code: true },
    });
    if (existing) {
      await tx.registrationSubmission.update({
        where: { id: sub.id },
        data: {
          status: "SKIPPED_DUPLICATE",
          studentId: existing.id,
          studentCode: existing.code,
          syncedAt: new Date(),
          lastError: null,
        },
      });
      return { outcome: "duplicate" as const, studentId: existing.id, studentCode: existing.code, name: sub.name, enrolled: 0, autoCashPi: 0 };
    }

    // المرحلة بالاسم — موجودة في السنتر؟ (اختياري: مش موجودة تبقى null والموظف يظبطها)
    const grade = sub.gradeName
      ? await tx.grade.findFirst({ where: { centerId: sub.centerId, name: sub.gradeName }, select: { id: true } })
      : null;

    // الكود المحجوز وقت الإرسال — مع القدرة الهرمية والصف له بادئة → كود هرمي ذرّي جديد
    // (الكود المحجوز بيفضل fallback للسنتر اللي مش مفعّلة، ولو اتضرب بيتولد بديل جوه نفس المعاملة)
    let code = sub.reservedCode;
    const codeTaken = await tx.student.findUnique({
      where: { centerId_code: { centerId: sub.centerId, code } },
      select: { id: true },
    });
    // فحص القدرة جوه المعاملة هنا آمن: البذر الافتراضي حصل في مرحلة
    // الموافقة/القراءة الأولى قبل الوصول للمعاملة — لكن للاحتياط بنمرر النتيجة للدالة
    const wantHierarchical = grade?.id ? await hasCapability(sub.centerId, "hierarchical_codes") : false;
    if (wantHierarchical || codeTaken) {
      code = (await generateStudentCodeInTx(tx, sub.centerId, grade?.id ?? null, { hierarchical: wantHierarchical })).code;
    }

    await assertStudentQuotaTx(tx, sub.centerId);
    // §1: مواد الطالب من التسجيل الذاتي — بتتخزن في ملف الطالب وتحدد المجموعات المؤهلة
    let subjectsJson: string | null = null;
    if (sub.subjects) {
      try {
        const arr = JSON.parse(sub.subjects) as unknown;
        if (Array.isArray(arr)) {
          const names = [...new Set(arr.map((s) => String(s).trim()).filter(Boolean))].slice(0, 10);
          subjectsJson = names.length ? JSON.stringify(names) : null;
        }
      } catch { /* نص مش صالح — نتجاهله */ }
    }
    const student = await tx.student.create({
      data: {
        centerId: sub.centerId,
        code,
        qrToken: generateQrToken(),
        name: sub.name,
        phone: sub.studentPhone || sub.parentPhone,
        parentName: sub.parentName,
        parentPhone: sub.parentPhone,
        gradeId: grade?.id ?? null,
        school: sub.school,
        ...(subjectsJson ? { subjects: subjectsJson } : {}),
        status: "ACTIVE",
        notes: sub.note ? `تسجيل ذاتي من رابط السنتر — ${sub.note}` : "تسجيل ذاتي من رابط السنتر",
      },
      select: { id: true, code: true, name: true },
    });

    // ===== §5: الالتحاق التلقائي بالمجموعات من اختيار التسجيل الذاتي =====
    // المواد المختارة → مجموعة لكل مادة (تفضيل المدرس المختار ثم مرحلة الطالب ثم ترتيب المجموعة).
    // مدرس مختار من غير مادة → أول مجموعة شغالة للمدرس. الاعتماد نفسه هو الموافقة — المدير شايف الاختيارات في الكارت.
    let teachers: string[] = [];
    if (sub.teachers) {
      try {
        const arr = JSON.parse(sub.teachers) as unknown;
        if (Array.isArray(arr)) {
          teachers = [...new Set(arr.map((s) => String(s).trim()).filter(Boolean))].slice(0, 10);
        }
      } catch { /* نص مش صالح — نتجاهله */ }
    }
    const pickedSubjects: string[] = subjectsJson ? (JSON.parse(subjectsJson) as string[]) : [];
    let enrolled = 0;
    let autoCashPi = 0;
    if (pickedSubjects.length || teachers.length) {
      const centerGroups = await tx.group.findMany({
        where: { centerId: sub.centerId, isActive: true },
        select: {
          id: true, sessionPrice: true, order: true,
          subject: { select: { name: true } }, teacher: { select: { name: true } }, grade: { select: { name: true } },
        },
      });
      const norm = (v: string) => v.replace(/\s+/g, " ").trim().toLowerCase();
      const wantSubjects = [...new Set(pickedSubjects.map(norm))];
      const wantTeachers = new Set(teachers.map(norm));
      const gradeNorm = sub.gradeName ? norm(sub.gradeName) : null;
      const byOrder = (a: { order: number | null }, b: { order: number | null }) => (a.order ?? 0) - (b.order ?? 0);
      const chosen: typeof centerGroups = [];
      const used = new Set<string>();
      for (const subj of wantSubjects) {
        const inSubject = centerGroups.filter((g) => norm(g.subject.name) === subj && !used.has(g.id));
        if (!inSubject.length) continue;
        const byTeacher = inSubject.filter((g) => g.teacher && wantTeachers.has(norm(g.teacher.name)));
        const pool = byTeacher.length ? byTeacher : inSubject;
        const byGrade = gradeNorm ? pool.filter((g) => norm(g.grade?.name ?? "") === gradeNorm) : [];
        const pick = (byGrade.length ? byGrade : pool).sort(byOrder)[0];
        if (pick) { used.add(pick.id); chosen.push(pick); }
      }
      for (const t of wantTeachers) {
        if (chosen.some((g) => g.teacher && norm(g.teacher.name) === t)) continue;
        const pick = centerGroups.filter((g) => g.teacher && norm(g.teacher.name) === t && !used.has(g.id)).sort(byOrder)[0];
        if (pick) { used.add(pick.id); chosen.push(pick); }
      }
      for (const g of chosen) {
        await tx.studentGroup.upsert({
          where: { studentId_groupId: { studentId: student.id, groupId: g.id } },
          create: { studentId: student.id, groupId: g.id, registeredBy: actor.id },
          update: { status: "ACTIVE" },
        });
        enrolled++;
      }
      autoCashPi = chosen[0]?.sessionPrice ?? 0;
    }

    // ===== §5: دفعة كاش تلقائية بقيمة تمن الحصة (لو في مجموعة بسعر) — بنفس معاملة الاعتماد =====
    // idempotent بمفتاح ثابت على مستوى الطالب — إعادة المزامنة/السباق مايعملوش دفعة تانية.
    if (autoCashPi > 0) {
      const agg = await tx.studentTransaction.aggregate({ where: { studentId: student.id }, _sum: { amount: true } });
      const before = agg._sum.amount ?? 0;
      const txn = await tx.studentTransaction.create({
        data: {
          centerId: sub.centerId, studentId: student.id,
          type: "PAYMENT", amount: autoCashPi, method: "CASH",
          reason: "دفعة كاش تلقائية — أول تسجيل",
          idemKey: `autocash:${student.id}`,
          createdBy: actor.id,
        },
      });
      const last = await tx.receipt.findFirst({ where: { centerId: sub.centerId }, orderBy: { seq: "desc" }, select: { seq: true } });
      const seq = (last?.seq ?? 0) + 1;
      await tx.receipt.create({
        data: {
          centerId: sub.centerId, seq, number: `RC-${String(seq).padStart(6, "0")}`,
          txnId: txn.id, studentId: student.id, amount: autoCashPi, method: "CASH",
          balanceBefore: before, balanceAfter: before + autoCashPi,
          issuedBy: actor.id, issuedByName: actor.name, date: todayStr(),
        },
      });
    }

    await tx.registrationSubmission.update({
      where: { id: sub.id },
      data: {
        status: "SYNCED",
        studentId: student.id,
        studentCode: student.code,
        syncedAt: new Date(),
        lastError: null,
      },
    });
    return { outcome: "created" as const, studentId: student.id, studentCode: student.code, name: student.name, enrolled, autoCashPi };
  });
}

/** مزامنة كل التسجيلات المعلّقة لسنتر (أو صف واحد) — آمنة للتكرار والانقطاع والتوازي */
export async function syncRegistrations(
  centerId: string,
  actor: RegistrationSyncActor,
  singleId?: string,
): Promise<SyncOutcome> {
  const subs = await db.registrationSubmission.findMany({
    // §8: تسجيلات المدرسين مش بتتزامن تلقائيًا — تفضل PENDING لمراجعة واعتماد المدير
    where: { centerId, status: "PENDING", entityType: "STUDENT", ...(singleId ? { id: singleId } : {}) },
    orderBy: { submittedAt: "asc" },
    take: 200,
    select: { id: true },
  });

  const out: SyncOutcome = { processed: 0, created: 0, duplicates: 0, failed: 0, errors: [], enrolledGroups: 0, autoCashPi: null };
  for (const { id } of subs) {
    try {
      const r = await syncOne(id, actor);
      out.processed++;
      if (r.outcome === "created") {
        out.created++;
        out.enrolledGroups += r.enrolled;
        if (r.autoCashPi > 0) out.autoCashPi = r.autoCashPi;
      } else out.duplicates++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      out.failed++;
      out.errors.push({ id, name: "", error: msg.slice(0, 200) });
      // تسجيل المحاولة الفاشلة — الصف بيرجع PENDING (rollback) وبيتعاد لاحقًا
      await db.registrationSubmission.update({
        where: { id },
        data: { status: "PENDING", lastError: msg.slice(0, 400) },
      }).catch(() => {});
    }
  }

  if (out.processed > 0 || out.failed > 0) {
    await logAudit({
      user: actor,
      action: AUDIT.REGISTRATION_SYNCED,
      entity: "REGISTRATION_SUBMISSION",
      after: {
        processed: out.processed, created: out.created, duplicates: out.duplicates, failed: out.failed,
        enrolledGroups: out.enrolledGroups, autoCashPi: out.autoCashPi,
      },
    });
  }
  return out;
}
