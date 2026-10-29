# التشغيل والنشر — CI/CD، الترحيلات، النسخ الاحتياطي، الـ Rollback

> يكمّل: `docs/PRODUCTION-DB.md` (اتصال Supabase) و`docs/BACKUP-DR.md` (النسخ والاستعادة).

## 1) خط الأنابيب (GitHub → Vercel)

- **`.github/workflows/ci.yml`** — بيشتغل على كل PR وكل push على `main`:
  1. `npm ci` → `prisma generate`
  2. `eslint src --quiet`
  3. `tsc --noEmit -p tsconfig.ci.json` (كود التطبيق فقط — scripts/ مستثناة بقصد)
  4. `next build` (production)
  5. اختبارات تكامل حقيقية (سيرفر standalone + SQLite مؤقتة):
     `tenant-isolation` (31 فحص عزل) · `hardening-final` (48) · `attendance-flow` (56)
- **النشر**: Vercel Git integration — push على `main` = deploy تلقائي (~60ث).
  الـ CI بوابة منع للكود المكسور، مش منفّذ النشر (مفيش أسرار Vercel في GitHub أصلًا).
- **المراجعة**: AI-generated changes بتتراجع عبر PR قبل الدمج في `main` —
  الـ push المباشر على main للطوارئ فقط مع مراجعة لاحقة إلزامية.

## 2) سياسة الترحيلات (Prisma)

- **مفيش `prisma/migrations/`** — الأسلوب المعتمد: `prisma db push` **إضافي فقط**:
  `scripts/vercel-build.sh` بيعمل push على الإنتاج (3 محاولات × 180ث) قبل الإقلاع.
- القاعدة الحاكمة: أي تغيير schema لازم يكون **additive** (عمود/جدول جديد nullable
  أو بـ default) — ممنوع حذف أعمدة/جداول أو تغيير أنواع كسرية بدون إجراء موثق.
- حذف حقيقي (cleanup قديم) = خطوة منفصلة موثقة **بعد** نسخة احتياطية وفترة كشف مشاكل.

## 3) قبل كل نشر مؤثر (schema أو منطق مالي)

```bash
npm run backup:pg          # نسخة كاملة (scripts/backup/postgres-backup.mts)
npm run backup:selftest    # صحة أدوات النسخ/الاستعادة نفسها
```
النسخ البيومي غير مؤتمت عن قصد — راجع `docs/BACKUP-DR.md` للجدول والتخزين.

## 4) Rollback (بترتيب السرعة)

1. **كود فقط (schema ماتغيرش)**: Vercel Dashboard → Deployments → السابقة السليمة →
   **Instant Rollback** (ثواني — نفس الداتابيز).
2. **كود + schema إضافي**: نفس خطوة 1 — الأعمدة/الجداول الجديدة nullable بتفضل
   موجودة بلا ضرر (الإصدار القديم مش بيشوفها). مفيش rollback schema ضروري.
3. **تلف بيانات فعلي**: `npm run backup:restore-test` على نسخة معزولة أولًا →
   استعادة موجهة لجدول/نطاق محدد من نسخة الـ backup — **مش** استعادة عمياء كاملة.
4. بعد أي rollback: `git revert` للـ commit المسبب + push عشان الـ main يفضل هو المصدر.

## 5) Health & مراقبة

- `/api/health` للاختبارات، `/api/system/db-status` لوضع القاعدة (بيكشف وضع الديمو).
- سجلات Vercel (Functions → Logs) + `AuditLog` داخل التطبيق للعمليات الحساسة.
- cron يومي 05:00 UTC: `/api/alerts/cron` (تنبيهات ذكية) — auth بـ `CRON_SECRET`.

## 6) متغيرات البيئة المطلوبة (Vercel → Settings → Environment Variables)

| المتغير | إلزامي | الغرض |
|---|---|---|
| `DATABASE_URL` | ✅ | Supabase Postgres (transaction pooler :6543 — تفاصيل PRODUCTION-DB.md) |
| `CRON_SECRET` | ✅ | auth للـ cron |
| `NK_PLATFORM_VERCEL_HOST` | ➖ | دومين الإنتاج (افتراضي المعرّف في الكود) |
| `NK_PLATFORM_HOSTS` | ➖ | هوستات منصة إضافية |
| `NK_TENANT_DB_<SLUG>` | ➖ | قواعد سنترات مخصصة (docs/TENANCY.md §3) |
| `NK_ALLOW_ANY_HOST` | ❌ | محلي فقط — ممنوع في الإنتاج |

## 7) تشغيل سريع (من صفر)

```bash
npm ci                     # installs + prisma generate
npx prisma db push         # سكيما على قاعدة التطوير المحلية (SQLite)
npm run dev                # ديف على :3000
npm run build && npm start # تشغيل إنتاج محلي (standalone)
npx tsx scripts/spec-tests/tenant-isolation.mts   # بعد build — عزل المستأجرين
```

الإنتاج: اربط الريبو بمشروع Vercel → ظبط env vars أعلاه → كل push على main ينشر تلقائيًا.
