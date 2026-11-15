// توليد دليل تنفيذ منصة النخبة سنترز — docx عربي RTL
// الغلاف: وصفة R1 (فقرات خالصة + غلاف بخلفية DM-1) — فهرس بأرقام رومانية + متن عربي
import {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  Header, Footer, PageNumber, NumberFormat, AlignmentType, HeadingLevel,
  WidthType, BorderStyle, ShadingType, SectionType, TableOfContents,
  PageBreak, TableLayoutType,
} from "docx";
import fs from "node:fs";
import { INTRO, PART1, PART2, PART3, PART4, PART5, PART6, PART7 } from "./content1.mjs";
import { PART8, PART9, PART10, PART11, PART12, PART13, PART14, PART15, PART16, PART17, PART18, PART19 } from "./content2.mjs";

// ─── اللوحة DM-1 (تقنية) — الغلاف داكن والجداول بألوان مطفأة ───
const P = {
  bg: "162235",
  accent: "37DCF2",
  titleColor: "FFFFFF",
  subtitleColor: "B0B8C0",
  metaColor: "90989F",
  footerColor: "687078",
  headingColor: "123A56",
  bodyColor: "000000",
  table: { headerBg: "1B6B7A", headerText: "FFFFFF", innerLine: "C8DDE2", surface: "EDF3F5" },
};

const AR_FONT = { ascii: "Arial", hAnsi: "Arial", cs: "Arial" };
const NB = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const noBorders = { top: NB, bottom: NB, left: NB, right: NB };
const allNoBorders = { top: NB, bottom: NB, left: NB, right: NB, insideHorizontal: NB, insideVertical: NB };

// ─── حساب عرض النص العربي/اللاتيني (twips) ───
function textWidth(text, pt) {
  let w = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (ch === " ") w += pt * 7;
    else if (code >= 0x600 && code <= 0x6ff) w += pt * 12; // عربي
    else w += pt * 11; // لاتيني
  }
  return w;
}

/** calcTitleLayout للعربي — فصل عند حدود المسافات بلا كسر كلمات، وحد أقصى 3 أسطر */
function calcTitleLayoutAr(title, maxWidthTwips, preferredPt = 40, minPt = 24, explicitLines = null) {
  if (explicitLines) {
    let pt = preferredPt;
    while (pt > minPt && explicitLines.some((l) => textWidth(l, pt) > maxWidthTwips)) pt -= 2;
    return { titlePt: pt, titleLines: explicitLines };
  }
  const words = title.split(" ");
  let pt = preferredPt, lines;
  const fits = (arr, size) => arr.every((l) => textWidth(l, size) <= maxWidthTwips);
  while (pt >= minPt) {
    lines = [];
    let cur = "";
    for (const w of words) {
      const cand = cur ? cur + " " + w : w;
      if (textWidth(cand, pt) <= maxWidthTwips) cur = cand;
      else { if (cur) lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    if (lines.length <= 3 && fits(lines, pt)) break;
    pt -= 2;
  }
  if (lines.length > 1 && [...lines[lines.length - 1]].length <= 2) {
    const last = lines.pop();
    lines[lines.length - 1] += " " + last;
  }
  return { titlePt: pt, titleLines: lines };
}

/** calcCoverSpacing — نفس معادلات design-system */
function calcCoverSpacing(params) {
  const {
    titleLineCount = 1, titlePt = 36, hasSubtitle = false, hasEnglishLabel = false,
    metaLineCount = 0, fixedHeight = 800, pageHeight = 16838,
  } = params;
  const SAFETY = 1200;
  const usableHeight = pageHeight - SAFETY;
  const titleHeight = titleLineCount * (titlePt * 23 + 200);
  const subtitleHeight = hasSubtitle ? 12 * 23 + 600 : 0;
  const englishLabelHeight = hasEnglishLabel ? 9 * 23 + 600 : 0;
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

// ─── منشئات العناصر ───
function arRun(text, { bold = false, size = 24, color = P.bodyColor, italics = false } = {}) {
  return new TextRun({
    text, bold, italics, size, color, rightToLeft: true, font: AR_FONT,
    sizeComplexScript: size, boldComplexScript: bold,
  });
}

function h1(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1, bidirectional: true, alignment: AlignmentType.RIGHT,
    spacing: { before: 400, after: 160, line: 380, lineRule: "atLeast" },
    children: [arRun(text, { bold: true, size: 32, color: P.headingColor })],
  });
}
function h2(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2, bidirectional: true, alignment: AlignmentType.RIGHT,
    spacing: { before: 260, after: 120, line: 340, lineRule: "atLeast" },
    children: [arRun(text, { bold: true, size: 28, color: P.headingColor })],
  });
}
function p(text, opts = {}) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.JUSTIFIED,
    spacing: { line: 312, after: opts.after ?? 120 },
    children: [arRun(text)],
  });
}
function stepPara(i, text) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.JUSTIFIED,
    spacing: { line: 312, after: 80 },
    indent: { right: 340 },
    children: [arRun(String(i) + ".  ", { bold: true }), arRun(text)],
  });
}
function noteBlock(text) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: allNoBorders,
    rows: [new TableRow({
      cantSplit: false,
      children: [new TableCell({
        shading: { type: ShadingType.CLEAR, fill: P.table.surface },
        borders: { top: NB, bottom: NB, left: NB, right: { style: BorderStyle.SINGLE, size: 12, color: P.table.headerBg } },
        margins: { top: 100, bottom: 100, left: 140, right: 160 },
        children: [new Paragraph({
          bidirectional: true, alignment: AlignmentType.JUSTIFIED, spacing: { line: 312 },
          children: [arRun("تنبيه: ", { bold: true }), arRun(text)],
        })],
      })],
    })],
  });
}
function isLatinDominant(s) {
  const latin = (s.match(/[\x20-\x7e]/g) || []).length;
  return latin > s.length * 0.6;
}
function codeBlock(lines) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: allNoBorders,
    rows: [new TableRow({
      children: [new TableCell({
        shading: { type: ShadingType.CLEAR, fill: "F4F7FA" },
        borders: { top: NB, bottom: NB, right: NB, left: { style: BorderStyle.SINGLE, size: 10, color: P.table.headerBg } },
        margins: { top: 100, bottom: 100, left: 160, right: 140 },
        children: lines.map((line, i) => new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: { line: 276, after: i === lines.length - 1 ? 0 : 20 },
          children: [new TextRun({
            text: line.length ? line : " ", size: 18, color: "24313F",
            font: { ascii: "Courier New", hAnsi: "Courier New", cs: "Courier New" },
          })],
        })),
      })],
    })],
  });
}
function caption(text) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.RIGHT, keepNext: true,
    spacing: { before: 160, after: 80, line: 312 },
    children: [arRun(text, { bold: true, size: 21, color: P.headingColor })],
  });
}
function dataTable({ headers, rows, widths }) {
  const cellPara = (text, bold, color) => {
    if (isLatinDominant(text)) {
      return new Paragraph({
        alignment: AlignmentType.LEFT, spacing: { line: 276 },
        children: [new TextRun({ text, bold, size: 19, color, font: AR_FONT, sizeComplexScript: 19 })],
      });
    }
    return new Paragraph({
      bidirectional: true, alignment: AlignmentType.RIGHT, spacing: { line: 276 },
      children: [arRun(text, { bold, size: 19, color })],
    });
  };
  const headerRow = new TableRow({
    tableHeader: true, cantSplit: true,
    children: headers.map((t, i) => new TableCell({
      shading: { type: ShadingType.CLEAR, fill: P.table.headerBg },
      margins: { top: 80, bottom: 80, left: 120, right: 120 },
      width: { size: widths[i], type: WidthType.PERCENTAGE },
      children: [new Paragraph({
        bidirectional: true, alignment: AlignmentType.RIGHT, spacing: { line: 276 },
        children: [arRun(t, { bold: true, size: 19, color: P.table.headerText })],
      })],
    })),
  });
  const dataRows = rows.map((r, ri) => new TableRow({
    cantSplit: true,
    children: r.map((t, i) => new TableCell({
      shading: { type: ShadingType.CLEAR, fill: ri % 2 === 0 ? P.table.surface : "FFFFFF" },
      margins: { top: 70, bottom: 70, left: 120, right: 120 },
      width: { size: widths[i], type: WidthType.PERCENTAGE },
      children: [cellPara(t, false, P.bodyColor)],
    })),
  }));
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    visuallyRightToLeft: true,
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: P.table.headerBg },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: P.table.headerBg },
      left: NB, right: NB,
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: P.table.innerLine },
      insideVertical: NB,
    },
    rows: [headerRow, ...dataRows],
  });
}

// ─── تحويل بلوكات المحتوى لعناصر docx ───
function render(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.h1) out.push(h1(b.h1));
    else if (b.h2) out.push(h2(b.h2));
    else if (b.p) out.push(p(b.p));
    else if (b.steps) b.steps.forEach((s, i) => out.push(stepPara(i + 1, s)));
    else if (b.code) { out.push(codeBlock(b.code)); out.push(p("", { after: 60 })); }
    else if (b.note) { out.push(noteBlock(b.note)); out.push(p("", { after: 60 })); }
    else if (b.table) { out.push(caption(b.table.caption)); out.push(dataTable(b.table)); out.push(p("", { after: 60 })); }
  }
  return out;
}

// ─── الغلاف (R1 معكوس للعربي — بنية نفسها: غلاف فقري بلا جداول متداخلة) ───
function buildCoverR1RTL(config) {
  const padR = 1200, padL = 800;
  const availableWidth = 11906 - padR - padL - 300;
  const { titlePt, titleLines } = calcTitleLayoutAr(config.title, availableWidth, 40, 24, config.titleLines);
  const titleSize = titlePt * 2;
  const spacing = calcCoverSpacing({
    titleLineCount: titleLines.length, titlePt,
    hasSubtitle: !!config.subtitle, hasEnglishLabel: !!config.englishLabel,
    metaLineCount: (config.metaLines || []).length, fixedHeight: 400,
  });
  const accentRight = { style: BorderStyle.SINGLE, size: 8, color: P.accent, space: 12 };
  const children = [];

  children.push(new Paragraph({ spacing: { before: spacing.topSpacing } }));

  // شعار إنجليزي أعلى — خط سفلي بلون التمييز
  children.push(new Paragraph({
    alignment: AlignmentType.RIGHT, indent: { right: padR, left: padL },
    spacing: { after: 500 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: P.accent, space: 8 } },
    children: [new TextRun({ text: config.englishLabel, size: 18, color: P.accent, font: AR_FONT, ...(process.env.TUT_NO_CHARS ? {} : { characterSpacing: 40 }) })],
  }));

  // العنوان الرئيسي — أسطر مفصولة بحدود دلالية بحجم محسوب
  for (let i = 0; i < titleLines.length; i++) {
    children.push(new Paragraph({
      bidirectional: true, alignment: AlignmentType.RIGHT, indent: { right: padR },
      spacing: { after: i < titleLines.length - 1 ? 100 : 300, line: Math.ceil(titlePt * 23), lineRule: "atLeast" },
      children: [arRun(titleLines[i], { bold: true, size: titleSize, color: P.titleColor })],
    }));
  }

  if (config.subtitle) {
    children.push(new Paragraph({
      bidirectional: true, alignment: AlignmentType.RIGHT, indent: { right: padR },
      spacing: { after: 800, line: 340, lineRule: "atLeast" },
      children: [arRun(config.subtitle, { size: 24, color: P.subtitleColor })],
    }));
  }

  for (const line of config.metaLines || []) {
    children.push(new Paragraph({
      bidirectional: true, alignment: AlignmentType.RIGHT, indent: { right: padR + 200 },
      spacing: { after: 80, line: 300, lineRule: "atLeast" },
      border: { right: accentRight },
      children: [arRun(line, { size: 24, color: P.metaColor })],
    }));
  }

  children.push(new Paragraph({ spacing: { before: spacing.bottomSpacing } }));

  children.push(new Paragraph({
    bidirectional: true, alignment: AlignmentType.RIGHT, indent: { right: padR, left: padL },
    border: { top: { style: BorderStyle.SINGLE, size: 2, color: P.accent, space: 8 } },
    spacing: { before: 200 },
    children: [
      arRun(config.footerRight, { size: 16, color: P.footerColor }),
      new TextRun({ text: "                                ", size: 16 }),
      arRun(config.footerLeft, { size: 16, color: P.footerColor }),
    ],
  }));

  return [new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: allNoBorders,
    rows: [new TableRow({
      height: { value: 16838, rule: "exact" },
      children: [new TableCell({
        shading: { type: ShadingType.CLEAR, fill: P.bg }, borders: noBorders,
        verticalAlign: "top",
        children,
      })],
    })],
  })];
}

// ─── الترويسة والتذييل ───
function pageHeader() {
  return new Header({
    children: [new Paragraph({
      bidirectional: true, alignment: AlignmentType.RIGHT,
      border: { bottom: { style: BorderStyle.SINGLE, size: 2, color: "C8DDE2", space: 4 } },
      spacing: { after: 60 },
      children: [arRun("دليل تنفيذ منصة النخبة سنترز", { size: 16, color: "8A9AA8" })],
    })],
  });
}
function pageFooter() {
  return new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "666666", font: AR_FONT })],
    })],
  });
}

// ─── تجميع المستند ───
const coverConfig = {
  title: "دليل تنفيذ منصة النخبة سنترز",
  titleLines: ["دليل تنفيذ", "منصة النخبة سنترز"],
  subtitle: "شرح عملي مربوط بالكود لكل جزء من مواصفات التنفيذ الـ19 — الموجود، والناقص، وإزاي تبنيه",
  englishLabel: "ALNOKHBA CENTERS  ·  IMPLEMENTATION GUIDE",
  metaLines: [
    "نطاق الوثيقة: الترجمة العملية لمواصفات MASTER IMPLEMENTATION PROMPT كاملة",
    "المرجع: مسارات الملفات والأوامر الفعلية في المشروع — مفيش ادعاء بلا ملف يثبته",
    "الفئة المستهدفة: المالك + فريق التطوير + أي مطور جديد بينضم للشغل",
    "تاريخ الإصدار: 15 نوفمبر 2026 — النسخة 1.0",
  ],
  footerRight: "منصة النخبة سنترز — وثائق داخلية",
  footerLeft: "2026",
};

const pgSize = { width: 11906, height: 16838 };
const pgMargin = { top: 1440, bottom: 1440, left: 1701, right: 1417 };

const PART15_ = process.env.TUT_SUB15 ? PART15.slice(...process.env.TUT_SUB15.split(',').map(Number)) : PART15;
const ALL_PARTS = { INTRO, PART15: PART15_, PART1, PART2, PART3, PART4, PART5, PART6, PART7, PART8, PART9, PART10, PART11, PART12, PART13, PART14, PART16, PART17, PART18, PART19 };
const wanted = (process.env.TUT_PARTS || "").split(",").filter(Boolean);
const bodyChildren = (wanted.length ? wanted.flatMap((k) => render(ALL_PARTS[k])) : [
  ...render(INTRO),
  ...render(PART1), ...render(PART2), ...render(PART3), ...render(PART4),
  ...render(PART5), ...render(PART6), ...render(PART7), ...render(PART8),
  ...render(PART9), ...render(PART10), ...render(PART11), ...render(PART12),
  ...render(PART13), ...render(PART14), ...render(PART15), ...render(PART16),
  ...render(PART17), ...render(PART18), ...render(PART19),
]);

const doc = new Document({
  styles: {
    default: {
      document: {
        run: { font: AR_FONT, size: 24, color: P.bodyColor },
        paragraph: { spacing: { line: 312 } },
      },
      heading1: { run: { font: AR_FONT, size: 32, bold: true, color: P.headingColor } },
      heading2: { run: { font: AR_FONT, size: 28, bold: true, color: P.headingColor } },
      heading3: { run: { font: AR_FONT, size: 24, bold: true, color: P.headingColor } },
    },
  },
  features: process.env.TUT_NO_FEATURES ? undefined : { updateFields: true },
  sections: [
    // ─── 1) الغلاف — هوامش صفر، بلا ترويسة أو تذييل ───
    {
      properties: { page: { size: pgSize, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: process.env.TUT_SKIP_COVER ? [new Paragraph({ children: [new TextRun({ text: "NO COVER TEST" })] })] : buildCoverR1RTL(coverConfig),
    },
    // ─── 2) الفهرس — أرقام رومانية مستقلة ───
    {
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.UPPER_ROMAN } },
      },
      headers: { default: pageHeader() },
      footers: { default: pageFooter() },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER, bidirectional: true,
          spacing: { before: 480, after: 360, line: 380, lineRule: "atLeast" },
          children: [arRun("المحتويات", { bold: true, size: 32, color: P.headingColor })],
        }),
        new TableOfContents("Table of Contents", { hyperlink: true, headingStyleRange: "1-2" }),
        new Paragraph({
          bidirectional: true, alignment: AlignmentType.RIGHT, spacing: { before: 200 },
          children: [arRun("ملحوظة: الفهرس متولد بحقول تلقائية — بعد أي تعديل على المستند، اعمل كليك يمين على الفهرس واختار «تحديث الحقل» لتحديث أرقام الصفحات.", { italics: true, size: 18, color: "888888" })],
        }),
      ],
    },
    // ─── 3) المتن — أرقام عربية تبدأ من 1 ───
    {
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } },
      },
      headers: { default: pageHeader() },
      footers: { default: pageFooter() },
      children: bodyChildren,
    },
  ],
});

const OUT = "/home/z/my-project/download/دليل_تنفيذ_منصة_النخبة_سنترز.docx";
fs.mkdirSync("/home/z/my-project/download", { recursive: true });
Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(OUT, buf);
  console.log("WROTE", OUT, buf.length, "bytes");
});
