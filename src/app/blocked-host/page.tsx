import { notFound } from "next/navigation";

/**
 * صفحة الحجب — بتظهر فقط لما حد يوجّه دومين مش مسجل في سجل المستأجرين
 * لتطبيق المنصة. الـ middleware بيعمل rewrite هنا، والصفحة بترفع 404 حقيقية
 * (rewrites مش بيغيروا الـ status — notFound() هو اللي بيضمنه) + noindex.
 */
export default function BlockedHostPage() {
  notFound();
}
