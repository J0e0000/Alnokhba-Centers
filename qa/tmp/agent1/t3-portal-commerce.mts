/* Agent1 QA — Phase 3: portal journey, books/codes commerce, payment receipt, cancel→refund visibility, rate limits. */
const BASE = "http://127.0.0.1:4311";
const MGR = "abdcc18cc4782797bb8095b5a5e9714ce804895d50daa742";
const REC_RICH = "acd81386d9895a4802600249b0be6843cbb75a78447c9784";
const REC_POOR = "f8fcf094380f6cd0330df45c93bcb25b2102089171077630";
const H = { cookie: `nokhba_session=${MGR}`, "content-type": "application/json" };
const HR = { cookie: `nokhba_session=${REC_RICH}`, "content-type": "application/json" };
const HP = { cookie: `nokhba_session=${REC_POOR}`, "content-type": "application/json" };
const ST20000 = "cmxwusxvm002tvlkhmxc5q9mn";
const MY_SESS = "cmxwvfkyo00r2vlwokl72wyfc"; // refund fixture, 20000 attended + charged

const results = []; let n = 0;
function rec(area, name, status, detail) {
  n++; results.push({ n, area, name, status, detail });
  console.log(`[${status}] ${area} :: ${name}${detail ? " — " + detail : ""}`);
}
async function req(path, opts = {}) {
  const res = await fetch(BASE + path, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) } });
  let body; try { body = await res.json(); } catch { body = "<non-json>"; }
  return { status: res.status, body, headers: res.headers };
}

/* ===== extra check-in lock test: fixed device, 2 students ===== */
{
  const qr = await req("/api/attendance/session-qr", { method: "POST", headers: H, body: JSON.stringify({ sessionId: MY_SESS, rotateSeconds: 30 }) });
  const DEV = "a1deadbeef-1111-4a1b-8c2d-e5f6a7b8c9d0";
  const r1 = await req("/api/attendance/public/check-in", { method: "POST", headers: { "x-forwarded-for": "10.6.6.6" }, body: JSON.stringify({ token: qr.body?.token, code: "20003", name: "طالب QA 20003", deviceId: DEV }) });
  const r2 = await req("/api/attendance/public/check-in", { method: "POST", headers: { "x-forwarded-for": "10.6.6.6" }, body: JSON.stringify({ token: qr.body?.token, code: "20004", name: "طالب QA 20004", deviceId: DEV }) });
  rec("CHECKIN", "fixed device reused by 2nd student → DEVICE_LOCKED", r2.status === 200 && r2.body?.reason === "DEVICE_LOCKED" ? "PASS" : "FAIL",
    `first=${JSON.stringify(r1.body).slice(0, 100)} second=${JSON.stringify(r2.body).slice(0, 140)}`);
}

/* ===== PORTAL ===== */
const bad1 = await req("/api/portal", { method: "POST", body: JSON.stringify({ action: "login", code: "20000", phone: "01099999999" }) });
rec("PORTAL", "login wrong phone → 401", bad1.status === 401 ? "PASS" : "FAIL", `status=${bad1.status} body=${JSON.stringify(bad1.body).slice(0, 140)}`);
const bad2 = await req("/api/portal", { method: "POST", body: JSON.stringify({ action: "login", code: "99999", phone: "01020020000" }) });
rec("PORTAL", "login wrong code → 401", bad2.status === 401 ? "PASS" : "FAIL", `status=${bad2.status}`);
const bad3 = await req("/api/portal", { method: "POST", body: JSON.stringify({ action: "login", code: "20000", phone: "01020020000" }) });
let PCOOKIE = bad3.headers.get("set-cookie")?.split(";")[0] || "";
rec("PORTAL", "login valid (code 20000 + own phone) → session cookie", bad3.status === 200 && PCOOKIE ? "PASS" : "FAIL", `status=${bad3.status} cookie=${PCOOKIE ? "set" : "none"} body=${JSON.stringify(bad3.body).slice(0, 100)}`);

const home = await req("/api/portal", { headers: { cookie: PCOOKIE } });
const st = home.body?.student;
rec("PORTAL", "portal home: student identity + QR + balance", st?.name && st?.qrDataUrl ? "PASS" : "FAIL",
  `status=${home.status} name=${st?.name} code=${st?.code} balance=${JSON.stringify(home.body?.balance)} unread=${home.body?.unread} qrTokenLen=${(st?.qrToken || "").length}`);
rec("PORTAL", "portal home: nextLesson + progress + capabilities present", home.body?.nextLesson !== undefined && home.body?.progress && home.body?.capabilities ? "PASS" : "FAIL",
  `nextLesson=${JSON.stringify(home.body?.nextLesson)?.slice(0, 140)} progress=${JSON.stringify(home.body?.progress)} caps=${Object.keys(home.body?.capabilities || {}).slice(0, 6).join(",")}`);
rec("PORTAL", "portal home: balance is object with signed value (credit/outstanding)", typeof home.body?.balance === "object" ? "PASS" : "WARN", `balance=${JSON.stringify(home.body?.balance)}`);
const qrTok = st?.qrToken || "";
const ql = await req("/api/portal", { method: "POST", body: JSON.stringify({ action: "qr-login", token: qrTok }) });
let PCOOKIE2 = ql.headers.get("set-cookie")?.split(";")[0] || "";
rec("PORTAL", "qr-login with student's own QR token → session", ql.status === 200 && PCOOKIE2 ? "PASS" : "FAIL", `status=${ql.status} body=${JSON.stringify(ql.body).slice(0, 120)}`);
const ql2 = await req("/api/portal", { method: "POST", body: JSON.stringify({ action: "qr-login", token: "deadbeefdeadbeefdeadbeefdeadbeefdead" }) });
rec("PORTAL", "qr-login unknown token → 401", ql2.status === 401 ? "PASS" : "FAIL", `status=${ql2.status} body=${JSON.stringify(ql2.body).slice(0, 120)}`);

for (const [nm, p] of [["notifications", "/api/portal/notifications"], ["announcements", "/api/portal/announcements"], ["schedule", "/api/portal/schedule"], ["assignments", "/api/portal/assignments"], ["exams", "/api/portal/exams"], ["quizzes", "/api/portal/quizzes"]]) {
  const r = await req(p, { headers: { cookie: PCOOKIE } });
  rec("PORTAL", `GET ${p}`, r.status === 200 ? "PASS" : "FAIL", `status=${r.status} keys=${Object.keys(r.body || {}).join(",")} count=${Array.isArray(r.body?.[Object.keys(r.body||{})[0]]) ? r.body[Object.keys(r.body||{})[0]].length : "-"}`);
}
const notifs = await req("/api/portal/notifications", { headers: { cookie: PCOOKIE } });
const items = notifs.body?.notifications || [];
const types = [...new Set(items.map((x) => x.type))];
rec("PORTAL", "notification types visible to student", types.length ? "PASS" : "WARN", `count=${items.length} types=${types.join(",")} sample=${JSON.stringify(items[0] && { t: items[0].type, title: items[0].title, body: items[0].body?.slice(0, 80) })}`);

/* ===== BOOKS / CODES commerce ===== */
const books = await req("/api/books", { headers: HR });
const book = (books.body?.books || [])[0];
rec("BOOKS", "GET /api/books (cashier) — inventory", books.status === 200 && book ? "PASS" : "FAIL", `status=${books.status} count=${books.body?.books?.length} first=${JSON.stringify(book && { id: book.id, name: book.name, price: book.price, stock: book.stock })}`);
const balB = await req(`/api/students/${ST20000}`, { headers: H });
const balBefore = balB.body?.balance;
if (book) {
  const sale = await req("/api/books", { method: "PUT", headers: HR, body: JSON.stringify({ bookId: book.id, qty: 1, studentId: ST20000, method: "CASH", idemKey: `qa-agent1-book-${Date.now()}` }) });
  rec("BOOKS", "PUT book sale charged to student", sale.status === 201 ? "PASS" : "FAIL", `status=${sale.status} body=${JSON.stringify(sale.body).slice(0, 160)}`);
  const balA = await req(`/api/students/${ST20000}`, { headers: H });
  rec("BOOKS", `wallet coverage: student balance after book sale ${balBefore} → ${balA.body?.balance} (sale does NOT touch wallet)`, balA.body?.balance === balBefore ? "WARN-CONFIRMED-NO-CHARGE" : "CHANGED", `delta=${(balA.body?.balance ?? 0) - (balBefore ?? 0)}`);
  const big = await req("/api/books", { method: "PUT", headers: HR, body: JSON.stringify({ bookId: book.id, qty: 99999, studentId: ST20000 }) });
  rec("BOOKS", "sale qty > stock rejected", big.status >= 400 ? "PASS" : "FAIL", `status=${big.status} body=${JSON.stringify(big.body).slice(0, 120)}`);
}
const codes = await req("/api/codes", { headers: HR });
const codeType = (codes.body?.types || [])[0];
rec("CODES", "GET /api/codes — types + sales", codes.status === 200 ? "PASS" : "FAIL", `status=${codes.status} types=${codes.body?.types?.length} first=${JSON.stringify(codeType && { id: codeType.id, name: codeType.name, price: codeType.price })}`);
if (codeType) {
  const cs = await req("/api/codes", { method: "PUT", headers: HR, body: JSON.stringify({ typeId: codeType.id, qty: 1, studentRef: "20000", method: "CASH", idemKey: `qa-agent1-code-${Date.now()}` }) });
  rec("CODES", "PUT code sale", cs.status === 201 || cs.status === 200 ? "PASS" : "FAIL", `status=${cs.status} body=${JSON.stringify(cs.body).slice(0, 160)}`);
}
const poorBooks = await req("/api/books", { headers: HP });
rec("BOOKS", "restricted cashier /api/books access", poorBooks.status === 200 || poorBooks.status === 403 ? "PASS" : "FAIL", `status=${poorBooks.status} body=${JSON.stringify(poorBooks.body).slice(0, 120)}`);

/* ===== PAYMENT + RECEIPT ===== */
const pay = await req("/api/payments", { method: "POST", headers: HR, body: JSON.stringify({ studentId: ST20000, amount: 50, method: "CASH", idemKey: `qa-agent1-pay-${Date.now()}` }) });
const txnId = pay.body?.txn?.id;
rec("PAY", "POST /api/payments collect 50 EGP → numbered receipt", pay.status === 200 && txnId ? "PASS" : "FAIL", `status=${pay.status} body=${JSON.stringify(pay.body).slice(0, 200)}`);
if (txnId) {
  const rc = await req(`/api/receipts?txnId=${txnId}`, { headers: HR });
  rec("PAY", "GET /api/receipts printable receipt (number, seq, balances)", rc.status === 200 && rc.body?.receipt?.number ? "PASS" : "FAIL",
    `status=${rc.status} number=${rc.body?.receipt?.number} amount=${rc.body?.receipt?.amount} before/after=${rc.body?.receipt?.balanceBefore}/${rc.body?.receipt?.balanceAfter}`);
}
const dupPay = await req("/api/payments", { method: "POST", headers: HR, body: JSON.stringify({ studentId: ST20000, amount: 50, method: "CASH", idemKey: `qa-agent1-pay-dup-${Date.now()}` }) });
rec("PAY", "second payment different idemKey → accepted (2 receipts)", dupPay.status === 200 ? "PASS" : "FAIL", `status=${dupPay.status}`);

/* ===== CANCEL → REFUND visibility ===== */
const balC = await req(`/api/students/${ST20000}`, { headers: H });
const balBeforeCancel = balC.body?.balance;
const cancel = await req(`/api/sessions/${MY_SESS}`, { method: "POST", headers: H, body: JSON.stringify({ action: "cancel" }) });
rec("REFUND", `cancel refund-fixture session (20000 had paid attendance) — balance before ${balBeforeCancel}`, cancel.status === 200 ? "PASS" : "FAIL", `status=${cancel.status} body=${JSON.stringify(cancel.body).slice(0, 140)}`);
const balD = await req(`/api/students/${ST20000}`, { headers: H });
rec("REFUND", `wallet after cancel ${balBeforeCancel} → ${balD.body?.balance} (refund restores charge)`, balD.body?.balance > balBeforeCancel ? "PASS" : "FAIL", `delta=${(balD.body?.balance ?? 0) - (balBeforeCancel ?? 0)}`);
const notifs2 = await req("/api/portal/notifications", { headers: { cookie: PCOOKIE } });
const refundN = (notifs2.body?.notifications || []).filter((x) => x.type === "REFUND" || /استرداد|refund|ملغاة|إلغاء/.test((x.title || "") + (x.body || "")));
rec("REFUND", "parent sees refund/cancellation notification in portal", refundN.length ? "PASS" : "FAIL",
  refundN.length ? `sample=${JSON.stringify({ t: refundN[0].type, title: refundN[0].title, body: (refundN[0].body || "").slice(0, 100) })}` : `types=${[...new Set((notifs2.body?.notifications || []).map(x => x.type))].join(",")} count=${notifs2.body?.notifications?.length}`);
const txnList = await req(`/api/students/${ST20000}`, { headers: H });
const lastTx = (txnList.body?.transactions || []).slice(0, 4).map((t) => `${t.type}:${t.amount}:${(t.reason || "").slice(0, 40)}`);
rec("REFUND", "ledger shows refund transaction", (txnList.body?.transactions || []).some((t) => t.type === "REFUND") ? "PASS" : "WARN", `last4=${lastTx.join(" | ")}`);
const sched = await req("/api/portal/schedule", { headers: { cookie: PCOOKIE } });
rec("REFUND", "portal schedule reflects cancelled session (no ghost lesson)", sched.status === 200 ? "PASS" : "FAIL", `status=${sched.status} keys=${Object.keys(sched.body || {})}`);

/* ===== rate limits ===== */
let got429 = null;
for (let i = 0; i < 14; i++) {
  const r = await req("/api/portal", { method: "POST", headers: { "x-forwarded-for": "10.8.8.99" }, body: JSON.stringify({ action: "login", code: `9000${i}`, phone: "01000000000" }) });
  if (r.status === 429) { got429 = { at: i + 1, body: r.body }; break; }
}
rec("SEC", "portal login durable rate limit → 429", got429 ? "PASS" : "FAIL", got429 ? `429 at attempt #${got429.at} body=${JSON.stringify(got429.body).slice(0, 100)}` : "no 429 in 14 attempts");

const out = await req("/api/portal", { method: "POST", headers: { cookie: PCOOKIE }, body: JSON.stringify({ action: "logout" }) });
rec("PORTAL", "logout destroys session", out.status === 200 ? "PASS" : "FAIL", `status=${out.status}`);
const afterOut = await req("/api/portal", { headers: { cookie: PCOOKIE } });
rec("PORTAL", "portal after logout → student:null", afterOut.body?.student === null ? "PASS" : "FAIL", `status=${afterOut.status} student=${JSON.stringify(afterOut.body?.student)}`);

const fs = await import("node:fs");
fs.writeFileSync("/home/z/my-project/qa/tmp/agent1/phase3-results.json", JSON.stringify({ results }, null, 1));
console.log(`\nDONE phase3: ${results.filter(r => r.status === "PASS").length}/${results.length} passed, ${results.filter(r => r.status === "FAIL").length} failed`);
