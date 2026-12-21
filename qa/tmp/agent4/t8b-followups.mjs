// T8b/followups — host-gate via curl (reliable Host override), reconcile GET as mgr, read JSON results
import { DatabaseSync } from "node:sqlite";
import { execSync } from "node:child_process";
import fs from "node:fs";

const toks = JSON.parse(fs.readFileSync("/home/z/my-project/qa/tmp/agent4/tokens.json", "utf8"));
const M = toks.mgr;

// 1) host-gate with curl (curl honors -H Host)
const run = (cmd) => { try { return execSync(cmd, { encoding: "utf8" }); } catch (e) { return "ERR " + String(e.output?.[1] || e); } };
const hg1 = run(`curl -s -o /dev/null -w "%{http_code}" -H "Host: evil.com" http://127.0.0.1:4311/`);
const hg2 = run(`curl -s -o /dev/null -w "%{http_code}" -H "Host: evil.com" -H "Cookie: nokhba_session=${M}" http://127.0.0.1:4311/api/students?limit=1`);
const hg3 = run(`curl -s -H "Host: evil.com" -H "Cookie: nokhba_session=${M}" http://127.0.0.1:4311/api/students?limit=1 | head -c 120`);
console.log("HOSTGATE_CURL_ROOT:", hg1);
console.log("HOSTGATE_CURL_API:", hg2, String(hg3).slice(0, 120));

// 2) GET /api/reconcile as main mgr
const r1 = execSync(`curl -s -w "\\nHTTP:%{http_code}" -H "Cookie: nokhba_session=${M}" http://127.0.0.1:4311/api/reconcile | head -c 300`, { encoding: "utf8" });
console.log("RECONCILE_GET_MGR:", String(r1).slice(0, 320));

// 3) teacher portal login error (why 400?)
const r2 = execSync(`curl -s -w "\\nHTTP:%{http_code}" -X POST -H "content-type: application/json" -d '{"phone":"01000000001","code":"1101"}' http://127.0.0.1:4311/api/teacher-portal | head -c 200`, { encoding: "utf8" });
console.log("TEACHER_LOGIN:", String(r2).slice(0, 220));

// 4) compact JSON results
const t6 = JSON.parse(fs.readFileSync("/home/z/my-project/qa/tmp/agent4/t6-ratelimit.json", "utf8"));
for (const x of t6) if (x.name === "SIGNUP_7X") console.log("SIGNUP_7X:", JSON.stringify(x));
const t7 = JSON.parse(fs.readFileSync("/home/z/my-project/qa/tmp/agent4/t7-integrity.json", "utf8"));
const pick = ["hasBalanceColumn", "sampledStudents", "studentsWithTxns", "receiptChainChecked", "receiptChainBroken", "receiptChainBrokenSample", "orphanSessionTxns", "duplicateAttendanceGroups", "duplicateAttendanceSample", "refundsTotal", "refundsWithCashTxn", "refundCashTxnMissing", "refundCashTxnNotNegative", "refundStatusCounts", "duplicateTxnIdemKeys", "duplicateRefundIdemKeys", "overRefundedOrigTxns", "negPayments", "types", "lastRuns", "issues", "xssStudent", "xssReasonLen"];
for (const k of pick) if (t7[k] !== undefined) console.log("T7." + k + ":", JSON.stringify(t7[k]).slice(0, 400));
