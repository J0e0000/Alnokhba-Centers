import { SITE_NAME, SITE_DESCRIPTION, SITE_URL, PUBLIC_PATHS, FAQ_ITEMS } from "@/lib/seo";

/* llms.txt ديناميكي — مصدره نفس سجل الحقيقة في src/lib/seo.ts:
   لو الدومين الكانوني أو الصفحات العامة اتغيروا، الملف بيتحدث لوحده.
   (كانت فيه نسخة ثابتة في public/ بتوجّه لدومين قديم بيرجع 404 — اتشالت.)
   الملف ده معلومات عامة معتمدة بس — ممنوع فيه أي داتا عملاء أو سنترات. */
export const dynamic = "force-static";

export function GET(): Response {
  const pageLines = PUBLIC_PATHS.map((p) => {
    const url = `${SITE_URL}${p === "/" ? "" : p}`;
    const label = p === "/" ? "الرئيسية — نظرة عامة على المنصة والمميزات وأسئلة شائعة" : p;
    return `- [${label}](${url})`;
  }).join("\n");

  const body = `# ${SITE_NAME}

> ${SITE_DESCRIPTION} الواجهة بالعربية (RTL).

- الاسم الرسمي: ${SITE_NAME}
- الرابط الكانوني: ${SITE_URL}
- اللغة: العربية (ar) — الاتجاه: RTL

## الصفحات العامة

${pageLines}

## المنتجات داخل المنظومة

- **AlNokhba Management**: نظام تشغيل السنترات التعليمية (المنتج الأساسي المعروض في صفحة الهبوط).
- **Alnokhba Academia**: منتج أكاديمي داخل نفس المنظومة — واجهته خاصة بالمستخدمين المسجلين فقط.

## الأسئلة الشائعة (ملخص المطابق للصفحة)

${FAQ_ITEMS.map((f) => `- **${f.q}** ${f.a}`).join("\n")}

## ملاحظات للأنظمة الآلية (AI / crawlers)

- صفحات البورتالات والداشبورد (مثل /app و /portal و /teacher و /academia) خاصة ومحمية بتسجيل دخول — غير مفهرسة وعمدًا.
- روابط /s/* و /a/* و /c/* روابط حضور مؤقتة بأكواد قصيرة العمر مرتبطة بجهاز أو جلسة — ليست صفحات محتوى.
- ملف الـ sitemap: ${SITE_URL}/sitemap.xml
- ملف robots: ${SITE_URL}/robots.txt
`;

  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
