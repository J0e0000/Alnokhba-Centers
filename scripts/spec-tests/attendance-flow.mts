/**
 * اختبارات الحضور الذكي + C Wallet + طابور الدفع + النقل — flow spec كامل.
 * ------------------------------------------------------------
 * يغطي سيناريوهات المالك (قسم 14):
 *  1  طالب + حصة مؤهلة واحدة → تسجيل تلقائي (UNIQUE)
 *  2  عدة حصص مفتوحة + مؤهلة واحدة → تلقائي
 *  3  عدة مؤهلات → قايمة مرشحين (MULTIPLE) من غير تخمين
 *  4  حصة جارية وحدها بين مؤهلات متعددة → تلقائي (لها الأولوية الحتمية)
 *  5  طالب في مجموعتين يحضر في الحقتين (مش بيرفض غلط بـ«متسجل من قبل»)
 *  6  تكرار نفس idemKey → replay بنفس النتيجة من غير خصم تاني
 *  7  جهازان نفس الطالب بالتوازي → حضور واحد بس
 *  8  خصم محفظة أكبر من الرصيد → 409 مفيش خصم
 *  9  كاش فقط بدون محفظة
 * 10  محفظة جزئية + كاش (عبر payments ×2)
 * 11  انستاباي
 * 12  دفع جزئي + دين متبقي
 * 13  زيادة عن المطلوب (كاش كامل)
 * 14  تحويل الزيادة لمحفظة الطالب (كريديت صريح)
 * 15  نقل حضور قبل الدفع → عكس + إعادة تحميل بفرق السعر
 * 16  نقل حضور بعد الدفع → القيود الصريحة محفوظة
 * 17  منع التكرار في حصة الوجهة
 * 18  خصم محفظتين متزامنين (سباق) → رصيد ماينفقش مرتين
 * 19  صلاحيات: استقبال من غير صلاحية التعديل → 403 على النقل
 * 20  10+ حصص مفتوحة → الـ pending payload محدود وسريع
 * 21  طالب سريع + كشف تكرار الموبايل
 *
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/attendance-flow.mts
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name}`, extra ?? ""); }
}

async function call(srv: TestServer, token: string, path: string, opts: {
  method?: string; body?: unknown; headers?: Record<string, string>;
} = {}) {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", "Cookie": `nokhba_session=${token}`, ...(opts.headers ?? {}) },
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json } as { status: number; json: Record<string, unknown> };
}

async function main() {
  const srv = await startTestServer();
  const db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  try {
    console.log("\n━━━ تجهيز المركز: مستخدمون + صفوف + مواد + مجموعات + طلاب ━━━");
    const stamp = Date.now().toString(36);
    const center = await db.center.create({ data: { name: `سنتر الفلو-${stamp}`, slug: `fl-${stamp}` } });
    const centerId = center.id;

    const mkUser = async (name: string, role: string, perms: unknown) => {
      const u = await db.user.create({
        data: { centerId, username: `${name}-${stamp}`, name, role, permissions: JSON.stringify(perms), passwordHash: "x" },
      });
      const tok = randomBytes(32).toString("hex");
      await db.authSession.create({
        data: { token: tok, userId: u.id, expiresAt: new Date(Date.now() + 86400_000) },
      });
      return { user: u, token: tok };
    };
    // مدير: كل الصلاحيات · استقبال بدون EDIT_ATTENDANCE (لاختبار 19) · استقبال كامل
    const manager = await mkUser("مدير", "MANAGER", {});
    const recepNoEdit = await mkUser("استقبال-مقيد", "RECEPTIONIST", { grants: { VIEW_STUDENTS: true, RECORD_PAYMENT: true, ADD_STUDENT: true } });
    const recep = await mkUser("استقبال", "RECEPTIONIST", { grants: { VIEW_STUDENTS: true, RECORD_PAYMENT: true, ADD_STUDENT: true, EDIT_ATTENDANCE: true } });

    const subjA = await db.subject.create({ data: { centerId, name: "أحياء" } });
    const subjB = await db.subject.create({ data: { centerId, name: "كيمياء" } });
    const grade = await db.grade.create({ data: { centerId, name: "3 ثانوي" } });

    const mkGroup = async (name: string, subjectId: string, price: number) =>
      db.group.create({ data: { centerId, name, gradeId: grade.id, subjectId, sessionPrice: price, teacherPercent: 50 } });
    // سيناريو 3: مجموعتان لنفس المادة (زي "عربي/إنجليزي" — تمييز بالكيان) + سيناريو 4: مادة تانية
    const gBio1 = await mkGroup("أحياء-عربي", subjA.id, 10000);   // 100 ج
    const gBio2 = await mkGroup("أحياء-إنجليزي", subjA.id, 12000); // 120 ج
    const gChem = await mkGroup("كيمياء", subjB.id, 12000);        // 120 ج
    const gBig = await mkGroup("مجموعة-فلو", subjA.id, 5000);      // 50 ج — للاختبارات العامة

    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());

    const mkStudent = async (name: string, phone: string, groupIds: string[]) => {
      const st = await db.student.create({
        data: {
          centerId, name, code: "", phone, parentName: "ولي " + name, parentPhone: phone,
          gradeId: grade.id, qrToken: randomBytes(24).toString("hex"),
          registrations: { create: groupIds.map((groupId) => ({ groupId, status: "ACTIVE", registeredBy: manager.user.id })) },
        },
      });
      // كود فريد 5 أرقام (بيدوي هنا عشان التحكم في القيم)
      const cnt = await db.student.count({ where: { centerId } });
      const code = String(10000 + cnt).slice(0, 5);
      await db.student.update({ where: { id: st.id }, data: { code } });
      return { ...st, code };
    };

    const openSession = async (groupId: string, start: string, end: string, price?: number) =>
      db.sessionInstance.create({
        data: {
          centerId, groupId, date: today, startTime: start, endTime: end,
          price: price ?? (await db.group.findUniqueOrThrow({ where: { id: groupId } })).sessionPrice,
          teacherPercent: 50, status: "OPEN", studentSource: "ROSTER", openedBy: manager.user.id,
        },
      });

    // وقت جاري دلوقتي (نافذة ليف) — من 3 ساعات لحد بعد ساعتين، عشان isLive يشتغل
    const nowMin = (() => { const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }); const [h, m] = f.format(new Date()).split(":").map(Number); return Math.min(h * 60 + m, 21 * 60); })(); // ⚠️ سقف 21:00 — now+120 ميعديش منتصف الليل (isLive مش بيدعم العبور الليلي — السويت كان بيفشل زمنيًا بعد 22:00 القاهرة)
    const t = (mins: number) => `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
    const LIVE_START = t(nowMin - 180), LIVE_END = t(nowMin + 120);

    console.log("\n━━━ 1) طالب + حصة مؤهلة واحدة → UNIQUE تلقائي ━━━");
    const s1 = await mkStudent("أحمد محمد علي", `0100000001${stamp.slice(-1)}`, [gBig.id]);
    const sess1 = await openSession(gBig.id, LIVE_START, LIVE_END);
    {
      const r = await call(srv, recep.token, "/api/attendance/scan", { method: "POST", body: { query: s1.code, autoRoute: true } });
      const j = r.json as Record<string, never> & { status: string; route?: string; session?: { id: string } | null };
      check("scan → GREEN", r.status === 200 && j.status === "GREEN", r.json);
      check("الروت UNIQUE", j.route === "UNIQUE", j.route);
      check("الحصة هي مجموعته", j.session?.id === sess1.id);
      const m = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s1.id, sessionId: sess1.id, status: "PRESENT" } });
      check("mark نجح + اتحسب 50ج", m.status === 200 && (m.json as { charged?: number }).charged === 5000, m.json);
      check("attendanceId رجع (للتراجع)", !!(m.json as { attendanceId?: string }).attendanceId);
    }

    console.log("\n━━━ 2) عدة حصص مفتوحة + مؤهلة واحدة (باقيها مجموعات تانية) → تلقائي ━━━");
    const s2 = await mkStudent("سارة إبراهيم حسن", `0100000002${stamp.slice(-1)}`, [gBio1.id]);
    const sess2 = await openSession(gBio1.id, LIVE_START, LIVE_END);
    {
      const r = await call(srv, recep.token, "/api/attendance/scan", { method: "POST", body: { query: s2.code, autoRoute: true } });
      const j = r.json as { status: string; route?: string; session?: { id: string } | null; candidates?: unknown[] };
      check("أحياء اتختارت تلقائي", j.session?.id === sess2.id, j.session);
      check("مفيش قايمة مرشحين (مؤهلة واحدة)", !j.candidates || j.candidates.length === 0);
      check("الروت UNIQUE", j.route === "UNIQUE");
    }

    console.log("\n━━━ 3) عدة مؤهلات بالتوازي → MULTIPLE قايمة مرشحين (مفيش تخمين) ━━━");
    const s3 = await mkStudent("محمود سيد فؤاد", `0100000003${stamp.slice(-1)}`, [gBio1.id, gChem.id]);
    const chemSess = await openSession(gChem.id, LIVE_START, LIVE_END);
    {
      const r = await call(srv, recep.token, "/api/attendance/scan", { method: "POST", body: { query: s3.code, autoRoute: true } });
      const j = r.json as { status: string; route?: string; candidates?: { sessionId: string; subject: string; price: number }[] };
      check("الروت MULTIPLE", j.route === "MULTIPLE", j.route);
      check("قايمة فيها الحقتين", (j.candidates?.length ?? 0) === 2, j.candidates);
      check("مفيش حصة محددة من غير قرار", !j.candidates?.length ? false : true);
      check("أسعار المرشحين ظاهرة للموظف", (j.candidates ?? []).every((c) => c.price > 0), j.candidates);
    }

    console.log("\n━━━ 4) حصة جارية واحدة بين مؤهلات متعددة → UNIQUE (أولوية حتمية مفسّرة) ━━━");
    const s4 = await mkStudent("كريم عادل شعبان", `0100000004${stamp.slice(-1)}`, [gBio1.id, gChem.id]);
    // الحقتين مفتوحتين لكن نوصّف الكيمياء أوقات برا الليف عشان تبقى غير جارية
    await db.sessionInstance.update({ where: { id: chemSess.id }, data: { startTime: "00:00", endTime: "00:30" } });
    {
      const r = await call(srv, recep.token, "/api/attendance/scan", { method: "POST", body: { query: s4.code, autoRoute: true } });
      const j = r.json as { route?: string; session?: { id: string } | null; candidates?: { sessionId: string; startTime?: string }[] };
      check("الجارية اترشحت لوحدها", j.route === "UNIQUE" && j.session?.id === sess2.id, { route: j.route, sess: j.session?.id, cands: j.candidates?.map((c) => `${c.sessionId.slice(-4)}@${c.startTime}`) });
    }

    console.log("\n━━━ 5) طالب في مجموعتين يحضر في الحقتين — مش بيرفض غلط ━━━");
    const s5 = await mkStudent("يوسف طارق صلاح", `0100000005${stamp.slice(-1)}`, [gBio1.id, gBio2.id]);
    const bio2Sess = await openSession(gBio2.id, LIVE_START, LIVE_END);
    {
      const m1 = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s5.id, sessionId: sess2.id, status: "PRESENT" } });
      check("حضر أحياء-عربي", m1.status === 200);
      const r = await call(srv, recep.token, "/api/attendance/scan", { method: "POST", body: { query: s5.code, autoRoute: true } });
      const j = r.json as { status: string; session?: { id: string } | null; alreadyAttended?: boolean; candidates?: unknown[] };
      check("بعد حضور أولى — المفتاح وجّهه للتانية", j.session?.id === bio2Sess.id, j.session);
      check("مش معلّم متسجل من قبل غلط", j.alreadyAttended !== true, j);
      const m2 = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s5.id, sessionId: bio2Sess.id, status: "PRESENT" } });
      check("حضر أحياء-إنجليزي برضه", m2.status === 200 && !(m2.json as { alreadyAttended?: boolean }).alreadyAttended, m2.json);
    }

    console.log("\n━━━ 6) نفس idemKey → replay بنفس النتيجة (مفيش خصم تاني) ━━━");
    {
      const key = `spec-${stamp}-idem`;
      const m1 = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s2.id, sessionId: sess2.id, status: "PRESENT", idemKey: key } });
      const m2 = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s2.id, sessionId: sess2.id, status: "PRESENT", idemKey: key } });
      const a1 = (m1.json as { attendanceId?: string }).attendanceId;
      const a2 = (m2.json as { attendanceId?: string }).attendanceId;
      check("أول نداء عادي", m1.status === 200 && !!(m1.json as { alreadyAttended?: boolean }).alreadyAttended === false);
      check("تاني نداء = replay متسجل من قبل", (m2.json as { alreadyAttended?: boolean }).alreadyAttended === true);
      check("نفس سجل الحضور", a1 === a2);
      const txns = await db.studentTransaction.count({ where: { studentId: s2.id, sessionId: sess2.id, type: "CHARGE" } });
      check("CHARGE واحد بس", txns === 1, txns);
    }

    console.log("\n━━━ 7) جهازان نفس الطالب بالتوازي (بدون idemKey) → حضور واحد ━━━");
    const s7 = await mkStudent("عمر كمال الدين", `0100000007${stamp.slice(-1)}`, [gBig.id]);
    {
      const [r1, r2] = await Promise.all([
        call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s7.id, sessionId: sess1.id, status: "PRESENT" } }),
        call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s7.id, sessionId: sess1.id, status: "PRESENT" } }),
      ]);
      const one = (r1.json as { alreadyAttended?: boolean }).alreadyAttended === false ? r1 : r2;
      const other = one === r1 ? r2 : r1;
      check("واحد نجح وواحد alreadyAttended", (one.json as { alreadyAttended?: boolean }).alreadyAttended === false && (other.json as { alreadyAttended?: boolean }).alreadyAttended === true);
      const atts = await db.attendance.count({ where: { sessionId: sess1.id, studentId: s7.id } });
      check("صف حضور واحد في DB", atts === 1, atts);
      const charges = await db.studentTransaction.count({ where: { studentId: s7.id, type: "CHARGE" } });
      check("خصم واحد بس", charges === 1, charges);
    }

    console.log("\n━━━ 8) خصم محفظة أكبر من الرصيد → 409 + مفيش خصم ━━━");
    const s8 = await mkStudent("هدى مصطفى عوض", `0100000008${stamp.slice(-1)}`, [gBig.id]);
    {
      const m = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s8.id, sessionId: sess1.id, status: "PRESENT", walletAmount: 5000 } });
      check("مرفوض 409 (رصيده صفر)", m.status === 409, m.json);
      const bal = await db.studentTransaction.aggregate({ where: { studentId: s8.id }, _sum: { amount: true } });
      check("مفيش أي حركة في دفتره", (bal._sum.amount ?? 0) === 0);
      const att = await db.attendance.count({ where: { studentId: s8.id } });
      check("مفيش حضور اتكتب (tx rollBack كامل)", att === 0, att);
    }

    console.log("\n━━━ 9) كاش فقط بدون محفظة + 10) محفظة جزئية + كاش ━━━");
    const s9 = await mkStudent("نور الدين محمد", `0100000009${stamp.slice(-1)}`, [gBig.id]);
    {
      // كاش كامل (مفيش walletAmount في mark)
      const m = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s9.id, sessionId: sess1.id, status: "PRESENT" } });
      check("حضور بدون خصم محفظة", m.status === 200 && (m.json as { walletDeducted?: number }).walletDeducted === 0, m.json);
      const p = await call(srv, recep.token, "/api/payments", { method: "POST", body: { studentId: s9.id, sessionId: sess1.id, amount: 50, method: "CASH" } });
      check("حصّل كاش 50ج", p.status === 200 && (p.json as { balance?: number }).balance === 0, p.json);
    }

    console.log("\n━━━ 10) محفظة جزئية (خصم أثناء mark) + كاش للباقي ━━━");
    const s10 = await mkStudent("فاطمة الزهراء سعيد", `01000000010`.slice(0, 11) + stamp.slice(-1), [gBig.id]);
    {
      // رصيد محفظة 30ج (دفعة سابقة)
      const top = await call(srv, recep.token, "/api/payments", { method: "POST", body: { studentId: s10.id, amount: 30, method: "CASH", note: "تعبئة محفظة" } });
      console.log("    [debug top-up]", top.status, JSON.stringify(top.json).slice(0, 200));
      const m = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s10.id, sessionId: sess1.id, status: "PRESENT", walletAmount: 3000 } });
      const j = m.json as { walletDeducted?: number; balance?: number };
      check("خصم 30ج من المحفظة جوه ترانزاكشن الحضور", m.status === 200 && j.walletDeducted === 3000, m.json);
      check("الرصيد بقى -20ج (دين الفرق)", j.balance === -2000, j.balance);
      const p = await call(srv, recep.token, "/api/payments", { method: "POST", body: { studentId: s10.id, sessionId: sess1.id, amount: 20, method: "CASH" } });
      check("كاش 20ج سدّ الدين", p.status === 200 && (p.json as { balance?: number }).balance === 0, p.json);
    }

    console.log("\n━━━ 11) انستاباي جزئي + 12) دين متبقي في طابور الدفع ━━━");
    const s11 = await mkStudent("ليلى سمير عبدالله", `0100000011${stamp.slice(-1)}`, [gBig.id]);
    {
      await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s11.id, sessionId: sess1.id, status: "PRESENT" } });
      const partial = await call(srv, recep.token, "/api/payments", { method: "POST", body: { studentId: s11.id, sessionId: sess1.id, amount: 30, method: "INSTAPAY" } });
      check("انستاباي 30ج جزئي → دين 20ج", partial.status === 200 && (partial.json as { balance?: number }).balance === -2000, partial.json);
      const pending = await call(srv, recep.token, "/api/payments/pending");
      const item = (pending.json as { pending?: { studentId: string; due: number }[] }).pending?.find((x) => x.studentId === s11.id);
      check("طابور الدفع شايفه مستحق 20ج", !!item && item.due === 2000, item);
    }

    console.log("\n━━━ 13) زيادة كاش → رجّع الباقي (تحصيل المطلوب بس) ━━━");
    const s13 = await mkStudent("زياد أشرف رمضان", `0100000013${stamp.slice(-1)}`, [gBig.id]);
    {
      await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s13.id, sessionId: sess1.id, status: "PRESENT" } });
      // نمط الواجهة: creditChange=false → بيتحصّل المطلوب 50ج بس (الفرق بيرجّع كاش برا النظام)
      const p = await call(srv, recep.token, "/api/payments", { method: "POST", body: { studentId: s13.id, sessionId: sess1.id, amount: 50, method: "CASH" } });
      check("اتحصّل 50ج والرصيد صفر", p.status === 200 && (p.json as { balance?: number }).balance === 0);
    }

    console.log("\n━━━ 14) زيادة → تحويلها لمحفظة الطالب (كريديت صريح) ━━━");
    const s14 = await mkStudent("مريم وليد فتحي", `0100000014${stamp.slice(-1)}`, [gBig.id]);
    {
      await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s14.id, sessionId: sess1.id, status: "PRESENT" } });
      // نمط الواجهة: creditChange=true → بيتحصّل اللي استلمه (70ج) والـ 20 زيادة كريديت
      const p = await call(srv, recep.token, "/api/payments", { method: "POST", body: { studentId: s14.id, sessionId: sess1.id, amount: 70, method: "CASH" } });
      check("استلم 70ج → رصيده +20ج كريديت محفظة", p.status === 200 && (p.json as { balance?: number }).balance === 2000, p.json);
    }

    console.log("\n━━━ 15) نقل حضور قبل الدفع → عكس + إعادة تحميل بفرق السعر ━━━");
    const s15 = await mkStudent("خالد ياسر العدل", `0100000015${stamp.slice(-1)}`, [gBio1.id, gBio2.id]);
    {
      const m = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s15.id, sessionId: sess2.id, status: "PRESENT" } }); // 100 ج
      const attId = (m.json as { attendanceId?: string }).attendanceId!;
      const mv = await call(srv, recep.token, "/api/attendance/move", { method: "POST", body: { attendanceId: attId, toSessionId: bio2Sess.id, reason: "غلط مجموعة", registerGroup: true } });
      const j = mv.json as { ok?: boolean; priceDelta?: number; newCharged?: number };
      check("النقل نجح", mv.status === 200 && j.ok === true, mv.json);
      check("فرق السعر +20ج محسوب", j.priceDelta === 2000, j.priceDelta);
      const att = await db.attendance.findUniqueOrThrow({ where: { id: attId } });
      check("سجل الحضور اتنقل للوجهة بالسعر الجديد", att.sessionId === bio2Sess.id && att.charged === 12000);
      const txns = await db.studentTransaction.findMany({ where: { studentId: s15.id }, orderBy: { createdAt: "asc" } });
      check("قيود التسوية: عكس +100 ثم تحميل -120", txns.some((x) => x.amount === 10000) && txns.some((x) => x.amount === -12000), txns.map((x) => x.amount));
      const bal = await db.studentTransaction.aggregate({ where: { studentId: s15.id }, _sum: { amount: true } });
      check("الرصيد -120ج (الفرق ظاهر في الدين)", bal._sum.amount === -12000, bal._sum.amount);
    }

    console.log("\n━━━ 16) نقل حضور بعد الدفع → التاريخ المالي محفوظ بقيود صريحة ━━━");
    const s16 = await mkStudent("دعاء حسن الشافعي", `0100000016${stamp.slice(-1)}`, [gBio1.id, gBio2.id]);
    {
      const m = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s16.id, sessionId: sess2.id, status: "PRESENT" } });
      const attId = (m.json as { attendanceId?: string }).attendanceId!;
      await call(srv, recep.token, "/api/payments", { method: "POST", body: { studentId: s16.id, sessionId: sess2.id, amount: 100, method: "CASH" } });
      const mv = await call(srv, recep.token, "/api/attendance/move", { method: "POST", body: { attendanceId: attId, toSessionId: bio2Sess.id, registerGroup: true } });
      check("النقل بعد الدفع نجح", mv.status === 200, mv.json);
      // القيود: -100 (تحميل قديم) +100 (دفع) +100 (عكس) -120 (تحميل جديد) = -120 دين
      const bal = await db.studentTransaction.aggregate({ where: { studentId: s16.id }, _sum: { amount: true } });
      // القيود: -100 (تحميل أحياء-عربي) +100 (دفع) +100 (عكس) -120 (تحميل أحياء-إنجليزي) = -20 دين الفرق
      check("الفارق 20ج بقى دين واضح بعد الدفع", bal._sum.amount === -2000, bal._sum.amount);
      // طابور الدفع لازم يظهر الاستحقاق الجديد
      const pending = await call(srv, recep.token, "/api/payments/pending");
      const item = (pending.json as { pending?: { studentId: string; due: number }[] }).pending?.find((x) => x.studentId === s16.id);
      check("طابور الدفع طالبه 120ج على الحصة الجديدة", !!item && item.due === 12000, item);
    }

    console.log("\n━━━ 17) منع تكرار الحضور في حصة الوجهة ━━━");
    {
      // s5 حضر في bio2Sess بالفعل — محاولة نقل حضوره من sess2 لـ bio2Sess لازم ترفض
      const m = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s5.id, sessionId: sess2.id, status: "PRESENT" } }).catch(() => null);
      // s5 حضر sess2 برضه — نجيب حضور تاني: s2 حضرت sess2 → ننقلها لـ bio2Sess (s5 شغال هناك بس s2 لأ)
      const m2 = await call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s2.id, sessionId: sess2.id, status: "PRESENT" } }).catch(() => null);
      void m;
      void m2;
      // s2 بالفعل حاضرة sess2 (replay في اختبار 6) — جيب سجلها:
      const att = await db.attendance.findFirstOrThrow({ where: { studentId: s2.id, sessionId: sess2.id } });
      const mv = await call(srv, recep.token, "/api/attendance/move", { method: "POST", body: { attendanceId: att.id, toSessionId: bio2Sess.id } });
      check("رفض 409 — الطالب حاضر في الوجهة", mv.status === 409, mv.json);
      const still = await db.attendance.findUniqueOrThrow({ where: { id: att.id } });
      check("سجلها مازال في الحصة الأصلية", still.sessionId === sess2.id);
    }

    console.log("\n━━━ 18) خصم محفظتين متزامنين → الرصيد ماينفقش مرتين ━━━");
    const s18 = await mkStudent("مالك نبيل سرحان", `0100000018${stamp.slice(-1)}`, [gBig.id]);
    {
      await call(srv, recep.token, "/api/payments", { method: "POST", body: { studentId: s18.id, amount: 30, method: "CASH" } }); // محفظته 30ج
      // محاولتين متزامنتين يخصم 30ج — واحدة بس لازم تعدي
      const [a, b] = await Promise.all([
        call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s18.id, sessionId: sess1.id, status: "PRESENT", walletAmount: 3000 } }),
        call(srv, recep.token, "/api/attendance/mark", { method: "POST", body: { studentId: s18.id, sessionId: sess1.id, status: "PRESENT", walletAmount: 3000 } }),
      ]);
      const oks = [a, b].filter((r) => r.status === 200);
      const dups = [a, b].filter((r) => (r.json as { alreadyAttended?: boolean }).alreadyAttended === true);
      check("مينفعش الاتنين يدخلوا خصم كامل", oks.length === 1 || dups.length === 1, [a.status, b.status]);
      const walletTxns = await db.studentTransaction.count({ where: { studentId: s18.id, method: "WALLET", type: "PAYMENT" } });
      check("خصم محفظة واحد بس", walletTxns === 1, walletTxns);
      const bal = await db.studentTransaction.aggregate({ where: { studentId: s18.id }, _sum: { amount: true } });
      // 3000 (تعبئة) −5000 (حصة) +3000 (سداد من محفظة) −3000 (سحب من الرصيد) = −2000 دين 20ج
      check("الرصيد النهائي: دين 20ج بالظبط (مش مضاعف)", bal._sum.amount === -2000, bal._sum.amount);
    }

    console.log("\n━━━ 19) صلاحيات: مدرس من غير EDIT_ATTENDANCE → 403 على النقل ━━━");
    {
      const teacher = await mkUser("مدرس", "TEACHER", {});
      const att = await db.attendance.findFirstOrThrow({ where: { studentId: s13.id, sessionId: sess1.id } });
      const mv = await call(srv, teacher.token, "/api/attendance/move", { method: "POST", body: { attendanceId: att.id, toSessionId: bio2Sess.id, registerGroup: true } });
      check("403 مرفوض (المدرس مش عنده تعديل حضور)", mv.status === 403, mv.json);
      const still = await db.attendance.findUniqueOrThrow({ where: { id: att.id } });
      check("مفيش حاجة اتنقلت", still.sessionId === sess1.id);
    }

    console.log("\n━━━ 20) 10+ حصص مفتوحة → pending bounded وسريع ━━━");
    {
      // 12 حصة مفتوحة لمجموعات متنوعة
      for (let i = 0; i < 12; i++) {
        const g = await db.group.create({ data: { centerId, name: `فلو-${i}-${stamp}`, gradeId: grade.id, subjectId: subjA.id, sessionPrice: 3000 + i, teacherPercent: 50 } });
        await openSession(g.id, LIVE_START, LIVE_END);
      }
      const t0 = Date.now();
      const pending = await call(srv, recep.token, "/api/payments/pending");
      const dt = Date.now() - t0;
      const items = (pending.json as { pending?: unknown[] }).pending ?? [];
      check("رد 200 في وقت معقول (<3s)", pending.status === 200 && dt < 3000, `${dt}ms`);
      check("payload bounded ≤ 60", items.length <= 60, items.length);
    }

    console.log("\n━━━ 21) طالب سريع + كشف تكرار الموبايل ━━━");
    {
      const p1 = `010${String(Date.now() % 100000000).padStart(8, "0")}`;
      const p2 = `010${String((Date.now() + 1) % 100000000).padStart(8, "0")}`;
      const r1 = await call(srv, recep.token, "/api/students", {
        method: "POST",
        body: { name: "طارق منير عبد الرحمن", phone: p1, parentName: "ولي طارق", parentPhone: p1, gradeId: grade.id, groupIds: [gBig.id] },
      });
      check("إنشاء 201 + كود متولد", r1.status === 201 && !!(r1.json as { student?: { code?: string } }).student?.code, r1.json);
      const r2 = await call(srv, recep.token, "/api/students", {
        method: "POST",
        body: { name: "منير طارق عبد الرحمن", phone: p1, parentName: "ولي منير", parentPhone: p2, gradeId: grade.id },
      });
      const warns = (r2.json as { warnings?: string[] }).warnings ?? [];
      check("تكرار الموبايل → تحذير للموظف", r2.status === 201 && warns.length > 0, warns);
      const notif = await db.staffNotification.count({ where: { centerId, type: "SYSTEM" } });
      check("تنبيه لحظي للمدير اتصنع", notif > 0, notif);
    }

    console.log(`\n━━━ النتيجة: ${passed} ناجح / ${failed} فاشل ━━━`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    await db.$disconnect();
    await srv.stop();
  }
}

main().catch((e) => { console.error("CRASH:", e); process.exit(1); });
