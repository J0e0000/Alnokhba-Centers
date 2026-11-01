import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireModule } from "@/lib/entitlements";
import { requireCenterUser, requireManager, ApiError } from "@/lib/auth";
import { logAudit, AUDIT } from "@/lib/audit";
import { normalizeDigits, toPiastres, todayStr } from "@/lib/normalize";

export const dynamic = "force-dynamic";

/* ============================================================
   كودات الحصص — بيع أكواد الدروس أونلاين زي بيع الكتب بالظبط:
   - أنواع الأكواد (مدير فقط): اسم + سعر بيع + سعر شراء
   - عدد الأكواد (اختياري): من غير رقم = مفيش تتبع — أول ما المدير يحط رقم
     يبدأ التتبع: كل بيعة بتخصم تلقائيًا والبيع بيقفل عند الصفر
   - بيع سريع (أي موظف): نوع + كمية (افتراضي 1) + مرجع طالب اختياري
   - أسعار البيعة snapshots — تغيير الأسعار بعدين مبيغيرش التاريخ
   - مفيش أرقام تسلسلية ولا تتبع فردي — النوع والكمية بس (ببساطة)
   - نفس صلاحيات/تقارير/قيد المحاسبة بتاع الكتب (نفس الموديول "books")
============================================================ */

/** GET /api/codes — الأنواع + آخر المبيعات + إحصائيات النهاردة
 *  ?report=today — تقرير يومي (كودات مقابل كتب) */
export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  await requireModule(user.centerId, "books", user);
  const url = new URL(req.url);

  if (url.searchParams.get("report") === "today") {
    return todayReport(user.centerId, url.searchParams.get("date") ?? undefined);
  }

  const today = todayStr();
  const [types, sales] = await Promise.all([
    db.codeType.findMany({
      where: { centerId: user.centerId, isActive: true },
      include: { sales: { where: { date: today }, select: { qty: true, total: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.codeSale.findMany({
      where: { centerId: user.centerId },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
  ]);

  let soldTodayQty = 0;
  let soldTodayTotal = 0;
  for (const t of types) {
    for (const s of t.sales) { soldTodayQty += s.qty; soldTodayTotal += s.total; }
  }

  return ok({
    types: types.map((t) => {
      const soldQtyToday = t.sales.reduce((a, s) => a + s.qty, 0);
      const soldTotalToday = t.sales.reduce((a, s) => a + s.total, 0);
      const { sales, ...rest } = t;
      return { ...rest, soldQtyToday, soldTotalToday };
    }),
    sales: sales.map((s) => ({
      id: s.id, codeType: s.codeTypeName, studentRef: s.studentRef, qty: s.qty,
      unitPrice: s.unitPrice, total: s.total, method: s.method,
      date: s.date, createdAt: s.createdAt,
    })),
    stats: { soldTodayQty, soldTodayTotal, typesCount: types.length, today },
  });
});

/** تقرير يومي: كودات + مقارنة سريعة مع الكتب — snapshots مالهاش كلام، من السجلات نفسها */
async function todayReport(centerId: string, dateParam?: string) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam ?? "") ? dateParam! : todayStr();

  const [codeSales, bookSales] = await Promise.all([
    db.codeSale.findMany({ where: { centerId, date }, orderBy: { createdAt: "desc" }, take: 500 }),
    db.bookSale.findMany({ where: { centerId, date }, select: { qty: true, total: true, unitCost: true } }),
  ]);

  let qty = 0, revenue = 0, cost = 0;
  const perType = new Map<string, { name: string; qty: number; revenue: number; cost: number }>();
  for (const s of codeSales) {
    qty += s.qty;
    revenue += s.total;
    cost += s.totalCost;
    const agg = perType.get(s.codeTypeId) ?? { name: s.codeTypeName, qty: 0, revenue: 0, cost: 0 };
    agg.qty += s.qty; agg.revenue += s.total; agg.cost += s.totalCost;
    perType.set(s.codeTypeId, agg);
  }
  const perTypeList = [...perType.values()].sort((a, b) => b.qty - a.qty);

  // الكتب — نفس منطق تقرير الكتب (unitCost=0 قديمة → بتتعامل كصفر بلا تخمين)
  let booksQty = 0, booksRevenue = 0, booksCost = 0;
  for (const s of bookSales) {
    booksQty += s.qty;
    booksRevenue += s.total;
    booksCost += s.unitCost * s.qty;
  }

  return ok({
    report: {
      date,
      salesCount: codeSales.length,
      qty,
      revenue,
      cost,
      grossProfit: revenue - cost,
      perType: perTypeList,
      books: { qty: booksQty, revenue: booksRevenue, cost: booksCost, grossProfit: booksRevenue - booksCost },
    },
  });
}

// ============================= أنواع الأكواد (مدير فقط) =============================

type CodeTypeBody = {
  id?: string;
  name?: string;
  price?: number;
  purchasePrice?: number;
  notes?: string;
  isActive?: boolean;
  stock?: number | string | null; // عدد الأكواد — null/غياب = من غير تتبع
};

/** عدد الأكواد: رقم صحيح ≥ 0 — يرجع null لو مش متبعت/فاضي، وعرضة خطأ لو بايظ */
function validateStock(v: unknown): number | null {
  if (v === undefined || v === null || v === ("" as unknown)) return null;
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n) || n < 0) throw new ApiError("عدد الأكواد لازم يكون رقم صحيح ≥ 0.");
  if (n > 99999) throw new ApiError("عدد الأكواد كبير بشكل غير منطقي — راجعه.");
  return n;
}

function validatePrices(body: CodeTypeBody) {
  let price: number | null = null;
  if (body.price !== undefined && body.price !== null && body.price !== ("" as unknown)) {
    price = toPiastres(Number(body.price));
    if (price <= 0) throw new ApiError("سعر البيع لازم يكون أكبر من صفر.");
    if (price > toPiastres(5000)) throw new ApiError("سعر البيع كبير بشكل غير منطقي — راجعه.");
  }
  let purchasePrice: number | null = null;
  if (body.purchasePrice !== undefined && body.purchasePrice !== null && body.purchasePrice !== ("" as unknown)) {
    purchasePrice = toPiastres(Number(body.purchasePrice));
    if (purchasePrice < 0) throw new ApiError("سعر الشراء مش ممكن يكون بالسالب.");
    if (purchasePrice > toPiastres(5000)) throw new ApiError("سعر الشراء كبير بشكل غير منطقي.");
  }
  return { price, purchasePrice };
}

/** POST /api/codes — إضافة نوع كود (مدير) */
export const POST = handler(async (req: Request) => {
  const user = await requireManager();
  await requireModule(user.centerId, "books", user);
  const body = await readJson<CodeTypeBody>(req);

  const name = normalizeDigits(String(body.name ?? "")).replace(/\s+/g, " ").trim();
  if (!name || name.length < 3) throw new ApiError("اكتب اسم الكود (3 حروف على الأقل).");
  const { price, purchasePrice } = validatePrices(body);
  if (price == null) throw new ApiError("اكتب سعر بيع الكود.");

  const exists = await db.codeType.findUnique({ where: { centerId_name: { centerId: user.centerId, name } } });
  if (exists && exists.isActive) throw new ApiError("في نوع كود بنفس الاسم مسجل قبل كده.", 409);

  const codeType = await db.codeType.create({
    data: {
      centerId: user.centerId, name, price, purchasePrice: purchasePrice ?? 0,
      stock: validateStock(body.stock), notes: body.notes?.trim() || null,
    },
  });

  await logAudit({
    user, action: AUDIT.CODE_TYPE_CREATED, entity: "CODE_TYPE", entityId: codeType.id,
    after: { name, price, purchasePrice: codeType.purchasePrice, stock: codeType.stock },
  });
  return ok({ codeType: { id: codeType.id } }, { status: 201 });
});

/** PATCH /api/codes — تعديل اسم/أسعار/تفعيل (مدير) — الأسعار الجديدة بتتسجل في المبيعات الجاية بس */
export const PATCH = handler(async (req: Request) => {
  const user = await requireManager();
  await requireModule(user.centerId, "books", user);
  const body = await readJson<CodeTypeBody>(req);

  const codeType = await db.codeType.findFirst({ where: { id: String(body.id ?? ""), centerId: user.centerId } });
  if (!codeType) throw new ApiError("نوع الكود ده مش موجود.", 404);

  const data: Record<string, unknown> = {};

  if (body.name !== undefined) {
    const name = normalizeDigits(String(body.name)).replace(/\s+/g, " ").trim();
    if (!name || name.length < 3) throw new ApiError("اسم الكود قصير.");
    const dup = await db.codeType.findFirst({ where: { centerId: user.centerId, name, isActive: true, NOT: { id: codeType.id } } });
    if (dup) throw new ApiError("في نوع كود تاني بنفس الاسم.", 409);
    data.name = name;
  }
  const { price, purchasePrice } = validatePrices(body);
  if (price != null) data.price = price;
  if (purchasePrice != null) data.purchasePrice = purchasePrice;
  if (body.notes !== undefined) data.notes = body.notes?.trim() || null;
  if (body.isActive !== undefined) data.isActive = !!body.isActive;

  // عدد الأكواد — طريقتين: تحديد مباشر (stock) أو توريد نسبي (addStock)
  let restockQty: number | null = null;
  const addRaw = (body as CodeTypeBody & { addStock?: number | string }).addStock;
  if (addRaw !== undefined && addRaw !== null && addRaw !== ("" as unknown)) {
    const add = Math.trunc(Number(addRaw));
    if (!Number.isFinite(add) || add === 0) throw new ApiError("اكتب كمية أكواد (بالموجب توريد — بالسالب تسوية).");
    const next = (codeType.stock ?? 0) + add;
    if (next < 0) throw new ApiError(`الرقم ده هيخلي العدد بالسالب — المتاح حاليًا ${codeType.stock ?? 0}.`);
    if (next > 99999) throw new ApiError("العدد كبير بشكل غير منطقي — راجعه.");
    data.stock = next;
    restockQty = add;
  } else if (body.stock !== undefined) {
    // stock:null صراحةً = إلغاء التتبع — stock:رقم = تحديد العدد
    data.stock = body.stock === null ? null : validateStock(body.stock);
  }

  if (Object.keys(data).length === 0) throw new ApiError("مفيش أي تغيير اتبعت.");

  const updated = await db.codeType.update({ where: { id: codeType.id }, data: data as never });

  await logAudit({
    user,
    action: restockQty !== null ? AUDIT.CODE_TYPE_RESTOCKED : AUDIT.CODE_TYPE_UPDATED,
    entity: "CODE_TYPE", entityId: codeType.id,
    before: restockQty !== null
      ? { name: codeType.name, stock: codeType.stock }
      : { name: codeType.name, price: codeType.price, purchasePrice: codeType.purchasePrice, isActive: codeType.isActive },
    after: restockQty !== null
      ? { name: updated.name, stock: updated.stock, added: restockQty }
      : data,
  });
  return ok({ codeType: { id: updated.id, price: updated.price, stock: updated.stock, isActive: updated.isActive } });
});

/** DELETE /api/codes?id= — حذف (مدير): لو له مبيعات → أرشفة بدل الحذف حفاظًا على التاريخ */
export const DELETE = handler(async (req: Request) => {
  const user = await requireManager();
  await requireModule(user.centerId, "books", user);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const codeType = await db.codeType.findFirst({ where: { id, centerId: user.centerId, isActive: true } });
  if (!codeType) throw new ApiError("نوع الكود ده مش موجود.", 404);

  const soldCount = await db.codeSale.count({ where: { codeTypeId: codeType.id } });
  if (soldCount > 0) {
    await db.codeType.update({ where: { id }, data: { isActive: false } });
    await logAudit({ user, action: AUDIT.CODE_TYPE_DELETED, entity: "CODE_TYPE", entityId: id, after: { name: codeType.name, archived: true, salesKept: soldCount } });
    return ok({ ok: true, archived: true });
  }

  await db.codeType.delete({ where: { id } });
  await logAudit({ user, action: AUDIT.CODE_TYPE_DELETED, entity: "CODE_TYPE", entityId: id, after: { name: codeType.name } });
  return ok({ ok: true });
});

// ============================= البيع (أي موظف) =============================

type SellBody = {
  codeTypeId?: string;
  qty?: number;
  studentRef?: string;
  method?: string;
  note?: string;
  idemKey?: string;
};

/** PUT /api/codes — تسجيل بيع كود: snapshot للأسعار + قيد محاسبي + idempotency */
export const PUT = handler(async (req: Request) => {
  const user = await requireCenterUser();
  await requireModule(user.centerId, "books", user);
  const body = await readJson<SellBody>(req);

  // ---- idempotency: نفس المفتاح = نفس البيعة (زي الكتب بالظبط) ----
  const idemKey = body.idemKey?.trim() || null;
  if (idemKey) {
    const existing = await db.codeSale.findUnique({ where: { idemKey } });
    if (existing && existing.centerId === user.centerId) {
      return ok({
        sale: { id: existing.id, total: existing.total, qty: existing.qty },
        duplicate: true,
        message: "البيعة دي اتسجلت قبل كده — مفيش تسجيل تاني.",
      });
    }
  }

  const codeType = await db.codeType.findFirst({ where: { id: String(body.codeTypeId ?? ""), centerId: user.centerId, isActive: true } });
  if (!codeType) throw new ApiError("نوع الكود ده مش موجود أو متوقف.", 404);

  const qty = Math.trunc(Number(body.qty ?? 1));
  if (!Number.isFinite(qty) || qty <= 0) throw new ApiError("الكمية لازم تكون رقم أكبر من صفر.");
  if (qty > 999) throw new ApiError("الكمية كبيرة بشكل غير منطقي.");

  const studentRef = normalizeDigits(String(body.studentRef ?? "")).replace(/\s+/g, " ").trim() || null;
  const method = ["CASH", "VODAFONE", "INSTAPAY"].includes(body.method ?? "") ? body.method! : "CASH";

  const total = codeType.price * qty;
  const totalCost = codeType.purchasePrice * qty;
  const grossProfit = total - totalCost;
  const date = todayStr();

  // تتبع العدد اختياري: null = بيع حر من غير خصم — أي رقم = خصم إلزامي بقفل عند الصفر
  const stockNow = codeType.stock; // number | null
  if (stockNow !== null && stockNow < qty) {
    throw new ApiError(`المتاح من الكود ده ${stockNow} بس — راجع الكمية أو زوّد العدد.`, 409);
  }

  const sale = await db.$transaction(async (tx) => {
    // حارس ذري جوه الترانزاكشن — بيعين في نفس اللحظة مبيعدّيوش العدد المتاح
    if (stockNow !== null) {
      const fresh = await tx.codeType.findUnique({ where: { id: codeType.id }, select: { isActive: true, stock: true } });
      if (!fresh || !fresh.isActive || fresh.stock === null || fresh.stock < qty) {
        throw new ApiError(`المتاح من الكود ده ${fresh?.stock ?? 0} بس — راجع الكمية.`, 409);
      }
      await tx.codeType.update({ where: { id: codeType.id }, data: { stock: fresh.stock - qty } });
    }

    const s = await tx.codeSale.create({
      data: {
        centerId: user.centerId,
        codeTypeId: codeType.id,
        codeTypeName: codeType.name, // snapshot
        qty,
        unitPrice: codeType.price, // snapshot بيع
        unitCost: codeType.purchasePrice, // snapshot شراء
        total, totalCost, grossProfit,
        studentRef,
        method,
        date,
        idemKey,
        note: body.note?.trim() || null,
        createdBy: user.id,
      },
    });

    // قيد محاسبي زي بيع الكتب — إيراد الكودات يظهر في الحسابات
    await tx.centerTransaction.create({
      data: {
        centerId: user.centerId,
        type: "CODE_SALE",
        amount: total,
        date,
        note: `بيع ${qty}× ${codeType.name}${studentRef ? ` — ${studentRef}` : ""}`,
        refType: "CODE_SALE",
        refId: s.id,
        createdBy: user.id,
      },
    });
    return s;
  });

  await logAudit({
    user, action: AUDIT.CODE_SOLD, entity: "CODE_SALE", entityId: sale.id,
    after: { codeType: codeType.name, qty, total, studentRef, method, remainingStock: stockNow !== null ? stockNow - qty : null },
  });

  return ok({
    sale: { id: sale.id, total, qty, remainingStock: stockNow !== null ? stockNow - qty : null },
    message: stockNow !== null
      ? `تم بيع ${qty} × ${codeType.name} بـ ${(total / 100).toLocaleString("en-EG")} جنيه — باقي ${stockNow - qty} كود.`
      : `تم بيع ${qty} × ${codeType.name} بـ ${(total / 100).toLocaleString("en-EG")} جنيه.`,
  }, { status: 201 });
});
