/** Check seeded exams/assignments/quizzes + any attendance rows for today's sessions. */
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasources: { db: { url: "file:/home/z/my-project/qa/staging.db" } } });

async function main() {
  const exams = await db.exam.findMany({
    select: { id: true, title: true, status: true, groupId: true, createdByName: true },
  });
  console.log("EXAMS:", JSON.stringify(exams, null, 1));
  const assignments = await db.assignment.findMany({
    select: { id: true, title: true, status: true, groupId: true, createdByName: true },
  });
  console.log("ASSIGNMENTS:", JSON.stringify(assignments, null, 1));
  const att = await db.attendance.findMany({ take: 5, select: { id: true, sessionId: true, studentId: true } });
  console.log("ATTENDANCE rows (first 5):", JSON.stringify(att, null, 1));
  const attCount = await db.attendance.count();
  console.log("ATTENDANCE total:", attCount);
}
main().finally(() => db.$disconnect());
