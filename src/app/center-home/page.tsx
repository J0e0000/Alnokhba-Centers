import type { Metadata } from "next";
import { headers } from "next/headers";
import { cache } from "react";
import { notFound } from "next/navigation";
import { normalizeHost } from "@/lib/tenant";
import { loadCenterSiteByHost } from "@/lib/center-site";
import { CenterLanding } from "@/components/nokhba/center-landing";

/* ============================================================
   الموقع العام للسنتر — بيشتغل فقط لما الطلب جاي من دومين سنتر موثّق.
   الـ middleware بيوجّه "/" على الدومينات الموثقة هنا (rewrite) —
   على هوست المنصة الصفحة دي 404، و"/" بتفضل صفحة هبوط المنصة.
   مفيش أي داتا سرية — كل المحتوى نفس ما بيظهر للعامة أصلًا.
============================================================ */

export const dynamic = "force-dynamic";

const loadSite = cache(async () => {
  const h = await headers();
  // x-nk-tenant-host بيتمرر من الـ middleware مع الـ rewrite — أضمن من x-forwarded-host
  // اللي ممكن يتغيّر على الطلب الداخلي. fallback للـ x-forwarded-host لو الراوت اتصُل مباشرة.
  const host = normalizeHost(h.get("x-nk-tenant-host") ?? h.get("x-forwarded-host") ?? h.get("host"));
  return loadCenterSiteByHost(host);
});

export async function generateMetadata(): Promise<Metadata> {
  const site = await loadSite();
  if (!site) return { title: "غير متاح" };
  return {
    title: `${site.center.name} — دروس لكل المراحل`,
    description: site.center.slogan || site.profile.intro || undefined,
  };
}

export default async function CenterHomePage() {
  const site = await loadSite();
  if (!site) notFound();
  return <CenterLanding site={site} />;
}
