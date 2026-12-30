import { db } from "@/lib/db";
import { ok, handler, readJson } from "@/lib/api";
import { requireCenterUser, rateLimit, ApiError } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { requireModule } from "@/lib/entitlements";
import { toEGP, todayStr } from "@/lib/normalize";
import { logAudit } from "@/lib/audit";
import { sendPushToStudents } from "@/lib/push";
import { getNegativeLimitPi, negativeLimitMessage } from "@/lib/wallet-limits";
import type { Tx } from "@/lib/finance";

export const dynamic = "force-dynamic";

/* ============================================================
   محفظة الطالب C (§3-§4 من مواصفة التطوير)
   ------------------------------------------------------------
   المحفظة = رصيد الليدجر (SUM StudentTransaction) — مفيش حقل رصيد مخزّن.
   الشحن والسحب والاسترداد للمحفظة كلها قيود حقيقية ذرّية idempotent:

   • add      شحن محفظة (نقد/فودافون/انستاباي) — PAYMENT موجب بدون حصة
                → بيدخل خزنة اليوم تلقائيًا (expectedCash بيعد PAYMENT CASH)
                → صلاحية RECORD_PAYMENT
   • withdraw صرف رصيد نقدي للطالب — REFUND سالب CASH (بيحسب cash-out تلقائيًا)
                → بيتطلب رصيد كافي → صلاحية REFUND_PAYMENT
   • settle   تسوية محفظة إدارية (جرد/تحويل) — ADJUSTMENT method SETTLEMENT
                → صلاحية ADJUST_BALANCE (مدير) — مش بتلمس سير الحضور/التحصيل العادي

   كل عملية: معاملة واحدة + idemKey فريد (Idempotency-Key) + تدقيق + إشعار طالب.
   ممنوع إجبار الطالب على شحن المحفظة — العملية اختيارية استثنائية.
============================================================ */

type WalletBody = {
  action?: "add" | "withdraw" | "settle";
  studentId?: string;
  amountEgp?: number | string;
  method?: string; // add: CASH | VODAFONE | INSTAPAY
  note?: string;
  direction?: "credit" | "debt"; // settle: تصفير رصيد زائد أو سداد مديونية جزئية
  idemKey?: string; // مفتاح عدم التكرار من العميل (حماية الدوس المتكرر)
};

const ADD_METHODS = ["CASH", "VODAFONE", "INSTAPAY"];

/** رصيد لحظي جوه الترانزاكشن (نفس منطق studentBalance لكن على الـclient المعطى) */
async function txBalance(tx: Tx, studentId: string): Promise<number> {
  const agg = await tx.studentTransaction.aggregate({ _sum: { amount: true }, where: { studentId } });
  return agg._sum.amount ?? 0;
}

async function notifyWallet(centerId: string, studentId: string, title: string, body: string, tag: string) {
  try {
    await db.studentNotification.create({ data: { centerId, studentId, type: "WALLET", title, body } });
    void sendPushToStudents(centerId, [studentId], { title, body, url: "/portal", tag }).catch(() => {});
  } catch { /* best-effort — الإشعار ممنوع يأثر على الفلوس */ }
}

export const GET = handler(async (req: Request) => {
  const user = await requireCenterUser();
  await requireModule(user.centerId, "finance", user);
  // سور الحماية: رصيد الطالب + آخر حركاته = بيانات مالية — صلاحية «عرض الحالة المالية»
  // بنود المالك 28/12 (بند ٥): شاشة المحفظة للمدير بس — الاستقبال والمدرس 403
  // (سداد الحصة العادي بيفضل شغال من مسار الحضور — اللي اتقفل شاشة المحفظة نفسها)
  if (user.role !== "MANAGER") {
    throw new ApiError("المحفظة للمدير بس — كلم مدير السنتر.", 403);
  }
  if (!hasPermission(user, "VIEW_STUDENT_FINANCIAL_STATUS")) {
    throw new ApiError("مش عندك صلاحية عرض المحافظ.", 403);
  }
  const url = new URL(req.url);
  // بنود المالك 28/12 (بند ٦): قايمة المحافظ لتاب «المحافظ» في الحسابات —
  // المحفظة = رصيد الليدجر (مجموع StudentTransaction) مش حقل مخزّن
  if (url.searchParams.get("list") === "1") {
    const q = String(url.searchParams.get("q") ?? "").trim();
    const whereStudent = {
      centerId: user.centerId,
      status: "ACTIVE" as const,
      ...(q ? { OR: [{ name: { contains: q } }, { code: { contains: q } }] } : {}),
    };
    // الإجماليات على مستوى السنتر كلها (قبل البحث) — عشان العد والإجمالي يطلعوا صادقين
    const allSums = await db.studentTransaction.groupBy({
      by: ["studentId"],
      _sum: { amount: true },
      where: { centerId: user.centerId },
    });
    let total = 0;
    let withBalance = 0;
    const allMap = new Map<string, number>();
    for (const s of allSums) {
      const v = s._sum.amount ?? 0;
      if (v !== 0) { total += v; withBalance += 1; }
      allMap.set(s.studentId, v);
    }
    // الصفوف الظاهرة — بحث بالاسم/الكود + قصّ معقول للعرض
    const students = await db.student.findMany({
      where: whereStudent,
      select: { id: true, name: true, code: true, grade: { select: { name: true } } },
      orderBy: { name: "asc" },
      take: 400,
    });
    const rows = students
      .map((s) => ({ id: s.id, name: s.name, code: s.code, grade: s.grade?.name ?? null, balance: allMap.get(s.id) ?? 0 }))
      .filter((r) => r.balance !== 0)
      .slice(0, 200);
    return ok({ rows, total, withBalance });
  }
  const studentId = String(url.searchParams.get("studentId") ?? "");
  if (!studentId) throw new ApiError("محتاج studentId.", 400);
  const student = await db.student.findFirst({
    where: { id: studentId, centerId: user.centerId },
    select: {
      id: true, name: true, code: true,
      // بند ٦ من برومبت الإصلاح: شارة المجموعة في هيدر البانل — مجموعاته النشطة
      registrations: {
        where: { status: "ACTIVE" },
        select: { group: { select: { name: true, subject: { select: { name: true } } } } },
      },
    },
  });
  if (!student) throw new ApiError("الطالب مش موجود.", 404);
  const balance = await db.studentTransaction.aggregate({ _sum: { amount: true }, where: { studentId } });
  // بند ٢ (٣٠ ديسمبر): «مستحق فوق الحد» — الفرق اللي عدّى حد السالب المسموح.
  // قيمة محسوبة من الرصيد (مش قيد مخزّن): أول ما الرصيد يتشحن بتقل وتتصفر تلقائيًا.
  const negativeLimitPi = await getNegativeLimitPi(user.centerId);
  const balPi = balance._sum.amount ?? 0;
  const overLimitPi = Math.max(-balPi - negativeLimitPi, 0);
  const recent = await db.studentTransaction.findMany({
    where: { studentId, type: { in: ["PAYMENT", "REFUND", "ADJUSTMENT"] } },
    orderBy: { createdAt: "desc" },
    take: 12,
    select: { id: true, type: true, amount: true, method: true, reason: true, createdAt: true, sessionId: true },
  });
  return ok({
    student: { id: student.id, name: student.name, code: student.code },
    // بند ٦: شارة المجموعة في الهيدر — «مادة — مجموعة» لكل مجموعة نشطة
    groups: student.registrations.map((r) => `${r.group.subject.name} — ${r.group.name}`),
    balance: balPi,
    // بند ٢: المستحق فوق الحد — يظهر أحمر في كشف الطالب وآخر العمليات
    negativeLimitPi,
    overLimitPi,
    recent,
  });
});

export const POST = handler(async (req: Request) => {
  const user = await requireCenterUser();
  await requireModule(user.centerId, "finance", user);
  // بنود المالك 28/12 (بند ٥): كل عمليات المحفظة للمدير بس سيرفريًا —
  // ده بيقفل السحب كمان للاستقبال؛ لو المالك عايز الاستقبال يسحب يرجع في سطر واحد
  if (user.role !== "MANAGER") {
    throw new ApiError("عمليات المحفظة للمدير بس — كلم مدير السنتر.", 403);
  }
  const body = await readJson<WalletBody>(req);
  const action = body.action;
  if (action !== "add" && action !== "withdraw" && action !== "settle") throw new ApiError("عملية غير معروفة.", 400);

  // حماية إيقاع — عمليات المحفظة نادرة لكن من غير تكرار عنيف
  rateLimit(`wallet:${user.id}`, 30, 60_000);

  const studentId = String(body.studentId ?? "");
  const student = await db.student.findFirst({ where: { id: studentId, centerId: user.centerId }, select: { id: true, name: true, code: true } });
  if (!student) throw new ApiError("الطالب مش موجود.", 404);

  const amount = Math.round(Number(body.amountEgp) * 100);
  if (!Number.isFinite(amount) || amount <= 0) throw new ApiError("اكتب مبلغ صحيح أكبر من صفر.", 400);
  // بنود المالك 28/12 (بند ٤-ز) — «أقصى حاجة ينزل عنها ٥٠٠٠»:
  // القراءة (أ) المنفذة: سقف العملية الواحدة = ٥٠٠٠ ج (ثابت واحد في المكان ده بس).
  // القراءة (ب) المفتوحة للمالك: أرضية الرصيد بعد أي عملية مينفعش تنزل عن ٥٠٠٠ ج —
  //   لو قالها، الفحص هنا سطر واحد: (balance - amount) < FLOOR_WALLET_PI → رفض بنفس الرسالة.
  const MAX_WALLET_OP_PI = 5000_00;
  if (amount > MAX_WALLET_OP_PI) throw new ApiError("أقصى مبلغ للعملية الواحدة 5,000 ج.", 422);

  // مفتاح عدم التكرار — نفس مفتاح العميل = نفس النتيجة (حماية من الدوس المتكرر)
  const bodyIdem = String(body.idemKey ?? "").trim();
  const headerIdem = (req.headers.get("idempotency-key") ?? "").trim();
  const idem = bodyIdem || headerIdem;
  const idemKey = idem
    ? `wallet:${user.centerId}:${action}:${studentId}:${idem}`
    : null;

  // الصلاحيات — فحص سيرفر حقيقي
  // بنود المالك 28/12 (بند ٤-و): الشحن للمدير بس — الاستقبال بياخد 403 برسالة واضحة
  if (action === "add" && user.role !== "MANAGER") {
    throw new ApiError("شحن المحفظة للمدير بس — كلم مدير السنتر.", 403);
  }
  if (action === "withdraw" && !hasPermission(user, "REFUND_PAYMENT")) {
    throw new ApiError("صرف الرصيد النقدي محتاج صلاحية «الاسترداد» — كلم مدير السنتر.", 403);
  }
  if (action === "settle" && !hasPermission(user, "ADJUST_BALANCE")) {
    throw new ApiError("تسوية المحفظة للمدير بس.", 403);
  }

  const method = action === "add" ? (ADD_METHODS.includes(String(body.method ?? "")) ? String(body.method) : "CASH") : action === "withdraw" ? "CASH" : "SETTLEMENT";
  const note = String(body.note ?? "").trim().slice(0, 200) || (action === "add" ? "شحن محفظة C" : action === "withdraw" ? "صرف رصيد نقدي من المحفظة" : "تسوية محفظة إدارية");

  const result = await db.$transaction(async (tx) => {
    // إعادة التشغيل — نفس المفتاح رجّع نفس النتيجة
    if (idemKey) {
      const existing = await tx.studentTransaction.findFirst({
        where: { centerId: user.centerId, idemKey },
        select: { id: true, amount: true, createdAt: true },
      });
      if (existing) {
        const bal = await txBalance(tx, studentId);
        return { txnId: existing.id, amount: existing.amount, balanceAfter: bal, receipt: null as null | { id: string; number: string }, replayed: true };
      }
    }

    const balanceBefore = await txBalance(tx, studentId);

    // بند ٨: حد السالب المسموح — السحب والتسوية الدينية مينفعش يعديوا الحد
    // برسالة «وصل لحد السالب المسموح» — من غير ما نمنع عملية الزيادة المشروعة.
    const negativeLimitPi = await getNegativeLimitPi(user.centerId);
    if (balanceBefore - amount < -negativeLimitPi) {
      throw new ApiError(negativeLimitMessage(negativeLimitPi), 422);
    }

    if (action === "add") {
      // PAYMENT موجب بدون حصة = فلوس داخلة الخزنة + رصيد الطالب بيزيد بنفس القيد
      const txn = await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId, sessionId: null,
          type: "PAYMENT", amount, method,
          reason: note, createdBy: user.id,
          ...(idemKey ? { idemKey } : {}),
        },
        select: { id: true },
      });
      // إيصال للعمليات النقدية فقط (فودافون/انستاباي مش كاش خزنة)
      let receipt: { id: string; number: string } | null = null;
      if (method === "CASH") {
        const last = await tx.receipt.findFirst({ where: { centerId: user.centerId }, orderBy: { seq: "desc" }, select: { seq: true } });
        const seq = (last?.seq ?? 0) + 1;
        const rcr = await tx.receipt.create({
          data: {
            centerId: user.centerId, seq, number: `RC-${String(seq).padStart(6, "0")}`,
            txnId: txn.id, studentId, amount, method: "CASH",
            balanceBefore, balanceAfter: balanceBefore + amount,
            sessionId: null, issuedBy: user.id, issuedByName: user.name,
            date: todayStr(),
          },
        });
        receipt = { id: rcr.id, number: rcr.number };
      }
      return { txnId: txn.id, amount, balanceAfter: balanceBefore + amount, receipt, replayed: false };
    }

    if (action === "withdraw") {
      // صرف رصيد نقدي — لازم رصيد كافي (الرصيد موجب = ائتمان للطالب)
      if (balanceBefore < amount) {
        throw new ApiError(`الرصيد مش كافي للصرف — المتاح ${toEGP(Math.max(balanceBefore, 0))} ج فقط.`, 422);
      }
      const txn = await tx.studentTransaction.create({
        data: {
          centerId: user.centerId, studentId, sessionId: null,
          type: "REFUND", amount: -amount, method: "CASH",
          reason: note, createdBy: user.id,
          ...(idemKey ? { idemKey } : {}),
        },
        select: { id: true },
      });
      return { txnId: txn.id, amount: -amount, balanceAfter: balanceBefore - amount, receipt: null, replayed: false };
    }

    // settle — تسوية إدارية: تصفير ائتمان أو سداد مديونية جزئية، بدون حركة خزنة
    const signed = body.direction === "debt" ? amount : -amount;
    if (body.direction !== "debt" && balanceBefore < amount) {
      throw new ApiError(`الرصيد مش كافي للتسوية — المتاح ${toEGP(Math.max(balanceBefore, 0))} ج فقط.`, 422);
    }
    if (body.direction === "debt" && balanceBefore > -amount && balanceBefore > 0) {
      throw new ApiError("الطالب معندهوش مديونية لتسويتها.", 422);
    }
    const txn = await tx.studentTransaction.create({
      data: {
        centerId: user.centerId, studentId, sessionId: null,
        type: "ADJUSTMENT", amount: signed, method: "SETTLEMENT",
        reason: note, createdBy: user.id,
        ...(idemKey ? { idemKey } : {}),
      },
      select: { id: true },
    });
    return { txnId: txn.id, amount: signed, balanceAfter: balanceBefore + signed, receipt: null, replayed: false };
  });

  await logAudit({
    user,
    action: action === "add" ? "شحن محفظة طالب" : action === "withdraw" ? "صرف نقدي من محفظة طالب" : "تسوية محفظة طالب",
    entity: "STUDENT_TRANSACTION", entityId: result.txnId,
    after: { student: student.code, amount: result.amount, balanceAfter: result.balanceAfter, method, note },
    reason: note,
  });

  const after = result.balanceAfter;
  const amountLabel = toEGP(Math.abs(result.amount));
  const title = action === "add" ? "شحن محفظة" : action === "withdraw" ? "صرف من المحفظة" : "تسوية محفظة";
  const bodyMsg = action === "add"
    ? `اتشحن ${amountLabel} ج في محفظتك ${method === "CASH" ? "نقدًا" : method === "VODAFONE" ? "عن طريق فودافون كاش" : "عن طريق انستاباي"} — رصيدك بقى ${toEGP(after).toLocaleString("en-EG")} ج.`
    : action === "withdraw"
      ? `اتصرف ${amountLabel} ج من محفظتك نقدًا — رصيدك الحالي ${toEGP(after).toLocaleString("en-EG")} ج.`
      : `تمت تسوية إدارية على محفظتك بمقدار ${amountLabel} ج — رصيدك الحالي ${toEGP(after).toLocaleString("en-EG")} ج.`;
  void notifyWallet(user.centerId, studentId, title, bodyMsg, `wallet-${result.txnId}`);

  return ok({
    ok: true,
    action,
    txnId: result.txnId,
    amount: result.amount,
    balanceBefore: after - result.amount,
    balanceAfter: after,
    receipt: result.receipt,
    replayed: result.replayed,
  }, { status: 200 });
});
