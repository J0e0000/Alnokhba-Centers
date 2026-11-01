// Probe the DB referenced by scripts/.dbref — confirm it's the Teachers copy DB (read-only)
import { readFileSync } from "node:fs";
import pg from "pg";

const pass = readFileSync("scripts/.dbpass", "utf8").trim();
const ref = readFileSync("scripts/.dbref", "utf8").trim();
const host = readFileSync("scripts/.dbhost", "utf8").trim();
const url = `postgresql://postgres.${ref}:${encodeURIComponent(pass)}@${host}:6543/postgres`;

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();

const centers = await c.query(
  'SELECT id, name, slug, status, length(logo) AS logo_len, "primaryColor" FROM "Center"'
);
console.log("Centers:", JSON.stringify(centers.rows, null, 1));

const doms = await c.query('SELECT domain, verified, "centerId" FROM "TenantDomain"');
console.log("TenantDomains:", JSON.stringify(doms.rows, null, 1));

const users = await c.query('SELECT username, role, "centerId" FROM "User" ORDER BY "createdAt" LIMIT 8');
console.log("Users:", JSON.stringify(users.rows, null, 1));

const counts = await c.query({
  text: 'SELECT (SELECT count(*) FROM "Student") students, (SELECT count(*) FROM "Teacher") teachers, (SELECT count(*) FROM "Group") groups',
});
console.log("Counts:", JSON.stringify(counts.rows[0]));

await c.end();
