/**
 * اختبارات واتساب الضغطة الواحدة (قرار المالك 27/12: أسرع طريق يدوي)
 * ------------------------------------------------------------
 * على سيرفر standalone معزول (SQLite مؤقتة — صفر لمس لأي داتا حقيقية):
 *  1) quick-send: فتح + تسجيل SENT في نفس النبضة + waUrl جاهزة
 *  2) quick-send تانية على نفس الرسالة → 400 (متسجلة مرسلة بالفعل)
 *  3) التراجع: retry-item بيرجّعها QUEUED وبيمسح صلة الإرسال
 *  4) quick-send تاني بعد التراجع → SENT
 *  5) GET: lastSent بيظهر للشريط، والcurrent بيتقدم للرسالة اللي بعدها
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/whatsapp-quick-send.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let db: PrismaClient;
let srv: TestServer;
let baseUrl = "";
const stamp = randomBytes(3).toString("hex");
let mgrToken = "";

function check(name: string, cond: boolean, extra = ""): void {
  console.log(`  ${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
  if (!cond) process.exitCode = 1;
}

async function call(path: string, method: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: `nokhba_session=${mgrToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function main() {
  console.log("\n━━━ سيرفر الاختبار المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  const center = await db.center.create({ data: { name: "سنتر الطابور", slug: `wa-${stamp}` } });
  const mgr = await db.user.create({
    data: { username: `wa-mgr-${stamp}`, passwordHash: "x", name: "مدير", role: "MANAGER", centerId: center.id, isActive: true },
  });
  mgrToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: mgrToken, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });

  const batchId = `wa-batch-${stamp}`;
  const mkItem = (n: string) =>
    db.messageQueueItem.create({
      data: {
        centerId: center.id,
        batchId,
        batchLabel: "اختبار الضغطة الواحدة",
        recipientPhone: "01012345678",
        recipientName: n,
        templateKey: "campaign",
        messageText: `رسالة اختبار لـ${n}`,
        dedupeKey: `${center.id}:${n}:${stamp}`,
        createdBy: mgr.id,
      },
      select: { id: true, recipientName: true },
    });
  const i1 = await mkItem("ولي أمر ١");
  const i2 = await mkItem("ولي أمر ٢");

  console.log("\n━━━ 1) الضغطة الواحدة: quick-send ━━━");
  const r1 = await call("/api/queue", "PATCH", { action: "quick-send", itemId: i1.id });
  check("quick-send نجح وبيرجع wa.me جاهزة", r1.status === 200 && r1.json?.ok === true && typeof r1.json?.waUrl === "string" && r1.json.waUrl.includes("wa.me"), String(r1.json?.waUrl).slice(0, 40));
  const after1 = await db.messageQueueItem.findUnique({ where: { id: i1.id }, select: { status: true, sentAt: true, attempts: true } });
  check("الحالة SENT بـsentAt وattempts زادت", after1?.status === "SENT" && !!after1.sentAt && (after1.attempts ?? 0) >= 1);
  check("التدقيق اتسجل (QUEUE_SENT)", (await db.auditLog.count({ where: { centerId: center.id, entity: "MESSAGE_QUEUE" } })) >= 1);

  console.log("\n━━━ 2) إعادة الضغطة على نفس الرسالة مرفوضة ━━━");
  const r2 = await call("/api/queue", "PATCH", { action: "quick-send", itemId: i1.id });
  check("quick-send تانية على SENT → 400", r2.status === 400, `got ${r2.status}`);

  console.log("\n━━━ 3) التراجع: الرقم طلع غلط ━━━");
  const r3 = await call("/api/queue", "PATCH", { action: "retry-item", itemId: i1.id });
  const after3 = await db.messageQueueItem.findUnique({ where: { id: i1.id }, select: { status: true, sentAt: true } });
  check("retry-item بيرجّع SENT → QUEUED", r3.status === 200 && after3?.status === "QUEUED");
  check("صلة الإرسال اتمسحت (sentAt: null)", after3?.sentAt === null);

  console.log("\n━━━ 4) إرسال تاني بعد التراجع ━━━");
  const r4 = await call("/api/queue", "PATCH", { action: "quick-send", itemId: i1.id });
  const after4 = await db.messageQueueItem.findUnique({ where: { id: i1.id }, select: { status: true } });
  check("quick-send بعد التراجع بيرجع SENT", r4.status === 200 && after4?.status === "SENT");

  console.log("\n━━━ 5) GET: lastSent + تقدّم الحالية ━━━");
  const g1 = await call("/api/queue", "GET");
  check("lastSent = آخر رسالة اتبعتت", g1.json?.lastSent?.id === i1.id, g1.json?.lastSent?.recipientName);
  check("الرسالة الحالية اتقدمت لللي بعدها", g1.json?.current?.id === i2.id, g1.json?.current?.recipientName);

  console.log("\n━━━ 6) عزل السنتر: سنتر تاني مايشوفش الطابور ━━━");
  const other = await db.center.create({ data: { name: "سنتر تاني", slug: `wa2-${stamp}` } });
  const om = await db.user.create({ data: { username: `wa2-mgr-${stamp}`, passwordHash: "x", name: "مدير ٢", role: "MANAGER", centerId: other.id, isActive: true } });
  const oToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: oToken, userId: om.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const res2 = await fetch(`${baseUrl}/api/queue`, { method: "PATCH", headers: { "content-type": "application/json", cookie: `nokhba_session=${oToken}` }, body: JSON.stringify({ action: "quick-send", itemId: i2.id }) });
  check("مدير سنتر تاني مايقدرش يضغط إرسال لرسالة سنتر تاني → 404", res2.status === 404, `got ${res2.status}`);

  await db.$disconnect();
  await srv.stop();
  const label = process.exitCode ? "فشل ✗" : "كله PASS ✓";
  console.log(`\n━━━ النتيجة: ${label} ━━━`);
  process.exit(process.exitCode ?? 0);
}

main().catch((e) => { console.error("✗ الاختبار وقع:", e); process.exit(1); });
