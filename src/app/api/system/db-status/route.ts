import { handler, ok } from "@/lib/api";
import { db, dbMode } from "@/lib/db";
import { ensureProductionSchema } from "@/lib/db-guard";

export const dynamic = "force-dynamic";

/**
 * GET /api/system/db-status — فحص عام (من غير تسجيل) لوضع قاعدة البيانات
 * + التشخيص الحي لحرس الترحيل (عطل إنتاج 2026-11-16):
 * - mode: postgres / demo / local (زي ما هو — صفحة الدخول بتعرض تحذير demo).
 * - schemaReady: هل عمود firstAttendanceAt موجود فعلًا في قاعدة الإنتاج؟
 *   (قراءة آمنة من information_schema — مفيش أي DDL ولا بيانات مستخدمين).
 * - expenseReady: هل عمود Expense.createdByName موجود؟ (عطل 2026-12-20:
 *   شاشات الحسابات/المصروفات) — بيتقاس بعد شفاء الحرس.
 * - guard: الحرس بيتشغل هنا (idempotent ومخزّن لكل عملية) — لو فشل،
 *   رسالة الخطأ الحقيقية بتظهر في الرد بدل لوج ميتشاف (Vercel logs مقفولة
 *   من غير توكن) — دي كانت نقطة العمى في التشخيص.
 * مفيش أي معلومات حساسة — مفيش أسماء جداول مستخدمين ولا قيم بيانات.
 */
export const GET = handler(async () => {
  const mode = dbMode();

  let schemaReady: boolean | null = null;
  // عمود موجة الإدارة (عطل 2026-12-20: شاشات الحسابات/المصروفات) —
  // بيتفحص بعد الحرس عشان الرد يعكس الحالة بعد الشفاء مش قبلها.
  let expenseReady: boolean | null = null;
  let guard: { ran: boolean; error: string | null } = { ran: false, error: null };

  if (mode === "postgres") {
    try {
      guard.ran = await ensureProductionSchema();
    } catch (e) {
      guard.error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    }
    try {
      const colRes = await db.$queryRawUnsafe<{ exists: boolean }[]>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'SessionInstance' AND column_name = 'firstAttendanceAt'
         ) AS "exists"`,
      );
      schemaReady = Boolean(colRes[0]?.exists);
    } catch (e) {
      schemaReady = false;
      guard.error = guard.error ?? "column-probe: " + (e instanceof Error ? e.message : String(e)).slice(0, 200);
    }
    try {
      const expRes = await db.$queryRawUnsafe<{ exists: boolean }[]>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'Expense' AND column_name = 'createdByName'
         ) AS "exists"`,
      );
      expenseReady = Boolean(expRes[0]?.exists);
    } catch (e) {
      expenseReady = false;
      guard.error = guard.error ?? "expense-probe: " + (e instanceof Error ? e.message : String(e)).slice(0, 200);
    }
  }

  return ok({ mode, schemaReady, expenseReady, guard });
});
