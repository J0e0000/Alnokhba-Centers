// scripts/dbauth_matrix.mjs — جرّب تركيبات اتصال Postgres الجديدة (مخرجات masked بالكامل)
// يقرأ scripts/.dbpass (نسخة URL-encoded) + scripts/.dbref — بدون طباعة أي سر
import { readFileSync } from "node:fs";
import pg from "pg";

const passEnc = readFileSync("scripts/.dbpass", "utf8").trim(); // percent-encoded
const ref = readFileSync("scripts/.dbref", "utf8").trim();

const combos = [
  { label: "pooler-5432 user=postgres.<ref>", host: `aws-0-eu-west-2.pooler.supabase.com`, port: 5432, user: `postgres.${ref}` },
  { label: "direct-5432  user=postgres",      host: `db.${ref}.supabase.co`,             port: 5432, user: "postgres" },
  { label: "pooler-6543 user=postgres.<ref>", host: `aws-0-eu-west-2.pooler.supabase.com`, port: 6543, user: `postgres.${ref}` },
];

function mask(s) { return String(s).replace(passEnc, "***").replace(/[pY3v$w9FW/iK#cK]{6,}/g, (m) => (m.includes("@") ? m : "***")); }

for (const c of combos) {
  const url = `postgresql://${c.user}:${passEnc}@${c.host}:${c.port}/postgres`;
  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 12000 });
  try {
    await client.connect();
    const r = await client.query("select current_database() as db, version() as v");
    const t = await client.query("select count(*)::int as n from information_schema.tables where table_schema='public'");
    console.log(`OK   [${c.label}] db=${r.rows[0].db} public_tables=${t.rows[0].n} pg=${(r.rows[0].v.match(/PostgreSQL ([\d.]+)/) || ["", "?"])[1]}`);
  } catch (e) {
    console.log(`FAIL [${c.label}] ${mask(e.message).slice(0, 160)}`);
  } finally {
    try { await client.end(); } catch {}
  }
}
