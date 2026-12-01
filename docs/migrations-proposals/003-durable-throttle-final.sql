-- =====================================================================
-- MIGRATION النهائية — معتمدة من يوسف (رسالة 14:08) — يوسف يشغّلها بنفسه في Supabase SQL Editor
-- قاعدة صارمة: الكود في التطبيق آمن لو الجدول مش موجود (fallback للذاكرة) — فترتيب
-- (push الكود → تشغيل الـmigration) مش هيكسر أي login مهما كان الترتيب.
-- =====================================================================

-- الجدول: LoginThrottle — عدّاد محاولات الدخول + قفل الأكواد
-- الغرض:
--   1) rate limiting دائم (متوزّع على كل instances السيرفر) لدخول:
--      الطالب /api/portal، المدرس /api/teacher-portal، لوجن الفريق /api/auth
--      (نفس حدود التوقيت الحالية: 12/10د لكل IP، 6/10د لكل كود، 8/د لكل username)
--   2) قفل الكود بعد فشل متكرر: 20 فشل في الساعة → تجميد 15 دقيقة،
--      والرد بنفس رسالة الفشل العادية (مفيش أي طريقة نعرف بيها إن الكود موجود)
-- المفاتيح الشغالة فعليًا (أمثلة): portal-login:<ip> · portal-login-code:<code> ·
--   portal-lock:<code> · teacher-portal-login:<ip> · teacher-login-code:<code> ·
--   teacher-lock:<code> · login:<username> · login-ip:<ip>
CREATE TABLE IF NOT EXISTS "LoginThrottle" (
  "key"         TEXT PRIMARY KEY,
  "failed"      INTEGER NOT NULL DEFAULT 0,
  "windowStart" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "frozenUntil" TIMESTAMPTZ
);

-- التراجع (undo) الكامل لو احتجته في أي وقت — التطبيق يرجع تلقائيًا للحد الذاكرة:
--   DROP TABLE IF EXISTS "LoginThrottle";
--
-- ملاحظات:
-- - الجدول جديد بالكامل: مفيش أي تعديل على أي جدول موجود، ومفيش أي بيانات بتتنقل.
-- - مفيش بيانات حساسة: المفاتيح فيها أكواد مجزأة (آخر 5/4 أرقام) وIPs — مش أسماء ولا موبايلات كاملة.
-- - التنظيف: صفوف أقدم من 48 ساعة بتمسح انتهازيًا من الكود نفسه (deleteMany كل ~20 عملية).
-- - موديل Prisma بنفس الاسم موجود في prisma/schema.prisma (للـgenerate في ديف SQLite).
