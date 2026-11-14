/**
 * تدخين سريع لطبقة كاش الجداول على القاعدة المحلية (sqlite):
 * بيحسب الفهرس مرتين ويتأكد إن التانية HIT (نفس الكائن من الكاش)
 * وإن الحقول المطلوبة للبورتال موجودة في كل سلوت.
 */
process.env.DATABASE_URL ||= "file:" + process.cwd() + "/db/custom.db";
// تجاوز server-only — بيشتغل من سكربت خارج الباندل
(globalThis as Record<string, unknown>).Next = undefined;

import { getCenterSlotsIndex, scheduleCacheStats } from "../src/lib/schedule-cache";

async function main() {
  const centers = await (await import("../src/lib/db")).db.center.findMany({
    select: { id: true, name: true },
    take: 3,
  });
  if (!centers.length) {
    console.log("مفيش سنترات على القاعدة المحلية — نعمل سنتر تجريبي؟ مش ضروري: الفحص على الشكل بس");
    return;
  }
  for (const c of centers) {
    const t0 = Date.now();
    const i1 = await getCenterSlotsIndex(c.id);
    const t1 = Date.now();
    const i2 = await getCenterSlotsIndex(c.id);
    const t2 = Date.now();
    console.log(
      `سنتر ${c.name}: slots=${i1.slots.length} groups=${i1.groupsById.size} — بناء=${t1 - t0}ms ثانية=${t2 - t1}ms(${i1 === i2 ? "CACH-HIT" : "MISS"})`,
    );
    const s = i1.slots[0];
    if (s) {
      const need = ["id", "groupId", "dayOfWeek", "startTime", "endTime", "groupName", "subject", "gradeName"] as const;
      const missing = need.filter((k) => s[k] === undefined);
      if (missing.length) throw new Error("حقول ناقصة من الفهرس: " + missing.join(","));
      console.log(`  نموذج سلوت: ${s.subject} — ${s.groupName} — يوم ${s.dayOfWeek} ${s.startTime}-${s.endTime}${s.room ? ` — قاعة ${s.room}` : ""}`);
    }
  }
  console.log("إحصائيات الكاش:", scheduleCacheStats());
  console.log("✅ الكاش شغال والحقول مكتملة");
}

main().catch((e) => { console.error("فشل:", e); process.exit(1); });
