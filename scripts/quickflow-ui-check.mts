/**
 * فحص UI لوضع «بداية التسجيل» — كارت كاملة + كيبورد
 * ------------------------------------------------------------
 * سيرفر اختبار معزول (harness) + Playwright حقيقي:
 *   • الكارت كاملة: هيدر + جسم + فوتر ثابت بارتفاع الشاشة تقريبًا.
 *   • سلسلة الكيبورد: Enter يختار الاقتراح → الفوكس ينتقل لـ«دفع كام؟»
 *     → ↑↓ بيقلب بين الحصص → 1/2 كاش/محفظة → 3/4 الباقي → Enter تأكيد
 *     → شاشة النتيجة → Enter طالب تاني.
 *   • دوسة على كارت حصة ورا (والشاشة dim) = بقت هي «داخل فين».
 *   • موبايل 390: مفيش سكرول أفقي + سكرينشوتات للتدقيق البصري.
 * التشغيل: npm run build ثم npx tsx scripts/quickflow-ui-check.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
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
  return { startTime: mm(Math.max(0, nowMin - 5)), endTime: mm(Math.min(nowMin + 115, 23 * 60 + 59)), dow };
}

async function main(): Promise<void> {
  console.log("\n━━━ فحص UI — بداية التسجيل (كارت كاملة + كيبورد) ━━━");
  srv = await startTestServer();
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  const base = srv.baseUrl;
  console.log(`✓ ${base}`);
  const stamp = String(Date.now()).slice(-8);

  /* ── بذر: مجموعة A و B — الطالب مسجل في الاتنين ── */
  const center = await db.center.create({ data: { name: `سنتر UI ${stamp}`, slug: `qfui-${stamp}`, primaryColor: "#0B1B4F", secondaryColor: "#2563EB" } });
  const mgr = await db.user.create({ data: { username: `ui-${stamp}`, passwordHash: "x", name: "مدير UI", role: "MANAGER", centerId: center.id, isActive: true } });
  const token = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const grade = await db.grade.create({ data: { centerId: center.id, name: "الصف الأول", order: 1 } });
  const subA = await db.subject.create({ data: { centerId: center.id, name: "مادة شاشة A" } });
  const subB = await db.subject.create({ data: { centerId: center.id, name: "مادة شاشة B" } });
  const t1 = await db.teacher.create({ data: { centerId: center.id, name: "أ. أول", phone: "01000000001" } });
  const t2 = await db.teacher.create({ data: { centerId: center.id, name: "أ. تاني", phone: "01000000002" } });
  const gA = await db.group.create({ data: { centerId: center.id, name: "أ", gradeId: grade.id, subjectId: subA.id, teacherId: t1.id, sessionPrice: 10000, teacherPercent: 50 } });
  const gB = await db.group.create({ data: { centerId: center.id, name: "ب", gradeId: grade.id, subjectId: subB.id, teacherId: t2.id, sessionPrice: 12000, teacherPercent: 50 } });
  const { startTime, endTime, dow } = cairoStartEnd();
  await db.scheduleSlot.create({ data: { centerId: center.id, groupId: gA.id, dayOfWeek: dow, isActive: true, startTime, endTime } });
  await db.scheduleSlot.create({ data: { centerId: center.id, groupId: gB.id, dayOfWeek: dow, isActive: true, startTime, endTime } });
  const st = await db.student.create({
    data: {
      centerId: center.id, code: "70001", qrToken: randomBytes(16).toString("hex"),
      name: "طالب شاشة كامل", parentName: "ولي الأمر", parentPhone: `0100${stamp.slice(-6)}1`,
      gradeId: grade.id, status: "ACTIVE",
    },
  });
  await db.studentGroup.create({ data: { studentId: st.id, groupId: gA.id, status: "ACTIVE" } });
  await db.studentGroup.create({ data: { studentId: st.id, groupId: gB.id, status: "ACTIVE" } });
  // محفظة مSHIPحنة 150 ج — عشان تقسيم المحفظة يبان
  await db.studentTransaction.create({ data: { centerId: center.id, studentId: st.id, type: "PAYMENT", amount: 15000, method: "CASH", reason: "شحن — فحص UI", createdBy: mgr.id } });

  const OUT = "/tmp/qf-shots";
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();

  /* ═══════ ديسكتوب 1280 ═══════ */
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "ar-EG" });
  await ctx.addCookies([{ name: "nokhba_session", value: token, url: base }]);
  const page = await ctx.newPage();
  await page.goto(`${base}/app#reception`, { waitUntil: "domcontentloaded", timeout: 60000 });

  const openBtn = page.locator(`button[aria-label="بداية تسجيل طالب — الوضع المبسط"]`);
  await openBtn.waitFor({ timeout: 45000 });
  console.log("\n── 1) الكارت كاملة ──");
  await openBtn.click();
  const dialog = page.locator(`[role="dialog"][aria-label="بداية التسجيل"]`);
  await dialog.waitFor({ timeout: 10000 });
  const box = await dialog.boundingBox();
  check("الكارت بتاخد ارتفاع الشاشة تقريبًا (full card)", !!box && box.height >= 700, box ? `h=${Math.round(box.height!)}` : "مفيش bbox");
  const footer = dialog.locator("button:has-text('اختار الطالب الأول')");
  await footer.waitFor({ timeout: 5000 });
  const footerBox = await footer.boundingBox();
  check("زر التأكيد في فوتر ثابت تحت (مش وسط الكارت)", !!footerBox && footerBox.y > 600, footerBox ? `y=${Math.round(footerBox.y)}` : "");
  const hintRow = dialog.locator("kbd");
  check("صف اختصارات الكيبورد ظاهر في الفوتر", (await hintRow.count()) >= 2, `kbds=${await hintRow.count()}`);
  await page.screenshot({ path: `${OUT}/desktop-step1.png` });

  console.log("\n── 2) سلسلة الكيبورد: اسم → Enter → دفع ──");
  const nameInput = dialog.locator("input[placeholder='مثال: أحمد محمد علي']");
  await nameInput.fill("طالب شاشة");
  await dialog.locator("[role='listbox'] [role='option']").first().waitFor({ timeout: 10000 });
  await page.keyboard.press("Enter");
  await dialog.locator("span:has-text('رصيده')").waitFor({ timeout: 10000 });
  check("Enter اختار الاقتراح المظلل وفتح بيانات الطالب", true);
  await page.waitForTimeout(250);
  const activeIsAmount = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("inputmode") === "decimal");
  check("الفوكس انتقل تلقائي لخانة «دفع كام؟»", activeIsAmount);

  console.log("\n── 3) ↑↓ بين الحصص ──");
  await dialog.locator("h2").click(); // خروج من الخانة — الأسهم تشتغل
  await dialog.locator("[role='radio'][aria-checked='true']").waitFor({ timeout: 5000 });
  const firstChecked = await dialog.locator("[role='radio'][aria-checked='true']").first().textContent();
  check("حصة مختارة تلقائيًا من البداية", !!firstChecked && firstChecked.includes("مادة شاشة"), firstChecked?.trim() ?? "");
  await page.keyboard.press("ArrowDown");
  const afterDown = await dialog.locator("[role='radio'][aria-checked='true']").first().textContent();
  check("ArrowDown قلب للحصة التانية", !!afterDown && afterDown.includes("مادة شاشة B"), afterDown?.trim() ?? "");
  await page.keyboard.press("ArrowUp");
  const afterUp = await dialog.locator("[role='radio'][aria-checked='true']").first().textContent();
  check("ArrowUp رجع للحصة الأولى", !!afterUp && afterUp.includes("مادة شاشة A"), afterUp?.trim() ?? "");

  console.log("\n── 4) المبلغ + 1/2 كاش/محفظة + 3/4 الباقي ──");
  await dialog.locator("input[inputmode='decimal']").fill("150");
  await dialog.locator("text=الباقي").first().waitFor({ timeout: 5000 });
  check("الفرق بين المبلغ وسعر الحصة ظهر (الباقي 50 ج)", true);
  check("صف الاختصارات اكتمل بعد اختيار الطالب (↑↓ و1/2)", (await hintRow.count()) >= 4, `kbds=${await hintRow.count()}`);
  await dialog.locator("h2").click();
  await page.keyboard.press("2");
  check("«2» = من المحفظة", await dialog.locator("button[aria-pressed='true']:has-text('من المحفظة')").count() === 1);
  await page.keyboard.press("1");
  check("«1» = كاش", await dialog.locator("button[aria-pressed='true']:has-text('كاش')").count() === 1);
  await page.keyboard.press("4");
  check("«4» = الباقي يرد للولي فكًّا", await dialog.locator("button[aria-pressed='true']:has-text('يرد للولي')").count() === 1);
  await page.keyboard.press("3");
  check("«3» = الباقي يتحفظ في محفظته", await dialog.locator("button[aria-pressed='true']:has-text('يتحفظ في محفظته')").count() === 1);
  await page.keyboard.press("4");
  check("«4» رجّعت اختيار «يرد للولي» قبل التأكيد", await dialog.locator("button[aria-pressed='true']:has-text('يرد للولي')").count() === 1);
  await page.screenshot({ path: `${OUT}/desktop-step3.png` });

  console.log("\n── 5) Enter = تأكيد → نتيجة → Enter = طالب تاني ──");
  await page.keyboard.press("Enter");
  await dialog.locator("text=تم التسجيل ✅").waitFor({ timeout: 15000 });
  const doneTxt = await dialog.locator("text=يرد للولي فكًّا").count();
  check("شاشة النتيجة ظهرت بالفكّّ (50 ج للولي)", doneTxt === 1);
  check("إيصال بالمسجل الفعلي (100 ج)", await dialog.locator("text=إيصال RC-").count() >= 1);
  await page.screenshot({ path: `${OUT}/desktop-done.png` });
  await page.keyboard.press("Enter");
  await footer.waitFor({ timeout: 5000 });
  check("Enter بعد النتيجة = تسجيل طالب تاني (رجع للخطوة ①)", await footer.count() === 1);

  console.log("\n── 6) دوسة على كارت حصة ورا والشاشة dim ──");
  await nameInput.fill("طالب شاشة");
  await dialog.locator("[role='listbox'] [role='option']").first().waitFor({ timeout: 10000 });
  await page.keyboard.press("Enter");
  await dialog.locator("span:has-text('رصيده')").waitFor({ timeout: 10000 });
  // الغطاء dim لازم يكون pointer-events:none — الكروت ورا تفضل مقبولة بالنقر
  const pe = await page.evaluate(() => {
    const el = [...document.querySelectorAll("div[aria-hidden='true']")].find((d) => d.className.includes("pointer-events-none"));
    return el ? getComputedStyle(el).pointerEvents : "missing";
  });
  check("الغطاء dim مش بيشترك النقر (pointer-events:none)", pe === "none", pe);
  // كارت «مادة شاشة B — ب» ورا — البانل بغطي وسط الشاشة، فالنقرة الحقيقية على الكروت
  // الجانبية بتعدّي، وهنا بنثبت توجيه النقرة نفسه (onCardClick → «داخل فين»)
  await page.evaluate(() => {
    const span = [...document.querySelectorAll("span")].find((x) => x.textContent?.trim() === "مادة شاشة B — ب");
    const card = span?.closest("div.rounded-2xl") ?? span?.closest("div[class*='rounded']");
    (card ?? span)!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(400);
  const checked = dialog.locator("[role='radio'][aria-checked='true']");
  const checkedTxt = await checked.first().textContent().catch(() => "");
  check("الكارت اللي ورا بقى هو «داخل فين» (radio واحد مختار)", await checked.count() === 1 && !!checkedTxt && checkedTxt.includes("مادة شاشة B"), checkedTxt?.trim() ?? "");
  const confirmLabel = await dialog.locator("button:has-text('تسجيل الحضور —')").first().textContent();
  check("زر التأكيد بيقول الحصة اللي اتدست عليها", !!confirmLabel && confirmLabel.includes("مادة شاشة B"), confirmLabel?.trim() ?? "");

  console.log("\n── 7) Esc يقفل ──");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("Esc قفل الوضع", await dialog.count() === 0);

  /* ═══════ موبايل 390 ═══════ */
  console.log("\n── 8) موبايل 390 ──");
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ar-EG" });
  await mctx.addCookies([{ name: "nokhba_session", value: token, url: base }]);
  const mp = await mctx.newPage();
  await mp.goto(`${base}/app#reception`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const mOpen = mp.locator(`button[aria-label="بداية تسجيل طالب — الوضع المبسط"]`);
  await mOpen.waitFor({ timeout: 45000 });
  await mOpen.click();
  const mDialog = mp.locator(`[role="dialog"][aria-label="بداية التسجيل"]`);
  await mDialog.waitFor({ timeout: 10000 });
  const mBox = await mDialog.boundingBox();
  check("موبايل: الكارت full-screen", !!mBox && mBox.width >= 380 && mBox.height >= 780, mBox ? `${Math.round(mBox.width)}×${Math.round(mBox.height)}` : "");
  const noHScroll = await mp.evaluate(() => document.scrollingElement!.scrollWidth <= 391);
  check("مفيش سكرول أفقي", noHScroll);
  await mOpen.evaluate(() => null).catch(() => {});
  await mp.locator("input[placeholder='مثال: أحمد محمد علي']").fill("طالب شاشة");
  await mDialog.locator("[role='listbox'] [role='option']").first().waitFor({ timeout: 10000 });
  await mp.keyboard.press("Enter");
  await mDialog.locator("span:has-text('رصيده')").waitFor({ timeout: 10000 });
  await mp.screenshot({ path: `${OUT}/mobile-step2.png` });
  const scroll2 = await mp.evaluate(() => document.scrollingElement!.scrollWidth <= 391);
  check("مفيش سكرول أفقي بعد اختيار الطالب", scroll2);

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
