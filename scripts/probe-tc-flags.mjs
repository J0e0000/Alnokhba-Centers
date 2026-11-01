// Check CenterCapability flags (site_*) on the Teachers copy DB — why is site enroll disabled?
import { readFileSync } from "node:fs";
import pg from "pg";

const pass = readFileSync("scripts/.dbpass", "utf8").trim();
const ref = readFileSync("scripts/.dbref", "utf8").trim();
const host = readFileSync("scripts/.dbhost", "utf8").trim();
const url = `postgresql://postgres.${ref}:${encodeURIComponent(pass)}@${host}:6543/postgres`;

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();

const caps = await c.query(
  'SELECT key, enabled, "centerId" FROM "CenterCapability" ORDER BY key'
);
console.log("Capabilities:", JSON.stringify(caps.rows, null, 1));

const centers = await c.query('SELECT id, name, slug FROM "Center"');
console.log("Centers:", JSON.stringify(centers.rows, null, 1));

const staff = await c.query(
  'SELECT username, role, status FROM "User" WHERE role IN (\'RECEPTIONIST\', \'MANAGER\', \'ADMIN\') ORDER BY role LIMIT 10'
);
console.log("Cashier/Manager users:", JSON.stringify(staff.rows, null, 1));

await c.end();
