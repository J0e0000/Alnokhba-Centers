#!/usr/bin/env python3
"""موافقة يوسف 2:08 PM — تنفيذ المقترحات الأمنية الثلاثة + سبب عيب (i) الحقيقي (qrToken مش بيرجع من الـAPI)."""

# ===== 0) سبب عيب (i): الـmapping بيقط qrToken — الإضافة =====
P = "/home/z/my-project/src/app/api/students/route.ts"
s = open(P).read()
old = '''        phone: s.phone,
        parentPhone: s.parentPhone,
        grade: s.grade?.name ?? null,'''
assert s.count(old) == 1
s = s.replace(old, '''        phone: s.phone,
        parentPhone: s.parentPhone,
        // توكن بورتال الطالب — صف «بوابة الطالب» في كارت القايمة بيعتمد عليه
        // (ملاحظة الإنتاج 2026-12-01: كان ناقص من الـmapping فالصف مكانش بيظهر أبدًا)
        qrToken: s.qrToken,
        grade: s.grade?.name ?? null,''')
open(P, "w").write(s)
print("0) students qrToken ok")

# ===== 1) schema.prisma — موديل LoginThrottle =====
P = "/home/z/my-project/prisma/schema.prisma"
s = open(P).read()
assert "model LoginThrottle" not in s
s += '''
// ============================= SECURITY =============================

// عدّاد محاولات الدخول الفاشلة + القفل الدائم (موافقة المالك 2026-12-01).
// مفتاح واحد لكل هدف: portal-lock:<كود> / teacher-lock:<كود> / portal-login:<ip>...
// الكود بيتعامل مع غياب الجدول بـfallback للذاكرة — مفيش كراش قبل الـmigration.
model LoginThrottle {
  key         String    @id
  failed      Int       @default(0)
  windowStart DateTime  @default(now())
  frozenUntil DateTime?
}
'''
open(P, "w").write(s)
print("1) schema ok")

# ===== 2) auth.ts — الحد الدائم + القفل =====
P = "/home/z/my-project/src/lib/auth.ts"
s = open(P).read()
old = '''  if (buckets.size > 5000) buckets.clear();
}
'''
assert s.count(old) == 1
s = s.replace(old, '''  if (buckets.size > 5000) buckets.clear();
}

// ==================== الحد الدائم + قفل الأكواد (موافقة المالك 2026-12-01) ====================
// العدّاد في جدول LoginThrottle (متوزّع على كل instances السيرفر) — والجدول مش موجود؟
// fallback تلقائي للحد الذاكرة فوق من غير أي كراش: الدخول عمره ما يقع بسبب الطبقة دي.
// القفل: 20 فشل/ساعة لكل كود → تجميد 15 دقيقة — والرد بنفس رسالة الفشل العادية (مفيش كاشف وجود).

const memLock = new Map<string, { failed: number; windowStart: number; frozenUntil: number }>();
const LOCK_WINDOW_MS = 3_600_000;   // ساعة عدّاد
const LOCK_AFTER = 20;              // 20 فشل
const LOCK_FREEZE_MS = 15 * 60_000; // تجميد ربع ساعة

/** الحد الدائم — نفس توقيع rateLimit بس async ومحفوظ. أي خطأ DB = fallback للذاكرة. */
export async function durableRateLimit(key: string, max: number, windowMs: number): Promise<void> {
  if (process.env.NK_RATELIMIT_OFF === "1") return;
  try {
    const now = new Date();
    const row = await db.loginThrottle.findUnique({ where: { key } });
    if (!row || row.windowStart.getTime() + windowMs < now.getTime()) {
      await db.loginThrottle.upsert({
        where: { key },
        update: { failed: 1, windowStart: now },
        create: { key, failed: 1, windowStart: now },
      });
    } else {
      if (row.failed + 1 > max) throw new ApiError("محاولات كتير قوي — استنى شوية وجرب تاني.", 429);
      await db.loginThrottle.update({ where: { key }, data: { failed: { increment: 1 } } });
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    rateLimit(key, max, windowMs); // الجدول مش موجود/خطأ اتصال → الطبقة الذاكرة
  }
}

/** الكود متجمّد؟ (20 فشل/ساعة فاتوا) — بيفحص الداتابيز والذاكرة الاتنين */
export async function lockoutCheck(key: string): Promise<boolean> {
  const now = Date.now();
  try {
    const row = await db.loginThrottle.findUnique({ where: { key } });
    if (row?.frozenUntil && row.frozenUntil.getTime() > now) return true;
  } catch { /* الجدول مش موجود → الذاكرة */ }
  const m = memLock.get(key);
  return !!(m && m.frozenUntil > now);
}

/** تسجيل فشل دخول على كود — في الجدول والذاكرة معًا (الذاكرة طبقة احتياط دايمًا شغالة) */
export async function lockoutRecord(key: string): Promise<void> {
  const now = new Date();
  try {
    const row = await db.loginThrottle.findUnique({ where: { key } });
    if (!row || row.windowStart.getTime() + LOCK_WINDOW_MS < now.getTime()) {
      await db.loginThrottle.upsert({
        where: { key },
        update: { failed: 1, windowStart: now, frozenUntil: null },
        create: { key, failed: 1, windowStart: now },
      });
    } else {
      const failed = row.failed + 1;
      const frozenUntil = failed >= LOCK_AFTER ? new Date(now.getTime() + LOCK_FREEZE_MS) : row.frozenUntil;
      await db.loginThrottle.update({ where: { key }, data: { failed, frozenUntil } });
    }
    // تنظيف انتهازي: عدّادات أقدم من 48 ساعة بتتمسح (كل ~20 عملية)
    if (Math.random() < 0.05) {
      await db.loginThrottle.deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - 48 * 3_600_000) } } });
    }
  } catch { /* fallback الذاكرة تحت مسؤول */ }
  const m = memLock.get(key);
  if (!m || m.windowStart + LOCK_WINDOW_MS < now.getTime()) {
    memLock.set(key, { failed: 1, windowStart: now.getTime(), frozenUntil: 0 });
  } else {
    m.failed += 1;
    if (m.failed >= LOCK_AFTER) m.frozenUntil = now.getTime() + LOCK_FREEZE_MS;
    memLock.set(key, m);
  }
}

/** نجاح الدخول → صفر عدّاد الكود */
export async function lockoutClear(key: string): Promise<void> {
  memLock.delete(key);
  try { await db.loginThrottle.deleteMany({ where: { key } }); } catch { /* ignore */ }
}
''')
open(P, "w").write(s)
print("2) auth.ts ok")
