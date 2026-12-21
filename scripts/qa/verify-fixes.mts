// scripts/qa/verify-fixes.mts — تحقق شامل من إصلاحات: امتحانات/واجبات/كويزات + جلسات خاصة + إشعارات
// تشغيل: npx tsx scripts/qa/verify-fixes.mts
import { PrismaClient } from "@prisma/client";

const BASE = process.env.QA_BASE ?? "http://127.0.0.1:4311";
const db = new PrismaClient({ datasources: { db: { url: "file:/home/z/my-project/qa/staging.db" } } });
const creds = (await import("/home/z/my-project/qa/staging-credentials.json", { with: { type: "json" } })).default;

let passed = 0, failed = 0;
const fails: string[] = [];
const tokens: Record<string, string> = {}; // cookieName -> "name=value"
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; fails.push(`${name} ${detail}`); console.log(`  ✗ ${name} ${detail}`); }
}

async function api(path: string, opts: RequestInit & { cookie?: string } = {}, cookieName = "nokhba_session") {
  const { cookie: c, ...rest } = opts as Record<string, unknown> & { cookie?: string };
  const headers: Record<string, string> = { "content-type": "application/json", ...((rest.headers as Record<string, string>) ?? {}) };
  const cookieValue = c ?? tokens[cookieName];
  if (cookieValue) headers.cookie = cookieValue;
  const res = await fetch(BASE + path, { ...(rest as RequestInit), headers });
  const setc = res.headers.get("set-cookie") ?? "";
  const body = await res.text();
  let json: any = null; try { json = JSON.parse(body); } catch {}
  return { status: res.status, json, setc, cookieIn: cookieValue ?? "" };
}

async function main() {
  const mgr = creds.users.find((u: any) => u.role === "MANAGER")!;
  const teachUser = creds.users.find((u: any) => u.role === "TEACHER")!;
  tokens["nokhba_session"] = `nokhba_session=${mgr.token}`;
  const mgrCookie = { cookie: `nokhba_session=${mgr.token}` };
  const g1 = creds.groups.g1;
  const tRow = await db.teacher.findUnique({ where: { id: teachUser.teacherId }, select: { id: true, phone: true, loginCode: true } });

  console.log("\n━━━ 1) بورتال المدرس: دخول + امتحانات/واجبات (كانت 500) ━━━");
  const tLogin = await api("/api/teacher-portal", { method: "POST", body: JSON.stringify({ action: "login", phone: tRow?.phone, code: tRow?.loginCode }) });
  const teachCookieName = tLogin.setc.split("=")[0];
  if (tLogin.status === 200 && tLogin.setc) tokens[teachCookieName] = tLogin.setc.split(";")[0];
  const teachCookie = { cookie: tokens[teachCookieName] ?? "" };
  check("دخول بورتال المدرس 200", tLogin.status === 200, `got ${tLogin.status} ${(tLogin.json?.error ?? "").slice(0, 60)}`);

  const tExams = await api("/api/teacher-portal/exams", {}, teachCookieName);
  check("GET exams (كان 500) = 200", tExams.status === 200, `got ${tExams.status} ${(tExams.json?.error ?? "").slice(0, 60)}`);
  check("exams يرجع مجموعات المدرس", tExams.status === 200 && Array.isArray(tExams.json?.groups) && tExams.json.groups.length > 0);

  const tAssign = await api("/api/teacher-portal/assignments", {}, teachCookieName);
  check("GET assignments (كان 500) = 200", tAssign.status === 200, `got ${tAssign.status}`);

  const examGroup = tExams.json?.groups?.find((g: any) => g.id === g1)?.id ?? tExams.json?.groups?.[0]?.id;
  const now = Date.now();
  const examCreate = await api("/api/teacher-portal/exams", {
    method: "POST", ...teachCookie,
    body: JSON.stringify({
      groupId: examGroup, title: "امتحان QA إصلاح الموديلات",
      startAt: new Date(now - 3600e3).toISOString(), endAt: new Date(now + 86400e3).toISOString(),
      durationMin: 30, publish: true,
      questions: [{ text: "وحدة قياس القوة؟", type: "MCQ", options: ["نيوتن", "جول"], correctAnswer: 0, points: 5 }, { text: "9×8؟", type: "NUM", correctAnswer: "72", points: 5 }],
    }),
  }, teachCookieName);
  check("إنشاء امتحان 200", examCreate.status === 200, `got ${examCreate.status} ${(examCreate.json?.error ?? "").slice(0, 80)}`);
  const examId = examCreate.json?.exam?.id;

  const assignCreate = await api("/api/teacher-portal/assignments", {
    method: "POST", ...teachCookie,
    body: JSON.stringify({
      groupId: examGroup, title: "واجب QA إصلاح الموديلات",
      deadline: new Date(now + 3 * 86400e3).toISOString(), allowLate: false, publish: true,
      questions: [{ text: "عاصمة مصر؟", type: "MCQ", options: ["القاهرة", "أسوان"], correctAnswer: 0, points: 10 }],
    }),
  }, teachCookieName);
  check("إنشاء واجب 200", assignCreate.status === 200, `got ${assignCreate.status} ${(assignCreate.json?.error ?? "").slice(0, 80)}`);
  const assignId = assignCreate.json?.assignment?.id;

  console.log("\n━━━ 2) بورتال الطالب: امتحان + واجب + كويز ━━━");
  const st0 = await db.student.findFirst({ where: { code: "20000" }, select: { id: true, code: true, phone: true } });
  const sLogin = await api("/api/portal", { method: "POST", body: JSON.stringify({ action: "login", code: st0!.code, phone: st0!.phone }) });
  const portalCookieName = sLogin.setc.split("=")[0];
  if (sLogin.status === 200 && sLogin.setc) tokens[portalCookieName] = sLogin.setc.split(";")[0];
  const portalCookie = { cookie: tokens[portalCookieName] ?? "" };
  check("دخول بورتال الطالب 200", sLogin.status === 200, `got ${sLogin.status} ${(sLogin.json?.error ?? "").slice(0, 60)}`);

  const sExams = await api("/api/portal/exams", {}, portalCookieName);
  check("GET portal exams (كان 500) = 200", sExams.status === 200, `got ${sExams.status}`);
  const sExam = sExams.json?.exams?.find((e: any) => e.id === examId);
  check("الامتحان ظاهر للطالب", !!sExam, sExam ? `state=${sExam.state}` : "not found");

  const start = await api(`/api/portal/exams/${examId}`, { method: "POST", ...portalCookie, body: JSON.stringify({ action: "start" }) }, portalCookieName);
  check("بدء محاولة الامتحان 200", start.status === 200, `got ${start.status} ${(start.json?.error ?? "").slice(0, 80)}`);
  const qs = start.json?.questions ?? start.json?.exam?.questions ?? [];
  check("الأسئلة للطالب بدون إجابات صحيحة", qs.length === 2 && !JSON.stringify(qs).includes("correctAnswer"));

  const qIds = qs.map((q: any) => q.id);
  // حفظ الإجابات أولًا (السيرفر بيصحح من صفوف ExamAnswer المحفوظة) ثم التسليم
  const examAnswers = ["0", "72"]; // MCQ index 0 صحيح + NUM 72 صحيح
  for (const [i, qid] of qIds.entries()) {
    await api(`/api/portal/exams/${examId}`, { method: "POST", body: JSON.stringify({ action: "answer", questionId: qid, answer: examAnswers[i] }) }, portalCookieName);
  }
  const submit = await api(`/api/portal/exams/${examId}`, { method: "POST", body: JSON.stringify({ action: "submit" }) }, portalCookieName);
  check("تسليم الامتحان 200", submit.status === 200, `got ${submit.status} ${(submit.json?.error ?? "").slice(0, 80)}`);
  const examScore = submit.json?.score ?? submit.json?.attempt?.score ?? submit.json?.result?.score;
  check("الدرجة 10/10 (تصحيح آلي)", examScore === 10, `score=${JSON.stringify(examScore)} keys=${Object.keys(submit.json ?? {})}`);

  const sAssign = await api("/api/portal/assignments", {}, portalCookieName);
  check("GET portal assignments (كان 500) = 200", sAssign.status === 200, `got ${sAssign.status}`);
  const aDetail = await api(`/api/portal/assignments/${assignId}`, { method: "GET", ...portalCookie }, portalCookieName).catch(() => null);
  const aQs = aDetail?.json?.questions ?? [];
  const aSubmit2 = await api(`/api/portal/assignments/${assignId}`, { method: "POST", ...portalCookie, body: JSON.stringify({ action: "submit", answers: [{ questionId: aQs[0]?.id, answer: "0" }] }) }, portalCookieName);
  check("تسليم الواجب 200", aSubmit2.status === 200, `got ${aSubmit2.status} ${(aSubmit2.json?.error ?? "").slice(0, 80)}`);
  const asScore = aSubmit2.json?.score ?? aSubmit2.json?.submission?.score ?? aSubmit2.json?.attempt?.score;
  check("درجة الواجب 10/10", asScore === 10, `score=${JSON.stringify(asScore)} keys=${Object.keys(aSubmit2.json ?? {})}`);

  const quizCreate = await api("/api/quizzes", {
    method: "POST", ...mgrCookie,
    body: JSON.stringify({
      groupId: g1, title: "كويز QA إصلاح", durationMin: 10, publish: true,
      questions: [{ text: "2+2؟", type: "MCQ", options: ["4", "5"], correctAnswer: "0", points: 5 }],
    }),
  }, "nokhba_session");
  check("إنشاء كويز (مدير) 200", quizCreate.status === 200, `got ${quizCreate.status} ${(quizCreate.json?.error ?? "").slice(0, 80)}`);
  const quizId = quizCreate.json?.quiz?.id ?? quizCreate.json?.id;
  if (quizId) {
    const qDetail = await api(`/api/portal/quizzes?quizId=${quizId}`, {}, portalCookieName);
    check("الكويز متاح للطالب", qDetail.status === 200 && Array.isArray(qDetail.json?.quiz?.questions), `got ${qDetail.status}`);
    const qQs = qDetail.json?.quiz?.questions ?? [];
    const qSubmit = await api("/api/portal/quizzes", { method: "POST", ...portalCookie, body: JSON.stringify({ quizId, answers: [{ questionId: qQs[0]?.id, answer: "0" }] }) }, portalCookieName);
    check("تسليم الكويز + تصحيح فوري", qSubmit.status === 200 && qSubmit.json?.attempt?.status === "GRADED", `got ${qSubmit.status} ${JSON.stringify(qSubmit.json?.attempt)}`);
  }

  console.log("\n━━━ 3) الجلسات الخاصة ━━━");
  const psList = await api("/api/private-sessions", {}, "nokhba_session");
  check("GET private-sessions (مدير) 200", psList.status === 200, `got ${psList.status}`);
  const teacherRow = tRow; // مدرس من السنتر الرئيسي (مربوط بحساب TEACHER)
  const psCreate = await api("/api/private-sessions", {
    method: "POST", ...mgrCookie,
    body: JSON.stringify({ teacherId: teacherRow?.id, date: new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date()), startTime: "13:00", feeAmount: 20000, room: null }),
  }, "nokhba_session");
  check("إنشاء جلسة خاصة 200/201", psCreate.status === 200 || psCreate.status === 201, `got ${psCreate.status} ${(psCreate.json?.error ?? "").slice(0, 100)}`);
  const psId = psCreate.json?.session?.id ?? psCreate.json?.id;

  const psList2 = await api("/api/private-sessions", {}, "nokhba_session");
  check("الجلسة الجديدة تظهر في القايمة", psList2.status === 200 && (psList2.json?.sessions?.length ?? 0) >= 1, `count=${psList2.json?.sessions?.length}`);

  const psCount = await api("/api/teacher-portal/private-session", { method: "PATCH", body: JSON.stringify({ sessionId: psId, attendanceCount: 35 }) }, teachCookieName);
  check("المدرس يحدد عدد الحضور 200", psCount.status === 200 || psCount.status === 201, `got ${psCount.status} ${(psCount.json?.error ?? "").slice(0, 100)}`);
  const psFee = await api("/api/private-sessions", { method: "PATCH", body: JSON.stringify({ id: psId, action: "set-fee", feeEgp: 200, feeMethod: "CASH" }) }, "nokhba_session");
  check("تسجيل أجرة القاعة (set-fee) 200", psFee.status === 200 || psFee.status === 201, `got ${psFee.status} ${(psFee.json?.error ?? "").slice(0, 100)}`);
  const psCollect = await api("/api/private-sessions", { method: "PATCH", body: JSON.stringify({ id: psId, action: "collect-fee", method: "CASH" }) }, "nokhba_session");
  check("تحصيل أجرة القاعة 200", psCollect.status === 200 || psCollect.status === 201, `got ${psCollect.status} ${(psCollect.json?.error ?? "").slice(0, 100)}`);
  const psAfter = await db.privateSession.findUnique({ where: { id: psId ?? "" }, select: { attendanceCount: true, feeStatus: true, feeAmount: true } }).catch(() => null);
  check("DB: count=35 + fee PAID", psAfter?.attendanceCount === 35 && psAfter?.feeStatus === "PAID", `db=${JSON.stringify(psAfter)}`);
  const psTxn = psId ? await db.centerTransaction.findFirst({ where: { refId: psId, type: "SESSION_REVENUE" } }) : null;
  check("DB: قيد مالي لأجرة القاعة", !!psTxn, `txn=${psTxn?.amount}`);

  console.log("\n━━━ 4) الإشعارات: رسالة مدرس → اعتماد → طابور → إرسال → إشعار طالب ━━━");
  const st1 = await db.student.findFirst({ where: { code: "20001" }, select: { id: true } });
  const msgSend = await api("/api/teacher-portal/message-students", {
    method: "POST",
    body: JSON.stringify({ targetType: "student", studentId: st1!.id, text: "رسالة QA — تذكير بالواجب وبيتصل بكم المدرس." }),
  }, teachCookieName);
  check("إرسال رسالة من المدرس 200/201", msgSend.status === 200 || msgSend.status === 201, `got ${msgSend.status} ${(msgSend.json?.error ?? "").slice(0, 100)}`);
  const pendingId = msgSend.json?.message?.id;
  const msgApprove = await api("/api/teacher-messages", { method: "PATCH", body: JSON.stringify({ id: pendingId, action: "approve" }) }, "nokhba_session");
  check("اعتماد المدير 200", msgApprove.status === 200, `got ${msgApprove.status} ${(msgApprove.json?.error ?? "").slice(0, 100)}`);
  const batchId = msgApprove.json?.batchId;
  const qItems = batchId ? await db.messageQueueItem.findMany({ where: { batchId }, select: { id: true, status: true } }) : [];
  check("صفوف الطابور اتعملت", qItems.length >= 1, `count=${qItems.length}`);
  if (qItems[0]) {
    const qOpen = await api("/api/queue", { method: "PATCH", body: JSON.stringify({ action: "open", itemId: qItems[0].id }) }, "nokhba_session");
    check("فتح الرسالة (wa.me) → SENDING", qOpen.status === 200 && qOpen.json?.ok !== false, `got ${qOpen.status} ${JSON.stringify(qOpen.json).slice(0, 100)}`);
    const qSent = await api("/api/queue", { method: "PATCH", body: JSON.stringify({ action: "confirm-sent", itemId: qItems[0].id }) }, "nokhba_session");
    check("تأكيد الإرسال → SENT", qSent.status === 200, `got ${qSent.status}`);
    const item = await db.messageQueueItem.findUnique({ where: { id: qItems[0].id }, select: { status: true, sentAt: true } });
    check("DB: حالة الطابور SENT", item?.status === "SENT", `db=${item?.status}`);
  }
  const stNotifs = await db.studentNotification.count({ where: { studentId: st1!.id } });
  check("DB: إشعارات الطالب موجودة", stNotifs >= 1, `count=${stNotifs}`);
  const sNotifsApi = await api("/api/portal/notifications", {}, portalCookieName);
  check("بورتال الطالب يشوف الإشعارات (إعلانات + نظام)", sNotifsApi.status === 200 && (sNotifsApi.json?.notifications?.length ?? 0) >= 1 && sNotifsApi.json?.student?.name, `got ${sNotifsApi.status} count=${sNotifsApi.json?.notifications?.length}`);

  console.log("\n━━━ 5) اتصال DB بكل حاجة (عينات من كل تاب) ━━━");
  const tabEndpoints = ["/api/dashboard", "/api/students", "/api/payments", "/api/academics", "/api/schedule", "/api/accounting", "/api/refunds", "/api/reconcile", "/api/approvals", "/api/expenses", "/api/private-sessions", "/api/registration-links", "/api/teacher-messages", "/api/staff", "/api/audit", "/api/quizzes", "/api/reports"];
  const results: string[] = [];
  for (const ep of tabEndpoints) {
    const r = await api(ep, {}, "nokhba_session");
    results.push(`${ep}:${r.status}`);
  }
  console.log("  " + results.join(" "));
  const bad = results.filter((r) => r.endsWith(":500") || r.endsWith(":404"));
  check("مفيش تاب بيستدعي endpoint ميت (500/404)", bad.length === 0, bad.join(", "));

  console.log(`\n━━━ النتيجة: ${passed} PASS / ${failed} FAIL ━━━`);
  if (fails.length) console.log("الفشل:\n" + fails.map((f) => " - " + f).join("\n"));
}

main()
  .catch((e) => { console.error("CRASH:", e); process.exit(1); })
  .finally(() => db.$disconnect());
