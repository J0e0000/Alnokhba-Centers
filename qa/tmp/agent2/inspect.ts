/** Read-only inspection of staging DB for Agent 2 teacher-journey QA. Prints JSON. */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient({ datasources: { db: { url: "file:/home/z/my-project/qa/staging.db" } } });

async function main() {
  const teachers = await db.teacher.findMany({
    select: { id: true, name: true, phone: true, loginCode: true, isActive: true, centerId: true },
    orderBy: { id: "asc" },
  });
  console.log("=== TEACHERS ===");
  console.log(JSON.stringify(teachers, null, 1));

  const groups = await db.group.findMany({
    where: { isActive: true },
    select: { id: true, name: true, teacherId: true, centerId: true, _count: { select: { students: { where: { status: "ACTIVE" } } } } },
    orderBy: { teacherId: "asc" },
  });
  console.log("=== ACTIVE GROUPS ===");
  console.log(JSON.stringify(groups, null, 1));

  const slots = await db.scheduleSlot.findMany({
    where: { isActive: true },
    select: { id: true, groupId: true, dayOfWeek: true, startTime: true, endTime: true, isActive: true },
    orderBy: [{ groupId: "asc" }, { dayOfWeek: "asc" }],
  });
  console.log("=== ACTIVE SCHEDULE SLOTS ===");
  console.log(JSON.stringify(slots, null, 1));

  const sessions = await db.sessionInstance.findMany({
    orderBy: { date: "desc" },
    take: 15,
    select: { id: true, date: true, startTime: true, endTime: true, status: true, groupId: true, studentSource: true },
  });
  console.log("=== RECENT SESSION INSTANCES ===");
  console.log(JSON.stringify(sessions, null, 1));

  const ps = await db.privateSession.findMany({
    orderBy: [{ teacherId: "asc" }, { status: "asc" }],
    select: { id: true, teacherId: true, centerId: true, status: true, date: true, startTime: true, attendanceCount: true },
  });
  console.log("=== PRIVATE SESSIONS ===");
  console.log(JSON.stringify(ps, null, 1));

  const tmsg = await db.teacherMessage.findMany({
    orderBy: [{ teacherId: "asc" }, { seq: "asc" }],
    select: { id: true, seq: true, teacherId: true, status: true, reviewNote: true, messageText: true, recipientCount: true },
  });
  console.log("=== TEACHER MESSAGES ===");
  console.log(JSON.stringify(tmsg.map((m) => ({ ...m, messageText: m.messageText.slice(0, 35) })), null, 1));

  const settle = await db.teacherSettlement.groupBy({
    by: ["teacherId", "type"],
    _count: true,
    _sum: { amount: true },
  });
  console.log("=== TEACHER SETTLEMENTS (grouped) ===");
  console.log(JSON.stringify(settle, null, 1));

  const tusers = await db.user.findMany({
    where: { role: "TEACHER" },
    select: { id: true, username: true, role: true, centerId: true, teacherRefId: true, isActive: true, permissions: true, canAddStudents: true },
  });
  console.log("=== TEACHER STAFF USERS ===");
  console.log(JSON.stringify(tusers, null, 1));

  const today = new Date().toISOString().slice(0, 10);
  const todaySessions = await db.sessionInstance.findMany({
    where: { date: today },
    select: { id: true, date: true, startTime: true, status: true, groupId: true },
  });
  console.log("=== TODAY SESSIONS (" + today + ") ===");
  console.log(JSON.stringify(todaySessions, null, 1));
}

main().finally(() => db.$disconnect());
