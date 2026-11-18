// هيكل تحميل موحّد لصفحات الداتا — نفس لغة الهوية (هادئ، rounded-2xl، حواف ناعمة)
// مبني على ui/skeleton المحلي — صفر تبعيات (قرار: Skullet مرفوض لصغر عمره).
// الاستخدام: loading.tsx على مستوى المسار + أي قسم داتا ثقيل.
import { Skeleton } from "./skeleton";

export function PageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6" dir="rtl" aria-busy="true" aria-live="polite">
      <div className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-72" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-10 w-full max-w-sm rounded-xl" />
      <div className="space-y-2.5 rounded-2xl border border-border p-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    </div>
  );
}
