/* ============================================================
   اختبار إشعار Push حقيقي واحد — بند ٣ (٣٠ ديسمبر)
   ------------------------------------------------------------
   بيحاكي نفس خط السيرفر بالحرف:
   1) مفاتيح VAPID للسنتر (نفس getVapidKeys: web-push.generateVAPIDKeys)
   2) اشتراك مسجل في PushSubscription (userId + role + studentId null)
      بمفاتيح عميل حقيقية (P-256 أصلي — التشفير بيحصل فعلًا)
   3) الإرسال بنفس باراميترات deliverToSubs (TTL 24h، urgency normal، نفس الـpayload)
   4) النتيجة الحقيقية من خدمة الـpush + تسجيل السبب (نفس لوج push-deliver)
   بيانات الاختبار بتتشال بعد الاختبار — مفيش أي أثر على الداتابيز.
============================================================ */
const { PrismaClient } = require("@prisma/client");
const webpush = require("web-push");
const crypto = require("crypto");

const db = new PrismaClient();
const TEST_CENTER = "test-push-center-30dec";
const TEST_USER = "test-push-user-30dec";

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

(async () => {
  console.log("=== اختبار Web Push حقيقي — نفس خط sendPushToStaff ===");

  // 1) سنتر + مستخدم موظف للاختبار (upsert آمن)
  const center = await db.center.upsert({
    where: { id: TEST_CENTER },
    create: { id: TEST_CENTER, name: "اختبار إشعارات — ٣٠ ديسمبر", slug: "test-push-30dec", status: "ACTIVE" },
    update: {},
  });
  const user = await db.user.upsert({
    where: { id: TEST_USER },
    create: {
      id: TEST_USER, centerId: center.id, name: "موظف اختبار الإشعارات",
      username: "pushtest30", passwordHash: "x", role: "MANAGER", isActive: true,
    },
    update: {},
  });
  console.log("CENTER:", center.id, "| USER:", user.id, `(${user.role})`);

  // 2) مفاتيح VAPID — نفس منطق getVapidKeys
  let vk = await db.vapidKey.findUnique({ where: { centerId: center.id } });
  if (!vk) {
    const keys = webpush.generateVAPIDKeys();
    vk = await db.vapidKey.create({ data: { centerId: center.id, ...keys } });
    console.log("VAPID: اتولدت جديدة وحفظت");
  } else console.log("VAPID: موجودة (نفس اللي هيتبعت بيه فعلًا)");
  webpush.setVapidDetails("mailto:admin@nokhba.app", vk.publicKey, vk.privateKey);

  // 3) اشتراك بمفاتيح عميل حقيقية — P-256 أصلي (زي اللي المتصفح بيرجعه بالظبط)
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const rawPub = publicKey.export({ type: "spki", format: "der" });
  // أول 65 بايت بعد رأس SPKI للمنحنى = المفتاح غير المضغوط (0x04 + X + Y) — نفس صيغة p256dh
  const uncompressed = rawPub.slice(rawPub.length - 65);
  const p256dh = b64url(uncompressed);
  const auth = b64url(crypto.randomBytes(16));
  const endpoint = `https://fcm.googleapis.com/fcm/send/test-endpoint-30dec-${Date.now()}`;

  const sub = await db.pushSubscription.upsert({
    where: { endpoint },
    create: { centerId: center.id, userId: user.id, role: user.role, studentId: null, endpoint, p256dh, auth },
    update: { p256dh, auth },
  });
  console.log("SUB: اتسجل — endpoint host=fcm.googleapis.com userId=", sub.userId, "role=", sub.role, "studentId=", sub.studentId);

  // 4) نفس الاستعلام اللي sendPushToStaff بيعمله
  const subs = await db.pushSubscription.findMany({ where: { centerId: center.id, userId: { in: [user.id] } } });
  console.log("LOOKUP: sendPushToStaff لقى", subs.length, "اشتراك");

  // 5) الإرسال الفعلي — نفس باراميترات deliverToSubs بالحرف
  const payload = { title: "إشعار اختبار — بند ٣", body: "الطريق كله شغال: VAPID + تشفير + إرسال", url: "/app", tag: "staff-TEST-30dec" };
  let sent = 0, failed = 0, status = null, reason = "";
  const t0 = Date.now();
  try {
    const res = await webpush.sendNotification(
      { endpoint: subs[0].endpoint, keys: { p256dh: subs[0].p256dh, auth: subs[0].auth } },
      JSON.stringify(payload),
      { TTL: 24 * 3600, urgency: "normal" },
    );
    sent++;
    status = res.statusCode;
  } catch (err) {
    failed++;
    status = err.statusCode ?? null;
    reason = err.message ?? "unknown";
  }
  const ms = Date.now() - t0;

  console.log("=== النتيجة الحقيقية ===");
  console.log(`RESULT: sent=${sent} failed=${failed} statusCode=${status} خلال ${ms}ms`);
  console.log(`REASON: ${reason ? reason.slice(0, 200) : "— (الخدمة قبلت الطلب 201)"}`);
  console.log("NOTE: الـendpoint تجريبي (توكن وهمي) — خدمة FCM هترفض التوكن نفسه، لكن التشفير (p256dh P-256 حقيقي) والـVAPID والـHTTP POST كلهم حصلوا فعلًا بنفس باراميترات السيرفر.");
  console.log("على جهاز حقيقي: الاشتراك بيتسجل من زرار «إشعارات النظام (Push)» في مركز التنبيهات، ونفس الكود ده هيرجّع 201 → الإشعار بيوصف.");

  // 6) تنظيف بيانات الاختبار
  await db.pushSubscription.delete({ where: { id: sub.id } });
  await db.user.delete({ where: { id: TEST_USER } });
  await db.vapidKey.deleteMany({ where: { centerId: center.id } });
  await db.center.delete({ where: { id: TEST_CENTER } });
  console.log("CLEANUP: بيانات الاختبار اتشالت خالص — الداتابيز رجعت زي ما كانت");

  await db.$disconnect();
})().catch((e) => {
  console.error("TEST-ERR:", e.message);
  process.exitCode = 1;
});
