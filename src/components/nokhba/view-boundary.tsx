"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

/* ============================================================
   ViewBoundary — سدة أمان لكل تاب
   ------------------------------------------------------------
   أي خطأ وقت تشغيل في فيو واحد (حقل ناقص من السيرفر، شكل بيانات
   غير متوقع...) مبيهدمش التطبيق كله: بيظهر كارت خطأ داخل التاب
   نفسه مع زر إعادة محاولة — والباقي شغال عادي.
   (المحفّز: تاب الجلسات الخاصة كان بيكسر /app كله لو جلسة فيها أجرة)
============================================================ */

type Props = { children: ReactNode; label?: string };
type State = { error: Error | null };

export class ViewBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // توثيق في الكونسول للتشخيص — من غير تسريب بيانات للمستخدم
    console.error("[ViewBoundary]", this.props.label ?? "view", error.message);
  }

  componentDidUpdate(prev: Props) {
    // تنقل لتاب تاني = صفحة الخطأ تتفك تلقائيًا (الفيو الجديد يبدأ نضيف)
    if (prev.label !== this.props.label && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-5 py-8 text-center max-w-md mx-auto mt-8">
          <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" />
          <h2 className="mt-3 font-extrabold text-base text-amber-700 dark:text-amber-300">
            الشاشة دي محتاجة إعادة تحميل
          </h2>
          <p className="mt-1.5 text-xs font-semibold text-muted-foreground">
            حصل خطأ غير متوقع في عرض الشاشة — باقي التابات شغالة عادي. جرب تاني، ولو استمرت ابعت لنا وصف الخطأ.
          </p>
          <button
            onClick={() => this.setState({ error: null })}
            className="mt-4 inline-flex items-center gap-2 rounded-xl nk-brand-bg text-white px-4 py-2.5 text-xs font-extrabold transition active:scale-[0.97]">
            <RotateCcw className="w-3.5 h-3.5" /> إعادة المحاولة
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
