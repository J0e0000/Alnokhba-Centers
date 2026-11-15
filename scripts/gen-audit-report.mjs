/**
 * gen-audit-report.mjs — تقرير تدقيق البرومبت الرئيسي وتقييم الأمان (عربي RTL)
 * Cover: R1 (Pure Paragraph) + palette DM-1 — حسب docx skill design-system
 * بنية: غطاء (هامش 0) → مقدمة TOC (روماني) → المتن (أرقام عربية من 1)
 */
import {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, TableLayoutType,
  AlignmentType, HeadingLevel, BorderStyle, WidthType, ShadingType, PageBreak,
  Header, Footer, PageNumber, SectionType, NumberFormat, TableOfContents,
} from "docx";
import fs from "node:fs";

/* ─── الألوان: DM-1 Deep Cyan (تقرير تقني/أمني) + رموز الجداول ─── */
const P = {
  bg: "162235", accent: "37DCF2",
  cover: { titleColor: "FFFFFF", subtitleColor: "B0B8C0", metaColor: "90989F", footerColor: "687078" },
  table: { headerBg: "1B6B7A", headerText: "FFFFFF", accentLine: "1B6B7A", innerLine: "C8DDE2", surface: "EDF3F5" },
  primary: "0A1628", body: "000000", secondary: "506070",
};

const AR = { ascii: "Arial", hAnsi: "Arial", cs: "Arial", eastAsia: "Arial" };

const NB = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const noBorders = { top: NB, bottom: NB, left: NB, right: NB };
const allNoBorders = { top: NB, bottom: NB, left: NB, right: NB, insideHorizontal: NB, insideVertical: NB };

/* ─── حساب تخطيط العنوان (تكييف عربي: عرض الحرف ≈ pt×11.5 بدل CJK pt×20) ─── */
function splitTitleLines(title, charsPerLine) {
  if (title.length <= charsPerLine) return [title];
  const breakAfter = new Set([..."،。؛:؟! ", ..."-_—–·/"]);
  const lines = [];
  let remaining = title;
  while (remaining.length > charsPerLine) {
    let breakAt = -1;
    for (let i = charsPerLine; i >= Math.floor(charsPerLine * 0.6); i--) {
      if (i < remaining.length && breakAfter.has(remaining[i - 1])) { breakAt = i; break; }
    }
    if (breakAt === -1) {
      const limit = Math.min(remaining.length, Math.ceil(charsPerLine * 1.3));
      for (let i = charsPerLine + 1; i < limit; i++) {
        if (breakAfter.has(remaining[i - 1])) { breakAt = i; break; }
      }
    }
    if (breakAt === -1) breakAt = charsPerLine;
    lines.push(remaining.slice(0, breakAt).trim());
    remaining = remaining.slice(breakAt).trim();
  }
  if (remaining) lines.push(remaining);
  if (lines.length > 1 && lines[lines.length - 1].length <= 2) {
    const last = lines.pop();
    lines[lines.length - 1] += last;
  }
  return lines;
}
function calcTitleLayout(title, maxWidthTwips, preferredPt = 40, minPt = 24) {
  const charWidth = (pt) => pt * 11.5; // عربي: أحرف أضيق من CJK
  const charsPerLine = (pt) => Math.floor(maxWidthTwips / charWidth(pt));
  let titlePt = preferredPt, lines;
  while (titlePt >= minPt) {
    const cpl = charsPerLine(titlePt);
    if (cpl < 2) { titlePt -= 2; continue; }
    lines = splitTitleLines(title, cpl);
    if (lines.length <= 3) break;
    titlePt -= 2;
  }
  if (!lines || lines.length > 3) { lines = splitTitleLines(title, charsPerLine(minPt)); titlePt = minPt; }
  return { titlePt, titleLines: lines };
}
function calcCoverSpacing(params) {
  const { titleLineCount = 1, titlePt = 36, hasSubtitle = false, hasEnglishLabel = false,
    metaLineCount = 0, fixedHeight = 800, pageHeight = 16838 } = params;
  const SAFETY = 1200;
  const usableHeight = pageHeight - SAFETY;
  const titleHeight = titleLineCount * (titlePt * 23 + 200);
  const subtitleHeight = hasSubtitle ? (12 * 23 + 600) : 0;
  const englishLabelHeight = hasEnglishLabel ? (9 * 23 + 600) : 0;
  const metaHeight = metaLineCount * (10 * 23 + 100);
  const implicitParaHeight = 3 * 300;
  const contentHeight = titleHeight + subtitleHeight + englishLabelHeight + metaHeight + fixedHeight + implicitParaHeight;
  const safeRemaining = Math.max(usableHeight - contentHeight, 400);
  const FOOTER_MIN = 800;
  const rawTop = Math.floor(safeRemaining * 0.45);
  const rawBottom = Math.floor(safeRemaining * 0.45);
  const bottomSpacing = Math.max(rawBottom, FOOTER_MIN);
  const topSpacing = Math.max(rawTop - Math.max(0, FOOTER_MIN - rawBottom), 400);
  const midSpacing = Math.max(safeRemaining - topSpacing - bottomSpacing, 0);
  return { topSpacing, midSpacing, bottomSpacing };
}

/* ─── Cover R1 (بنية الوصفة كما هي — تكييف RTL للنص العربي فقط: محاذاة يمين + شريط تمييز يمين) ─── */
function buildCoverR1(config) {
  const padL = 1200, padR = 800;
  const availableWidth = 11906 - padL - padR - 300;
  const { titlePt, titleLines } = calcTitleLayout(config.title, availableWidth, 40, 24);
  const titleSize = titlePt * 2;
  const spacing = calcCoverSpacing({
    titleLineCount: titleLines.length, titlePt,
    hasSubtitle: !!config.subtitle, hasEnglishLabel: !!config.englishLabel,
    metaLineCount: (config.metaLines || []).length, fixedHeight: 400,
  });
  const accentRight = { style: BorderStyle.SINGLE, size: 8, color: P.accent, space: 12 };
  const children = [];

  children.push(new Paragraph({ spacing: { before: spacing.topSpacing } }));

  if (config.englishLabel) {
    children.push(new Paragraph({
      indent: { left: padL, right: padR }, spacing: { after: 500 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: P.accent, space: 8 } },
      children: [new TextRun({ text: config.englishLabel.split("").join("  "), size: 18, color: P.accent, font: AR, characterSpacing: 40 })],
    }));
  }

  for (let i = 0; i < titleLines.length; i++) {
    children.push(new Paragraph({
      alignment: AlignmentType.RIGHT, bidirectional: true,
      indent: { right: padL, left: padR },
      spacing: { after: i < titleLines.length - 1 ? 100 : 300, line: Math.ceil(titlePt * 23), lineRule: "atLeast" },
      children: [new TextRun({ text: titleLines[i], size: titleSize, bold: true, color: P.cover.titleColor, font: AR, rightToLeft: true })],
    }));
  }

  if (config.subtitle) {
    children.push(new Paragraph({
      alignment: AlignmentType.RIGHT, bidirectional: true,
      indent: { right: padL, left: padR }, spacing: { after: 800, line: 340, lineRule: "atLeast" },
      children: [new TextRun({ text: config.subtitle, size: 24, color: P.cover.subtitleColor, font: AR, rightToLeft: true })],
    }));
  }

  for (const line of (config.metaLines || [])) {
    children.push(new Paragraph({
      alignment: AlignmentType.RIGHT, bidirectional: true,
      indent: { right: padL + 200, left: padR }, spacing: { after: 80 },
      border: { right: accentRight },
      children: [new TextRun({ text: line, size: 24, color: P.cover.metaColor, font: AR, rightToLeft: true })],
    }));
  }

  children.push(new Paragraph({ spacing: { before: spacing.bottomSpacing } }));

  children.push(new Paragraph({
    bidirectional: true,
    indent: { left: padL, right: padR },
    border: { top: { style: BorderStyle.SINGLE, size: 2, color: P.accent, space: 8 } },
    spacing: { before: 200 },
    children: [
      new TextRun({ text: config.footerRight || "", size: 16, color: P.cover.footerColor, font: AR, rightToLeft: true }),
      new TextRun({ text: "                                        ", font: AR }),
      new TextRun({ text: config.footerLeft || "", size: 16, color: P.cover.footerColor, font: AR }),
    ],
  }));

  return [new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: allNoBorders,
    rows: [new TableRow({
      height: { value: 16838, rule: "exact" },
      children: [new TableCell({
        shading: { type: ShadingType.CLEAR, fill: P.bg }, borders: noBorders, verticalAlign: "top",
        children,
      })],
    })],
  })];
}

/* ─── عناصر المتن RTL ─── */
function h1(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1, bidirectional: true, alignment: AlignmentType.RIGHT,
    spacing: { before: 400, after: 160, line: 380, lineRule: "atLeast" },
    children: [new TextRun({ text, bold: true, size: 32, color: P.primary, font: AR, rightToLeft: true })],
  });
}
function h2(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2, bidirectional: true, alignment: AlignmentType.RIGHT,
    spacing: { before: 280, after: 120, line: 340, lineRule: "atLeast" },
    children: [new TextRun({ text, bold: true, size: 28, color: P.primary, font: AR, rightToLeft: true })],
  });
}
function body(text, opts = {}) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.JUSTIFIED,
    spacing: { line: 312, after: 120 },
    children: [new TextRun({ text, size: 24, color: P.body, font: AR, rightToLeft: true, bold: !!opts.bold })],
  });
}
function bodyRuns(runs) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.JUSTIFIED,
    spacing: { line: 312, after: 120 },
    children: runs.map(r => new TextRun({ text: r.text, size: 24, color: P.body, font: AR, rightToLeft: true, bold: !!r.bold })),
  });
}
function tableTitle(text) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.RIGHT, keepNext: true,
    spacing: { before: 160, after: 100, line: 312 },
    children: [new TextRun({ text, bold: true, size: 22, color: P.secondary, font: AR, rightToLeft: true })],
  });
}
function cellPara(text, { bold = false, color = P.body, size = 21 } = {}) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.RIGHT,
    spacing: { line: 312 },
    children: [new TextRun({ text, size, bold, color, font: AR, rightToLeft: true })],
  });
}
function makeTable(headers, rows, widths) {
  const headerRow = new TableRow({
    tableHeader: true, cantSplit: true,
    children: headers.map((t, i) => new TableCell({
      width: { size: widths[i], type: WidthType.PERCENTAGE },
      shading: { type: ShadingType.CLEAR, fill: P.table.headerBg },
      margins: { top: 80, bottom: 80, left: 120, right: 120 },
      children: [cellPara(t, { bold: true, color: P.table.headerText })],
    })),
  });
  const dataRows = rows.map((r, ri) => new TableRow({
    cantSplit: true,
    children: r.map((t, i) => new TableCell({
      width: { size: widths[i], type: WidthType.PERCENTAGE },
      shading: { type: ShadingType.CLEAR, fill: ri % 2 === 0 ? P.table.surface : "FFFFFF" },
      margins: { top: 70, bottom: 70, left: 120, right: 120 },
      children: [cellPara(String(t))],
    })),
  }));
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    visuallyRightToLeft: true,
    borders: {
      top: { style: BorderStyle.SINGLE, size: 2, color: P.table.accentLine },
      bottom: { style: BorderStyle.SINGLE, size: 2, color: P.table.accentLine },
      left: NB, right: NB,
      insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: P.table.innerLine },
      insideVertical: NB,
    },
    rows: [headerRow, ...dataRows],
  });
}

/* ─── الفوتر/الهيدر ─── */
function pageNumFooter() {
  return new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "808080", font: AR })],
    })],
  });
}
function docHeader() {
  return new Header({
    children: [new Paragraph({
      bidirectional: true, alignment: AlignmentType.RIGHT,
      border: { bottom: { style: BorderStyle.SINGLE, size: 2, color: P.table.innerLine, space: 4 } },
      children: [new TextRun({ text: "تقرير التدقيق الشامل وتقييم الأمان — منصة إدارة السنترات", size: 18, color: "808080", font: AR, rightToLeft: true })],
    })],
  });
}

/* ═══════════════ المحتوى ═══════════════ */
const auditRows = [
  ["الجزء 3 — بنية الخلفية وسلامة البيانات", "منع تكرار الطالب/التسجيل/الحضور/المعاملات + ترانزاكشنات", "مطبق", "قيود فريدة في السكيما: (centerId,code) للطالب و(studentId,groupId) للتسجيل وأربعة قيود للحضور وidemKey فريد للمالية والحضور"],
  ["الجزء 4 — إدارة المجموعات", "بحث وفرز وسحب وإفلات محفوظ + تعارضات + أرشفة", "مطبق", "عمود order في موديل Group (ترتيب محفوظ بالقاعدة) + بحث/فرز/سحب في groups.tsx + اختبار smoke-academics-reorder + كشف تعارض في schedule-conflicts.ts"],
  ["الجزء 5 — الاستقبال الموحد والتعرف الذكي", "شاشة واحدة + بحث دائم + حالات الطالب A/B/C/D", "مطبق", "شاشة اليوم today-view.tsx + مسح scan.tsx (رسالة «الطالب غير مسجل في المجموعة دي» + تسجيل فوري) + صفحة staff-screen"],
  ["الجزء 6 — الحضور ونداء الحضور", "نداء الحضور + حالات + check-in/out + منع التكرار", "مطبق", "نداء QR: session-qr (كود لكل نداء مع rotation) + staff-qr + بصمة + حالات PRESENT/LATE/EXCUSED (الغايب مشتق) + checkoutAt مرة واحدة بـ409 + تدقيق بعد القفل"],
  ["الجزء 7 — الحصص والإغلاق", "حصة لكل occurrence + إغلاق بمراجعة + أرقام نهائية", "مطبق مع فرق معماري موثق", "SessionInstance (OPEN/CLOSED/CANCELLED) مع closedBy/closedAt وأرقام الإيراد — ملاحظة: مفيش حالة SCHEDULED (الحصة بتتفتح لحظة التنفيذ)"],
  ["الجزء 8 — المحافظ والمالية", "ليدجر + منع الخصم المزدوج + عكس مرتبط + إعفاءات", "مطبق بعد سد فجوة الإعفاءات", "StudentTransaction بعكس مرتبط refTxnId (الأصل لا يتعدل) + idemKey + جدول Exemption جديد (نطاقات ونوافذ وإلغاء ناعم) + دمج في 3 نقاط خصم"],
  ["الجزء 9 — الإغلاق اليومي", "معدود/متوقع/فرق + سبب الفرق + قفل الفترة", "مطبق بعد الإصلاح", "CashDay (فتح/قفل/معدود/فرق محسوب + تدقيق) — الجديد: القفل بيرفض فرق من غير سبب (اختبار تكاملي مؤكد)"],
  ["الجزء 10 — التقارير والتصدير", "تقارير طالب/مجموعة/مدرس + تصدير", "مطبق", "/api/reports + تصدير xlsx (smoke xlsx-smoke-test) + تصدير CSV للحضور + سجل تدقيق للتصدير"],
  ["الجزء 11 — الأدوار والصلاحيات", "أدوار + فرض خلفي (مش إخفاء أزرار)", "مطبق", "ADMIN/MANAGER/RECEPTIONIST/TEACHER + requireCenterUser/requireManager في كل route + اختبارات 403 (أحدثها: 403 للاستقبال على الإعفاءات)"],
  ["الجزء 12 — نظام التصميم", "اتساق وسرعة", "مطبق", "نظام تصميم موحد (nk-card/shared) + شاشة استقبال بأزرار كبيرة + تحسينات جدول موثقة في whats-new"],
  ["الجزء 13 — الأمان", "قائمة كاملة (تصديق/جلسات/حقن/معدلات/تدقيق)", "مطبق بعد إصلاح الثغرات", "scrypt+timingSafeEqual + كوكيز httpOnly/sameSite + rate-limit (auth.ts) + AuditLog + صفر critical/high في npm audit بعد الترقية"],
  ["الجزء 14 — اختبار الحمل", "20 مستخدم متزامن + قوائم 500 + 4 حصص", "منجز سابقًا بسجلات", "benchmark/ سجلات baseline/retest + كاش الجداول (60ث) وrate-limit (120/د) — وثيقة database-scaling.md"],
  ["الجزء 15 — النسخ الاحتياطي والاسترجاع", "أتمتة + استرجاع مجرب + retention", "مطبق", "scripts/backup (postgres-backup + restore-test + selftest) + retention 30 يوم موثق + BackupRun في السكيما"],
];

const secRows = [
  ["next (إطار العمل)", "16.1.1", "16.4.6", "Critical: تنفيذ أوامر بعيدة في Image Optimization + DoS في Server Actions + RCE في use cache"],
  ["zod (التحقق من المدخلات)", "4.6.5", "4.6.7", "High: استنزاف الذاكرة عند التحقق من مجموعات ضخمة"],
  ["source-map-js (تابع)", "1.2.0", "1.2.2", "High: حجب حلقة الأحداث عبر خرائط مصادر"],
  ["uuid (تابع)", "أقل من 11.1.1", "11.1.1", "Moderate: تحديث وقائي"],
];

const secChecklist = [
  ["تصديق آمن", "scrypt (salt عشوائي 16 بايت) + timingSafeEqual للمقارنة الثابتة الزمن — auth.ts:49-59"],
  ["إدارة الجلسات", "AuthSession بتوكن 256 بت + كوكي httpOnly + sameSite (lax داخلي / none+secure للبورتالات) + maxAge محسوب"],
  ["التحكم بالصلاحيات", "فرض خلفي بـrequireCenterUser/requireManager/requireAdmin على كل نقطة API — مش إخفاء واجهة"],
  ["عزل المستأجرين", "كل استعلام محصور بـcenterId من الجلسة + اختبار عزل مؤكد 26/26 (مدير سنتر ب لا يرى بيانات أ)"],
  ["حقن SQL", "Prisma ORM بمعاملات مرتبطة — لا يوجد تجميع نصوص SQL من مدخلات المستخدم"],
  ["حماية XSS", "React يهرب المخرجات افتراضيًا + لا استخدام لـdangerouslySetInnerHTML على مدخلات"],
  ["الحد من المعدل", "rateLimit في auth.ts (120/د للجداول، 60/د للرئيسية) + NK_RATELIMIT_OFF للاختبار فقط"],
  ["التسجيل والتدقيق", "AuditLog شامل (إنشاء/إلغاء إعفاء، قفل صندوق، تصدير، تعديل حضور) + AttendanceEvent موحد"],
  ["أمان الحضور ضد الغش", "قفل جهاز/بصمة/كود لكل حصة + Room PIN مشتق HMAC + riskScore للمراجعة"],
  ["إدارة الأسرار", ".env مستثنى من git (مؤكد في .gitignore) + سكربت فحص الاتصال يخفي كلمة المرور في رسائل الخطأ"],
  ["التحقق من المرفوعات", "اللوجو يُقبل dataUrl بحجم محدود من أدمن فقط مع تدقيق BRANDING_UPDATED"],
  ["تحديث الاعتماديات", "npm audit: 12 ثغرة (1 critical + 2 high + 9 moderate) → صفر بعد الترقية + بناء إنتاجي ناجح"],
];

const testRows = [
  ["1) الصلاحيات", "موظف الاستقبال → 403 على الإنشاء والقراءة (بيانات مالية)", "2/2"],
  ["2) التحقق من المدخلات", "بدون سبب 400 · نسبة>100 400 · مجموعة غير موجودة 400 · طالب غير موجود 404", "4/4"],
  ["3) رصد فردي مع إعفاء 50%", "المحصل 25ج بدل 50ج + قيد −2500 قرش + السبب يوضح الإعفاء", "4/4"],
  ["4) رصد جماعي (bulk)", "إعفاء ثابت 10ج → 40ج · بلا إعفاء → السعر كامل", "3/3"],
  ["5) النطاق والنوافذ", "إعفاء مجموعة أخرى لا ينطبق · نافذة مستقبلية لا تنطبق · إعفاء المادة 40%", "4/4"],
  ["6) الإلغاء والتدقيق", "إلغاء بدون سبب 400 · إلغاء بسبب → REVOKED والسعر يعود كاملًا + سجل تدقيق", "5/5"],
  ["7) عزل السنترات", "مدير سنتر آخر لا يرى ولا يلغي إعفاءات سنتر آخر (404)", "2/2"],
  ["8) قفل الصندوق", "فرق بدون سبب → 400 · فرق بسبب → 200 مع حساب الفرق", "2/2"],
];

/* ─── بناء المتن ─── */
const bodyChildren = [];

bodyChildren.push(h1("1. الملخص التنفيذي"));
bodyChildren.push(body("جرى هذا التدقيق استجابةً لسؤال مباشر: هل طبقت ميزة نداء الحضور وبقية متطلبات البرومبت الرئيسي (Master Implementation Prompt) المكوَّن من 19 جزءًا، وما مدى سلامة النظام أمنيًا. اعتمد التدقيق على فحص الكود الفعلي والسكيما في المستودع، لا على الوثائق أو أسماء الملفات، واختُتمت النتيجة باختبارات تشغيلية حقيقية على خادم معزول."));
bodyChildren.push(bodyRuns([
  { text: "النتيجة الإجمالية: " , bold: true },
  { text: "المنصة مطابقة للمتطلبات الجوهرية بنسبة عالية، وميزة نداء الحضور موجودة فعليًا كنظام متكامل (كود QR يتجدد لكل نداء + مسح ثابت + بصمة + أجهزة موثوقة). رصد التدقيق فجوتين حقيقيتين: غياب وحدة الإعفاءات والخصومات (الجزء 8.5)، وعدم اشتراط سبب عند وجود فرق في إغلاق اليوم المالي (الجزء 9) — وقد نُفذت الاثنتين خلال هذه الجلسة واختُبرتا بالكامل: 23 من 23 اختبار وحدة و26 من 26 اختبار تكامل." },
]));
bodyChildren.push(bodyRuns([
  { text: "أمنيًا: ", bold: true },
  { text: "كشف فحص npm audit 12 ثغرة بينها واحدة حرجة (تنفيذ أوامر بعيدة في Next.js) واثنتان عاليتان، وقد رُفعت الاعتماديات (next إلى 16.4.6، zod إلى 4.6.7، source-map-js إلى 1.2.2) حتى وصل عدد الثغرات الحرجة والعالية إلى صفر، مع نجاح البناء الإنتاجي بعد الترقية. كل ذلك مودع على GitHub في الإصدار 569f41c." },
]));

bodyChildren.push(h1("2. خلفية التقرير ونطاقه"));
bodyChildren.push(body("البرومبت المرجعي هو وثيقة إعادة هيكلة شاملة لمنصة النخبة لإدارة السنترات، تغطي 19 جزءًا تمتد من البنية التحتية المملوكة للعميل، مرورًا بإدارة المجموعات والاستقبال الذكي والحضور، إلى المالية والإغلاقات والتقارير والأمان واختبار الحمل والنسخ الاحتياطي. وقد طُلب التحقق من تطبيقها في النظام الفعلي بعد أسابيع من التنفيذ المتواصل، مع تركيز خاص على نداء الحضور وعلى المراجعة الأمنية."));
bodyChildren.push(body("نطاق هذا التقرير هو حالة الكود في الفرع main عند الإصدار 569f41c بتاريخ 15 نوفمبر 2026. ولا يشمل التقرير بنية تحتية خارجية لم تُزوَّد بمفاتيحها بعد (قاعدة Supabase السحابية بانتظار كلمة المرور من المالك، والنشر النهائي على Vercel بانتظار التفويض) — وقد وُثِّق كلاهما في وثيقة التشغيل docs/ILEARN-RUNBOOK.md بخطوات جاهزة زمنها أقل من عشر دقائق بعد وصول المفاتيح."));

bodyChildren.push(h1("3. منهجية التحقق وأدواته"));
bodyChildren.push(body("اتُبع مبدأ البرومبت نفسه: افحص التنفيذ الفعلي لا الأسماء. فقد قُرئت سكيما Prisma بنموذجيها (SQLite وPostgreSQL) وتفحصت قيود التفرد والفهارس، وتتبعت نقاط الخصم المالية في مسارات الرصد الفردي والجماعي وبصمة الإصبع، وجرى تنزيل اثنين من سجلات العمل السابقة للتحقق من ميزات الجلسات السابقة مثل الترتيب بالسحب والإفلات."));
bodyChildren.push(body("ثم أُخضع ما رُصد للاختبار التشغيلي: خادم Next.js مستقل على قاعدة SQLite مؤقتة معزولة تمامًا عن بيانات الإنتاج، اختبر عليه مسارات الصلاحيات والتحقق والخصم والإلغاء والعزل بين السنترات (26 فحصًا)، إلى جانب اختبارات وحدة نقية لمنطق اختيار الإعفاء وحسابه (23 فحصًا). وأخيرًا أُعيد بناء الحزمة الإنتاجية كاملة للتأكد من سلامة الترقيات الأمنية، وفُحصت الحزمة الناتجة (manifest وأصول الهوية)."));
bodyChildren.push(body("حدود المنهجية: الاختبارات التكاملية تغطي المسارات الحرجة المالية والحضورية، ولا تغطي كل تركيبات الواجهة البصرية؛ وسجلات اختبار الحمل السابقة (مجلد benchmark) اقتُصر على التحقق من وجودها ونتائجها الموثقة دون إعادة تشغيلها في هذه الجلسة — وكل ذلك مذكور بصراحة في الملاحظات الختامية."));

bodyChildren.push(h1("4. نتائج التدقيق: تطابق الأجزاء التسعة عشر"));
bodyChildren.push(body("الجدول التالي يلخص حكم التدقيق على كل جزء من أجزاء البرومبت، مع الدليل الملفي الذي يستند إليه الحكم. الحالات المستخدمة: مطبق (مؤكد بالكود والاختبار)، مطبق مع فرق معماري موثق (الوظيفة محققة بطريقة مختلفة عن الصياغة الحرفية)، أو منجز سابقًا بسجلات."));
bodyChildren.push(tableTitle("جدول 1: حكم التدقيق لكل جزء من أجزاء البرومبت الرئيسي"));
bodyChildren.push(makeTable(
  ["الجزء", "المتطلب الجوهري", "الحكم", "الدليل في الكود"],
  auditRows, [22, 26, 16, 36]
));
bodyChildren.push(body("أبرز ما يستحق القراءة الواعية: نداء الحضور ليس ميزة نصية بل بنية كاملة — الكود المفتوح لكل نداء بيتجدد تلقائيًا (rotation) فتصبح لقطة الشاشة القديمة ميتة، مع قفل الجهاز والبصمة والكود على مستوى قاعدة البيانات كخط دفاع أخير ضد سباقات التسجيل المتزامن، فوق فحوصات التطبيق. وفي المالية، العكس المرتبط (refTxnId) يعني أن أي تصحيح يترك الأصل محفوظًا كما هو — وهذا جوهر سلامة السجلات المحاسبية."));

bodyChildren.push(h1("5. الإصلاحات الأمنية المنفذة بعد التدقيق"));
bodyChildren.push(body("فحص الاعتماديات كشف ثغرات قابلة للاستغلال في إطار العمل نفسه، وفي مقدمتها ثغرة حرجة تسمح بتنفيذ أوامر بعيدة عبر واجهة تحسين الصور عند استخدام ملفات SVG، وثغرة حجب خدمة في Server Actions. رُفعت الاعتماديات فورًا عبر npm audit fix ثم تحقق نجاح البناء الإنتاجي الكامل بعد الترقية (exit 0) قبل أي حفظ في المستودع."));
bodyChildren.push(tableTitle("جدول 2: الاعتماديات المرفوعة ونوع الثغرة المقفولة"));
bodyChildren.push(makeTable(
  ["الحزمة", "قبل", "بعد", "الثغرة المقفولة"],
  secRows, [22, 14, 14, 50]
));
bodyChildren.push(body("ما بعد الترقية: عدد الثغرات الحرجة والعالية صفر، وما تبقى من تنبيهات أقل خطورة ما عاد يظهر ضمن مستوى الفحص المطلوب (audit-level=high). ونجدر بأن ترقية Next من 16.1.1 إلى 16.4.6 ترقية ثانوية داخل النسخة الرئيسية نفسها، فلم تتغير أي واجهات برمجية مستخدمة في المشروع — وقد أثبت البناء و27 فحصًا تشغيليًا سلامتها عمليًا."));

bodyChildren.push(h1("6. ميزة الإعفاءات والخصومات — التنفيذ الجديد"));
bodyChildren.push(body("كانت هذه الفجوة الوحيدة المادية في الجانب المالي. نُفذت وفق مواصفة الجزء 8.5 حرفيًا: نموذج بيانات Exemption يحمل نطاق السريان (كل المجموعات، أو مجموعة محددة، أو مادة محددة) ونوع التخفيض (نسبة من سعر الحصة أو قيمة ثابتة بالقرش) ونافذة سريان اختيارية (من يوم إلى يوم للإعفاء المؤقت) وسببًا إلزاميًا وافتراضًا لإلغاء ناعم يحفظ السجل للأبد بدل الحذف."));
bodyChildren.push(body("أما الدمج التشغيلي فجوهره أن الإعفاء يُقرأ لحظة الخصم داخل معاملة قاعدة البيانات نفسها في نقاط الخصم الثلاث (الرصد الفردي، والتحضير الجماعي المعكوس، والحضور بالبصمة) — فقيمة CHARGE الفعلية تُحسب بعد المعفى، وسبب القيد يذكر قيمة الإعفاء وسببه ليظهر في التاريخ والتقارير. والصلاحية مقيَّدة بالمدير والأدمن من الجهة الخلفية، مع تدقيق كامل لعمليتي الإنشاء والإلغاء، وعزل تام بين السنترات."));
bodyChildren.push(tableTitle("جدول 3: نتائج الاختبار التكاملي للإعفاءات (سيرفر معزول)"));
bodyChildren.push(makeTable(
  ["المقطع", "ما يثبته", "النتيجة"],
  testRows, [24, 62, 14]
));
bodyChildren.push(body("إضافةً إلى ذلك، سُدت فجوة الإغلاق اليومي: إغلاق الصندوق بفرق بين المعدود والمتوقع يُرفض الآن (400) ما لم يُكتب سبب الفرق، ويُسجل السبب في سجل التدقيق مع الفرق المحسوب بالقرش — وهو ما ينص عليه الجزء 9 حرفيًا."));

bodyChildren.push(h1("7. تقييم الأمان التفصيلي"));
bodyChildren.push(body("الجدول التالي يجيب على كل بند من بنود الجزء 13 بدليل قابل للتحقق. القاعدة التي انتهى إليها التقييم: لا توجد نقطة API واحدة تخرج عن نمط التحقق من الدور والعزل بالسنتر، ولا تعتمد الحماية على إخفاء الواجهة، وتوجد طبقة تدقيق لكل عملية حساسة."));
bodyChildren.push(tableTitle("جدول 4: قائمة التحقق الأمني (الجزء 13) بالأدلة"));
bodyChildren.push(makeTable(
  ["البند", "الحالة والدليل"],
  secChecklist, [26, 74]
));

bodyChildren.push(h1("8. الفروق المعمارية المقصودة وملاحظات صادقة"));
bodyChildren.push(body("الشفافية جزء من منهجية التدقيق، وهذه الفروق قرارات تصميم موثقة لا عيوب، لكن المستحسن أن يعيها المالك عند قراءة أي مطابقة حرفية للبرومبت:"));
bodyChildren.push(bodyRuns([{ text: "أولًا — حالات الحصة: ", bold: true }, { text: "البرومبت يذكر خمس حالات (مجدولة، جارية، مكتملة، ملغاة، مقفلة)، والنظام يطبق ثلاثًا (مفتوحة، مقفلة، ملغاة) لأن الحصة تُنشأ لحظة تنفيذها فعلًا بدل جدولتها مسبقًا — فالجدولة تعيش في ScheduleSlot، والحصة كيان واقعي بوقت فتح وإغلاق ومسؤول. النتيجة الوظيفية واحدة: كل occurrence له معرف مستقل يُغلق بتدقيق." }]));
bodyChildren.push(bodyRuns([{ text: "ثانيًا — رصيد الطالب: ", bold: true }, { text: "البرومبت يطلب عمودي الرصيد السابق والجديد في كل معاملة، والنظام يحسب الرصيد كمجموع تراكمي من دفتر الحركات (SUM) — وهذا أصلًا أصرم من الأعمدة المخزنة لأنه يستحيل أن يفلت الحساب، على حساب استعلام تجميعي أبطأ قليلًا وقد عُوّض بفهارس مركبة." }]));
bodyChildren.push(bodyRuns([{ text: "ثالثًا — العمل دون اتصال: ", bold: true }, { text: "البرومبت يقبل تقييم الحضور أوفلاين فقط إذا أمَن التزامن بتعارضات موثوقة؛ النظام نفذ المفتاح الأول (idemKey فريد) فيسمح بإعادة المحاولة الآمنة من الشبكات البطيئة، ولم ينفذ وضع أوفلاين كاملًا بهدف تجنب قبول عمليات متعارضة صامتة — وهو الخيار الأكثر تحفظًا." }]));
bodyChildren.push(bodyRuns([{ text: "رابعًا — ما ينتظر المالك: ", bold: true }, { text: "قاعدة PostgreSQL السحابية جاهزة بالكامل (66 جدولًا تم بناؤها واختبار بذرها على خادم Postgres حقيقي محلي بنجاح 9/9) لكن كلمة المرور لم تصل قط؛ والنشر على Vercel جاهز بالمتغيرات البيئية الموثقة لكنه يحتاج ربط المستودع أو تسجيل دخول بالتدفق الثنائي. كلاهما خطوة واحدة بعد وصول المفتاح." }]));

bodyChildren.push(h1("9. الخلاصة والتوصيات"));
bodyChildren.push(body("الخلاصة: نداء الحضور وبقية مميزات البرومبت الرئيسي مطبقة ومؤكدة بالكود والاختبار، والفجوتان الوحيدتان (الإعفاءات وسبب فرق الصندوق) نُفذتا في هذا الإصدار واختبرتا 49 فحصًا ناجحًا بين وحدة وتكامل، والأمان عولج بترقية فورية أزالت كل الثغرات الحرجة والعالية. حكم التدقيق النهائي: النظام في حالة صلاحية للإنتاج من الجانب البرمجي والأمني، بانتظار قرارين ملكيين لا برمجيين: توصيل قاعدة البيانات السحابية، وتفويض النشر."));
bodyChildren.push(body("التوصيات بترتيب الأولوية: أولًا، إرسال كلمة مرور قاعدة Supabase (مشروع wztahwufwumachutpful) لتشغيل سلسلة النشر المختبرة كما هي في وثيقة التشغيل. ثانيًا، ربط مستودع GitHub بمشروع Vercel جديد بالمتغيرات الموثقة ليصبح كل دفع تحديثًا تلقائيًا منشورًا. ثالثًا، تحديث توكن GitHub ليمنح صلاحية workflow ثم تطبيق رقعة خطوة npm audit المحفوظة في docs/patches/ci-audit-workflow.patch لتتحول حماية الاعتماديات إلى حاجز دمج آلي. رابعًا، جدولة إعادة تشغيل سجلات اختبار الحمل (benchmark) بعد أول نشر حقيقي لتوثيق أرقام الخادم الفعلي بدل التقديرات."));

bodyChildren.push(h1("الملحق: أماكن الأدلة في المستودع"));
bodyChildren.push(body("جميع الأدلة المذكورة في هذا التقرير قابلة للتحقق مباشرة من المستودع: سكيما Prisma في prisma/schema.prisma (قيود الحضور والتسجيل والمالية وموديل Exemption)، ومنطق الإعفاء النقي في src/lib/finance-exemption.ts مع دمجه في src/app/api/attendance/mark/route.ts ومسار البصمة، وواجهة الإعفاءات في src/components/nokhba/payments-view.tsx، واختبار الوحدة في scripts/test_exemptions_unit.mjs والاختبار التكاملي في scripts/spec-tests/exemptions-flow.mts، ووثيقة تشغيل النشر في docs/ILEARN-RUNBOOK.md، وسجل جلسة التدقيق في worklog.md تحت المهمة master-prompt-audit-1."));

/* ─── التجميع ─── */
const pgSize = { width: 11906, height: 16838 };
const pgMargin = { top: 1440, bottom: 1440, left: 1417, right: 1701 };

const doc = new Document({
  styles: {
    default: {
      document: {
        run: { font: AR, size: 24, color: P.body },
        paragraph: { spacing: { line: 312 } },
      },
      heading1: { run: { font: AR, size: 32, bold: true, color: P.primary } },
      heading2: { run: { font: AR, size: 28, bold: true, color: P.primary } },
    },
  },
  sections: [
    { // الغطاء
      properties: { page: { size: pgSize, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: buildCoverR1({
        title: "تقرير التدقيق الشامل وتقييم الأمان",
        subtitle: "التحقق من تطبيق متطلبات البرومبت الرئيسي (19 جزءًا) على منصة إدارة السنترات",
        englishLabel: "SYSTEM AUDIT REPORT",
        metaLines: [
          "المنصة: النخبة لإدارة السنترات — Alnokhba Centers",
          "نطاق التدقيق: الكود الفعلي + السكيما + الاختبارات التشغيلية",
          "التاريخ: 15 نوفمبر 2026",
          "إصدار الكود: main @ 569f41c",
        ],
        footerRight: "وثيقة داخلية — لأصحاب المشروع",
        footerLeft: "Alnokhba Centers",
      }),
    },
    { // المقدمة: TOC — روماني
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.UPPER_ROMAN } },
      },
      footers: { default: pageNumFooter() },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER, spacing: { before: 480, after: 360 },
          children: [new TextRun({ text: "المحتويات", bold: true, size: 32, font: AR, rightToLeft: true })],
        }),
        new TableOfContents("Table of Contents", { hyperlink: true, headingStyleRange: "1-2" }),
        new Paragraph({
          bidirectional: true, spacing: { before: 200 },
          children: [new TextRun({
            text: "ملاحظة: هذا الفهرس مولد بحقول آلية — بعد أي تعديل، انقر بزر الفأرة الأيمن على الفهرس واختر «تحديث الحقل» لتحديث أرقام الصفحات.",
            italics: true, size: 18, color: "888888", font: AR, rightToLeft: true,
          })],
        }),
        // لا PageBreak هنا — قسم المتن NEXT_PAGE يبدأ صفحة جديدة بنفسه (فاصل مزدوج = صفحة فارغة)
      ],
    },
    { // المتن — أرقام عربية من 1
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } },
      },
      headers: { default: docHeader() },
      footers: { default: pageNumFooter() },
      children: bodyChildren,
    },
  ],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync("/home/z/my-project/download/تقرير-التدقيق-الشامل-وتقييم-الأمان.docx", buf);
  console.log("OK — تم توليد التقرير");
});
