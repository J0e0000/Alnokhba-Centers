/**
 * حساب كامل فيه 5000 طالب — على قاعدة التطوير المحلية فقط (مش الإنتاج).
 *  - الأكواد بالترتيب: 10001 → 15000 (5 أرقام، فريدة لكل سنتر)
 *  - المراحل عشوائية (6 مراحل إعدادي/ثانوي) — عشوائية ثابتة البذرة عشان قابلية التكرار
 *  - أسعار الحصص أرقام صحيحة من {100, 150, 200} ج — مخزنة بالقرش (10000/15000/20000)
 * تشغيل: npx tsx scripts/seed-bulk-5k.mts
 */
import { PrismaClient } from "@prisma/client";
import { scryptSync, randomBytes } from "node:crypto";

const db = new PrismaClient();
const PREFIX = "bulk5k"; // بادئة السنتر واليوزر — لسهولة التنظيف بعدين

// عشوائية ثابتة البذرة (mulberry32) — نفس النتيجة كل تشغيل
function rng(seed: number) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261122);
const pick = <T,>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

const GRADES = [
  "الأول الإعدادي", "الثاني الإعدادي", "الثالث الإعدادي",
  "الأول الثانوي", "الثاني الثانوي", "الثالث الثانوي",
];
const PRICES_J = [100, 150, 200]; // جنيه — هتتخزن ×100 قرش
const FIRST_M = ["أحمد", "محمد", "يوسف", "عمر", "خالد", "مصطفى", "ياسين", "زياد", "علي", "كريم", "سيف", "حسن"];
const FIRST_F = ["سلمى", "مريم", "نور", "حبيبة", "جنى", "مريم", "فريدة", "روان", "أسماء", "هنا", "ملك", "لينا"];
const MID = ["محمد", "أحمد", "محمود", "عبد الرحمن", "السيد", "إبراهيم", "سعيد", "كامل"];
const FAMILY = ["السيد", "عبد الله", "شعبان", "المنسي", "حسنين", "زكي", "الشريف", "عوض", "سلطان", "دردير", "الغندور", "خطاب"];

async function main() {
  const ts = Date.now();
  const center = await db.center.create({
    data: { name: "النخبة — حساب 5000 طالب", slug: `${PREFIX}-${ts}`, phone: "01000000000" },
  });
  const cid = center.id;
  console.log("CENTER:", center.name, "| slug:", center.slug, "| id:", cid);

  await db.user.create({
    data: { centerId: cid, username: `${PREFIX}mgr`, passwordHash: hashPassword("bulk1234"), name: "أحمد المدير", role: "MANAGER" },
  });

  // المراحل — لكل مرحلة صفها الخاص عشان التوزيع العشوائي
  const grades: { id: string; name: string }[] = [];
  for (const g of GRADES) {
    const row = await db.grade.create({ data: { centerId: cid, name: g, order: grades.length } });
    grades.push({ id: row.id, name: row.name });
  }

  const subjects = [];
  for (const n of ["رياضة", "فيزياء", "كيمياء", "إنجليزي"]) {
    subjects.push(await db.subject.create({ data: { centerId: cid, name: n } }));
  }
  const t1 = await db.teacher.create({ data: { centerId: cid, name: "أ. محمود سعيد", phone: "01111111111" } });
  const t2 = await db.teacher.create({ data: { centerId: cid, name: "أ. هدى فؤاد", phone: "01111111112" } });

  // مجموعات: لكل مرحلة مجموعتان بأسعار صحيحة من {100,150,200} ج — 12 مجموعة
  let pi = 0;
  for (const gr of grades) {
    for (let k = 0; k < 2; k++) {
      const price = PRICES_J[pi % PRICES_J.length] * 100; // قرش
      pi++;
      await db.group.create({
        data: {
          centerId: cid, name: `م${k + 1}`, gradeId: gr.id,
          subjectId: subjects[(pi + k) % subjects.length].id,
          teacherId: pi % 2 === 0 ? t1.id : t2.id,
          sessionPrice: price, teacherPercent: 55, room: `قاعة ${(pi % 4) + 1}`,
        },
      });
    }
  }

  // 5000 طالب — أكواد بالترتيب 10001→15000، مراحل عشوائية
  const N = 5000;
  const rows: { centerId: string; code: string; qrToken: string; name: string; gradeId: string; parentPhone: string }[] = [];
  for (let i = 0; i < N; i++) {
    const code = String(10001 + i); // بالترتيب
    const male = rand() < 0.5;
    const name = `${male ? pick(FIRST_M) : pick(FIRST_F)} ${pick(MID)} ${pick(FAMILY)}`;
    const grade = pick(grades);
    rows.push({
      centerId: cid,
      code,
      qrToken: `${PREFIX}-${ts}-${code}`,
      name,
      gradeId: grade.id,
      parentPhone: `01${pick(["0", "1", "2", "5"])}${String(Math.floor(rand() * 1e8)).padStart(8, "0")}`,
    });
  }
  for (let i = 0; i < rows.length; i += 500) {
    await db.student.createMany({ data: rows.slice(i, i + 500) });
  }

  // ===== تحقق بالأرقام (مش كلام) =====
  const count = await db.student.count({ where: { centerId: cid } });
  const byGrade = await db.student.groupBy({ by: ["gradeId"], where: { centerId: cid }, _count: { _all: true } });
  const gradeName = new Map(grades.map((g) => [g.id, g.name]));
  const first = await db.student.findFirst({ where: { centerId: cid }, orderBy: { code: "asc" } });
  const last = await db.student.findFirst({ where: { centerId: cid }, orderBy: { code: "desc" } });
  const groups = await db.group.findMany({ where: { centerId: cid }, select: { sessionPrice: true, gradeId: true } });
  const pricesOK = groups.every((g) => PRICES_J.includes(g.sessionPrice / 100));
  const dupCodes = await db.student.groupBy({ by: ["code"], where: { centerId: cid }, _count: { _all: true }, having: { code: { _count: { gt: 1 } } } });

  console.log("——— التحقق ———");
  console.log("عدد الطلاب:", count, "(المطلوب 5000)", count === 5000 ? "✓" : "✗");
  console.log("أول كود:", first?.code, "| آخر كود:", last?.code, "| تكرار أكواد:", dupCodes.length === 0 ? "لا ✓" : "فيه ✗");
  console.log("توزيع المراحل العشوائي:");
  for (const r of byGrade.sort((a, b) => gradeName.get(a.gradeId)!.localeCompare(gradeName.get(b.gradeId)!))) {
    console.log("  ", gradeName.get(r.gradeId), "→", r._count._all, "طالب");
  }
  console.log("مجموعات:", groups.length, "| كل الأسعار صحيحة من {100,150,200} ج:", pricesOK ? "✓" : "✗");
  console.log("أسعار المجموعات (ج):", groups.map((g) => g.sessionPrice / 100).join("، "));
  console.log("دخول:", `${PREFIX}mgr / bulk1234`);
  process.exit(0);
}

main().catch((e) => { console.error("ERR:", String(e).slice(0, 500)); process.exit(1); });
