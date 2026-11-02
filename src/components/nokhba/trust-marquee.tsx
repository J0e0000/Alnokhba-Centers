import type { LucideIcon } from "lucide-react";

/* ============================================================
   شريط الثقة المتحرك (marquee loop) — نفس بار الصفحات المستقلة
   (اللي ظهر في نماذج الصفوة و Express)، بمنظومة التوكنز الرسمية:
   - لوب لانهائي: العناصر متكررة مرتين، والتراك بيتحرك ‑50% فيرجع
     لنفس النقطة بالظبط من غير أي فجوة (متفحص على RTL).
   - بيقف لما تقف عليه بالماوس، وبيحترم prefers-reduced-motion.
   - ألوانه كلها من --c-primary/--c-accent فكل سنتر (نسخة مباعة)
     بياخد هويته تلقائي من غير أي كود إضافي.
   - Server Component آمن — مفيش ولا hook، CSS خالص.
============================================================ */

export type TrustMarqueeItem = {
  icon?: LucideIcon;
  label: string;
};

export function TrustMarquee({
  items,
  className = "",
}: {
  items: TrustMarqueeItem[];
  className?: string;
}) {
  const list = items.filter((i) => i.label);
  /* أقل من 3 عناصر؟ اللوب هيبان شايل نفسه — نستغنى عن الشريط */
  if (list.length < 3) return null;

  const set = (hidden: boolean) => (
    <div className="nk-mq-set" aria-hidden={hidden || undefined}>
      {list.map((it, i) => (
        <span key={`${i}-${it.label}`} className="contents">
          <span className="nk-mq-item">
            {it.icon ? <it.icon className="w-4 h-4 shrink-0" aria-hidden="true" /> : null}
            {it.label}
          </span>
          <span className="nk-mq-dot" aria-hidden="true" />
        </span>
      ))}
    </div>
  );

  return (
    <div className={`nk-mq-wrap ${className}`.trim()}>
      <div className="nk-mq">
        {set(false)}
        {set(true)}
      </div>
    </div>
  );
}
