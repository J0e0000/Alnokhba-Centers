/**
 * Smoke test for the new /api/academics group queries (PART 4):
 * 1) q-OR-contains filter across name/subject/grade/teacher (SQLite)
 * 2) orderBy students._count (asc) and order asc — relation-count ordering on SQLite
 * 3) reorder write: array-form $transaction of centerId-scoped updateMany
 *    (writes each group's order back to its CURRENT value — no data change)
 * Runs against a THROWAWAY COPY of db/custom.db (/tmp/nk-smoke.db) — real DB untouched.
 * Run: node scripts/smoke-academics-reorder.mjs
 */
import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const DB_COPY = "/tmp/nk-smoke.db";
execSync(`cp /home/z/my-project/db/custom.db ${DB_COPY}`);
const db = new PrismaClient({ datasourceUrl: `file:${DB_COPY}` });

async function main() {
  // ===== seed the throwaway copy =====
  const center = await db.center.create({ data: { name: "سنتر الدخان", slug: "smoke", primaryColor: "#000000", secondaryColor: "#111111" } });
  const grade = await db.grade.create({ data: { centerId: center.id, name: "الأول الثانوي", order: 0 } });
  const subject = await db.subject.create({ data: { centerId: center.id, name: "فيزياء" } });
  const teacher = await db.teacher.create({ data: { centerId: center.id, name: "أ. محمد حسن" } });
  const mk = (name, order, price, isActive = true) =>
    db.group.create({ data: { centerId: center.id, name, gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: price, teacherPercent: 70, order, isActive } });
  const g1 = await mk("A", 2, 6500);
  const g2 = await mk("B", 0, 7500);
  const g3 = await mk("C", 1, 7500, false); // موقوفة
  // ربط طلاب: B فيه 2، A فيه 1 — عشان نختبر ترتيب _count
  const mkStudent = (code, name) => db.student.create({ data: { centerId: center.id, code, name, gradeId: grade.id, qrToken: `smoke-${code}-${Math.random().toString(36).slice(2, 10)}` } });
  const s1 = await mkStudent("10001", "طالب واحد");
  const s2 = await mkStudent("10002", "اثنين أ");
  const s3 = await mkStudent("10003", "اثنين ب");
  await db.studentGroup.createMany({ data: [
    { studentId: s1.id, groupId: g1.id },
    { studentId: s2.id, groupId: g2.id },
    { studentId: s3.id, groupId: g2.id },
  ] });

  console.log("center:", center.name, center.id);

  // 1) q filter (OR contains over relations) + sort=students (_count) — runtime check
  const anyGroup = await db.group.findFirst({ where: { centerId: center.id }, select: { name: true } });
  const q = anyGroup?.name?.slice(0, 2) || "";
  const orderByStudents = [{ students: { _count: "asc" } }, { name: "asc" }];
  const found = await db.group.findMany({
    where: {
      centerId: center.id,
      isActive: true,
      ...(q ? { OR: [
        { name: { contains: q } },
        { subject: { name: { contains: q } } },
        { grade: { name: { contains: q } } },
        { teacher: { name: { contains: q } } },
      ] } : {}),
    },
    include: { subject: true, grade: true, teacher: true, _count: { select: { students: true, schedules: true } } },
    orderBy: orderByStudents,
  });
  console.log(`search q="${q}" (sort=students _count): ${found.length} groups ->`,
    found.map((g) => `${g.subject.name}/${g.name}(s:${g._count.students})`).join(" | ") || "(none)");

  // 1b) q by TEACHER name (relation branch of the OR)
  const byTeacher = await db.group.findMany({
    where: { centerId: center.id, OR: [{ teacher: { name: { contains: "محمد" } } }] },
    select: { name: true },
    orderBy: [{ order: "asc" }, { name: "asc" }],
  });
  console.log(`search q="محمد" (teacher relation): ${byTeacher.length} groups (expect 3 — الفلتر هنا بدون isActive عشان نعزل فرع العلاقة بس)`);

  // 2) sort=order (default listing)
  const byOrder = await db.group.findMany({
    where: { centerId: center.id, isActive: true },
    select: { id: true, name: true, order: true },
    orderBy: [{ order: "asc" }, { name: "asc" }],
  });
  console.log("default listing (order asc, name asc):", byOrder.map((g) => `${g.name}#o${g.order}`).join(" | ") || "(none)");

  // 3) reorder transaction — array-form updateMany, writes each order back to its current value
  const groups = await db.group.findMany({ where: { centerId: center.id }, select: { id: true, order: true }, orderBy: { createdAt: "asc" } });
  const orderedIds = groups.map((g) => g.id);
  const results = await db.$transaction(
    orderedIds.map((id, i) =>
      db.group.updateMany({ where: { id, centerId: center.id }, data: { order: groups[i].order } }),
    ),
  );
  const updated = results.reduce((s, r) => s + r.count, 0);
  console.log(`reorder transaction OK: ${results.length} ops, updated=${updated} (expected ${orderedIds.length})`);
  if (updated !== orderedIds.length) throw new Error("updated count mismatch");

  // 4) cross-center safety: updateMany with a foreign centerId must not touch anything
  const foreign = await db.$transaction([
    db.group.updateMany({ where: { id: orderedIds[0], centerId: "no-such-center" }, data: { order: 999 } }),
  ]);
  console.log("foreign centerId updateMany count (must be 0):", foreign[0].count);
  if (foreign[0].count !== 0) throw new Error("centerId scoping leaked!");
  console.log("ALL SMOKE CHECKS PASSED");
}

main().catch((e) => { console.error("SMOKE FAILED:", e.message); process.exitCode = 1; }).finally(() => db.$disconnect());
