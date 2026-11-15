/**
 * اختبار وحدة منطق المعفويات النقي (spec §8.5) — من غير قاعدة بيانات.
 * يغطي: الأولوية (GROUP > SUBJECT > ALL)، نوافذ السريان، الحساب (PERCENT/FIXED)،
 * الحماية من السالب، وتعادل الأولوية بالأحدث.
 */
import { pickExemption, applyExemption, chargeReasonWithExemption } from "../src/lib/finance-exemption.ts";

let pass = 0, fail = 0;
function check(label, cond) {
  console.log(`${cond ? "✅" : "❌"} ${label}`);
  if (cond) pass++; else fail++;
}

const mk = (over = {}) => ({
  id: "x", scope: "ALL", groupId: null, subjectId: null, kind: "PERCENT", value: 50,
  startsOn: null, endsOn: null, reason: "سبب", status: "ACTIVE", createdAt: new Date("2026-01-01"),
  ...over,
});

// ─── 1) الأولوية: GROUP > SUBJECT > ALL ───
const rows = [
  mk({ id: "all", scope: "ALL", value: 20 }),
  mk({ id: "subj", scope: "SUBJECT", subjectId: "s1", value: 50 }),
  mk({ id: "grp", scope: "GROUP", groupId: "g1", value: 100 }),
];
check("GROUP بيفوز على الكل", pickExemption(rows, { groupId: "g1", subjectId: "s1", date: "2026-11-15" })?.id === "grp");
check("SUBJECT بيفوز على ALL", pickExemption(rows, { groupId: "g2", subjectId: "s1", date: "2026-11-15" })?.id === "subj");
check("ALL بيطابق أي حصة", pickExemption(rows, { groupId: "g2", subjectId: "s2", date: "2026-11-15" })?.id === "all");
check("مفيش مطابقة → null", pickExemption([
  mk({ id: "g-only", scope: "GROUP", groupId: "g9" }),
], { groupId: "g1", date: "2026-11-15" }) === null);

// ─── 2) نوافذ السريان ───
const windowed = [mk({ id: "w", scope: "ALL", startsOn: "2026-11-01", endsOn: "2026-11-30" })];
check("جوه النافذة يطبق", pickExemption(windowed, { date: "2026-11-15" })?.id === "w");
check("قبل النافذة مابتطبقش", pickExemption(windowed, { date: "2026-10-31" }) === null);
check("بعد النافذة مابتطبقش", pickExemption(windowed, { date: "2026-12-01" }) === null);
check("حد النافذة شامل (اليوم الأخير)", pickExemption(windowed, { date: "2026-11-30" })?.id === "w");
check("حصة من غير تاريخ + إعفاء بنافذة → مابتطبقش (أمان)", pickExemption(windowed, { date: null }) === null);
check("إعفاء مفتوح بدون تاريخ حصة يطبق", pickExemption([mk()], { date: null })?.id === "x");

// ─── 3) الحالة ───
check("REVOKED مابتطبقش", pickExemption([mk({ status: "REVOKED" })], { date: "2026-11-15" }) === null);

// ─── 4) التعادل بالأحدث ───
const tied = [
  mk({ id: "old", createdAt: new Date("2026-01-01") }),
  mk({ id: "new", createdAt: new Date("2026-06-01") }),
];
check("نفس الأولوية → الأحدث يفوز", pickExemption(tied, { date: "2026-11-15" })?.id === "new");

// ─── 5) الحساب ───
check("PERCENT 50% على 5000 = 2500", applyExemption(5000, { kind: "PERCENT", value: 50 }) === 2500);
check("PERCENT 100% = صفر", applyExemption(5000, { kind: "PERCENT", value: 100 }) === 0);
check("PERCENT نادرة تقرب صح", applyExemption(333, { kind: "PERCENT", value: 33 }) === Math.round(333 * 0.67));
check("FIXED 500 قرش على 2000 = 1500", applyExemption(2000, { kind: "FIXED", value: 500 }) === 1500);
check("FIXED أكبر من السعر = صفر (مفيش سالب)", applyExemption(300, { kind: "FIXED", value: 9999 }) === 0);
check("PERCENT >100 بتتقفل على 100", applyExemption(1000, { kind: "PERCENT", value: 150 }) === 0);
check("مفيش إعفاء = السعر زي ما هو", applyExemption(5000, null) === 5000);
check("سعر صفر يفضل صفر", applyExemption(0, { kind: "FIXED", value: 100 }) === 0);

// ─── 6) سبب القيد ───
check("من غير إعفاء = السبب الأصلي", chargeReasonWithExemption("حصة رياضيات", null) === "حصة رياضيات");
const r = chargeReasonWithExemption("حصة رياضيات", mk({ kind: "FIXED", value: 500, reason: "حالة اجتماعية" }));
check("سبب القيد بيضم نوع وقيمة المعفى وسببه", r.includes("5 ج") && r.includes("حالة اجتماعية"));
const r2 = chargeReasonWithExemption("حصة رياضيات", mk({ kind: "PERCENT", value: 50, reason: "متفوق" }));
check("النسبة بتظهر في سبب القيد", r2.includes("50%") && r2.includes("متفوق"));

console.log(`\nالمجموع: ${pass}/${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
