-- =====================================================================
-- مقترح مراجعة فقط — مش متطبق على أي قاعدة بيانات
-- Lockout دائم لمحاولات الدخول الفاشلة (docs/PORTALS-SECURITY.md B2)
-- بدل الاعتماد على rate limit الـin-memory بس.
-- الجدول جديد بالكامل — مفيش أي تعديل على جداول موجودة.
-- =====================================================================

CREATE TABLE IF NOT EXISTS "LoginThrottle" (
  "key"         TEXT PRIMARY KEY,          -- مثال: portal-login-code:12345 / teacher-login-code:0123
  "failed"      INTEGER NOT NULL DEFAULT 0,
  "windowStart" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "frozenUntil" TIMESTAMPTZ
);

-- منطق التشغيل (في src/lib/auth.ts — يلف rateLimit الموجود):
--   عند فشل الدخول: failed += 1 (ونافذة ساعة واحدة متجددة).
--   20 فشل/ساعة → frozenUntil = now() + 15 دقيقة؛ والدخول بالكود المجمد يرفض
--   برسالة نفس رسالة الفشل العادية (مفيش تمييز يكشف إن الكود موجود).
--   النجاح أو مرور النافذة → صفر العداد.
--   التنظيف الدوري: صفوف أقدم من 48 ساعة بتتشال (cron أو عند الكتابة).
