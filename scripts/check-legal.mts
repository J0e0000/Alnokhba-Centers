/**
 * فحص الصفحات القانونية (brief الإنتاج F8) — بيفشل ما دام فيه
 * placeholders 【...】 في src/config/legal.ts أو في صفحات القانون.
 * التشغيل: npm run check:legal — wired في CI المحلي/المراجعة قبل الاعتماد.
 * (مقصود مش جوه build: نشر برief الدفعة دي بيحصل قبل ما المالك يجيب
 * البيانات الرسمية — أول ما يتسرّبوا الفحص يبقى gate فعلي.)
 */
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";

const ROOT = process.cwd();
const files = [
  join(ROOT, "src/config/legal.ts"),
  ...["terms", "privacy", "refund", "pricing"].map((p) => join(ROOT, `src/app/${p}/page.tsx`)),
];
let bad = 0;
for (const f of files) {
  const txt = readFileSync(f, "utf8");
  const hits = txt.match(/【[^】]*】/g) ?? [];
  if (hits.length) {
    bad += hits.length;
    console.error(`✗ ${f.replace(ROOT, "")}: ${hits.length} placeholder — ${hits.slice(0, 4).join(" ")}`);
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
    bad += 1;
  }
}
if (bad) {
  console.error(`\n✗ ${bad} placeholder — استكمل src/config/legal.ts بالبيانات الرسمية قبل الاعتماد.`);
  process.exit(1);
}
console.log("\n✓ الصفحات القانونية كاملة بدون placeholders.");
