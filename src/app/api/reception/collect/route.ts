import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, rateLimit, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { requireModule } from "@/lib/entitlements";
import { logAudit, AUDIT } from "@/lib/audit";
import { toPiastres, toEGP, todayStr } from "@/lib/normalize";
import { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/* ============================================================
   POST /api/reception/collect — التحصيل الفوري بعد الحضور (عملية ذرّية واحدة)
   ------------------------------------------------------------
   اللوحة الفورية بعد تسجيل الحضور بتنادي هنا. السيرفر هو مصدر الحقيقة:
   - المستحق بيتقري من صف الحضور نفسه (attendance.charged) — الواجهة عمرها
     ما بتحدد المبلغ المستحق ولا الرصيد.
   - المدفوع سابقًا على الحصة دي = مجموع قيود PAYMENT المرتبطة بالحصة
     (كاش/محفظة/تحويل) — فمحاولة تحصيل تانية بتحسب المتبقي الصح لوحدها.
   - تقسيم الكاش/المحفظة بيتحسب سيرفرًا: الكاش الأول، والمحفظة بتغطي المتبقي
     فقط باختيار صريح، ولو الرصيد مش كفاية مفيش خصم جزئي — المتبقي يفضل مستحقًا.
   - الزيادة (كاش أكبر من المستحق): قيد تحصيل بالمستحق المتبقي بس، والزيادة
     إما ترجع للطالب كاش (مفيش قيد) أو تُودع محفظته بقيد ADJUSTMENT مستقل
     مرتبط بعملية التحصيل (refTxnId) — وبتأكيد صريح من الموظف.
   - كل القيود في معاملة واحدة + idemKey فريد: الضغط المتكرر/الانقطاع =
     نفس النتيجة من غير تسجيل مزدوج، وسباق ترقيم الإيصالات بيعيد المعاملة.
   نمط المحفظة الموثق (attendance/mark): PAYMENT(+W على الحصة) + ADJUSTMENT(−W
   بدون حصة) — الصافي على الرصيد صفر، والسداد متسجل على الحصة.
============================================================ */

type CollectBody = {
  studentId?: string;
  sessionId?: string;
  /** الكاش/التحويل المستلم من الطالب بالجنيه — 0 أو حذف = مفيش كاش (خصم محفظة بس) */
  cash?: number | string;
  /** وسيلة الجزء النقدي/التحويل — CASH افتراضي، وINSTAPAY/VODAFONE تحويل بالمبلغ */
  method?: string;
  /** تغطية المتبقي من محفظة الطالب — اختيار صريح، عمره ما بيتعمل تلقائيًا.
   *  لو الرصيد مش كفاية: صفر خصم جزئي، المتبقي يفضل مستحقًا (insufficientWallet في الرد). */
  coverFromWallet?: boolean;
  /** مبلغ محفظة صريح بالجنيه (لوحة التفاصيل) — بيتقص سيرفرًا على المتاح والمتبقي، من غير سحب على المكشوف */
  wallet?: number | string;
  /** إيداع الزيادة في محفظة الطالب — اختيار صريح (false/حذف = الزيادة ترجع له كاش) */
  addSurplusToWallet?: boolean;
  idemKey?: string;
};

type CollectResult = {
  due: number; sessionPaidBefore: number; cash: number; walletUsed: number;
  surplus: number; surplusToWallet: number; remaining: number;
  insufficientWallet: { available: number; shortfall: number } | null;
  balance: number; receipt: { id: string; number: string } | null;
  message: string; replay?: boolean;
};

/** بيجيب عملية مكررة بأي مفتاح من مفاتيح العملية + وصلها — للرد الموحد على الـretries */
async function findIdempotent(centerId: string, keys: string[]) {
  const existing = await db.studentTransaction.findFirst({
    where: { centerId, idemKey: { in: keys } },
    orderBy: { createdAt: "asc" },
    include: { receipt: { select: { id: true, number: true } } },
  });
  return existing;
}

export const POST = handler(async (req: Request): Promise<Response> => {
  const user = await requireCenterUser();
  rateLimit(`reception-collect:${user.id}`, 120, 60_000);
  if (!hasPermission(user, "RECORD_PAYMENT")) {
    throw new ApiError("تسجيل الدفعات محتاج صلاحية «تسجيل الدفعات» — كلّم المدير.", 403);
  }
  await requireModule(user.centerId, "finance", user);

  const body = await readJson<CollectBody>(req);
  const studentId = String(body.studentId ?? "");
  const sessionId = String(body.sessionId ?? "");
  if (!studentId || !sessionId) throw new ApiError("حدد الطالب والحصة.", 400);

  const cashEgp = Number(body.cash ?? 0);
  if (!Number.isFinite(cashEgp) || cashEgp < 0) throw new ApiError("مبلغ الكاش مش صحيح — أرقام موجبة بس.", 400);
  if (cashEgp > 100000) throw new ApiError("المبلغ ده كبير بشكل غير منطقي — راجعه تاني.", 400);
  const cashWanted = toPiastres(cashEgp);
  const method = ["CASH", "INSTAPAY", "VODAFONE"].includes(body.method ?? "") ? body.method! : "CASH";
  const coverFromWallet = body.coverFromWallet === true;
  const addSurplusToWallet = body.addSurplusToWallet === true;
  const walletEgpRaw = body.wallet == null || body.wallet === "" ? null : Number(body.wallet);
  if (walletEgpRaw != null && (!Number.isFinite(walletEgpRaw) || walletEgpRaw < 0 || walletEgpRaw > 100000)) {
    throw new ApiError("مبلغ المحفظة مش صحيح — أرقام موجبة بس.", 400);
  }
  if (!coverFromWallet && walletEgpRaw == null && cashWanted === 0) {
    throw new ApiError("اكتب مبلغ الكاش أو فعّل خصم المحفظة — مفيش حاجة تتحصّل.", 400);
  }

  const student = await db.student.findFirst({ where: { id: studentId, centerId: user.centerId } });
  if (!student) throw new ApiError("الطالب ده مش موجود في السنتر ده.", 404);

  // مصدر الحقيقة: صف الحضور نفسه — المستحق اللي السيرفر حاسبه وقت الرصد (بعد الإعفاءات)
  const att = await db.attendance.findUnique({
    where: { sessionId_studentId: { sessionId, studentId } },
    include: { session: { include: { group: { include: { subject: { select: { name: true } } } } } } },
  });
  if (!att || att.centerId !== user.centerId) throw new ApiError("مفيش حضور للطالب ده في الحصة دي — سجّل الحضور الأول.", 404);
  const due = att.charged ?? 0;
  const subjectName = att.session.group?.subject.name ?? "حصة";
  if (due <= 0) throw new ApiError(`مفيش مستحق على «${subjectName}» للطالب ده (حصة مفتوحة أو معفى).`, 400);

  const idemKey = (body.idemKey ?? "").trim().slice(0, 120) || `rc-${todayStr()}-${studentId.slice(-8)}-${sessionId.slice(-8)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const keys = [idemKey, `${idemKey}:w`, `${idemKey}:wa`, `${idemKey}:s`];

  // replay موحّد: أي مفتاح من العملية موجود → نفس النتيجة من غير تسجيل مزدوج
  const preReplay = await findIdempotent(user.centerId, keys);
  if (preReplay) {
    const balance = await db.studentTransaction.aggregate({ where: { studentId }, _sum: { amount: true } });
    const out: CollectResult = {
      due, sessionPaidBefore: due, cash: 0, walletUsed: 0, surplus: 0, surplusToWallet: 0, remaining: 0,
      insufficientWallet: null, balance: balance._sum.amount ?? 0,
      receipt: preReplay.receipt ? { id: preReplay.receipt.id, number: preReplay.receipt.number } : null,
      message: "العملية دي اتسجلت قبل كده بنفس المفتاح — مفيش تسجيل مزدوج ✅",
      replay: true,
    };
    return ok(out);
  }

  let result!: CollectResult;
  // نفس نمط POST /api/payments وreception/attend: سباق ترقيم الإيصالات على Postgres
  // (max+1 بين طلبات متزامنة) → إعادة المعاملة كاملة — idempotency بيمتص الـretry.
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      result = await db.$transaction(async (tx) => {
        // المدفوع سابقًا على الحصة دي — كل قيود PAYMENT المرتبطة (كاش/محفظة/تحويل)
        const paidAgg = await tx.studentTransaction.aggregate({
          where: { studentId, sessionId, type: "PAYMENT" },
          _sum: { amount: true },
        });
        const sessionPaidBefore = paidAgg._sum.amount ?? 0;
        const remaining = Math.max(due - sessionPaidBefore, 0);
        if (remaining <= 0) {
          throw new ApiError(`مستحق «${subjectName}» متحصّل خلاص (${toEGP(due)} ج) — مفيش حاجة تتحصّل تاني.`, 400);
        }

        // الرصيد الفعلي وقت التنفيذ — مش وقت عرض اللوحة
        const balAgg = await tx.studentTransaction.aggregate({ where: { studentId }, _sum: { amount: true } });
        const balance = balAgg._sum.amount ?? 0;

        // التقسيم سيرفرًا: الكاش الأول على المتبقي، والمحفظة بتغطي الباقي باختيار صريح
        const cashApplied = Math.min(cashWanted, remaining);
        const afterCash = remaining - cashApplied;
        // رصيد المحفظة المتاح للتحويل على الحصة دي — نفس معادلة attendance/mark الموثقة
        // (available = الرصيد + مستحق الحصة المتبقي): تحميل الحصة المكتوب في الليدجر
        // بيتغطى بالإيداع القديم، فبنرجّعه مؤقتًا. مفيش خلق فلوس: التحويل محصور
        // بالرصيد الفعّال، والديون القديمة بتقفله لو مفيش ائتلاف حقيقي.
        const walletAvail = Math.max(balance + remaining, 0);
        // مبلغ محفظة صريح (لوحة التفاصيل) = رقم كتبه الموظف بنفسه → بيتقص على المتاح
        // والمتبقي (حاجز أمان، مفيش سحب على المكشوف).
        // coverFromWallet (اللوحة الفورية) = نية تغطية كاملة → كامل المتبقي أو صفر:
        // الرصيد مش كفاية ⇒ صفر خصم جزئي، المتبقي يفضل مستحقًا (المواصفة §3 حالة 5).
        const walletWanted = walletEgpRaw != null ? toPiastres(walletEgpRaw) : (coverFromWallet ? afterCash : 0);
        const walletUsed = walletEgpRaw != null
          ? Math.min(walletWanted, walletAvail, afterCash)
          : (coverFromWallet && walletAvail >= afterCash && afterCash > 0 ? afterCash : 0);
        const insufficientWallet = walletEgpRaw == null && coverFromWallet && afterCash > 0 && walletAvail < afterCash
          ? { available: walletAvail, shortfall: afterCash - walletAvail }
          : null;
        const surplus = Math.max(cashWanted - remaining, 0); // زيادة الكاش عن المستحق — ترجع للطالب أو تُودع محفظته
        const surplusToWallet = addSurplusToWallet && surplus > 0 ? surplus : 0;

        let receipt: { id: string; number: string } | null = null;
        let cashTxnId: string | null = null;

        // ① قيد الكاش/التحويل على الحصة + إيصال تسلسلي
        if (cashApplied > 0) {
          const cashTxn = await tx.studentTransaction.create({
            data: {
              centerId: user.centerId, studentId, sessionId,
              type: "PAYMENT", amount: cashApplied, method,
              reason: `تحصيل فوري بعد الحضور — ${subjectName}`, createdBy: user.id,
              idemKey,
            },
          });
          cashTxnId = cashTxn.id;
          const last = await tx.receipt.findFirst({ where: { centerId: user.centerId }, orderBy: { seq: "desc" }, select: { seq: true } });
          const seq = (last?.seq ?? 0) + 1;
          const rcr = await tx.receipt.create({
            data: {
              centerId: user.centerId, seq, number: `RC-${String(seq).padStart(6, "0")}`,
              txnId: cashTxn.id, studentId, amount: cashApplied, method,
              balanceBefore: balance, balanceAfter: balance + cashApplied,
              sessionId, issuedBy: user.id, issuedByName: user.name,
              date: todayStr(),
            },
          });
          receipt = { id: rcr.id, number: rcr.number };
        }

        // ② خصم المحفظة الصريح — النمط الموثق: PAYMENT(+W على الحصة) + ADJUSTMENT(−W بدون حصة)
        if (walletUsed > 0) {
          await tx.studentTransaction.create({
            data: {
              centerId: user.centerId, studentId, sessionId,
              type: "PAYMENT", amount: walletUsed, method: "WALLET",
              reason: `سداد من محفظة C — ${subjectName}`, createdBy: user.id,
              idemKey: `${idemKey}:w`,
            },
          });
          await tx.studentTransaction.create({
            data: {
              centerId: user.centerId, studentId, sessionId: null,
              type: "ADJUSTMENT", amount: -walletUsed, method: "WALLET",
              reason: `خصم من محفظة C (رصيد سابق) — ${subjectName}`, createdBy: user.id,
              idemKey: `${idemKey}:wa`,
            },
          });
        }

        // ③ الزيادة المودَعة — قيد مستقل مرتبط بعملية التحصيل (refTxnId) ومش إيراد حصة
        if (surplusToWallet > 0) {
          await tx.studentTransaction.create({
            data: {
              centerId: user.centerId, studentId, sessionId: null,
              type: "ADJUSTMENT", amount: surplusToWallet, method: "CASH",
              reason: `إيداع الزيادة النقدية في محفظة الطالب — ${subjectName}`, createdBy: user.id,
              refTxnId: cashTxnId, idemKey: `${idemKey}:s`,
            },
          });
        }

        const balanceAfter = balance + cashApplied + surplusToWallet;
        const methodLabel = method === "CASH" ? "كاش" : method === "INSTAPAY" ? "انستاباي" : "فودافون كاش";
        const msgParts: string[] = [];
        if (cashApplied > 0) msgParts.push(`${methodLabel} ${toEGP(cashApplied)} ج`);
        if (walletUsed > 0) msgParts.push(`محفظة ${toEGP(walletUsed)} ج`);
        const message = [
          `تم التحصيل: ${msgParts.join(" + ") || "بدون مبالغ"} — ${subjectName}`,
          remaining - cashApplied - walletUsed > 0 ? `· المتبقي عليه ${toEGP(remaining - cashApplied - walletUsed)} ج` : "· سدّد بالكامل ✓",
          surplus > 0 ? (surplusToWallet > 0 ? `· الزيادة ${toEGP(surplus)} ج اتحوّلت لمحفظته` : `· الزيادة ${toEGP(surplus)} ج ترجع له كاش`) : "",
        ].filter(Boolean).join(" ");

        return {
          due, sessionPaidBefore, cash: cashApplied, walletUsed,
          surplus, surplusToWallet,
          remaining: remaining - cashApplied - walletUsed,
          insufficientWallet,
          balance: balanceAfter, receipt, message,
        } satisfies CollectResult;
      }, { timeout: 20000, maxWait: 10000 });
      break;
    } catch (e) {
      // المستحق متحصّل خلاص من نداء موازي — ردّ وديع مش غلط سيرفر
      if (e instanceof ApiError) throw e;
      const isP2002 = e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
      if (isP2002 && attempt < 3) continue; // سباق ترقيم إيصال — إعادة المعاملة كاملة
      if (isP2002) {
        const replay = await findIdempotent(user.centerId, keys);
        if (replay) {
          const balance = await db.studentTransaction.aggregate({ where: { studentId }, _sum: { amount: true } });
          return ok({
            due, sessionPaidBefore: due, cash: 0, walletUsed: 0, surplus: 0, surplusToWallet: 0, remaining: 0,
            insufficientWallet: null, balance: balance._sum.amount ?? 0,
            receipt: replay.receipt ? { id: replay.receipt.id, number: replay.receipt.number } : null,
            message: "العملية دي اتسجلت قبل كده بنفس المفتاح — مفيش تسجيل مزدوج ✅",
            replay: true,
          } satisfies CollectResult);
        }
      }
      throw e;
    }
  }

  await logAudit({
    user,
    action: AUDIT.PAYMENT_RECORDED,
    entity: "STUDENT_TRANSACTION",
    entityId: result.receipt?.id ?? `${studentId}:${sessionId}`,
    after: {
      student: student.name, session: subjectName, due: result.due,
      cash: result.cash, wallet: result.walletUsed, surplus: result.surplusToWallet,
      remaining: result.remaining, receipt: result.receipt?.number ?? null,
      instant: true,
    },
  }).catch(() => {});

  // إشعار الطالب بالبورتال — best-effort مش بيوصل للتحصيل
  void db.studentNotification.create({
    data: {
      centerId: user.centerId, studentId, type: "PAYMENT",
      title: "تحصيل فوري",
      body: `اتحصّل ${toEGP(result.cash + result.walletUsed)} ج — ${subjectName}. رصيدك دلوقتي ${toEGP(result.balance)} ج.`,
    },
  }).catch(() => {});

  return ok(result);
});
