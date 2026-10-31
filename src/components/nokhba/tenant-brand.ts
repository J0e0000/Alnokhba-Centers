"use client";

import { useEffect, useState } from "react";

/* ============================================================
   هوية المستأجر في العميل — جلب مرة واحدة لكل تحميل صفحة (كاش على
   مستوى الموديول) من /api/tenant/branding (نفس مصدر صفحة الدخول).
   - null   = هوست المنصة → الهوية الافتراضية (النخبة)
   - brand  = نسخة سنتر (النسخ المباعة) → اسم/لوجو السنتر في كل العلامات
   مفيش أسرار هنا — اسم ولوجو وشعار عامة بس.
============================================================ */

export type TenantBrand = { name: string; slogan: string | null; logo: string | null } | null;

let cache: Promise<TenantBrand> | null = null;

export function tenantBrandOnce(): Promise<TenantBrand> {
  if (!cache) {
    cache = fetch("/api/tenant/branding")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { tenant?: TenantBrand } | null) => j?.tenant ?? null)
      .catch(() => null);
  }
  return cache;
}

/** undefined = لسه بيجيب الهوية، null = مفيش مستأجر (هوية النخبة) */
export function useTenantBrand(): TenantBrand | undefined {
  const [brand, setBrand] = useState<TenantBrand | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    tenantBrandOnce().then((t) => {
      if (alive) setBrand(t);
    });
    return () => {
      alive = false;
    };
  }, []);
  return brand;
}
