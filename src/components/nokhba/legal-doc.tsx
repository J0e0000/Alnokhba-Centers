import Link from "next/link";
import { LEGAL } from "@/config/legal";

/* ============================================================
   غلاف صفحات قانونية مشتركة (brief الإنتاج F8) — RTL وهوية المنصة
   بدون أي جافاسكريبت — server component ثابت وخفيف.
============================================================ */

export function LegalDoc({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: React.ReactNode;
}) {
  const links = [
    { href: "/terms", label: "الشروط والأحكام" },
    { href: "/privacy", label: "سياسة الخصوصية" },
    { href: "/refund", label: "سياسة الاسترداد" },
    { href: "/pricing", label: "الأسعار" },
  ];
  return (
    <main dir="rtl" data-scheme="light" className="min-h-screen bg-[#F6F1E4] text-slate-900">
      <div className="mx-auto max-w-3xl px-5 py-10">
        <header className="border-b-2 border-[#0B1F3A] pb-6 mb-8">
          <p className="text-xs font-extrabold text-[#8A6D2F] mb-2">منظومة النخبة — AlNokhba Management</p>
          <h1 className="text-2xl md:text-3xl font-black text-[#0B1F3A]">{title}</h1>
          <p className="text-xs font-bold text-slate-500 mt-2">آخر مراجعة: {updated}</p>
          {/* Batch 2 §9: الـplaceholders المعلنة ظاهرة ومش مخفية — لحد ما المالك يبعت القيم الرسمية */}
          {LEGAL.pendingCompletion && (
            <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-800">
              الصفحة قيد الاستكمال — بيانات الكيان القانوني الرسمية لسه ما وصلتش، والبديل ظاهر بين أقواس [ ] لحد ما تُستكمل.
            </p>
          )}
        </header>

        <div className="space-y-5 [&_h2]:text-lg [&_h2]:font-black [&_h2]:text-[#0B1F3A] [&_h2]:mt-8 [&_h2]:mb-2
                        [&_p]:leading-relaxed [&_p]:font-medium [&_p]:text-[15px]
                        [&_li]:font-medium [&_ul]:list-disc [&_ul]:pe-6 [&_ul]:space-y-1.5
                        [&_strong]:text-[#0B1F3A]">
          {children}
        </div>

        <footer className="border-t border-slate-300 mt-10 pt-6 pb-10">
          <nav className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-bold" aria-label="الصفحات القانونية">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="text-[#0B1F3A] hover:text-[#8A6D2F] underline-offset-4 hover:underline">
                {l.label}
              </Link>
            ))}
          </nav>
          <p className="text-xs font-bold text-slate-500 mt-4 leading-relaxed">
            {LEGAL.legalName} — {LEGAL.commercialRegister} · {LEGAL.taxCard}
            <br />
            {LEGAL.address} · واتساب: <span dir="ltr">+20 {LEGAL.contactWhatsApp.slice(1)}</span> · {LEGAL.contactEmail}
          </p>
        </footer>
      </div>
    </main>
  );
}
