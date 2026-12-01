/**
 * اختبارات الأمان المعتمدة (موافقة المالك 2026-12-01) — سيرفر standalone معزول على SQLite
 * مؤقتة (صفر لمس لبيانات حقيقية). بندير السيرفر بنفسنا عشان الحد الأصلاً يكون مفعّل.
 * ملاحظة تصميمية متحقق عليها هنا: حد الكود (6/10 دقائق) بيشتغل قبل عتبة القفل (20/ساعة)
 * فالمحاولات السريعة بتترد 429 برسالة عامة، والقفل بيتبني على فشل متجمع — والاتنين
 * برسالة/سلوك مفيش فيهم أي كشف لوجود الكود.
 *  1) qr-login: نشط → 200 · مؤرشف → 401 برسالة «مؤرشف» واضحة
 *  2) قفل الطالب: العتبة 20 بتجمّد 15 دقيقة (failed=19+1) — والصحيح بعد التجميد
 *     بيرد بنفس رسالة الفشل العادية بالظبط
 *  3) الحد الدائم: 12 مسموح لكل IP → الثالثة عشرة 429 (العدّاد في الجدول)
 *  4) قفل المدرس بنفس المنطق
 *  5) fallback: مسح الجدول → الحد من الذاكرة عبر HTTP حقيقي — مفيش كراش ولا 500
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/security-throttle.mts
 */
import { PrismaClient } from "@prisma/client";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";

let db: PrismaClient;
let passed = 0, failed = 0;
const failures: string[] = [];
let baseUrl = "";
let serverChild: ChildProcess | null = null;
let work = "";

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

const tk = (c: string) => (c + "0".repeat(64)).slice(0, 48);
const STUDENT_FAIL_MSG = "الكود أو رقم الموبايل مش متطابقين — تأكد منهم وجرب تاني.";
const TEACHER_FAIL_MSG = "الموبايل أو الكود مش متطابقين — تأكد منهم وجرب تاني.";

async function call(path: string, opts: { method?: string; body?: unknown; ip?: string } = {}): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers: { "content-type": "application/json", "x-forwarded-for": opts.ip ?? "9.9.9.1" },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const a = s.address(); s.close(() => resolve(a && typeof a !== "string" ? a.port : 39999)); });
    s.on("error", reject);
  });
}

async function waitReady(): Promise<void> {
  for (let i = 0; i < 90; i++) {
    const r = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) }).catch(() => null);
    if (r && r.status < 500) return;
    await new Promise((x) => setTimeout(x, 1000));
  }
  throw new Error("السيرفر الاختباري ماقامش خلال المهلة");
}

async function stopServer(): Promise<void> {
  if (!serverChild) return;
  serverChild.kill("SIGTERM");
  await new Promise<void>((res) => {
    const t = setTimeout(() => { try { serverChild?.kill("SIGKILL"); } catch {} res(); }, 3000);
    serverChild!.on("exit", () => { clearTimeout(t); res(); });
  });
  try { rmSync(work, { recursive: true, force: true }); } catch { /* temp */ }
}

async function main(): Promise<void> {
  work = mkdtempSync(path.join(tmpdir(), "nokhba-sec-"));
  const dbUrl = `file:${path.join(work, "test.db")}`;
  const push = spawn("npx", ["prisma", "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, cwd: process.cwd(), stdio: "pipe" });
  const pushCode = await new Promise<number>((r) => push.on("exit", r));
  if (pushCode !== 0) throw new Error("prisma db push فشل على القاعدة المؤقتة");

  db = new PrismaClient({ datasources: { db: { url: dbUrl } } });

  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverChild = spawn("node", [path.join(process.cwd(), ".next", "standalone", "server.js")], {
    env: { ...process.env, DATABASE_URL: dbUrl, PORT: String(port), HOSTNAME: "127.0.0.1" },
    cwd: process.cwd(), stdio: "pipe",
  });
  serverChild.stderr?.on("data", (d: Buffer) => { if (process.env.TEST_VERBOSE) process.stderr.write(d); });
  await waitReady();
  console.log(`== سيرفر اختبار: ${baseUrl} ==`);

  const center = await db.center.create({ data: { name: "SEC سنتر اختبار", slug: `sec-${Date.now()}`, status: "ACTIVE" } });
  await db.student.create({ data: { centerId: center.id, code: "11111", name: "طالب نشط", phone: "01000000003", qrToken: tk("a"), status: "ACTIVE" } });
  await db.student.create({ data: { centerId: center.id, code: "99999", name: "طالب مؤرشف", phone: "01000000002", qrToken: tk("b"), status: "ARCHIVED" } });
  await db.teacher.create({ data: { centerId: center.id, name: "أ/ مدرس اختبار", phone: "01000000009", loginCode: "4321", isActive: true } });

  console.log("== 1) qr-login: نشط 200 · مؤرشف برسالة واضحة (العيب b) ==");
  let r = await call("/api/portal", { method: "POST", ip: "9.9.1.1", body: { action: "qr-login", token: tk("a") } });
  check("qr-login طالب نشط → 200", r.status === 200, `got ${r.status} ${JSON.stringify(r.json).slice(0, 90)}`);
  r = await call("/api/portal", { method: "POST", ip: "9.9.1.2", body: { action: "qr-login", token: tk("b") } });
  check("qr-login مؤرشف → 401", r.status === 401, `got ${r.status}`);
  check("الرسالة فيها «مؤرشف»", typeof r.json?.error === "string" && r.json.error.includes("مؤرشف"), JSON.stringify(r.json).slice(0, 110));

  console.log("== 2) قفل الطالب: العتبة 20 → تجميد 15 دقيقة ==");
  for (let i = 0; i < 6; i++) {
    r = await call("/api/portal", { method: "POST", ip: `9.9.2.${i}`, body: { action: "login", code: "11111", phone: "01999999999" } });
    if (r.status !== 401) break;
  }
  let lockRow = await db.loginThrottle.findUnique({ where: { key: "portal-lock:11111" } });
  check("الفشل بيتسجل في جدول القفل (failed>=6)", !!lockRow && lockRow.failed >= 6, JSON.stringify(lockRow));
  // نوصّل للعتبة بالظبط: 19 فشل مسجل + محاولة فاشلة واحدة = 20 → تجميد
  // (بصفر عدّاد حد الكود الأول عشان الـ429 ميعترضش قبل القفل)
  await db.loginThrottle.update({ where: { key: "portal-login-code:11111" }, data: { failed: 0, windowStart: new Date() } });
  await db.loginThrottle.update({ where: { key: "portal-lock:11111" }, data: { failed: 19, frozenUntil: null } });
  r = await call("/api/portal", { method: "POST", ip: "9.9.2.50", body: { action: "login", code: "11111", phone: "01999999999" } });
  check("الفشل رقم 20 → 401", r.status === 401, `got ${r.status}`);
  lockRow = await db.loginThrottle.findUnique({ where: { key: "portal-lock:11111" } });
  check("فشل 20 → التجميد اتفعل 15 دقيقة", !!lockRow?.frozenUntil && lockRow.frozenUntil.getTime() > Date.now() + 14 * 60_000, JSON.stringify(lockRow));
  r = await call("/api/portal", { method: "POST", ip: "9.9.2.51", body: { action: "login", code: "11111", phone: "01000000003" } });
  check("المتجمّد يرفض حتى بالبيانات الصح → 401", r.status === 401, `got ${r.status}`);
  check("نفس رسالة الفشل العادية (مفيش كاشف وجود)", r.json?.error === STUDENT_FAIL_MSG, JSON.stringify(r.json).slice(0, 120));

  console.log("== 3) الحد الدائم على الـIP (12 مسموح → 13 = 429) ==");
  for (let i = 0; i < 12; i++) {
    r = await call("/api/portal", { method: "POST", ip: "9.9.3.1", body: { action: "login", code: String(70000 + i), phone: "01000000000" } });
  }
  check("الـ12 كلهم 401", r.status === 401, `got ${r.status}`);
  r = await call("/api/portal", { method: "POST", ip: "9.9.3.1", body: { action: "login", code: "77777", phone: "01000000000" } });
  check("رقم 13 → 429 من العدّاد الدائم", r.status === 429, `got ${r.status}`);
  const ipRow = await db.loginThrottle.findUnique({ where: { key: "portal-login:9.9.3.1" } });
  // الرفض (429) بيحصل قبل الزيادة — فالعدّاد السليم واقف عند 12 بالظبط
  check("عدّاد الـIP في الجدول (failed=12 + رفض 429)", !!ipRow && ipRow.failed === 12, JSON.stringify(ipRow));

  console.log("== 4) قفل المدرس بنفس المنطق ==");
  for (let i = 0; i < 6; i++) {
    r = await call("/api/teacher-portal", { method: "POST", ip: `9.9.4.${i}`, body: { action: "login", phone: "01999999999", code: "4321" } });
    if (r.status !== 401) break;
  }
  await db.loginThrottle.update({ where: { key: "teacher-login-code:4321" }, data: { failed: 0, windowStart: new Date() } });
  await db.loginThrottle.update({ where: { key: "teacher-lock:4321" }, data: { failed: 19, frozenUntil: null } });
  r = await call("/api/teacher-portal", { method: "POST", ip: "9.9.4.50", body: { action: "login", phone: "01999999999", code: "4321" } });
  check("فشل المدرس رقم 20 → 401", r.status === 401, `got ${r.status}`);
  const tRow = await db.loginThrottle.findUnique({ where: { key: "teacher-lock:4321" } });
  check("قفل المدرس اتفعل 15 دقيقة", !!tRow?.frozenUntil && tRow.frozenUntil.getTime() > Date.now() + 14 * 60_000, JSON.stringify(tRow));
  r = await call("/api/teacher-portal", { method: "POST", ip: "9.9.4.51", body: { action: "login", phone: "01000000009", code: "4321" } });
  check("المتجمّد يرفض بالبيانات الصح → 401", r.status === 401, `got ${r.status}`);
  check("نفس رسالة فشل المدرس العادية", r.json?.error === TEACHER_FAIL_MSG, JSON.stringify(r.json).slice(0, 120));
  const tStill = await db.teacher.findFirst({ where: { loginCode: "4321" } });
  check("سجل المدرس سليم (القفل ما لمسوش)", !!tStill && tStill.isActive, "");

  console.log("== 5) fallback: مسح الجدول → ذاكرة عبر HTTP — مفيش كراش ولا 500 ==");
  await db.$executeRawUnsafe(`DROP TABLE LoginThrottle`);
  for (let i = 0; i < 12; i++) {
    r = await call("/api/portal", { method: "POST", ip: "9.9.5.1", body: { action: "login", code: String(80000 + i), phone: "01000000000" } });
  }
  check("بعد سقوط الجدول: الـ12 لسه شغالين 401", r.status === 401, `got ${r.status}`);
  r = await call("/api/portal", { method: "POST", ip: "9.9.5.1", body: { action: "login", code: "88888", phone: "01000000000" } });
  check("رقم 13 → 429 من الذاكرة (fallback)", r.status === 429, `got ${r.status}`);
  r = await call("/api/portal", { method: "POST", ip: "9.9.5.2", body: { action: "qr-login", token: tk("a") } });
  check("qr-login شغال بعد سقوط الجدول (مفيش 500)", r.status === 200, `got ${r.status}`);

  console.log(`\n== الملخص: ${passed} PASS · ${failed} FAIL ==`);
  if (failures.length) console.log(failures.map((f) => " - " + f).join("\n"));
  await db.$disconnect();
  await stopServer();
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => { console.error(e); try { await db?.$disconnect(); await stopServer(); } catch {} process.exit(1); });
