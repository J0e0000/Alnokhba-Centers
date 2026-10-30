import type { Metadata } from "next";
import { headers } from "next/headers";
import { cache } from "react";
import { notFound } from "next/navigation";
import { normalizeHost } from "@/lib/tenant";
import { loadCenterSiteByHost, centerSiteJsonLd } from "@/lib/center-site";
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
  return { host, site: await loadCenterSiteByHost(host) };
});

export async function generateMetadata(): Promise<Metadata> {
  const { site, host } = await loadSite();
  if (!site) return { title: "غير متاح", robots: { index: false, follow: false } };
  const url = host ? `https://${host}/` : undefined;
  const name = site.center.name;
  const desc = site.profile.intro || site.center.slogan || `${name} — دروس لكل المراحل`;
  return {
    // title.absolute — عشان نتجاوز template الـ layout (| AlNokhba Management):
    // ده موقع السنتر المستقل، الهوية في العنوان بتاعت هو
    title: { absolute: `${name} — دروس ومراجعات لكل المراحل` },
    description: desc,
    alternates: url ? { canonical: url } : undefined,
    robots: { index: true, follow: true },
    openGraph: {
      type: "website",
      siteName: name,
      title: site.profile.tagline ? `${name} — ${site.profile.tagline}` : `${name} — دروس لكل المراحل`,
      description: desc,
      locale: "ar_EG",
      url,
    },
    twitter: { card: "summary", title: name, description: desc },
  };
}

export default async function CenterHomePage() {
  const { site, host } = await loadSite();
  if (!site) notFound();
  const jsonLd = centerSiteJsonLd(site, host);
  return (
    <>
      {/* بيانات منظمة لمحركات البحث — الكيان المحلي كامل (فروع/تليفونات/مواعيد/فيسبوك) */}
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />}
      <CenterLanding site={site} />
    </>
  );
}
