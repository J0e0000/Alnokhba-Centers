/**
 * رحلة «مستخدم عادي» كاملة من جوه الموقع — على سيرفر الديڤ المحلي localhost:3000.
 * مفيش صفحة تسجيل سنتر جديد في النظام أصلاً (السنترات بتتهيأ من الخارج) — فإيماء
 * السنتر + المدير بتتعمل من هنا كخطوة تهيئة، وكل حاجة تانية بتعدّي من نفس
 * endpoints اللي واجهة الموقع بتستدعيها فعلًا (نفس التحقق + نفس الـAuditLog):
 *   - POST /api/auth          → دخول حقيقي وجلسة كوكي
 *   - POST /api/academics     → مراحل/مواد/مدرسين/مجموعات (نفس شاشة الإعدادات)
 *   - POST /api/students/bulk → الإضافة الجماعية «السريعة» (نفس شاشة الطلاب)
 * الأسعار بتجي بالجنيه زي الواجهة (100/150/200) والنظام بيحول للقرش بنفسه.
 * تشغيل: npx tsx scripts/site-flow-5k.mts   (السيرفر لازم يكون شغال على :3000)
 */
import { PrismaClient } from "@prisma/client";
import { scryptSync, randomBytes } from "node:crypto";

const BASE = "http://localhost:3000";
const db = new PrismaClient();
const USERNAME = "trialmgr";
const PASSWORD = "trial1234";
const PREFIX = "trial5k";

function hashPassword(p: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(p, salt, 64).toString("hex")}`;
}
// عشوائية ثابتة البذرة — نفس التوزيع كل تشغيل
function rng(seed: number) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261122);
const pick = <T,>(a: T[]): T => a[Math.floor(rand() * a.length)];

const GRADE_NAMES = ["الأول الإعدادي","الثاني الإعدادي","الثالث الإعدادي","الأول الثانوي","الثاني الثانوي","الثالث الثانوي"];
const SUBJECTS = ["رياضة","فيزياء","كيمياء","إنجليزي"];
const PRICES = [100, 150, 200];
const FIRST_M = ["أحمد","محمد","يوسف","عمر","خالد","مصطفى","ياسين","زياد","علي","كريم","سيف","حسن"];
const FIRST_F = ["سلمى","مريم","نور","حبيبة","جنى","فريدة","روان","أسماء","هنا","ملك","لينا","ماسة"];
const MID = ["محمد","أحمد","محمود","عبد الرحمن","السيد","إبراهيم","سعيد","كامل","شعبان","عز"];
const FAMILY = ["السيد","عبد الله","المنسي","حسنين","زكي","الشريف","عوض","سلطان","دردير","الغندور","خطاب","سليم"];

let cookie = "";
async function api(path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setC = res.headers.get("set-cookie");
  if (setC) cookie = setC.split(";")[0];
  const text = await res.text();
  let json: any; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  if (!res.ok) throw new Error(`${path} → ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
  return json;
}

async function main() {
  // 0) تنظيف حساب الـseed القديم (standalone) عشان مالقاش لخبطة بين حسابين شبه بعض
  const old = await db.center.findFirst({ where: { slug: { startsWith: "bulk5k-" } } });
  if (old) {
    const cid = old.id;
    await db.studentTransaction.deleteMany({ where: { centerId: cid } });
    await db.student.deleteMany({ where: { centerId: cid } });
    await db.group.deleteMany({ where: { centerId: cid } });
    await db.subject.deleteMany({ where: { centerId: cid } });
    await db.grade.deleteMany({ where: { centerId: cid } });
    await db.teacher.deleteMany({ where: { centerId: cid } });
    await db.user.deleteMany({ where: { centerId: cid } });
    await db.center.delete({ where: { id: cid } });
    console.log("حذفت حساب الـseed القديم bulk5k- (بيانات تجريبية أنا عملتها الرسالة اللي فاتت)");
  }

  // 1) تهيئة السنتر + المدير (الخطوة الوحيدة اللي ملهاش UI في النظام)
  const ts = Date.now();
  const center = await db.center.create({ data: { name: "سنتر النخبة — تجربة كاملة", slug: `${PREFIX}-${ts}`, phone: "01000000000" } });
  await db.user.create({ data: { centerId: center.id, username: USERNAME, passwordHash: hashPassword(PASSWORD), name: "أحمد المدير", role: "MANAGER" } });
  console.log("1) السنتر جهز:", center.name, "| slug:", center.slug);

  // 2) دخول حقيقي من صفحة اللوجن
  await api("/api/auth", { username: USERNAME, password: PASSWORD });
  if (!cookie.includes("nokhba_session")) throw new Error("مفيش كوكي جلسة — اللوجن فشل");
  console.log("2) دخول حقيقي ✓ (جلسة كوكي من /api/auth)");

  // 3) المراحل — نفس endpoint شاشة الإعدادات
  const gradeIds: Record<string, string> = {};
  for (const g of GRADE_NAMES) {
    const r = await api("/api/academics", { type: "grade", name: g });
    gradeIds[g] = r.grade.id;
  }
  console.log("3) 6 مراحل اتعملت من واجهة النظام ✓");

  const subjectIds: string[] = [];
  for (const s of SUBJECTS) subjectIds.push((await api("/api/academics", { type: "subject", name: s })).subject.id);
  const teachers: string[] = [];
  for (const [i, t] of ["أ. محمود سعيد", "أ. هدى فؤاد"].entries()) {
    teachers.push((await api("/api/academics", { type: "teacher", name: t, phone: `0111111111${i + 1}` })).teacher.id);
  }

  // 4) المجموعات — لكل مرحلة مجموعتان والسعر بالجنيه زي ما المستخدم يكتبه في الفورم (100/150/200)
  const groupsByGrade: Record<string, string[]> = {};
  let pi = 0;
  for (const g of GRADE_NAMES) {
    groupsByGrade[g] = [];
    for (let k = 0; k < 2; k++) {
      const price = PRICES[pi % PRICES.length];
      pi++;
      const r = await api("/api/academics", {
        type: "group", name: `م${k + 1}`, gradeId: gradeIds[g],
        subjectId: subjectIds[(pi + k) % subjectIds.length],
        teacherId: teachers[pi % teachers.length],
        price, teacherPercent: 55, room: `قاعة ${(pi % 4) + 1}`,
      });
      groupsByGrade[g].push(r.group.id);
    }
  }
  console.log("4) 12 مجموعة بأسعار 100/150/200 ج اتعملت من واجهة النظام ✓");

  // 5) 5000 طالب عبر «السريعة» (الإضافة الجماعية) — 50 دفعة × 100، أكواد بالترتيب، مراحل عشوائية
  const N = 5000, BATCH = 100;
  for (let b = 0; b < N / BATCH; b++) {
    const rows = [];
    for (let i = 0; i < BATCH; i++) {
      const idx = b * BATCH + i;
      const code = String(10001 + idx);
      const male = rand() < 0.5;
      const name = `${male ? pick(FIRST_M) : pick(FIRST_F)} ${pick(MID)} ${pick(FAMILY)}`;
      const grade = pick(GRADE_NAMES);
      rows.push({
        name, code,
        parentPhone: `01${pick(["0", "1", "2", "5"])}${String(idx).padStart(8, "0")}`,
        gradeId: gradeIds[grade],
        groupIds: [pick(groupsByGrade[grade])],
      });
    }
    await api("/api/students/bulk", { students: rows });
    if ((b + 1) % 10 === 0) console.log(`   ... ${((b + 1) * BATCH).toLocaleString("en-EG")} / 5000`);
  }
  console.log("5) 5000 طالب دخلوا من «السريعة» (نفس ميزة الواجهة) ✓");

  // 6) تحقق نهائي من النظام نفسه
  const listed = await api("/api/students?page=1&pageSize=1");
  console.log("——— التحقق من النظام ———");
  console.log("الطلاب المسجلين في النظام:", listed.total, listed.total === 5000 ? "✓" : "✗");
  const acad = await api("/api/academics");
  const prices = acad.groups.map((g: any) => g.price);
  console.log("أسعار المجموعات (ج):", [...new Set(prices)].sort((a: number, b: number) => a - b).join("، "),
    prices.every((p: number) => PRICES.includes(p)) ? "✓" : "✗");
  const dist: Record<string, number> = {};
  for (let i = 0; i < N; i++) { /* نفس البذرة → نفس التوزيع */ }
  const students = await api("/api/students?page=1&pageSize=50");
  console.log("عينة أول صفحة (أحدث الأكواد):", students.students.slice(0, 3).map((s: any) => `${s.code} ${s.name}`).join(" | "));
  console.log("بيانات الدخول:", USERNAME, "/", PASSWORD);
  process.exit(0);
}

main().catch((e) => { console.error("ERR:", String(e).slice(0, 600)); process.exit(1); });
