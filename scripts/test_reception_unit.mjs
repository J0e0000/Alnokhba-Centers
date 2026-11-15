/**
 * اختبار وحدة منطق الاستقبال النقي — من غير قاعدة بيانات.
 * يغطي: تحويلات HH:MM، تداخل الحصص (حالتا المدرسين المختلفين المتزامنين)،
 * الإحصائيات (القاعدة الذهبية: لم يُسجل ≠ غائب)، وتصنيف خيارات البحث الواحد.
 * التشغيل: npx tsx scripts/test_reception_unit.mjs
 */
import {
  hhmmToMin, rangesOverlap, isLiveNow, buildCardStats, markOverlaps, classifyOptions,
  RECEPTION_STATUSES, STATUS_LABEL_AR,
} from "../src/lib/reception-core.ts";

let pass = 0, fail = 0;
function check(label, cond, extra = "") {
  console.log(`${cond ? "✅" : "❌"} ${label}${cond ? "" : " — " + extra}`);
  if (cond) pass++; else fail++;
}

// ─────────────── hhmmToMin ───────────────
check("10:00 = 600 دقيقة", hhmmToMin("10:00") === 600);
check("14:30 = 870 دقيقة", hhmmToMin("14:30") === 870);
check("تنسيق غلط = NaN", Number.isNaN(hhmmToMin("25:99")) && Number.isNaN(hhmmToMin("bad")));

// ─────────────── تداخل الحصص ───────────────
check("10:00-11:30 يتداخل مع 10:30-12:00", rangesOverlap("10:00", "11:30", "10:30", "12:00"));
check("10:00-11:30 ميتداخلش مع 11:30-13:00 (المس نهاية)", !rangesOverlap("10:00", "11:30", "11:30", "13:00"));
check("حصتان متطابقتان بالوقت متداخلتان", rangesOverlap("10:00", "11:30", "10:00", "11:30"));
check("وقت ناقص = لا تداخل (أمان)", !rangesOverlap("bad", "11:30", "10:00", "11:30"));

// ─────────────── جارية الآن (هامش 15 دقيقة) ───────────────
check("جارية داخل المدة", isLiveNow("10:00", "11:30", 10 * 60 + 30));
check("جارية في هامش الـ15 دقيقة", isLiveNow("10:00", "11:30", 11 * 60 + 40));
check("مش جارية بعد الهامش", !isLiveNow("10:00", "11:30", 11 * 60 + 46));
check("مش جارية قبل البداية", !isLiveNow("10:00", "11:30", 9 * 60 + 59));

// ─────────────── الإحصائيات — لم يُسجل ≠ غائب ───────────────
const s0 = buildCardStats(30, []);
check("30 مسجل وصفر رصد: unmarked=30 وabsent=0", s0.unmarked === 30 && s0.absent === 0 && s0.total === 30);
const s1 = buildCardStats(30, [
  { status: "PRESENT" }, { status: "PRESENT" }, { status: "LATE" },
  { status: "EXCUSED" }, { status: "ABSENT" }, { status: "WEIRD" },
]);
check("العد الصحيح للحالات", s1.present === 2 && s1.late === 1 && s1.excused === 1 && s1.absent === 1);
check("المتبقي بلا رصد = 24 (الحالة المجهولة مااتحسبتش)", s1.unmarked === 24);
check("حالة ABSENT صريحة بتتحسب غائب", buildCardStats(1, [{ status: "ABSENT" }]).absent === 1);
const s2 = buildCardStats(0, []);
check("مجموعة فاضية: كله أصفار", s2.total === 0 && s2.unmarked === 0);

// ─────────────── تعليم التداخل ───────────────
const opts = [
  { id: "A", startTime: "10:00", endTime: "11:30" },
  { id: "B", startTime: "10:00", endTime: "11:30" },
  { id: "C", startTime: "12:00", endTime: "13:30" },
];
const ov = markOverlaps(opts);
check("A متداخلة مع B بس", JSON.stringify(ov.get("A")) === JSON.stringify(["B"]));
check("B متداخلة مع A بس", JSON.stringify(ov.get("B")) === JSON.stringify(["A"]));
check("C مالهاش تداخل", ov.get("C").length === 0);

// ─────────────── تصنيف البحث الواحد ───────────────
check("ولا خيار = NONE_TODAY", classifyOptions([]) === "NONE_TODAY");
check("خيار واحد صالح = UNIQUE", classifyOptions([{ id: "x", alreadyAttended: false }]) === "UNIQUE");
check("خياران صالحان = MULTIPLE", classifyOptions([{ id: "x", alreadyAttended: false }, { id: "y", alreadyAttended: false }]) === "MULTIPLE");
check("كل الخيارات متحضرة = DONE_TODAY", classifyOptions([{ id: "x", alreadyAttended: true }, { id: "y", alreadyAttended: true }]) === "DONE_TODAY");
check("خيار متحضر + صالح = UNIQUE (المتحضر مش بيمنع التسجيل في التاني)", classifyOptions([{ id: "x", alreadyAttended: true }, { id: "y", alreadyAttended: false }]) === "UNIQUE");

// ─────────────── التسميات ───────────────
check("الحالات الأربع معرفة", RECEPTION_STATUSES.join() === "PRESENT,LATE,EXCUSED,ABSENT");
check("تسميات عربية كاملة", STATUS_LABEL_AR.ABSENT === "غائب" && STATUS_LABEL_AR.UNMARKED === "لم يُسجل");

console.log(`\n━━━ النتيجة: ${pass}/${pass + fail} ━━━`);
process.exit(fail === 0 ? 0 : 1);
