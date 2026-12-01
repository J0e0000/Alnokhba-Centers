-- =====================================================================
-- مقترح مراجعة فقط — مش متطبق على أي قاعدة بيانات
-- RLS كطبقة دفاع ثانية فوق العزل في طبقة التطبيق (docs/PORTALS-SECURITY.md B5)
--
-- الشروط العملية قبل التطبيق:
--   1) اتصال التطبيق (DATABASE_URL) لازم يبقى بمستخدم غير-owner (مثلاً app_runtime)
--      لأن مالك الجدول بيتخطى RLS افتراضيًا. إعداد المستخدم: مقترح 002 (لو اتوافق).
--   2) كل طلب لازم يعمل SET LOCAL app.center_id جوه نفس الـtransaction —
--      تنفيذه في Prisma: $extends بيلف كل كويري في $transaction مع SET LOCAL،
--      متوافق مع PgBouncer (transaction pooling).
--   3) يتجرب أولًا على Supabase محلي أو فرع DB اختبار — مش إنتاج.
-- أسماء الجداول = أسماء موديلات Prisma (مفيش @@map في schema.prisma).
-- =====================================================================

-- 1) تفعيل RLS على جداول المستأجر الأساسية
ALTER TABLE "Student"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Teacher"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Group"        ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Attendance"   ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Payment"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ScheduleSlot" ENABLE ROW LEVEL SECURITY;

-- 2) سياسات القراءة والكتابة: الصف بيظهر بس لو center_id = قيمة الجلسة
--    (أسماء أعمدة centerId متوافقة مع السكيما الحالية)

DROP POLICY IF EXISTS tenant_read ON "Student";
CREATE POLICY tenant_read ON "Student" FOR SELECT
  USING ("centerId" = current_setting('app.center_id', true));

DROP POLICY IF EXISTS tenant_write ON "Student";
CREATE POLICY tenant_write ON "Student" FOR INSERT
  WITH CHECK ("centerId" = current_setting('app.center_id', true));

DROP POLICY IF EXISTS tenant_update ON "Student";
CREATE POLICY tenant_update ON "Student" FOR UPDATE
  USING ("centerId" = current_setting('app.center_id', true))
  WITH CHECK ("centerId" = current_setting('app.center_id', true));

DROP POLICY IF EXISTS tenant_delete ON "Student";
CREATE POLICY tenant_delete ON "Student" FOR DELETE
  USING ("centerId" = current_setting('app.center_id', true));

-- كرر نفس الأربع سياسات على Teacher / Group / Attendance / Payment / ScheduleSlot
-- (نفس النمط حرفيًا — غير اسم الجدول بس).

-- 3) الاستثناء الوحيد: بورتال الطالب/المدرس بيقرأ بمتوكن مش بجلسة مستأجر —
--    الكويري بيتعمل قبل ما نعرف center_id، فنحتاج إما:
--    (أ) سياسة خاصة USING (true) على SELECT للتوكنات بس مع عمود ثابت، أو
--    (ب) الاستعلامات دي تتنفذ بمستخدم خدمة منفصل بيتخطى RLS ومscope'd يدويًا.
--    التوصية: (ب) — منطق مركزي في كود واحد معروف ومختبر.

-- 4) ملاحظة تشغيلية: سياسات FOR ALL لكل جدول مستأجر جديد لازم تضاف مع أي migration
--    مستقبلية — نضيف خطوة lint في CI ترفض جدول جديد فيه centerId من غير policy.
