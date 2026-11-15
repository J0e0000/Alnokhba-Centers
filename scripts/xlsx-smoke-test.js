/**
 * Runtime smoke test for the reports xlsx builder's exceljs API usage.
 * Mirrors every exceljs call made by buildReportsXlsx in
 * src/app/api/reports/route.ts (views RTL+frozen, getCell font/fill/numFmt,
 * Column.width, writeBuffer) and re-opens the produced file to verify.
 * Run: node /home/z/my-project/scripts/xlsx-smoke-test.js
 */
const fs = require("fs");
const outPath = "/tmp/render/reports-xlsx-smoke.xlsx";

(async () => {
  const ExcelJS = require("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "AlNokhba Management";
  wb.created = new Date();

  const XLSX_ACCENT = "FF1B6B7A";
  const XLSX_SOFT = "FFE8F5F1";
  const HEADER_ROW = 7;
  const columns = [
    { key: "date", label: "اليوم", type: "date" },
    { key: "present", label: "الحضور", type: "number" },
    { key: "revenue", label: "إيراد الحصص", type: "money" },
    { key: "teacher", label: "نصيب المدرسين", type: "money" },
    { key: "note", label: "ملاحظة" },
  ];
  const rows = [
    { date: "2026-11-14", present: 12, revenue: 150000, teacher: 45000, note: "تجربة «عربي»" },
    { date: "2026-11-15", present: 9, revenue: 120000, teacher: 36000, note: null },
  ];
  const totals = { present: 21, revenue: 270000, teacher: 81000 };

  const ws = wb.addWorksheet("التقرير", {
    views: [{ rightToLeft: true, state: "frozen", ySplit: HEADER_ROW }],
  });

  ws.getRow(1).getCell(1).value = "التقرير الشهري";
  ws.getRow(1).getCell(1).font = { bold: true, size: 16, color: { argb: XLSX_ACCENT } };
  ws.getRow(2).getCell(1).value = "السنتر: نخبة";
  ws.getRow(2).getCell(1).font = { bold: true, size: 12 };
  ws.getRow(3).getCell(1).value = "الفترة: من 2026-11-01 إلى 2026-11-15";
  ws.getRow(3).getCell(1).font = { bold: true, size: 12 };
  ws.getRow(4).getCell(1).value = "تاريخ التوليد: 15/11/2026, 14:30 (توقيت القاهرة)";
  ws.getRow(4).getCell(1).font = { size: 11, color: { argb: "FF6B7280" } };
  ws.getRow(5).getCell(1).value = "اسم الموظف: أدمن المنصة";
  ws.getRow(5).getCell(1).font = { size: 11, color: { argb: "FF6B7280" } };

  const header = ws.getRow(HEADER_ROW);
  header.height = 24;
  columns.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.label;
    cell.font = { bold: true, size: 11, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_ACCENT } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });

  columns.forEach((c, i) => {
    ws.getColumn(i + 1).width =
      c.type === "money" ? 16 : c.type === "date" ? 13 : c.type === "number" ? 11
      : Math.min(Math.max(c.label.length + 6, 14), 36);
  });

  let rn = HEADER_ROW + 1;
  for (const r of rows) {
    const row = ws.getRow(rn++);
    columns.forEach((c, i) => {
      const v = r[c.key];
      const cell = row.getCell(i + 1);
      if (c.type === "money") {
        cell.value = v == null || v === "" ? null : Number(v) / 100;
        cell.numFmt = "#,##0.00;[Red]-#,##0.00";
      } else if (c.type === "number") {
        cell.value = v == null || v === "" ? null : Number(v);
        cell.numFmt = "#,##0";
      } else {
        cell.value = v == null ? "" : String(v);
      }
    });
  }

  if (Object.keys(totals).length > 0) {
    const trow = ws.getRow(rn + 1);
    trow.height = 22;
    columns.forEach((c, i) => {
      const cell = trow.getCell(i + 1);
      if (i === 0) cell.value = "الإجمالي";
      const t = totals[c.key];
      if (t !== undefined) {
        cell.value = c.type === "money" ? Number(t) / 100 : Number(t);
        if (c.type === "money") cell.numFmt = "#,##0.00;[Red]-#,##0.00";
        else if (c.type === "number") cell.numFmt = "#,##0";
      }
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_SOFT } };
    });
  }

  const buffer = (await wb.xlsx.writeBuffer());
  fs.mkdirSync(require("path").dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(buffer));
  console.log("written:", outPath, fs.statSync(outPath).size, "bytes");

  // reopen + verify
  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.load(fs.readFileSync(outPath));
  const ws2 = wb2.getWorksheet("التقرير");
  console.log("sheet name ok:", !!ws2);
  console.log("rightToLeft:", ws2.views[0].rightToLeft, "| frozen ySplit:", ws2.views[0].ySplit);
  console.log("header cell (7,3):", JSON.stringify(ws2.getRow(7).getCell(3).value), "fill:", ws2.getRow(7).getCell(3).fill.fgColor.argb);
  console.log("data money (8,3):", ws2.getRow(8).getCell(3).value, "numFmt:", ws2.getRow(8).getCell(3).numFmt);
  console.log("totals (10,1):", ws2.getRow(10).getCell(1).value, "| (10,3):", ws2.getRow(10).getCell(3).value);
  console.log("null cell (9,5):", JSON.stringify(ws2.getRow(9).getCell(5).value));
  console.log("SMOKE OK");
})().catch((e) => { console.error("SMOKE FAILED:", e); process.exit(1); });
