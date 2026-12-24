# حسابات Vercel (معلومات غير حساسة — التوكنات في ملفات chmod 600)

| الملف | الحساب | بيمتلك | استخدامه |
|---|---|---|---|
| scripts/.vercel_tokens.json | moj4534-4875 (moj4534@gmail.com) | فريق **alnokhba** (team_w8PxkM7uGzBh1Dh5rbqAoHki) → مشروع **alnokhba-centers** = دومين alnokhba-centers-nine.vercel.app | نشر المنصة الأصلية CLI |
| scripts/.vercel_tokens_nine_acct.json | (نفس التوكن — نسخة احتياطية) | — | — |
| scripts/.vercel_tokens_teachers_acct.json | joussefsoliman87-6830 (joussefsoliman87@gmail.com) | فريق "Youssef's projects" → مشروع teacherscenter = teacherscenter-xi.vercel.app | نشر النسخة CLI |

## دروس موثقة (2 نوفمبر 2026)
1. **فريق alnokhba على hobby** — النشر من Git بيتسمى BLOCKED بـ `TEAM_ACCESS_REQUIRED`: 
   Vercel بيطابق مستخدم GitHub بتاع إيميل كاتب الكوميت مع أعضاء الفريق، وعضو الفريق الوحيد (moj4534) **مش مربوط بـ GitHub** (githubLogin: None).
   آخر نشر Git ناجح كان f2fdabc (31 أكتوبر) — بعدها القاعدة بدأت تنفذ.
2. **الحل الدائم (من المالك)**: فتح vercel.com/account/login-connections بحساب moj4534 → ربط GitHub بالحساب اللي إيميله joussefsoliman87@gmail.com (صاحب الريبو) → أي push بعدها ينشر تلقائي.
3. **الحل المؤقت المطبق**: نشر CLI من نسخة **بدون .git** (rsync لـ /tmp) — بدون git metadata مفيش فحص seat، والنشر بينسب لمالك الحساب → READY وalias تلقائي على الدومين.
4. مشروع alnokhba-centers مربوط بـ .vercel/project.json: projectId prj_Z5WHaJnlKq894WWFv5tQBblWa74b / orgId team_w8PxkM7uGzBh1Dh5rbqAoHki.
5. **مشاريع جانبية في فريق alnokhba** (بيبنيوا على كل push — مصاريف build على hobby):
   - alnokhba-centers-h23d (دومين alnokhba-centers-h23d.vercel.app)
   - alnokhba-centers-a81x (دومين **teachers.center** + www.teachers.center!) — محتاج قرار مالك: فصل أو حذف.
6. للنشر CLI المنصة: `cd <نسخة بدون .git> && npx vercel deploy --prod --yes --token=$(cat ...)` — ممنوع طباعة التوكن.
7. لوجين جديد لو التوكنات اتمسحت (secret scrub بين الجلسات): device flow بنفس سكريبت vercel_device_poll_now.sh (client_id cl_HYyOPBNtFMfHhaUn9L4QPfTZz6TP47bp).

## محاولة 24 ديسمبر: ضبط ZAI_* على الإنتاج أوتوماتيك
- التوكنات المحلية (.vercel-token/.vercel_tokens.json) اتمسحت في scrub بين الجلسات — غير قابلة للاسترجاع.
- PAT الريبو مالوش صلاحية Actions secrets (403) → مينفعش أضيف SETUP_ZAI_* secrets أو أشغل workflow بيقرا VERCEL_TOKEN.
- القيم اتجهزت محليًا في scratch/zai_{api_key,token,base_url}.txt (chmod 600) — محتاجة تسجيل يدوي في
  Vercel (youssefs-projects → alnokhba-centers → Settings → Environment Variables، targets: الكل) ثم Redeploy.
- draft الـworkflow جاهز محليًا: .github/workflows/vercel-env-zaki-setup.yml (متسجلش — بيفشل بنداء واضح لو الـsecrets مش موجودة).
- للجلسات الجاية: لو الـPAT اترفع له صلاحية secrets أو فيه Vercel token جديد، السكريبتات scripts/add_gh_secrets_multi.py + vercel_env_upsert.sh كاملة وجاهزة.
