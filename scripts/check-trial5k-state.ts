import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
async function main() {
  const c = await db.center.findFirst({ where: { slug: { startsWith: "trial5k-" } } });
  if (!c) { console.log("center NOT FOUND"); process.exit(1); }
  const groups = await db.group.findMany({ where: { centerId: c.id }, select: { sessionPrice: true, gradeId: true } });
  const grades = await db.grade.findMany({ where: { centerId: c.id }, select: { id: true, name: true } });
  const gname = new Map(grades.map((g) => [g.id, g.name]));
  console.log("center:", c.name, "|", c.slug);
  console.log("students:", await db.student.count({ where: { centerId: c.id } }));
  console.log("distinct stored prices (piastres):", [...new Set(groups.map((g) => g.sessionPrice))].sort((a, b) => a - b).join(","));
  console.log("as pounds:", [...new Set(groups.map((g) => g.sessionPrice / 100))].sort((a, b) => a - b).join(","));
  const dist: Record<string, number> = {};
  for (const g of groups) dist[gname.get(g.gradeId) || "?"] = (dist[gname.get(g.gradeId) || "?"] || 0) + 0;
  const students = await db.student.groupBy({ by: ["gradeId"], where: { centerId: c.id }, _count: { _all: true } });
  for (const s of students) console.log(" ", gname.get(s.gradeId), "→", s._count._all, "طالب");
  process.exit(0);
}
main().catch((e) => { console.error("ERR:", String(e).slice(0, 300)); process.exit(1); });
