// اختبار تجزيبي: كل ملف يختبر ميزة واحدة لمعرفة اللي بيكسر تحويل LibreOffice
import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, AlignmentType,
  HeadingLevel, WidthType, BorderStyle, ShadingType, SectionType, TableOfContents,
  NumberFormat, Header, Footer, PageNumber, TableLayoutType } from "docx";
import fs from "node:fs";

const AR_FONT = { ascii: "Arial", hAnsi: "Arial", cs: "Arial" };
const NB = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const allNoBorders = { top: NB, bottom: NB, left: NB, right: NB, insideHorizontal: NB, insideVertical: NB };
const arRun = (text, o = {}) => new TextRun({ text, rightToLeft: true, font: AR_FONT, size: o.size ?? 24, sizeComplexScript: o.size ?? 24, color: "000000", ...(o.bold ? { bold: true, boldComplexScript: true } : {}) });

async function make(name, sections) {
  const doc = new Document({
    styles: { default: { document: { run: { font: AR_FONT, size: 24 }, paragraph: { spacing: { line: 312 } } } } },
    sections,
  });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(`/tmp/bisect_${name}.docx`, buf);
  console.log("made", name);
}

const pgSize = { width: 11906, height: 16838 };
const pgMargin = { top: 1440, bottom: 1440, left: 1701, right: 1417 };

// a) غلاف R1 مبسط
{
  const children = [
    new Paragraph({ spacing: { before: 4000 } }),
    new Paragraph({ bidirectional: true, alignment: AlignmentType.RIGHT, spacing: { after: 300, line: 920, lineRule: "atLeast" }, children: [arRun("دليل تنفيذ منصة النخبة", { bold: true, size: 80, color: "FFFFFF" })] }),
    new Paragraph({ bidirectional: true, alignment: AlignmentType.RIGHT, spacing: { after: 800 }, children: [arRun("subtitle عربي", { size: 24, color: "B0B8C0" })] }),
    new Paragraph({ bidirectional: true, alignment: AlignmentType.RIGHT, indent: { right: 1400 }, border: { right: { style: BorderStyle.SINGLE, size: 8, color: "37DCF2", space: 12 } }, children: [arRun("meta line")] }),
    new Paragraph({ alignment: AlignmentType.RIGHT, border: { top: { style: BorderStyle.SINGLE, size: 2, color: "37DCF2", space: 8 } }, spacing: { before: 200 }, children: [new TextRun({ text: "footer", size: 16, color: "687078", font: AR_FONT })] }),
  ];
  await make("cover", [{ properties: { page: { size: pgSize, margin: { top: 0, bottom: 0, left: 0, right: 0 } } }, children: [new Table({
    width: { size: 100, type: WidthType.PERCENTAGE }, layout: TableLayoutType.FIXED, borders: allNoBorders,
    rows: [new TableRow({ height: { value: 16838, rule: "exact" }, children: [new TableCell({ shading: { type: ShadingType.CLEAR, fill: "162235" }, borders: { top: NB, bottom: NB, left: NB, right: NB }, verticalAlign: "top", children })] })],
  })] }]);
}

// b) جدول بيانات visuallyRightToLeft
{
  await make("table_rtl", [{
    properties: { page: { size: pgSize, margin: pgMargin } },
    children: [new Table({
      width: { size: 100, type: WidthType.PERCENTAGE }, visuallyRightToLeft: true,
      borders: { top: { style: BorderStyle.SINGLE, size: 4, color: "1B6B7A" }, bottom: { style: BorderStyle.SINGLE, size: 4, color: "1B6B7A" }, left: NB, right: NB, insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: "C8DDE2" }, insideVertical: NB },
      rows: [
        new TableRow({ tableHeader: true, cantSplit: true, children: ["أ", "ب"].map((t, i) => new TableCell({ shading: { type: ShadingType.CLEAR, fill: "1B6B7A" }, margins: { top: 80, bottom: 80, left: 120, right: 120 }, width: { size: i === 0 ? 30 : 70, type: WidthType.PERCENTAGE }, children: [new Paragraph({ bidirectional: true, alignment: AlignmentType.RIGHT, children: [arRun(t, { bold: true, color: "FFFFFF" })] })] })) }),
        new TableRow({ cantSplit: true, children: ["قيمة عربية", "src/lib/finance.ts"].map((t, i) => new TableCell({ shading: { type: ShadingType.CLEAR, fill: i === 0 ? "EDF3F5" : "FFFFFF" }, margins: { top: 70, bottom: 70, left: 120, right: 120 }, width: { size: i === 0 ? 30 : 70, type: WidthType.PERCENTAGE }, children: [new Paragraph({ bidirectional: true, alignment: AlignmentType.RIGHT, children: [arRun(t)] })] })) }),
      ],
    })],
  }]);
}

// c) فهرس TOC
{
  await make("toc", [{
    properties: { type: SectionType.NEXT_PAGE, page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.UPPER_ROMAN } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, font: AR_FONT })] })] }) },
    children: [
      new Paragraph({ alignment: AlignmentType.CENTER, children: [arRun("المحتويات", { bold: true, size: 32 })] }),
      new TableOfContents("Table of Contents", { hyperlink: true, headingStyleRange: "1-2" }),
      new Paragraph({ children: [arRun("ملحوظة التحديث", { italics: true, size: 18, color: "888888" })] }),
    ],
  }, {
    properties: { type: SectionType.NEXT_PAGE, page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } } },
    children: [new Paragraph({ heading: HeadingLevel.HEADING_1, children: [arRun("جزء 1", { bold: true, size: 32 })] }), new Paragraph({ children: [arRun("نص عربي")] })],
  }]);
}

// d) ترويسة بحد سفلي + كود LTR + فقرة فارغة بعد جدول
{
  await make("misc", [{
    properties: { page: { size: pgSize, margin: pgMargin } },
    headers: { default: new Header({ children: [new Paragraph({ bidirectional: true, alignment: AlignmentType.RIGHT, border: { bottom: { style: BorderStyle.SINGLE, size: 2, color: "C8DDE2", space: 4 } }, children: [arRun("دليل تنفيذ", { size: 16, color: "8A9AA8" })] })] }) },
    children: [
      new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: allNoBorders, rows: [new TableRow({ children: [new TableCell({ shading: { type: ShadingType.CLEAR, fill: "F4F7FA" }, borders: { top: NB, bottom: NB, right: NB, left: { style: BorderStyle.SINGLE, size: 10, color: "1B6B7A" } }, margins: { top: 100, bottom: 100, left: 160, right: 140 }, children: [new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: "npm run backup:pg", size: 18, font: { ascii: "Courier New", hAnsi: "Courier New", cs: "Courier New" } })] })] })] })] }),
      new Paragraph({ children: [] }),
      new Paragraph({ bidirectional: true, children: [arRun("", {})] }),
    ],
  }]);
}
console.log("all made");
