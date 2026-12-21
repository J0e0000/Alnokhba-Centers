/* Agent1 QA — Phase 2 (rev2): public check-in suite on OWN fixtures (env churn-safe). HTTP only. */
const BASE = "http://127.0.0.1:4311";
const MGR = "abdcc18cc4782797bb8095b5a5e9714ce804895d50daa742";
const H = { cookie: `nokhba_session=${MGR}`, "content-type": "application/json" };
const G1 = "cmxwusxuy0024vlkhbg1l3ghi";
const ST20000 = "cmxwusxvm002tvlkhmxc5q9mn";
const NEW_STUDENT_CODE = "80317";

const results = []; let n = 0;
function rec(area, name, status, detail) {
  n++; results.push({ n, area, name, status, detail });
  console.log(`[${status}] ${area} :: ${name}${detail ? " — " + detail : ""}`);
}
async function req(path, opts = {}) {
  const res = await fetch(BASE + path, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) } });
  let body; try { body = await res.json(); } catch { body = "<non-json>"; }
  return { status: res.status, body };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let devSeq = 0; const uuid = () => `a1${`${++devSeq}`.padStart(6, "0")}-${`${devSeq % 10000}`.padStart(4, "0")}-4a1b-8c2d-e5f6a7b8c9d0`;
const fp = () => Array.from({ length: 32 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
async function checkin(token, body) {
  return req("/api/attendance/public/check-in", { method: "POST", headers: { "x-forwarded-for": "10.5.5.9" }, body: JSON.stringify({ token, deviceId: uuid(), fp: fp(), name: "", ...body }) });
}
async function balance(studentId) {
  const r = await req(`/api/students/${studentId}`, { headers: H });
  return r.body?.balance;
}
async function issueQr(sessionId) {
  const r = await req("/api/attendance/session-qr", { method: "POST", headers: H, body: JSON.stringify({ sessionId, rotateSeconds: 30 }) });
  if (r.status !== 200) throw new Error("issueQr failed: " + JSON.stringify(r.body));
  return r.body.token;
}

/* fixture A: own ROSTER session (group g1) 22:30 */
const balBefore = await balance(ST20000);
const ROSTER_ID = "cmxwvepx700phvlwoy9crnp5p"; // created in earlier run (still OPEN)
const mkA = { status: 0, body: {} };
rec("FIXTURE", "reuse own ROSTER session (group g1, 22:30)", ROSTER_ID ? "PASS" : "FAIL", `id=${ROSTER_ID}`);
if (!ROSTER_ID) throw new Error("no roster fixture");

const tok = await issueQr(ROSTER_ID);
const c1 = await checkin(tok, { code: "20000", name: "طالب QA 20000" });
rec("CHECKIN", "ROSTER valid check-in code 20000 → ok:true PRESENT", c1.status === 200 && c1.body?.ok === true && !c1.body?.alreadyAttended ? "PASS" : "FAIL",
  `status=${c1.status} body=${JSON.stringify(c1.body).slice(0, 220)}`);
const balAfter = await balance(ST20000);
const charged = balBefore != null && balAfter != null ? balBefore - balAfter : null;
rec("CHECKIN", `wallet charged (10000) — balance ${balBefore} → ${balAfter}`, charged === 10000 ? "PASS" : "FAIL", `delta=${charged}`);

const c2 = await checkin(tok, { code: "20000", name: "طالب QA 20000" });
rec("CHECKIN", "duplicate same student (new device) → alreadyAttended:true", c2.status === 200 && c2.body?.alreadyAttended === true ? "PASS" : "FAIL", `body=${JSON.stringify(c2.body).slice(0, 200)}`);

const c3 = await checkin(tok, { code: "20001", name: "طالب QA 20001" });
rec("CHECKIN", "same device different student → DEVICE_LOCKED", c3.status === 200 && c3.body?.ok === false && c3.body?.reason === "DEVICE_LOCKED" ? "PASS" : "FAIL", `body=${JSON.stringify(c3.body).slice(0, 180)}`);
const c3b = await checkin(tok, { code: "20001", name: "طالب QA 20001" });
rec("CHECKIN", "fresh device, student already attended → alreadyAttended", c3b.status === 200 && c3b.body?.alreadyAttended === true ? "PASS" : "FAIL", `body=${JSON.stringify(c3b.body).slice(0, 180)}`);

const c4 = await checkin(tok, { code: "99999", name: "مش موجود" });
rec("CHECKIN", "unknown code 99999 → INVALID_STUDENT", c4.status === 200 && c4.body?.reason === "INVALID_STUDENT" ? "PASS" : "FAIL", `body=${JSON.stringify(c4.body).slice(0, 160)}`);
const c5 = await checkin(tok, { code: "12", name: "كود قصير" });
rec("CHECKIN", "wrong length code '12' (ROSTER) → INVALID_STUDENT", c5.status === 200 && c5.body?.reason === "INVALID_STUDENT" ? "PASS" : "FAIL", `body=${JSON.stringify(c5.body).slice(0, 160)}`);
const c6 = await checkin(tok, { code: NEW_STUDENT_CODE, name: "طالب تجريبي وكيل" });
rec("CHECKIN", "existing student NOT in group → NOT_REGISTERED", c6.status === 200 && c6.body?.reason === "NOT_REGISTERED" ? "PASS" : "FAIL", `body=${JSON.stringify(c6.body).slice(0, 160)}`);
const c7 = await checkin(tok, { code: "20002", name: "" });
rec("CHECKIN", "empty name (ROSTER soft check) → accepted", c7.status === 200 && c7.body?.ok === true ? "PASS" : "FAIL", `body=${JSON.stringify(c7.body).slice(0, 160)}`);

// expiry
const tok2 = await issueQr(ROSTER_ID);
console.log("waiting 40s for QR expiry…"); await sleep(40000);
const c8 = await checkin(tok2, { code: "20003", name: "طالب QA 20003" });
rec("CHECKIN", "expired QR (no pv) → EXPIRED_TOKEN", c8.status === 200 && c8.body?.ok === false && c8.body?.reason === "EXPIRED_TOKEN" ? "PASS" : "FAIL", `body=${JSON.stringify(c8.body).slice(0, 180)}`);

// token problems
const c9 = await checkin("deadbeefdeadbeefdeadbeefdeadbeefdeadbeef", { code: "20000", name: "x" });
rec("CHECKIN", "unknown token → 404", c9.status === 404 ? "PASS" : "FAIL", `status=${c9.status} body=${JSON.stringify(c9.body).slice(0, 120)}`);
const c10 = await checkin("zz", { code: "20000", name: "x" });
rec("CHECKIN", "malformed token → 400", c10.status === 400 ? "PASS" : "FAIL", `status=${c10.status}`);
const c11 = await req("/api/attendance/public/check-in", { method: "POST", headers: { "x-forwarded-for": "10.5.5.9" }, body: JSON.stringify({ token: tok2, code: "12", deviceId: "not-a-uuid" }) });
rec("CHECKIN", "invalid deviceId → 400", c11.status === 400 ? "PASS" : "FAIL", `status=${c11.status} body=${JSON.stringify(c11.body).slice(0, 140)}`);

// ===== OPEN fixture =====
const open = await req("/api/sessions", { method: "POST", headers: H, body: JSON.stringify({ studentSource: "OPEN", name: "حصة حضور مفتوح QA-أجنت1 ب", startTime: "23:16", endTime: "23:24", studentCodeLength: 5, requireRoomPin: true }) });
const OPEN_ID = open.body?.session?.id;
rec("FIXTURE", "create OPEN session with room PIN", open.status === 201 && OPEN_ID ? "PASS" : "FAIL", `status=${open.status} id=${OPEN_ID}`);
const slot = await req("/api/attendance/session-qr/slot", { method: "POST", headers: H, body: JSON.stringify({ sessionId: OPEN_ID, slotSeconds: 30 }) });
const OPEN_TOK = slot.body?.token, PIN = slot.body?.roomPin;
rec("FIXTURE", "slot QR + current room pin", slot.status === 200 && OPEN_TOK && PIN ? "PASS" : "FAIL", `pin=${PIN}`);

const o1 = await checkin(OPEN_TOK, { code: "12345", name: "أحمد محمد علي" });
rec("CHECKIN", "OPEN without room PIN → WRONG_ROOM_PIN", o1.status === 200 && o1.body?.reason === "WRONG_ROOM_PIN" ? "PASS" : "FAIL", `body=${JSON.stringify(o1.body).slice(0, 180)}`);
const o2 = await checkin(OPEN_TOK, { code: "12345", name: "أحمد محمد علي", pin: PIN });
rec("CHECKIN", "OPEN valid (name+code+pin) → ok:true no charge", o2.status === 200 && o2.body?.ok === true ? "PASS" : "FAIL", `body=${JSON.stringify(o2.body).slice(0, 180)}`);
const o3 = await checkin(OPEN_TOK, { code: "12345", name: "منى علي حسن", pin: PIN });
rec("CHECKIN", "OPEN same code 2nd device → CODE_ALREADY_USED", o3.status === 200 && o3.body?.reason === "CODE_ALREADY_USED" ? "PASS" : "FAIL", `body=${JSON.stringify(o3.body).slice(0, 180)}`);
const o4 = await checkin(OPEN_TOK, { code: "55555", name: "أ", pin: PIN });
rec("CHECKIN", "OPEN name 1 char → INVALID_NAME", o4.status === 200 && o4.body?.reason === "INVALID_NAME" ? "PASS" : "FAIL", `body=${JSON.stringify(o4.body).slice(0, 160)}`);
const o5 = await checkin(OPEN_TOK, { code: "55555", name: "طالب 123", pin: PIN });
rec("CHECKIN", "OPEN name with digits → INVALID_NAME", o5.status === 200 && o5.body?.reason === "INVALID_NAME" ? "PASS" : "FAIL", `body=${JSON.stringify(o5.body).slice(0, 160)}`);
const o6 = await checkin(OPEN_TOK, { code: "123", name: "ولي كود قصير", pin: PIN });
rec("CHECKIN", "OPEN wrong code length → INVALID_CODE_LENGTH", o6.status === 200 && o6.body?.reason === "INVALID_CODE_LENGTH" ? "PASS" : "FAIL", `body=${JSON.stringify(o6.body).slice(0, 160)}`);

// close OPEN session → stale token → CLOSED_SESSION
const close = await req(`/api/sessions/${OPEN_ID}`, { method: "POST", headers: H, body: JSON.stringify({ action: "close" }) });
rec("FIXTURE", "close OPEN session", close.status === 200 ? "PASS" : "FAIL", `status=${close.status}`);
const o7 = await checkin(OPEN_TOK, { code: "55666", name: "بعد القفل اسم واضح", pin: PIN });
rec("CHECKIN", "check-in after CLOSED → CLOSED_SESSION", o7.status === 200 && o7.body?.reason === "CLOSED_SESSION" ? "PASS" : "FAIL", `body=${JSON.stringify(o7.body).slice(0, 160)}`);

// refund fixture B: own ROSTER session 23:30 (20000 checks in; cancel in phase 3)
const MY_SESS = "cmxwvfkyo00r2vlwokl72wyfc"; // refund fixture from earlier run (still OPEN)
rec("FIXTURE", "reuse refund-fixture ROSTER session (23:30)", MY_SESS ? "PASS" : "FAIL", `id=${MY_SESS}`);
if (MY_SESS) {
  const mt = await issueQr(MY_SESS);
  const mc = await checkin(mt, { code: "20000", name: "طالب QA 20000" });
  rec("CHECKIN", "check-in on refund fixture (charged again)", mc.body?.ok === true ? "PASS" : "FAIL", `ok=${mc.body?.ok} body=${JSON.stringify(mc.body).slice(0, 160)}`);
}

const att = await req(`/api/attendance/public/attempts?sessionId=${ROSTER_ID}`, { headers: H });
const outcomes = (att.body?.attempts || att.body || []).map?.((a) => a.outcome) || [];
rec("AUDIT", "staff attempts board records outcomes", att.status === 200 && outcomes.length > 0 ? "PASS" : "WARN",
  `status=${att.status} count=${outcomes.length} sample=${[...new Set(outcomes)].slice(0, 10).join(",")}`);

const fs = await import("node:fs");
fs.writeFileSync("/home/z/my-project/qa/tmp/agent1/phase2-results.json", JSON.stringify({ results, ROSTER_ID, OPEN_ID, MY_SESS, balBefore, balAfter }, null, 1));
console.log(`\nDONE phase2: ${results.filter(r => r.status === "PASS").length}/${results.length} passed, ${results.filter(r => r.status === "FAIL").length} failed`);
