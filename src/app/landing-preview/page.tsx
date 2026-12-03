import type { Metadata } from "next";
import { LandingPreview } from "@/components/nokhba/landing-preview";

/* ============================================================
   /landing-preview — معاينة إعادة تصميم صفحة الهبوط (spec 3/12)
   noindex + مفيش فهرسة — دي مش صفحة الهبول الحية، استبدالها قرار
   منفصل بعد موافقة Instinct على المعاينة.
============================================================ */
export const metadata: Metadata = {
  title: "معاينة — النخبة سنتر · Alnokhba Management",
  description: "معاينة داخلية لإعادة تصميم صفحة الهبوط — مش للنشر",
  robots: { index: false, follow: false, nocache: true },
};

export default function LandingPreviewPage() {
  return <LandingPreview />;
}
