/* ============================================================
   prod-readonly-verify.ts — تحقق قراءة-فقط معتمد من المالك (2026-12-02)
   برسالة operator 11:28 PM: read-only فقط، بدون أي كتابة/migration/حذف،
   والرد عدّادات وyes/no فقط — مفيش أسماء طلاب أو موبايلات أو أكواد.
   الرابط بينقرأ من scripts/check-supabase-conn.mjs ومتختفي من أي طباعة.

   الفحوصات:
   1) LoginThrottle موجود؟ (يعرف حالة الـmigration)
   2) عزل المستأجرين: طلاب/مستخدمين لكل سنتر (IDs مختصرة + عدّاد فقط) + صفوف يتيمة
   3) مستخدمي QAE التجريبيين وأدوارهم (حسابات موظفين اختبارية — مش بيانات طلاب)
   4) تغطية qrToken (نعم/لا — بدون أي قيم)
   التشغيل: npx tsx scripts/prod-readonly-verify.ts
   ============================================================ */
import { readFileSync } from "fs";
import pg from "pg";

function loadUrl(): string {
  // نفس طريقة check-supabase-conn.mjs بالظبط: ثلاثة ملفات سرية محلية (.dbpass/.dbhost/.dbref)
  // لا قيمة منهم بتتطبع في أي مكان — الباسورد معتم من كل الأخطاء
  const pass = readFileSync("scripts/.dbpass", "utf8").trim();
  const host = readFileSync("scripts/.dbhost", "utf8").trim();
  const ref = readFileSync("scripts/.dbref", "utf8").trim();
  if (!pass || !host || !ref) throw new Error("missing one of scripts/.dbpass|/.dbhost|/.dbref");
  return `postgresql://postgres.${ref}:${pass}@${host}`;
}

async function main() {
  const url = loadUrl();
  const safeUrl = url.replace(/:\/\/([^:]+):[^@]+@/, "://$1:***@").slice(0, 60);
  console.log(`target: ${safeUrl} (read-only)`);

  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  // طبقة أمان إضافية: أي معاملة بعد السطر ده لو جربت تكتب هتفشل
  await client.query("SET default_transaction_read_only = on");

  const one = async (sql: string): Promise<any> => (await client.query(sql)).rows[0];

  // 1) حالة الـmigration
  const t = await one(`SELECT to_regclass('"LoginThrottle"') AS t`);
  const throttleExists = !!t?.t;
  console.log(`\n[1] LoginThrottle table exists: ${throttleExists ? "YES" : "NO"}${throttleExists ? "" : "  → migration 003 NOT run yet"}`);

  // 2) عزل المستأجرين — عدّادات فقط، معرفات مختصرة مش أسماء
  const centers = await one(`SELECT COUNT(*)::int AS n FROM "Center"`);
  const perCenter = await client.query(
    `SELECT SUBSTRING(s."centerId", 1, 8) AS cid, COUNT(*)::int AS students
     FROM "Student" s GROUP BY s."centerId" ORDER BY students DESC LIMIT 8`
  );
  console.log(`\n[2] tenant isolation (counts only):`);
  console.log(`    centers total: ${centers.n}`);
  for (const r of perCenter.rows) console.log(`    center ${r.cid}…: ${r.students} students`);
  const orphanStudents = await one(
    `SELECT COUNT(*)::int AS n FROM "Student" s LEFT JOIN "Center" c ON c.id = s."centerId" WHERE c.id IS NULL`
  );
  const orphanUsers = await one(
    `SELECT COUNT(*)::int AS n FROM "User" u LEFT JOIN "Center" c ON c.id = u."centerId" WHERE c.id IS NULL`
  );
  console.log(`    students with no valid center (orphans): ${orphanStudents.n} → ${orphanStudents.n === 0 ? "OK" : "PROBLEM"}`);
  console.log(`    users with no valid center (orphans): ${orphanUsers.n} → ${orphanUsers.n === 0 ? "OK" : "PROBLEM"}`);

  // 3) حسابات QAE التجريبية (موظفين اختبار — أسماء مستخدمين وأدوار بس)
  const qae = await client.query(
    `SELECT username, role FROM "User" WHERE username ILIKE 'qae-%' ORDER BY username`
  );
  console.log(`\n[3] QAE test staff accounts: ${qae.rows.length}`);
  for (const r of qae.rows) console.log(`    ${r.username} — ${r.role}`);

  // 4) تغطية التوكنات — نعم/لا بدون أي قيم
  const badTokens = await one(
    `SELECT COUNT(*)::int AS n FROM "Student" WHERE "qrToken" IS NULL OR LENGTH("qrToken") < 32`
  );
  console.log(`\n[4] students missing a long qrToken: ${badTokens.n} → ${badTokens.n === 0 ? "OK (every card token present)" : "CHECK"}`);
  const totalStudents = await one(`SELECT COUNT(*)::int AS n FROM "Student"`);
  console.log(`    students total: ${totalStudents.n}`);

  await client.end();
  console.log("\nread-only verification complete — no writes performed.");
}

main().catch((e) => { console.error("FAILED:", e.message?.slice(0, 200)); process.exit(1); });
