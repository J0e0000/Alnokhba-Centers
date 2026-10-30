// scripts/check-supabase-conn.mjs — فحص اتصال Supabase بدون طباعة أي سر
// يقرأ scripts/.dbpass + scripts/.dbhost + scripts/.dbref ويبني الـ URL داخلياً.
// المخرجات masked — أي ظهور للباسورد في رسالة خطأ بيتستبدل بـ ***.
import { readFileSync } from "node:fs";
import pg from "pg";

const pass = readFileSync("scripts/.dbpass", "utf8").trim();
const host = readFileSync("scripts/.dbhost", "utf8").trim();
const ref = readFileSync("scripts/.dbref", "utf8").trim();
// Session pooler :5432 — username = postgres.<ref> على Supavisor
const url = `postgresql://postgres.${ref}:${pass}@${host}:5432/postgres`;

const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
try {
  await client.connect();
  const r = await client.query("select current_database() as db");
  const t = await client.query(
    "select count(*)::int as n from information_schema.tables where table_schema='public'",
  );
  const s = await client.query(
    "select count(*)::int as centers from \"Center\"",
  ).catch(() => null);
  console.log("OK connected db=" + r.rows[0].db + " public_tables=" + t.rows[0].n +
    (s ? " centers=" + s.rows[0].centers : ""));
} catch (e) {
  const msg = String((e && e.message) || e).split(pass).join("***");
  console.log("FAIL " + msg);
} finally {
  try { await client.end(); } catch {}
}
