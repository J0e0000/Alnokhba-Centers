/* Agent1 QA — read-only exploration of seeded data (SQLite via Prisma) */
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

const MAIN = "cmxwusxme0000vlkhfzvjspcy";
const today = new Date();
const t = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
console.log("today:", t);

const regLinks = await db.registrationLink.findMany({
  select: { id: true, token: true, label: true, isActive: true, useCount: true, revokedAt: true, centerId: true },
});
console.log("\n== registration links ==");
for (const l of regLinks) console.log(JSON.stringify(l));

const openSessions = await db.sessionInstance.findMany({
  where: { centerId: MAIN, studentSource: "OPEN", date: t },
  select: { id: true, name: true, status: true, date: true, startTime: true, endTime: true, studentCodeLength: true, requireRoomPin: true, price: true, allowUnregistered: true, groupId: true },
  take: 10,
});
console.log("\n== OPEN sessions today (main) ==");
for (const s of openSessions) console.log(JSON.stringify(s));

const allSessionsToday = await db.sessionInstance.findMany({
  where: { centerId: MAIN, date: t },
  select: { id: true, name: true, status: true, studentSource: true, startTime: true, groupId: true, qrTokens: { select: { id: true, token: true, isActive: true, expiresAt: true, useCount: true } } },
  take: 10,
});
console.log("\n== ALL sessions today (main, first 10) ==");
for (const s of allSessionsToday) console.log(JSON.stringify(s));

const qr = await db.sessionQRToken.findMany({
  where: { centerId: MAIN, expiresAt: { gte: new Date() }, isActive: true },
  include: { session: { select: { name: true, status: true, date: true, studentSource: true, studentCodeLength: true, requireRoomPin: true } } },
  take: 12,
});
console.log("\n== live QR tokens (main) ==");
for (const q of qr) console.log(JSON.stringify({ id: q.id, token: q.token, exp: q.expiresAt, session: q.session }));

const st1 = await db.student.findUnique({ where: { code_centerId: { code: "20000", centerId: MAIN } }, select: { id: true, name: true, code: true, phone: true, parentPhone: true, parentName: true, status: true, qrToken: true, gradeId: true } });
console.log("\n== student 20000 ==", JSON.stringify(st1));

const balance = await db.studentTransaction.aggregate({ where: { studentId: st1.id }, _sum: { amount: true } });
console.log("balance(20000) sum(amount):", balance);

const notifs = await db.studentNotification.findMany({ where: { studentId: st1.id }, orderBy: { createdAt: "desc" }, take: 12, select: { id: true, type: true, title: true, body: true, readAt: true, createdAt: true, link: true } });
console.log("\n== notifications 20000 ==");
for (const n of notifs) console.log(JSON.stringify(n));

const txns = await db.studentTransaction.findMany({ where: { studentId: st1.id }, orderBy: { createdAt: "desc" }, take: 12, select: { type: true, amount: true, reason: true, createdAt: true, sessionId: true } });
console.log("\n== transactions 20000 (last 12) ==");
for (const n of txns) console.log(JSON.stringify(n));

const subs = await db.registrationSubmission.findMany({ take: 5, orderBy: { submittedAt: "desc" }, select: { id: true, name: true, parentPhone: true, status: true, reservedCode: true, idemKey: true } });
console.log("\n== existing registration submissions (last 5) ==");
for (const s of subs) console.log(JSON.stringify(s));

const secondCenterStudents = await db.student.findMany({ where: { centerId: "cmxwusxmh0001vlkhloqy6076" }, take: 3, select: { code: true, name: true } });
console.log("\n== second-center students ==", JSON.stringify(secondCenterStudents));

const booksCount = await db.book.findMany({ where: { centerId: MAIN }, take: 5, select: { id: true, title: true, price: true, stock: true, isActive: true } }).catch((e) => String(e));
console.log("\n== books (main) ==", JSON.stringify(booksCount));

await db.$disconnect();
