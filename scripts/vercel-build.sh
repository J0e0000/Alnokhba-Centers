#!/bin/sh
# Vercel build command — auto-detects the database provider.
#
# PostgreSQL (Vercel/Supabase/Neon):
#   1) generate the Prisma client FROM the postgres schema (default output,
#      so `@prisma/client` imports just work).
#   2) schema sync (db push) — additive-only, timeout-guarded:
#        • NO --accept-data-loss → any destructive change fails instead of
#          touching production data.
#        • `timeout` kills a hang (DDL over a transaction-pooler may stall on
#          pgbouncer) — the build then continues, and the next deploy retries.
#        • idempotent: already-in-sync databases are untouched (no-op).
#   Manual alternative via the SESSION pooler (port 5432) — see docs/PRODUCTION-DB.md:
#   DATABASE_URL="<session-pooler-url>" npx prisma db push \
#     --schema=prisma/schema.postgres.prisma --skip-generate
# SQLite (local): standard generate.
set -e

# التشخيص عبر AuditLog (مفيش توكن Vercel للـlogs) — كل خطوة بتكتب سطر، الفشل بيسجل سبه
blog() {
  DATABASE_URL="${PUSH_URL:-$DATABASE_URL}" timeout 60 npx tsx scripts/build-log.mts "$1" 2>/dev/null || true
}

case "$DATABASE_URL" in
  postgres*)
    echo "── Prisma: PostgreSQL detected — generating client from schema.postgres.prisma"
    blog "step1: generate start (schema.postgres)"
    npx prisma generate --schema=prisma/schema.postgres.prisma || { blog "FAILED: prisma generate — $(npx prisma generate --schema=prisma/schema.postgres.prisma 2>&1 | tail -3 | tr '\n' ' ')"; exit 1; }
    blog "step1: generate ✓"

    echo "── Prisma: schema sync (db push — additive only, 3 attempts × 180s)"
    # الانفصام ده حصل فعلًا: بوش واحد فشل والكود انشر بيه → كل راوتس الاستحقاق 500.
    # سبب الفشل المزمن: DDL عبر transaction-pooler (6543/pgbouncer) بيميل يعلق —
    # الحل: مشتقة رابط الجلسة (5432) من رابط الـ pooler (نفس المستخدم/الباسورد
    # على Supabase — البورت بس بيتغير) وندفع السكيما عن طريقه (زي الـ manual sync
    # اللي نجح قبل كده). لو الرابط مش pooler على 6543، السطر ده بيبقى no-op.
    PUSH_URL="$DATABASE_URL"
    case "$PUSH_URL" in
      *:6543/*)
        PUSH_URL=$(printf '%s' "$DATABASE_URL" | sed 's/:6543\//:5432\//')
        echo "── db push: using SESSION pooler (5432) for DDL instead of transaction pooler"
        ;;
    esac
    blog "step2: db push start (PUSH_URL port: $(printf '%s' "$PUSH_URL" | sed 's/.*:\([0-9]*\)\/.*/\1/'))"
    push_ok=0
    for attempt in 1 2 3; do
      if DATABASE_URL="$PUSH_URL" timeout 180 npx prisma db push --schema=prisma/schema.postgres.prisma --skip-generate 2>/tmp/push-err.txt; then
        push_ok=1
        blog "step2: db push ✓ (attempt $attempt)"
        break
      fi
      blog "step2: db push attempt $attempt FAILED — $(grep -vE 'npm warn|Unknown env|^\s*$' /tmp/push-err.txt 2>/dev/null | head -4 | tr '\n' ' ' | head -c 340)"
      echo "── db push: attempt $attempt failed — retrying in 15s"
      sleep 15
    done
    if [ "$push_ok" != "1" ]; then
      # سلسلة التعافي (Batch 2): push ممكن يعلق على الـpooler مع DDL كتير (6 جداول جديدة).
      # 1) فرق dry بين قاعدة الإنتاج والسكيما — لو فاضي يبقى متزامن أصلًا وبنكمل.
      # 2) لو فيه اختلاف: ممنوع أي DROP/ALTER destructive — نطبع ونخرج فشل (حماية بيانات).
      # 3) اختلاف إضافي فقط → db execute يطبق السكريبت مباشرة (محادثة واحدة، أقصر من push).
      echo "── db push: failed 3× — trying the dry-diff fallback (additive-only DDL)"
      if DATABASE_URL="$PUSH_URL" timeout 120 npx prisma migrate diff --from-url "$PUSH_URL" --to-schema-datamodel prisma/schema.postgres.prisma --script > /tmp/pending.sql 2>/dev/null; then
        if [ ! -s /tmp/pending.sql ]; then
          echo "── db push fallback: the live schema is ALREADY in sync — continuing deploy ✓"
          push_ok=1
        elif grep -qE "DROP TABLE|DROP COLUMN|ALTER COLUMN|DELETE FROM|UPDATE " /tmp/pending.sql; then
          blog "FAILED: destructive diff matched $(grep -oE 'DROP TABLE|DROP COLUMN|ALTER COLUMN|DELETE FROM|UPDATE ' /tmp/pending.sql | head -1) → content: $(grep -vE '^\s*--|^\s*$' /tmp/pending.sql | head -c 320)"
          echo "── db push fallback: the diff has DESTRUCTIVE ops — ABORTING (data protection)."
          head -20 /tmp/pending.sql
          exit 1
        else
          echo "── db push fallback: applying additive DDL directly ($(grep -c "CREATE TABLE\|ALTER TABLE" /tmp/pending.sql || true) statements)"
          if DATABASE_URL="$PUSH_URL" timeout 300 npx prisma db execute --url "$PUSH_URL" --file /tmp/pending.sql; then
            echo "── db push fallback: additive DDL applied ✓"
            blog "step2-fallback: additive DDL applied ✓"
            push_ok=1
          else
            blog "FAILED: push fallback db execute — $(tail -2 /tmp/exec-err.txt 2>/dev/null | tr '\n' ' ' | head -c 300)"
          fi
        fi
      fi
    fi
    if [ "$push_ok" = "1" ]; then
      echo "── db push: schema in sync ✓"

      echo "── Backfill: مراحل/صفوف السنترات الموجودة (idempotent + checksum طلاب — brief A1/A2)"
      # آمن بطبيعته: dry-run افتراضي، --confirm فقط، و checksum الطلاب بيكسر السكريبت لو اتغير.
      # فشله مش حاجز للنشر — هيعاد تلقائيًا في النشر الجاي.
      DATABASE_URL="$PUSH_URL" timeout 120 npx tsx scripts/backfill-stages-grades.mts --confirm \
        || echo "   backfill: فشل — غير حاجز للنشر (هيعاد في النشر الجاي)"

      echo "── Seed: تيتشرز سنتر (قرار المالك «اعمل run للحاجة» — idempotent + صفر بيانات وهمية)"
      # بذر السنتر + السلّم + المواد بس (--skip-manager = صفر كلمات سر في اللوج).
      # حساب المدير بيتعمل من حساب أدمن المنصة في التطبيق أو تشغيل يدوي بـ--password.
      # فشله مش حاجز للنشر — بيتكرر تلقائيًا مع كل نشر (upsert بالـslug).
      DATABASE_URL="$PUSH_URL" timeout 120 npx tsx scripts/seed-teachers-center.ts --confirm --skip-manager \
        || echo "   seed: فشل — غير حاجز للنشر (هيعاد في النشر الجاي)"

      echo "── Backfill: ربط النموذج المترابط (Batch 2 — إضافة فقط + checksum أكواد الطلاب)"
      # stageId + startMin/endMin + القاعات + StudentGroup.centerId + StudentSubject.
      # checksum كود الطالب/QR بيكسر السكريبت لو اتغيّر — فشله مش حاجز للنشر.
      DATABASE_URL="$PUSH_URL" timeout 180 npx tsx scripts/backfill-academic-links.mts --confirm \
        || echo "   backfill-links: فشل — غير حاجز للنشر (هيعاد في النشر الجاي)"

      echo "── Seed: سنتر إكسبريس + المنهج المصري الكاني (Batch 2 §3 — idempotent)"
      # سنتر + 3 مراحل + 12 صف + الشعب + 37 مادة + مصفوفة — بدون طلاب/مجموعات.
      # --skip-manager: حساب المدير بيتعمل من أدمن المنصة (رقم الموبايل مش في البيئة)
      # أو يدوي بـEXPRESS_MANAGER_PHONE. فشله مش حاجز للنشر — بيتكرر مع كل نشر.
      DATABASE_URL="$PUSH_URL" timeout 180 npx tsx scripts/seed-center-express.ts --confirm --skip-manager \
        || echo "   seed-express: فشل — غير حاجز للنشر (هيعاد في النشر الجاي)"
    else
      blog "FAILED: db push after 3 attempts + fallback — deploying ABORTED"
      echo "── db push: FAILED after 3 attempts — ABORTING the deploy (exit 1)."
      echo "   ليه؟ كود جديد على سكيما قديمة = انفصام (حصل فعلًا: Expense.createdByName"
      echo "   مش موجودة → كل شاشات الحسابات/المصروفات 500). النشر القديم بيفضل شغال"
      echo "   ومتسق مع السكيما بدل ما ينكسر."
      echo "   الحل: مزامنة يدوية عبر SESSION pooler — docs/PRODUCTION-DB.md — وبعدها"
      echo "   أعد النشر."
      exit 1
    fi
    ;;
  *)
    echo "── Prisma: default (sqlite) generate"
    npx prisma generate
    ;;
esac

echo "── White-label brand assets (single-tenant copies only)"
node scripts/white-label-build.mjs || echo "   white-label step failed — continuing with default brand"

echo "── Function storage: تقليم الملفات الميتة قبل البناء (prisma wasm/edge + sharp منصات ميتة)"
sh scripts/prune-function-storage.sh || echo "   prune step failed — continuing (nft fallback)"

echo "── Function bundle slimming: مجلدات غير مطلوبة وقت التشغيل بره تتبع nft (حد الـfunction 250MB)"
# ⚠️ Turbopack بيتجاهل outputFileTracingExcludes (موثق فوق) — فالحسم الحقيقي: حذف فيزيائي
# قبل next build. الكونتينر بيت discarded بعد البناء فمفيش أثر على أي بيئة تانية.
# الحذف هنا فقط للأبناء الثقيلين — ممنوع لمس scripts/ نفسه (السكريبت ده شغال من جواه):
#   • qae/ نتايج اختبار الضغط (~71MB) · scratch/ + backups/ + db/ (ديف — الإنتاج postgres)
#   • scripts/showcase(+build)/ نتايج مهارات التصميم (~48MB) + وسائط التدقيق pdf/png/jpg
#   • scripts/mobile_audit — تقارير تدقيق موبايل تاريخية
rm -rf qae scratch backups db scripts/showcase scripts/showcase_build scripts/mobile_audit 2>/dev/null || true
rm -f scripts/*.pdf scripts/*.png scripts/*.jpg scripts/*.jpeg scripts/*.webp 2>/dev/null || true

echo "── Next.js build"
blog "step3: next build start"
# Turbopack persistent cache خدعتنا مرة: البناء طلع CSS قديم من كاش Vercel البعيد
# مع أسماء chunk جديدة — فالنشر شكلته صح ومحتواه قديم. البناء النضيف دايمًا أضمن.
rm -rf .next
NODE_OPTIONS=--max-old-space-size=3072 npx next build 2>/tmp/next-err.txt || { blog "FAILED: next build — $(tail -4 /tmp/next-err.txt 2>/dev/null | tr '\n' ' ' | head -c 380)"; exit 1; }
blog "step3: next build ✓"
