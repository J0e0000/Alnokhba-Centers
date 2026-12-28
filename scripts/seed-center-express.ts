/**
 * بذر «سنتر إكسبريس» — السنتر الحقيقي الجديد (Batch 2 §3 — 27/12/2026)
 * ------------------------------------------------------------
 * idempotent بالكامل + dry-run افتراضي + لازم --confirm.
 * بيتبنس على المنهج الكاني عبر المكتبة المشتركة src/lib/curriculum-seed.ts
 * (نفس المنطق اللي بيستخدمه زر «إضافة سنتر» عند أدمن المنصة — مصدر واحد للحقيقة):
 *   سنتر + مدير واحد + 3 مراحل + 12 صف (من غير KG) + شعب الصفوف
 *   + 37 مادة + مصفوفة الصف→مادة (SubjectGrade).
 * ممنوع فيه: طلاب/ولياء/مجموعات/مدرسين/قاعات/حصص/حركات/إعلانات/طوابير — سنتر جاهز فاضي.
 *
 * الاستخدام:
 *   npx tsx scripts/seed-center-express.ts            (dry run — أرقام بس)
 *   npx tsx scripts/seed-center-express.ts --confirm  (تنفيذ حقيقي)
 *   EXPRESS_MANAGER_PHONE=01xxxxxxxxx → مطلوب لإنشاء حساب المدير
 *   (--skip-manager: بذر السنتر والمنهج بس — صفر كلمات سر في أي لوج،
 *    نفس مسار تيتشرز سنتر: المدير بيتعمل من أدمن المنصة أو تشغيل يدوي)
 * بدون DATABASE_URL بيشتغل على قاعدة التطوير المحلية (db/custom.db).
 */
import { randomBytes, scryptSync } from "crypto";
import { db } from "../src/lib/db";
import { seedCenterCurriculum } from "../src/lib/curriculum-seed";
import { CURRICULUM_COUNTS } from "../src/config/egypt-curriculum";

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

const args = process.argv.slice(2);
const has = (k: string) => args.includes(k);

async function main() {
  const dry = !has("--confirm");
  const skipManager = has("--skip-manager");
  const managerPhone = (process.env.EXPRESS_MANAGER_PHONE ?? "").replace(/\D/g, "");

  console.log("═".repeat(60));
  console.log("بذر «سنتر إكسبريس» — المنهج المصري الكاني 2026/2027");
  console.log(`الوضع: ${dry ? "DRY RUN (أرقام فقط — أضف --confirm للتنفيذ)" : "تنفيذ حقيقي"}`);
  console.log("═".repeat(60));
  console.log(
    `الخطة الكانية: ${CURRICULUM_COUNTS.stages} مراحل · ${CURRICULUM_COUNTS.grades} صف · ` +
    `${CURRICULUM_COUNTS.streamsS2} شعب تانية ثانوي · ${CURRICULUM_COUNTS.streamsS3} شعب تالتة ثانوي · ` +
    `${CURRICULUM_COUNTS.subjects} مادة · ${CURRICULUM_COUNTS.matrixRows} صف مصفوفة`,
  );

  // ===== السنتر — upsert بالـslug (التكرار آمن) — بدون تليفون/عنوان/سلوغان (المالك يملأهم) =====
  let center = await db.center.findUnique({ where: { slug: "express" } });
  if (!center) {
    if (dry) {
      console.log("\n+ سنتر جديد: سنتر إكسبريس (slug: express) — بدون تليفون/عنوان/سلوغان (المالك يملأهم)");
    } else {
      center = await db.center.create({
        data: { name: "سنتر إكسبريس", slug: "express", status: "ACTIVE", codeScheme: "STAGE_GRADE_5" },
      });
    }
  } else {
    console.log(`• السنتر موجود مسبقًا (${center.id}) — الاسم/الحالة ما اتلمسوش`);
  }
  const centerId = center?.id ?? "";

  // ===== المدير — من رقم المالك الحقيقي بس (ممنوع اختراع رقم — brief §3.1) =====
  if (!skipManager) {
    if (!managerPhone) {
      console.error("\n✗ EXPRESS_MANAGER_PHONE مش موجود في البيئة — السكريبت بيوقف عمدًا");
      console.error("  (ممنوع إنشاء حساب بمعلومة مخترعة). الحلين:");
      console.error("  1) EXPRESS_MANAGER_PHONE=01xxxxxxxxx npx tsx scripts/seed-center-express.ts --confirm");
      console.error("  2) --skip-manager → بذر السنتر والمنهج بس، والحساب من أدمن المنصة في التطبيق");
      process.exit(1);
    }
    if (dry) {
      console.log(`+ حساب مدير جديد بمعرف الدخول ${managerPhone} + كلمة سر مولّدة (بتتطبع مرة واحدة)`);
    } else {
      const existingByPhone = await db.user.findFirst({
        where: { phone: managerPhone, role: "MANAGER" },
        select: { id: true, username: true, centerId: true },
      });
      if (existingByPhone) {
        if (existingByPhone.centerId !== centerId) {
          await db.user.update({ where: { id: existingByPhone.id }, data: { centerId, isActive: true, role: "MANAGER" } });
          console.log(`• حساب مدير موجود (${existingByPhone.username}) اتعلق بالسنتر بدل إنشاء تاني`);
        } else {
          console.log(`• حساب المدير موجود بالفعل على السنتر (${existingByPhone.username})`);
        }
      } else {
        const pwd = randomBytes(9).toString("base64url");
        await db.user.create({
          data: {
            centerId, username: managerPhone, passwordHash: hashPassword(pwd),
            name: "سنتر إكسبريس — مدير", role: "MANAGER", isActive: true, phone: managerPhone,
            mustChangePassword: true,
          },
        });
        console.log(`\n✓ المدير اتأنشأ: ${managerPhone}`);
        console.log(`  ⚠️ كلمة السر المؤقتة (احفظها دلوقتي — مش هتتعرض تاني): ${pwd}`);
      }
    }
  } else {
    console.log("• حساب المدير متخطى (--skip-manager) — من أدمن المنصة أو تشغيل يدوي بـEXPRESS_MANAGER_PHONE");
  }

  // ===== المنهج — عبر المكتبة المشتركة (upserts + مقارنة قبل الكتابة) =====
  const res = await seedCenterCurriculum(centerId, dry);
  console.log("\n── هيُكتب (أو اتكتب) ──");
  console.log(
    `  مراحل: ${res.created.stages} · صفوف: ${res.created.grades} · شعب: ${res.created.streams} · ` +
    `مواد: ${res.created.subjects} · مصفوفة: ${res.created.subjectGrades}`,
  );
  if (res.skipped.length) {
    console.log("\n── اتخطى (موجود بالفعل — التكرار آمن) ──");
    for (const s of res.skipped.slice(0, 10)) console.log(`  • ${s}`);
    if (res.skipped.length > 10) console.log(`  … و${res.skipped.length - 10} تاني`);
  }

  const students = dry || !centerId ? 0 : await db.student.count({ where: { centerId } });
  const groups = dry || !centerId ? 0 : await db.group.count({ where: { centerId } });
  console.log(`\nالجرد النهائي: ${students} طلاب (لازم صفر) · ${groups} مجموعات (لازم صفر)`);
  if (!dry && (students > 0 || groups > 0)) console.log("  ⚠️ فيه بيانات في سنتر مفروض فاضي — راجع يدويًا");
  console.log(dry ? "\nDRY RUN خلص — أضف --confirm للتنفيذ الفعلي." : "\n✓ البذر اتمم.");
}

main()
  .then(() => db.$disconnect())
  .then(() => process.exit(0))
  .catch((e) => { console.error("✗ فشل البذر:", e); process.exit(1); });
