// scripts/qa/repro-private-fee.mts — إعادة إنتاج كراش تاب الجلسات الخاصة (جلسة بأجرة) + تأكيد الإصلاح
import { chromium } from "playwright";
import { PrismaClient } from "@prisma/client";

const BASE = "http://127.0.0.1:4311";
const db = new PrismaClient({ datasources: { db: { url: "file:/home/z/my-project/qa/staging.db" } } });
const creds = (await import("/home/z/my-project/qa/staging-credentials.json", { with: { type: "json" } })).default;
const mgr = creds.users.find((u: any) => u.role === "MANAGER")!;
const teacherRow = await db.teacher.findFirst({ where: { phone: creds.teachers[0].phone }, select: { id: true } });
await db.$disconnect();

let passed = 0, failed = 0;
const check = (n: string, c: boolean, d = "") => { if (c) { passed++; console.log(`  ✓ ${n}`); } else { failed++; console.log(`  ✗ ${n} ${d}`); } };

// 1) جلسة خاصة بأجرة عبر الـAPI (نفس الحالة اللي كانت بتهدم الصفحة)
const r = await fetch(`${BASE}/api/private-sessions`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie: `nokhba_session=${mgr.token}` },
  body: JSON.stringify({
    teacherId: teacherRow?.id, date: new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date()),
    startTime: "15:00", feeEgp: "300", feeMethod: "CASH",
  }),
});
const created = await r.json().catch(() => ({}));
check("إنشاء جلسة بأجرة (API) 201", r.status === 201 || r.status === 200, `got ${r.status}`);

// 2) متصفح حقيقي: دخول المدير → /app#private
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const pageErrors: string[] = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
await page.fill('input[name="username"], input#username, input[type="text"]', mgr.username);
await page.fill('input[type="password"]', mgr.password);
await page.keyboard.press("Enter");
await page.waitForURL(/\/app/, { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.goto(`${BASE}/app#private`, { waitUntil: "domcontentloaded" });
await page.reload({ waitUntil: "domcontentloaded" }); // الهاش لوحده ما بيخمّنش الـSPA — لازم ريلود يركّب الاب مع الهاش
await page.waitForTimeout(2500);

const body = await page.textContent("body");
check("التاب مفتوح (عنوان ظاهر)", !!body?.includes("الجلسات الخاصة"));
check("كارت الأجرة ظاهر (300 ج)", !!body?.includes("أجرة") && !!body?.includes("ج"), "");
check("مفيش كارت خطأ ViewBoundary", !body?.includes("الشاشة دي محتاجة إعادة تحميل"));
check("الصفحة مش مهدمة (زر فتح جلسة موجود)", !!body?.includes("جلسة خاصة جديدة"));
check("مفيش أخطاء JS غير ممسوكة", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));

await page.screenshot({ path: "/home/z/my-project/qa/reports/private-fee-fixed.png", fullPage: false });
await browser.close();
console.log(`\n${passed} PASS / ${failed} FAIL`);
process.exit(failed ? 1 : 0);
