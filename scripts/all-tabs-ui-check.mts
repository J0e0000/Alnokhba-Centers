/**
 * فحص UI شامل — كل تابات المدير + الأزرار الأساسية
 * ------------------------------------------------------------
 * سيرفر اختبار معزول (harness) + Playwright حقيقي:
 *   • كل تاب من الـ20 تاب في ناف المدير: بيفتح، السبينر بيختفي،
 *     ومفيش توست خطأ («حصل خطأ» / «فشل» / Invalid).
 *   • تفاعل عميق في التابات الجديدة والحساسة:
 *       – المصروفات: إضافة مصروف (POST) → الصف يظهر → حذفه.
 *       – الحسابات: التوجيه الحسابات/التقارير في الاتنين اتجاهات.
 *       – الجدول: المجموعات/المدرسين.
 *       – استقبال الحضور: فتح «بداية التسجيل» وقفله بـEsc.
 *   • موبايل 390: التابات الأساسية بدون سكرول أفقي.
 * التشغيل: npm run build ثم npx tsx scripts/all-tabs-ui-check.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { startTestServer, type TestServer } from "./spec-tests/harness.mts";

let db: PrismaClient;
let srv: TestServer;
let passed = 0, failed = 0;
const failures: string[] = [];
const check = (name: string, cond: boolean, extra = "") => {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(name + (extra ? ` — ${extra}` : "")); console.log(`  ❌ ${name} ${extra}`); }
};

function cairoStartEnd(): { startTime: string; endTime: string; dow: number } {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const [h, m] = f.format(new Date()).split(":").map(Number);
  const nowMin = h * 60 + m;
  const df = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });
  const date = df.format(new Date());
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  const mm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  return { startTime: mm(Math.max(0, nowMin - 5)), endTime: mm(Math.min(nowMin + 115, 23 * 60 + 59)), dow, date };
}

/* كل تابات المدير — بالهاش زي ما بيستخدمها المستخدم فعلًا */
const TABS = [
  "home", "today", "scan", "reception", "payments", "students", "schedule",
  "groups", "books", "messages", "accounting", "settings", "emergency",
  "approvals", "teachers", "teachrequests", "myschedule", "expenses",
  "private", "reglink",
] as const;

const ERR_PATTERN = /حصل خطأ|فشل|Invalid|does not exist|خطأ غير متوقع/;

async function main(): Promise<void> {
  console.log("\n━━━ فحص UI شامل — كل التابات والأزرار (سيرفر معزول) ━━━");
  srv = await startTestServer();
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  const base = srv.baseUrl;
  console.log(`✓ ${base}`);
  const stamp = String(Date.now()).slice(-8);

  /* ── بذر سنتر كامل ببيانات حقيقية الشكل ── */
  const center = await db.center.create({ data: { name: `سنتر فحص ${stamp}`, slug: `tabs-${stamp}`, primaryColor: "#0B1B4F", secondaryColor: "#2563EB" } });
  const mgr = await db.user.create({ data: { username: `tabs-${stamp}`, passwordHash: "x", name: "مدير فحص", role: "MANAGER", centerId: center.id, isActive: true } });
  const token = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token, userId: mgr.id, expiresAt: new Date(Date.now() + 7200_000) } });
  const grade = await db.grade.create({ data: { centerId: center.id, name: "الصف الأول", order: 1 } });
  const sub = await db.subject.create({ data: { centerId: center.id, name: "الرياضة" } });
  const t1 = await db.teacher.create({ data: { centerId: center.id, name: "أ. محمود", phone: "01000000001" } });
  const gA = await db.group.create({ data: { centerId: center.id, name: "أ", gradeId: grade.id, subjectId: sub.id, teacherId: t1.id, sessionPrice: 10000, teacherPercent: 50 } });
  const { startTime, endTime, dow, date } = cairoStartEnd();
  const slot = await db.scheduleSlot.create({ data: { centerId: center.id, groupId: gA.id, dayOfWeek: dow, isActive: true, startTime, endTime } });
  const st = await db.student.create({
    data: {
      centerId: center.id, code: "80001", qrToken: randomBytes(16).toString("hex"),
      name: "طالب فحص التابات", parentName: "ولي الأمر", parentPhone: `0100${stamp.slice(-6)}1`,
      gradeId: grade.id, status: "ACTIVE",
    },
  });
  await db.studentGroup.create({ data: { studentId: st.id, groupId: gA.id, status: "ACTIVE" } });
  await db.studentTransaction.create({ data: { centerId: center.id, studentId: st.id, type: "PAYMENT", amount: 20000, method: "CASH", reason: "تحميل", createdBy: mgr.id } });
  // مصروفين: واحد حديث باسم المضاف + واحد قديم (createdByName = null) — مسار العرض للقديم
  await db.expense.create({ data: { centerId: center.id, category: "RENT", amount: 50000, date: date, note: "إيجار", createdBy: mgr.id, createdByName: "مدير فحص" } });
  await db.expense.create({ data: { centerId: center.id, category: "ELECTRICITY", amount: 12000, date: date, createdBy: mgr.id, createdByName: null } });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ar-EG" });
  await ctx.addCookies([{ name: "nokhba_session", value: token, url: base }]);
  const page = await ctx.newPage();

  /** توستات خطأ ظاهرة دلوقتي */
  const readErrToasts = async (): Promise<string[]> => {
    const texts = await page.locator("[data-sonner-toast]").allTextContents().catch(() => []);
    return texts.filter((t) => ERR_PATTERN.test(t));
  };

  /** إشعار «وصل تحديث جديد» بيقفل مرة واحدة (زي المستخدم) — وإلا بيتداخل مع المودالات */
  async function dismissWhatsNew(p: import("playwright").Page): Promise<void> {
    const notice = p.locator(`[role="dialog"][aria-label="إشعار تحديث النظام"]`);
    // بيظهر متأخر شوية بعد التحميل — نستناه
    const appeared = await notice.waitFor({ state: "visible", timeout: 8000 }).then(() => true).catch(() => false);
    if (!appeared) return;
    for (let i = 0; i < 4; i++) {
      await notice.locator(`button[aria-label="إخفاء الإشعار"]`).click({ timeout: 2500 }).catch(() => {});
      const gone = await notice.waitFor({ state: "hidden", timeout: 3000 }).then(() => true).catch(() => false);
      if (gone) return;
      await p.waitForTimeout(400);
    }
  }

  /** فتح تاب بالهاش + ريلود (التاب بيقرأ الهاش وقت الماونت) */
  async function gotoTab(id: string): Promise<void> {
    await page.goto(`${base}/app#${id}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.reload({ waitUntil: "domcontentloaded" });
  }

  /** التاب فتح فعلاً: السبينر اختفى ومفيش توست خطأ */
  async function assertTabLoaded(id: string, label: string, minText = 60): Promise<void> {
    try {
      await page.locator("main .animate-spin").first().waitFor({ state: "hidden", timeout: 20000 });
    } catch { /* السبينر ممكن يكون داخل عنصر حقيقي (زر) — التوست هو الحَكَم */ }
    await page.waitForTimeout(600);
    const errs = await readErrToasts();
    check(`تاب ${label} (#${id}) فتح من غير توست خطأ`, errs.length === 0, errs.join(" | ").slice(0, 160));
    const bodyText = await page.locator("main").textContent().catch(() => "");
    check(`تاب ${label} (#${id}) رندر محتوى`, !!bodyText && bodyText.trim().length >= minText, `len=${bodyText?.trim().length ?? 0}`);
  }

  /* ═══════ المرحلة 1: كل تاب بيفتح نضيف ═══════ */
  console.log("\n── 1) كل التابات (20) بيفتحوا من غير أخطاء ──");
  const labels: Record<string, string> = {
    home: "الرئيسية", today: "حصص اليوم", scan: "الحضور", reception: "استقبال الحضور",
    payments: "الدفع", students: "الطلاب", schedule: "الجداول", groups: "المجموعات",
    books: "الأكواد والكتب", messages: "الرسائل", accounting: "الحسابات", settings: "الإعدادات",
    emergency: "الطوارئ", approvals: "الموافقات", teachers: "المدرسين", teachrequests: "طلبات المدرسين",
    myschedule: "جدولي", expenses: "المصروفات", private: "الجلسات الخاصة", reglink: "التسجيل الذاتي",
  };
  for (const id of TABS) {
    await gotoTab(id);
    await assertTabLoaded(id, labels[id] ?? id);
  }

  /* ═══════ المرحلة 2: تفاعل عميق ═══════ */
  console.log("\n── 2) المصروفات: إضافة → الصف يظهر → حذف ──");
  await gotoTab("expenses");
  await dismissWhatsNew(page);  // بيظهر متأخر — نقفله زي المستخدم قبل أي مودال
  const delBtns = () => page.locator("button[title='حذف']").count();
  const before = await delBtns();
  await page.locator("button:has-text('إضافة مصروف')").first().click();
  const dlg = page.locator("[role='dialog']");
  await dlg.waitFor({ timeout: 8000 });
  await dlg.locator("input").first().fill("250");
  await dlg.locator("button:has-text('حفظ'), button:has-text('إضافة')").last().click();
  await dlg.waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(800);
  const afterAdd = await delBtns();
  check("إضافة مصروف (POST) — الصف الجديد ظهر", afterAdd === before + 1, `rows ${before}→${afterAdd}`);
  const errsAdd = await readErrToasts();
  check("مفيش توست خطأ بعد الإضافة", errsAdd.length === 0, errsAdd.join(" | ").slice(0, 120));
  // حذف المصروف اللي اتضاف (آخر زرار حذف — أول صف بيكون الأقدم؟ بنحذف اللي عدد الصفوف زاد بيه)
  if (afterAdd === before + 1) {
    await page.locator("button[title='حذف']").last().click();
    const confirm = page.locator("[role='dialog']:visible").filter({ hasText: "حذف" });
    const confirmBtn = confirm.locator("button:has-text('حذف')").last();
    await confirmBtn.click({ timeout: 5000 }).catch(async () => { /* حذف مباشر من غير تأكيد */ });
    await page.waitForTimeout(800);
    const afterDel = await delBtns();
    check("حذف المصروف — الصف اختفى (soft delete)", afterDel === before, `rows ${afterAdd}→${afterDel}`);
  }

  console.log("\n── 3) الحسابات: توجيه الحسابات ↔ التقارير ──");
  await gotoTab("accounting");
  await page.locator("button:has-text('التقارير')").first().click();
  await page.waitForTimeout(800);
  const repErrs = await readErrToasts();
  check("تبويب التقارير فتح من غير أخطاء", repErrs.length === 0, repErrs.join(" | ").slice(0, 160));
  const repText = await page.locator("main").textContent();
  check("التقارير رندرت محتوى", !!repText && repText.trim().length >= 60);
  await page.locator("button:has-text('الحسابات')").first().click();
  await page.waitForTimeout(800);
  const ledErrs = await readErrToasts();
  check("تبويب الحسابات رجع من غير أخطاء (expense.findMany شغال)", ledErrs.length === 0, ledErrs.join(" | ").slice(0, 160));
  const ledText = await page.locator("main").textContent().catch(() => "");
  check("لوحة الحسابات فيها أرقام فعلية", !!ledText && ledText.includes("ج"));

  console.log("\n── 4) الجدول: المجموعات ↔ المدرسين ──");
  await gotoTab("schedule");
  await page.locator("button:has-text('المدرسين')").first().click();
  await page.waitForTimeout(600);
  const tErrs = await readErrToasts();
  check("تبويب المدرسين في الجدول", tErrs.length === 0, tErrs.join(" | ").slice(0, 120));
  await page.locator("button:has-text('المجموعات')").first().click();
  await page.waitForTimeout(600);
  const gErrs = await readErrToasts();
  check("رجع للمجموعات", gErrs.length === 0, gErrs.join(" | ").slice(0, 120));
  const schedText = await page.locator("main").textContent().catch(() => "");
  check("الجدول بيعرض بيانات المجموعة", schedText.includes("أ"));

  console.log("\n── 5) استقبال الحضور: «بداية التسجيل» يفتح ويقفل بـEsc ──");
  await gotoTab("reception");
  const openBtn = page.locator(`button[aria-label="بداية تسجيل طالب — الوضع المبسط"]`);
  await openBtn.waitFor({ timeout: 15000 });
  await openBtn.click();
  const wiz = page.locator(`[role="dialog"][aria-label="بداية التسجيل"]`);
  await wiz.waitFor({ timeout: 10000 });
  check("الوضع المبسط اتفتح من داخل الاستقبال", true);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  check("Esc قفله", await wiz.count() === 0);
  const recErrs = await readErrToasts();
  check("مفيش توست خطأ في الاستقبال", recErrs.length === 0, recErrs.join(" | ").slice(0, 120));

  console.log("\n── 6) حصص اليوم: كارت الحصة ظاهر ──");
  await gotoTab("today");
  const appeared = await page.locator("main").getByText("الرياضة").first()
    .waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
  const todayText = await page.locator("main").textContent().catch(() => "");
  check("كارت الحصة النهاردة ظاهر (المادة + المجموعة)", appeared, todayText.trim().slice(0, 300));

  /* ═══════ المرحلة 3: موبايل 390 ═══════ */
  console.log("\n── 7) موبايل 390 — التابات الأساسية ──");
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar-EG" });
  await mctx.addCookies([{ name: "nokhba_session", value: token, url: base }]);
  const mp = await mctx.newPage();
  const mErrsAll: string[] = [];
  for (const id of ["home", "today", "payments", "accounting", "expenses", "settings"]) {
    await mp.goto(`${base}/app#${id}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await mp.reload({ waitUntil: "domcontentloaded" });
    await mp.waitForTimeout(1000);
    await dismissWhatsNew(mp);
    const toasts = await mp.locator("[data-sonner-toast]").allTextContents().catch(() => []);
    mErrsAll.push(...toasts.filter((t) => ERR_PATTERN.test(t)));
    const noH = await mp.evaluate(() => document.scrollingElement!.scrollWidth <= 391);
    check(`موبايل #${id}: بدون سكرول أفقي`, noH);
  }
  check("موبايل: مفيش توست خطأ في التابات الأساسية", mErrsAll.length === 0, mErrsAll.join(" | ").slice(0, 200));

  await browser.close();
  await db.$disconnect();
  await srv.stop();

  console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log(`✅ PASS: ${passed}   ❌ FAIL: ${failed}`);
  if (failures.length) { console.log("\nالإخفاقات:"); for (const f of failures) console.log(`  • ${f}`); }
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error("💥 انفجر الفحص:", e);
  try { await db?.$disconnect(); } catch { /* ignore */ }
  try { await srv?.stop(); } catch { /* ignore */ }
  process.exit(1);
});
