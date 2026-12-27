/**
 * بذر «تيتشرز سنتر» — السنتر الحقيقي الجديد (brief الإنتاج G7 + A1)
 * ------------------------------------------------------------
 * idempotent بالكامل + لازم --confirm — ومفيش طلاب ولا حركات ولا
 * إعلانات وهمية: سنتر + حساب مدير + 3 مراحل + 12 صف + قايمة المواد
 * القياسية وخلاص. تكرار التشغيل بيحدّث الاسم/الحالة وما بيعيدش البذر.
 *
 * الاستخدام:
 *   DATABASE_URL="<postgres session pooler>" npx tsx scripts/seed-teachers-center.ts \
 *     --confirm [--slug=teachers-center] [--name="تيتشرز سنتر"] \
 *     [--manager=manager] [--password=<كلمة سر قوية>]
 *
 * بدون DATABASE_URL بيشتغل على قاعدة التطوير المحلية (db/custom.db) للتجربة.
 */
import { randomBytes, scryptSync } from "crypto";
import { db } from "../src/lib/db";
import { ensureAcademicLadder } from "../src/lib/academic-ladder";

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

const args = process.argv.slice(2);
const has = (k: string) => args.some((a) => a === k || a.startsWith(`${k}=`));
const val = (k: string, d: string) => {
  const hit = args.find((a) => a.startsWith(`${k}=`));
  return hit ? hit.split("=").slice(1).join("=").trim() : d;
};

async function main() {
  if (!has("--confirm")) {
    console.error("✗ مرفوض: السكريبت ده بيبذر سنتر حقيقي — أضف --confirm بعد ما تراجع الخطة.");
    process.exit(1);
  }
  const slug = val("--slug", "teachers-center").toLowerCase().replace(/\s+/g, "-");
  const name = val("--name", "تيتشرز سنتر");
  const username = val("--manager", "manager").toLowerCase();
  const password = val("--password", "");
  // --skip-manager: بذر السنتر والسلّم بس — صفر كلمات سر في أي لوج (مسار النشر التلقائي).
  // حساب المدير بيتعمل بعدها من حساب أدمن المنصة في التطبيق، أو تشغيل يدوي بـ--password.
  const skipManager = has("--skip-manager");

  // السنتر — upsert بالـslug (التكرار آمن)
  const center = await db.center.upsert({
    where: { slug },
    update: { name, status: "ACTIVE" },
    create: { slug, name, status: "ACTIVE" },
  });
  console.log(`✓ السنتر: ${center.name} (${center.id}) — slug: ${slug}`);

  // السلّم الأكاديمي القياسي (idempotent — سنتر عنده مراحل بيتخطى)
  const ladder = await ensureAcademicLadder(center.id);
  if (ladder.created) {
    console.log(`✓ السلّم: ${ladder.stages} مراحل + ${ladder.grades} صف + ${ladder.subjects} مواد`);
  } else {
    console.log(`• السلّم موجود مسبقًا (${ladder.stages} مراحل) — ما اتلمسش`);
  }

  // مدير السنتر — upsert بالـusername داخل السنتر
  if (skipManager) {
    console.log("• حساب المدير متخطى (--skip-manager) — اعمله من حساب أدمن المنصة في التطبيق أو شغّل يدوي بـ--password");
  } else {
    const pwd = password || randomBytes(9).toString("base64url");
    const existing = await db.user.findFirst({ where: { centerId: center.id, username } });
    if (existing) {
      await db.user.update({
        where: { id: existing.id },
        data: { isActive: true, role: "MANAGER", ...(password ? { passwordHash: hashPassword(password) } : {}) },
      });
      console.log(`✓ المدير موجود: ${username} — مفعل (كلمة السر ${password ? "اتحدثت" : "زي ما هي"})`);
    } else {
      await db.user.create({
        data: {
          centerId: center.id,
          username,
          passwordHash: hashPassword(pwd),
          name: `${name} — مدير`,
          role: "MANAGER",
          isActive: true,
        },
      });
      console.log(`✓ المدير اتأنشأ: ${username}`);
      if (!password) console.log(`  ⚠️ كلمة السر المؤقتة (احفظها دلوقتي — مش هتتعرض تاني): ${pwd}`);
    }
  }

  const counts = {
    stages: await db.stage.count({ where: { centerId: center.id } }),
    grades: await db.grade.count({ where: { centerId: center.id } }),
    subjects: await db.subject.count({ where: { centerId: center.id } }),
    students: await db.student.count({ where: { centerId: center.id } }),
  };
  console.log(`✓ الجرد: ${counts.stages} مراحل · ${counts.grades} صف · ${counts.subjects} مواد · ${counts.students} طلاب (لازم صفر)`);
  if (counts.students !== 0) console.log("  ⚠️ فيه طلاب في سنتر جديد؟ راجع يدويًا — السكريبت بيعمل students عمره ما.");
}

main()
  .then(() => db.$disconnect())
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("✗ فشل البذر:", e);
    process.exit(1);
  });
