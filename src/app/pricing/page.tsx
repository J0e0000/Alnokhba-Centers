import type { Metadata } from "next";
import { LegalDoc } from "@/components/nokhba/legal-doc";
import { LEGAL } from "@/config/legal";
import { PRICING } from "@/lib/pricing";

export const metadata: Metadata = { title: "الأسعار — منظومة النخبة" };

const egp = (pi: number) => (pi / 100).toLocaleString("ar-EG", { maximumFractionDigits: 2 });

export default function PricingPage() {
  return (
    <LegalDoc title="الأسعار" updated={LEGAL.lastReviewed}>
      <p>
        اشتراك شهري واحد يشمل كل ميزات المنصة: الحضور بالـQR، الطلاب والمجموعات، التحصيل
        والحسابات، مستحقات المدرسين، بورتال الطالب والمعلم، والتقارير والتصدير. المبالغ
        بالجنيه المصري، والعدّ = كل الطلاب المسجلين غير المؤرشفين في السنتر.
      </p>

      <h2>الأساس</h2>
      <div className="rounded-2xl border-2 border-[#0B1F3A] p-5 bg-white/60">
        <p className="text-3xl font-black text-[#0B1F3A]">{egp(PRICING.baseMonthly)} ج / شهر</p>
        <p className="text-sm font-bold text-slate-600 mt-1">
          شامل أول {PRICING.baseIncludedStudents} طالب — وسعة قصوى {PRICING.hardLimitStudents.toLocaleString("ar-EG")} طالب لكل سنتر.
        </p>
      </div>

      <h2>الطلاب الزيادة</h2>
      <ul>
        {PRICING.tiers.map((t) => (
          <li key={t.label}>
            {t.label}: <strong>{egp(t.unit)} ج / طالب</strong> (يُضاف على الأساس).
          </li>
        ))}
      </ul>

      <h2>أمثلة محسوبة</h2>
      <ul>
        <li>100 طالب → 600 ج / شهر</li>
        <li>500 طالب → 600 + 400×4 ج = 2,200 ج / شهر</li>
        <li>1,000 طالب → 4,200 ج / شهر · 2,000 طالب → 7,200 ج / شهر</li>
        <li>3,000 طالب → 9,700 ج / شهر · 10,000 طالب → 21,950 ج / شهر</li>
      </ul>

      <h2>ضمن السعر بدون رسوم إضافية</h2>
      <ul>
        <li>التحديثات الجديدة والنسخ الاحتياطي اليومي مع اختبار استعادة.</li>
        <li>تصدير بيانات السنتر كاملة (Excel/CSV) لأصحابها — بياناتك ملكك.</li>
        <li>بوابات الطالب والمعلم وواتساب الإشعارات (تكلّف رسائل واتساب الرسمية إن شُغِّلت على حساب السنتر).</li>
      </ul>

      <p className="text-sm font-bold text-slate-500">
        الأسعار دي المعتمدة من إدارة المنصة (آخر مراجعة للأسعار: {LEGAL.lastReviewed}) وقابلة للتعديل
        بإبلاغ السنترات المشتركة مسبقًا. الاسترداد وفق صفحة{" "}
        <a href="/refund" className="underline">سياسة الاسترداد</a>.
      </p>
    </LegalDoc>
  );
}
