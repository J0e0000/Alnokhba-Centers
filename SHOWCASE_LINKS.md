# AlNokhba System Showcase — روابط التحميل الدائمة (persist across sessions)

> آخر تحديث: 2026-11-02 — اترفعت نسخ جديدة مضمونة (القديمة من 2026-11-01 ممكن تكون متاحة بس مش مضمونة).

## 🔗 اللينكات الحالية (الأحدث — مرفوعة 2026-11-02)
| الملف | اللينك |
|---|---|
| **ZIP كامل** (PDF + MP4 + Storyboard + HTML) | https://gofile.io/d/Eiz3jTPE |
| PDF (AlNokhba System Showcase — 27 صفحة) | https://gofile.io/d/BacprK3b |
| MP4 (فيديو 66 ثانية) | https://gofile.io/d/4EuFObpg |

## 🔗 لينكات قديمة (2026-11-01 — نفس المحتوى، لو شغالة استخدمها)
- ZIP:  https://gofile.io/d/LMu56zxi
- PDF:  https://gofile.io/d/DtkFSF7v
- MP4:  https://gofile.io/d/vtH2J02N

## 🔑 حساب gofile الخاص بالرفع الحالي (guest)
- token: `KEm2FV6fg4LvToXFiDE7LChT3P2MtgIk`
- account id: `f071fd79-1009-44c5-811a-ff01456ad9c4`
- (الحساب القديم `v41ORBFlV0dhrweXGVJQ5CjbpMYRKQP1` بقى غير صالح)

## 📂 النسخ المحلية الاحتياطية (دائمة داخل المشروع)
`/home/z/my-project/download/Alnokhba_System_Showcase_Package/`
- `AlNokhba_System_Showcase_Package.zip` (13.4MB)
- `AlNokhba_System_Showcase.pdf` (2.0MB)
- `AlNokhba_System_Showcase.mp4` (11.5MB)
- `AlNokhba_Storyboard_Voiceover.pdf` (0.2MB)
- `HTML_Source/` (showcase + storyboard HTML)

مصادر إعادة البناء: `/home/z/my-project/scripts/showcase/` (build_video.sh, render_frames.js, vo/, assets/)

## ⚙️ طريقة إعادة الرفع لو اللينكات ماتت (gofile)
1. `curl -s -X POST https://api.gofile.io/accounts` → خد `data.token` جديد
2. `curl -s https://api.gofile.io/servers` → خد سيرفر
3. `curl -X POST https://{server}.gofile.io/contents/uploadfile -F "token={TOKEN}" -F "file=@{PATH}"`
4. الرد فيه `data.downloadPage` → حدّث الجدول فوق
- ملاحظة: API الفحص/التحميل بيرجع `error-notPremium` للحسابات المجانية (مش معناه إن اللينك ميت) — صفحة `/d/{code}` بتنزل عادي من المتصفح.
- ملاحظة: ملفات حساب guest بتتحذف بعد ~10 أيام بدون تحميل — لكن النسخ المحلية موجودة فإعادة الرفع بتاخد دقيقة.

## 📄 تقرير الإرسال الجماعي على واتساب (2026-11-02)
- PDF: https://gofile.io/d/TKz3odrJ
- المحلي: `download/WhatsApp_Bulk_Messaging_Report/` (PDF + HTML source)
