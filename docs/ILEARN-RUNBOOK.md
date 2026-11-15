# Runbook نشر iLearn — النسخة المباعة على المنصة الرئيسية

> كُتب يوم 2026-11-15 بعد إنهاء كل الخطوات اللي مش محتاجة صلاحيات المالك.
> الهدف: أول ما تبعت الـkey، النشر كامل في أقل من ١٠ دقايق بتنفيذ خطوات جاهزة ومختبرة.
> مفيش أي سر في الملف ده — الأوامر فيها placeholders واضحة بس.

---

## ١. الوضع دلوقتي — إيه اللي خلص واتأكد بالدليل

| التسك | الحالة | الدليل |
|---|---|---|
| هوية iLearn كاملة (أصول + ألوان + محتوى 4 فروع) | ✅ جاهزة ومتدفعة | `branding/ilearn/` (لوجوهات رسمية) + `scripts/ilearn-content.ts` (حلوان الرئيسي · حدائق حلوان · 15 مايو · المعادي) |
| خطوة الـwhite-label في البناء | ✅ مختبرة وشغالة | `9 assets replaced` + `manifest → "I Learn"/"iLearn"` — وترجع الـpublic للنخبة أوتوماتيك بعد الاختبار |
| بناء إنتاجي بهوية iLearn | ✅ exit=0 | manifest جوه الباندل = «I Learn» + لوجو/فاڤكون byte-identical بالأصل (`md5sum .next/standalone/public/logo.png` مقابل `branding/ilearn/logo.png`) |
| سكيما Postgres | ✅ اتدفعت على Postgres حقيقي | `embedded-postgres` محلي: **66 جدول** اتبنوا من `prisma/schema.postgres.prisma` |
| بذر iLearn (سنتر + مدير + 4 فروع + لوجو + ثيم) | ✅ مختبر ٩/٩ | `scripts/test-ilearn-seed-local-pg.mjs` → 9/9 ✓ — والتكرار آمن (تشغيلين → سنتر واحد بس) |
| كاش الجداول + rate-limit (تحمل 67K) | ✅ منجز من قبل | commit `5a73716`: `src/lib/schedule-cache.ts` + حدود 120/د و60/د |
| سكربتات التشغيل (backup/restore-test/selftest) | ✅ موجودة | `scripts/backup/` — بتشتغل على Postgres لما نوصّل |
| **باسورد Supabase** | ⏳ **اللي ناقص الوحيد** | انظر القسم ٢ |
| Deploy على Vercel | ⏳ مستنية المالك | الـCLI Logged out ومفيش توكن — انظر القسم ٤ (فيه مسارين) |

---

## ٢. الـkey المطلوب بالحرف (اللي هتبعته)

الاتصال بالمشروع عايش ومتأكد: `TCP → aws-0-eu-west-1.pooler.supabase.com:5432 = OK`
الريفرنس: `wztahwufwumachutpful` (إيرلندا — eu-west-1).

الباسورد القديم **عمره ما كان محفوظ** في الريبو (موثق في worklog: «الاتصال الفعلي محتاج connection string من المالك»). المطلوب واحد من اتنين:

- **الأسهل**: ابعتباسورد postgres بتاع مشروع Supabase ده (Settings → Database) — أنا بني الـURL بنفسي.
- أو **الـconnection string الكامل** من Supabase.

أول ما يوصل: بحفظه في `scripts/.dbpass` (مش متتبع في git)، وبعدها الفحص:
```bash
node scripts/check-supabase-conn.mjs
# المطلوب: "OK connected db=postgres public_tables=…" — مفيش أي سر بيتطبع
```

---

## ٣. خطوات التشغيل بعد وصول الـkey (بالترتيب — انسخ والصق)

### أ) سكيما القاعدة — على **session pooler بورت 5432** (الـDDL على الـtransaction pooler بيتعلق — موثق في docs/PRODUCTION-DB.md)
```bash
DATABASE_URL="postgresql://postgres.wztahwufwumachutpful:<الباسورد>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres" \
  npx prisma db push --schema prisma/schema.postgres.prisma
```
قاعدة فاضية = push نظيف من غير أي --accept-data-loss. النتيجة المتوقعة: نفس الـ66 جدول اللي اتبنوا محليًا.

### ب) بذر iLearn — آمن للتكرار (مختبر تشغيلين ورا بعض: سنتر واحد، مدير واحد)
```bash
npx tsx scripts/seed-ilearn-center.mts --url "postgresql://postgres.wztahwufwumachutpful:<الباسورد>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres"
```
- بيبعت: سنتر `iLearn` (slug=ilearn) بالثيم الدهبي/الفحمي + اللوجو الرسمي dataUrl + الـ4 فروع في الـprofile.
- **باسورد المدير `il.manager` بيظهر في الترمينال مرة واحدة** — احفظه فورًا، والمدير يغيره بعد أول دخولة.
- لو اتنفذ تاني مفيش حاجة هتتكرر ومفيش باسورد هيتغير (اتأكدنا بالاختبار).

### ج) النشر على Vercel — مسارين، اختار اللي يريحك:

**المسار ١ (الأفضل — من غير توكن ولا CLI): ربط GitHub بالمشروع**
1. دخل Vercel → New Project → Import من `J0e0000/Alnokhba-Centers`.
2. قبل أول deploy، حدد الـEnvironment Variables دي على **Production**:

| المتغير | القيمة |
|---|---|
| `DATABASE_URL` | `postgresql://postgres.wztahwufwumachutpful:<الباسورد>@aws-0-eu-west-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1` |
| `NK_SINGLE_TENANT` | `1` |
| `NK_BRAND_ASSETS` | `branding/ilearn` |
| `NK_BRAND_NAME` | `I Learn` |
| `NK_BRAND_SHORT_NAME` | `iLearn` |

   > البورت هنا **6543 (transaction pooler) + pgbouncer=true** — ده إعداد الـruntime السيرفرلس الموثق. الـschema push فوق استخدمنا 5432 لأنه DDL — العملية دي مرة واحدة بس.
3. Push على `main` = deploy أوتوماتيك. `vercel.json` جاهز (buildCommand + memory 1769 + كرون التنبيهات).

**المسار ٢ (CLI)**: `vercel login` (device flow — محتاج موافقتك على لينك) → `vercel link` لمشروع جديد فاضي → نفس الـenv vars فوق بـ`vercel env add` → `vercel deploy --prod`.

### د) التحقق بعد النشر (checklist بالدليل)
```bash
curl -s https://<المشروع>.vercel.app/manifest.webmanifest | grep '"name"'   # المطلوب: "I Learn"
# لوجو البيت الصفحة الرئيسية: /logo.png لازم يكون لوجو iLearn (الدهبي/الفحمي)
# أي /api محمي: لازم يرجع 401 من غير لوجين (إثبات إن الـmiddleware شغال)
# دخول: il.manager + الباسورد اللي اتحفظ → أول شاشة = السنتر iLearn بالثيم الدهبي
```

### هـ) الدومين (اختياري — من أدمن المنصة الأساسية، مش من الكود)
```
POST /api/admin/tenant-domains { "centerId": "<id من البذر>", "domain": "<دومين iLearn>" }
```

---

## ٤. دروس يوم التشغيل (كلها حصلت فعلًا — موثقة عشان ماتقعش فيها)

1. **الـpkill ممكن يقتل نفسه**: `pkill -f "next dev"` داخل أمر فيه النص ده قتل الشل نفسه (الـpattern بيماثل سطر الأمر الحالي). الدرس: استخدم `pgrep` وفلتر الـPID اللي مش نفسك، أو شيك الأول بـ`ps aux`.
2. **عمود JSON في Prisma = TEXT فعليًا**: `profile->'branches'` بيرفض في Postgres — الصحيح `profile::jsonb->'branches'`. أي استعلام على أعمدة JSON الخام لازم cast.
3. **فحص hash بأدوات uniq لازمة تفصل الـhash عن الـpath**: `md5sum file1 file2 | sort | uniq -c` بيعدّ **سطور مش hashes** — فالدليل المفيد: قارن الـhashين مباشرة.
4. **sudo مش متاح في الساندبوكس**: بديل كامل ونجح — `embedded-postgres` (npm) بيجيب سيرفر Postgres حقيقي على بورت عادي بدون root. سيرفر برمجي كامل لاختبارات البذر/السكيما.
5. **توكن GitHub من غير workflow scope**: أي push فيه تغيير على `.github/workflows/*` بيرفض من GitHub نفسه. الدرس: تعديلات الـCI تتعمل commit منفصل وتفضل محلية/patch لحد ما التوكن يتحدث — الـpatch الحالي محفوظ في `docs/patches/ci-audit-workflow.patch`.
6. **الـwhite-label line is fail-open by design**: فشل خطوة الهوية مش بيكسر البناء (بيكمل بالهوية الافتراضية) — كويس للإنتاج، بس للاختبار إنت لازم تتأكد بنفسك من الـmanifest والـhashes، مش من خروج البناء 0.
7. **عدم الثقة في «شغال» من غير readback**: البذر اتبنى وقال «تم» مرتين — بس التحقق الحقيقي كان بقراءة الـrows الراجعة (سنتر واحد، 4 فروع بأسمائهم، مدير واحد، 66 جدول). دايمًا اقرا وما تعتمدش على رسالة النجاح.

---

## ٥. ملاحظات صادقة

- عنوان فرع حدائق حلوان مش منشور على الموقع الرسمي — متساب «يُوثَّق من الإدارة» عمدًا. مفيش بيانات متخترعة في المحتوى.
- الـbackup الـpg (`npm run backup:pg`) بيحتاج اتصال session/direct — أول ما نوصل القاعدة نجدول أول نسخة ونتأكد بـ`backup:restore-test`.
- الـCI patch (خطوة `npm audit`) جاهز ومتعمل commit محلي — هيتدفع أول ما توكن GitHub يبقى فيه صلاحية `workflow`.
- whats-new: إدخال الإصدار الأول لعملاء iLearn بيتضاف بعد النشر الحقيقي، مش قبل (عشان رسالة «وصلك تحديث جديد» متظهرش لحد قبل ما النسخة تفضل فعلًا).
