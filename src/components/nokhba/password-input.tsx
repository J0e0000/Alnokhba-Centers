"use client";

// ======================= حقل كلمة السر الموحّد =======================
// قرار UX (معايير النخبة §UI/UX): مسودة هادئة — إخفاء/إظهار + مؤشر قوة صغير
// + مولّد اختياري. من غير أصوات ولا أنيميشن دعائي — الوضوح أولًا.
// التحقق النهائي سيرفري دايمًا (staff/auth routes يرفضوا < 8) — المؤشر هنا
// مجرد تغذية راجعة فورية للمستخدم، مش حماية.
// الاستخدام: إضافة موظف، تغيير الباسورد — بنفس هوية Alnokhba Executive
// (نفس كلاسات الإدخال اللي بيمرّها المستدعي).

import { useId, useState } from "react";
import { Eye, EyeOff, WandSparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export type PasswordInputProps = {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  autoComplete?: "new-password" | "current-password";
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  dir?: "ltr" | "rtl";
  /** الحد الأدنى المطليب (للمؤشر فقط — الإلزام سيرفري) */
  minLength?: number;
  /** مؤشر القوة الهادئ (نص + لون، بدون شريط صاخب) */
  showStrength?: boolean;
  /** زر توليد كلمة سر قوية (crypto.getRandomValues) */
  generate?: boolean;
};

function strengthOf(pw: string, min: number): { label: string; tone: string } | null {
  if (!pw) return null;
  const checks = [
    pw.length >= min,
    pw.length >= 10,
    /[a-z]/.test(pw) && /[A-Z]/.test(pw),
    /\d/.test(pw),
    /[^A-Za-z0-9]/.test(pw),
  ];
  const score = checks.filter(Boolean).length;
  if (score <= 1) return { label: "ضعيفة — أطول وخلّط حروف وأرقام", tone: "text-rose-600 dark:text-rose-400" };
  if (score <= 3) return { label: "مقبولة — كل ما تطل، أقوى", tone: "text-amber-600 dark:text-amber-400" };
  return { label: "قوية ✓", tone: "text-emerald-600 dark:text-emerald-400" };
}

/** توليد تشفيري 14 حرف بأصناف مضمونة — من غير أرقام لامعة ملخبطة (i/l/1/0/O مستبعدة) */
function generatePassword(): string {
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const symbols = "!@#$%&*";
  const all = lower + upper + digits + symbols;
  const bytes = new Uint32Array(32);
  crypto.getRandomValues(bytes);
  const chars = [lower, upper, digits, symbols].map((set, i) => set[bytes[i] % set.length]);
  for (let i = 4; i < bytes.length; i++) chars.push(all[bytes[i] % all.length]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export function PasswordInput({
  value, onChange, id, autoComplete = "new-password", placeholder = "••••••••",
  className, disabled, dir = "ltr", minLength = 8, showStrength = true, generate = false,
}: PasswordInputProps) {
  const [show, setShow] = useState(false);
  const autoId = useId();
  const strength = showStrength ? strengthOf(value, minLength) : null;
  const strengthId = `${autoId}-strength`;
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <input
          id={id ?? autoId}
          dir={dir}
          type={show ? "text" : "password"}
          autoComplete={autoComplete}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-describedby={strength ? strengthId : undefined}
          className={cn(generate ? "pl-16" : "pl-9", className)}
        />
        <button
          type="button"
          tabIndex={0}
          disabled={disabled}
          aria-pressed={show}
          aria-label={show ? "إخفاء كلمة السر" : "إظهار كلمة السر"}
          title={show ? "إخفاء كلمة السر" : "إظهار كلمة السر"}
          onClick={() => setShow((v) => !v)}
          className="absolute inset-y-0 left-2 flex items-center text-muted-foreground hover:text-foreground transition disabled:opacity-40"
        >
          {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
        {generate && (
          <button
            type="button"
            tabIndex={0}
            disabled={disabled}
            aria-label="توليد كلمة سر قوية"
            title="توليد كلمة سر قوية"
            onClick={() => onChange(generatePassword())}
            className="absolute inset-y-0 left-9 flex items-center text-muted-foreground hover:text-foreground transition disabled:opacity-40"
          >
            <WandSparkles className="size-4" />
          </button>
        )}
      </div>
      {strength && (
        <p id={strengthId} aria-live="polite" className={cn("text-[11px] font-bold", strength.tone)}>
          {strength.label}
        </p>
      )}
    </div>
  );
}
