/* فحص اشتراكات Push في داتابيز التطوير — بند ٣ (فحص طريق الإشعارات) */
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();

(async () => {
  const total = await db.pushSubscription.count();
  console.log("PUSH-SUBS-TOTAL:", total);
  const rows = await db.pushSubscription.findMany({
    select: { id: true, centerId: true, studentId: true, userId: true, role: true, endpoint: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 12,
  });
  for (const r of rows) {
    const host = (() => { try { return new URL(r.endpoint).host; } catch { return "??"; } })();
    console.log(`SUB: user=${r.userId ?? "-"} student=${r.studentId ?? "-"} role=${r.role ?? "-"} host=${host} at=${r.createdAt.toISOString()}`);
  }
  const vapid = await db.vapidKey.findMany({ select: { centerId: true, publicKey: true, privateKey: true } });
  for (const v of vapid) console.log("VAPID:", v.centerId, "pubLen=", v.publicKey.length, "privLen=", v.privateKey.length);
  const staffCount = await db.user.count({ where: { isActive: true } });
  console.log("ACTIVE-USERS:", staffCount);
  await db.$disconnect();
})().catch((e) => { console.error("ERR:", e.message); process.exit(1); });
