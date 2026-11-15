/**
 * تحقق منطق الاحتفاظ (retention) في postgres-backup.mts — من غير قاعدة بيانات.
 * بيقرأ بلوك الاحتفاظ الحرفي من سورس السكريبت نفسه ( بين علامتين ) وينفّذه على مجلد مؤقت
 * فيه ملفات وهمية بأعمار مختلفة، ويتأكد إن:
 *   1) الدامب الأقدم من 30 يوم + ملف الـ .sha256 بتاعه اتمسحوا
 *   2) الدامب الجديد وأي ملف تاني (latest-status.json) ملمستهمش
 *   3) العداد retentionDeleted = 2 (دامب + sha256)
 *   4) NK_BACKUP_RETENTION_DAYS=7 بيغيّر العتبة فعلاً
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, statSync, existsSync, utimesSync } from "node:fs";
import path from "node:path";

const src = readFileSync(path.join(process.cwd(), "scripts", "backup", "postgres-backup.mts"), "utf8");
const START = "const retentionDays = (() => {";
const END = "retentionDeleted++;\n  }";
const s = src.indexOf(START);
const e = src.indexOf(END, s);
if (s < 0 || e < 0) throw new Error("مش لاقي بلوك الاحتفاظ في السورس — السكريبت اتغير؟");
const block = src.slice(s, e + END.length);

function runBlock(dir: string, env?: string): number {
  if (env !== undefined) process.env.NK_BACKUP_RETENTION_DAYS = env; else delete process.env.NK_BACKUP_RETENTION_DAYS;
  const fn = new Function("outDir", "readdirSync", "statSync", "rmSync", "existsSync", "path", block + "\nreturn retentionDeleted;");
  return fn(dir, readdirSync, statSync, rmSync, existsSync, path);
}

function makeDir(): string {
  const dir = path.join("/tmp", `retention-verify-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}
function put(dir: string, name: string, ageDays: number): void {
  const p = path.join(dir, name);
  writeFileSync(p, `fake ${name}\n`);
  const t = new Date(Date.now() - ageDays * 24 * 60 * 60 * 1000);
  utimesSync(p, t, t);
}

// ─── حالة 1: الافتراضي 30 يوم ───
const d1 = makeDir();
put(d1, "nokhba-pg-2026-09-01T00-00-00.sql", 40);
put(d1, "nokhba-pg-2026-09-01T00-00-00.sql.sha256", 40);
put(d1, "nokhba-pg-2026-11-13T00-00-00.sql", 2);
put(d1, "latest-status.json", 0);
put(d1, "nokhba-pg-2026-11-13T00-00-00.sql.sha256", 2); // sha لدامب جديد — يفضل موجود
const c1 = runBlock(d1);
const left1 = readdirSync(d1).sort();
const ok1 = c1 === 2
  && !existsSync(path.join(d1, "nokhba-pg-2026-09-01T00-00-00.sql"))
  && !existsSync(path.join(d1, "nokhba-pg-2026-09-01T00-00-00.sql.sha256"))
  && existsSync(path.join(d1, "nokhba-pg-2026-11-13T00-00-00.sql"))
  && existsSync(path.join(d1, "nokhba-pg-2026-11-13T00-00-00.sql.sha256"))
  && existsSync(path.join(d1, "latest-status.json"));
console.log(`[30 يوم] deleted=${c1} remaining=${JSON.stringify(left1)} → ${ok1 ? "PASS" : "FAIL"}`);

// ─── حالة 2: NK_BACKUP_RETENTION_DAYS=7 ───
const d2 = makeDir();
put(d2, "nokhba-pg-2026-11-05T00-00-00.sql", 10); // أقدم من 7 → يتسحب
put(d2, "nokhba-pg-2026-11-05T00-00-00.sql.sha256", 10);
put(d2, "nokhba-pg-2026-11-13T00-00-00.sql", 2);  // أحدث من 7 → يفضل
put(d2, "latest-status.json", 0);
const c2 = runBlock(d2, "7");
const ok2 = c2 === 2
  && !existsSync(path.join(d2, "nokhba-pg-2026-11-05T00-00-00.sql"))
  && existsSync(path.join(d2, "nokhba-pg-2026-11-13T00-00-00.sql"))
  && existsSync(path.join(d2, "latest-status.json"));
console.log(`[7 يوم env override] deleted=${c2} remaining=${JSON.stringify(readdirSync(d2).sort())} → ${ok2 ? "PASS" : "FAIL"}`);

// ─── حالة 3: env غلط (abc) → يرجع لـ 30 ───
const d3 = makeDir();
put(d3, "nokhba-pg-2026-09-01T00-00-00.sql", 40);
put(d3, "nokhba-pg-2026-10-10T00-00-00.sql", 36); // أقدم من 30؟ لأ — 36 يوم أيوه أقدم… لأ، 36 > 30 يتسحب
put(d3, "nokhba-pg-2026-11-13T00-00-00.sql", 2);
const c3 = runBlock(d3, "abc");
const ok3 = c3 === 2 && existsSync(path.join(d3, "nokhba-pg-2026-11-13T00-00-00.sql"));
console.log(`[env=abc → fallback 30] deleted=${c3} → ${ok3 ? "PASS" : "FAIL"}`);

// ─── حالة 4: مفيش ملفات قديمة → صفر حذف (سلوك السيلف تست الطبيعي) ───
const d4 = makeDir();
put(d4, "nokhba-pg-2026-11-15T00-00-00.sql", 0);
put(d4, "latest-status.json", 0);
const c4 = runBlock(d4);
const ok4 = c4 === 0 && readdirSync(d4).length === 2;
console.log(`[مفيش قديم] deleted=${c4} → ${ok4 ? "PASS" : "FAIL"}`);

rmSync(d1, { recursive: true, force: true });
rmSync(d2, { recursive: true, force: true });
rmSync(d3, { recursive: true, force: true });
rmSync(d4, { recursive: true, force: true });

if (ok1 && ok2 && ok3 && ok4) {
  console.log("\n✅ RETENTION LOGIC PASS — البلوك الحرفي من postgres-backup.mts شغال صح في الحالات الأربعة");
} else {
  console.error("\n❌ RETENTION LOGIC FAIL");
  process.exit(1);
}
