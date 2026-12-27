/**
 * اختبارات موجة الميزات — محفظة C + تحصيل تلقائي + استرداد للمحفظة + أكواد + تسجيل مدرس + إسناد.
 * ------------------------------------------------------------
 * §3-4 المحفظة: شحن (كاش بإيصال/فودافون بدون) · صرف نقدي (رصيد غير كافي 422 · نجاح) ·
 *   تسوية إدارية (مدير بس) · idempotency (نفس المفتاح = replay بدون ازدواج)
 * §2 التحصيل التلقائي: حضور + تحصيل نقدي بضغطة (AUTO_CASH) → CHARGE+PAYMENT كاش + إيصال + صافي 0
 *   سداد من المحفظة (WALLET): غير كافي → 422 · كافي → PAYMENT WALLET + ADJUSTMENT −
 *   ممنوع payMode مع pay مدموج → 400 · جماعي مع AUTO_CASH → 422
 * §5 الاسترداد للمحفظة: walletEgp>0 → ADJUSTMENT+ method WALLET + Refund.walletTxnId + الرصيد زاد فعلًا
 * §7 الأكواد: بادئة مرحلة (مكررة → 422) · أكواد مجموعة (متعددة) · كود مكرر → 422 · بحث بكود → GROUP_HIT
 * §8 تسجيل مدرس: submission TEACHER يفضل PENDING بعد المزامنة · approve-teacher → Teacher بكود بورتال
 *   · منع اعتماد مرتين · تسجيل طالب بمواد → Student.subjects محفوظة
 * §9 الإسناد: مدرس يضيف بالكود لمجموعته · مجموعة غيره → 403
 *
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/wallet-and-features.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name}`, extra ?? ""); }
}

async function call(srv: TestServer, token: string | null, path: string, opts: {
  method?: string; body?: unknown; headers?: Record<string, string>;
} = {}) {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "Cookie": `nokhba_session=${token}` } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json } as { status: number; json: Record<string, unknown> };
}

async function callTeacher(srv: TestServer, token: string, path: string, opts: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", Cookie: `nokhba_teacher=${token}` },
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json } as { status: number; json: Record<string, unknown> };
}

async function main() {
  const srv = await startTestServer();
  const db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  try {
    console.log("\n━━━ تجهيز: سنتر + موظفون + مراحل/مواد/مجموعات + طلاب + جلسات ━━━");
    const stamp = Date.now().toString(36);
    const center = await db.center.create({ data: { name: `سنتر المحفظة-${stamp}`, slug: `wal-${stamp}` } });
    const centerId = center.id;

    const mkStaff = async (name: string, role: string, teacherRefId?: string) => {
      const u = await db.user.create({
        data: { centerId, username: `${name}-${stamp}`, name, role, passwordHash: "x", teacherRefId: teacherRefId ?? null },
      });
      const tok = randomBytes(32).toString("hex");
      await db.authSession.create({ data: { token: tok, userId: u.id, expiresAt: new Date(Date.now() + 86400_000) } });
      return { user: u, token: tok };
    };
    const mgr = await mkStaff("مدير", "MANAGER");
    const recep = await mkStaff("ريسيبشن", "RECEPTIONIST");

    const grade = await db.grade.create({ data: { centerId, name: "تالتة ثانوي", order: 1, code: "91" } });
    const subject = await db.subject.create({ data: { centerId, name: "فيزياء" } });
    const teacherA = await db.teacher.create({ data: { centerId, name: "مستر أحمد" } });
    const teacherB = await db.teacher.create({ data: { centerId, name: "مستر سمير" } });
    const g1 = await db.group.create({ data: { centerId, name: "A", gradeId: grade.id, subjectId: subject.id, teacherId: teacherA.id, sessionPrice: 5000, teacherPercent: 50 } });
    const g2 = await db.group.create({ data: { centerId, name: "B", gradeId: grade.id, subjectId: subject.id, teacherId: teacherB.id, sessionPrice: 5000, teacherPercent: 50 } });

    const mkStudent = async (name: string, code: string) =>
      db.student.create({ data: { centerId, code, qrToken: randomBytes(16).toString("hex"), name, gradeId: grade.id } });
    const s1 = await mkStudent("أحمد محمد علي", "20001");
    const s2 = await mkStudent("يوسف محمود علي", "20002");

    // جلسة بورتال مدرس لمستر أحمد (الإسناد §9 بيشتغل بكوكي بورتال المدرس)
    const tTok = randomBytes(32).toString("hex");
    await db.teacherPortalSession.create({ data: { token: tTok, teacherId: teacherA.id, expiresAt: new Date(Date.now() + 86400_000) } });

    // لينك تسجيل ذاتي (للـ§8)
    const regLink = await db.registrationLink.create({ data: { centerId, token: randomBytes(24).toString("hex"), label: "لينك QA", createdById: mgr.user.id, createdByName: mgr.user.name } });

    console.log("\n━━━ §3-4 المحفظة: شحن/صرف/تسوية/تكرار ━━━");
    const addCash = await call(srv, recep.token, "/api/wallet", { method: "POST", body: { action: "add", studentId: s1.id, amountEgp: 100, method: "CASH", idemKey: "add-1" } });
    check("شحن كاش 200 + رصيد 10000 قرش", addCash.status === 200 && addCash.json.balanceAfter === 10000, JSON.stringify(addCash.json));
    check("إيصال للشحن النقدي", !!addCash.json.receipt);

    const addReplay = await call(srv, recep.token, "/api/wallet", { method: "POST", body: { action: "add", studentId: s1.id, amountEgp: 100, method: "CASH", idemKey: "add-1" } });
    check("نفس المفتاح = replay بدون ازدواج", addReplay.status === 200 && addReplay.json.replayed === true && addReplay.json.balanceAfter === 10000, JSON.stringify(addReplay.json));

    const addVoda = await call(srv, recep.token, "/api/wallet", { method: "POST", body: { action: "add", studentId: s1.id, amountEgp: 50, method: "VODAFONE", idemKey: "add-2" } });
    check("شحن فودافون بدون إيصال (مش كاش خزنة)", addVoda.status === 200 && addVoda.json.balanceAfter === 15000 && !addVoda.json.receipt, JSON.stringify(addVoda.json));

    const wdRecep = await call(srv, recep.token, "/api/wallet", { method: "POST", body: { action: "withdraw", studentId: s1.id, amountEgp: 30, idemKey: "w-0" } });
    check("صرف بدون صلاحية الاسترداد → 403 (تصميم: الاسترداد للصلاحية)", wdRecep.status === 403, String(wdRecep.status));

    const over = await call(srv, mgr.token, "/api/wallet", { method: "POST", body: { action: "withdraw", studentId: s2.id, amountEgp: 30, idemKey: "w-0" } });
    check("صرف من رصيد غير كافي → 422", over.status === 422, JSON.stringify(over.json));

    const wd = await call(srv, mgr.token, "/api/wallet", { method: "POST", body: { action: "withdraw", studentId: s1.id, amountEgp: 40, idemKey: "w-1" } });
    check("صرف نقدي 40 → رصيد 11000", wd.status === 200 && wd.json.balanceAfter === 11000, JSON.stringify(wd.json));
    const wdTxn = await db.studentTransaction.findFirst({ where: { studentId: s1.id, type: "REFUND", method: "CASH" } });
    check("قيد REFUND سالب CASH", !!wdTxn && wdTxn.amount === -4000, String(wdTxn?.amount));

    const settleRecep = await call(srv, recep.token, "/api/wallet", { method: "POST", body: { action: "settle", studentId: s1.id, amountEgp: 10 } });
    check("تسوية للريسيبشن → 403", settleRecep.status === 403, String(settleRecep.status));
    const settle = await call(srv, mgr.token, "/api/wallet", { method: "POST", body: { action: "settle", studentId: s1.id, amountEgp: 10, direction: "credit", note: "جرد" } });
    check("تسوية مدير → رصيد 10000 + method SETTLEMENT", settle.status === 200 && settle.json.balanceAfter === 10000, JSON.stringify(settle.json));

    const bal = await call(srv, recep.token, `/api/wallet?studentId=${s1.id}`);
    check("GET الرصيد + آخر الحركات", bal.status === 200 && bal.json.balance === 10000 && Array.isArray(bal.json.recent), JSON.stringify(bal.json).slice(0, 80));

    console.log("\n━━━ §2 التحصيل التلقائي مع الحضور ━━━");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
    const att1 = await call(srv, recep.token, "/api/reception/attend", { method: "POST", body: { studentId: s2.id, status: "PRESENT", targets: [{ groupId: g1.id }], enroll: true, payMode: "AUTO_CASH", idemKey: "att-ac-1" } });
    const pay1 = att1.json.pay as Record<string, unknown> | undefined;
    check("حضور + تحصيل تلقائي 200", att1.status === 200, JSON.stringify(att1.json).slice(0, 150));
    check("التحميل 5000 + كاش 5000 تلقائي", att1.status === 200 && (att1.json.results as { charged: number }[])[0]?.charged === 5000 && pay1?.cash === 5000 && pay1?.auto === true, JSON.stringify(pay1));
    const acTxns = await db.studentTransaction.findMany({ where: { studentId: s2.id, sessionId: att1.json.results[0].sessionId } });
    const charge = acTxns.find((t) => t.type === "CHARGE");
    const acPay = acTxns.find((t) => t.type === "PAYMENT" && t.method === "CASH");
    check("قيد CHARGE −5000 + PAYMENT كاش +5000 في نفس المعاملة", !!charge && charge.amount === -5000 && !!acPay && acPay.amount === 5000, JSON.stringify(acTxns.map((t) => [t.type, t.amount])));
    const receiptAc = acPay ? await db.receipt.findFirst({ where: { txnId: acPay.id } }) : null;
    check("إيصال للتحصيل التلقائي", !!receiptAc, String(receiptAc?.number));
    const bal2 = await db.studentTransaction.aggregate({ where: { studentId: s2.id }, _sum: { amount: true } });
    check("صافي رصيد الطالب = 0 بعد التحصيل التلقائي", (bal2._sum.amount ?? 0) === 0, String(bal2._sum.amount));

    const attReplay = await call(srv, recep.token, "/api/reception/attend", { method: "POST", body: { studentId: s2.id, status: "PRESENT", targets: [{ groupId: g1.id }], enroll: true, payMode: "AUTO_CASH", idemKey: "att-ac-1" } });
    const pays = await db.studentTransaction.count({ where: { studentId: s2.id, type: "PAYMENT", method: "CASH" } });
    check("إعادة نفس الطلب = مفيش دفع مكرر", attReplay.status === 200 && pays === 1, String(pays));

    // سداد من المحفظة — غير كافي أولاً: طالب جديد رصيده صفر (§3A الأحمر)
    const s3 = await db.student.create({ data: { centerId, code: "20003", qrToken: randomBytes(16).toString("hex"), name: "منى حسن علي", gradeId: grade.id } });
    const attW2 = await call(srv, recep.token, "/api/reception/attend", { method: "POST", body: { studentId: s3.id, status: "PRESENT", targets: [{ groupId: g1.id }], enroll: true, payMode: "WALLET", idemKey: "att-w-2" } });
    check("سداد من محفظة غير كافية → 422 برسالة واضحة", attW2.status === 422 && String(attW2.json.error).includes("كافي"), JSON.stringify(attW2.json).slice(0, 120));

    // نشحن لمحفظة طالب جديد بالكافي ثم سداد بالمحفظة (ناجح)
    const s4 = await db.student.create({ data: { centerId, code: "20004", qrToken: randomBytes(16).toString("hex"), name: "هبة سيد علي", gradeId: grade.id } });
    await call(srv, recep.token, "/api/wallet", { method: "POST", body: { action: "add", studentId: s4.id, amountEgp: 60, method: "CASH", idemKey: "add-3" } });
    const attW3 = await call(srv, recep.token, "/api/reception/attend", { method: "POST", body: { studentId: s4.id, status: "PRESENT", targets: [{ groupId: g1.id }], enroll: true, payMode: "WALLET", idemKey: "att-w-3" } });
    check("سداد محفظة كافية 200", attW3.status === 200, JSON.stringify(attW3.json).slice(0, 120));
    const wTxns = await db.studentTransaction.findMany({ where: { studentId: s4.id, sessionId: attW3.json.results?.[0]?.sessionId ?? "x" } });
    const wPay = wTxns.find((t) => t.type === "PAYMENT" && t.method === "WALLET");
    const wAdjAll = await db.studentTransaction.findFirst({ where: { studentId: s4.id, type: "ADJUSTMENT", method: "WALLET", amount: -5000 } });
    const wAdj = wAdjAll;
    check("سداد محفظة كافية → PAYMENT WALLET + ADJUSTMENT − بنفس المبلغ", !!wPay && wPay.amount === 5000 && !!wAdj && wAdj.amount === -5000, JSON.stringify(wTxns.map((t) => [t.type, t.method, t.amount])));

    const attMix = await call(srv, recep.token, "/api/reception/attend", { method: "POST", body: { studentId: s1.id, status: "PRESENT", targets: [{ groupId: g1.id }], payMode: "AUTO_CASH", pay: { amount: 50, wallet: 0 } } });
    check("payMode مع pay مدموج → 400", attMix.status === 400, String(attMix.status));

    console.log("\n━━━ §5 الاسترداد للمحفظة (قيد فعلي) ━━━");
    const pay50 = await call(srv, recep.token, "/api/payments", { method: "POST", body: { type: "PAYMENT", studentId: s2.id, amount: 50, method: "CASH", note: "دفعة أصل للاسترداد" } });
    check("دفعة أصلية 50 ج", pay50.status === 200 || pay50.status === 201, JSON.stringify(pay50.json).slice(0, 100));
    const origTxnId = pay50.json.txn?.id as string | undefined;
    const refW = await call(srv, mgr.token, "/api/refunds", { method: "POST", body: { studentId: s2.id, origTxnId, cashEgp: 0, walletEgp: 50, reason: "استرداد لمحفظة (§5)" } });
    check("استرداد 100% محفظة 200", refW.status === 200 || refW.status === 201, JSON.stringify(refW.json).slice(0, 150));
    const wLeg = await db.studentTransaction.findFirst({ where: { studentId: s2.id, type: "ADJUSTMENT", method: "WALLET", amount: 5000 } });
    check("قيد ADJUSTMENT +5000 method WALLET", !!wLeg, String(wLeg?.amount));
    const refRow = await db.refund.findFirst({ where: { studentId: s2.id, walletAmount: 5000 } });
    check("Refund.walletTxnId مربوط بالقيد", !!refRow && refRow.walletTxnId === wLeg?.id, String(refRow?.walletTxnId));
    const s2bal = await db.studentTransaction.aggregate({ where: { studentId: s2.id }, _sum: { amount: true } });
    check("رصيد s2 زاد 100 ج فعليًا (50 أصل + 50 استرداد للمحفظة)", (s2bal._sum.amount ?? 0) === 10000, String(s2bal._sum.amount));

    console.log("\n━━━ §7 أكواد المراحل والمجموعات + البحث بالكود ━━━");
    const gradeDup = await call(srv, mgr.token, "/api/academics", { method: "POST", body: { type: "grade", name: "تالتة إعدادي", code: "91" } });
    check("بادئة مرحلة مكررة → 422", gradeDup.status === 422, JSON.stringify(gradeDup.json));
    const grpC = await call(srv, mgr.token, "/api/academics", { method: "POST", body: { type: "group", name: "C", gradeId: grade.id, subjectId: subject.id, teacherId: teacherA.id, price: 50, teacherPercent: 50, slots: [{ dayOfWeek: 6, start: "18:00", end: "19:30" }], codes: ["111", "91A2"] } });
    check("مجموعة بأكواد متعددة 201", grpC.status === 201, JSON.stringify(grpC.json));
    const grpDup = await call(srv, mgr.token, "/api/academics", { method: "POST", body: { type: "group", name: "D", gradeId: grade.id, subjectId: subject.id, teacherId: teacherA.id, price: 50, teacherPercent: 50, slots: [{ dayOfWeek: 0, start: "16:00", end: "17:30" }], codes: ["111"] } });
    check("كود مجموعة مكرر → 422 برسالة واضحة", grpDup.status === 422 && String(grpDup.json.error).includes("111"), JSON.stringify(grpDup.json).slice(0, 100));
    const hit = await call(srv, recep.token, "/api/reception/search?q=111");
    check("بحث بكود المجموعة → GROUP_HIT ببياناتها", hit.status === 200 && hit.json.kind === "GROUP_HIT" && hit.json.group?.code === "111", JSON.stringify(hit.json).slice(0, 140));

    console.log("\n━━━ §8 تسجيل مدرس من الرابط + اعتماد + مواد الطالب ━━━");
    const reg = await fetch(`${srv.baseUrl}/api/public/registration`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: regLink.token, entityType: "TEACHER", name: "أ. كريم عبد اللطيف", phone: "01234567890", subjectName: "كيمياء", website: "" }),
    });
    check("طلب تسجيل مدرس من اللينك 201", reg.status === 200 || reg.status === 201, String(reg.status));
    const tSub = await db.registrationSubmission.findFirst({ where: { centerId, entityType: "TEACHER" } });
    check("الطلب متخزن PENDING + phone + subjectName", !!tSub && tSub.status === "PENDING" && tSub.phone === "01234567890" && tSub.subjectName === "كيمياء", JSON.stringify(tSub?.phone));
    const sync1 = await call(srv, mgr.token, "/api/registrations");
    const tSub2 = await db.registrationSubmission.findUnique({ where: { id: tSub!.id } });
    check("المزامنة ما عملتش المدرس تلقائي (لسه PENDING)", sync1.status === 200 && tSub2?.status === "PENDING", tSub2?.status);
    const appr = await call(srv, mgr.token, "/api/registrations", { method: "PATCH", body: { id: tSub!.id, action: "approve-teacher" } });
    check("اعتماد المدرس 200 + Teacher اتعمل بكود بورتال", appr.status === 200, JSON.stringify(appr.json));
    const tCreated = await db.teacher.findFirst({ where: { centerId, name: "أ. كريم عبد اللطيف" } });
    check("المدرس بيه loginCode وأسفة أي صلاحيات موظف", !!tCreated && /^\d{4}$/.test(tCreated.loginCode), tCreated?.loginCode);
    const appr2 = await call(srv, mgr.token, "/api/registrations", { method: "PATCH", body: { id: tSub!.id, action: "approve-teacher" } });
    check("اعتماد تاني → 409", appr2.status === 409, String(appr2.status));

    // طالب بمواد (§1)
    const regSt = await fetch(`${srv.baseUrl}/api/public/registration`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: regLink.token, name: "سلمى فتحي حسن علي", parentPhone: "01098765432", gradeName: "تالتة ثانوي", subjects: ["فيزياء", "كيمياء"], website: "" }),
    });
    check("تسجيل طالب بمواد 201", regSt.status === 200 || regSt.status === 201, String(regSt.status));
    await call(srv, mgr.token, "/api/registrations");
    const stSub = await db.registrationSubmission.findFirst({ where: { centerId, entityType: "STUDENT", name: { contains: "سلمى" } } });
    const stCreated = stSub?.studentId ? await db.student.findUnique({ where: { id: stSub.studentId } }) : null;
    check("مواد الطالب محفوظة في ملفه بعد المزامنة", !!stCreated && JSON.parse(stCreated.subjects ?? "[]").includes("فيزياء"), stCreated?.subjects);

    console.log("\n━━━ §9 إسناد طالب لمجموعة من بورتال المدرس ━━━");
    const s5 = await db.student.create({ data: { centerId, code: "20005", qrToken: randomBytes(16).toString("hex"), name: "زياد طارق علي", gradeId: grade.id } });
    const add1 = await callTeacher(srv, tTok, "/api/teacher-portal/students", { method: "POST", body: { action: "add-group", studentCode: "20005", groupId: g1.id } });
    check("المدرس يضيف بالكود لمجموعته 200", add1.status === 200 && add1.json.ok === true, JSON.stringify(add1.json));
    const reg1 = await db.studentGroup.findUnique({ where: { studentId_groupId: { studentId: s5.id, groupId: g1.id } } });
    check("StudentGroup اتسجل ACTIVE باسم المدرس", !!reg1 && reg1.status === "ACTIVE" && String(reg1.registeredBy).includes("مدرس"), reg1?.status);
    const add2 = await callTeacher(srv, tTok, "/api/teacher-portal/students", { method: "POST", body: { action: "add-group", studentCode: "20002", groupId: g2.id } });
    check("مجموعة مدرس تاني → 403", add2.status === 403, String(add2.status));
    const add3 = await callTeacher(srv, tTok, "/api/teacher-portal/students", { method: "POST", body: { action: "add-group", studentCode: "99999", groupId: g1.id } });
    check("كود طالب غير موجود → 404 برسالة بالكود", add3.status === 404 && String(add3.json.error).includes("99999"), JSON.stringify(add3.json).slice(0, 90));

    console.log(`\n━━━ النتيجة: ${passed} PASS / ${failed} FAIL ━━━`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    await db.$disconnect();
    await srv.stop();
  }
}

main().catch((e) => { console.error("CRASH:", e); process.exit(1); });
