// Probe CodeType usage in the DB referenced by scripts/.dbref (read-only)
import { readFileSync } from "node:fs";
import pg from "pg";

const pass = readFileSync("scripts/.dbpass", "utf8").trim();
const ref = readFileSync("scripts/.dbref", "utf8").trim();
const host = readFileSync("scripts/.dbhost", "utf8").trim();
const url = `postgresql://postgres.${ref}:${encodeURIComponent(pass)}@${host}:6543/postgres`;

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();

const centers = await c.query('SELECT id, name FROM "Center"');
console.log("Centers:", JSON.stringify(centers.rows));

const tables = await c.query(
  "SELECT count(*) AS has_table FROM information_schema.tables WHERE table_name = 'CodeType'"
);
console.log("CodeType table exists:", tables.rows[0].has_table === "1");

if (tables.rows[0].has_table === "1") {
  const types = await c.query('SELECT id, name, price, "isActive" FROM "CodeType"');
  console.log("CodeTypes:", JSON.stringify(types.rows));
  const sales = await c.query("SELECT count(*) AS n FROM \"CodeSale\"");
  console.log("CodeSales:", sales.rows[0].n);
}

await c.end();
