// Update the Teachers copy DB center logo with the new uploaded artwork
// (branding/teachers/center-logo-256.png → data URL) — copy DB only.
import { readFileSync } from "node:fs";
import pg from "pg";

const pass = readFileSync("scripts/.dbpass", "utf8").trim();
const ref = readFileSync("scripts/.dbref", "utf8").trim();
const host = readFileSync("scripts/.dbhost", "utf8").trim();
const url = `postgresql://postgres.${ref}:${encodeURIComponent(pass)}@${host}:6543/postgres`;

const b64 = readFileSync("branding/teachers/center-logo-256.png").toString("base64");
const dataUrl = `data:image/png;base64,${b64}`;
console.log(`new data URL length: ${dataUrl.length}`);

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
const before = await c.query(`SELECT id, name, length(logo) AS len FROM "Center" WHERE slug = 'teachers-express'`);
console.log("before:", JSON.stringify(before.rows[0]));
const r = await c.query(
  `UPDATE "Center" SET logo = $1, "updatedAt" = now() WHERE slug = 'teachers-express' RETURNING id, name, length(logo) AS len`,
  [dataUrl]
);
console.log("after:", JSON.stringify(r.rows[0]));
await c.end();
