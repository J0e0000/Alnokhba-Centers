import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL } from "@/config/legal";

/* ============================================================
   /demo — جولة تعريفية حقيقية على النظام للزائر (مراجعة 28/12 بند ٥:
   «/demo لسه ٤٠٤»). مفيش بيانات وهمية ولا حسابات تجريبية على الإنتاج —
   الصفحة بتشرح إزاي النظام بيشتغل فعلاً من غير حساب، والتشغيل الحقيقي
   بيبدأ من /login بحساب السنتر. نصوصها بتوصف سلوك المنتج الحقيقي فقط.
============================================================ */

export const metadata: Metadata = {
  title: "جولة على النظام — AlNokhba Management",
  description: "شوف إزاي منصة تشغيل السنترات بتشتغل: حضور بالـ QR، تحصيل وإيصالات، محفظة الطالب، صندوق اليوم، رسايل أولياء الأمور، وتقارير صافي السنتر — من غير ما تعمل حساب.",
};

const FEATURES: { title: string; body: string }[] = [
  {
    title: "حضور اليوم — زرار واحد و٣ طرق",
    body: "شاشة واحدة اسمها «حضور اليوم»: زرار «تسجيل الحضور» كبير فوق، وجواه ٣ طرق — مسح QR بكاميرا الطالب، كتابة كود الطالب (٥ أرقام)، أو كتابة اسمه. تحت كل طالب بيتسجل تبان مدفوعاته: عليه كام، ودفع إيه النهاردة — عشان الاستقبال يقرر قبل ما يسجّل.",
  },
  {
    title: "التحصيل من طالب وإيصال بكل لمسة",
    body: "كل تحصيل بيتسجل بمبلغه وطريقة (كاش / فودافون / انستاباي / محفظة) ويطلع إيصال برقم يتعمل له طباعة. الحصة بتحاسب الطالب لوحدها بسعر مجموعته، والاسترداد بيسجل حركة عكسية مرتبطة بالأصل — مفيش تعديل ولا مسح على الفلوس.",
  },
  {
    title: "محفظة الطالب — اختيار قبل الفورم",
    body: "المحفظة بتفتح باختيار: إضافة رصيد أو سحب نقدي (وسداد أجرة الحصة لو فيه حصة). كل حركة بتتسجل في كشف حساب الطالب، والرصيد بيتحدث لحظيًا في كروت الطلاب وشاشة الحضور.",
  },
  {
    title: "صندوق اليوم بمطابقة إجبارية",
    body: "سطر واحد بيقولك كاش متحصل ومتوقع في الصندوق واستردادات ومصروفات. الفتح والقفل بصلاحية من المدير، والقفل بيطالبك بالمعدود فعليًا — وأي فرق بين المتوقع والمعدود لازم له سبب مكتوب قبل ما يتم.",
  },
  {
    title: "رسايل أولياء الأمور — بإرسال يدوي وموافقة",
    body: "النظام بيجهز ٣ رسايل: تأكيد الدفعة، تنبيه الرصيد المنخفض، والرسالة العامة للحملات — كل واحدة بنص قابل للتعديل ومعاينة قبل الإرسال. التسليم يدوي: النظام يفتح محادثة واتساب وانت بتدوس إرسال، ومفيش إرسال أوتوماتيك من غير موافقة صريحة، وفيه سجل فحص بكل رسالة اتجهرت لولي أمر بحالتها ونصها.",
  },
  {
    title: "تقارير وصافي السنتر",
    body: "صافي السنتر = الإيراد − المصروفات − صرف المدرسين، محسوب في كل صف وإجمالي التقارير اليومية والأسبوعية والشهرية. المصروفات بتتسجل بنوعها، ومستحقات كل مدرس بمبالغه وتواريخ صرفها، وكل حاجة قابلة للتصدير إكسل أو طباعة PDF.",
  },
  {
    title: "بورتال طالب وبورتال مدرس",
    body: "كل طالب له كود و QR يفتح بورتاله: رصيده وحصصه وإعلانات السنتر. وكل مدرس له بورتال بحصصه وحضور مجموعاته وطلبه للرخص والتصحيحات — كل واحد يشوف اللي يخصه بس.",
  },
  {
    title: "شغل من غير نت — وضع الطوارئ",
    body: "لو النت قطع، شاشة الطوارئ بتشتغل أوفلاين: حضور وتحصيل بيتسجلوا على الجهاز ويتزامنوا أول ما النت يرجع، وتصدير ملف استرداد للبيانات في أي لحظة.",
  },
];

export default function DemoPage() {
  return (
    <main dir="rtl" lang="ar" data-scheme="light" className="min-h-screen bg-[#F6F1E4] text-[#0B1F3A]">
      <div className="mx-auto max-w-3xl px-4 py-10 md:py-14">
        <header className="mb-8">
          <p className="text-xs font-extrabold tracking-wide text-[#8A6D2F] mb-2">ALNOKHBA MANAGEMENT</p>
          <h1 className="text-2xl md:text-3xl font-black leading-snug">شوف النظام شغال إزاي قبل ما تعمل حساب</h1>
          <p className="mt-3 text-sm md:text-base font-bold leading-relaxed text-[#0B1F3A]/80">
            دي جولة سريعة على الشاشات اللي بيشغلها مدير السنتر والاستقبال كل يوم. مفيش بيانات وهمية عامة هنا —
            النظام الحقيقي بيشتغل جوه حسابك وببيانات سنترك من أول لحظة، ودي أمانة قدامك أصلًا.
          </p>
        </header>

        <section className="grid gap-3">
          {FEATURES.map((f) => (
            <article key={f.title} className="rounded-2xl border border-[#0B1F3A]/10 bg-white p-4 md:p-5 shadow-sm">
              <h2 className="font-extrabold text-[15px] md:text-base">{f.title}</h2>
              <p className="mt-1.5 text-[13px] md:text-sm font-semibold leading-relaxed text-[#0B1F3A]/75">{f.body}</p>
            </article>
          ))}
        </section>

        <section className="mt-8 rounded-2xl bg-[#0B1F3A] text-white p-5 md:p-6">
          <h2 className="font-black text-lg">عايز تجربه بسنترك؟</h2>
          <p className="mt-2 text-sm font-bold text-white/85 leading-relaxed">
            ادخل بحساب سنترك وشغّل الشاشات دي على بياناتك الحقيقية. مفيش حساب على السنتر لسه؟
            تواصل معانا وهنجهزه في دقايق.
          </p>
          <div className="mt-4 flex flex-wrap gap-2.5">
            <Link
              href="/login"
              className="rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-[#0B1F3A] transition hover:bg-white/90"
            >
              دخول السنتر
            </Link>
            <a
              href={`https://wa.me/${LEGAL.contactWhatsApp}`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl border border-white/30 px-5 py-3 text-sm font-extrabold text-white transition hover:bg-white/10"
            >
              تواصل معنا واتساب
            </a>
          </div>
        </section>

        <footer className="mt-8 text-center text-[11px] font-bold text-[#0B1F3A]/50">
          AlNokhba Management — منصة تشغيل السنترات: حضور وحسابات من غير وجع دماغ.
        </footer>
      </div>
    </main>
  );
}
