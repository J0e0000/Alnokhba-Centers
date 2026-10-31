// اختبار محلي لمسح QR الطالب: كارت مطبوع بلينك بورتال + توافق الكروت القديمة
// بيشتغل على الداتابيز المحلية (db/custom.db) وبتتنضف بعدها
import { PrismaClient } from "@prisma/client";
import QRCode from "qrcode";

const db = new PrismaClient();
const BASE = process.env.TEST_BASE ?? "http://localhost:3100";

function fail(msg) { console.error("❌ FAIL:", msg); process.exitCode = 1; }
function pass(msg) { console.log("✅", msg); }

async function main() {
  // ====== تجهيز بيانات الاختبار ======
  const center = await db.center.create({
    data: { name: "سنتر اختبار QR", slug: "qr-test", status: "ACTIVE" },
  });
  const user = await db.user.create({
    data: { username: "qr-tester", passwordHash: "x", name: "مختبر", role: "MANAGER", centerId: center.id },
  });
  const session = await db.authSession.create({
    data: { token: "qr-test-session-token", userId: user.id, expiresAt: new Date(Date.now() + 3600_000) },
  });
  const student = await db.student.create({
    data: {
      centerId: center.id, code: "55555", qrToken: "abcdef0123456789abcdef0123456789abcdef0123456789",
      name: "طالب اختبار كامل", parentName: "والد الاختبار", parentPhone: "01000000001", status: "ACTIVE",
    },
  });
  const cookie = `nokhba_session=${session.token}`;
  const H = { "Content-Type": "application/json", cookie };

  // ====== 1) كارت الطالب: الـ QR بيشفّر لينك البورتال ======
  const cardRes = await fetch(`${BASE}/api/students/${student.id}/card`, { headers: { cookie } });
  const card = await cardRes.json();
  if (!cardRes.ok || !card.cards?.[0]?.qrDataUrl) {
    fail(`كارت الطالب: HTTP ${cardRes.status} ${JSON.stringify(card).slice(0, 200)}`);
  } else {
    const expected = await QRCode.toDataURL(`${BASE}/portal?qr=${student.qrToken}`, {
      margin: 1, width: 360, errorCorrectionLevel: "M",
      color: { dark: "#111827", light: "#FFFFFF" },
    });
    if (card.cards[0].qrDataUrl === expected) {
      pass("كارت الطالب: الـ QR بيشفّر لينك البورتال الكامل (/portal?qr=توكن)");
    } else {
      fail("كارت الطالب: الـ QR مش بيشفّر اللينك المتوقع");
    }
  }

  // ====== 2) السكانر الداخلي يفهم لينك البورتال (محاكاة كاميرا خارجية) ======
  const scanUrl = await fetch(`${BASE}/api/attendance/scan`, {
    method: "POST", headers: H,
    body: JSON.stringify({ query: `${BASE}/portal?qr=${student.qrToken}` }),
  });
  const scanUrlData = await scanUrl.json();
  if (scanUrlData.student?.id === student.id) {
    pass(`السكانر بيحل اللينك للطالب الصح (status=${scanUrlData.status})`);
  } else {
    fail(`السكانر مع اللينك: ${JSON.stringify(scanUrlData).slice(0, 220)}`);
  }

  // ====== 3) التوافق مع الكروت القديمة: التوكن الخام لسه شغال ======
  const scanRaw = await fetch(`${BASE}/api/attendance/scan`, {
    method: "POST", headers: H,
    body: JSON.stringify({ query: student.qrToken }),
  });
  const scanRawData = await scanRaw.json();
  if (scanRawData.student?.id === student.id) {
    pass("الكروت القديمة (توكن خام) لسه بتتحل عادي");
  } else {
    fail(`السكانر مع التوكن الخام: ${JSON.stringify(scanRawData).slice(0, 220)}`);
  }

  // ====== 4) كود 5 أرقام لسه شغال ======
  const scanCode = await fetch(`${BASE}/api/attendance/scan`, {
    method: "POST", headers: H,
    body: JSON.stringify({ query: "55555" }),
  });
  const scanCodeData = await scanCode.json();
  if (scanCodeData.student?.id === student.id) {
    pass("كود الطالب (5 أرقام) لسه شغال عادي");
  } else {
    fail(`السكانر مع الكود: ${JSON.stringify(scanCodeData).slice(0, 220)}`);
  }

  // ====== 5) sync (أوفلاين) يفهم اللينك برضه — استخراج التوكن من اللينك ======
  // من غير جلسة حصة — بنستخدم المسار الخطأ المتوقع (الطالب مش مسجل/الحصة مفقودة)
  // المهم: الرسالة تكون عن الحصة/المجموعة مش «مش شكل كود» = الاستخراج نجح
  const syncRes = await fetch(`${BASE}/api/attendance/sync`, {
    method: "POST", headers: H,
    body: JSON.stringify({ sessionId: "nonexistent", query: `${BASE}/portal?qr=${student.qrToken}`, idemKey: "qr-test-idem-1" }),
  });
  const syncData = await syncRes.json();
  const extractionOk = !String(syncData.error ?? "").includes("مش شكله كود طالب");
  if (extractionOk) {
    pass(`sync استخرج التوكن من اللينك (الرد: ${syncData.error ?? syncData.studentName ?? "OK"})`);
  } else {
    fail(`sync مع اللينك: ${JSON.stringify(syncData)}`);
  }

  // ====== 6) لينك غلط ما يكسرش حاجة ======
  const badRes = await fetch(`${BASE}/api/attendance/scan`, {
    method: "POST", headers: H,
    body: JSON.stringify({ query: "https://evil.example.com/portal?qr=short" }),
  });
  const badData = await badRes.json();
  if (badData.status === "RED") {
    pass("لينك غريب/توكن قصير بيرجع RED بأمان");
  } else {
    fail(`لينك غلط: ${JSON.stringify(badData).slice(0, 200)}`);
  }

  // ====== 7) QR جوه البورتال نفسه (طالب بيعرض كود حضوره) = لينك كامل ======
  const portalSession = await db.studentPortalSession.create({
    data: { token: "qr-test-portal-token", studentId: student.id, expiresAt: new Date(Date.now() + 3600_000) },
  });
  const portalRes = await fetch(`${BASE}/api/portal`, { headers: { cookie: "nokhba_portal=qr-test-portal-token" } });
  const portalData = await portalRes.json();
  if (!portalRes.ok || !portalData.student?.qrDataUrl) {
    fail(`بورتال GET: HTTP ${portalRes.status} ${JSON.stringify(portalData).slice(0, 200)}`);
  } else {
    const expectedPortal = await QRCode.toDataURL(`${BASE}/portal?qr=${student.qrToken}`, {
      margin: 1, width: 512, errorCorrectionLevel: "M",
      color: { dark: "#111827", light: "#FFFFFF" },
    });
    if (portalData.student.qrDataUrl === expectedPortal) {
      pass("QR البورتال (عرض كود الحضور) بيشفّر لينك البورتال الكامل");
    } else {
      fail("QR البورتال مش بيشفّر اللينك المتوقع");
    }
  }
  await db.studentPortalSession.delete({ where: { token: portalSession.token } }).catch(() => {});

  // ====== تنظيف ======
  await db.authSession.delete({ where: { token: session.token } }).catch(() => {});
  await db.student.delete({ where: { id: student.id } }).catch(() => {});
  await db.user.delete({ where: { id: user.id } }).catch(() => {});
  await db.center.delete({ where: { id: center.id } }).catch(() => {});
  console.log("TEST DB CLEANED");
}

main()
  .catch((e) => { console.error("TEST ERR:", e); process.exit(1); })
  .finally(() => db.$disconnect());
