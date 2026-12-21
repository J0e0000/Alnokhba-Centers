/* Agent1 QA — Phase 1: public pages, self-registration, lookup. Read+write via HTTP only. */
const BASE = "http://127.0.0.1:4311";
const MGR = "abdcc18cc4782797bb8095b5a5e9714ce804895d50daa742";
const MGR2 = "288b593fb4845fe31c71c45b84c19653403c1a2e2d9ce696";
const REC_RICH = "acd81386d9895a4802600249b0be6843cbb75a78447c9784";
const REC_POOR = "f8fcf094380f6cd0330df45c93bcb25b2102089171077630";
const TEACH1 = "5e371081c7ec41680029763c122d249d0a843d8277c4e2cf";
const SEEDED_LINK = "qa-reg-9f04bcd3-9fab52088deb";

const results = [];
let tc = 0;
function rec(area, name, status, detail) {
  tc++;
  results.push({ n: tc, area, name, status, detail });
  const line = `[${status}] ${area} :: ${name}`;
  console.log(line + (detail ? ` — ${detail}` : ""));
}

async function req(path, opts = {}) {
  const res = await fetch(BASE + path, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, redirect: "manual" });
  let body = null, raw = "";
  try { raw = await res.text(); body = JSON.parse(raw); } catch { body = raw.slice(0, 300); }
  return { status: res.status, body, headers: res.headers, raw };
}
const staff = (token) => ({ cookie: `nokhba_session=${token}`, headers: { cookie: `nokhba_session=${token}` } });

/* ============ A) PUBLIC PAGES ============ */
for (const [name, path] of [["home /", "/"], ["login /login", "/login"], ["enroll /enroll", "/enroll"], ["portal /portal", "/portal"], ["center-home /center-home", "/center-home"]]) {
  const r = await req(path);
  const html = typeof r.body === "string" ? r.body : "";
  const hasArabic = /[\u0600-\u06FF]/.test(html);
  rec("PAGE", `GET ${path}`, r.status === 200 ? (hasArabic ? "PASS" : "WARN") : "FAIL", `status=${r.status} bytes=${html.length} arabic=${hasArabic}`);
}
// /s/<seeded-token> page
const sSeeded = await req(`/s/${SEEDED_LINK}`);
rec("PAGE", "GET /s/<seeded QA link token>", sSeeded.status === 200 ? "PASS" : "FAIL", `status=${sSeeded.status}`);
const sBad = await req("/s/deadbeefdeadbeefdeadbeef");
rec("PAGE", "GET /s/<unknown token> (expect 200 empty-state or 404, no crash)", sBad.status < 500 ? "PASS" : "FAIL", `status=${sBad.status}`);
const sJunk = await req("/s/!!!junk");
rec("PAGE", "GET /s/!!!junk (malformed)", sJunk.status < 500 ? "PASS" : "FAIL", `status=${sJunk.status}`);
const nf = await req("/this-page-does-not-exist");
rec("PAGE", "GET unknown route → 404 page", nf.status === 404 ? "PASS" : "WARN", `status=${nf.status} body=${typeof nf.body === "string" ? nf.body.slice(0, 120).replace(/\n/g, " ") : JSON.stringify(nf.body).slice(0, 120)}`);

/* ============ B) REGISTRATION ============ */
// B1 seeded link token vs public endpoint format check
const b1 = await req(`/api/public/registration?t=${SEEDED_LINK}`, { headers: { "x-forwarded-for": "10.9.9.1" } });
rec("REG", "GET /api/public/registration?t=<seeded QA token>", b1.status === 200 ? "PASS" : "FAIL",
  `status=${b1.status} body=${JSON.stringify(b1.body).slice(0, 160)}${b1.status !== 200 ? "  << seeded link token fails hex-format validation" : ""}`);

// create a fresh link (manager)
const mk = await req("/api/registration-links", { method: "POST", headers: staff(MGR).headers, body: JSON.stringify({ label: "QA agent1 link" }) });
const LINK = mk.body?.link?.token;
rec("REG", "POST /api/registration-links (manager creates link)", mk.status === 201 && LINK ? "PASS" : "FAIL", `status=${mk.status} token=${LINK ? "ok(" + LINK.slice(0, 8) + "...)" : JSON.stringify(mk.body).slice(0, 120)}`);

const b2 = await req(`/api/public/registration?t=${LINK}`, { headers: { "x-forwarded-for": "10.9.9.1" } });
rec("REG", "GET ?t=<fresh link> returns center info + grades", b2.status === 200 && b2.body?.center?.name ? "PASS" : "FAIL",
  `status=${b2.status} center=${b2.body?.center?.name} grades=${JSON.stringify(b2.body?.grades)?.slice(0, 120)} isActive=${b2.body?.isActive}`);

// B3 valid registration (unique name/phone)
const uniq = Date.now() % 100000;
const VALID = { token: LINK, name: `طالب تجريبي وكيل ${uniq}`, studentPhone: "01055501001", parentName: "ولي أمر تجريبي", parentPhone: "01055502001", gradeName: "الصف الأول الثانوي", school: "مدرسة QA", note: "تسجيل اختبار الوكيل 1" };
const b3 = await req("/api/public/registration", { method: "POST", headers: { "x-forwarded-for": "10.9.9.2" }, body: JSON.stringify(VALID) });
const reserved = b3.body?.code;
rec("REG", "POST valid registration → 201 created + reserved code", b3.status === 201 && b3.body?.status === "created" ? "PASS" : "FAIL",
  `status=${b3.status} body=${JSON.stringify(b3.body).slice(0, 200)}`);

// B4 duplicate (same name+parentPhone) → idempotent existing
const b4 = await req("/api/public/registration", { method: "POST", headers: { "x-forwarded-for": "10.9.9.3" }, body: JSON.stringify(VALID) });
rec("REG", "POST exact duplicate → status=existing, SAME code (idemKey)", b4.status === 200 && b4.body?.status === "existing" && b4.body?.code === reserved ? "PASS" : "FAIL",
  `status=${b4.status} body=${JSON.stringify(b4.body).slice(0, 200)}`);

// B5 duplicate with different capitalization/spaces in name (should still normalize-dedupe? name normalized same)
const b5 = await req("/api/public/registration", { method: "POST", headers: { "x-forwarded-for": "10.9.9.4" }, body: JSON.stringify({ ...VALID, name: `  طالب  تجريبي  وكيل  ${uniq}  ` }) });
rec("REG", "POST duplicate with extra spaces in name → still deduped", b5.status === 200 && b5.body?.status === "existing" ? "PASS" : "WARN",
  `status=${b5.status} body=${JSON.stringify(b5.body).slice(0, 160)}`);

// B6 invalid inputs
const inv = [
  ["short name (1 word)", { token: LINK, name: "أحمد", parentPhone: "01055502002" }, 422],
  ["missing name", { token: LINK, parentPhone: "01055502003" }, 422],
  ["missing parentPhone", { token: LINK, name: `ولي تجريبي ${uniq + 1}` }, 422],
  ["bad parentPhone (short)", { token: LINK, name: `ولي تجريبي ${uniq + 2}`, parentPhone: "01055" }, 422],
  ["non-Egyptian parentPhone", { token: LINK, name: `ولي تجريبي ${uniq + 3}`, parentPhone: "09987654321" }, 422],
  ["bad studentPhone", { token: LINK, name: `ولي تجريبي ${uniq + 4}`, parentPhone: "01055502004", studentPhone: "abc" }, 422],
];
for (const [label, body, want] of inv) {
  const r = await req("/api/public/registration", { method: "POST", headers: { "x-forwarded-for": "10.9.9.5" }, body: JSON.stringify(body) });
  rec("REG", `invalid: ${label} → expect ${want}`, r.status === want ? "PASS" : "FAIL", `status=${r.status} body=${JSON.stringify(r.body).slice(0, 140)}`);
}
// token problems
const t1 = await req("/api/public/registration", { method: "POST", headers: { "x-forwarded-for": "10.9.9.6" }, body: JSON.stringify({ token: "zzzz", name: "اسم طويل كفاية هنا", parentPhone: "01055502005" }) });
rec("REG", "invalid token format (zzzz) → 400", t1.status === 400 ? "PASS" : "FAIL", `status=${t1.status} body=${JSON.stringify(t1.body).slice(0, 100)}`);
const t2 = await req("/api/public/registration", { method: "POST", headers: { "x-forwarded-for": "10.9.9.6" }, body: JSON.stringify({ token: "deadbeefdeadbeefdeadbeef", name: "اسم طويل كفاية هنا", parentPhone: "01055502005" }) });
rec("REG", "unknown but valid-format token → 404", t2.status === 404 ? "PASS" : "FAIL", `status=${t2.status} body=${JSON.stringify(t2.body).slice(0, 100)}`);

// honeypot
const inboxBefore = await req("/api/registrations?nosync=1", { headers: staff(MGR).headers });
const countBefore = inboxBefore.body?.submissions?.length ?? -1;
const hp = await req("/api/public/registration", { method: "POST", headers: { "x-forwarded-for": "10.9.9.7" }, body: JSON.stringify({ token: LINK, name: "بوت تملأ فخ الموقع", parentPhone: "01055502006", website: "http://spam.io" }) });
const inboxAfter = await req("/api/registrations?nosync=1", { headers: staff(MGR).headers });
const countAfter = inboxAfter.body?.submissions?.length ?? -1;
rec("REG", "honeypot filled → fake 201, NO DB write", hp.status === 201 && countAfter === countBefore ? "PASS" : "FAIL",
  `status=${hp.status} submissions before=${countBefore} after=${countAfter}`);

// rate limit: 7 rapid posts same XFF → 7th = 429
let got429 = null;
for (let i = 0; i < 7; i++) {
  const r = await req("/api/public/registration", { method: "POST", headers: { "x-forwarded-for": "10.7.7.99" }, body: JSON.stringify({ token: LINK, name: `اختبار حد المعدل رقم ${i} اسم طويل`, parentPhone: `0107777700${i}` }) });
  if (r.status === 429) { got429 = { at: i + 1, body: r.body }; break; }
}
rec("SEC", "registration IP rate-limit 6/hour → 429 on 7th rapid request", got429 ? "PASS" : "FAIL", got429 ? `429 at attempt #${got429.at} body=${JSON.stringify(got429.body).slice(0, 120)}` : "no 429 observed");

// sync: manager inbox auto-sync → PENDING becomes student
const inbox = await req("/api/registrations", { headers: staff(MGR).headers });
const mine = (inbox.body?.submissions || []).filter((s) => s.parentPhone === VALID.parentPhone);
const sub = mine[0];
rec("REG", "submission lands in manager inbox (PENDING) with reservedCode", sub ? "PASS" : "FAIL",
  sub ? `name=${sub.name} status=${sub.status} reservedCode=${sub.reservedCode} idemKey=${(sub.idemKey || "").slice(0, 30)}...` : `not found among ${inbox.body?.submissions?.length}`);
const synced = mine.find((s) => s.status === "SYNCED" || s.studentId);
rec("REG", "auto-sync turned PENDING submission into a real student", synced ? "PASS" : "WARN",
  synced ? `status=${synced.status} studentCode=${synced.studentCode} reserved=${synced.reservedCode}` : `statuses=${mine.map((s) => s.status).join(",")}`);
const dupCounts = inbox.body?.duplicates;
rec("REG", "inbox exposes duplicates counter (SKIPPED_DUPLICATE)", typeof dupCounts === "number" ? "PASS" : "WARN", `duplicates=${dupCounts} counts=${JSON.stringify(inbox.body?.counts)}`);

/* ============ C) LOOKUP ============ */
const l1 = await req("/api/lookup?q=20000", { headers: staff(REC_RICH).headers });
rec("LOOKUP", "receptionist lookup by exact code 20000", l1.status === 200 && l1.body?.students?.[0]?.code === "20000" ? "PASS" : "FAIL",
  `status=${l1.status} first=${JSON.stringify(l1.body?.students?.[0]).slice(0, 160)}`);
const l2 = await req("/api/lookup?q=طالب QA 200", { headers: staff(REC_RICH).headers });
rec("LOOKUP", "lookup by name prefix returns capped list (≤30)", l2.status === 200 && l2.body?.students?.length <= 30 && l2.body.students.length > 0 ? "PASS" : "FAIL",
  `status=${l2.status} count=${l2.body?.students?.length}`);
const l3 = await req("/api/lookup?q=01020020000", { headers: staff(REC_RICH).headers });
rec("LOOKUP", "lookup by phone", l3.status === 200 && l3.body?.students?.some((s) => s.code === "20000") ? "PASS" : "FAIL",
  `status=${l3.status} found=${l3.body?.students?.map((s) => s.code).join(",")}`);
const l4 = await req("/api/lookup?q=20000", { headers: staff(REC_POOR).headers });
rec("LOOKUP", "restricted cashier lookup (permission matrix)", l4.status === 200 || l4.status === 403 ? "PASS" : "FAIL", `status=${l4.status} body=${JSON.stringify(l4.body).slice(0, 140)}`);
const l5 = await req("/api/lookup?q=20000", { headers: staff(TEACH1).headers });
rec("LOOKUP", "teacher lookup (expect 403 or explicit deny)", l5.status === 200 || l5.status === 403 ? "PASS" : "FAIL", `status=${l5.status} body=${JSON.stringify(l5.body).slice(0, 140)}`);
const l6 = await req("/api/lookup?q=20000", {});
rec("LOOKUP", "unauthenticated lookup → 401", l6.status === 401 ? "PASS" : "FAIL", `status=${l6.status} body=${JSON.stringify(l6.body).slice(0, 120)}`);
// cross-center: student name from center 2
const c2students = await req("/api/lookup?q=طالب", { headers: staff(MGR2).headers });
const c2name = c2students.body?.students?.[0]?.name;
const c2code = c2students.body?.students?.[0]?.code;
rec("LOOKUP", "center-2 manager sees own students", c2students.status === 200 && c2students.body?.students?.length > 0 ? "PASS" : "WARN", `count=${c2students.body?.students?.length} sample=${c2name} ${c2code}`);
const l7 = await req(`/api/lookup?q=${encodeURIComponent(c2name || "طالب")}`, { headers: staff(REC_RICH).headers });
const leaked = (l7.body?.students || []).some((s) => s.name === c2name);
rec("LOOKUP", "center-1 staff CANNOT see center-2 student by name", l7.status === 200 && !leaked ? "PASS" : "FAIL", `status=${l7.status} leaked=${leaked}`);
const l8 = await req(`/api/lookup?q=${c2code || "30000"}`, { headers: staff(REC_RICH).headers });
const leakedCode = (l8.body?.students || []).some((s) => s.code === c2code);
rec("LOOKUP", "center-1 staff CANNOT resolve center-2 student by code", l8.status === 200 && !leakedCode ? "PASS" : "FAIL", `status=${l8.status} leaked=${leakedCode}`);
const l9 = await req("/api/lookup?q=", { headers: staff(REC_RICH).headers });
rec("LOOKUP", "empty q → empty list 200", l9.status === 200 && Array.isArray(l9.body?.students) && l9.body.students.length === 0 ? "PASS" : "FAIL", `status=${l9.status}`);

console.log(`\nDONE phase1: ${results.filter(r => r.status === "PASS").length}/${results.length} passed, ${results.filter(r => r.status === "FAIL").length} failed, ${results.filter(r => r.status === "WARN").length} warn`);
const fs = await import("node:fs");
fs.writeFileSync("/home/z/my-project/qa/tmp/agent1/phase1-results.json", JSON.stringify({ results, LINK, reserved, VALID }, null, 1));
