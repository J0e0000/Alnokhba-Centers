// اختبار حي end-to-end للفتح التلقائي لحصة اليوم (scan autoRoute) — الإنتاج / سنتر QAE
// السيناريو: مجموعة جديدة معزولة + slot النهارده (بدون مدرس/قاعة = صفر تعارضات)
// + طالب متسجل فيها → أول مسح لازم يفتح الحصة لوحدها (autoOpened) ويوّجهه لها.
// التنظيف: إلغاء الحصة + أرشفة الطالب + مسح الـ slot + تعطيل المجموعة.
const BASE = "https://alnokhba-centers-nine.vercel.app";
const results = [];
function ok(name, cond, detail = "") {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? "PASS" : "FAIL"} — ${name}${detail ? ` | ${detail}` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cookiesFrom(res) {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}
async function api(path, opts = {}, cookie = "") {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
    signal: AbortSignal.timeout(30000),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, cookie: cookiesFrom(res) };
}

// ================= 1) دخول الموظف =================
const login = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "qae-mgr-99", password: "Qae#2026" }) });
const staffCookie = login.cookie;
ok("دخول الموظف 200", login.status === 200 && !!staffCookie, `status=${login.status}`);
if (!staffCookie) process.exit(1);

// ================= 2) أساس العزل: مجموعة جديدة =================
const acad = await api("/api/academics", {}, staffCookie);
const gradeId = acad.json.grades?.[0]?.id ?? null;
const subjectId = acad.json.subjects?.[0]?.id ?? null;
ok("أساس: مرحلة + مادة موجودين", !!gradeId && !!subjectId, `grades=${acad.json.grades?.length} subjects=${acad.json.subjects?.length}`);

const gname = `اختبار فتح تلقائي ${Date.now() % 100000}`;
const g = await api("/api/academics", {
  method: "POST",
  body: JSON.stringify({ type: "group", name: gname, gradeId, subjectId, price: 25, teacherPercent: 50 }),
}, staffCookie);
const groupId = g.json.group?.id ?? null;
ok("إنشاء مجموعة العزل 201", g.status === 201 && !!groupId, `status=${g.status} err=${g.json.error ?? "-"}`);

// ================= 3) slot النهارده (بدون مدرس/قاعة) =================
const cairoNow = new Date(new Date().toLocaleString("en-US", { timeZone: "Africa/Cairo" }));
const dow = cairoNow.getDay();
const slotRes = await api("/api/schedule", {
  method: "POST",
  body: JSON.stringify({ groupId, dayOfWeek: dow, startTime: "09:00", endTime: "10:30", room: "" }),
}, staffCookie);
let slotId = slotRes.json.slot?.id ?? slotRes.json.id ?? null;
if (!slotId) {
  const sl = await api("/api/schedule", {}, staffCookie);
  const slots = sl.json.slots ?? sl.json.schedule ?? [];
  slotId = slots.find((s) => s.groupId === groupId)?.id ?? null;
}
ok("إنشاء slot النهارده 201", slotRes.status === 201 && !!slotId, `status=${slotRes.status} id=${!!slotId} err=${slotRes.json.error ?? "-"}`);

// ================= 4) الطالب المتسجل في المجموعة =================
const phone = `0100${Math.floor(1000000 + Math.random() * 8999999)}`.slice(0, 11);
const st = await api("/api/students", {
  method: "POST",
  body: JSON.stringify({
    name: "طالب فتح تلقائي", phone, gradeId, groupIds: [groupId],
    parentName: "ولي اختبار", parentPhone: `0110${Math.floor(1000000 + Math.random() * 8999999)}`.slice(0, 11),
  }),
}, staffCookie);
const stud = st.json.student ?? {};
ok("إنشاء الطالب 201 (متسجل في المجموعة)", st.status === 201 && !!stud.code && !!stud.id, `status=${st.status} code=${stud.code} err=${st.json.error ?? "-"}`);

// ================= 5) المسح — مع انتظار الـ deploy (اقصى ~10 دقايق) =================
// الكود القديم بيرجع hint «لو حصته لسه ما فتحتش، افتحها من الجدول فوق» — الجديد بيرجع autoOpened
let scan = null;
const t0 = Date.now();
while (Date.now() - t0 < 10 * 60_000) {
  scan = await api("/api/attendance/scan", { method: "POST", body: JSON.stringify({ query: stud.code, autoRoute: true }) }, staffCookie);
  if (scan.json?.autoOpened?.length) break;
  const msg = String(scan.json?.autoHint?.message ?? "");
  if (!msg.includes("ما فتحتش")) break; // غلطة تانية مش انتظار deploy — خرجنا
  console.log(`الكود لسه مش منشور (${Math.round((Date.now() - t0) / 1000)}s) — إعادة محاولة بعد 30s...`);
  await sleep(30_000);
}
const ao = scan.json?.autoOpened ?? [];
ok("المسح فتح حصة اليوم تلقائي (autoOpened بالاسم)", ao.length === 1 && ao[0].groupName === gname,
  JSON.stringify(ao) || JSON.stringify(scan.json?.autoHint ?? scan.json).slice(0, 160));
ok("التوجيه: الحصة OPEN + الطالب مسجل فيها (UNIQUE)", scan.json?.session?.status === "OPEN" && scan.json?.registered === true,
  `sessionStatus=${scan.json?.session?.status} registered=${scan.json?.registered} route=${scan.json?.route}`);
ok("الكارت أخضر (جاهز للتسجيل الفوري)", scan.json?.status === "GREEN", `status=${scan.json?.status}`);

// ================= 6) تسجيل فعلي ثم مسح تاني → «متسجل من قبل» =================
if (scan.json?.session?.id && scan.json?.student?.id) {
  const mark = await api("/api/attendance/mark", {
    method: "POST",
    body: JSON.stringify({ studentId: scan.json.student.id, sessionId: scan.json.session.id, status: "PRESENT", method: "MANUAL", idemKey: `e2e-autoopen-${Date.now()}` }),
  }, staffCookie);
  ok("تسجيل حضور فعلي في الحصة المتفتحة 200", mark.status === 200, `status=${mark.status} err=${mark.json.error ?? "-"}`);

  const scan2 = await api("/api/attendance/scan", { method: "POST", body: JSON.stringify({ query: stud.code, autoRoute: true }) }, staffCookie);
  ok("مسح تاني بعد التسجيل → متسجل من قبل (بدون ازدواج)", scan2.json?.alreadyAttended === true,
    `already=${scan2.json?.alreadyAttended} autoOpened=${scan2.json?.autoOpened?.length ?? 0}`);
} else {
  ok("تسجيل حضور فعلي (تخطي — مفيش session)", false, "scan مارجعش session");
}

// ================= 7) الحصة المتفتحة ظاهرة في قايمة النهارده =================
const todayCairo = cairoNow.toLocaleDateString("en-CA");
const sess = await api(`/api/sessions?date=${todayCairo}`, {}, staffCookie);
const mine = (sess.json.sessions ?? []).find((s) => s.groupName === gname);
ok("الحصة المتفتحة تلقائي موجودة OPEN في قايمة النهارده", mine?.status === "OPEN", `found=${!!mine} status=${mine?.status}`);

// ================= 8) باندل البورتال فيه كود الـ lightbox =================
{
  const html = await (await fetch(`${BASE}/portal`, { signal: AbortSignal.timeout(30000) })).text();
  const chunks = [...new Set([...html.matchAll(/\/_next\/static\/[^"']+\.js/g)].map((m) => m[0]))];
  let found = false;
  for (const c of chunks.slice(0, 40)) {
    const js = await (await fetch(BASE + c, { signal: AbortSignal.timeout(30000) })).text();
    if (js.includes("اسحب لتحت للإغلاق") && js.includes("قفل عارض الصورة")) { found = true; break; }
  }
  ok("باندل البورتال المنشور فيه ImageLightbox", found, `chunks=${chunks.length}`);
}

// ================= 9) تنظيف كامل =================
console.log("— تنظيف —");
if (mine?.id) {
  const c = await api(`/api/sessions/${mine.id}`, { method: "POST", body: JSON.stringify({ action: "cancel", reason: "تنظيف اختبار الفتح التلقائي الآلي" }) }, staffCookie);
  ok("تنظيف: إلغاء الحصة", c.status === 200 || /متلغاة/.test(String(c.json.error)), `status=${c.status}`);
}
if (stud.id) {
  const a = await api(`/api/students/${stud.id}`, { method: "PATCH", body: JSON.stringify({ status: "ARCHIVED" }) }, staffCookie);
  ok("تنظيف: أرشفة الطالب", a.status === 200, `status=${a.status}`);
}
if (slotId) {
  const d = await api(`/api/schedule?id=${slotId}`, { method: "DELETE" }, staffCookie);
  ok("تنظيف: مسح الـ slot", d.status === 200, `status=${d.status}`);
}
if (stud.id && groupId) {
  const rg = await api(`/api/students/${stud.id}`, { method: "PATCH", body: JSON.stringify({ removeGroupIds: [groupId] }) }, staffCookie);
  ok("تنظيف: إلغاء تسجيل الطالب من المجموعة", rg.status === 200, `status=${rg.status} err=${rg.json.error ?? "-"}`);
}
if (groupId) {
  const dg = await api(`/api/academics?type=group&id=${groupId}`, { method: "DELETE" }, staffCookie);
  // عدّ المجموعة بيحسب كل صفوف التسجيل التاريخية — العطل بيبقى مقصود من السيستم، بنسجل كـ info
  const gone = dg.status === 200 || /مسجلين/.test(String(dg.json.error ?? ""));
  console.log(`${gone ? "INFO" : "WARN"} — مجموعة الاختبار: ${dg.status === 200 ? "اتمسحت" : "متسيبت (عدّ التسجيلات التاريخية) — مقبول في سنتر الاختبار"}`);
}

const fails = results.filter((r) => !r.pass).length;
console.log(`\n=== النتيجة: ${results.length - fails}/${results.length} PASS ===`);
process.exit(fails > 0 ? 1 : 0);
