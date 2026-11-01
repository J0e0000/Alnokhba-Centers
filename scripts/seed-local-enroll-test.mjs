// Local E2E seed: test center + verified domain + cashier/manager users
import { PrismaClient } from "@prisma/client";

const p = new PrismaClient();

const profile = {
  tagline: "سنتر تجربة — تعلم بثقة",
  intro: "ده سنتر تجربة محلي لاختبار فلو الحجز والتسجيل من الموقع.",
  phones: { main: ["01000000001"], whatsapp: "01000000001", landline: ["02000000000"], payments: ["01100000001"], online: [] },
  libraryHours: "المكتبة يومياً من 12 لـ 8",
  facebook: "https://facebook.com/test",
  stages: [
    { name: "أولى ثانوي", subjects: ["رياضيات", "فيزياء"], note: "" },
    { name: "تالتة إعدادي", subjects: ["رياضيات"], note: "" },
  ],
  teachers: [
    { subject: "رياضيات", names: ["مدرس تجربة رياضيات", "مدرس تاني رياضيات"] },
    { subject: "فيزياء", names: ["مدرس تجربة فيزياء"] },
  ],
  services: [{ icon: "book", title: "كتب ومذكرات", desc: "" }],
  groups: [],
  branches: [{ label: "فرع تجربة", address: "شارع التجربة", mapsUrl: "" }],
};

async function main() {
  // clean previous run
  await p.staffNotification.deleteMany({ where: { centerId: "ctest-local" } });
  await p.notification?.catch?.(() => {});
  await p.student.deleteMany({ where: { centerId: "ctest-local" } });
  await p.user.deleteMany({ where: { centerId: "ctest-local" } });
  await p.tenantDomain.deleteMany({ where: { domain: "tc-local.test" } });
  await p.center.deleteMany({ where: { id: "ctest-local" } });

  await p.center.create({
    data: {
      id: "ctest-local",
      name: "سنتر تجربة المحلي",
      slug: "tc-local",
      status: "ACTIVE",
      uiTheme: "purple",
      phone: "01000000001",
      whatsapp: "01000000001",
      profile: JSON.stringify(profile),
    },
  });

  await p.tenantDomain.create({
    data: { domain: "tc-local.test", verified: true, verifiedAt: new Date(), centerId: "ctest-local" },
  });

  // scrypt hash حقيقي لكلمة السر "test1234" — نفس صيغة hashPassword في lib/auth
  const { randomBytes, scryptSync } = await import("node:crypto");
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync("test1234", salt, 64).toString("hex");
  const passwordHash = `scrypt:${salt}:${hash}`;

  await p.user.createMany({
    data: [
      { id: "utest-mgr", centerId: "ctest-local", username: "mgr-local", passwordHash, name: "المدير", role: "MANAGER", isActive: true },
      { id: "utest-cash", centerId: "ctest-local", username: "cash-local", passwordHash, name: "الكاشير", role: "RECEPTIONIST", isActive: true },
    ],
  });

  console.log("seeded: center ctest-local + domain tc-local.test + 2 staff users");
}

main().then(() => p.$disconnect()).catch((e) => { console.error(e); process.exit(1); });
