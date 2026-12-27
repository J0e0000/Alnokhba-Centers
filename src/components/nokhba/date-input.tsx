"use client";

import { useEffect, useRef, useState } from "react";
import { Calendar } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDateDMY } from "@/lib/normalize";

/* ============================================================
   حقل تاريخ موحّد — دايمًا يعرض DD/MM/YYYY بأرقام لاتينية
   (مثلاً 27/12/2026) بغض النظر عن لغة المتصفح أو الجهاز،
   مع الحفاظ على نفس قيمة YYYY-MM-DD للـ API.
   ============================================================ */

function parseDMY(raw: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw.trim());
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  const y = Number(m[3]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function autoSlash(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

export function DateInput({
  value,
  onChange,
  min,
  max,
  className,
  "aria-label": ariaLabel,
  placeholder = "DD/MM/YYYY",
  disabled,
}: {
  value: string;
  onChange: (iso: string) => void;
  min?: string;
  max?: string;
  className?: string;
  "aria-label"?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(() => (value ? formatDateDMY(value) : ""));
  const nativeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setText(value ? formatDateDMY(value) : "");
  }, [value]);

  function openPicker() {
    if (disabled) return;
    const el = nativeRef.current;
    if (!el) return;
    try {
      if (typeof el.showPicker === "function") el.showPicker();
      else el.click();
    } catch {
      el.focus();
      el.click();
    }
  }

  function handleTextChange(raw: string) {
    const next = autoSlash(raw);
    setText(next);
    if (next === "") return;
    const iso = parseDMY(next);
    if (!iso) return;
    if (min && iso < min) return;
    if (max && iso > max) return;
    onChange(iso);
  }

  function handleBlur() {
    if (!text.trim()) {
      setText(value ? formatDateDMY(value) : "");
      return;
    }
    const iso = parseDMY(text);
    if (!iso || (min && iso < min) || (max && iso > max)) {
      setText(value ? formatDateDMY(value) : "");
    }
  }

  return (
    <div className={cn("relative flex items-center", className)}>
      <input
        type="text"
        dir="ltr"
        inputMode="numeric"
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(e) => handleTextChange(e.target.value)}
        onBlur={handleBlur}
        className="w-full h-full bg-transparent outline-none nk-num pe-7 text-inherit font-inherit"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={openPicker}
        aria-label="اختيار تاريخ من التقويم"
        className="absolute end-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/60 disabled:opacity-40"
      >
        <Calendar className="w-3.5 h-3.5" aria-hidden />
      </button>
      <input
        ref={nativeRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value);
        }}
        className="sr-only pointer-events-none"
      />
    </div>
  );
}
