-- ============================================================
-- PUSH-STAFF.sql — برومبت V2: إشعارات النظام (Web Push) للموظفين
-- ينفّذه يوسف يدويًا في Supabase SQL Editor — مرة واحدة.
-- كل السطور idempotent (IF NOT EXISTS) → إعادة التنفيذ آمنة ومفيش أي destructive.
-- ملاحظة: النشر على Vercel بيسوّق السكيما أوتوماتيك (additive-only) —
-- الملف ده احتياط/تسريع قبل النشر، والمتسلسلين الفعليين زي ما هما.
-- الطالب مش بيتلمس: اشتراكاته موجودة و studentId بيفضل شغال زي ما هو.
-- ============================================================

-- ١) أعمدة الموظفين: userId (مربوط بجدول User) + role (تشخيص)
ALTER TABLE "PushSubscription" ADD COLUMN IF NOT EXISTS "userId" TEXT;
ALTER TABLE "PushSubscription" ADD COLUMN IF NOT EXISTS "role" TEXT;

-- ٢) studentId بيبقى اختياري (null = اشتراك موظف) — الطالب متأثرش: قيمه فاضلة زي ما هي
ALTER TABLE "PushSubscription" ALTER COLUMN "studentId" DROP NOT NULL;

-- ٣) فهرس على (centerId, userId) — نفس اسم Prisma عشان diff يبقى نضيف
CREATE INDEX IF NOT EXISTS "PushSubscription_centerId_userId_idx" ON "PushSubscription"("centerId", "userId");

-- ٤) المفتاح الخارجي userId → User.id (Cascade زي studentId) — لو موجود بيعدي
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PushSubscription_userId_fkey'
  ) THEN
    ALTER TABLE "PushSubscription"
      ADD CONSTRAINT "PushSubscription_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
