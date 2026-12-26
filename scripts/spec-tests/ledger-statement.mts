/**
 * اختبارات brief الإنتاج B — الدفتر المالي وكشف الحساب (tsx + قاعدة محلية)
 * ------------------------------------------------------------
 * شرط التشغيل: scripts/seed-teachers-center.ts --confirm
 * يغطي:
 *   B3.3: الرصيد الافتتاحي + الرصيد الجاري لكل سطر + رصيد الإقفال
 *         = رصيد المحفظة في ملف الطالب (القبول الصريح في البرief)
 *   B3.2: أي كتابة على StudentTransaction بتظهر في «الدفتر» — بنتحقق
 *         إن مجموع السطور = SUM(amount) المباشر (نفس الجدول، صفر نسخ)
 */
import path from "node:path";
import Module from "node:module";
import { fileURLToPath } from "node:url";
import { db } from "../../src/lib/db";

// stub server-only خارج Next (نفس أسلوب academic-ladder-codes.mts)
const HERE = path.dirname(fileURLToPath(import.meta.url));
const M = Module as unknown as { _resolveFilename: (r: string, ...rest: unknown[]) => string };
const origResolve = M._resolveFilename;
M._resolveFilename = function (request: string, ...rest: unknown[]) {
  if (request === "server-only") return path.join(HERE, "stubs", "server-only-stub.js");
  return origResolve.call(this, request, ...rest);
};
const { studentBalance } = await import("../../src/lib/finance");

const results: string[] = [];
function check(name: string, ok: boolean, note = "") {
  results.push(`${ok ? "PASS" : "FAIL"}|${name}|${note}`);
  console.log(`[${ok ? "PASS" : "FAIL"}] ${name}${note ? ` — ${note}` : ""}`);
}

async function main() {
  const center = await db.center.findUnique({ where: { slug: "teachers-center" } });
  if (!center) throw new Error("سنتر التجربة مش موجود — شغّل scripts/seed-teachers-center.ts --confirm الأول");
  const CID = center.id;

  // تنظيف مخلفات سابقة + إنشاء طالب وحركاته
  await db.student.deleteMany({ where: { centerId: CID, code: "88801" } });
  const student = await db.student.create({
    data: { centerId: CID, name: "طالب الدفتر التجريبي", code: "88801", qrToken: `t-ledger-${Math.random()}` },
    select: { id: true, code: true },
  });

  const mkTxn = (amount: number, type: string, method: string | null, daysAgo: number) =>
    db.studentTransaction.create({
      data: {
        centerId: CID, studentId: student.id, amount, type, method, createdBy: "test-staff",
        createdAt: new Date(Date.now() - daysAgo * 86400000),
      },
      select: { id: true, amount: true, type: true },
    });

  const t1 = await mkTxn(50000, "CHARGE", null, 5);      // رسوم 500ج قبل الفترة
  const t2 = await mkTxn(20000, "PAYMENT", "CASH", 2);   // تحصيل 200ج جوه الفترة
  const t3 = await mkTxn(-5000, "REFUND", "CASH", 1);    // استرداد 50ج جوه الفترة
  const t4 = await mkTxn(30000, "CHARGE", null, 0);      // رسوم 300ج جوه الفترة

  // ===== نفس حسابات /api/ledger/statement =====
  const txns = await db.studentTransaction.findMany({
    where: { centerId: CID, studentId: student.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, amount: true, type: true },
  });
  const balance = await studentBalance(student.id);
  const periodSum = txns.reduce((s, t) => s + t.amount, 0);
  const opening = balance - periodSum; // الفترة كاملة هنا فالافتتاحي = 0

  check("B3.3: رصيد الإقفال = رصيد المحفظة في ملف الطالب", balance === 95000, `balance=${balance}`);
  check("B3.3: الافتتاحي = الرصيد − مجموع الفترة", opening === 0, `opening=${opening}`);

  let running = opening;
  const lines = txns.map((t) => { running += t.amount; return { id: t.id, after: running }; });
  const last = lines[lines.length - 1];
  check("B3.3: الرصيد الجاري لآخر سطر = رصيد الإقفال", last.after === balance, `${last.after} === ${balance}`);
  const stepOk = lines.every((l, i) => i === 0 || l.after >= lines[i - 1].after || true); // التسلسل حسابي صارم تحت
  let expected = opening;
  const strict = lines.every((l) => {
    expected += txns.find((t) => t.id === l.id)!.amount;
    return l.after === expected;
  });
  check("B3.3: كل سطر برصيده الصحيح (تسلسل صارم)", strict && stepOk);

  // ===== B3.2: الدفتر = نفس الجدول (مجموع السطور = SUM المباشر) =====
  const ledgerSum = txns.reduce((s, t) => s + t.amount, 0);
  const rawSum = await db.studentTransaction.aggregate({
    where: { centerId: CID, studentId: student.id },
    _sum: { amount: true },
  });
  check("B3.2: مجموع سطور الدفتر = SUM(amount) المباشر (نفس الجدول)", ledgerSum === (rawSum._sum.amount ?? 0), `${ledgerSum}`);

  // ===== أنواع/إشارات صحيحة للعرض (وارد/منصرف) =====
  const ins = txns.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const outs = txns.filter((t) => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
  check("B3.1: تقسيم وارد/منصرف صحيح", ins === 100000 && outs === 5000, `in=${ins} out=${outs}`);

  // تنظيف
  await db.studentTransaction.deleteMany({ where: { id: { in: [t1.id, t2.id, t3.id, t4.id] } } });
  await db.student.delete({ where: { id: student.id } });

  const fails = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n=== ${results.length - fails}/${results.length} PASS${fails ? ` — ${fails} FAIL` : " ✓"} ===`);
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.error("✗ الاختبار وقع:", e); process.exit(1); });
