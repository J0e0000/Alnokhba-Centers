#!/usr/bin/env node
/* ============================================================
   white-label build step — للنسخ المباعة بس (NK_SINGLE_TENANT=1)
   ------------------------------------------------------------
   لو NK_BRAND_ASSETS متحدد (مجلد أصول هوية المشتري داخل الريبو):
     1) بينسخ الأصول فوق public/ — logo, favicon, PWA icons,
        والنسخة البيضاء للشاشات الداكنة → كل الواجهات والطباعة
        والتاب أيقونة بتبقى هوية السنتر المشتري من غير أي كود إضافي.
     2) بيعدّل manifest.webmanifest بالاسم من NK_BRAND_NAME.
   على المنصة الأساسية: مفيش NK_SINGLE_TENANT/NK_BRAND_ASSETS
   → خطوة no-op تمامًا (النخبة بتفضل هويتها كما هي).
   فشل الخطوة مش بيكسر البناء — fail-open.
============================================================ */
import { existsSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BRAND_FILES = [
  "logo.png", "logo-full.png", "logo-mark.png", "logo-mark-white.png",
  "favicon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png",
  "apple-touch-icon.png",
];

if (process.env.NK_SINGLE_TENANT !== "1") {
  console.log("── white-label: skipped (platform build — default brand)");
  process.exit(0);
}
const dir = (process.env.NK_BRAND_ASSETS || "").trim();
if (!dir || !existsSync(dir)) {
  console.log(`── white-label: skipped (NK_BRAND_ASSETS="${dir}" not found)`);
  process.exit(0);
}

let copied = 0;
for (const f of BRAND_FILES) {
  const src = join(dir, f);
  if (!existsSync(src)) continue;
  copyFileSync(src, join("public", f));
  copied++;
  console.log(`── white-label: public/${f} ← ${dir}/${f}`);
}

const name = (process.env.NK_BRAND_NAME || "").trim();
const manifestPath = "public/manifest.webmanifest";
if (name && existsSync(manifestPath)) {
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.name = name;
    manifest.short_name = (process.env.NK_BRAND_SHORT_NAME || name).trim();
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`── white-label: manifest → name "${manifest.name}" / short "${manifest.short_name}"`);
  } catch (e) {
    console.log(`── white-label: manifest patch failed (${e?.message ?? e}) — continuing`);
  }
}

console.log(`── white-label: done (${copied} assets replaced)`);
