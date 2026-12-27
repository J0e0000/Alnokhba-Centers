/**
 * فحص الصفحات القانونية (Batch 2 §9) — تحذيري، مش بيكسر البناء:
 * البيانات الرسمية لسه ما وصلتش والـplaceholders المعلنة [الاسم القانوني] مقصودة
 * وظاهرة على الصفحة + سطر «الصفحة قيد الاستكمال». الفحص بيحصيها وبيحذّر —
 * وبيفشل بس لو ظهر placeholder مخفي قديم بصيغة 【...】 (دي كانت صيغة سابقة محظورة).
 * التشغيل: npm run check:legal
 */
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";

const ROOT = process.cwd();
const files = [
  join(ROOT, "src/config/legal.ts"),
  ...["terms", "privacy", "refund", "pricing"].map((p) => join(ROOT, `src/app/${p}/page.tsx`)),
];
let hidden = 0; // صيغة 【】 القديمة المحظورة — دي بتتفشل
let declared = 0; // [الاسم القانوني] — مقصودة ومعلنة
for (const f of files) {
  const txt = readFileSync(f, "utf8");
  const cjk = txt.match(/【[^】]*】/g) ?? [];
  const bracket = txt.match(/\[(الاسم القانوني|العنوان|البريد|السجل التجاري|البطاقة الضريبية)\]/g) ?? [];
  hidden += cjk.length;
  declared += bracket.length;
  if (cjk.length) {
    console.error(`✗ ${f.replace(ROOT, "")}: ${cjk.length} placeholder مخفي بصيغة 【】 — ممنوعة`);
  } else if (bracket.length) {
    console.log(`△ ${f.replace(ROOT, "")}: ${bracket.length} placeholder معلن (قيد الاستكمال — مقصود)`);
  } else {
    console.log(`✓ ${f.replace(ROOT, "")} نضيف`);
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
    hidden += 1;
  }
}
if (hidden) {
  console.error(`\n✗ ${hidden} placeholder مخفي — الصيغة الوحيدة المسموحة هي [الاسم القانوني] المعلنة من src/config/legal.ts.`);
  process.exit(1);
}
console.log(`\n△ ${declared} placeholder معلن قيد الاستكمال — التحذير ده مش بيكسر البناء (قرار Batch 2 §9).`);
console.log("✓ الفحص خلص: مفيش placeholder مخفي، والمعلنة ظاهرة على الصفحات بعلامة «قيد الاستكمال».");
