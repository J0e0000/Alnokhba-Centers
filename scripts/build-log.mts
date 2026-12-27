/**
 * build-log — كتابة سطر تقدم/فشل من بناء Vercel في AuditLog
 * (التشخيص الوحيد المتاح: مفيش توكن Vercel للـlogs — لكن البناء بيوصل
 * للحاساب بـPUSH_URL فعلًا، وAuditLog بيقرأه أدمن المنصة من اللوحة).
 * الاستخدام: DATABASE_URL="$PUSH_URL" npx tsx scripts/build-log.mts "رسالة"
 */
import { PrismaClient } from "@prisma/client";

const msg = (process.argv[2] ?? "(empty)").slice(0, 380);
const db = new PrismaClient();
try {
  await db.auditLog.create({
    data: { userName: "vercel-build", action: msg, centerId: null },
  });
  await db.$disconnect();
} catch (e) {
  // التسجيل نفسه مايكسّرش البناء أبدًا
  await db.$disconnect();
  process.exit(0);
}
process.exit(0);
