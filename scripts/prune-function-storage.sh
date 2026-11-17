#!/bin/sh
# ⚡ Function storage slimming — تقليم الملفات الميتة من node_modules قبل next build
# -----------------------------------------------------------------------------
# ليه؟ Vercel بيلف كل نشر في serverless functions، وnft (المتتبع) بيرفع ملفات
# runtime بتاعة Prisma كلها — wasm engines base64 لكل قواعد البيانات
# (postgres/cockroach/sqlserver/mysql/sqlite بصيغتي js/mjs ≈ 50MB) — لأن الاستدعاء
# ديناميكي. عمليًا الـclient المولّد بيستدعي runtime/library.js بس
# (config.engineWasm = undefined في .prisma/client/index.js).
# برضه sharp: المنصة glibc x64 — نسخ musl/darwin/win32/arm عمرها ما بتتطلب.
# التقليم هنا (وقت البناء على Vercel — install نضيف كل نشر) هو الحاسم،
# لأن outputFileTracingExcludes بيتجاهل مع Turbopack.
# التحقق: سيرفر standalone بيبني بعد التقليم ويجيب 47/47 في instant-pay-flow.mts
# (كل مسارات التمويل الحقيقية فوق Prisma library engine).
# آمن للتطوير: ملفات التطوير نفسها عمرها ما بتتطلب (نفس مسار runtime/library.js).
set -e

RUNTIME_DIR="node_modules/@prisma/client/runtime"
BEFORE=$(du -sk "$RUNTIME_DIR" node_modules/@img 2>/dev/null | awk '{s+=$1} END {print s}')

# 1) Prisma runtime: wasm/edge/browser لكل قواعد البيانات — library.js هو المطلوب
rm -f "$RUNTIME_DIR"/query_engine_bg.* \
      "$RUNTIME_DIR"/query_compiler_bg.* \
      "$RUNTIME_DIR"/edge.js \
      "$RUNTIME_DIR"/edge-esm.js \
      "$RUNTIME_DIR"/library-wasm.js \
      "$RUNTIME_DIR"/library-wasm.mjs \
      "$RUNTIME_DIR"/wasm.js \
      "$RUNTIME_DIR"/wasm.d.ts \
      "$RUNTIME_DIR"/index-browser.js \
      "$RUNTIME_DIR"/index-browser.mjs \
      "$RUNTIME_DIR"/index-browser.d.mts \
      "$RUNTIME_DIR"/react-native.js \
      "$RUNTIME_DIR"/*.map 2>/dev/null || true

# 2) sharp: منصات مش بتشتغل على Vercel (glibc x64 فقط هي المستخدمة في next/image)
rm -rf node_modules/@img/sharp-linuxmusl-* \
       node_modules/@img/sharp-libvips-linuxmusl-* \
       node_modules/@img/sharp-darwin-* \
       node_modules/@img/sharp-libvips-darwin-* \
       node_modules/@img/sharp-win32-* \
       node_modules/@img/sharp-linux-arm* \
       node_modules/@img/sharp-libvips-linux-arm* 2>/dev/null || true

AFTER=$(du -sk "$RUNTIME_DIR" node_modules/@img 2>/dev/null | awk '{s+=$1} END {print s}')
if [ -n "$BEFORE" ] && [ -n "$AFTER" ]; then
  echo "── pruned ~$(( (BEFORE - AFTER) / 1024 )) MB من function bundles (prisma wasm/edge + sharp منصات ميتة)"
fi
