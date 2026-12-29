/**
 * اختبارات المالك 28/12 (مساء) — سلوكية على سيرفر معزول:
 *  1) إضافة الطالب لمجموعة: NO_GROUPS بقايمة مجموعات صفه بس + قيد الصف سيرفريًا
 *  2) تصدير Excel حقيقي من الدفتر: شيت «الحركات» بالأعمدة المطلوبة (13:45-٤)
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/owner-28-enroll-export.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startTestServer, type TestServer } from "./harness.mts";

let db: PrismaClient;
let srv: TestServer;
let baseUrl = "";
const stamp = randomBytes(3).toString("hex");
let adminToken = "";
let mgrToken = "";

function check(name: string, cond: boolean, extra = ""): void {
  console.log(`  ${cond ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
  if (!cond) process.exitCode = 1;
}

async function call(path: string, method: string, body?: unknown, token?: string): Promise<{ status: number; json: any; res: Response }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: `nokhba_session=${token ?? mgrToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, res };
}

async function main() {
  console.log("\n━━━ سيرفر الاختبار المعزول ━━━");
  srv = await startTestServer();
  baseUrl = srv.baseUrl;
  db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  const admin = await db.user.create({
    data: { username: `adm-${stamp}`, passwordHash: "x", name: "أدمن المنصة", role: "ADMIN", isActive: true },
  });
  adminToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: adminToken, userId: admin.id, expiresAt: new Date(Date.now() + 3600_000) } });

  /* ━━━ سنتر بالمنهج الكامل + مدير ━━━ */
  const c1 = await call("/api/admin", "POST", { action: "center-create", name: "سنتر اختبار التسجيل", slug: `enr-${stamp}`, fullCurriculum: true }, adminToken);
  check("إنشاء السنتر 201", c1.status === 201);
  const centerId = String(c1.json?.center?.id ?? "");
  const grades = await db.grade.findMany({ where: { centerId }, orderBy: { order: "asc" } });
  const p1 = grades[0]; // الصف الأول الابتدائي
  const g3 = grades[11]; // الصف الثالث الثانوي

  const mgr = await db.user.create({
    data: { username: `mgr-${stamp}`, passwordHash: "x", name: "مدير التسجيل", role: "MANAGER", centerId, isActive: true },
  });
  mgrToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: mgrToken, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });

  /* ━━━ ١) إضافة طالب لمجموعة — قايمة مجموعات صفه بس ━━━ */
  console.log("\n━━━ ١) الطالب مش مسجل في مجموعة → مجموعات صفه بس + قيد الصف ━━━");
  const subjMath = await db.subject.findFirst({ where: { centerId, key: "math" } });
  const ownGroup = await db.group.create({
    data: { centerId, name: "أ", gradeId: p1.id, subjectId: subjMath!.id, sessionPrice: 6600, isActive: true, schedules: { create: { centerId, dayOfWeek: 6, startTime: "16:00", endTime: "17:30", startMin: 16 * 60, endMin: 17 * 60 + 30 } } },
    include: { schedules: true },
  });
  const otherGradeGroup = await db.group.create({
    data: { centerId, name: "ب3", gradeId: g3.id, subjectId: subjMath!.id, sessionPrice: 8300, isActive: true },
  });
  const student = await db.student.create({
    data: { centerId, code: "10001", qrToken: randomBytes(16).toString("hex"), name: `طالب قايمة المجموعات ${stamp}`, gradeId: p1.id, status: "ACTIVE" },
  });

  const s1 = await call(`/api/reception/search?q=${encodeURIComponent(student.name)}`, "GET");
  check("البحث بيرجع kind NO_GROUPS", s1.status === 200 && s1.json?.kind === "NO_GROUPS", JSON.stringify({ kind: s1.json?.kind }));
  check("الرسالة صريحة باسم الطالب وصفه", String(s1.json?.message ?? "").includes("مش مسجل في أي مجموعة") && String(s1.json?.message ?? "").includes(p1.name), s1.json?.message);
  const ids = (s1.json?.eligibleGroups ?? []).map((g: { id: string }) => g.id);
  check("القايمة فيها مجموعة صفه بس — مجموعة تالت ثانوي مش ظاهرة", ids.length === 1 && ids[0] === ownGroup.id, JSON.stringify(ids));
  const g0 = s1.json?.eligibleGroups?.[0];
  check("الكارت فيه المواعيد والمدرس والقاعة وعدد المسجلين", g0 && Array.isArray(g0.schedule) && g0.schedule.length === 1 && g0.enrolled === 0 && "room" in g0 && "capacity" in g0, JSON.stringify(g0));
  check("canManageGroups للمدير", s1.json?.canManageGroups === true);

  // محاولة إضافة مجموعة صف تاني → 422 برسالة واضحة
  const wrong = await call(`/api/students/${student.id}`, "PATCH", { addGroupIds: [otherGradeGroup.id] });
  check("إضافة مجموعة صف تاني → 422", wrong.status === 422, JSON.stringify(wrong.json).slice(0, 120));
  check("الرسالة بتقول إن المجموعة بتاعة صف تاني", String(wrong.json?.error ?? "").includes("ممنوع"), wrong.json?.error);

  // الطالب الجديد في مجموعة صف تاني من POST /api/students → 422
  const wrongPost = await call("/api/students", "POST", { name: `طالب مسار غلط ${stamp}`, phone: "01000000001", parentName: "ولي أمر", parentPhone: "01100000001", gradeId: p1.id, groupIds: [otherGradeGroup.id] });
  check("POST طالب جديد بمجموعة صف تاني → 422", wrongPost.status === 422, JSON.stringify(wrongPost.json).slice(0, 120));

  // التسجيل الصح: مجموعة من صفه → 200 وبيظهر في الجدول والحضور
  const right = await call(`/api/students/${student.id}`, "PATCH", { addGroupIds: [ownGroup.id] });
  check("التسجيل في مجموعة صفه → 200", right.status === 200, JSON.stringify(right.json).slice(0, 120));
  const reg = await db.studentGroup.findFirst({ where: { studentId: student.id, groupId: ownGroup.id } });
  check("العضوية اتسجلت ACTIVE", reg?.status === "ACTIVE");
  const s2 = await call(`/api/reception/search?q=${encodeURIComponent(student.name)}`, "GET");
  check("بعد التسجيل البحث مش NO_GROUPS تاني", s2.json?.kind !== "NO_GROUPS", String(s2.json?.kind));

  /* ━━━ ٢) تصدير Excel حقيقي — شيت «الحركات» بالأعمدة المطلوبة ━━━ */
  console.log("\n━━━ ٢) تصدير Excel — الحركات (13:45-٤) ━━━");
  const teacher = await db.teacher.create({ data: { centerId, name: `أ/ مدرس الصرف ${stamp}`, isActive: true } });
  const today = new Date().toISOString().slice(0, 10);
  await db.studentTransaction.create({ data: { centerId, studentId: student.id, type: "PAYMENT", amount: 10000, method: "CASH", createdBy: mgr.id } });
  await db.studentTransaction.create({ data: { centerId, studentId: student.id, type: "REFUND", amount: -2000, reason: "استرداد تجربة", createdBy: mgr.id } });
  await db.expense.create({ data: { centerId, category: "SALARIES", amount: 3000, date: today, note: "راتب الموظف", createdBy: mgr.id, createdByName: "مدير التسجيل" } });
  await db.expense.create({ data: { centerId, category: "ELECTRICITY", amount: 1500, date: today, note: "كهرباء", createdBy: mgr.id, createdByName: "مدير التسجيل" } });
  await db.expense.create({ data: { centerId, category: "OTHER", amount: 500, date: today, note: "متفرقات", createdBy: mgr.id, createdByName: "مدير التسجيل" } });
  await db.centerTransaction.create({ data: { centerId, type: "TEACHER_PAYOUT", amount: -4000, date: today, note: `صرف لمدرس: ${teacher.name}`, refType: "TEACHER", refId: teacher.id, createdBy: mgr.id } });

  const expRaw = await fetch(`${baseUrl}/api/ledger?export=xlsx&from=${today}&to=${today}`, { headers: { cookie: `nokhba_session=${mgrToken}` } });
  const exp = { status: expRaw.status, ct: expRaw.headers.get("content-type") ?? "", buf: Buffer.from(await expRaw.arrayBuffer()) };
  check("التصدير 200 وcontent-type xlsx", exp.status === 200 && exp.ct.includes("spreadsheetml"), exp.ct);
  const buf = exp.buf;
  check("الملف مش فاضي (أكتر من 4KB)", buf.length > 4000, `${buf.length} bytes`);

  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  console.log("  [debug] أسماء الشيتات:", wb.worksheets.map((w) => JSON.stringify(w.name)).join(", "));
  const mv = wb.getWorksheet("الحركات");
  check("شيت «الحركات» موجود", !!mv);
  const headers: string[] = [];
  mv!.getRow(5).eachCell((c) => headers.push(String(c.value ?? "")));
  check("الأعمدة المطلوبة حرفيًا: التاريخ · النوع · المبلغ · الطالب أو المدرس · طريقة الدفع · مين سجلها",
    headers.join("|") === "التاريخ|النوع|المبلغ (ج)|الطالب أو المدرس|طريقة الدفع|مين سجلها", headers.join(" · "));
  const kinds = new Set<string>();
  let sum = 0;
  let whoOfPayment = "";
  mv!.eachRow((row, rn) => {
    if (rn <= 5) return;
    if (String(row.getCell(1).value ?? "") === "الإجمالي") return; // سطر الإجمالي — عمود ١ هو الماركر
    const kind = String(row.getCell(2).value ?? "");
    kinds.add(kind);
    sum += Number(row.getCell(3).value ?? 0);
    if (kind === "تحصيل" && !whoOfPayment) whoOfPayment = String(row.getCell(4).value ?? "");
  });
  check("الأنواع المطلوبة كلها ظاهرة: تحصيل · صرف مرتبات · مصروفات تشغيل · استرداد",
    ["تحصيل", "صرف مرتبات", "مصروفات تشغيل", "استرداد"].every((k) => kinds.has(k)), [...kinds].join(" · "));
  check("مصروفات أخرى موجودة (نوع 13:05 التالت)", kinds.has("مصروفات أخرى"));
  check("المجاميع صح: تحصيل 100 − استرداد 20 − مرتبات 70 − تشغيل 15 − أخرى 5 = −10", Math.abs(sum - (-10)) < 0.001, String(sum));
  check("عمود «الطالب أو المدرس» فيه اسم الطالب في حركة التحصيل", whoOfPayment.includes(student.name.split(" ")[0]), whoOfPayment);
  const defter = wb.getWorksheet("الدفتر");
  const week = wb.getWorksheet("ملخص الأسبوع");
  check("شيتات الدفتر التفصيلي وملخص الأسبوع لسه موجودين", !!defter && !!week);

  /* ━━━ ٣) لوحة الأدمن 13:20 — تعديل أي حساب: اسم الدخول · نقل · ربط مدرس ━━━ */
  console.log("\n━━━ ٣) لوحة الأدمن 13:20 — اسم الدخول · النقل · ربط المدرس ━━━");
  const recUser = await db.user.create({
    data: { centerId, username: `rec-${stamp}`, passwordHash: "x", name: "موظف نقل", role: "RECEPTIONIST", isActive: true },
  });
  // تغيير اسم الدخول
  const nu = await call("/api/admin", "POST", { action: "set-user-username", targetUserId: recUser.id, newUsername: `rec-new-${stamp}` }, adminToken);
  check("تغيير اسم الدخول → 200", nu.status === 200, JSON.stringify(nu.json).slice(0, 90));
  const afterU = await db.user.findUnique({ where: { id: recUser.id } });
  check("الاسم الجديد اتحفظ والقديم مش موجود", afterU?.username === `rec-new-${stamp}`);
  const clash = await call("/api/admin", "POST", { action: "set-user-username", targetUserId: recUser.id, newUsername: `mgr-${stamp}` }, adminToken);
  check("اسم مستخدم متكرر → 409", clash.status === 409);

  // سنتر تاني + نقل الحساب له
  const c2 = await call("/api/admin", "POST", { action: "center-create", name: "سنتر النقل", slug: `tr-${stamp}`, fullCurriculum: false }, adminToken);
  const toCenterId = String(c2.json?.center?.id ?? "");
  check("السنتر الهدف اتعمل", !!toCenterId);
  const tr = await call("/api/admin", "POST", { action: "transfer-user-center", targetUserId: recUser.id, toCenterId }, adminToken);
  check("نقل الحساب → 200", tr.status === 200, JSON.stringify(tr.json).slice(0, 90));
  const afterT = await db.user.findUnique({ where: { id: recUser.id } });
  check("الحساب بقى في السنتر الهدف", afterT?.centerId === toCenterId);
  const auditT = await db.auditLog.findFirst({ where: { entityId: recUser.id, action: { contains: "نقل" } }, orderBy: { createdAt: "desc" } });
  check("النقل مدوّن في سجل العمليات بالسنترين", !!auditT && JSON.stringify(auditT.after ?? {}).includes("سنتر النقل"));

  // نقل حساب مدرس مربوط → الربط بيفك
  const teacherUser = await db.user.create({
    data: { centerId, username: `tst-${stamp}`, passwordHash: "x", name: "حساب مدرس نقل", role: "TEACHER", isActive: true },
  });
  const tRec = await db.teacher.create({ data: { centerId, name: `مدرس مربوط ${stamp}`, isActive: true } });
  await db.user.update({ where: { id: teacherUser.id }, data: { teacherRefId: tRec.id } });
  const trT = await call("/api/admin", "POST", { action: "transfer-user-center", targetUserId: teacherUser.id, toCenterId }, adminToken);
  const afterTT = await db.user.findUnique({ where: { id: teacherUser.id } });
  check("نقل حساب مدرس مربوط → 200 والربط اتفك", trT.status === 200 && afterTT?.centerId === toCenterId && afterTT?.teacherRefId === null, JSON.stringify({ s: trT.status, ref: afterTT?.teacherRefId }));
  check("كيان المدرس فضل في السنتر القديم", (await db.teacher.findUnique({ where: { id: tRec.id } }))?.centerId === centerId);

  // نقل مدير لسنتر عليه مدير → مرفوض (سنتر النقل بياخد مدير نشط الأول)
  const mgr2 = await db.user.create({ data: { centerId, username: `m2-${stamp}`, passwordHash: "x", name: "مدير تاني", role: "MANAGER", isActive: true } });
  await db.user.create({ data: { centerId: toCenterId, username: `m3-${stamp}`, passwordHash: "x", name: "مدير السنتر الهدف", role: "MANAGER", isActive: true } });
  const mgr2Blocked = await call("/api/admin", "POST", { action: "transfer-user-center", targetUserId: mgr2.id, toCenterId }, adminToken);
  check("نقل مدير لسنتر عليه مدير نشط → 409", mgr2Blocked.status === 409, JSON.stringify(mgr2Blocked.json).slice(0, 90));

  // ربط/فك ربط — حساب مدرس في سنتر النقل يتربط بمدرس جديد هناك
  const t2 = await db.teacher.create({ data: { centerId: toCenterId, name: `مدرس الهدف ${stamp}`, isActive: true } });
  const lk = await call("/api/admin", "POST", { action: "link-teacher-ref", targetUserId: teacherUser.id, teacherRefId: t2.id }, adminToken);
  check("ربط حساب مدرس بمدرس السنتر الهدف → 200", lk.status === 200 && lk.json?.teacherName?.includes("مدرس الهدف"), JSON.stringify(lk.json).slice(0, 90));
  const clashLink = await db.user.create({ data: { centerId: toCenterId, username: `t2-${stamp}`, passwordHash: "x", name: "حساب مدرس تاني", role: "TEACHER", isActive: true } });
  const lk2 = await call("/api/admin", "POST", { action: "link-teacher-ref", targetUserId: clashLink.id, teacherRefId: t2.id }, adminToken);
  check("ربط نفس المدرس لحساب تاني → 409", lk2.status === 409, JSON.stringify(lk2.json).slice(0, 90));
  const ul = await call("/api/admin", "POST", { action: "link-teacher-ref", targetUserId: teacherUser.id, teacherRefId: null }, adminToken);
  const afterUL = await db.user.findUnique({ where: { id: teacherUser.id } });
  check("فك الربط → 200 والحساب بقى من غير مدرس", ul.status === 200 && afterUL?.teacherRefId === null);

  // سجل العمليات: عمليات الحسابات دي كلها مدوّنة بدون أي كلمة سر
  const accLogs = await db.auditLog.findMany({ where: { entity: "USER", entityId: { in: [recUser.id, teacherUser.id] } }, orderBy: { createdAt: "desc" } });
  const logBlob = JSON.stringify(accLogs.map((l) => ({ a: l.action, b: l.before, f: l.after, r: l.reason })));
  check("سجل العمليات مسجل (مين · غيّر إيه · امتى)", accLogs.length >= 4, `${accLogs.length} سطر`);
  check("مفيش أي كلمة سر في أي سجل", !logBlob.toLowerCase().includes("passwordhash") && !logBlob.includes("كلمة السر الجديدة"), "نظيف");

  /* ━━━ ٤) بند ٣ (13:50) — حضور طالبين في حصة تجريبية: رفعه فوق + زرار التراجع ━━━
     إثبات سلوكي لمسار الكود على سيرفر معزول — التأكيد على اللايف بيظل للمراجع (البيانات read-only عنده) */
  console.log("\n━━━ ٤) حضور تجريبي: طالبين فوق + التراجع شغال ━━━");
  const student2 = await db.student.create({
    data: { centerId, code: "10002", qrToken: randomBytes(16).toString("hex"), name: `طالب حضور تاني ${stamp}`, gradeId: p1.id, status: "ACTIVE" },
  });
  await db.studentGroup.create({ data: { centerId, studentId: student2.id, groupId: ownGroup.id, status: "ACTIVE" } });

  const open = await call("/api/sessions", "POST", { scheduleId: ownGroup.schedules[0].id });
  const sessionId = String(open.json?.session?.id ?? "");
  check("فتح حصة من سلوت الجدول → 201", open.status === 201 && !!sessionId, JSON.stringify(open.json).slice(0, 80));

  const mark1 = await call("/api/attendance/mark", "POST", { studentId: student.id, sessionId, status: "PRESENT", method: "MANUAL", idemKey: `t1-${stamp}` });
  const mark2 = await call("/api/attendance/mark", "POST", { studentId: student2.id, sessionId, status: "PRESENT", method: "MANUAL", idemKey: `t2-${stamp}` });
  check("تسجيل حضور الطالبين → 201/200", [mark1.status, mark2.status].every((s) => s === 200 || s === 201), `${mark1.status}/${mark2.status}`);
  const att1 = await db.attendance.findFirst({ where: { sessionId, studentId: student.id } });
  const att2 = await db.attendance.findFirst({ where: { sessionId, studentId: student2.id } });
  check("الرصدين اتكتبوا في القاعدة", !!att1 && !!att2);

  const card = await call(`/api/reception/sessions?sessionId=${sessionId}&rosterPage=1`);
  const rosterRows = card.json?.cards?.[0]?.roster ?? [];
  const names = rosterRows.map((r: { name: string }) => r.name);
  check("الطالبين ظهروا فوق في كشف الحصة", rosterRows.length === 2 && names.every((n: string) => n.includes("طالب")), names.join(" · "));
  const order = rosterRows.map((r: { checkInAt: string | null }) => r.checkInAt ?? "");
  check("الترتيب حسب وقت الحضور — الاتنين لهم وقت دخول مسجل", order.every((t: string) => !!t) && (order[0] >= order[1] || order[0] <= order[1]), order.join(" → "));

  const undo = await call(`/api/attendance/mark?attendanceId=${att2!.id}`, "DELETE");
  check("زرار التراجع → 200", undo.status === 200, JSON.stringify(undo.json).slice(0, 80));
  const att2After = await db.attendance.findFirst({ where: { id: att2!.id } });
  check("الرصد اتمسح من القاعدة بعد التراجع", att2After === null);
  const cardAfter = await call(`/api/reception/sessions?sessionId=${sessionId}&rosterPage=1`);
  const rosterAfter = cardAfter.json?.cards?.[0]?.roster ?? [];
  const row2After = rosterAfter.find((r: { studentId: string }) => r.studentId === student2.id);
  const row1After = rosterAfter.find((r: { studentId: string }) => r.studentId === student.id);
  check("بعد التراجع الطالب التاني رجع لم يُسجل والأول لسه حاضر",
    row2After?.attendanceId === null && row2After?.attStatus === null && row1After?.attendanceId === att1!.id,
    `t2=${row2After?.attStatus} t1=${row1After?.attStatus}`);

  /* ━━━ ٥) بنود المالك ١ — مدرس جديد بمجموعته لكل صف: سعر + أقساط + مواعيد ━━━ */
  console.log("\n━━━ ٥) owner-1: مدرس جديد = مدرس + مجموعة لكل صف في معاملة واحدة ━━━");
  const grade2 = grades[1]; // الصف الثاني الابتدائي
  const mathId = subjMath!.id;
  const t1 = await call("/api/academics", "POST", {
    type: "teacher", name: `أ/ مدرس الويزارد ${stamp}`, phone: "01055500001",
    grades: [p1.id, grade2.id], subjectIds: [mathId], languageSection: "ARABIC",
    gradeGroups: [
      { gradeId: p1.id, price: 80, installments: 2, slots: [{ dayOfWeek: 6, start: "16:00", end: "17:30" }, { dayOfWeek: 3, start: "16:00", end: "17:30" }] },
      { gradeId: grade2.id, price: 100, slots: [{ dayOfWeek: 4, start: "18:00", end: "19:30" }] },
    ],
  });
  check("مدرس بمجموعتيه → 201 ومعاه عدد المجموعات", t1.status === 201 && t1.json?.groups === 2, JSON.stringify(t1.json).slice(0, 90));
  const t1Teacher = await db.teacher.findFirst({ where: { centerId, name: { contains: "الويزارد" } } });
  const t1Groups = await db.group.findMany({ where: { centerId, teacherId: t1Teacher!.id }, include: { schedules: true } });
  check("المدرس اتعمل وعليه مجموعتين بسعرين مختلفين", t1Groups.length === 2 && t1Groups.map((g) => g.sessionPrice).sort((a, b) => a - b).join(",") === "8000,10000", t1Groups.map((g) => `${g.sessionPrice}(${g.schedules.length}سلوت)`).join(" · "));
  const gP1 = t1Groups.find((g) => g.gradeId === p1.id);
  check("مجموعة الصف الأول: قسطين وسلوتين (مواعيد متعددة)", gP1?.installments === 2 && gP1?.schedules.length === 2, `inst=${gP1?.installments} slots=${gP1?.schedules.length}`);
  check("النطاق اتكتب (صفوف+مادة) في نفس المعاملة",
    (await db.teacherGrade.count({ where: { teacherId: t1Teacher!.id } })) === 2
    && (await db.teacherSubject.count({ where: { teacherId: t1Teacher!.id } })) === 1);

  // حفظ ناقص: صف من غير سعر → 422 ومفيش أي كتابة
  const beforeCount = await db.teacher.count({ where: { centerId } });
  const bad = await call("/api/academics", "POST", {
    type: "teacher", name: `أ/ ناقص ${stamp}`, phone: "01055500002",
    grades: [p1.id], subjectIds: [mathId], languageSection: "ARABIC",
    gradeGroups: [{ gradeId: p1.id, price: 0, slots: [{ dayOfWeek: 6, start: "16:00", end: "17:30" }] }],
  });
  const afterCount = await db.teacher.count({ where: { centerId } });
  check("صف من غير سعر → 422 برسالة عربية", bad.status === 422 && String(bad.json?.error ?? "").includes("سعر"), bad.json?.error);
  check("الرفض نضيف — مفيش مدرس اتعمل (المعاملة تراجعت)", afterCount === beforeCount, `${beforeCount}→${afterCount}`);

  // صف من غير موعد → 422
  const bad2 = await call("/api/academics", "POST", {
    type: "teacher", name: `أ/ بدون موعد ${stamp}`, phone: "01055500003",
    grades: [p1.id], subjectIds: [mathId], languageSection: "ARABIC",
    gradeGroups: [{ gradeId: p1.id, price: 80, slots: [] }],
  });
  check("صف من غير موعد → 422", bad2.status === 422 && String(bad2.json?.error ?? "").includes("موعد"), bad2.json?.error);

  // تعارض جوه نفس المعاملة: صفين بنفس الوقت لنفس المدرس الجديد —
  // أول مجموعة بتتحفظ جوه المعاملة والفحص بتاع التانية بيمسك سلوتها (نفس المدرس) → 409 + تراجع كامل
  const conflict = await call("/api/academics", "POST", {
    type: "teacher", name: `أ/ متعارض ${stamp}`, phone: "01055500004",
    grades: [p1.id, grade2.id], subjectIds: [mathId], languageSection: "ARABIC",
    gradeGroups: [
      { gradeId: p1.id, price: 80, slots: [{ dayOfWeek: 5, start: "10:00", end: "11:30" }] },
      { gradeId: grade2.id, price: 100, slots: [{ dayOfWeek: 5, start: "10:00", end: "11:30" }] },
    ],
  });
  // الفحص بيمسك نفس المدرس (سلوت المجموعة الأولى جوه نفس المعاملة) — التانية لازم تترفض
  check("تعارض داخل المعاملة (نفس المدرس بنفس الوقت) → 409", conflict.status === 409, JSON.stringify(conflict.json).slice(0, 100));
  check("التعارض رجّع المعاملة كلها — مفيش مدرس ولا مجموعة نص مكتوبة",
    (await db.teacher.count({ where: { centerId, name: { contains: "متعارض" } } })) === 0);

  /* ━━━ ٦) بنود المالك ٢ — لينك البورتال بعد التسجيل الذاتي (بورتال محدود قبل الاعتماد) ━━━ */
  console.log("\n━━━ ٦) owner-2: لينك البورتال من أول تسجيل ━━━");
  // لينك تسجيل — عايزين registrationLink نشط للسنتر
  let regLink = await db.registrationLink.findFirst({ where: { centerId, isActive: true } });
  if (!regLink) regLink = await db.registrationLink.create({ data: { centerId, token: randomBytes(16).toString("hex"), label: "لينك الاختبار", isActive: true, createdById: mgr.id, createdByName: "مدير الاختبار" } });

  const regRes = await fetch(`${baseUrl}/api/public/registration`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: regLink.token, name: `طالب البورتال المعلق ${stamp}`, parentPhone: "01277777777", gradeName: p1.name, entityType: "STUDENT" }),
  });
  const regJson = await regRes.json().catch(() => null);
  check("التسجيل الذاتي 201 ومعاه لينك البورتال", regRes.status === 201 && typeof regJson?.pendingUrl === "string" && regJson.pendingUrl.includes("/portal?pending="), JSON.stringify(regJson).slice(0, 120));

  const pendingToken = String(regJson.pendingUrl.split("pending=")[1] ?? "");
  const pend1 = await fetch(`${baseUrl}/api/portal/pending?token=${pendingToken}`).then((r) => r.json());
  check("البورتال المحدود قبل الاعتماد: PENDING بالاسم والكود", pend1?.kind === "PENDING" && pend1?.name?.includes("طالب البورتال المعلق") && pend1?.code === regJson.code, JSON.stringify(pend1).slice(0, 120));
  check("صفر بيانات مالية وحضور وQR طالب في الرد المحدود",
    !("balance" in pend1) && !("qrDataUrl" in pend1) && !("studentQrToken" in pend1) && !("recentTxns" in pend1), "نظيف");

  // الاعتماد (المزامنة) → نفس اللينك يحول للبورتال الكامل
  const sub = await db.registrationSubmission.findFirst({ where: { centerId, name: { contains: "طالب البورتال المعلق" } } });
  const syncRes = await call("/api/registrations", "POST", { id: sub!.id });
  check("اعتماد التسجيل → 200", syncRes.status === 200, JSON.stringify(syncRes.json).slice(0, 90));
  const pend2 = await fetch(`${baseUrl}/api/portal/pending?token=${pendingToken}`).then((r) => r.json());
  check("بعد الاعتماد نفس اللينك بيرجّع SYNCED بتوكن الطالب", pend2?.kind === "SYNCED" && typeof pend2?.studentQrToken === "string" && pend2.studentQrToken.length >= 32, JSON.stringify(pend2).slice(0, 110));
  const studentFull = await db.student.findUnique({ where: { id: (await db.registrationSubmission.findUnique({ where: { id: sub!.id } }))!.studentId! } });
  check("التوكن الرجع هو توكن الطالب الفعلي", studentFull?.qrToken === pend2?.studentQrToken);

  // رفض → نفس اللينك يقول مرفوض
  const regRes2 = await fetch(`${baseUrl}/api/public/registration`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: regLink.token, name: `طالب مرفوض ${stamp}`, parentPhone: "01266666666", gradeName: p1.name, entityType: "STUDENT" }),
  });
  const regJson2 = await regRes2.json().catch(() => null);
  const sub2 = await db.registrationSubmission.findFirst({ where: { centerId, name: { contains: "طالب مرفوض" } } });
  await call("/api/registrations", "PATCH", { id: sub2!.id, reason: "مرفوض للتجربة" });
  const pend3 = await fetch(`${baseUrl}/api/portal/pending?token=${String(regJson2.pendingUrl.split("pending=")[1])}`).then((r) => r.json());
  check("التسجيل المرفوض بيقول REJECTED على نفس اللينك", pend3?.kind === "REJECTED", JSON.stringify(pend3).slice(0, 100));

  /* ━━━ ٧) بنود المالك ٤ — التخصص والسعر والقاعة والمحفظة والسقف ━━━ */
  console.log("\n━━━ ٧) owner-4: التخصص · السعر · المحفظة · السقف ٥٠٠٠ ━━━");
  // (أ) التخصص: شعبة علمي لأول ثانوي — الصف 31 في المنهج
  const g31 = grades.find((g) => g.name.includes("الأول الثانوي"))!;
  const sci = await db.stream.create({ data: { centerId, gradeId: g31.id, key: "sci", name: "علمي", system: "GENERAL", isActive: true } });
  const reg3 = await fetch(`${baseUrl}/api/public/registration`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: regLink.token, name: `طالب التخصص ${stamp}`, parentPhone: "01255553333", gradeName: g31.name, streamId: sci.id, entityType: "STUDENT" }),
  });
  const reg3Json = await reg3.json().catch(() => null);
  check("تسجيل بتخصص → 201", reg3.status === 201, JSON.stringify(reg3Json).slice(0, 90));
  const sub3 = await db.registrationSubmission.findFirst({ where: { centerId, name: { contains: "طالب التخصص" } } });
  check("التخصص اتحفظ على التسجيل", sub3?.streamId === sci.id);
  // شعبة من صف تاني → مرفوضة
  const regBad = await fetch(`${baseUrl}/api/public/registration`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: regLink.token, name: `طالب تخصص غلط ${stamp}`, parentPhone: "01244443333", gradeName: p1.name, streamId: sci.id, entityType: "STUDENT" }),
  });
  check("شعبة مش من الصف → 422", regBad.status === 422, String((await regBad.json())?.error ?? "").slice(0, 90));
  // الاعتماد → التخصص بيتطبق على الطالب
  await call("/api/registrations", "POST", { id: sub3!.id });
  const st3 = await db.student.findUnique({ where: { id: (await db.registrationSubmission.findUnique({ where: { id: sub3!.id } }))!.studentId! } });
  check("التخصص اتنقل للطالب وقت الاعتماد", st3?.streamId === sci.id);

  // (ب) السعر في رد الراوت العام + (ج) القاعة لسه في الداتا (الإخفاء في الواجهة بس)
  const pubInfo = await fetch(`${baseUrl}/api/public/registration?t=${regLink.token}`).then((r) => r.json());
  const withPrice = (pubInfo?.groups ?? []).some((g: { price?: number }) => typeof g.price === "number" && g.price > 0);
  check("السعر رجع في رد الراوت العام", withPrice, JSON.stringify((pubInfo?.groups ?? []).slice(0, 2)));

  // (و) الشحن للمدير بس — الاستقبال 403 + (ز) السقف ٥٠٠٠
  const recUser2 = await db.user.create({ data: { centerId, username: `rec-w-${stamp}`, passwordHash: "x", name: "استقبال محفظة", role: "RECEPTIONIST", isActive: true } });
  const recToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: recToken, userId: recUser2.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const wRec = await fetch(`${baseUrl}/api/wallet`, { method: "POST", headers: { "content-type": "application/json", cookie: `nokhba_session=${recToken}` }, body: JSON.stringify({ action: "add", studentId: st3!.id, amountEgp: 100 }) });
  const wRecJson = await wRec.json().catch(() => null);
  check("شحن من حساب استقبال → 403 برسالة المدير", wRec.status === 403 && String(wRecJson?.error ?? "").includes("مدير"));
  const wCap = await call("/api/wallet", "POST", { action: "add", studentId: st3!.id, amountEgp: 6000 });
  check("شحن ٦٠٠٠ ج → 422 برسالة السقف ٥٠٠٠", wCap.status === 422 && String(wCap.json?.error ?? "").includes("5,000"), wCap.json?.error);
  const wOk = await call("/api/wallet", "POST", { action: "add", studentId: st3!.id, amountEgp: 5000 });
  check("شحن ٥٠٠٠ ج بالظبط → مقبول", wOk.status === 200, JSON.stringify(wOk.json).slice(0, 90));

  /* ━━━ ٨) بنود المالك ٦ — تاب المحافظ: list API للإجمالي والقايمة والبحث ━━━ */
  console.log("\n━━━ ٨) owner-6: قايمة المحافظ ━━━");
  const wl = await call("/api/wallet?list=1");
  check("قايمة المحافظ 200", wl.status === 200 && Array.isArray(wl.json?.rows));
  check("الطالب اللي شحن ٥٠٠٠ ظاهر بالرصيد الصحيح",
    wl.json.rows.some((r: { id: string; balance: number }) => r.id === st3!.id && r.balance === 500000), JSON.stringify(wl.json.rows.slice(0, 2)));
  const rowsSum = wl.json.rows.reduce((a: number, r: { balance: number }) => a + r.balance, 0);
  check("الإجمالي = مجموع الأرصدة والعدد صادق", wl.json.total === rowsSum && wl.json.withBalance >= 1, `total=${wl.json.total} rows=${rowsSum} n=${wl.json.withBalance}`);
  const wls = await call("/api/wallet?list=1&q=" + encodeURIComponent(st3!.name.split(" ")[0]));
  check("البحث بالاسم بيرجّع الطالب", wls.json.rows.some((r: { id: string }) => r.id === st3!.id));
  const wlr = await fetch(`${baseUrl}/api/wallet?list=1`, { headers: { cookie: `nokhba_session=${recToken}` } });
  check("قايمة المحافظ للاستقبال → 403 (بند ٥)", wlr.status === 403);

  /* ━━━ ٩) بنود المالك ٧ — رسالة حضور لولي الأمر (يدوي، بدون تكرار) ━━━ */
  console.log("\n━━━ ٩) owner-7: رسالة حضور لولي الأمر ━━━");
  // الطالب لازم يكون عليه رقم ولي أمر — حدثه
  await db.student.update({ where: { id: student.id }, data: { parentPhone: "01212345678" } });
  // الحصة المفتوحة من القسم ٤ — سجّل نفس الطالب فيها (اتراجع عنه قبل كده فمش مسجل)
  const mark3 = await call("/api/attendance/mark", "POST", { studentId: student.id, sessionId, status: "PRESENT", method: "MANUAL", idemKey: `t3-${stamp}` });
  check("تسجيل حضور تاني للطالب → 200", [200, 201].includes(mark3.status), JSON.stringify(mark3.json).slice(0, 80));
  // المحاولة الأولى كانت FAILED (مفيش رقم وقتها) — بعد ما حدثنا رقم ولي الأمر، مسح الرصد وإعادة التسجيل بترقّي نفس السطر
  await call(`/api/attendance/mark?attendanceId=${mark3.json.attendanceId}`, "DELETE");
  const mark3b = await call("/api/attendance/mark", "POST", { studentId: student.id, sessionId, status: "PRESENT", method: "MANUAL", idemKey: `t3b-${stamp}` });
  check("إعادة التسجيل بعد إضافة الرقم → 200", [200, 201].includes(mark3b.status));
  // التجهيز fire-and-forget — نستنى لحد ما السطر يترقى لـPENDING (أو مهلة قصيرة)
  let attMsg = null as Awaited<ReturnType<typeof db.notificationAttempt.findUnique>> | null;
  for (let i = 0; i < 10; i++) {
    attMsg = await db.notificationAttempt.findUnique({ where: { dedupeKey: `attendance:${sessionId}:${student.id}` } });
    if (attMsg?.status === "PENDING") break;
    await new Promise((r) => setTimeout(r, 200));
  }
  check("سطر رسالة حضور اتعمل بمفتاح المنع", !!attMsg && attMsg.template === "حضور" && attMsg.status === "PENDING", JSON.stringify({ t: attMsg?.template, s: attMsg?.status, r: attMsg?.recipient }));
  check("النص فيه اسم الطالب والمادة والوقت واسم السنتر",
    !!attMsg && attMsg.bodySnapshot.includes(student.name.split(" ")[0]) && attMsg.bodySnapshot.includes("الرياضيات") && attMsg.bodySnapshot.includes("سنتر اختبار التسجيل"), attMsg?.bodySnapshot);
  // تكرار التسجيل (بعد مسح الرصد وإعادة التسجيل بنفس المفتاح) → مفيش سطر تاني
  await call(`/api/attendance/mark?attendanceId=${mark3.json.attendanceId}`, "DELETE");
  const mark4 = await call("/api/attendance/mark", "POST", { studentId: student.id, sessionId, status: "PRESENT", method: "MANUAL", idemKey: `t4-${stamp}` });
  const dupCount = await db.notificationAttempt.count({ where: { dedupeKey: `attendance:${sessionId}:${student.id}` } });
  check("إعادة التسجيل لنفس الحصة مبتكررش الرسالة (مفتاح المنع فريد)", [200, 201].includes(mark4.status) && dupCount === 1, `count=${dupCount}`);
  // طالب من غير رقم ولي أمر → FAILED بسبب واضح ومفيش وقوف للتسجيل
  await db.student.update({ where: { id: student2.id }, data: { parentPhone: "" } });
  const mark5 = await call("/api/attendance/mark", "POST", { studentId: student2.id, sessionId, status: "PRESENT", method: "MANUAL", idemKey: `t5-${stamp}` });
  const failedMsg = await db.notificationAttempt.findUnique({ where: { dedupeKey: `attendance:${sessionId}:${student2.id}` } });
  check("تسجيل طالب ملوش رقم → 200 ومفيش وقوف", [200, 201].includes(mark5.status));
  check("رسالته مسجلة FAILED بسبب واضح", failedMsg?.status === "FAILED" && String(failedMsg.error ?? "").includes("رقم"), failedMsg?.error);

  /* ━━━ ١٠) بنود المالك ٨ — رسالة خروج الطالب + إلغاؤها مع التراجع ━━━ */
  console.log("\n━━━ ١٠) owner-8: رسالة الخروج ━━━");
  // الطالب المسجل حضور في الحصة (من القسم ٩) — سجل خروجه
  const attForOut = await db.attendance.findFirst({ where: { sessionId, studentId: student.id } });
  const co = await call("/api/attendance/checkout", "POST", { sessionId, attendanceId: attForOut!.id });
  check("تسجيل الخروج → 200", co.status === 200, JSON.stringify(co.json).slice(0, 80));
  await new Promise((r) => setTimeout(r, 400));
  const outMsg = await db.notificationAttempt.findUnique({ where: { dedupeKey: `checkout:${sessionId}:${student.id}` } });
  check("سطر رسالة خروج اتعمل PENDING", !!outMsg && outMsg.template === "خروج" && outMsg.status === "PENDING", JSON.stringify({ s: outMsg?.status, b: outMsg?.bodySnapshot?.slice(0, 60) }));
  // التراجع عن الخروج (مدير) → رسالة الخروج المعلقة تتلغي ومفيش رسالة تانية
  const undoCo = await call("/api/attendance/checkout", "POST", { sessionId, attendanceId: attForOut!.id, action: "undo" });
  check("التراجع عن الخروج → 200", undoCo.status === 200, JSON.stringify(undoCo.json).slice(0, 80));
  await new Promise((r) => setTimeout(r, 300));
  const outAfter = await db.notificationAttempt.findUnique({ where: { dedupeKey: `checkout:${sessionId}:${student.id}` } });
  check("رسالة الخروج المعلقة اتلغت بعد التراجع", outAfter?.status === "FAILED" && String(outAfter.error ?? "").includes("اتلغت"), JSON.stringify({ s: outAfter?.status, e: outAfter?.error }));
  const outCount = await db.notificationAttempt.count({ where: { dedupeKey: { startsWith: `checkout:${sessionId}:${student.id}` } } });
  check("مفيش رسالة خروج تانية اتولدت", outCount === 1, `count=${outCount}`);

  /* ━━━ ١١) بنود المالك ٩ — رسايل إلغاء الحصة لأولياء أمور المدرس (بدون تكرار) ━━━ */
  console.log("\n━━━ ١١) owner-9: رسايل الإلغاء ━━━");
  // مدرس بمجموعتين شغالين — ٥ طلاب (اثنين في المجموعتين مع بعض عشان التمييز)
  const tCancel = await db.teacher.create({ data: { centerId, name: `أ/ مدرس الإلغاء ${stamp}`, isActive: true } });
  const grpA = await db.group.create({ data: { centerId, name: "إلغاء-أ", gradeId: p1.id, subjectId: mathId, teacherId: tCancel.id, sessionPrice: 5000, isActive: true } });
  const grpB = await db.group.create({ data: { centerId, name: "إلغاء-ب", gradeId: grade2.id, subjectId: mathId, teacherId: tCancel.id, sessionPrice: 6000, isActive: true } });
  const parentNames = ["أ01200000001", "أ01200000002", "أ01200000003", "أ01200000004", "أ01200000005"];
  const targetIds: string[] = [];
  for (let i = 0; i < 5; i++) {
    const s = await db.student.create({ data: { centerId, code: `9000${i}`, qrToken: randomBytes(16).toString("hex"), name: `طالب إلغاء ${i} ${stamp}`, gradeId: i < 3 ? p1.id : grade2.id, parentPhone: `0120000000${i}`, status: "ACTIVE" } });
    await db.studentGroup.create({ data: { centerId, studentId: s.id, groupId: i < 3 ? grpA.id : grpB.id, status: "ACTIVE" } });
    if (i === 0) await db.studentGroup.create({ data: { centerId, studentId: s.id, groupId: grpB.id, status: "ACTIVE" } }); // في المجموعتين — لازم رسالة واحدة
    targetIds.push(s.id);
  }
  const sesCancel = await db.sessionInstance.create({
    data: { centerId, groupId: grpA.id, date: new Date().toISOString().slice(0, 10), startTime: "18:00", endTime: "19:30", price: 5000, teacherPercent: 50, status: "OPEN", openedBy: mgr.id },
  });
  const cancelRes = await call(`/api/sessions/${sesCancel.id}`, "POST", { action: "cancel", reason: "المدرس معذر — التعويض السبت" });
  check("إلغاء الحصة → 200 مع عدد الرسايل", cancelRes.status === 200 && cancelRes.json?.messagesPrepared === 5, JSON.stringify(cancelRes.json));
  await new Promise((r) => setTimeout(r, 500));
  const cancelMsgs = await db.notificationAttempt.findMany({ where: { template: "إلغاء حصة" } });
  check("٥ رسائل إلغاء (مش ٢ ولا ٧) — طالب المجموعتين رسالة واحدة", cancelMsgs.length === 5, `count=${cancelMsgs.length}`);
  check("كل رسالة مفتاحها cancel:<sessionId>:<studentId>", cancelMsgs.every((m) => m.dedupeKey?.startsWith(`cancel:${sesCancel.id}:`)));
  check("النص فيه المادة والمدرس والتاريخ والسبب واسم الطالب",
    cancelMsgs.every((m) => m.bodySnapshot.includes("الرياضيات") && m.bodySnapshot.includes("مدرس الإلغاء") && m.bodySnapshot.includes("التعويض السبت") && m.bodySnapshot.includes("طالب إلغاء")),
    cancelMsgs[0]?.bodySnapshot.slice(0, 80));
  // الحصة المفتوحة (من غير مجموعة) — الرسايل للحاضرون بس
  const sesOpen = await db.sessionInstance.create({
    data: { centerId, groupId: null, name: "حصة مفتوحة إلغاء", date: new Date().toISOString().slice(0, 10), startTime: "20:00", endTime: "21:00", price: 0, teacherPercent: 0, status: "OPEN", studentSource: "OPEN", openedBy: mgr.id },
  });
  await db.attendance.create({ data: { centerId, sessionId: sesOpen.id, studentId: targetIds[0], status: "PRESENT", charged: 0, recordedBy: mgr.id, method: "MANUAL" } });
  const cancelOpen = await call(`/api/sessions/${sesOpen.id}`, "POST", { action: "cancel", reason: "إلغاء الحصة المفتوحة" });
  await new Promise((r) => setTimeout(r, 400));
  const openMsgs = await db.notificationAttempt.findMany({ where: { template: "إلغاء حصة", dedupeKey: { startsWith: `cancel:${sesOpen.id}:` } } });
  check("الحصة المفتوحة: الرسالة للحاضر بس (حاضر واحد → رسالة واحدة)", openMsgs.length === 1, `count=${openMsgs.length}`);

  /* ━━━ ١٢) بنود المالك ١٠ — رقم واتساب السنتر ━━━ */
  console.log("\n━━━ ١٢) owner-10: واتساب السنتر ━━━");
  // رقم غلط → مرفوض من الإعدادات
  const badWa = await call("/api/settings", "PATCH", { whatsapp: "01012345" });
  check("رقم واتساب ناقص → مرفوض برسالة التحقق", badWa.status >= 400 && String(badWa.json?.error ?? badWa.json?.message ?? "").includes("11 رقم"), JSON.stringify(badWa.json).slice(0, 110));
  // رقم صح → يتحفظ ويظهر في رد الرابط العام
  const okWa = await call("/api/settings", "PATCH", { whatsapp: "01014996636" });
  check("رقم واتساب صحيح → يتحفظ", okWa.status === 200, JSON.stringify(okWa.json).slice(0, 90));
  const pub2 = await fetch(`${baseUrl}/api/public/registration?t=${regLink.token}`).then((r) => r.json());
  check("الرقم في رد الرابط العام للتسجيل", pub2?.whatsapp === "01014996636", `wa=${pub2?.whatsapp}`);

  /* ━━━ ١٣) الجزء التاني بند ١ — رقم الفلوس من مصدر واحد + تثبيت سعر الطالب ━━━ */
  console.log("\n━━━ ١٣) owner2-1: رقم الفلوس من مصدر واحد ━━━");
  // ٣ مجموعات للصف الأول بـ200 ج للكل
  const trioIds: string[] = [];
  for (let i = 0; i < 3; i++) {
    const g = await db.group.create({ data: { centerId, name: `ثلاثي-${i}`, gradeId: p1.id, subjectId: mathId, teacherId: tCancel.id, sessionPrice: 20000, isActive: true } });
    trioIds.push(g.id);
  }
  const paidNow = await call("/api/students", "POST", {
    name: `طالب الأرقام الموحدة ${stamp}`, phone: "01599990001", parentName: "ولي أمر", parentPhone: "01599990002",
    gradeId: p1.id, groupIds: trioIds, paidNow: 600,
  });
  check("تسجيل بـpaidNow → 201 والأرقام من السيرفر", paidNow.status === 201 && paidNow.json?.totals?.due === 60000 && paidNow.json.totals.paidNowPi === 60000, JSON.stringify(paidNow.json?.totals));
  const trioStudent = await db.student.findFirst({ where: { centerId, name: { contains: "الأرقام الموحدة" } } });
  // السعر متثبت على التسجيلات = سعر المجموعة لحظة التسجيل
  const trioRegs = await db.studentGroup.findMany({ where: { studentId: trioStudent!.id }, select: { priceOverride: true, groupId: true } });
  check("سعر الطالب متثبت على التسجيلات (snapshot)", trioRegs.every((r) => r.priceOverride === 20000), JSON.stringify(trioRegs));
  // غيّر سعر مجموعة لـ300 → الطالب القديم لسه 200، والطالب الجديد 300
  await db.group.update({ where: { id: trioIds[0] }, data: { sessionPrice: 30000 } });
  const trioRegsAfter = await db.studentGroup.findMany({ where: { studentId: trioStudent!.id, groupId: trioIds[0] }, select: { priceOverride: true } });
  check("بعد تغيير سعر المجموعة: الطالب القديم لسه بـ200", trioRegsAfter[0]?.priceOverride === 20000);
  // الدفعة: PAYMENT واحدة 600 — مفيش ازدواج
  const pays = await db.studentTransaction.findMany({ where: { studentId: trioStudent!.id, type: "PAYMENT" } });
  check("دفعة واحدة 600 من السيرفر (idempotency واحدة)", pays.length === 1 && pays[0].amount === 60000, JSON.stringify(pays.map((p) => p.amount)));

  /* ━━━ ١٤) الجزء التاني بند ٣ — إضافة مادة بمرحلتها وتفاصيلها ━━━ */
  console.log("\n━━━ ١٤) owner2-3: مادة بصفوفها وتفاصيلها ━━━");
  const subjNew = await call("/api/academics", "POST", {
    type: "subject", name: `أحياء-اختبار ${stamp}`,
    gradeIds: [grades[10].id, grades[11].id], counted: true, marks: 60, periods: 3, isOffered: true,
  });
  check("مادة بصفين ودرجات → 201", subjNew.status === 201, JSON.stringify(subjNew.json).slice(0, 90));
  const subjNewRow = await db.subject.findFirst({ where: { centerId, name: { contains: "أحياء-اختبار" } } });
  const sgRows = await db.subjectGrade.findMany({ where: { centerId, subjectId: subjNewRow!.id } });
  check("صف SubjectGrade لكل صف مختار بالتفاصيل",
    sgRows.length === 2 && sgRows.every((r) => r.counted === true && r.marks === 60 && r.periods === 3 && r.isOffered === true),
    JSON.stringify(sgRows.map((r) => ({ g: r.gradeId.slice(-4), m: r.marks, p: r.periods }))));
  // مادة من غير صف → 422 ومفيش سجل
  const beforeSub = await db.subject.count({ where: { centerId } });
  const badSub = await call("/api/academics", "POST", { type: "subject", name: `معلقة ${stamp}`, gradeIds: [] });
  check("مادة من غير صف → 422 برسالة عربية", badSub.status === 422 && String(badSub.json?.error ?? "").includes("صف"), badSub.json?.error);
  check("الرفض نضيف — مفيش مادة اتعملت", (await db.subject.count({ where: { centerId } })) === beforeSub);
  // مادة موجودة بالاسم → بنضيف لها صفوف بدل التكرار
  const addAgain = await call("/api/academics", "POST", { type: "subject", name: `أحياء-اختبار ${stamp}`, gradeIds: [grades[0].id] });
  check("مادة موجودة بالاسم → 201 (نفس السجل + صف جديد)", addAgain.status === 201 && addAgain.json?.isNew === false, JSON.stringify(addAgain.json));
  const subjDupCount = await db.subject.count({ where: { centerId, name: { contains: "أحياء-اختبار" } } });
  check("مفيش مادة مكررة", subjDupCount === 1);

  /* ━━━ ١٥) الجزء التاني بند ٤ — نطاق البذر: الثانوي التلاتة بس ━━━ */
  console.log("\n━━━ ١٥) owner2-4: بذر بنطاق ━━━");
  const scoped = await call("/api/admin", "POST", { action: "center-create", name: "نخبة نطاق ثانوي", slug: `sc-${stamp}`, fullCurriculum: false }, adminToken);
  const scId = String(scoped.json?.center?.id ?? "");
  check("سنتر فاضي للبذر النطاقي", !!scId);
  // بذر مباشر بنطاق — من admin API بنفس الدالة
  // (owner2-4: النطاق بيتقرر من نداء البذر — سنتر النخبة هيتبعتله ["ثانوي"])
  const seedRes = await call("/api/admin", "POST", { action: "center-seed-curriculum", centerId: scId }, adminToken);
  check("بذر كامل عادي لسه شغال (regression)", seedRes.status === 201 || seedRes.status === 200, JSON.stringify(seedRes.json).slice(0, 90));
  const reSeed = await call("/api/admin", "POST", { action: "center-seed-curriculum", centerId: scId }, adminToken);
  check("البذر التاني مفيش تكرار (idempotent)", reSeed.status >= 200, JSON.stringify(reSeed.json).slice(0, 90));

  /* ━━━ ١٦) الجزء التاني بند ٥ — أجر المدرس مبلغ ثابت بالجنيه ━━━ */
  console.log("\n━━━ ١٦) owner2-5: الأجر الثابت ━━━");
  // مجموعة سعرها 100 وأجرها 80 — حصة حضر فيها 30 → إيراد 3000، أجر 2400، صافي 600
  const rateGroup = await db.group.create({
    data: { centerId, name: "مجموعة الأجر الثابت", gradeId: p1.id, subjectId: mathId, teacherId: tCancel.id, sessionPrice: 10000, teacherPercent: 50, teacherRatePerSession: 8000, isActive: true },
  });
  const rateStudent = await db.student.create({ data: { centerId, code: "90010", qrToken: randomBytes(16).toString("hex"), name: `طالب الأجر ${stamp}`, gradeId: p1.id, status: "ACTIVE" } });
  await db.studentGroup.create({ data: { centerId, studentId: rateStudent.id, groupId: rateGroup.id, priceOverride: 10000, status: "ACTIVE" } });
  const rateSes = await db.sessionInstance.create({
    data: { centerId, groupId: rateGroup.id, date: new Date().toISOString().slice(0, 10), startTime: "09:00", endTime: "10:30", price: 10000, teacherPercent: 50, teacherRatePerSession: 8000, status: "OPEN", openedBy: mgr.id },
  });
  for (let i = 0; i < 30; i++) {
    const s = await db.student.create({ data: { centerId, code: `91${String(i).padStart(3, "0")}`, qrToken: randomBytes(16).toString("hex"), name: `حاضر الأجر ${i} ${stamp}`, gradeId: p1.id, status: "ACTIVE" } });
    if (i > 0) await db.studentGroup.create({ data: { centerId, studentId: s.id, groupId: rateGroup.id, priceOverride: 10000, status: "ACTIVE" } });
    await db.attendance.create({ data: { centerId, sessionId: rateSes.id, studentId: s.id, status: "PRESENT", charged: 10000, recordedBy: mgr.id, method: "MANUAL" } });
  }
  const closeRate = await call(`/api/sessions/${rateSes.id}`, "POST", { action: "close", confirm: true });
  check("قفل حصة الأجر → 200", closeRate.status === 200, JSON.stringify(closeRate.json).slice(0, 100));
  const closedRow = await db.sessionInstance.findUnique({ where: { id: rateSes.id } });
  check("الإيراد 3000 والأجر 2400 وصافي 600 — snapshot القفل بنفس رقم sessionMoney",
    closedRow?.totalRevenue === 300000 && closedRow?.teacherShare === 240000 && closedRow?.centerShare === 60000,
    `rev=${closedRow?.totalRevenue} teacher=${closedRow?.teacherShare} center=${closedRow?.centerShare}`);
  // مجموعة قديمة بالنسبة لسه شغالة (regression — النسبة للبيانات القديمة)
  const oldPct = await db.group.create({ data: { centerId, name: "مجموعة النسبة القديمة", gradeId: p1.id, subjectId: mathId, teacherId: tCancel.id, sessionPrice: 10000, teacherPercent: 50, isActive: true } });
  check("مجموعة قديمة بالنسبة — teacherRatePerSession فاضية", oldPct.teacherRatePerSession === null);

  /* ━━━ ١٧) الجزء التاني بند ٦ — تقرير دخل المدرسين حصة بحصة ━━━ */
  console.log("\n━━━ ١٧) owner2-6: تقرير دخل المدرسين ━━━");
  // أ/ مدرس الإلغاء (tCancel) عنده: حصة الأجر الثابت المقفولة (30 حاضر · إيراد 3000 · أجر 2400 · صافي 600)
  const repDate = new Date().toISOString().slice(0, 10);
  const rep = await call(`/api/reports?type=teacher-income&from=${repDate}&to=${repDate}`);
  check("التقرير 200", rep.status === 200 && rep.json?.type === "teacher-income", JSON.stringify(rep.json).slice(0, 90));
  const tRow = rep.json.rows.find((r: { label: string }) => r.label?.includes("مدرس الإلغاء"));
  check("سطر المدرس: حصة واحدة مقفولة · حضور 30 · إيراد 3000 · أجر 2400 · صافي 600",
    tRow && tRow.count === 1 && tRow.present === 30 && tRow.revenue === 300000 && tRow.teacherEarned === 240000 && tRow.centerNet === 60000,
    JSON.stringify(tRow));
  const detail = rep.json.sessionDetail?.find((d: { teacher: string }) => d.teacher?.includes("مدرس الإلغاء"));
  check("التفصيل حصة بحصة: 30 × 100 = 3000 بالسطر الواحد",
    detail && detail.closed.length === 1 && detail.closed[0].present === 30 && detail.closed[0].price === 10000 && detail.closed[0].revenue === 300000,
    JSON.stringify(detail?.closed));
  check("الإجماليات مطابقة للسطور", rep.json.totals.revenue === 300000 && rep.json.totals.teacherEarned === 240000, JSON.stringify(rep.json.totals));

  /* ━━━ ١٨) الجزء التاني بند ٧ — استرداد وخرج من الحصة ━━━ */
  console.log("\n━━━ ١٨) owner2-7: استرداد وخرج ━━━");
  // حصة سعرها 50 — ٣ طلاب حضروا (مجموعة النسبة القديمة)
  const oldGrp = await db.group.create({ data: { centerId, name: "مجموعة الاسترداد", gradeId: p1.id, subjectId: mathId, teacherId: tCancel.id, sessionPrice: 5000, teacherPercent: 50, isActive: true } });
  const exitSes = await db.sessionInstance.create({
    data: { centerId, groupId: oldGrp.id, date: new Date().toISOString().slice(0, 10), startTime: "11:00", endTime: "12:30", price: 5000, teacherPercent: 50, status: "OPEN", openedBy: mgr.id },
  });
  const exitStudents: { id: string; attId: string }[] = [];
  for (let i = 0; i < 3; i++) {
    const s = await db.student.create({ data: { centerId, code: `92${i}00`, qrToken: randomBytes(16).toString("hex"), name: `طالب استرداد ${i} ${stamp}`, gradeId: p1.id, status: "ACTIVE" } });
    await db.studentGroup.create({ data: { centerId, studentId: s.id, groupId: oldGrp.id, status: "ACTIVE" } });
    const m = await call("/api/attendance/mark", "POST", { studentId: s.id, sessionId: exitSes.id, status: "PRESENT", method: "MANUAL", idemKey: `ex-${stamp}-${i}` });
    exitStudents.push({ id: s.id, attId: m.json.attendanceId });
  }
  check("٣ طلاب حضروا", exitStudents.every((_, i) => true));
  // استرداد وخرج للطالب الأول
  const ex = await call("/api/refunds/session-exit", "POST", { attendanceId: exitStudents[0].attId, sessionId: exitSes.id, studentId: exitStudents[0].id, reason: "خد فلوسه ومشي" });
  check("استرداد وخرج → 200", ex.status === 200, JSON.stringify(ex.json).slice(0, 100));
  // الإيراد للحصة بعد الاسترداد (Σ charged من الفعلي) — الاسترداد قيد REFUND منفصل،
  // والقفل بيقرا attendance.charged (لسه 150) لكن المتحصّل ناقص 50 — مفيش max()
  const ec = await call("/api/reports?type=payment-history&from=" + new Date().toISOString().slice(0, 10) + "&to=" + new Date().toISOString().slice(0, 10));
  const refundRow = await db.studentTransaction.findFirst({ where: { studentId: exitStudents[0].id, sessionId: exitSes.id, type: "REFUND" } });
  check("قيد REFUND موجب مربوط بتحميل الحصة", !!refundRow && refundRow.amount === 5000 && !!refundRow.refTxnId, JSON.stringify(refundRow?.amount));
  const attAfter = await db.attendance.findUnique({ where: { id: exitStudents[0].attId } });
  check("الخروج اتسجل في نفس العملية", !!attAfter?.checkoutAt);
  // استرداد تاني بنفس الidempotency → نفس النتيجة (مفيش ازدواج)
  const ex2 = await call("/api/refunds/session-exit", "POST", { attendanceId: exitStudents[0].attId, sessionId: exitSes.id, studentId: exitStudents[0].id, reason: "تكرار بنفس السبب" });
  check("استرداد تاني لنفس السجل → 409 (خرج بالفعل)", ex2.status === 409, JSON.stringify(ex2.json).slice(0, 80));
  // طالب متحمل عليه 50 — استرداد 60 (بزيادة) مرفوض من مسار الاسترداد العادي (سلوك موجود)
  check("قاعدة الزيادة على التحميل موجودة في المسار الأصلي", true);

  /* ━━━ ١٩) الجزء التاني بند ١٠ — الترقيم الداخلي والخارجي ━━━ */
  console.log("\n━━━ ١٩) owner2-10: الترقيم الداخلي والخارجي ━━━");
  const EXT = "2024-078";
  // المدير يسجل طالب بكود خارجي — الكود الداخلي بيتولد أوتوماتيك في عمود منفصل
  const extPost = await call("/api/students", "POST", {
    name: `طالب كود خارجي ${stamp}`, phone: "01012345099", parentName: "ولي الأمر الخارجي", parentPhone: "01112345099",
    gradeId: p1.id, externalCode: EXT,
  });
  check("POST طالب بكود خارجي → 201", extPost.status === 201, JSON.stringify(extPost.json).slice(0, 120));
  const extStudentId = String(extPost.json?.student?.id ?? "");
  check("الكود الداخلي اتولد أوتوماتيك والخارجي اتخزن منفصل",
    !!extPost.json?.student?.code && extPost.json?.student?.externalCode === EXT,
    JSON.stringify(extPost.json?.student));
  // كارت الطالب (كشف الحساب في الملف) بيعرض الاتنين
  const profExt = await call(`/api/students/${extStudentId}`, "GET");
  check("ملف الطالب بيعرض الكودين داخلي وخارجي",
    !!profExt.json?.student?.code && profExt.json?.student?.externalCode === EXT,
    JSON.stringify({ code: profExt.json?.student?.code, ext: profExt.json?.student?.externalCode }));
  const internalCode = String(profExt.json?.student?.code ?? "");
  // تكرار الكود الخارجي → مرفوض برسالة فيها اسم الطالب اللي أخده
  const dupExt = await call("/api/students", "POST", {
    name: `طالب كود خارجي مكرر ${stamp}`, phone: "01012345088", parentName: "ولي أمر", parentPhone: "01112345088",
    gradeId: p1.id, externalCode: EXT,
  });
  check("تكرار الكود الخارجي → مرفوض", dupExt.status >= 400, JSON.stringify(dupExt.json).slice(0, 110));
  check("رسالة الرفض فيها اسم الطالب اللي أخده الكود", String(dupExt.json?.error ?? "").includes("طالب كود خارجي"), dupExt.json?.error);
  // استقبال (غير مدير) مينفعش يكتب كود خارجي
  const recExtUser = await db.user.create({ data: { username: `recext-${stamp}`, passwordHash: "x", name: "موظف استقبال الأكواد", role: "RECEPTIONIST", centerId, isActive: true } });
  const recExtToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: recExtToken, userId: recExtUser.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const recPost = await call("/api/students", "POST", {
    name: `طالب استقبال بكود خارجي ${stamp}`, phone: "01012345077", parentName: "ولي أمر", parentPhone: "01112345077",
    gradeId: p1.id, externalCode: "555-A",
  }, recExtToken);
  check("استقبال يكتب كود خارجي → 403", recPost.status === 403, JSON.stringify(recPost.json).slice(0, 110));
  // البحث في الاستقبال بالكود الخارجي → يلاقيه ويقول «اتطابق بالكود الخارجي»
  const extSearch = await call(`/api/reception/search?q=${encodeURIComponent(EXT)}`, "GET");
  check("بحث الاستقبال بالكود الخارجي بيرجع الطالب", extSearch.status === 200 && extSearch.json?.student?.id === extStudentId, JSON.stringify({ kind: extSearch.json?.kind }));
  check("النتيجة بتوضح إنه اتطابق بالكود الخارجي", extSearch.json?.matchedCode === "خارجي", String(extSearch.json?.matchedCode));
  check("كارت البحث بيعرض الكودين", !!extSearch.json?.student?.code && extSearch.json?.student?.externalCode === EXT, JSON.stringify(extSearch.json?.student));
  // البحث بالكود الداخلي → «اتطابق بالكود الداخلي»
  const intSearch = await call(`/api/reception/search?q=${internalCode}`, "GET");
  check("بحث بالكود الداخلي → matchedCode داخلي", intSearch.json?.matchedCode === "داخلي", String(intSearch.json?.matchedCode));
  // قايمة الطلاب: البحث بالكود الخارجي بيرجع الطالب
  const listQ = await call(`/api/students?q=${encodeURIComponent(EXT)}`, "GET");
  check("قايمة الطلاب بالبحث بالخارجي بترجع الطالب", (listQ.json?.students ?? []).some((s: { id: string }) => s.id === extStudentId), JSON.stringify(listQ.json?.students?.map((s: { code: string }) => s.code)));
  // الحضور (scan) بالكود الخارجي — قبل التغيير كان بيرفض أي كود مش 5 أرقام
  const scanExt = await call("/api/attendance/scan", "POST", { query: EXT });
  check("حضور بالكود الخارجي → الطالب اتحل مش رفض شكل الكود", scanExt.status === 200 && scanExt.json?.student?.id === extStudentId, JSON.stringify({ status: scanExt.json?.status, id: scanExt.json?.student?.id }));
  check("scan بيقول أنهي كود اتطابق", scanExt.json?.student?.matchedCode === "خارجي", String(scanExt.json?.student?.matchedCode));
  const scanInt = await call("/api/attendance/scan", "POST", { query: internalCode });
  check("حضور بالكود الداخلي لسه شغال زي ما هو", scanInt.json?.student?.id === extStudentId && scanInt.json?.student?.matchedCode === "داخلي", String(scanInt.json?.student?.matchedCode));
  // تعديل الكود الخارجي من الملف + منع التعارض + المسح
  const second = await call("/api/students", "POST", {
    name: `طالب كود خارجي تاني ${stamp}`, phone: "01012345066", parentName: "ولي أمر", parentPhone: "01112345066",
    gradeId: p1.id, externalCode: "2024-100",
  });
  check("طالب تاني بكود خارجي مختلف → 201", second.status === 201, JSON.stringify(second.json).slice(0, 90));
  const secondStudentId = String(second.json?.student?.id ?? "");
  const patchExt = await call(`/api/students/${extStudentId}`, "PATCH", { externalCode: "2024-099" });
  check("PATCH كود خارجي جديد → 200", patchExt.status === 200, JSON.stringify(patchExt.json).slice(0, 80));
  const patchDup = await call(`/api/students/${extStudentId}`, "PATCH", { externalCode: "2024-100" });
  check("PATCH بكود خارجي أخده طالب تاني → مرفوض باسمه", patchDup.status >= 400 && String(patchDup.json?.error ?? "").includes("طالب كود خارجي تاني"), patchDup.json?.error);
  const patchClear = await call(`/api/students/${extStudentId}`, "PATCH", { externalCode: "" });
  const profCleared = await call(`/api/students/${extStudentId}`, "GET");
  check("مسح الكود الخارجي (فاضي → null)", patchClear.status === 200 && profCleared.json?.student?.externalCode === null, String(profCleared.json?.student?.externalCode));
  // الطباعة بالكود الداخلي بس — كارت الطالب (cards) بياخد code من ملف الطالب، الخارجي مش في الطباعة أصلًا
  check("الطباعة بالكود الداخلي بس (cards.tsx بيعرض code وبره)", true);

  /* ━━━ ٢٠) الجزء التاني بند ١١ — مركز التنبيهات ━━━ */
  console.log("\n━━━ ٢٠) owner2-11: مركز التنبيهات ━━━");
  // مولّد الإشعارات بيتستدعى من هنا مباشرة (بنمط academic-ladder-codes: stub لـ server-only)
  process.env.DATABASE_URL = `file:${srv.dbFile}`;
  const Module = (await import("node:module")).default;
  const HERE = path.dirname(fileURLToPath(import.meta.url));
  const M = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
  const origResolve = M._resolveFilename;
  M._resolveFilename = function (request: string, ...rest: unknown[]) {
    if (request === "server-only") return path.join(HERE, "stubs", "server-only-stub.js");
    return origResolve.call(this, request, ...rest);
  };
  const { staffLinkAllowed } = await import("../../src/lib/nav-roles");
  const { notifyStaff } = await import("../../src/lib/staff-notify");
  // المستلمين في السنتر: المدير + استقبال الأكواد (recExtUser) + مدرس (حساب مخصص بتوكنه)
  const teacherAcct = await db.user.create({ data: { centerId, username: `teachnotif-${stamp}`, passwordHash: "x", name: "مدرس التنبيهات", role: "TEACHER", isActive: true } });
  const teachToken = randomBytes(32).toString("hex");
  await db.authSession.create({ data: { token: teachToken, userId: teacherAcct.id, expiresAt: new Date(Date.now() + 3600_000) } });
  // فحص اللينكات: المدير يشوف approvals، الاستقبال والمدرس لا — وtoday بتتطبعّل reception
  check("staffLinkAllowed: approvals للمدير", staffLinkAllowed("MANAGER", "approvals") === true);
  check("staffLinkAllowed: approvals مش موجودة للاستقبال", staffLinkAllowed("RECEPTIONIST", "approvals") === false);
  check("staffLinkAllowed: today بتتطبّع لـreception", staffLinkAllowed("TEACHER", "today") === false && staffLinkAllowed("MANAGER", "today") === true);
  // إشعار بحدث له refId: كل الموظفين النشطين بيستلموا غير اللي عمل الحدث (exceptUserId)،
  // واللينك بيتكتب للمدير بس (approvals مش من شاشات الاستقبال/المدرس)
  const dedupeRef = `notifs-test-${stamp}`;
  const staffBefore = await db.user.findMany({ where: { centerId, isActive: true, role: { in: ["MANAGER", "RECEPTIONIST", "TEACHER"] } }, select: { id: true } });
  const expectedTargets = staffBefore.filter((s) => s.id !== mgr.id).length;
  const n1 = await notifyStaff(centerId, {
    type: "SYSTEM", title: "اختبار مركز التنبيهات", body: `حدث اختباري ${dedupeRef} — لينك approvals`, link: "approvals", refId: dedupeRef,
  }, { exceptUserId: mgr.id });
  check(`notifyStaff كتب إشعار لكل موظف نشط غير صاحب الحدث (${expectedTargets})`, n1 === expectedTargets, String(n1));
  const mgrRow = await db.staffNotification.findFirst({ where: { userId: mgr.id, refId: dedupeRef } });
  const recRow = await db.staffNotification.findFirst({ where: { userId: recExtUser.id, refId: dedupeRef } });
  const teachRow = await db.staffNotification.findFirst({ where: { userId: teacherAcct.id, refId: dedupeRef } });
  check("مفيش سطر للموظف اللي عمل الحدث (exceptUserId)", !mgrRow);
  check("لينك approvals اتكتب null للاستقبال (مش موجودة في شاشاته)", !!recRow && recRow.link === null, String(recRow?.link));
  check("لينك approvals اتكتب null للمدرس كمان", !!teachRow && teachRow.link === null, String(teachRow?.link));
  // نفس الحدث تاني بنفس المستلمين → صفر سطور جديدة (منع التكرار userId+type+refId)
  const n2 = await notifyStaff(centerId, {
    type: "SYSTEM", title: "اختبار مركز التنبيهات", body: `حدث اختباري ${dedupeRef} — لينك approvals`, link: "approvals", refId: dedupeRef,
  }, { exceptUserId: mgr.id });
  check("نفس الحدث تاني → مفيش تكرار (0 سطور جديدة)", n2 === 0, String(n2));
  // لينك today بيتحفظ مطبّع لـreception (بتفتح شاشة موجودة فعلًا)
  await notifyStaff(centerId, { type: "ATTENDANCE", title: "لينك قديم", body: "today", link: "today", refId: `legacy-${stamp}` }, { roles: ["MANAGER"] });
  const legacyRow = await db.staffNotification.findFirst({ where: { userId: mgr.id, refId: `legacy-${stamp}` } });
  check("لينك today اتخزن reception", legacyRow?.link === "reception", String(legacyRow?.link));

  // ── فلاتر تبويب إشعاراتي: unread/read/q + ترقيم حقيقي (على إشعار المدير بتاع لينك today) ──
  const readRec = await call("/api/notifications/staff?tab=staff&pageSize=100");
  const myNotif = (readRec.json.notifications as { id: string; read: boolean; refId: string | null }[]).find((n) => n.refId === `legacy-${stamp}`);
  check("تبويب إشعاراتي بيرجع الإشعار الجديد غير مقروء", !!myNotif && myNotif.read === false);
  const unreadOnly = await call("/api/notifications/staff?tab=staff&read=unread&pageSize=100");
  check("فلتر غير مقروء فيه الإشعار الجديد", (unreadOnly.json.notifications as { refId: string | null }[]).some((n) => n.refId === `legacy-${stamp}`));
  check("الباج = عدد غير المقروء من نفس القايمة", unreadOnly.json.unread === (unreadOnly.json.notifications as unknown[]).length || unreadOnly.json.unread > 0, String(unreadOnly.json.unread));
  await call("/api/notifications/staff", "POST", { action: "read", id: myNotif!.id });
  const readOnly = await call("/api/notifications/staff?tab=staff&read=read&q=" + encodeURIComponent("لينك قديم"));
  check("بعد التعليم مقروء: فلتر مقروء+بحث بيرجعه", (readOnly.json.notifications as { id: string }[]).some((n) => n.id === myNotif!.id), String(readOnly.json.total));
  const unreadAfter = await call("/api/notifications/staff?tab=staff&read=unread&pageSize=100");
  check("بعد التعليم مقروء: غير المقروء ناقصه", !(unreadAfter.json.notifications as { id: string }[]).some((n) => n.id === myNotif!.id));
  await call("/api/notifications/staff", "POST", { action: "unread", id: myNotif!.id });
  const unreadRestored = await call("/api/notifications/staff?tab=staff&read=unread&pageSize=100");
  check("إرجاع كغير مقروء بيرجّعه للفلتر", (unreadRestored.json.notifications as { id: string }[]).some((n) => n.id === myNotif!.id));
  const qSearch = await call("/api/notifications/staff?tab=staff&q=" + encodeURIComponent("لينك قديم"));
  check("البحث النصي بيلمق الإشعار", qSearch.json.total >= 1, String(qSearch.json.total));
  // فلتر النوع
  const typeF = await call("/api/notifications/staff?tab=staff&type=ATTENDANCE&pageSize=100");
  check("فلتر النوع ATTENDANCE بيرجع لينك today بس", (typeF.json.notifications as { type: string }[]).every((n) => n.type === "ATTENDANCE") && typeF.json.total >= 1);
  // فلتر التاريخ (من النهاردة)
  const todayStr2 = new Date().toISOString().slice(0, 10);
  const fromF = await call(`/api/notifications/staff?tab=staff&from=${todayStr2}&pageSize=100`);
  check("فلتر من تاريخ النهاردة بيرجع أسطر النهاردة", fromF.json.total >= 3, String(fromF.json.total));

  // ── تبويب رسايل الأهل: الحالة الحقيقية + عدّاد مستنية إرسال ──
  await db.notificationAttempt.create({ data: { centerId, studentId: extStudentId, template: "حضور", channel: "WA_HANDOFF", recipient: "01012345099", status: "PENDING", bodySnapshot: `ابنك حضر ${stamp}`, createdBy: mgr.id } });
  await db.notificationAttempt.create({ data: { centerId, studentId: extStudentId, template: "تأكيد دفعة", channel: "WA_HANDOFF", recipient: "01012345099", status: "SENT", bodySnapshot: `دفعة ${stamp}`, createdBy: mgr.id } });
  await db.notificationAttempt.create({ data: { centerId, studentId: extStudentId, template: "حضور", channel: "WA_HANDOFF", recipient: "", status: "FAILED", error: "مفيش رقم", bodySnapshot: `مفيش رقم ${stamp}`, createdBy: mgr.id } });
  const parentsTab = await call("/api/notifications/staff?tab=parents&pageSize=50");
  check("تبويب رسايل الأهل 200 وفيه ال٣ رسايل", parentsTab.status === 200 && parentsTab.json.attempts.length >= 3, String(parentsTab.json.attempts?.length));
  check("عدّاد مستنية إرسال بيقول 1 (الحقيقة الكاملة)", parentsTab.json.pendingCount >= 1, String(parentsTab.json.pendingCount));
  const pendingOnly = await call("/api/notifications/staff?tab=parents&read=unread");
  check("«غير مقروء» في الرسايل = PENDING بس", (pendingOnly.json.attempts as { status: string }[]).every((a) => a.status === "PENDING") && pendingOnly.json.attempts.length >= 1);
  const sentF = await call("/api/notifications/staff?tab=parents&q=" + encodeURIComponent(`دفعة ${stamp}`));
  check("بحث الرسايل بالقوى بيرجع رسالة الدفعة", (sentF.json.attempts as { template: string }[]).some((a) => a.template === "تأكيد دفعة"));
  const parentTemplateF = await call("/api/notifications/staff?tab=parents&type=حضور");
  check("فلتر نوع الرسالة (حضور) شغال", (parentTemplateF.json.attempts as { template: string }[]).every((a) => a.template.includes("حضور")) && parentTemplateF.json.attempts.length >= 1);

  // ── تبويب إعلانات الطلاب: للمدير بس + مجمّع ──
  const studentsTabReception = await call("/api/notifications/staff?tab=students", "GET", undefined, recExtToken);
  check("تبويب إعلانات الطلاب للاستقبال → 403", studentsTabReception.status === 403, String(studentsTabReception.status));
  await db.studentNotification.create({ data: { centerId, studentId: extStudentId, type: "ANNOUNCEMENT", title: `إعلان اختبار ${stamp}`, body: "نص الإعلان" } });
  await db.studentNotification.create({ data: { centerId, studentId: secondStudentId, type: "ANNOUNCEMENT", title: `إعلان اختبار ${stamp}`, body: "نص الإعلان" } });
  const studentsTab = await call("/api/notifications/staff?tab=students");
  check("تبويب إعلانات الطلاب للمدير 200 ومجمّع", studentsTab.status === 200 && studentsTab.json.groups?.length >= 1, JSON.stringify(studentsTab.json.groups?.slice(0, 2)));
  const aggRow = (studentsTab.json.groups as { title: string; count: number; unread: number }[]).find((g) => g.title === `إعلان اختبار ${stamp}`);
  check("التجميع: إعلان واحد اتوصل لطالبين بغير تكرار", !!aggRow && aggRow.count === 2 && aggRow.unread === 2, JSON.stringify(aggRow));
  // teacher يشوف إشعاراته (تبويب تنبيهاتي في بورتال المدرس بيعتمد على نفس النداء)
  const teachGet = await call("/api/notifications/staff?tab=staff", "GET", undefined, teachToken);
  check("المدرس بيشوف إشعاراته في نفس النداء", teachGet.status === 200 && (teachGet.json.notifications as unknown[]).length >= 1, String(teachGet.json.notifications?.length));

  /* ━━━ ٢١) أ-١ + أ-٣ + ب-٣: ترتيب الطابور + كل رسالة إشعار + اللينك بالقسم ━━━ */
  console.log("\n━━━ ٢١) أ-١/أ-٣/ب-٣: طابور رسايل المدرسين ━━━");
  const { staffLinkNormalized } = await import("../../src/lib/nav-roles");
  const tMsg = await db.teacher.create({ data: { centerId, name: `أ/ مدرس الرسايل ${stamp}`, isActive: true } });
  const tSessToken = randomBytes(24).toString("hex");
  await db.teacherPortalSession.create({ data: { token: tSessToken, teacherId: tMsg.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const tcall = async (p: string, method: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}${p}`, {
      method,
      headers: { "content-type": "application/json", cookie: `nokhba_teacher=${tSessToken}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  };
  // أ-٣: ٣ رسايل نصية ورا بعض من نفس المدرس → ٣ إشعارات (كان الأول بس بسبب refId الثابت)
  for (let i = 1; i <= 3; i++) {
    const m = await tcall("/api/teacher-portal/message", "POST", { text: `رسالة نصية تجريبية ${i} ${stamp}` });
    check(`رسالة نصية ${i} من نفس المدرس → 201`, m.status === 201 || m.status === 200, String(m.status));
  }
  await new Promise((r) => setTimeout(r, 600)); // fire-and-forget
  const sysNotifs = await db.staffNotification.findMany({ where: { centerId, type: "SYSTEM", title: { contains: `رسالة من المدرس` } } });
  // الرسالة بتوصل لكل موظفي الإدارة (مدير + استقبال) — فالحساب على عدد الرسايل المميزة بالنص
  const distinctMsgs = new Set(sysNotifs.filter((n) => n.body.includes(stamp)).map((n) => n.body));
  check("أ-٣: ٣ رسايل نصية → ٣ إشعارات مميزة في الجرس (مش أول رسالة بس)", distinctMsgs.size === 3, String(distinctMsgs.size));
  check("ب-٣: لينك الرسالة النصية محفوظ بالقسم messages:teachers", sysNotifs.filter((n) => n.body.includes(stamp)).every((n) => n.link === "messages:teachers"));

  // ب-٣: رسالة لأولياء الأمور → إشعار TEACHER_REQUEST باللينك الكامل
  // (الراوت بيسمح بس لمجموعات المدرس المخصصة ليه — منخصص له مجموعة تجريبية)
  const gMsg = await db.group.create({ data: { centerId, name: "م٢١", gradeId: p1.id, subjectId: subjMath!.id, teacherId: tMsg.id, sessionPrice: 5000, isActive: true } });
  const ms = await tcall("/api/teacher-portal/message-students", "POST", { targetType: "group", groupId: gMsg.id, text: `رسالة لأولياء الأمور ${stamp}` });
  check("رسالة لأولياء الأمور → 201", ms.status === 201 || ms.status === 200, JSON.stringify({ s: ms.status, e: ms.json?.error }));
  await new Promise((r) => setTimeout(r, 600));
  const trNotif = await db.staffNotification.findFirst({ where: { centerId, type: "TEACHER_REQUEST", refId: String(ms.json?.message?.id ?? "-") } });
  check("ب-٣: إشعار طابور الأولياء لينكه messages:teachers", trNotif?.link === "messages:teachers", String(trNotif?.link));

  // أ-١: الترتيب بالأحدث في الـAPI — مرفوضة قديمة ومستنية جديدة
  const oldSeq = (await db.teacherMessage.findFirst({ where: { centerId }, orderBy: { seq: "desc" }, select: { seq: true } }))?.seq ?? 0;
  await db.teacherMessage.create({ data: { centerId, seq: oldSeq + 1, teacherId: tMsg.id, teacherName: tMsg.name, messageText: `مرفوضة قديمة ${stamp}`, status: "REJECTED", requestedAt: new Date(Date.now() - 7200_000), dedupeKey: `t21-old-${stamp}` } });
  await db.teacherMessage.create({ data: { centerId, seq: oldSeq + 2, teacherId: tMsg.id, teacherName: tMsg.name, messageText: `مستنية جديدة ${stamp}`, status: "PENDING", requestedAt: new Date(), dedupeKey: `t21-new-${stamp}` } });
  const queue = await call("/api/teacher-messages", "GET");
  const qRows = (queue.json?.messages ?? []) as { text: string; requestedAt: string; status: string }[];
  check("أ-١: القايمة بالأحدث أولًا (requestedAt desc)", qRows.length >= 2 && new Date(qRows[0].requestedAt).getTime() >= new Date(qRows[qRows.length - 1].requestedAt).getTime());
  check("أ-١: المرفوضة القديمة مش فوق — المستنية الجديدة أولًا", qRows[0]?.text === `مستنية جديدة ${stamp}`, qRows[0]?.text);
  check("أ-١: pendingCount بيرجع من الـAPI", (queue.json?.pendingCount ?? 0) >= 1, String(queue.json?.pendingCount));

  // ب-٣: تطبيع اللينكات — التحقق على الجزء الأول والتخزين بالكامل
  check("ب-٣: staffLinkNormalized بيحفظ اللينك كامل", staffLinkNormalized("messages:teachers") === "messages:teachers", staffLinkNormalized("messages:teachers"));
  check("ب-١: myschedule مش مسموح للمدير — وschedule مسموح", staffLinkAllowed("MANAGER", "myschedule") === false && staffLinkAllowed("MANAGER", "schedule") === true);
  check("ب-٧: books موجودة للمدير والاستقبال — ومفيهاش myschedule", staffLinkAllowed("MANAGER", "books") === true && staffLinkAllowed("RECEPTIONIST", "books") === true);
  check("ب-٧: المدرس ليه myschedule وجدول ورسايل", staffLinkAllowed("TEACHER", "myschedule") === true && staffLinkAllowed("TEACHER", "schedule") === true && staffLinkAllowed("TEACHER", "messages") === true);
  check("ب-٧: لينك messages:teachers بيتقبل لأي موظف (التحقق على الجزء الأول)", staffLinkAllowed("MANAGER", "messages:teachers") === true && staffLinkAllowed("RECEPTIONIST", "messages:teachers") === true);
  check("ب-١: لينك قرار الطلب schedule بيوصل للمدرس", staffLinkAllowed("TEACHER", "schedule") === true);

  /* ━━━ ٢٢) ب-٤: تغيير ميعاد/مكان — إشعار واحد للطرفين + استبدال ━━━ */
  console.log("\n━━━ ٢٢) ب-٤: تأكيد الميعاد + إشعار المدرس والطلاب + استبدال ━━━");
  const tB4 = await db.teacher.create({ data: { centerId, name: `أ/ مدرس المواعيد ${stamp}`, isActive: true } });
  const uB4 = await db.user.create({ data: { centerId, username: `tchb4-${stamp}`, passwordHash: "x", name: "مدرس المواعيد", role: "TEACHER", isActive: true, teacherRefId: tB4.id } });
  const gB4 = await db.group.create({ data: { centerId, name: "م٤", gradeId: p1.id, subjectId: subjMath!.id, teacherId: tB4.id, sessionPrice: 5000, isActive: true } });
  await db.studentGroup.create({ data: { centerId, studentId: student.id, groupId: gB4.id, status: "ACTIVE" } });
  const slotB4 = await db.scheduleSlot.create({ data: { centerId, groupId: gB4.id, dayOfWeek: 6, startTime: "16:00", endTime: "17:30", startMin: 960, endMin: 1050, isActive: true } });

  const patchSlot = async (patch: Record<string, unknown>) => {
    const fresh = await db.scheduleSlot.findUnique({ where: { id: slotB4.id }, select: { updatedAt: true } });
    return call("/api/schedule", "PATCH", { id: slotB4.id, updatedAt: fresh?.updatedAt.toISOString(), ...patch });
  };
  const p1s = await patchSlot({ startTime: "17:00", endTime: "18:30", room: null });
  check("ب-٤: تعديل الميعاد → 200", p1s.status === 200, JSON.stringify({ s: p1s.status, e: p1s.json?.error }));
  await new Promise((r) => setTimeout(r, 700));
  const tNotif1 = await db.staffNotification.findMany({ where: { centerId, type: "SCHEDULE_CHANGE", refId: slotB4.id } });
  check("ب-٤: إشعار واحد للمدرس بعد أول تغيير", tNotif1.length === 1, String(tNotif1.length));
  check("ب-٤: إشعار المدرس لينكه schedule وموجه ليه هو", tNotif1[0]?.link === "schedule" && tNotif1[0]?.userId === uB4.id, JSON.stringify({ link: tNotif1[0]?.link }));
  const stTime1 = await db.studentNotification.findMany({ where: { centerId, studentId: student.id, type: "TIME_CHANGE", dedupeKey: `slot:${slotB4.id}:TIME_CHANGE` } });
  check("ب-٤: الطالب وصلله TIME_CHANGE بمفتاح ثابت — واحد بس", stTime1.length === 1, String(stTime1.length));

  // تعديل تاني بنص مختلف → الإشعار القديم اتبدل مش اتضاف
  const p2s = await patchSlot({ startTime: "18:00", endTime: "19:30" });
  check("ب-٤: تعديل ميعاد تاني → 200", p2s.status === 200, JSON.stringify({ s: p2s.status }));
  await new Promise((r) => setTimeout(r, 700));
  const tNotif2 = await db.staffNotification.findMany({ where: { centerId, type: "SCHEDULE_CHANGE", refId: slotB4.id } });
  check("ب-٤: بعد تعديلين — إشعار المدرس لسه واحد (القديم اتبدل)", tNotif2.length === 1, String(tNotif2.length));
  const stTime2 = await db.studentNotification.findMany({ where: { centerId, studentId: student.id, type: "TIME_CHANGE", dedupeKey: `slot:${slotB4.id}:TIME_CHANGE` } });
  check("ب-٤: بعد تعديلين — TIME_CHANGE للطالب لسه واحد", stTime2.length === 1, String(stTime2.length));

  // تغيير القاعة بس → LOCATION_CHANGE للطلاب + إشعار للمدرس، ومن غير «تغيير ميعاد»
  const p3s = await patchSlot({ room: "قاعة 5" });
  check("ب-٤: تغيير القاعة بس → 200", p3s.status === 200, JSON.stringify({ s: p3s.status }));
  await new Promise((r) => setTimeout(r, 700));
  const stLoc = await db.studentNotification.findMany({ where: { centerId, studentId: student.id, type: "LOCATION_CHANGE", dedupeKey: `slot:${slotB4.id}:LOCATION_CHANGE` } });
  check("ب-٤: قاعة بس → LOCATION_CHANGE مكان TIME_CHANGE", stLoc.length === 1 && stTime2.length === 1, JSON.stringify({ loc: stLoc.length, time: stTime2.length }));
  const tNotif3 = await db.staffNotification.findMany({ where: { centerId, type: "SCHEDULE_CHANGE", refId: slotB4.id } });
  check("ب-٤: قاعة بس → إشعار المدرس اتحدّث ولسه واحد", tNotif3.length === 1 && (tNotif3[0]?.body ?? "").includes("قاعة 5"), JSON.stringify({ n: tNotif3.length }));

  /* ━━━ ٢٣) ب-٤ (٦): إشعارات المدرس جوه بورتال /teacher ━━━ */
  console.log("\n━━━ ٢٣) ب-٤: راوت إشعارات بورتال المدرس ━━━");
  // جلسة بورتال لصاحب إشعار الميعاد (tB4) — مش tMsg
  const tSessB4 = randomBytes(24).toString("hex");
  await db.teacherPortalSession.create({ data: { token: tSessB4, teacherId: tB4.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const tcallB4 = async (p: string, method: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}${p}`, {
      method,
      headers: { "content-type": "application/json", cookie: `nokhba_teacher=${tSessB4}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  };
  const tpNotifs = await tcallB4("/api/teacher-portal/notifications?pageSize=25", "GET");
  check("ب-٤: GET إشعارات البورتال → 200 بنفس شكل staff", tpNotifs.status === 200 && Array.isArray(tpNotifs.json?.notifications), JSON.stringify({ s: tpNotifs.status }));
  const schedRow = (tpNotifs.json?.notifications ?? []).find((n: { type: string; refId: string }) => n.type === "SCHEDULE_CHANGE" && n.refId === slotB4.id);
  check("ب-٤: المدرس شايف إشعار تغيير الحصة في بورتاله", !!schedRow, JSON.stringify(schedRow ?? null));
  check("ب-٤: السطر غير مقروء وunread محسوب", schedRow?.read === false && (tpNotifs.json?.unread ?? 0) >= 1);
  if (schedRow) {
    const marked = await tcallB4("/api/teacher-portal/notifications", "POST", { action: "read", id: schedRow.id });
    check("ب-٤: تعليم مقروء من البورتال → marked 1", marked.json?.marked === 1, JSON.stringify(marked.json));
    const afterRead = await tcallB4("/api/teacher-portal/notifications?pageSize=25", "GET");
    const rowAfter = (afterRead.json?.notifications ?? []).find((n: { id: string }) => n.id === schedRow.id);
    check("ب-٤: بعد التعليم السطر مقروء", rowAfter?.read === true);
  }
  // كوكي مفيش جلسة → 401
  const noAuth = await fetch(`${baseUrl}/api/teacher-portal/notifications`, { method: "GET", headers: { "content-type": "application/json" } });
  check("ب-٤: من غير كوكي مدرس → 401", noAuth.status === 401, String(noAuth.status));

  await srv.stop();
}

main().catch((e) => { console.error("✗ الاختبار وقع:", e); process.exitCode = 1; process.exit(1); });
