/**
 * اختبارات بيع كودات الحصص — ميزة كاملة جوه نظام الكتب.
 * ------------------------------------------------------------
 * يغطي متطلبات المواصفة:
 *  1  المدير بس يضيف أنواع الأكواد (الاستقبال 403)
 *  2  البيع السريع: أي موظف — كمية افتراضي 1، مرجع طالب اختياري
 *  3  idempotency: نفس المفتاح يرجّع نفس البيعة من غير تسجيل تاني
 *  4  snapshots: تغيير سعر البيع/الشراء بعدين مبيغيرش المبيعات والتقارير
 *  5  تقرير النهاردة: كمية/إيراد/تكلفة/ربح لكل نوع + تمييز الكودات عن الكتب
 *  6  تقرير الكتب الأصلي شغال زي ما هو (مفيش كسر)
 *  7  قيد محاسبي CODE_SALE في اليومية + يظهر بلسمه في الواجهة (JOURNAL_LABEL)
 *  8  إيقاف نوع الكود → يختفي من البيع، الحذف بمبيعات → أرشفة
 *  9  audit: إنشاء النوع + بيع الكود مسجلين
 *
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/codes-sales.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name}`, extra ?? ""); }
}

async function call(srv: TestServer, token: string, path: string, opts: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", Cookie: `nokhba_session=${token}` },
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json } as { status: number; json: Record<string, unknown> };
}

async function main() {
  const srv = await startTestServer();
  const db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  try {
    console.log("\n━━━ تجهيز: سنتر + مدير + استقبال ━━━");
    const stamp = Date.now().toString(36);
    const center = await db.center.create({ data: { name: `سنتر الكودات-${stamp}`, slug: `codes-${stamp}` } });
    const centerId = center.id;

    const mkStaff = async (name: string, role: string) => {
      const u = await db.user.create({
        data: { centerId, username: `${name}-${stamp}`, name, role, passwordHash: "x" },
      });
      const tok = randomBytes(32).toString("hex");
      await db.authSession.create({ data: { token: tok, userId: u.id, expiresAt: new Date(Date.now() + 86400_000) } });
      return tok;
    };
    const mgr = await mkStaff("مدير", "MANAGER");
    const recep = await mkStaff("ريسيبشن", "RECEPTIONIST");

    console.log("\n━━━ 1) أنواع الأكواد — المدير بس ━━━");
    const noPerm = await call(srv, recep, "/api/codes", { method: "POST", body: { name: "كود سرقي", price: 100 } });
    check("الاستقبال ممنوع من إضافة نوع → 403", noPerm.status === 403, noPerm.status);
    const create = await call(srv, mgr, "/api/codes", { method: "POST", body: { name: "كود حصة فيزياء", price: 50, purchasePrice: 30 } });
    check("المدير يضيف نوع (بيع 50ج / شراء 30ج) → 201", create.status === 201, create.json);
    const create2 = await call(srv, mgr, "/api/codes", { method: "POST", body: { name: "كود حصة رياضة", price: 40, purchasePrice: 25 } });
    check("نوع تاني → 201", create2.status === 201, create2.json);
    const dup = await call(srv, mgr, "/api/codes", { method: "POST", body: { name: "كود حصة فيزياء", price: 10 } });
    check("تكرار الاسم → 409", dup.status === 409, dup.status);

    console.log("\n━━━ 2) البيع السريع — أي موظف ━━━");
    const list1 = await call(srv, recep, "/api/codes");
    const types = list1.json.types as { id: string; name: string; price: number }[];
    check("الاستقبال يشوف الأنواع (2)", list1.status === 200 && types.length === 2, types.length);
    const fizika = types.find((t) => t.name === "كود حصة فيزياء")!;

    const sale1 = await call(srv, recep, "/api/codes", {
      method: "PUT", body: { codeTypeId: fizika.id, studentRef: "أحمد كود 20001" },
    });
    check("بيع 1 (كمية افتراضي 1) → 201 + إجمالي 5000 قرش", sale1.status === 201 && sale1.json.sale?.total === 5000, sale1.json);

    const idemKey = `test-${stamp}`;
    const sale2a = await call(srv, recep, "/api/codes", { method: "PUT", body: { codeTypeId: fizika.id, qty: 3, idemKey } });
    check("بيع 3 أكواد → 201 + إجمالي 15000", sale2a.status === 201 && sale2a.json.sale?.total === 15000, sale2a.json);
    const sale2b = await call(srv, recep, "/api/codes", { method: "PUT", body: { codeTypeId: fizika.id, qty: 3, idemKey } });
    check("نفس المفتاح تاني → duplicate (مفيش تسجيل جديد)", sale2b.status === 200 && sale2b.json.duplicate === true && sale2b.json.sale?.id === sale2a.json.sale?.id, sale2b.json);

    const badQty = await call(srv, recep, "/api/codes", { method: "PUT", body: { codeTypeId: fizika.id, qty: 0 } });
    check("كمية 0 → مرفوض", badQty.status === 400, badQty.status);
    const badType = await call(srv, recep, "/api/codes", { method: "PUT", body: { codeTypeId: "missing", qty: 1 } });
    check("نوع مش موجود → 404", badType.status === 404, badType.status);

    console.log("\n━━━ 3) snapshots — تغيير الأسعار مبيغيرش التاريخ ━━━");
    const editPrice = await call(srv, mgr, "/api/codes", { method: "PATCH", body: { id: fizika.id, price: 60, purchasePrice: 35 } });
    check("المدير يغير السعر (60/35) → 200", editPrice.status === 200, editPrice.json);
    const rep = await call(srv, recep, "/api/codes?report=today");
    const r = rep.json.report as { qty: number; revenue: number; cost: number; grossProfit: number; perType: { name: string; qty: number; revenue: number; cost: number }[]; books: { qty: number } };
    check("التقرير بالإسعارات القديمة (snapshot): إيراد 20000 مش 24000", r.revenue === 20000, r.revenue);
    check("التكلفة snapshot: 12000 (4×30)", r.cost === 12000, r.cost);
    check("الربح: 8000", r.grossProfit === 8000, r.grossProfit);
    check("كمية perType للفيزياء = 4", r.perType.find((t) => t.name === "كود حصة فيزياء")?.qty === 4, r.perType);

    console.log("\n━━━ 4) الكودات مميزة عن الكتب + تقرير الكتب سليم ━━━");
    const grade = await db.grade.create({ data: { centerId, name: "أولى", order: 1 } });
    const book = await db.book.create({ data: { centerId, name: "كتاب تجريبي", price: 7000, costPrice: 4000, stock: 10 } });
    const bookSale = await call(srv, recep, "/api/books", { method: "PUT", body: { bookId: book.id, qty: 2, buyerName: "زبون تجربة" } });
    check("بيع كتاب عادي شغال → 201", bookSale.status === 201, bookSale.json);
    const rep2 = await call(srv, recep, "/api/codes?report=today");
    const r2 = rep2.json.report as typeof r;
    check("تقرير الكودات فيه قسم كتب منفصل (qty=2)", r2.books.qty === 2 && r2.qty === 4, r2.books);
    const booksRep = await call(srv, recep, "/api/books?report=sales");
    const br = booksRep.json.report as { unitsSold: number; revenue: number; cost: number; grossProfit: number };
    check("تقرير الكتب الأصلي سليم (2×70ج، ربح 60ج)", br.unitsSold === 2 && br.revenue === 14000 && br.grossProfit === 6000, br);

    console.log("\n━━━ 5) القيد المحاسبي CODE_SALE ━━━");
    const txns = await db.centerTransaction.findMany({ where: { centerId, type: "CODE_SALE" } });
    const txnSum = txns.reduce((a, t) => a + t.amount, 0);
    check("قيد CODE_SALE لكل بيعة (2 قيود) مجموعها 20000 قرش", txns.length === 2 && txnSum === 20000, { count: txns.length, txnSum });

    console.log("\n━━━ 6) إيقاف/حذف الأنواع ━━━");
    const sport = types.find((t) => t.name === "كود حصة رياضة")!;
    const deact = await call(srv, mgr, "/api/codes", { method: "PATCH", body: { id: sport.id, isActive: false } });
    check("إيقاف النوع → 200", deact.status === 200, deact.json);
    const sellDeactivated = await call(srv, recep, "/api/codes", { method: "PUT", body: { codeTypeId: sport.id, qty: 1 } });
    check("بيع نوع متوقف → 404", sellDeactivated.status === 404, sellDeactivated.status);
    const recepDelete = await call(srv, recep, `/api/codes?id=${sport.id}`, { method: "DELETE" });
    check("الاستقبال ممنوع من الحذف → 403", recepDelete.status === 403, recepDelete.status);
    const delFizika = await call(srv, mgr, `/api/codes?id=${fizika.id}`, { method: "DELETE" });
    check("حذف نوع له مبيعات → أرشفة (مش حذف)", delFizika.status === 200 && delFizika.json.archived === true, delFizika.json);

    console.log("\n━━━ 7) audit ━━━");
    const aSold = await db.auditLog.count({ where: { action: "بيع كود حصة" } });
    check("بيع الكود مسجل", aSold >= 2, aSold);
    const aCreated = await db.auditLog.count({ where: { action: "إنشاء نوع كود" } });
    check("إنشاء النوع مسجل", aCreated >= 1, aCreated);

    console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
    console.log(`النتيجة: ${passed} نجح · ${failed} فشل`);
    if (failed > 0) process.exit(1);
  } finally {
    await db.$disconnect();
    await srv.stop();
  }
}

main().catch((e) => { console.error("❌ فشل تشغيل الاختبار:", e); process.exit(1); });
