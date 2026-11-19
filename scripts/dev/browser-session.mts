/**
 * سيرفر جلسة فحص المتصفح — standalone معزول ببيانات بذر حقيقية (SQLite مؤقتة).
 * الغرض: Part 9 — فحص UI بمتصفح حقيقي على حسابات اختبار، صفر لمس بيانات فعلية.
 * يطبع الرابط ويكتب /tmp/browser-session.env ويفضل حي لحد إشارة SIGTERM.
 * التشغيل: npm run build أولاً ثم npx tsx scripts/dev/browser-session.mts (خلفيًا)
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { startTestServer, type TestServer } from "../spec-tests/harness.mts";

let srv: TestServer | null = null;

function scryptHash(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

async function main(): Promise<void> {
  console.log("━━━ إقلاع سيرفر فحص المتصفح ━━━");
  srv = await startTestServer();
  const db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  const stamp = randomBytes(3).toString("hex");
  const center = await db.center.create({ data: { name: "سنتر فحص المتصفح", slug: `browser-${stamp}`, status: "ACTIVE" } });
  const mgr = await db.user.create({
    data: { username: `browse-admin-${stamp}`, passwordHash: scryptHash("BrowserTest2026!"), name: "مدير الفحص", role: "MANAGER", centerId: center.id, isActive: true, canAddStudents: true },
  });
  const grade = await db.grade.create({ data: { centerId: center.id, name: "تالتة إعدادي", order: 3 } });
  const subject = await db.subject.create({ data: { centerId: center.id, name: "رياضيات" } });
  const tch = await db.teacher.create({ data: { centerId: center.id, name: "أ. محمود" } });
  const group = await db.group.create({ data: { centerId: center.id, name: "م1", gradeId: grade.id, subjectId: subject.id, teacherId: tch.id, sessionPrice: 10000, teacherPercent: 50 } });
  for (const n of ["أحمد فتحي", "سلمى نبيل", "كريم عادل"]) {
    const st = await db.student.create({ data: { centerId: center.id, code: String(45000 + Math.floor(Math.random() * 999)), qrToken: `qr-${stamp}-${randomBytes(3).toString("hex")}`, name: n, status: "ACTIVE" } });
    await db.studentGroup.create({ data: { studentId: st.id, groupId: group.id } });
  }
  await db.$disconnect();

  writeFileSync("/tmp/browser-session.env", `BROWSER_URL=${srv.baseUrl}\nBROWSER_USER=browse-admin-${stamp}\nBROWSER_PASS=BrowserTest2026!\n`);
  console.log(`✓ جاهز: ${srv.baseUrl}  |  user=browse-admin-${stamp}  pass=BrowserTest2026!`);

  const shutdown = async () => { try { await srv?.stop(); } catch { /* ignore */ } process.exit(0); };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  await new Promise(() => { /* حي لحد الإشارة */ });
}

main().catch((e) => { console.error("انفجر:", e); process.exit(1); });
