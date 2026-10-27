import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const c = await db.center.findFirst({ where: { slug: "ann-visual" } });
if (c) {
  await db.announcement.deleteMany({ where: { centerId: c.id } });
  await db.studentPortalSession.deleteMany({ where: { student: { centerId: c.id } } });
  await db.studentGroup.deleteMany({ where: { student: { centerId: c.id } } });
  await db.student.deleteMany({ where: { centerId: c.id } });
  await db.group.deleteMany({ where: { centerId: c.id } });
  await db.subject.deleteMany({ where: { centerId: c.id } });
  await db.grade.deleteMany({ where: { centerId: c.id } });
  await db.authSession.deleteMany({ where: { user: { centerId: c.id } } });
  await db.user.deleteMany({ where: { centerId: c.id } });
  await db.auditLog.deleteMany({ where: { centerId: c.id } });
  await db.undoEntry.deleteMany({ where: { centerId: c.id } });
  await db.centerCapability.deleteMany({ where: { centerId: c.id } });
  await db.center.delete({ where: { id: c.id } });
}
console.log("cleaned:", c?.name ?? "nothing");
await db.$disconnect();
