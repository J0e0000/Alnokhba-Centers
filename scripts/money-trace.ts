/**
 * بنود المالك 28/12 — الجزء التاني بند ١-٦: أداة تشخيص أرقام الفلوس.
 * ------------------------------------------------------------
 * بياخد studentId أو sessionId (من نص البرومبت أو argv) ويطبع المسارات الخمسة
 * برقم كل واحد فيهم — عشان أي فرق يبان في سطر واحد. السكربت من غير أسرار،
 * وبيقرا DATABASE_URL من البيئة زي أي سكريبت تشخيص تاني.
 *
 * التشغيل:
 *   npx tsx scripts/money-trace.ts --student <studentId>
 *   npx tsx scripts/money-trace.ts --session <sessionId>
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

function egp(pi: number): string {
  return `${(pi / 100).toLocaleString("en-EG", { maximumFractionDigits: 2 })} ج`;
}

async function main() {
  const args = process.argv.slice(2);
  const studentId = args.includes("--student") ? args[args.indexOf("--student") + 1] : null;
  const sessionId = args.includes("--session") ? args[args.indexOf("--session") + 1] : null;

  if (!studentId && !sessionId) {
    console.log("الاستخدام: npx tsx scripts/money-trace.ts --student <studentId>");
    console.log("          npx tsx scripts/money-trace.ts --session <sessionId>");
    process.exit(1);
  }

  if (studentId) {
    const st = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, name: true, code: true, registrations: { where: { status: "ACTIVE" }, select: { groupId: true, priceOverride: true, group: { select: { name: true, sessionPrice: true } } } } },
    });
    if (!st) { console.log("الطالب مش موجود."); process.exit(1); }
    console.log(`\n━━━ مسارات فلوس الطالب: ${st.name} (${st.code}) ━━━`);
    // ١) سعر المجموعة الحالي لكل تسجيل
    for (const r of st.registrations) {
      console.log(`١) سعر المجموعة الحالي — «${r.group.name}»: ${egp(r.group.sessionPrice)} ${r.priceOverride != null ? `(override: ${egp(r.priceOverride)})` : "(بدون override)"}`);
    }
    // ٢) سعر التسجيل (snapshot)
    for (const r of st.registrations) {
      console.log(`٢) سعر التسجيل المتثبت — «${r.group.name}»: ${r.priceOverride != null ? egp(r.priceOverride) : "مش متثبت (بيقرا من المجموعة الحالية)"}`);
    }
    // ٣) attendance.charged
    const atts = await db.attendance.findMany({
      where: { studentId },
      select: { charged: true, session: { select: { date: true, groupId: true, group: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    console.log("٣) attendance.charged (آخر ١٠):");
    for (const a of atts) console.log(`   ${a.session.date} — «${a.session.group?.name ?? "مفتوحة"}»: ${egp(a.charged ?? 0)}`);
    const chargedSum = atts.reduce((s, a) => s + (a.charged ?? 0), 0);
    // ٤) StudentTransaction
    const txns = await db.studentTransaction.findMany({
      where: { studentId, type: { in: ["CHARGE", "PAYMENT", "REFUND", "ADJUSTMENT"] } },
      select: { type: true, amount: true, reason: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    console.log("٤) StudentTransaction (آخر ١٠):");
    for (const t of txns) console.log(`   ${t.type} ${egp(t.amount)} — ${t.reason ?? ""}`);
    const agg = await db.studentTransaction.aggregate({ _sum: { amount: true }, where: { studentId } });
    console.log(`٥) الرصيد النهائي (SUM amount): ${egp(agg._sum.amount ?? 0)}`);
    // المعيار: الإيراد = مجموع charged — لو الرقم على الشاشة مختلف عن هنا، المسار اللي باين فيه الفرق هو المتهم
    console.log(`\nالخلاصة: مجموع آخر ١٠ تحميلات = ${egp(chargedSum)} (للمقارنة اليدوية — الرصيد الكامل من SUM)`);
  }

  if (sessionId) {
    const ses = await db.sessionInstance.findUnique({
      where: { id: sessionId },
      select: { id: true, date: true, status: true, totalRevenue: true, teacherShare: true, centerShare: true, presentCount: true, price: true, group: { select: { name: true, sessionPrice: true, teacherPercent: true } } },
    });
    if (!ses) { console.log("الحصة مش موجودة."); process.exit(1); }
    console.log(`\n━━━ مسارات فلوس الحصة: ${ses.group?.name ?? "مفتوحة"} (${ses.date}) — ${ses.status} ━━━`);
    const atts = await db.attendance.findMany({ where: { sessionId }, select: { charged: true, status: true } });
    const sumCharged = atts.filter((a) => a.status === "PRESENT" || a.status === "LATE").reduce((s, a) => s + (a.charged ?? 0), 0);
    console.log(`١) سعر المجموعة: ${egp(ses.group?.sessionPrice ?? 0)} · نسخة الحصة: ${egp(ses.price)}`);
    console.log(`٢) عدد الحضور: ${ses.presentCount ?? atts.filter((a) => a.status === "PRESENT" || a.status === "LATE").length}`);
    console.log(`٣) Σ attendance.charged (مصدر الإيراد الواحد): ${egp(sumCharged)}`);
    console.log(`٤) SessionInstance.totalRevenue (snapshot القفل): ${egp(ses.totalRevenue ?? 0)}`);
    const payAgg = await db.studentTransaction.aggregate({ _sum: { amount: true }, where: { sessionId, type: "PAYMENT" } });
    console.log(`٥) المتحصّل فعلاً (PAYMENT على الحصة): ${egp(payAgg._sum.amount ?? 0)}`);
    console.log(`\nالخلاصة: الفرق بين ٣ و٤ معناه الحصة اتقفلت وحصل تعديل بعدها — إعادة فتح وقفل بيولّد الرقم من Σ charged (نفس الرقم دايمًا).`);
    if (ses.totalRevenue != null && ses.totalRevenue !== sumCharged) {
      console.log(`⚠️ فرق حقيقي: snapshot=${egp(ses.totalRevenue)} ≠ Σcharged=${egp(sumCharged)} — التقرير بيقرا Σ بعد بنود المالك (الجزء التاني بند ١-٥).`);
    }
  }

  await db.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
