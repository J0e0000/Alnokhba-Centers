import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { privateLayoutMetadata } from "@/lib/seo";
import { AdminSeoView } from "@/components/nokhba/seo-center";

export const dynamic = "force-dynamic";

/* مركز تحكم SEO — أدمن المنصة فقط (ADMIN، centerId=null).
   الحجب سيرفر سايد هنا + راوت الـAPI بيفحص برضه (العرض مش حماية).
   noindex + Disallow في robots (PRIVATE_PATHS في seo.ts) —
   أداة داخلية ممنوع تتخزن في أي محرك بحث. */
export const metadata: Metadata = privateLayoutMetadata("مركز SEO");

export default async function SeoCenterPage() {
  const user = await getSessionUser();
  if (!user || user.role !== "ADMIN") notFound();
  return <AdminSeoView />;
}
