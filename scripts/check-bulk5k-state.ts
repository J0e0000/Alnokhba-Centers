import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
async function main() {
  const c = await db.center.findFirst({ where: { slug: { startsWith: "bulk5k-" } } });
  console.log("center:", c ? `${c.name} / ${c.slug}` : "NOT FOUND");
  if (c) {
    console.log("students:", await db.student.count({ where: { centerId: c.id } }));
    console.log("user bulk5kmgr:", await db.user.count({ where: { centerId: c.id, username: "bulk5kmgr" } }));
    const g = await db.group.aggregate({ where: { centerId: c.id }, _count: true, _min: { sessionPrice: true }, _max: { sessionPrice: true } });
    console.log("groups:", g._count, "| price range (piastres):", g._min.sessionPrice, "→", g._max.sessionPrice);
  }
  process.exit(0);
}
main().catch((e) => { console.error("ERR:", String(e).slice(0, 300)); process.exit(1); });
