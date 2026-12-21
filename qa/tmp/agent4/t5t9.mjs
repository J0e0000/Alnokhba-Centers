// T5 — Idempotency & replay + T9 — headers/cookies/host-gate/CSRF + receipt SSR XSS
import { req } from "./harness.mjs";
import fs from "node:fs";

const toks = JSON.parse(fs.readFileSync("/home/z/my-project/qa/tmp/agent4/tokens.json", "utf8"));
const results = [];
const rec = (name, detail) => { results.push({ name, ...detail }); console.log(name, JSON.stringify(detail).slice(0, 450)); };
const M = toks.mgr, RICH = toks.recRich;
const XSSID = "cmxwvdair00lwvlwof8pv3l3r"; // XSS student from T4
const MAIN_SESSION = "cmxwusxzf01y8vlkhjpzbqhyt";

// ---------- payments idempotency ----------
const key = "qa4-idem-pay-" + Date.now();
const p1 = await req("POST", "/api/payments", { token: M, body: { studentId: XSSID, amount: 5, method: "CASH" }, headers: { "idempotency-key": key } });
const p2 = await req("POST", "/api/payments", { token: M, body: { studentId: XSSID, amount: 5, method: "CASH" }, headers: { "idempotency-key": key } });
rec("PAY_IDEM", {
  key, s1: p1.status, s2: p2.status,
  sameTxn: p1.json?.txn?.id === p2.json?.txn?.id,
  replayFlag2: p2.json?.idempotentReplay,
  msg2: p2.json?.message?.slice(0, 60),
  txn1: p1.json?.txn?.id, txn2: p2.json?.txn?.id,
});

// ---------- refund idempotency (same key twice, then same key different amount) ----------
const rkey = "qa4-idem-ref-" + Date.now();
const rb1 = { studentId: XSSID, cashEgp: 0, walletEgp: 2, reason: "qa4 idem replay test" };
const r1 = await req("POST", "/api/refunds", { token: RICH, body: rb1, headers: { "idempotency-key": rkey } });
const r2 = await req("POST", "/api/refunds", { token: RICH, body: rb1, headers: { "idempotency-key": rkey } });
const r3 = await req("POST", "/api/refunds", { token: RICH, body: { ...rb1, cashEgp: 50, walletEgp: 0 }, headers: { "idempotency-key": rkey } }); // same key, bigger amount AFTER first remaining spent
rec("REFUND_IDEM", {
  rkey, s1: r1.status, s2: r2.status, s3: r3.status,
  sameId12: r1.json?.refund?.id === r2.json?.refund?.id,
  sameId13: r1.json?.refund?.id === r3.json?.refund?.id,
  replay2: r2.json?.refund?.replayed, replay3: r3.json?.refund?.replayed,
  amount3: r3.json?.refund?.amount, msg3: r3.json?.message?.slice(0, 60),
  err3: r3.json?.error?.slice(0, 60),
});

// ---------- attendance mark idemKey (duplicate attendance) ----------
const akey = "qa4-att-idem-" + Date.now();
const ab = { sessionId: MAIN_SESSION, studentIds: [XSSID], idemKey: akey, status: "PRESENT" };
const a1 = await req("POST", "/api/attendance/mark", { token: M, body: ab });
const a2 = await req("POST", "/api/attendance/mark", { token: M, body: ab });
rec("ATTEND_IDEM", { s1: a1.status, err1: a1.json?.error?.slice(0, 70), s2: a2.status, err2: a2.json?.error?.slice(0, 70), resp1: JSON.stringify(a1.json || {}).slice(0, 120), resp2: JSON.stringify(a2.json || {}).slice(0, 120) });

// ---------- receipt SSR XSS ----------
const pays = await req("GET", `/api/payments?studentId=${XSSID}&limit=1`, { token: M });
const receiptNo = pays.json?.payments?.[0]?.receipt?.number;
if (receiptNo) {
  const page = await fetch("http://127.0.0.1:4311/receipts/" + receiptNo, { headers: { cookie: `nokhba_session=${M}` } });
  const html = await page.text();
  rec("RECEIPT_SSR_XSS", { status: page.status, receiptNo, rawScript: html.includes("<script>alert(1)"), escaped: html.includes("&lt;script&gt;") });
} else rec("RECEIPT_SSR_XSS", { note: "no receipt found for XSS student", paysBody: JSON.stringify(pays.json || {}).slice(0, 200) });

// ---------- T9 headers on / ----------
const home = await fetch("http://127.0.0.1:4311/");
const h = Object.fromEntries(home.headers.entries());
rec("HOME_HEADERS", {
  status: home.status,
  CSP: h["content-security-policy"]?.slice(0, 120) || null,
  XFO: h["x-frame-options"] || null,
  HSTS: h["strict-transport-security"] || null,
  XCTO: h["x-content-type-options"] || null,
  referrerPolicy: h["referrer-policy"] || null,
  poweredBy: h["x-powered-by"] || null,
  setCookieNames: (home.headers.getSetCookie?.() || []).map(c => c.split("=")[0]),
});

// ---------- host gate ----------
const evilPlain = await fetch("http://127.0.0.1:4311/", { headers: { host: "evil.com" } });
rec("HOSTGATE_HOST_EVIL_ROOT", { status: evilPlain.status, blocked: evilPlain.headers.get("x-nk-blocked-host") });
const evilAPI = await fetch("http://127.0.0.1:4311/api/students?limit=1", { headers: { host: "evil.com", cookie: `nokhba_session=${M}` } });
const evilBody = (await evilAPI.text()).slice(0, 80);
rec("HOSTGATE_HOST_EVIL_API", { status: evilAPI.status, blocked: evilAPI.headers.get("x-nk-blocked-host"), body: evilBody });
const evilXFH = await fetch("http://127.0.0.1:4311/api/students?limit=1", { headers: { "x-forwarded-host": "evil.com", cookie: `nokhba_session=${M}` } });
rec("HOSTGATE_XFH_EVIL_API", { status: evilXFH.status, blocked: evilXFH.headers.get("x-nk-blocked-host") });
const openPath = await fetch("http://127.0.0.1:4311/api/tenant-registry", { headers: { host: "evil.com" } });
const openBody = (await openPath.text()).slice(0, 200);
rec("HOSTGATE_OPENPATH_EVIL", { status: openPath.status, body: openBody });

// ---------- CSRF Origin check ----------
const csrf = await req("POST", "/api/payments", { token: M, body: { studentId: XSSID, amount: -1, method: "CASH" }, headers: { origin: "https://evil.com" } });
rec("CSRF_ORIGIN_EVIL", { status: csrf.status, err: csrf.json?.error });
const csrfOk = await req("POST", "/api/payments", { token: M, body: { studentId: XSSID, amount: -1, method: "CASH" }, headers: { origin: "http://127.0.0.1:4311" } });
rec("CSRF_ORIGIN_SAME", { status: csrfOk.status, err: csrfOk.json?.error?.slice(0, 60) });
const csrfNull = await req("POST", "/api/payments", { token: M, body: { studentId: XSSID, amount: -1, method: "CASH" }, headers: { origin: "null" } });
rec("CSRF_ORIGIN_NULL", { status: csrfNull.status, err: csrfNull.json?.error?.slice(0, 60) });

fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/t5t9.json", JSON.stringify(results, null, 2));
console.log("DONE_T5T9");
