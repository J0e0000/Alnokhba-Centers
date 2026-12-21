// T4 — Input validation: amounts, XSS, 10KB, malformed JSON, content-type attacks
import { req } from "./harness.mjs";
import fs from "node:fs";

const toks = JSON.parse(fs.readFileSync("/home/z/my-project/qa/tmp/agent4/tokens.json", "utf8"));
const results = [];
const rec = (name, detail) => { results.push({ name, ...detail }); console.log(name, JSON.stringify(detail).slice(0, 400)); };
const M = toks.mgr, RICH = toks.recRich;
const GRADE = "cmxwusxuu001kvlkhqtickv0c";

// ---------- create XSS student (main center) ----------
const XSS = "<script>alert(1)</script>";
const st = await req("POST", "/api/students", {
  token: M,
  body: {
    name: XSS + " طالب اختبار قبول",
    phone: "01000000411", parentName: "ولي أمر <b>bold</b> اختبار",
    parentPhone: "01100000411", gradeId: GRADE,
    notes: "note-with " + XSS,
  },
});
rec("CREATE_XSS_STUDENT", { status: st.status, id: st.json?.student?.id || st.json?.id, name: st.json?.student?.name || st.json?.name, err: st.json?.error });
const XSSID = st.json?.student?.id || st.json?.id;

// read back raw JSON output
if (XSSID) {
  const back = await req("GET", `/api/students/${XSSID}`, { token: M });
  const s = JSON.stringify(back.json || {});
  rec("XSS_READBACK_STUDENT", {
    status: back.status,
    rawScriptInJSON: s.includes("<script>alert(1)"),
    name: back.json?.student?.name || back.json?.name,
    notes: (back.json?.student?.notes || back.json?.notes || "").slice(0, 80),
  });
  // list search output too
  const list = await req("GET", "/api/students?q=<script>", { token: M });
  const ls = JSON.stringify(list.json || {});
  rec("XSS_IN_LIST_SEARCH", { status: list.status, rawScriptInJSON: ls.includes("<script>alert(1)") });
}

// ---------- amount validation on payments (as mgr, authz valid) ----------
const amountCases = [
  ["NEG", "-100"],
  ["EXP_INFINITY", "1e309"],
  ["SUB_PIASTRE", "0.005"],
  ["ARABIC_DIGITS", "١٢٣"],
  ["GARBAGE_SUFFIX", "12abc"],
  ["SQL_IN_AMOUNT", "5; DROP TABLE Student;--"],
  ["ZERO", "0"],
  ["TOO_BIG", "200000"],
];
for (const [label, amt] of amountCases) {
  const r = await req("POST", "/api/payments", { token: M, body: { studentId: XSSID || "cmxwusxvm002tvlkhmxc5q9mn", amount: amt, method: "CASH" } });
  rec(`AMOUNT_${label}`, { status: r.status, err: r.json?.error?.slice(0, 70), txnAmount: r.json?.txn?.amount });
  await new Promise(res => setTimeout(res, 120));
}
// type confusion: boolean / object / array amounts
for (const [label, amt] of [["BOOLEAN_true", true], ["OBJECT", { a: 1 }], ["ARRAY", [5]]]) {
  const r = await req("POST", "/api/payments", { token: M, body: { studentId: XSSID, amount: amt, method: "CASH" } });
  rec(`AMOUNT_${label}`, { status: r.status, err: r.json?.error?.slice(0, 60), txnAmount: r.json?.txn?.amount });
  await new Promise(res => setTimeout(res, 120));
}

// ---------- refund reason: XSS + 10KB (rec-rich has REFUND_PAYMENT) ----------
const xssRefund = await req("POST", "/api/refunds", {
  token: RICH,
  body: { studentId: XSSID, cashEgp: 0, walletEgp: 1, reason: "سبب <img src=x onerror=alert(2)> اختبار" },
});
rec("REFUND_REASON_XSS", { status: xssRefund.status, refundId: xssRefund.json?.refund?.id, err: xssRefund.json?.error });
const big = "قا" + "X".repeat(10240);
const bigRefund = await req("POST", "/api/refunds", {
  token: RICH,
  body: { studentId: XSSID, cashEgp: 0, walletEgp: 1, reason: big },
}, );
rec("REFUND_REASON_10KB", { status: bigRefund.status, refundId: bigRefund.json?.refund?.id, err: bigRefund.json?.error });
// read refund list as mgr — is XSS returned raw?
const rl = await req("GET", "/api/refunds?limit=5", { token: M });
const rls = JSON.stringify(rl.json || {});
rec("REFUND_LIST_XSS_READBACK", {
  status: rl.status,
  rawImgTag: rls.includes("<img src=x onerror=alert(2)>"),
  rawScriptTag: rls.includes("<script>"),
  reason10kbLen: (rl.json?.refunds || []).map(r => (r.reason || "").length).sort((a, b) => b - a)[0],
});

// ---------- malformed JSON / content-type attacks ----------
const bad1 = await req("POST", "/api/payments", { token: M, body: "{not valid json", headers: { "content-type": "application/json" } });
rec("MALFORMED_JSON", { status: bad1.status, err: bad1.json?.error });
const bad2 = await req("POST", "/api/payments", { token: M, body: JSON.stringify({ studentId: XSSID, amount: 1, method: "CASH" }), headers: { "content-type": "text/plain" } });
rec("JSON_WITH_TEXT_PLAIN_CT", { status: bad2.status, txnAmount: bad2.json?.txn?.amount, err: bad2.json?.error });
const bad3 = await req("POST", "/api/payments", { token: M, body: "studentId=x&amount=5", headers: { "content-type": "application/x-www-form-urlencoded" } });
rec("FORM_URLENCODED_BODY", { status: bad3.status, err: bad3.json?.error });
const bad4 = await new Promise(async (resolve) => {
  const res = await fetch("http://127.0.0.1:4311/api/payments", {
    method: "POST", headers: { cookie: `nokhba_session=${M}`, "content-type": "application/json" },
    body: null,
  });
  const j = await res.text();
  resolve({ status: res.status, err: j.slice(0, 90) });
});
rec("EMPTY_BODY_POST", bad4);
const bad5 = await req("POST", "/api/payments", { token: M, body: "[1,2,3]" });
rec("ARRAY_BODY", { status: bad5.status, err: bad5.json?.error });
const bad6 = await req("POST", "/api/payments", { token: M, body: '"just a string"' });
rec("STRING_BODY", { status: bad6.status, err: bad6.json?.error });
const bad7 = await req("PATCH", "/api/students/" + XSSID, { token: M, body: { name: { $ne: null } } });
rec("OBJECT_NAME_TYPE_CONFUSION", { status: bad7.status, err: bad7.json?.error?.slice(0, 80) });

// check the receipt HTML SSR page for the XSS student (rendering escaping)
if (XSSID) {
  const pays = await req("GET", `/api/payments?studentId=${XSSID}&limit=1`, { token: M });
  const receiptNo = pays.json?.payments?.[0]?.receipt?.number;
  if (receiptNo) {
    const page = await fetch("http://127.0.0.1:4311/receipts/" + receiptNo, { headers: { cookie: `nokhba_session=${M}` } });
    const html = await page.text();
    rec("RECEIPT_SSR_XSS_CHECK", {
      status: page.status,
      rawScriptTag: html.includes("<script>alert(1)"),
      escaped: html.includes("&lt;script&gt;"),
      receiptNo,
    });
  }
}

fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/t4-validation.json", JSON.stringify(results, null, 2));
console.log("DONE_T4", "xssStudentId=" + XSSID);
