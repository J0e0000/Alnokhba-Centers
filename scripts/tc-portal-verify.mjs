// TEMP verification: create a clearly-marked test student + portal session in the
// Teachers COPY db, verify the co-brand portal header live, then delete both.
// Usage: node scripts/tc-portal-verify.mjs create | cleanup
import { readFileSync } from "node:fs";
import pg from "pg";

const pass = readFileSync("scripts/.dbpass", "utf8").trim();
const ref = readFileSync("scripts/.dbref", "utf8").trim();
const host = readFileSync("scripts/.dbhost", "utf8").trim();
const url = `postgresql://postgres.${ref}:${encodeURIComponent(pass)}@${host}:6543/postgres`;

const STUDENT_ID = "cVERIFYteststudent000001";
const SESSION_TOKEN = "verify-portal-session-temp-token";
const CODE = "99999";

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();

if (process.argv[2] === "create") {
  await c.query(
    `INSERT INTO "Student" (id, "centerId", code, "qrToken", name, phone, status, "createdAt", "updatedAt")
     VALUES ($1, (SELECT id FROM "Center" WHERE slug='teachers-express'), $2, $3, $4, $5, 'ACTIVE', now(), now())
     ON CONFLICT (id) DO NOTHING`,
    [STUDENT_ID, CODE, "verify-qr-temp-token-" + Date.now(), "اختبار تحقق مؤقت", "01000000000"]
  );
  await c.query(
    `INSERT INTO "StudentPortalSession" (id, token, "studentId", "expiresAt")
     VALUES ($1, $2, $3, now() + interval '1 hour')
     ON CONFLICT (token) DO NOTHING`,
    ["cVERIFYtestsession0000001", SESSION_TOKEN, STUDENT_ID]
  );
  console.log("created: student", CODE, "+ session (1h)");
} else {
  await c.query(`DELETE FROM "StudentPortalSession" WHERE "studentId" = $1`, [STUDENT_ID]);
  const r = await c.query(`DELETE FROM "Student" WHERE id = $1 RETURNING code`, [STUDENT_ID]);
  console.log("cleanup done, deleted students:", r.rowCount);
}
await c.end();
