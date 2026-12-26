import "server-only";
import { NextResponse } from "next/server";
import { ApiError } from "@/lib/auth";

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data as object, init);
}

export function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** Wrap a route handler: converts ApiError → Arabic JSON error, logs unexpected ones */
export function handler<A extends unknown[]>(
  fn: (...args: A) => Promise<Response>
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof ApiError) return fail(e.message, e.status);
      // رقم طلب عشوائي — بيلينك اللوج السيرفري بالرد اللي شافه المستخدم من غير ما نكشف أي داخلي
      const requestId = Math.random().toString(36).slice(2, 10);
      const msg = e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e);
      console.error(`[api-error rid=${requestId}]`, msg);
      if (/unique constraint/i.test(msg)) {
        return fail("القيمة دي موجودة قبل كده — مش هنعملها تاني.", 409);
      }
      // رسالة عامة + رقم الطلب بس — تفاصيل الخطأ (stack/SQL/مسارات) في اللوج السيرفري لوحده
      return fail(`حصل خطأ غير متوقع في السيرفر — جرب تاني. (رمز الطلب: ${requestId})`, 500);
    }
  };
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new ApiError("البيانات المتبعتة مش مظبوطة.", 400);
  }
}
