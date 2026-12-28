"use client";

import { cn } from "@/lib/utils";
import { smartPhoneDigits } from "@/lib/normalize";

/* ============================================================
   SmartPhoneInput، تسجيل الأرقام الذكي
   («+20» الصيغة الدولية الصحيحة لمصر — مراجعة 28/12 بند ٢)
   • +20 ثابتة جوه الحقل قبل الرقم، والصفر المحلي مش بيتكتب (بيتخزن داخليًا).
   • بيقبل أي صيغة: 01xxxxxxxxx / +201012345678 / 00201012345678 /
     20 101 234 5678 / أرقام عربية ٠١٠…، وبيطبّعها لوحده.
   • مش بيمسح حاجة: الأرقام اللي بتكتبها بتفضل موجودة —
     التعديل الوحيد هو شيل كود الدولة المكرر (+20/20/0020).
   • التخزين دايمًا الرقم الوطني (01xxxxxxxxx) والعرض +20 من غير الصفر.
============================================================ */

export function SmartPhoneInput({
  value,
  onChange,
  placeholder = "1xxxxxxxxx",
  hasError = false,
  className,
  id,
  autoFocus,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hasError?: boolean;
  className?: string;
  id?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  // العرض جوه الحقل من غير الصفر المحلي عشان مع شريحة +20 يبقى مقروء صح:
  // +20 1099990002 — والقيمة المخزنة تفضل 01099990002 زي ما هي
  const shown = value.replace(/^0(?=\d)/, "");
  return (
    <div className={cn("relative", className)} dir="ltr">
      {/* +20 ثابتة، شريحة واضحة قبل الرقم، منفصلة عن الأرقام عشان متتقراش كجزء منها */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 pr-2.5 text-sm font-extrabold nk-num text-muted-foreground select-none border-r border-border"
      >
        +20
      </span>
      <input
        id={id}
        dir="ltr"
        inputMode="tel"
        autoComplete="off"
        className={cn(
          "w-full h-11 rounded-xl border-2 bg-card px-3.5 font-semibold text-sm nk-num focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition",
          hasError ? "border-rose-300 focus-visible:ring-rose-400" : "border-input",
          "pl-13",
        )}
        value={shown}
        placeholder={placeholder}
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(e) => {
          // تطبيع ذكي غير مدمّر: أرقام عربية/دولية/مسافات كلها تتظبط —
          // والرقم اللي ناقص الصفر الأول (1xxxxxxxxx) بيتكمّل فورًا وأنت بتكتب
          onChange(smartPhoneDigits(e.target.value).slice(0, 11));
        }}
        onBlur={(e) => {
          // أمان إضافي عند الخروج من الحقل، الرقم دايمًا بصيغته الوطنية الكاملة
          const done = smartPhoneDigits(e.target.value);
          if (done !== e.target.value) onChange(done.slice(0, 11));
        }}
      />
    </div>
  );
}
