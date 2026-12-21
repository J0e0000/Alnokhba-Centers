// scripts/qa/seed-staging.mts — بذر بيئة QA المعزولة (Phase 1 من خطة الاختبار الشامل)
// ─── تشغيل: npx tsx scripts/qa/seed-staging.mts [--load] ───
// بيانات صناعية 100% — مفيش أي بيانات حقيقية أو إنتاجية.
import { PrismaClient } from "@prisma/client";
import { scryptSync, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

const mode = process.argv.includes("--load") ? "load" : "agents";
const dbFile = mode === "load" ? "/home/z/my-project/qa/load.db" : "/home/z/my-project/qa/staging.db";
process.env.DATABASE_URL = `file:${dbFile}`;

function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(pw, salt, 64).toString("hex")}`;
}

// 1) سكيما نظيفة على قاعدة QA
const push = spawnSync("npx", ["prisma", "db", "push", "--skip-generate", "--force-reset"], {
  env: { ...process.env }, cwd: "/home/z/my-project", stdio: "pipe", encoding: "utf8",
});
if (push.status !== 0) {
  console.error("db push فشل:", (push.stderr || "").slice(-600));
  process.exit(1);
}

const db = new PrismaClient();
const stamp = randomBytes(4).toString("hex");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());

/** آخر N يوم عمل — تواريخ YYYY-MM-DD بالقاهرة، الأقدم أولًا، بدون النهاردة (لحصص OPEN) */
function pastBusinessDays(n: number): string[] {
  const out: string[] = [];
  const d = new Date();
  while (out.length < n + 3) {
    const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(d);
    const dow = new Date(`${fmt}T12:00:00Z`).getUTCDay();
    if (dow !== 5 && fmt < today) out.push(fmt); // جمعة أجازة + ممنوع النهاردة
    d.setDate(d.getDate() - 1);
  }
  return out.slice(-n);
}

async function main() {
  console.log(`\n━━━ بذر QA (${mode}) → ${dbFile} ━━━`);
  mkdirSync("/home/z/my-project/qa", { recursive: true });
  const isLoad = mode === "load";
  const N1 = isLoad ? 200 : 1000;

  /* ===== المراكز ===== */
  const c1 = await db.center.create({ data: { name: "سنتر النخبة — الفرع الرئيسي (QA)", slug: `qa-main-${stamp}`, primaryColor: "#0B1B4F" } });
  const c2 = await db.center.create({ data: { name: "سنتر النخبة — فرع الثاني (QA)", slug: `qa-second-${stamp}` } });
  const c3 = await db.center.create({ data: { name: "سنتر اختبار العزل (QA)", slug: `qa-third-${stamp}` } });

  /* ===== المستخدمون والصلاحيات ===== */
  const pw = { mgr: "MgrQa!2026", rec: "RecQa!2026", poor: "PoorQa!2026", mgr2: "Mgr2Qa!2026", teach: "TeachQa!2026" };
  const grantsRich = JSON.stringify({ grants: { RECORD_PAYMENT: true, REFUND_PAYMENT: true, ADD_STUDENT: true, RECORD_EXPENSE: true, START_SESSION: true, END_SESSION: true, RECORD_ATTENDANCE: true } });
  const mkUser = (username: string, name: string, role: string, centerId: string, password: string, extra: Record<string, unknown> = {}) =>
    db.user.create({ data: { username, name, role, centerId, passwordHash: hashPassword(password), isActive: true, ...extra } });

  const mgrMain = await mkUser(`qa-mgr-${stamp}`, "مدير QA الرئيسي", "MANAGER", c1.id, pw.mgr);
  const recRich = await mkUser(`qa-rec-rich-${stamp}`, "كاشير مصرّح", "RECEPTIONIST", c1.id, pw.rec, { canAddStudents: true, permissions: grantsRich });
  const recPoor = await mkUser(`qa-rec-poor-${stamp}`, "كاشير مقيد", "RECEPTIONIST", c1.id, pw.poor);
  const mgrSecond = await mkUser(`qa-mgr2-${stamp}`, "مدير الفرع الثاني", "MANAGER", c2.id, pw.mgr2);
  const adminUser = await mkUser(`qa-admin-${stamp}`, "أدمن المنصة QA", "ADMIN", null as unknown as string, pw.mgr).catch(() => null);

  /* ===== المدرسون ===== */
  const teachers: { id: string; name: string }[] = [];
  for (let i = 1; i <= (isLoad ? 3 : 8); i++) {
    const t = await db.teacher.create({
      data: { centerId: c1.id, name: `أ. مدرس QA ${i}`, phone: `0100000${String(i).padStart(4, "0")}`, loginCode: String(1100 + i) },    });
    teachers.push({ id: t.id, name: t.name });
  }
  const tch2a = await db.teacher.create({ data: { centerId: c2.id, name: "أ. فرع ثاني", phone: "01100000001", loginCode: "2201" } });
  const teachUsers: { id: string; teacherId: string; username: string }[] = [];
  for (let i = 1; i <= Math.min(4, teachers.length); i++) {
    const u = await mkUser(`qa-teach-${i}-${stamp}`, `حساب مدرس QA ${i}`, "TEACHER", c1.id, pw.teach, { teacherRefId: teachers[i - 1].id });
    teachUsers.push({ id: u.id, teacherId: teachers[i - 1].id, username: u.username });
  }

  /* ===== الجلسات المباشرة (توكِنات API للاستخدام الفوري) ===== */
  const tokens: Record<string, string> = {};
  for (const [key, u] of Object.entries({ mgr: mgrMain, recRich, recPoor, mgr2: mgrSecond } as Record<string, { id: string }>)) {
    const t = randomBytes(24).toString("hex");
    await db.authSession.create({ data: { token: t, userId: u.id, expiresAt: new Date(Date.now() + 12 * 3600_000) } });
    tokens[key] = t;
  }
  const teachTokens: string[] = [];
  for (const u of teachUsers) {
    const t = randomBytes(24).toString("hex");
    await db.authSession.create({ data: { token: t, userId: u.id, expiresAt: new Date(Date.now() + 12 * 3600_000) } });
    teachTokens.push(t);
  }

  /* ===== أكاديميك ===== */
  const grades = [
    await db.grade.create({ data: { centerId: c1.id, name: "أولى ثانوي", order: 1 } }),
    await db.grade.create({ data: { centerId: c1.id, name: "تالتة ثانوي", order: 3 } }),
    await db.grade.create({ data: { centerId: c1.id, name: "تالتة إعدادي", order: 9 } }),
  ];
  const subjects = [
    await db.subject.create({ data: { centerId: c1.id, name: "فيزياء" } }),
    await db.subject.create({ data: { centerId: c1.id, name: "رياضيات" } }),
    await db.subject.create({ data: { centerId: c1.id, name: "كيمياء" } }),
    await db.subject.create({ data: { centerId: c1.id, name: "لغة عربية" } }),
  ];
  const rooms = [
    await db.room.create({ data: { centerId: c1.id, name: "قاعة 1", capacity: 40 } }),
    await db.room.create({ data: { centerId: c1.id, name: "قاعة 2", capacity: 30 } }),
    await db.room.create({ data: { centerId: c1.id, name: "قاعة الكبيرة", capacity: 60 } }),
  ];
  const g1 = await db.group.create({ data: { centerId: c1.id, name: "ف1 — فيزياء", gradeId: grades[0].id, subjectId: subjects[0].id, teacherId: teachers[0].id, sessionPrice: 10000, teacherPercent: 50 } });
  const g2 = await db.group.create({ data: { centerId: c1.id, name: "ر1 — رياضيات", gradeId: grades[1].id, subjectId: subjects[1].id, teacherId: teachers[1].id, sessionPrice: 15000, teacherPercent: 60 } });
  const g3 = await db.group.create({ data: { centerId: c1.id, name: "ك1 — كيمياء", gradeId: grades[0].id, subjectId: subjects[2].id, teacherId: teachers[2].id, sessionPrice: 8000, teacherPercent: 40 } });
  const g4 = await db.group.create({ data: { centerId: c1.id, name: "ع1 — عربي", gradeId: grades[2].id, subjectId: subjects[3].id, teacherId: (teachers[3] ?? teachers[2]).id, sessionPrice: 6000, teacherPercent: 45 } });
  const g2a = await db.group.create({ data: { centerId: c2.id, name: "فرع ثاني — مجموعة", gradeId: grades[0].id, subjectId: subjects[0].id, teacherId: tch2a.id, sessionPrice: 9000, teacherPercent: 50 } });

  for (const [g, times] of [[g1, [["16:00", "17:30"], ["17:45", "19:15"], ["19:30", "21:00"]]], [g2, [["16:00", "17:30"], ["18:00", "19:30"]]], [g3, [["15:00", "16:30"]]], [g4, [["20:00", "21:00"]]]] as const) {
    for (let i = 0; i < times.length; i++) {
      await db.scheduleSlot.create({ data: { centerId: c1.id, dayOfWeek: (i * 2 + 1) % 7, startTime: times[i][0], endTime: times[i][1], groupId: g.id, room: rooms[i % 3].name } });
    }
  }
  await db.scheduleSlot.create({ data: { centerId: c2.id, dayOfWeek: 1, startTime: "16:00", endTime: "17:30", groupId: g2a.id } });

  /* ===== الطلاب (صناعيون بالكامل) ===== */
  console.log("  بذر الطلاب...");
  const mkStudents = async (centerId: string, from: number, count: number) => {
    const rows = Array.from({ length: count }, (_, i) => ({
      centerId, code: String(from + i), name: `طالب QA ${from + i}`,
      phone: `010${String(20000000 + from + i).slice(-8)}`,
      parentPhone: `010${String(20000000 + from + i).slice(-8)}`, // ولي الأمر بنفس الرقم (بيانات صناعية)
      parentName: `ولي أمر طالب QA ${from + i}`,
      qrToken: `qastg-${stamp}-${from + i}-${randomBytes(4).toString("hex")}`,
      status: "ACTIVE", createdAt: new Date(Date.now() - 40 * 86400_000),
    }));
    for (let i = 0; i < rows.length; i += 250) {
      await db.student.createMany({ data: rows.slice(i, i + 250) });
    }
    return db.student.findMany({ where: { centerId }, select: { id: true, code: true }, orderBy: { code: "asc" } });
  };
  const s1List = await mkStudents(c1.id, 20000, N1);
  const s2List = await mkStudents(c2.id, 30000, isLoad ? 20 : 150);
  await mkStudents(c3.id, 40000, 30);
  console.log(`  ✓ ${N1 + (isLoad ? 50 : 180)} طالب صناعي`);

  /* ===== العضويات ===== */
  const chunk = <T,>(arr: T[], n: number) => arr.slice((n[0] as number), n[1] as number);
  const mems: { studentId: string; groupId: string }[] = [];
  const pushMem = (list: { id: string }[], a: number, b: number, gid: string) => { for (const s of list.slice(a, b)) mems.push({ studentId: s.id, groupId: gid }); };
  pushMem(s1List, 0, Math.floor(N1 * 0.25), g1.id);
  pushMem(s1List, Math.floor(N1 * 0.25), Math.floor(N1 * 0.5), g2.id);
  pushMem(s1List, Math.floor(N1 * 0.5), Math.floor(N1 * 0.7), g3.id);
  pushMem(s1List, Math.floor(N1 * 0.7), N1, g4.id);
  for (const s of s2List.slice(0, 50)) mems.push({ studentId: s.id, groupId: g2a.id });
  for (let i = 0; i < mems.length; i += 250) await db.studentGroup.createMany({ data: mems.slice(i, i + 250) });

  /* ===== التاريخ المالي: 24 يوم عمل × حصص مقفولة بإيصالات متناسقة ===== */
  console.log("  بذر التاريخ المالي (حصص + تحصيل + إيصالات)...");
  const days = pastBusinessDays(isLoad ? 6 : 24);
  const balance = new Map<string, number>();
  const cashByDay = new Map<string, number>();
  const refundCashByDay = new Map<string, number>();
  const chargeRows: { centerId: string; studentId: string; sessionId: string; type: string; amount: number; method: string | null; reason: string; createdBy: string; createdAt: Date }[] = [];
  const payRows: { centerId: string; studentId: string; sessionId: string; type: string; amount: number; method: string; reason: string; createdBy: string; createdAt: Date }[] = [];
  const attRows: { centerId: string; sessionId: string; studentId: string; status: string; method: string; charged: number | null; createdAt: Date }[] = [];
  const sessionRows: { centerId: string; groupId: string; date: string; startTime: string; endTime: string; price: number; teacherPercent: number; status: string; presentCount: number; totalRevenue: number; teacherShare: number; centerShare: number; createdAt: Date }[] = [];
  const sessionMeta: { key: string; groupId: string; date: string; revenue: number; pct: number; day: string; paidCount: number }[] = [];
  let sessSeq = 0;

  const buildSession = (day: string, groupId: string, roster: { id: string }[], price: number, pct: number, startTime: string, endTime: string, payRate: number, status: "CLOSED" | "OPEN" | "CANCELLED" = "CLOSED", charge = true) => {
    sessSeq++;
    const createdAt = new Date(`${day}T${startTime}:00.000Z`);
    const attendees = roster.slice(0 + (sessSeq % 5), Math.min(roster.length, 30 + (sessSeq % 10)));
    let revenue = 0;
    const sid = `SESS-${stamp}-${sessSeq}`;
    for (const st of attendees) {
      if (charge) {
        attRows.push({ centerId: c1.id, sessionId: sid, studentId: st.id, status: "PRESENT", method: "MANUAL", charged: price, createdAt });
        chargeRows.push({ centerId: c1.id, studentId: st.id, sessionId: sid, type: "CHARGE", amount: -price, method: null, reason: "خصم حصة", createdBy: mgrMain.id, createdAt });
        balance.set(st.id, (balance.get(st.id) ?? 0) - price);
        revenue += price;
      } else {
        attRows.push({ centerId: c1.id, sessionId: sid, studentId: st.id, status: "PRESENT", method: "MANUAL", charged: null, createdAt });
      }
    }
    const paidCount = status === "CLOSED" ? Math.floor(attendees.length * payRate) : 0;
    for (let i = 0; i < paidCount; i++) {
      const st = attendees[i];
      const amount = i % 10 === 7 ? Math.round(price * 0.6) : price; // 10% دفعات جزئية
      payRows.push({ centerId: c1.id, studentId: st.id, sessionId: sid, type: "PAYMENT", amount, method: "CASH", reason: "تحصيل حصة", createdBy: recRich.id, createdAt: new Date(createdAt.getTime() + 30 * 60000) });
      balance.set(st.id, (balance.get(st.id) ?? 0) + amount);
      cashByDay.set(day, (cashByDay.get(day) ?? 0) + amount);
    }
    const share = Math.round((revenue * pct) / 100);
    sessionRows.push({ centerId: c1.id, groupId, date: day, startTime, endTime, price, teacherPercent: pct, status, presentCount: attendees.length, totalRevenue: revenue, teacherShare: share, centerShare: revenue - share, createdAt });
    sessionMeta.push({ key: sid, groupId, date: day, revenue, pct, day, paidCount });
    return sid;
  };

  const half1 = s1List.slice(0, Math.floor(N1 * 0.25));
  const half2 = s1List.slice(Math.floor(N1 * 0.25), Math.floor(N1 * 0.5));
  const half3 = s1List.slice(Math.floor(N1 * 0.5), Math.floor(N1 * 0.7));
  const half4 = s1List.slice(Math.floor(N1 * 0.7));
  for (const day of days) {
    buildSession(day, g1.id, half1, 10000, 50, "16:00", "17:30", 0.7);
    buildSession(day, g2.id, half2, 15000, 60, "16:00", "17:30", 0.6);
    if (!isLoad) {
      buildSession(day, g3.id, half3, 8000, 40, "15:00", "16:30", 0.5);
      buildSession(day, g4.id, half4, 6000, 45, "20:00", "21:00", 0.8);
    }
  }

  // حصة ملغاة بعكس خصومات + استردادات (قبل 10 أيام — توقيت مختلف عن حصة المجموعة العادية)
  const cancelDay = days[Math.max(0, days.length - 10)];
  const cancelSess = buildSession(cancelDay, g3.id, half3, 8000, 40, "15:45", "17:15", 0.4, "CANCELLED");
  // حصة ملغاة بدون استردادات (قبل 5 أيام — توقيت مختلف)
  buildSession(days[Math.max(0, days.length - 5)], g4.id, half4, 6000, 45, "20:30", "21:30", 0.5, "CANCELLED");
  // حصتا النهاردة مفتوحتان
  buildSession(today, g1.id, half1, 10000, 50, "16:00", "17:30", 0, "OPEN");
  buildSession(today, g2.id, half2, 15000, 60, "16:00", "17:30", 0, "OPEN");

  // كتابة الحصص + الحضور
  const sessIdMap = new Map<string, string>();
  for (const s of sessionRows) {
    const created = await db.sessionInstance.create({ data: { ...s, openedBy: mgrMain.id } as never, select: { id: true } });
    sessIdMap.set(`${s.groupId}:${s.date}:${s.startTime}`, created.id);
  }
  // خُدّع الـsessionId الداخلي للمعرف الفعلي
  const fixSid = (internal: string) => {
    const meta = sessionMeta.find((m) => m.key === internal);
    if (!meta) return null;
    const grp = [g1, g2, g3, g4].find((g) => g.id === meta.groupId);
    void grp;
    return sessIdMap.get([...sessIdMap.keys()].find((k) => k.startsWith(meta.groupId) && k.includes(meta.date)) ?? "") ?? null;
  };
  // بناء خريطة meta → session فعلي مباشرة (بالترتيب)
  const metaIds: (string | null)[] = sessionMeta.map((m) => {
    const created = sessionRows.find((s) => s.groupId === m.groupId && s.date === m.date && s.startTime && m.day === s.date);
    return created ? sessIdMap.get(`${m.groupId}:${m.date}:${created.startTime}`) ?? null : null;
  });
  void fixSid; void cancelSess;

  const attFixed = attRows.map((a, i) => ({ ...a, sessionId: metaIds[Math.floor(i / 0) as never] ?? a.sessionId }));
  void attFixed;
  // ربط أدق: كل sessionMeta بترتيبها مقابل sessionRows بنفس الترتيب
  const sessionIdByIndex = sessionRows.map((s) => sessIdMap.get(`${s.groupId}:${s.date}:${s.startTime}`) ?? null);
  const attBySession: Record<number, typeof attRows> = {};
  let attCursor = 0;
  const counts = sessionRows.map((s) => s.presentCount);
  for (let i = 0; i < sessionRows.length; i++) {
    attBySession[i] = attRows.slice(attCursor, attCursor + counts[i]);
    attCursor += counts[i];
  }
  const attFinal = Object.entries(attBySession).flatMap(([idx, rows]) => rows.map((r) => ({ ...r, sessionId: sessionIdByIndex[Number(idx)] ?? r.sessionId })));
  const chargeFinal = chargeRows; // sessionId الداخلي هيتستبدل بالمطابقة تحت
  const payFinal = payRows;
  void chargeFinal; void payFinal;

  // مطابقة charges/payments بالحصة عبر (studentId + createdAt نفس اليوم + الدفتر) — أدق طريقة: أعِد البناء مرتبطًا
  // بدل الاعتماد على الداخلي: هنعيد إنتاج القيود مباشرة بأرقام الحصص الحقيقية أثناء الكتابة
  const chargeByStudentSession = new Map<string, { amount: number; createdAt: Date }>();
  const txnRowsReal: { centerId: string; studentId: string; sessionId: string; type: string; amount: number; method: string | null; reason: string; createdBy: string; createdAt: Date }[] = [];
  for (let i = 0; i < sessionRows.length; i++) {
    const realId = sessionIdByIndex[i];
    if (!realId) continue;
    for (const a of attBySession[i]) {
      if (a.charged) {
        txnRowsReal.push({ centerId: c1.id, studentId: a.studentId, sessionId: realId, type: "CHARGE", amount: -a.charged, method: null, reason: "خصم حصة", createdBy: mgrMain.id, createdAt: a.createdAt });
      }
    }
    const meta = sessionMeta[i];
    if (meta && meta.paidCount > 0) {
      const attendeesCount = counts[i];
      const rosterSlice = [...half1, ...half2, ...half3, ...half4];
      void attendeesCount; void rosterSlice;
    }
  }
  // دفعات: مرتبطة بالحصة نفسها (نعيد استخدام payRows مع مطابقة اليوم والطالب)
  // أبسط حل صحيح: خزّنا payRows بـsessionId داخلي — نستبدله بالحصة الحقيقية عبر خريطة (day+groupId)
  const realByGroupDay = new Map<string, string>();
  for (let i = 0; i < sessionRows.length; i++) {
    if (sessionRows[i].status === "CANCELLED") continue; // التحصيل بيرتبط بالحصة المقفولة العادية مش الملغاة
    realByGroupDay.set(`${sessionRows[i].groupId}:${sessionRows[i].date}`, sessionIdByIndex[i] ?? "");
  }

  const chargeFinal2 = txnRowsReal;
  const payFinal2 = payRows.map((p) => {
    const meta = sessionMeta.find((m) => m.key === p.sessionId);
    const realId = meta ? realByGroupDay.get(`${meta.groupId}:${meta.day}`) ?? "" : "";
    return { ...p, sessionId: realId };
  });

  for (let i = 0; i < chargeFinal2.length; i += 500) await db.studentTransaction.createMany({ data: chargeFinal2.slice(i, i + 500) as never });
  for (let i = 0; i < payFinal2.length; i += 500) await db.studentTransaction.createMany({ data: payFinal2.slice(i, i + 500) as never });
  for (let i = 0; i < attFinal.length; i += 500) await db.attendance.createMany({ data: attFinal.slice(i, i + 500) as never });
  for (const s of sessionRows) {
    if (s.status !== "CLOSED") continue;
    const rev = s.totalRevenue;
    await db.centerTransaction.createMany({
      data: [
        { centerId: c1.id, type: "SESSION_REVENUE", amount: rev, date: s.date, note: `إيراد حصة ${s.date}`, createdBy: mgrMain.id },
        { centerId: c1.id, type: "TEACHER_SHARE", amount: -s.teacherShare, date: s.date, note: "نصيب المدرس", createdBy: mgrMain.id },
      ] as never,
    });
  }

  // الإيصالات (سلسلة متناسقة: قبل + قيمة = بعد)
  console.log("  بذر الإيصالات...");
  const payTxns = await db.studentTransaction.findMany({ where: { centerId: c1.id, type: "PAYMENT" }, select: { id: true, studentId: true, amount: true, createdAt: true, sessionId: true }, orderBy: { createdAt: "asc" } });
  // رصيد الطالب قبل كل دفعة = الرصيد التراكمي وقتها (نعيد بناءه من الترتيب الزمني لكل الطالب)
  const allTxns = await db.studentTransaction.findMany({ where: { centerId: c1.id }, select: { id: true, studentId: true, amount: true, type: true, createdAt: true }, orderBy: { createdAt: "asc" } });
  const running = new Map<string, number>();
  const receiptRows: { centerId: string; seq: number; number: string; txnId: string; studentId: string; amount: number; method: string; balanceBefore: number; balanceAfter: number; sessionId: string | null; issuedBy: string; issuedByName: string; date: string; createdAt: Date }[] = [];
  let seq = 0;
  const payIds = new Set(payTxns.map((p) => p.id));
  const balanceAt = new Map<string, number>();
  for (const t of allTxns) {
    const before = running.get(t.studentId) ?? 0;
    const after = before + t.amount;
    running.set(t.studentId, after);
    if (payIds.has(t.id)) balanceAt.set(t.id, before);
  }
  for (const p of payTxns) {
    seq++;
    const before = balanceAt.get(p.id) ?? 0;
    receiptRows.push({
      centerId: c1.id, seq, number: `RC-${String(seq).padStart(6, "0")}`, txnId: p.id, studentId: p.studentId,
      amount: p.amount, method: "CASH", balanceBefore: before, balanceAfter: before + p.amount,
      sessionId: p.sessionId, issuedBy: recRich.id, issuedByName: "كاشير مصرّح",
      date: new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(p.createdAt),
      createdAt: p.createdAt,
    });
  }
  for (let i = 0; i < receiptRows.length; i += 500) await db.receipt.createMany({ data: receiptRows.slice(i, i + 500) as never });

  /* ===== عهد الصندوق اليومية ===== */
  let opening = 0;
  const varianceDays = new Set(days.slice(-4).slice(0, 2)); // يومين متعمدَي فرق (لإثبات كشف التسوية)
  for (const day of days) {
    const cashIn = cashByDay.get(day) ?? 0;
    const refunds = refundCashByDay.get(day) ?? 0;
    const expected = opening + cashIn - refunds;
    const counted = varianceDays.has(day) ? expected + (day.endsWith("3") ? 1500 : -2000) : expected;
    await db.cashDay.create({
      data: { centerId: c1.id, date: day, openingCash: opening, countedCash: counted, status: "CLOSED", openedBy: mgrMain.id, closedBy: mgrMain.id, closedAt: new Date(`${day}T22:00:00.000Z`) },
    });
    opening = counted;
  }
  await db.cashDay.create({ data: { centerId: c1.id, date: today, openingCash: opening, status: "OPEN", openedBy: mgrMain.id } });

  /* ===== استردادات مزروعة (جزئية فردية) ===== */
  if (!isLoad) {
    const recentPay = payTxns.slice(-3);
    for (const [i, p] of recentPay.entries()) {
      const amount = 2000 + i * 500;
      const txn = await db.studentTransaction.create({
        data: { centerId: c1.id, studentId: p.studentId, sessionId: p.sessionId, type: "REFUND", amount: -amount, method: "CASH", reason: `استرداد جزئي QA #${i + 1}`, refTxnId: p.id, createdBy: mgrMain.id },
      });
      await db.refund.create({
        data: { centerId: c1.id, origTxnId: p.id, studentId: p.studentId, sessionId: p.sessionId, amount, cashAmount: amount, walletAmount: 0, policy: "SINGLE", status: "COMPLETED", cashTxnId: txn.id, idemKey: `qa-seed-refund-${stamp}-${i}`, reason: "استرداد جزئي مزروع للتاريخ", requestedById: mgrMain.id, requestedByName: mgrMain.name, decidedById: mgrMain.id, decidedByName: mgrMain.name, completedAt: new Date() },
      });
    }
    // الحصة الملغاة: عكس خصومات 3 طلاب + صفوف Refund
    const cancelRealId = realByGroupDay.get(`${g3.id}:${cancelDay}`) ?? "";
    const cancelCharges = await db.studentTransaction.findMany({ where: { sessionId: cancelRealId, type: "CHARGE" }, take: 3 });
    for (const [i, ch] of cancelCharges.entries()) {
      const txn = await db.studentTransaction.create({
        data: { centerId: c1.id, studentId: ch.studentId, sessionId: cancelRealId, type: "ADJUSTMENT", amount: Math.abs(ch.amount), method: null, reason: "عكس خصم حصة ملغاة (QA)", refTxnId: ch.id, createdBy: mgrMain.id },
      });
      await db.refund.create({
        data: { centerId: c1.id, studentId: ch.studentId, sessionId: cancelRealId, amount: 0, cashAmount: 0, walletAmount: 0, policy: "LECTURE_A", status: "COMPLETED", chargeVoidTxnId: txn.id, idemKey: `qa-seed-void-${stamp}-${i}`, reason: "إلغاء محاضرة مزروع", requestedById: mgrMain.id, requestedByName: mgrMain.name, decidedById: mgrMain.id, decidedByName: mgrMain.name, completedAt: new Date() },
      });
    }
    // تنويع المحافظ: إيداعات آمنة (ADJUSTMENT بدون حصة) لـ150 طالب
    for (const st of s1List.slice(0, 150)) {
      const dep = 15000 + ((Number(st.code) % 20) * 1000);
      await db.studentTransaction.create({ data: { centerId: c1.id, studentId: st.id, type: "ADJUSTMENT", amount: dep, method: "CASH", reason: "إيداع محفظة QA", createdBy: recRich.id } });
    }
  }

  /* ===== بيانات تشغيلية للواجهات ===== */
  if (!isLoad) {
    // جلسات خاصة
    const privData = [
      { teacherId: teachers[4].id, teacherName: teachers[4].name, roomId: rooms[0].id, room: rooms[0].name, status: "ACTIVE", feeAmount: 30000, feeStatus: "UNPAID", attendanceCount: null },
      { teacherId: teachers[5].id, teacherName: teachers[5].name, roomId: rooms[1].id, room: rooms[1].name, status: "ACTIVE", feeAmount: 25000, feeStatus: "UNPAID", attendanceCount: 22 },
      { teacherId: teachers[6].id, teacherName: teachers[6].name, roomId: rooms[2].id, room: rooms[2].name, status: "CLOSED", feeAmount: 30000, feeStatus: "PAID", attendanceCount: 45 },
      { teacherId: teachers[7].id, teacherName: teachers[7].name, roomId: null, room: null, status: "CANCELLED", feeAmount: null, feeStatus: null, attendanceCount: null },
    ];
    for (const [i, p] of privData.entries()) {
      const ps = await db.privateSession.create({
        data: { centerId: c1.id, teacherId: p.teacherId, teacherName: p.teacherName, roomId: p.roomId, room: p.room, date: days[days.length - 1 - i], startTime: "14:00", status: p.status, attendanceCount: p.attendanceCount, feeAmount: p.feeAmount, feeStatus: p.feeStatus, feeMethod: p.feeAmount ? "CASH" : null, openedById: mgrMain.id, openedByName: mgrMain.name, closedById: p.status !== "ACTIVE" ? mgrMain.id : null, closedByName: p.status !== "ACTIVE" ? mgrMain.name : null, closedAt: p.status !== "ACTIVE" ? new Date() : null },
      });
      if (p.feeStatus === "PAID") {
        await db.centerTransaction.create({ data: { centerId: c1.id, type: "SESSION_REVENUE", amount: p.feeAmount!, date: days[days.length - 1 - i], note: `أجرة قاعة — ${p.teacherName}`, refType: "PRIVATE_SESSION", refId: ps.id, createdBy: mgrMain.id } as never });
      }
    }

    // رسائل مدرسين (بكل الحالات)
    const msgStates = [
      { status: "PENDING", tIdx: 0 }, { status: "PENDING", tIdx: 0 }, { status: "PENDING", tIdx: 1 }, { status: "PENDING", tIdx: 2 },
      { status: "REJECTED", tIdx: 1, note: "الصياغة مش مناسبة — عدّلها" },
    ];
    for (const [i, m] of msgStates.entries()) {
      const st = s1List[i];
      await db.teacherMessage.create({
        data: { centerId: c1.id, seq: i + 1, teacherId: teachers[m.tIdx].id, teacherName: teachers[m.tIdx].name, studentId: st.id, messageText: `رسالة QA تجريبية ${i + 1} — تذكير بحل الواجب.`, recipientCount: 1, status: m.status, requestedAt: new Date(Date.now() - (i + 1) * 3600_000), reviewedById: m.status !== "PENDING" ? mgrMain.id : null, reviewedByName: m.status !== "PENDING" ? mgrMain.name : null, reviewedAt: m.status !== "PENDING" ? new Date() : null, reviewNote: (m as { note?: string }).note ?? null, dedupeKey: `qa-seed-tm-${stamp}-${i}` },
      });
    }
    const approved = await db.teacherMessage.create({
      data: { centerId: c1.id, seq: 10, teacherId: teachers[0].id, teacherName: teachers[0].name, groupId: g1.id, messageText: "رسالة جماعية معتمدة — امتحان غدًا.", status: "APPROVED", requestedAt: new Date(Date.now() - 7200_000), recipientCount: 8, reviewedById: mgrMain.id, reviewedByName: mgrMain.name, reviewedAt: new Date(), batchId: `qa-batch-${stamp}`, deliveredCount: 5, deliveredAt: new Date(), dedupeKey: `qa-seed-tm-ap-${stamp}` },
    });
    const qItems = ["SENT", "SENT", "SENT", "SENT", "SENT", "QUEUED", "FAILED", "QUEUED"];
    await db.messageQueueItem.createMany({
      data: qItems.map((status, i) => ({ centerId: c1.id, batchId: `qa-batch-${stamp}`, batchLabel: "رسائل QA", channel: "WA_HANDOFF", templateKey: "teacher_msg", status, recipientName: `ولي أمر QA ${i + 1}`, recipientPhone: `0102000${String(1000 + i).slice(-4)}`, studentId: s1List[i].id, messageText: "رسالة جماعية معتمدة — امتحان غدًا.", dedupeKey: `qa-${stamp}-${i}`, createdBy: mgrMain.id } as never)),
    });

    // لينك تسجيل + طلبات
    await db.registrationLink.create({ data: { centerId: c1.id, token: `qa-reg-${stamp}-${randomBytes(6).toString("hex")}`, label: "لينك QA سبتمبر", createdById: mgrMain.id, createdByName: mgrMain.name, useCount: 5 } });
    for (let i = 0; i < 5; i++) {
      await db.registrationSubmission.create({ data: { centerId: c1.id, idemKey: `qa-sub-${stamp}-${i}`, name: `متقدم QA ${i + 1}`, studentPhone: `0122000${String(1000 + i).slice(-4)}`, parentName: `ولي أمر QA ${i + 1}`, parentPhone: `0102000${String(2000 + i).slice(-4)}`, gradeName: "أولى ثانوي", status: "PENDING", reservedCode: String(50000 + i) } }).catch(() => null);
    }
  }

  /* ===== ملف بيانات الدخول للوكلاء ===== */
  const creds = {
    mode, baseUrlAgents: "http://127.0.0.1:4311", baseUrlLoad: "http://127.0.0.1:4312",
    centers: { main: c1.id, second: c2.id, third: c3.id },
    users: [
      { role: "MANAGER", label: "مدير كامل", username: `qa-mgr-${stamp}`, password: pw.mgr, centerId: c1.id, token: tokens.mgr },
      { role: "RECEPTIONIST", label: "كاشير مصرّح", username: `qa-rec-rich-${stamp}`, password: pw.rec, centerId: c1.id, token: tokens.recRich },
      { role: "RECEPTIONIST", label: "كاشير مقيد", username: `qa-rec-poor-${stamp}`, password: pw.poor, centerId: c1.id, token: tokens.recPoor },
      { role: "MANAGER", label: "مدير سنتر آخر", username: `qa-mgr2-${stamp}`, password: pw.mgr2, centerId: c2.id, token: tokens.mgr2 },
      ...teachUsers.map((u, i) => ({ role: "TEACHER", label: `مدرس ${i + 1}`, username: u.username, password: pw.teach, centerId: c1.id, teacherId: u.teacherId, token: teachTokens[i] })),
    ],
    teachers: teachers.map((t, i) => ({ name: t.name, phone: `0100000${String(i + 1).padStart(4, "0")}`, loginCode: String(1101 + i) })),
    students: { first: s1List[0], sample: s1List.slice(0, 20).map((s) => s.code), totalMain: N1 },
    groups: { g1: g1.id, g2: g2.id, g3: g3.id, g4: g4.id },
    note: "بيانات صناعية 100% — ممنوع استخدامها في الإنتاج",
  };
  writeFileSync("/home/z/my-project/qa/staging-credentials.json", JSON.stringify(creds, null, 2));
  console.log(`  ✓ ${sessionRows.length} حصة · ${attFinal.length + chargeFinal2.length} حضور/خصم · ${receiptRows.length} إيصال`);
  console.log("  ✓ qa/staging-credentials.json");
  console.log("━━━ البذر اكتمل ━━━");
}

main()
  .catch((e) => { console.error("CRASH:", e); process.exit(1); })
  .finally(async () => { await db.$disconnect(); });
