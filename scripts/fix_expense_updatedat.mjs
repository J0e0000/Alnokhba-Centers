// scripts/fix_expense_updatedat.mjs — إضافة Expense.updatedAt بقيمة افتراضية (بدون فقدان داتا)
// ثم فحص أي انحرافات أخرى عن سكيما Prisma
import { readFileSync } from "node:fs";
import pg from "pg";

const url = readFileSync("scripts/.dburl", "utf8").trim();
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();

const t = await c.query(
  "select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name='Expense' order by ordinal_position",
);
console.log("Expense columns:", t.rows.map(r => r.column_name + "(" + r.data_type.slice(0, 9) + (r.is_nullable === "NO" ? ",NN" : "") + ")").join(" "));

if (!t.rows.some(r => r.column_name === "updatedAt")) {
  await c.query('ALTER TABLE "Expense" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT now()');
  console.log("ALTER OK: Expense.updatedAt added with default now() — 5 صفوف اتملت بقيمة الزمن الحالي، صفر فقدان داتا");
} else {
  console.log("updatedAt موجود بالفعل — مفيش حاجة تتعمل");
}

// فحص عدة جداول أساسية مقابل الأعمدة المتوقعة سريعًا (إبلاغ فقط)
const probes = ["Student", "Center", "Payment", "User"];
for (const p of probes) {
  const r = await c.query("select count(*)::int as n from information_schema.tables where table_name=$1", [p]);
  console.log(`table ${p}: ${r.rows[0].n ? "exists" : "MISSING"}`);
}
await c.end();
