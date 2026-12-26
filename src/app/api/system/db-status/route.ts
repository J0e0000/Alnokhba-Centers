import { handler, ok } from "@/lib/api";
import { db, dbMode } from "@/lib/db";
import { ensureProductionSchema } from "@/lib/db-guard";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/system/db-status — فحص وضع قاعدة البيانات.
 * تغيير أمني (26 ديسمبر 2026 — brief الإنتاج F1): الرد العام بقى {ok, mode}
 * بس — mode محتاج لتحذير demo في صفحة الدخول، وأي تفصيل تشخيصي
 * (schemaReady/expenseReady/guard) للأدمن العام بس بعد تسجيل.
 * حرس الترحيل لسه بيتشغل لكل مَن يمر (idempotent ومخزّن لكل عملية) —
 * الشفاء الذاتي بيفضل شغال، بس نتيجته مش بتتشاف من غير جلسة أدمن.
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

    // التفاصيل التشخيصية — لأدمن المنصة فقط (الرد العام فيه ok + mode بس)
    const user = await getSessionUser().catch(() => null);
    if (user?.role === "ADMIN") {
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
      return ok({ mode, schemaReady, expenseReady, guard });
    }
  }

  return ok({ ok: true, mode });
});
