# Hallmark على AlNokhba — سجل التطبيق والقرارات

> **المصدر:** [nutlope/hallmark](https://github.com/nutlope/hallmark) — «Anti-AI-slop design skill» من Together AI.
> النسخة المُصدَّرة: **v2.0.0** في `.claude/skills/hallmark/` (بدون صور الثيمات — النسخة الكاملة مع الصور في `.ref-hallmark/` المحلي).
> **التطبيق:** 2026-10-29 — جولة polish كاملة على الثيم الوحيد (Orbit).

## كيف تشغّلها في جلسة جديدة

```bash
# فحص ساكن على كود الواجهة (static tier — يقرأ tsx/css/Tailwind)
node .ref-hallmark/skills/hallmark/scripts/sloplint.mjs src --genre atmospheric --scope app

# فحص بالرندر (render tier — متصفح حقيقي، screenshots + contrast)
# محتاج: CHROME_PATH + puppeteer-core (مثبّت داخل .ref-hallmark/node_modules)
CHROME_PATH=/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome \
HALLMARK_PUPPETEER=/home/z/my-project/.ref-hallmark/node_modules \
node .ref-hallmark/skills/hallmark/scripts/sloplint.mjs src/app/page.tsx --genre atmospheric --scope app \
  --url http://localhost:3000/
```

- **Genre:** `atmospheric` (Orbit = فضاء داكن + نيون).
- **Scope:** `app` (المنتج كله شاشات تطبيق — بوابات layout الهبوط تُحكم بالعين).
- الحكم على البوابات اليدوية (J/R/J) يتم بمراجعة الـ screenshots — شوف `references/gates.md`.

## نتيجة جولة 2026-10-29

| المرحلة | Floor FAIL | Reflex | ملاحظات |
|---|---|---|---|
| قبل | **1021** | 37 | 645 منها في globals.css (ألوان خارج التوكنز) |
| بعد | **0** | 0 (28b ممنوع وموقّع بالتوقيع) | 52 WARN محكومة وموثقة، 18 NOTE |

### أهم ما اتصلّح (أكثر الـ «tells» اللي كانت باينة)

1. **توكنز فعلية** — كل حرفي لون (`#25D366` واتساب، إلخ) بقى توكن باسم دلالي في `:root`/نطاقات الثيم. 388 لون فريد → عائلة توكنز، وكل الـ rgba بقت `color-mix(in srgb, var(--tok) N%, transparent)`.
2. **نطاقات الثيم بالاتفاقية المعتمدة** — `body[data-skin="orbit"]` → `html[data-theme="orbit"]`، و`.dark` → `[data-mode="dark"]`، و`.light-locked` → `[data-scheme="light"]`، و`.nkx` → `[data-scheme="nkx"]`. ده اللي خلّى الـ linter يعترف ببلوكات التوكنز (وحدّث layout.tsx/skin.ts/TSX معاه).
3. **بوابة 2a (Floor)** — كل تدرج cyan-on-dark / purple-to-blue اتشال: زر البراند `.nk-btn-brand` بقا صلب، وسلم `--grad-a/--grad-b` من عائلة زرقاء واحدة (حسب hues محسوبة OKLCH)، والبلومان الاتنين على الجسم بنفس العائلة (استثناء atmospheric)، والشرائط الزخرفية صلبة.
4. **كارت جوه كارت (91)** — الأزرار الثانوية بقت `bg-background` بدل `bg-card` (زر هادي)، والصناديق المتداخلة اتحولت آبار tinted من غير حدود.
5. **رموز الحالة (25)** — كل الإيموجي الأيقونات (📢 🔔 ⚠️ 🔒 👋 🎉…) بقت Lucide أو اتشالت لو زينة في عناوين.
6. **الترقيم العربي (99)** — الشرطات «—» كلها بقت «،» أو «:» أو أقواس، ونقاط الوسط «·» في سطور الميتا بقت فواصل عربية «،».
7. **transition-all (24)** — `transition` بخصائص محددة، وأشرطة التقدم من `width` إلى `transform: scaleX` مع origin يمين (RTL)، وحركة خط المسح من `top` إلى `translate` مع `container-type: size`.
8. **الليبلات المتتبعة (67)** — شادcn shortcuts واللابلز: بدون letter-spacing/uppercase، بحجم مقروء.
9. **كونتراست (40)** — كارت «الحل» رجع أزرق كهربائي بنص أبيض 6.4:1، توكنز البراند جوه البوابات المقفولة اتحولت نيون مقروء، إيدges الحقول ≥3:1، وحلقة التركيز `:focus-visible` عامة وواضحة.
10. **حروف إخراجية** — `text-wrap: balance` للعناوين، `tabular-nums` للأرقام، `overflow-x: clip` على html/body، `caret/scrollbar` من التوكنز.

### التوقيع (Stamp) والقرارات الموقّعة

التوقيع الحي في أول `src/app/globals.css` — فيه critique محاور P/H/E/S/R/V، وتصريح `surface: absolute`، والاستثناءات:

- **waive 7b** — الورق الأبيض النقي مقصود في النطاقات المقفولة (مستندات شبه مطبوعة)، و40/41 عدّوا.
- **waive 29** — بلومان radial ثابتين بنفس عائلة السيان على كانفس أتموسفيريك، مش متحركين.
- **waive 28b** — فيديو الكاميرا بث حي (مفيش poster على بث حي).
- **dismissed 74** — باليت الحالة الدلالية (rose/emerald/amber/sky) موجودة قبل التدخل ومستخدمة للمعنى.
- **dismissed 11** — رفعة التحويم هي إشارة التحويم الوحيدة في النظام.

### ملاحظات صادقة (مش كل حاجة اتصلحت)

- **52 WARN** فاضلة محكومة بالعين (أغلبها «contrast drops over gradient» في مواضع بلومات خافتة واللوجو فوق التوهج، ولفّ footer links عند 375px) — غير حاجبة، وموثقة هنا.
- **18 NOTE** مسافات خارج سلّم 4px (24b) — مقبولة كـ optical nudges في عمق polish.
- **الرندر تاير** اتعمل على `/` و`/login` و`404` فقط (الباقي محمي بتسجيل دخول)؛ الشاشات المحمية اتراجعت بصريًا يدويًا (ديسك توب + 390px).
- **dead CSS** اتشال: عايلات `.nkops` و`.nk-subject` و`.nk-next-badge` (مفيش أي component بيستخدمها).
- `ThemeToggle` (مبدّل فاتح/داكن) اتشال من shared.tsx — قرار Orbit-only خلّاه ميت.
- السكوب: **polish** — التخطيط والمحتوى والوظايف زي ما هي؛ أي إعادة ترتيب أعمق محتاجة موافقة.

## قواعد سريعة للكود الجديد (الحد الأدنى)

1. كل لون/خط عبر توكن معلن — ممنوع hex/rgb خارج بلوك التوكنز.
2. ممنوع `transition: all` — خصائص محددة؛ `transform` و`opacity` بس للحركة.
3. ممنوع إيموجي كأيقونة — Lucide حصرًا.
4. ممنوع « — » أو « · » في النص الظاهر — «،» أو «:» أو أقواس.
5. ممنوع تدرج بنفسجي→أزرق أو سيان-على-داكن — صلب أو سلم من عائلة واحدة (استنى hue ≤ 40°).
6. ممنوع كارت جوه كارت — أزرار `bg-background`، آبار `bg-muted/40` من غير حدود.
7. كل عنصر تفاعلي له `:focus-visible` فوري، وكل حركة لها `prefers-reduced-motion`.
8. اللابلز بدون uppercase/letter-spacing — الخط الأساسي بحجم أصغر درجة.
