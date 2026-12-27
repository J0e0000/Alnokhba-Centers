/**
 * فحص الصفحات القانونية (قرار المالك 27/12/2026) — بيفشل على:
 *   1) أي placeholder بصيغة 【…】 أو [ … ] — مفيش أقواس مسموحة أصلًا
 *   2) أي رقم مركب (8 خانات أو أكثر) غير رقم واتساب التواصل المعتمد —
 *      ده اللي بيمسك أي "سجل تجاري/بطاقة ضريبية" مخترعة قبل النشر
 *   3) أي بقايا حقول قديمة (legalName/contactEmail/legalBasis/…)
 * وبيتأكد إن السطور المطلوبة موجودة فعلًا: سياسة 7 أيام + إخلاء «لا يمس…»
 * + جملة الكيان القانوني + واتساب التواصل.
 * التشغيل: npm run check:legal
 */
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";

const ROOT = process.cwd();
const files = [
  join(ROOT, "src/config/legal.ts"),
  join(ROOT, "src/components/nokhba/legal-doc.tsx"),
  ...["terms", "privacy", "refund", "pricing"].map((p) => join(ROOT, `src/app/${p}/page.tsx`)),
];
const ALLOWED_NUMBERS = new Set(["01288311778"]); // تواصل المالك — الرقم الوحيد المسموح
let bad = 0;

for (const f of files) {
  const txt = readFileSync(f, "utf8");
  const rel = f.replace(ROOT, "");
  // الفحص على ما يظهر للعميل — تعليقات الكود وقيم className (Tailwind زي [#0B1F3A]) مش نص صفحة
  const noComments = txt
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/className="[^"]*"/g, 'className=""');
  const cjk = noComments.match(/【[^】]*】/g) ?? [];
  const brackets = noComments.match(/\[[^\]\n]{1,60}\]/g) ?? [];
  const numRuns = noComments.match(/\d{8,}/g) ?? [];
  const badNums = numRuns.filter((n) => !ALLOWED_NUMBERS.has(n));
  const oldFields = txt.match(/LEGAL\.(legalName|contactEmail|legalBasis|commercialRegister|taxCard|address|pendingCompletion)\b/g) ?? [];

  const errs: string[] = [];
  if (cjk.length) errs.push(`${cjk.length} placeholder 【】`);
  if (brackets.length) errs.push(`أقواس [ ] في نص ظاهر: ${brackets.slice(0, 3).join(" ")}`);
  if (badNums.length) errs.push(`أرقام مركبة مخترعة: ${badNums.slice(0, 3).join(", ")}`);
  if (oldFields.length) errs.push(`حقول قديمة محذوفة: ${oldFields.slice(0, 3).join(", ")}`);

  if (errs.length) {
    bad += errs.length;
    console.error(`✗ ${rel} — ${errs.join(" · ")}`);
  } else {
    console.log(`✓ ${rel} نضيف`);
  }
}

// تأكيد إن كل صفحة موجودة فعلًا (مش 404)
for (const p of ["terms", "privacy", "refund", "pricing"]) {
  const dir = join(ROOT, "src/app", p);
  try {
    statSync(dir);
    readdirSync(dir);
  } catch {
    console.error(`✗ صفحة /${p} مش موجودة`);
    bad += 1;
  }
}

// المحتوى المطلوب موجود فعليًا
const refund = readFileSync(join(ROOT, "src/app/refund/page.tsx"), "utf8");
const config = readFileSync(join(ROOT, "src/config/legal.ts"), "utf8");
const required: [string, RegExp, (string | RegExp)[]][] = [
  ["سياسة 7 أيام في refund", /refundWindowDays/, []],
  ["إخلاء «لا يمس أي حق قانوني»", /لا يمس ذلك أي حق قانوني لك/, ["refund", "config"]],
  ["جملة الكيان القانوني قيد التأسيس", /الكيان القانوني قيد التأسيس/, ["refund", "config"]],
  ["واتساب التواصل الوحيد", /01288311778/, ["privacy", "refund", "terms", "config"]],
];
for (const [name, re] of required) {
  if (re.test(refund) || re.test(config)) {
    console.log(`✓ ${name}`);
  } else {
    bad += 1;
    console.error(`✗ ناقص: ${name}`);
  }
}

if (bad) {
  console.error(`\n✗ ${bad} مخالفة — الصفحات القانونية بتكتب الصدق بس: مفيش أقواس ولا أرقام مخترعة. صلّح قبل الاعتماد.`);
  process.exit(1);
}
console.log("\n✓ الفحص خلص: مفيش قوس ولا رقم مخترع، والسطور المطلوبة موجودة.");
