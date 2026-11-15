# CI Workflow — تفعيل بضغطة واحدة
#
# ⚠️ ملف الـ workflow مش بيتدفع أوتوماتيك من بيئة الوكيل (GitHub بيرفض توكن
# الـ push من غير workflow scope). المحتوى الجاهز تحت — الخطوات:
#
# 1) GitHub → repo J0e0000/Alnokhba-Centers → Add file → Create new file
# 2) الاسم: .github/workflows/ci.yml
# 3) الصق المحتوى اللي تحت بالكامل → Commit
#
# أول push بعدها هيشغّل الـ CI على PRs و main تلقائيًا.
# (الملف موجود محليًا في .github/workflows/ci.yml — بيشتغل أول ما توكن
#  البيئة يحصل على workflow scope أو حد يدفع من جهازه)

```yaml
name: CI

# فحوصات كل PR + كل push على main — البوابة قبل أي نشر.
# النشر نفسه بيحصل تلقائيًا على Vercel من git push على main (Git integration)
# — الدور هنا: يمنع اندماج كود مكسور، مش يشغّل النشر بنفسه.

on:
  pull_request:
  push:
    branches: [main]

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

jobs:
  checks:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      DATABASE_URL: file:/tmp/ci-check.db
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - name: Install
        run: npm ci

      # ─── فحص أمني استشاري: ثغرات عالية وما فوق في الحزم — تنبيه بس، مش حاجز دمج ───
      - name: Security audit (npm audit — تنبيهات مش حاجز دمج)
        run: npm audit --audit-level=high
        continue-on-error: true

      - name: Prisma generate (SQLite dev client)
        run: npx prisma generate

      - name: Lint (src)
        run: npx eslint src --quiet

      - name: Typecheck (tsconfig.ci.json — كود التطبيق فقط)
        run: npx tsc --noEmit -p tsconfig.ci.json

      - name: Production build
        run: |
          rm -rf .next
          npx next build

      # ─── اختبارات تكامل حقيقية (سيرفر standalone + قاعدة SQLite مؤقتة) ───
      - name: Integration — tenant isolation (عزل المستأجرين)
        run: npx tsx scripts/spec-tests/tenant-isolation.mts

      - name: Integration — hardening-final (أمان عام)
        run: npx tsx scripts/spec-tests/hardening-final.mts

      - name: Integration — attendance flow
        run: npx tsx scripts/spec-tests/attendance-flow.mts

      - name: Upload build diagnostics on failure
        if: failure()
        uses: actions/upload-artifact@v4
        with:
          name: ci-failure-logs
          path: |
            dev.log
            server.log
          if-no-files-found: ignore
          retention-days: 7
```
