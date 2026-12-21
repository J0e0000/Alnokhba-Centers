// T3 — Cross-center isolation: mgr2 (second center) vs main-center resources
import { req } from "./harness.mjs";
import fs from "node:fs";

const toks = JSON.parse(fs.readFileSync("/home/z/my-project/qa/tmp/agent4/tokens.json", "utf8"));
const results = [];
const rec = (name, detail) => { results.push({ name, ...detail }); console.log(name, JSON.stringify(detail).slice(0, 400)); };

const M = toks.mgr2;
const leak = (r) => {
  const s = JSON.stringify(r.json || {});
  return { status: r.status, hasName: /طالب QA|20000/.test(s), body: (r.json ? JSON.stringify(r.json) : r.text || "").slice(0, 160) };
};

const MAIN_STUDENT = "cmxwusxvm002tvlkhmxc5q9mn";
const MAIN_SESSION = "cmxwusxzf01y8vlkhjpzbqhyt";
const MAIN_GROUP = "cmxwusxuy0024vlkhbg1l3ghi";
const MAIN_RECEIPT = "cmxwvav0s00exvlwo4dcok9ib";
const MAIN_TXN = "cmxwusy3o04gkvlkh79n5cs7i";

const tests = [
  ["GET", `/api/students/${MAIN_STUDENT}`, undefined],
  ["GET", `/api/students/${MAIN_STUDENT}/card`, undefined],
  ["PATCH", `/api/students/${MAIN_STUDENT}`, { name: "qa4 isolation probe" }],
  ["POST", "/api/payments", { studentId: MAIN_STUDENT, amount: -100, method: "CASH" }],
  ["POST", "/api/refunds", { studentId: MAIN_STUDENT, cashEgp: 5, reason: "qa4 cross-center probe" }],
  ["GET", `/api/sessions/${MAIN_SESSION}`, undefined],
  ["GET", `/api/sessions/${MAIN_SESSION}/records`, undefined],
  ["POST", "/api/refunds/lecture", { sessionId: MAIN_SESSION, policy: "A", reason: "qa4 cross-center probe" }],
  ["POST", "/api/academics", { type: "reorder", orderedIds: [MAIN_GROUP] }],
  ["GET", "/api/receipts", undefined],
  ["GET", `/api/receipts/${MAIN_RECEIPT}`, undefined],
  ["GET", `/api/payments?studentId=${MAIN_STUDENT}`, undefined],
  ["GET", "/api/expenses", undefined],
  ["GET", "/api/reconcile", undefined],
  ["GET", "/api/registrations", undefined],
  ["GET", "/api/teacher-requests", undefined],
  ["GET", "/api/lookup?q=طالب QA 20000", undefined],
  ["GET", "/api/reception/search?q=20000", undefined],
];

for (const [method, path, body] of tests) {
  const r = await req(method, path, { token: M, body });
  rec(`${method} ${path}`, leak(r));
  if (method !== "GET") await new Promise(res => setTimeout(res, 150));
}

// student list scoping: mgr2 list must not contain main-center students
const list = await req("GET", "/api/students?limit=2000", { token: M });
const students = list.json?.students || list.json?.items || list.json || [];
const arr = Array.isArray(students) ? students : students.items || [];
rec("MGR2_STUDENT_LIST", {
  status: list.status, count: arr.length,
  mainCenterIds: arr.filter(s => s.id === MAIN_STUDENT).length,
  centerIds: [...new Set(arr.map(s => s.centerId).filter(Boolean))].slice(0, 5),
});

// main-center manager sanity: same GET student works for mgr
const mgrView = await req("GET", `/api/students/${MAIN_STUDENT}`, { token: toks.mgr });
rec("MGR_MAIN_STUDENT_ACCESS", { status: mgrView.status, name: mgrView.json?.student?.name || mgrView.json?.name });

fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/t3-isolation.json", JSON.stringify(results, null, 2));
console.log("DONE_T3");
