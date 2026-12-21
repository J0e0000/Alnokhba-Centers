// T2 — Authorization matrix + mgr2 support-session setup + teacher payments-GET exposure check
import { req, login, tokenOf, USERS } from "./harness.mjs";
import fs from "node:fs";

const results = [];
const rec = (name, detail) => { results.push({ name, ...detail }); console.log(name, JSON.stringify(detail).slice(0, 500)); };

const MAIN_STUDENT = "cmxwusxvm002tvlkhmxc5q9mn";
const NO_REFUND = "qa-no-such-refund";
const NO_USER = "qa-no-such-user-0000";
const NO_GROUP = "qa-no-such-group-0000";

// ---------- tokens ----------
const tokens = {};
const fresh = {};
for (const [k, u] of [["mgr", USERS.mgr], ["recRich", USERS.recRich], ["teach1", USERS.teach1]]) {
  const r = await login(u.username, u.password);
  tokens[k] = tokenOf(r) || u.token;
  fresh[k] = r.status;
}
tokens.recPoor = USERS.recPoor.token; // seeded (password mismatch documented separately)
fresh.recPoor = "seeded-token";

// mgr2: direct login broken (wrong documented password, seeded token invalid) →
// use admin support-session (role/center identical to mgr2: MANAGER of second center)
const adminLogin = await login(USERS.admin.username, USERS.admin.password);
tokens.admin = tokenOf(adminLogin);
rec("ADMIN_LOGIN", { status: adminLogin.status });
const ss = await req("POST", "/api/admin", {
  token: tokens.admin,
  body: { action: "support-start", targetUserId: "cmxwusxq9000avlkhn4a6nwwn", reason: "QA agent4 authz matrix: mgr2 direct login creds invalid" },
});
const scCookie = ss.headers["set-cookie"] || "";
const m = scCookie.match(/nokhba_session=([a-f0-9]+)/);
tokens.mgr2 = m ? m[1] : null;
rec("MGR2_SUPPORT_SESSION", { status: ss.status, gotToken: !!tokens.mgr2, supportId: ss.json?.supportId || ss.json?.ok });
// sanity: who am I as mgr2?
const who = await req("GET", "/api/auth", { token: tokens.mgr2 });
rec("MGR2_IDENTITY", { role: who.json?.user?.role, centerId: who.json?.user?.centerId, name: who.json?.user?.name, support: !!who.json?.user?.support });

// ---------- matrix ----------
const probes = [
  ["POST", "/api/payments", { studentId: MAIN_STUDENT, amount: -100, method: "CASH" }],   // authz-pass → 400 (>0 check); denied → 403
  ["POST", "/api/refunds", {}],                                                            // authz-pass → 400 "اختار الطالب"; denied → 403
  ["PATCH", "/api/refunds", { id: NO_REFUND, reason: "qa matrix probe" }],                 // manager → 404; others → 403
  ["POST", "/api/refunds/lecture", {}],                                                    // manager → 400; others → 403
  ["POST", "/api/reconcile", {}],                                                          // manager → 200; others → 403
  ["PATCH", "/api/staff", { id: NO_USER, name: "qa probe" }],                              // manager → 404; others → 403
  ["GET", "/api/staff", undefined],                                                        // manager → 200; others → 403
  ["POST", "/api/academics", { type: "reorder", orderedIds: [NO_GROUP] }],                 // manager → 400; others → 403
  ["PATCH", "/api/center/capabilities", {}],                                               // manager → 400; others → 403
  ["GET", "/api/audit", undefined],                                                        // manager → 200; others → 403
  ["POST", "/api/expenses", { amount: "-5", category: "OTHER" }],                          // ADD_EXPENSE → 422; else 403
  ["GET", "/api/accounting", undefined],                                                   // manager → 200; others → 403
  ["GET", "/api/admin", undefined],                                                        // admin → 200; others → 403
  ["GET", "/api/admin/analytics", undefined],                                              // admin → 200; others → 403
  ["GET", "/api/admin/backup", undefined],                                                 // admin → 200; others → 403
  ["GET", "/api/payments?limit=1", undefined],                                             // center-user readable — teacher exposure probe
];

const principalNames = { teach1: "teacher", recPoor: "rec-poor", recRich: "rec-rich", mgr: "mgr", mgr2: "mgr2(second-center)", admin: "admin" };
const matrix = {};
for (const [pn, tok] of Object.entries(tokens)) {
  matrix[pn] = {};
  for (const [method, path, body] of probes) {
    const r = await req(method, path, { token: tok, body });
    matrix[pn][`${method} ${path.split("?")[0]}`] = { status: r.status, err: (r.json?.error || "").slice(0, 80) };
    // spread out mutating calls a bit
    if (method !== "GET") await new Promise(res => setTimeout(res, 120));
  }
}
rec("MATRIX", { matrix });

// ---------- real granted-path confirmations (minimal synthetic mutations) ----------
const idem = "qa4-matrix-pay-" + Date.now();
const pay = await req("POST", "/api/payments", { token: tokens.recRich, body: { studentId: MAIN_STUDENT, amount: 1, method: "CASH" }, headers: { "idempotency-key": idem } });
rec("REAL_PAYMENT_REC_RICH", { status: pay.status, txn: pay.json?.txn, receipt: pay.json?.receipt, replayFlag: pay.json?.idempotentReplay });

const ridem = "qa4-matrix-refund-" + Date.now();
const refund = await req("POST", "/api/refunds", { token: tokens.recRich, body: { studentId: MAIN_STUDENT, cashEgp: 1, reason: "qa agent4 matrix refund probe" }, headers: { "idempotency-key": ridem } });
rec("REAL_REFUND_REC_RICH", { status: refund.status, refund: refund.json?.refund, balance: refund.json?.balance });

const exp = await req("POST", "/api/expenses", { token: tokens.recPoor, body: { amount: "1", category: "OTHER", note: "qa agent4 matrix expense probe" } });
rec("REAL_EXPENSE_REC_POOR", { status: exp.status, id: exp.json?.id });

// reconciliation real run as mgr (used later by T8; capture summary here too)
const recRun = await req("POST", "/api/reconcile", { token: tokens.mgr, body: {} });
rec("REAL_RECONCILE_MGR", { status: recRun.status, summary: recRun.json?.summary, critical: recRun.json?.criticalIssues?.length });

fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/t2-matrix.json", JSON.stringify({ tokens, matrix, results }, null, 2));
fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/tokens.json", JSON.stringify(tokens));
console.log("DONE_T2");
