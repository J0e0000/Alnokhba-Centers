/* دليل تسليم نسخة الكود للعميل — docx عربي RTL
 * بنية: غلاف R1 (DM-1) + مقطع محتويات (روماني) + متن (أرقام عربية من 1)
 * المرجع: مهارة docx — create.md + design-system.md + common-rules.md + toc.md + report.md
 */
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  Header, Footer, PageNumber, NumberFormat, AlignmentType, HeadingLevel,
  WidthType, BorderStyle, ShadingType, TableLayoutType, SectionType,
  TableOfContents, PageBreak,
} = require("docx");
const fs = require("fs");

/* ─────────── الباليتة DM-1 (تقنية) — من design-system.md ─────────── */
const PAL = {
  bg: "162235", accent: "37DCF2",
  cover: { titleColor: "FFFFFF", subtitleColor: "B0B8C0", metaColor: "90989F", footerColor: "687078" },
  table: { headerBg: "1B6B7A", headerText: "FFFFFF", accentLine: "1B6B7A", innerLine: "C8DDE2", surface: "EDF3F5" },
};
const BODY_COLOR = "000000";
const HEAD_COLOR = "1B6B7A";
const AR_FONT = { ascii: "Arial", hAnsi: "Arial", cs: "Arial", eastAsia: "Arial" };

function safeText(v, ph) {
  if (v === undefined || v === null || v === "" || String(v) === "NaN" || String(v) === "undefined") return ph || "【يُعبَّأ لاحقًا】";
  return String(v);
}

/* ─────────── عناوين ومتن RTL ─────────── */
function h1(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1, bidirectional: true,
    alignment: AlignmentType.START,
    spacing: { before: 360, after: 160, line: 380, lineRule: "atLeast" },
    children: [new TextRun({ text, bold: true, boldComplexScript: true, size: 32, sizeComplexScript: 32, color: HEAD_COLOR, font: AR_FONT, rightToLeft: true })],
  });
}
function h2(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2, bidirectional: true,
    alignment: AlignmentType.START,
    spacing: { before: 240, after: 120, line: 340, lineRule: "atLeast" },
    children: [new TextRun({ text, bold: true, boldComplexScript: true, size: 28, sizeComplexScript: 28, color: HEAD_COLOR, font: AR_FONT, rightToLeft: true })],
  });
}
function body(runsOrText, opts = {}) {
  const runs = typeof runsOrText === "string"
    ? [new TextRun({ text: runsOrText, size: 24, sizeComplexScript: 24, color: BODY_COLOR, font: AR_FONT, rightToLeft: true })]
    : runsOrText;
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.JUSTIFIED,
    spacing: { line: 312, after: opts.after ?? 120 },
    children: runs,
  });
}
function r(text, o = {}) {
  return new TextRun({ text, size: o.size ?? 24, sizeComplexScript: o.size ?? 24, bold: o.bold, boldComplexScript: o.bold,
    color: o.color ?? BODY_COLOR, font: AR_FONT, rightToLeft: true });
}
/** بند مرقّم يدويًا (بدون numbering — أضمن للـRTL) */
function item(num, text, opts = {}) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.START,
    indent: { right: 340 },
    spacing: { line: 312, after: 80 },
    children: [
      r(num + " ", { bold: true, color: HEAD_COLOR }),
      typeof text === "string" ? r(text) : text,
    ],
  });
}

/* ─────────── جدول RTL أفقي (نمط الأعمال — design-system §3) ─────────── */
function tbl(headers, rows, widths) {
  const noSide = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const mkCell = (text, isHeader, w, i) => new TableCell({
    width: { size: w, type: WidthType.PERCENTAGE },
    shading: isHeader
      ? { type: ShadingType.CLEAR, fill: PAL.table.headerBg }
      : (i % 2 === 1 ? { type: ShadingType.CLEAR, fill: PAL.table.surface } : undefined),
    margins: { top: 80, bottom: 80, left: 120, right: 120 },
    children: [new Paragraph({
      bidirectional: true, alignment: AlignmentType.START, spacing: { line: 300 },
      children: [new TextRun({ text: safeText(text), size: isHeader ? 22 : 21, sizeComplexScript: isHeader ? 22 : 21,
        bold: isHeader, boldComplexScript: isHeader, color: isHeader ? PAL.table.headerText : BODY_COLOR, font: AR_FONT, rightToLeft: true })],
    })],
  });
  return new Table({
    visuallyRightToLeft: true,
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: PAL.table.accentLine },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: PAL.table.accentLine },
      left: noSide, right: noSide,
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: PAL.table.innerLine },
      insideVertical: noSide,
    },
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: headers.map((t, j) => mkCell(t, true, widths[j], 0)) }),
      ...rows.map((row, i) => new TableRow({ cantSplit: true, children: row.map((t, j) => mkCell(t, false, widths[j], i)) })),
    ],
  });
}
function tblTitle(text) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.START, keepNext: true,
    spacing: { before: 160, after: 80 },
    children: [r(text, { bold: true, size: 22, color: HEAD_COLOR })],
  });
}
function tblAfter(text) {
  return new Paragraph({
    bidirectional: true, alignment: AlignmentType.JUSTIFIED,
    spacing: { before: 60, after: 160, line: 280 },
    children: [r(text, { size: 20, color: "606060" })],
  });
}

/* ─────────── مساعدات الغلاف (design-system: calcTitleLayout/calcCoverSpacing مُكيّفة للعربية) ─────────── */
function splitTitleLines(title, charsPerLine) {
  if (title.length <= charsPerLine) return [title];
  const breakAfter = new Set([..."،؛:،", ..."-_—–·/", ..." \t"]);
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
    lines[lines.length - 1] += " " + last;
  }
  return lines;
}
function calcTitleLayoutAr(title, maxWidthTwips, preferredPt = 40, minPt = 24) {
  // الحرف العربي أضيق من الـCJK: عرض ≈ pt × 11.5 twips (تقدير Arial العريض)
  const charWidth = (pt) => pt * 11.5;
  const charsPerLine = (pt) => Math.floor(maxWidthTwips / charWidth(pt));
  let titlePt = preferredPt;
  let lines;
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
    metaLineCount = 0, fixedHeight = 800, pageHeight = 16838, marginTop = 0, marginBottom = 0 } = params;
  const SAFETY = 1200;
  const usableHeight = pageHeight - marginTop - marginBottom - SAFETY;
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

/* ─────────── غلاف R1 مُكيّف RTL ─────────── */
function buildCoverR1RTL(config) {
  const P = config.palette;
  const padL = 1200, padR = 1200;
  const availableWidth = 11906 - padL - padR - 300;
  const { titlePt, titleLines } = calcTitleLayoutAr(config.title, availableWidth, 40, 24);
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
      alignment: AlignmentType.START, bidirectional: false,
      indent: { left: padR, right: padL }, spacing: { after: 500 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: P.accent, space: 8 } },
      children: [new TextRun({ text: config.englishLabel.split("").join(" "), size: 18, color: P.accent, font: AR_FONT })],
    }));
  }
  for (let i = 0; i < titleLines.length; i++) {
    children.push(new Paragraph({
      bidirectional: true, alignment: AlignmentType.START,
      indent: { right: padL, left: padR },
      spacing: { after: i < titleLines.length - 1 ? 100 : 300, line: Math.ceil(titlePt * 23), lineRule: "atLeast" },
      children: [new TextRun({ text: titleLines[i], size: titleSize, sizeComplexScript: titleSize, bold: true, boldComplexScript: true,
        color: P.cover.titleColor, font: AR_FONT, rightToLeft: true })],
    }));
  }
  if (config.subtitle) {
    children.push(new Paragraph({
      bidirectional: true, alignment: AlignmentType.START,
      indent: { right: padL, left: padR }, spacing: { after: 800, line: 400, lineRule: "atLeast" },
      children: [new TextRun({ text: config.subtitle, size: 24, sizeComplexScript: 24, color: P.cover.subtitleColor, font: AR_FONT, rightToLeft: true })],
    }));
  }
  for (const line of (config.metaLines || [])) {
    children.push(new Paragraph({
      bidirectional: true, alignment: AlignmentType.START,
      indent: { right: padL + 200, left: padR }, spacing: { after: 80, line: 300, lineRule: "atLeast" },
      border: { right: accentRight },
      children: [new TextRun({ text: line, size: 24, sizeComplexScript: 24, color: P.cover.metaColor, font: AR_FONT, rightToLeft: true })],
    }));
  }
  children.push(new Paragraph({ spacing: { before: spacing.bottomSpacing } }));
  children.push(new Paragraph({
    bidirectional: true, alignment: AlignmentType.START,
    indent: { right: padL, left: padR },
    border: { top: { style: BorderStyle.SINGLE, size: 2, color: P.accent, space: 8 } },
    spacing: { before: 200 },
    children: [
      new TextRun({ text: config.footerRight || "", size: 16, color: P.cover.footerColor, font: AR_FONT, rightToLeft: true }),
      new TextRun({ text: "                                   ", size: 16, font: AR_FONT }),
      new TextRun({ text: config.footerLeft || "", size: 16, color: P.cover.footerColor, font: AR_FONT }),
    ],
  }));

  const noBorders = { top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" } };
  return [new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: { ...noBorders, insideHorizontal: noBorders.top, insideVertical: noBorders.left },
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

module.exports = { PAL, AR_FONT, h1, h2, body, r, item, tbl, tblTitle, tblAfter, buildCoverR1RTL, safeText };
