import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { loadCenterSiteBySlug } from "@/lib/center-site";
import { CenterLanding } from "@/components/nokhba/center-landing";

/* ============================================================
   معاينة موقع سنتر بالـ slug — لأدمن المنصة فقط (جلسة ADMIN).
   الغرض: تشوف شكل موقع السنتر قبل ما الدومين يبقى جاهز/موثّق.
   أي حد غير أدمن → 404. الصفحة noindex دايمًا.
============================================================ */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "معاينة موقع سنتر — أدمن المنصة",
  robots: { index: false, follow: false },
};

export default async function CenterPreviewPage({ params }: { params: Promise<{ slug: string }> }) {
  const user = await getSessionUser();
  if (!user || user.role !== "ADMIN") notFound();
  const { slug } = await params;
  const site = await loadCenterSiteBySlug(slug);
  if (!site) notFound();
  return <CenterLanding site={site} preview />;
}
