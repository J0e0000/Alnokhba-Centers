/**
 * سيرفر تجريبي محلي للقطات شاشة التحصيل الفوري — بيانات بذر معزولة على SQLite مؤقتة
 * (صفر لمس لبيانات الإنتاج). بيوقف السيرفر شغال لحد ما بتقتل العملية.
 * التشغيل: npx tsx scripts/spec-tests/instant-pay-demo.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

const db = new PrismaClient();
let srv: TestServer | null = null;

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

async function main(): Promise<void> {
  srv = await startTestServer();
  const d = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  const center = await d.center.create({ data: { name: "مركز النخبة التجريبي", slug: `demo-${Date.now()}` } });
  const mgr = await d.user.create({
    data: {
      username: "demo_mgr", passwordHash: hashPassword("demo1234"), name: "مدير التجربة",
      role: "MANAGER", centerId: center.id, isActive: true, canAddStudents: true,
    },
  });
  await d.authSession.create({ data: { token: randomBytes(32).toString("hex"), userId: mgr.id, expiresAt: new Date(Date.now() + 6 * 3600_000) } });

  const grade = await d.grade.create({ data: { centerId: center.id, name: "تالتة إعدادي", order: 3 } });
  const subject = await d.subject.create({ data: { centerId: center.id, name: "رياضيات" } });
  const teacher = await d.teacher.create({ data: { centerId: center.id, name: "أ. محمود" } });
  const group = await d.group.create({ data: { centerId: center.id, name: "م1", gradeId: grade.id, subjectId: subject.id, teacherId: teacher.id, sessionPrice: 6500, teacherPercent: 50 } });

  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const [h, m] = f.format(new Date()).split(":").map(Number);
  const now = h * 60 + m;
  const hhmm = (x: number) => `${String(Math.floor(((x % 1440) + 1440) % 1440) / 60).padStart(2, "0")}:${String(((x % 1440) + 1440) % 1440 % 60).padStart(2, "0")}`;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  await d.scheduleSlot.create({
    data: { centerId: center.id, dayOfWeek: new Date(`${today}T12:00:00Z`).getUTCDay(), startTime: hhmm(now + 60), endTime: hhmm(now + 150), groupId: group.id },
  });

  const mk = async (name: string, code: string, walletPi = 0) => {
    const st = await d.student.create({
      data: { centerId: center.id, code, qrToken: `qr-${code}-${randomBytes(3).toString("hex")}`, name },
    });
    await d.studentGroup.create({ data: { studentId: st.id, groupId: group.id } });
    if (walletPi > 0) {
      await d.studentTransaction.create({
        data: { centerId: center.id, studentId: st.id, type: "PAYMENT", amount: walletPi, method: "CASH", reason: "إيداع محفظة (تجربة)", createdBy: mgr.id },
      });
    }
    return st;
  };
  await mk("أحمد السيد", "55101", 20000); // محفظة 200 ج
  await mk("سلمى عادل", "55102", 4000);   // محفظة 40 ج
  await mk("زياد فتحي", "55103");         // محفظة صفر
  await mk("مريم حسن", "55104");          // للطابور

  // نوافذ حضور واسعة + اختصارات التحصيل الفوري
  await d.centerCapability.create({
    data: { centerId: center.id, key: "rec_auto_detect", enabled: true, config: JSON.stringify({ earlyMin: 240, lateMin: 1439, upcomingVisible: true }) },
  });
  await d.centerCapability.create({
    data: { centerId: center.id, key: "rec_instant_pay", enabled: true, config: JSON.stringify({ shortcutsEnabled: true, shortcuts: [65, 100, 50, 200] }) },
  });

  console.log(`\nDEMO_READY baseUrl=${srv.baseUrl}`);
  console.log(`LOGIN: demo_mgr / demo1234`);
  console.log(`CODES: 55101 (محفظة 200) · 55102 (محفظة 40) · 55103 (بدون) · 55104`);
  // نسيب العملية حية — الإيقاف بـSIGTERM من بره
  setInterval(() => {}, 60_000);
}

main().catch(async (e) => {
  console.error("💥", e);
  process.exitCode = 1;
  try { await db.$disconnect(); } catch { /* ماشي */ }
  process.exit(1);
});
