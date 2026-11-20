# SEO — AlNokhba Management

> آخر تحديث: 2026-11-20 · المصدر: جولة SEO infrastructure كاملة (فحص حي + بناء مركز التحكم + اختبارات).
> القاعدة المركزية: **`src/lib/seo.ts` هو سجل الحقيقة الوحيد** — الاسم والدومين وصفحات العام والخاص
> والـJSON-LD كلها بتتولد منه. أي تغيير SEO يبدأ من الملف ده، مش بتوزيع نصوص على الصفحات.

## 1) التصنيف: عام مقابل خاص

**قابل للفهرسة (PUBLIC_PATHS في seo.ts):**
| المسار | الوصف |
|---|---|
| `/` | صفحة هبوط المنصة (metadata كاملة + 4 بلوكات JSON-LD: Organization / WebSite / SoftwareApplication / FAQPage) |

وعلى **دومين سنتر موثّق**: `/` بتتحول (rewrite في middleware) لموقع السنتر `/center-home` — metadata
خاصة بالسنتر + canonical على دومينه + JSON-LD محلي (فروع/تليفونات) — فهرسة مستقلة لكل سنتر.

**خاص — noindex + Disallow (PRIVATE_PATHS في seo.ts):**
`/login` · `/app` (الداشبورد) · `/portal` · `/teacher` · `/academia` · `/staff-screen` · `/seo` (مركز التحكم) ·
`/prototypes` · `/zaki-preview` · `/ux-lab` · `/s/` `/a/` `/c/` (روابط توكنات مؤقتة) · `/api/` كله.
- `/enroll`: noindex by-design (فورم تسجيل على دومين السنتر فقط — 404 على المنصة أو لو الميزة مقفولة).
- `/blocked-host`: بترفع 404 حقيقية + `x-robots-tag: noindex` من middleware.
- **robots.txt مش حماية** — الحماية الفعلية: مصادقة + `requireCenterUser/requireAdmin` على كل راوت.

## 2) البنية

| القطعة | الملف | ملاحظات |
|---|---|---|
| سجل الحقيقة | `src/lib/seo.ts` | SITE_NAME/SITE_URL/PUBLIC_PATHS/PRIVATE_PATHS + `pageMetadata()` + `privateLayoutMetadata()` + منشئات JSON-LD + `FAQ_ITEMS` |
| robots.txt | `src/app/robots.ts` | ديناميكي حسب الهوست + قواعد بوتات AI (الهبوط بس) + سكرابرز عدوانية ممنوعة كليًا |
| sitemap.xml | `src/app/sitemap.ts` | ديناميكي حسب الهوست — من `PUBLIC_PATHS` فقط |
| llms.txt | `src/app/llms.txt/route.ts` | **ديناميكي** من `seo.ts` (كانت نسخة ثابتة بدومين قديم بيرجع 404 — اتصلحت) |
| metadata الصفحات | `pageMetadata()` لكل صفحة عامة | title/description/canonical/OG/Twitter + noindex للصفحات الخاصة |
| FAQ | `FAQ_ITEMS` في seo.ts → قسم في `landing.tsx` + `faqJsonLd()` | **مصدر واحد للنص الظاهر وللـJSON-LD** — ممنوع سؤال مش ظاهر فعلًا |
| مركز التحكم | `/seo` + `/api/seo` + `src/lib/seo-audit.ts` | أدمن المنصة فقط — تفاصيل تحت |

## 3) مركز تحكم SEO

- **الوصول**: `/seo` — server-side حجب (`role === "ADMIN"` وإلا 404) + `/api/seo` بـ`requireAdmin()`
  + noindex + Disallow. بيتفتح من ناف بورتال الأدمن (تبويب «مركز SEO» في `shell.tsx`).
- **الفحص حي مش افتراضي**: المحرك بيجيب فعليًا من نفس الهوست: الصفحات العامة، sitemap، robots،
  llms، الصفحات الخاصة (فهرسية؟)، `/api/students` بدون جلسة (حراسة)، og.jpg (وجود/حجم) —
  ويحلل HTML بـregex (title/description/canonical/robots/OG/H1 وتسلسل العناوين/alt وأبعاد الصور/JSON-LD
  صالح/لينكات داخلية حية/حجم HTML/TTFB). **صفر تبعيات جديدة** — قرار: الحجم ومبدأ «المكتبة قبل الكود المكتوب» هنا مش مستفادة.
- **الدرجة**: 100 − (حرجة 25 / عالية 10 / متوسطة 5 / منخفضة 1)، والاقتراحات المرفوضة بتخرج من الحسبة.
- **القرارات**: كل فحص بيتسجل في `AuditLog` (append-only) بـ`action=SEO_AUDIT`، وكل موافقة/رفض
  اقتراح بـ`SEO_FIX_APPROVED/REJECTED` مع اسم المسؤول والسبب — تاريخ الفحوصات ظاهر في الواجهة.
- **سياسة الأتمتة (قرار أمني)**: المركز **عمره ما بيعدّل** توجيهات فهرسة أو redirects أو محتوى منشور
  تلقائيًا. توجيهات الفهرسة ملك الكود (`seo.ts`) — التعديل بالمراجعة والنشر. الـissues اللي مصدرها
  الملفات الديناميكية متوسم `self-healing` (بتتصلح بمجرد نشر تعديل seo.ts) والباقي `manual` بخطوات واضحة.
- **التحقق المزدوج في الاختبار**: `scripts/spec-tests/seo-public.mts` قسم F بيجري فحص حي كامل
  على سيرفر معزول وبيتأكد من بنية التقرير والدرجة وتسجيل القرارات.

## 4) قرارات موثقة (2026-11-20)

1. **حذف `public/robots.txt` الثابت**: كان ميت — الإنتاج بياخد `robots.ts` الديناميكي (تم التحقق حيًا)،
   وتركه = نسخة قديمة مضللة بعدم تغطية `/staff-screen` و`/ux-lab` و`/seo`.
2. **llms.txt بقت route ديناميكي**: النسخة الثابتة كانت بتوجّه لـ`https://alnokhba-centers.vercel.app` اللي بيرجع **404 فعليًا** — الان الحقيقة بتتولد من `SITE_URL` تلقائيًا.
3. **FAQPage أُضيف لأن محتواه موجود فعلًا**: قسم «أسئلة شائعة» حقيقي في صفحة الهبوط (نص صادق من
   مميزات المنتج الموثقة — بدون أسعار أو أرقام عملاء أو تقييمات). مفيش BreadcrumbList (صفحة واحدة
   بلا هرمية) ومفيش SearchAction (مفيش بحث عام) — الـschema المفبرك ممنوع.
4. **مفيش أي تعديل على `src/middleware.ts`**: حاجز الهوست وCSRF زي ما هما — `llms.txt` على هوست
   مجهول بترجع 404 عن قصد (الملف معلومات المنصة مش للهوستات الغريبة).
5. **`typescript.ignoreBuildErrors` موجود في الإعداد**: التحقق النحوي بيتعمل بـ`tsc` مستقل عند التسليم
   (شوف §7) — القرار ده قرار مسبق مش من جولة SEO، ومتساب زي ما هو.
6. **PUBLIC_PATHS يفضل حافظ صفحة واحدة إلا لو صفحة عامة حقيقية اتضافت** — ممنوع اختراع صفحات
   للكلمات المفتاحية (سجل الحقيقة بيرفض صفحات بدون محتوى حقيقي).

## 5) Google Search Console — خطوات يدوية (بدون API)

1. **التحقق**: أسهل طريق = ضيف متغير `GOOGLE_SITE_VERIFICATION` في Vercel (قيمة `google-site-verification=...`
   من wizard التحقق) — الـroot layout بيحطها أوتوماتيك في الـmetadata. بدائل: DNS TXT أو ملف HTML.
2. **السitemap**: بعد التحقق → Sitemaps → أضف `https://<ال دومين الرسمي>/sitemap.xml`. لو هتضيف
   دومين رسمي مخصص، حدّث `NEXT_PUBLIC_SITE_URL` أولًا (بيغيّر canonical + sitemap + llms مرة واحدة).
3. **URL Inspection**: افحص `/` → Request indexing.
4. **المراقبة**: Overview → Core Web Vitals (CrUX)، وPerformance → Coverage للتأكد إن مفيش صفحات
   خاصة اتزحفت. Pages → «Duplicate without canonical» أو «noindex» banners لازم تبقى صفر على العامة.
5. **ملحوظة**: مفيش أي توكنات مخترعة في الكود — التحقق كله يدوي بحساب المالك.

## 6) الأداء

الموجود: خطوط self-hosted بـunicode-range (بتنزل الأوزان المستخدمة بس) · كاش immutable للخطوط
والصور · standalone output · CSP صارم · مفيش خطوط خارجية (پولش). landing الـHTML كامل SSR —
المحتوى مفهوم من غير JS.

**القياس الفعلي**: TTFB وحجم HTML وعدد السكريبتات بيطلعوا في كل فحص بمركز التحكم (حقل stats).
CWV الحقيقية (LCP/INP/CLS) بتتقاس بموقع حقيقي — بطريرقتين:
1. **أوتوماتيكي**: `PSI_API_KEY=<مفتاح مجاني> node scripts/psi-measure.mts [url]` — بيدي أقسام
   Lighthouse كاملة + LCP/CLS/TBT + بيانات CrUX الميدانية لو متوفرة. المفتاح مجاني دقيقتين من
   Google Cloud (Enable «PageSpeed Insights API» → API key). بدون مفتاح الـAPI بيشتغل بحصة
   يومية مشتركة صغيرة بتخلص بسرعة (حصل فعلًا 2026-11-20 → رسالة quota واضحة).
2. **يدوي**: pagespeed.web.dev — الصق رابط الإنتاج، Mobile وDesktop، من غير أي حساب.
Lighthouse CI في الـpipeline ممكن برضه (الأداة مش متثبتة في بيئة التطوير — ممنوع تثبيت بدون
تبرير، والمقياس على بيئة محلية مش بيمثل الإنتاج). المستهدفات: LCP ≤ 2.5s · INP < 200ms · CLS < 0.1.

**قياسات حية موثقة 2026-11-20** (من الإنتاج، 3 رنات): TTFB 87–110ms · static prerender + CDN HIT ·
HTML 121KB · stylesheet واحد · og.jpg 38.8KB · JS للـlanding ≈721KB خام على 12 ملف (أكبر فرصة
تحسين مستقبلية — needs جولة منفصلة بعناية عشان الهوية البصرية).

## 7) الاختبارات

- `npx tsx scripts/spec-tests/seo-public.mts` — 40+ فحص: صفحة عامة 200 بميتاداتا كاملة، JSON-LD
  صالح ومطابق للظاهر، robots/sitemap/llms (بـregression للدومين الميت)، فهرسية الخاصة، حراسة
  `/api/seo`، فحص حي هيكّلي من المركز، تسجيل القرارات.
- السكويتات الموجودة من غير لمس (السيرفر والداتا ما اتأثروش): `instant-pay-flow.mts` ·
  `tenant-isolation.mts` · `grade-match-attendance.mts` — بالترتيب على نفس `.next`.
- فحص النحوي: `npx tsc --noEmit` (راجع القرار 5 فوق).

## 8) Checklist النشر

- [ ] `npm run build` نضيف
- [ ] `npx tsc --noEmit` نضيف على الملفات الملموسة
- [ ] سكويتات spec-tests بالترتيب وعدّت
- [ ] بعد النشر حي: `/robots.txt` فيها `Disallow: /seo` + `Sitemap:` صحيح
- [ ] `/sitemap.xml` = الصفحات العامة فقط · `/llms.txt` على دومين الكانوني
- [ ] `/` فيها أسئلة شائعة + 4 بلوكات JSON-LD
- [ ] `/seo` بدون جلسة = 404، ومن ناف الأدمن بيتفتح
- [ ] لو دومين رسمي جديد: `NEXT_PUBLIC_SITE_URL` + خطوة GSC §5
