/**
 * اختبار انحدار: تغيير كلمة السر يبطل الجلسات القديمة (Password Reset Session Invalidation)
 * ------------------------------------------------------------
 * السياق: كان تغيير باسورد موظف (PATCH /api/staff) بينشئ hash جديد بس سيب
 * أي جلسات مفتوحة قديمة حيّة — توكن مسروق يفضل شغال حتى 7 أيام بعد الرست.
 * الإصلاح: PATCH الباسورد بيمسح جلسات الحساب الأخرى (جلسة اللي بيعمل التغيير محفوظة).
 *
 * الفحوص:
 *  1) جلسات الموظف القديمة (2 توكن) تموت بعد تغيير الباسورد.
 *  2) جلسة المدير اللي عمل التغيير تفضل شغالة.
 *  3) المدير يغيّر باسورده هو → جلسته الحالية محفوظة (مش بيتسجل خروج).
 *  4) العزل: مدير سنتر تاني مينفعش يغيّر باسورد موظف مش سنتره (404).
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/password-invalidation.mts
 * (بالترتيب بعد باقي الـspec tests — مش بالتوازي، بيتنافسوا على .next)
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let db: PrismaClient;
let srv: TestServer;
let passed = 0, failed = 0;
const failures: string[] = [];
let baseUrl = "";

function check(name: string, cond: boolean, extra = ""): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${extra ? " — " + extra : ""}`); console.log(`  ❌ ${name} ${extra}`); }
}

/** نفس مخطط auth.ts: scrypt:salt:hash (64 بايت) */
function scryptHash(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

async function api(path: string, token: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { "content-type": "application/json", cookie: `nokhba_session=${token}`, ...(init?.headers ?? {}) },
  });
}

async function sessionAlive(token: string): Promise<boolean> {
  const row = await db.authSession.findUnique({ where: { token } });
  return !!row;
}

async function main(): Promise<void> {
  console.log("━━━ تشغيل السيرفر الاختباري المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  const stamp = randomBytes(4).toString("hex");
  const centerA = await db.center.create({ data: { name: "سنتر جلسات A", slug: `psi-a-${stamp}` } });
  const centerB = await db.center.create({ data: { name: "سنتر جلسات B", slug: `psi-b-${stamp}` } });
  const mgrA = await db.user.create({ data: { username: `psi-mgr-a-${stamp}`, passwordHash: scryptHash("mgr-old-pass"), name: "مدير A", role: "MANAGER", centerId: centerA.id, isActive: true } });
  const mgrB = await db.user.create({ data: { username: `psi-mgr-b-${stamp}`, passwordHash: scryptHash("mgrb-pass"), name: "مدير B", role: "MANAGER", centerId: centerB.id, isActive: true } });
  const rec = await db.user.create({ data: { username: `psi-rec-${stamp}`, passwordHash: scryptHash("rec-old-pass"), name: "كاشير", role: "RECEPTIONIST", centerId: centerA.id, isActive: true, canAddStudents: true } });

  // جلسات مفتوحة: كاشير (توكنين قديمين) + مدير A + مدير B
  const recTok1 = randomBytes(32).toString("hex");
  const recTok2 = randomBytes(32).toString("hex");
  const mgrATok = randomBytes(32).toString("hex");
  const mgrBTok = randomBytes(32).toString("hex");
  const future = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  await db.authSession.createMany({ data: [
    { token: recTok1, userId: rec.id, expiresAt: future },
    { token: recTok2, userId: rec.id, expiresAt: future },
    { token: mgrATok, userId: mgrA.id, expiresAt: future },
    { token: mgrBTok, userId: mgrB.id, expiresAt: future },
  ] });

  console.log("━━━ 1) تغيير باسورد الكاشير من مدير سنتره يبطل جلساته القديمة ━━━");
  const res1 = await api("/api/staff", mgrATok, { method: "PATCH", body: JSON.stringify({ id: rec.id, password: "rec-new-pass-2026" }) });
  check("PATCH كلمة السر نجح", res1.status === 200, `status=${res1.status}`);
  check("التوكن القديم 1 اتمسح من الداتابيز", !(await sessionAlive(recTok1)));
  check("التوكن القديم 2 اتمسح من الداتابيز", !(await sessionAlive(recTok2)));
  const recOldApi = await api("/api/auth", recTok1);
  check("جلسة قديمة مرفوضة من الـAPI", recOldApi.status === 401 || (await recOldApi.json()).user === null, `status=${recOldApi.status}`);

  console.log("━━━ 2) جلسة المدير المنفّذ تفضل شغالة ━━━");
  check("جلسة مدير A محفوظة", await sessionAlive(mgrATok));
  const mgrApi = await api("/api/auth", mgrATok);
  check("مدير A لسه مسجل", mgrApi.status === 200 && (await mgrApi.json()).user?.id === mgrA.id);

  console.log("━━━ 3) المدير يغيّر باسورده هو → جلسته محفوظة ━━━");
  const res3 = await api("/api/staff", mgrATok, { method: "PATCH", body: JSON.stringify({ id: mgrA.id, password: "mgr-new-pass-2026" }) });
  check("تغيير الباسورد الذاتي نجح", res3.status === 200, `status=${res3.status}`);
  check("جلسة المدير نفسها محفوظة بعد تغيير باسورده", await sessionAlive(mgrATok));
  const login3 = await fetch(`${baseUrl}/api/auth`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: mgrA.username, password: "mgr-new-pass-2026" }) });
  check("الباسورد الجديد يشتغل بالدخول الفعلي", login3.status === 200, `status=${login3.status}`);

  console.log("━━━ 4) العزل: مدير سنتر تاني مينفعش ━━━");
  const res4 = await api("/api/staff", mgrBTok, { method: "PATCH", body: JSON.stringify({ id: rec.id, password: "hacked-pass" }) });
  check("مدير B اترفض 404", res4.status === 404, `status=${res4.status}`);
  check("جلسات الكاشير ماتأثرت بفشل الاختراق", !(await sessionAlive(recTok1)));

  console.log(`━━━ النتيجة: ${passed}/${passed + failed} ━━━`);
  if (failed > 0) { console.log("الفشل:", failures.join(" · ")); process.exitCode = 1; }
}

main()
  .catch((e) => { console.error("انفجر السكريبت:", e); process.exitCode = 1; })
  .finally(async () => { try { await db?.$disconnect(); } catch { /* ignore */ } await srv?.stop(); });
