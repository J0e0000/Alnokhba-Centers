/**
 * اختبار وحدة منطق الاستقبال النقي — من غير قاعدة بيانات.
 * يغطي: تحويلات HH:MM، تداخل الحصص (حالتا المدرسين المختلفين المتزامنين)،
 * الإحصائيات (القاعدة الذهبية: لم يُسجل ≠ غائب)، وتصنيف خيارات البحث الواحد.
 * التشغيل: npx tsx scripts/test_reception_unit.mjs
 */
import {
  hhmmToMin, rangesOverlap, isLiveNow, buildCardStats, markOverlaps, classifyOptions,
  RECEPTION_STATUSES, STATUS_LABEL_AR,
  windowsFromConfig, slotPhase, displayStatus, payStateFor, PAY_STATE_LABEL_AR,
  walkinRoleAllowed, walkinModeFrom,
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
check("العد الصحيح (§8: LATE التاريخي بيدخل في حاضر)", s1.present === 3 && s1.excused === 1 && s1.absent === 1);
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



// ─────────────── نوافذ الحضور (§2C) ───────────────
const w = windowsFromConfig(undefined);
check("نوافذ افتراضية: 30 قبل / 45 بعد / القادمة ظاهرة", w.earlyMin === 30 && w.lateMin === 45 && w.upcomingVisible === true);
check("نوافذ بحدود أمان (500 دقيقة → 240)", windowsFromConfig({ earlyMin: 500 }).earlyMin === 240);
check("نوافذ بقيمة تالفة → الافتراضي", windowsFromConfig({ earlyMin: "abc" }).earlyMin === 30);
check("متاح جوه النافذة [بداية−30 ، بداية+45]", slotPhase("12:00", "13:30", w, 12 * 60 + 10) === "AVAILABLE");
check("متاح في أول دقيقة من النافذة المبكرة", slotPhase("12:00", "13:30", w, 12 * 60 - 30) === "AVAILABLE");
check("قادم قبل النافذة", slotPhase("12:00", "13:30", w, 12 * 60 - 31) === "EARLY");
check("عدّت النافذة", slotPhase("12:00", "13:30", w, 12 * 60 + 46) === "GONE");
check("وقت تالف = GONE (أمان)", slotPhase("bad", "13:30", w, 600) === "GONE");
check("مفيش 30 دقيقة هاردكود: نافذة صفرية", slotPhase("12:00", "13:30", { earlyMin: 0, lateMin: 0, upcomingVisible: true }, 12 * 60) === "AVAILABLE" && slotPhase("12:00", "13:30", { earlyMin: 0, lateMin: 0, upcomingVisible: true }, 11 * 60 + 59) === "EARLY");

// ─────────────── إزالة «متأخر» من العرض (§8) ───────────────
check("LATE التاريخي بيتعرض حاضر", displayStatus("LATE") === "PRESENT");
check("الحالات التانية زي ما هي", displayStatus("PRESENT") === "PRESENT" && displayStatus("EXCUSED") === "EXCUSED" && displayStatus("ABSENT") === "ABSENT" && displayStatus(null) === "UNMARKED");

// ─────────────── حالة الدفع من الليدجر (§6/§7) ───────────────
check("لم يُسجل → NONE", payStateFor({ attStatus: null, charged: null, due: 0, paid: 0 }) === "NONE");
check("غائب/بعذر → NONE (مفيش تحميل متوقع)", payStateFor({ attStatus: "ABSENT", charged: 0, due: 0, paid: 0 }) === "NONE" && payStateFor({ attStatus: "EXCUSED", charged: 0, due: 0, paid: 0 }) === "NONE");
check("حاضر بتحميل صفر → معفى", payStateFor({ attStatus: "PRESENT", charged: 0, due: 0, paid: 0 }) === "EXEMPT");
check("مستحق ومفيش دفع → غير مدفوع", payStateFor({ attStatus: "PRESENT", charged: 5000, due: 5000, paid: 0 }) === "UNPAID");
check("دفع جزئي → جزئي", payStateFor({ attStatus: "PRESENT", charged: 5000, due: 5000, paid: 2000 }) === "PARTIAL");
check("دفع كامل → مدفوع", payStateFor({ attStatus: "PRESENT", charged: 5000, due: 5000, paid: 5000 }) === "PAID");
check("دفع زايد لسه مدفوع (مش سالب)", payStateFor({ attStatus: "PRESENT", charged: 5000, due: 5000, paid: 7000 }) === "PAID");
check("تسميات الدفع عربية كاملة", PAY_STATE_LABEL_AR.PAID === "مدفوع" && PAY_STATE_LABEL_AR.UNPAID === "غير مدفوع" && PAY_STATE_LABEL_AR.PARTIAL === "مدفوع جزئيًا" && PAY_STATE_LABEL_AR.EXEMPT === "معفى");

// ─────────────── سياسة الزائر (§9) ───────────────
check("الزائر: استقبال ومدير مسموحين افتراضيًا", walkinRoleAllowed("RECEPTIONIST", "MANAGER,RECEPTIONIST") && walkinRoleAllowed("MANAGER", "MANAGER,RECEPTIONIST"));
check("الزائر: مدرس مرفوض افتراضيًا", !walkinRoleAllowed("TEACHER", "MANAGER,RECEPTIONIST"));
check("الزائر: أدوار مخصصة + الافتراضي لما الـconfig ناقص", walkinRoleAllowed("manager", "manager") && !walkinRoleAllowed("teacher", "manager") && walkinRoleAllowed("MANAGER", undefined));
check("وضع الزائر: ASK افتراضي وONCE/PERMANENT سليمين", walkinModeFrom(undefined) === "ASK" && walkinModeFrom("ONCE") === "ONCE" && walkinModeFrom("PERMANENT") === "PERMANENT" && walkinModeFrom("garbage") === "ASK");

console.log(`\n━━━ النتيجة: ${pass}/${pass + fail} ━━━`);
process.exit(fail === 0 ? 0 : 1);
