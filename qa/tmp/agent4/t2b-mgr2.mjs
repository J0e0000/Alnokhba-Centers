// T2b — redo mgr2 column via admin support-session (fixed cookie capture)
import { req, login, tokenOf, USERS } from "./harness.mjs";
import fs from "node:fs";

const results = [];
const rec = (name, detail) => { results.push({ name, ...detail }); console.log(name, JSON.stringify(detail).slice(0, 600)); };

const MAIN_STUDENT = "cmxwusxvm002tvlkhmxc5q9mn";
const NO_REFUND = "qa-no-such-refund";
const NO_USER = "qa-no-such-user-0000";
const NO_GROUP = "qa-no-such-group-0000";

const adminLogin = await login(USERS.admin.username, USERS.admin.password);
const adminTok = tokenOf(adminLogin);
rec("ADMIN_LOGIN", { status: adminLogin.status, setCookies: adminLogin.setCookies?.map(c => c.split(";")[0]) });

const ss = await req("POST", "/api/admin", {
  token: adminTok,
  body: { action: "support-start", targetUserId: "cmxwusxq9000avlkhn4a6nwwn", reason: "QA agent4 authz matrix: mgr2 direct login creds invalid" },
});
const mgr2Tok = tokenOf(ss);
rec("MGR2_SUPPORT_SESSION", { status: ss.status, gotToken: !!mgr2Tok, allCookies: ss.setCookies?.map(c => c.split(";")[0]) });

const who = await req("GET", "/api/auth", { token: mgr2Tok });
rec("MGR2_IDENTITY", { role: who.json?.user?.role, centerId: who.json?.user?.centerId, support: who.json?.user?.support });

const probes = [
  ["POST", "/api/payments", { studentId: MAIN_STUDENT, amount: -100, method: "CASH" }],
  ["POST", "/api/refunds", {}],
  ["PATCH", "/api/refunds", { id: NO_REFUND, reason: "qa matrix probe" }],
  ["POST", "/api/refunds/lecture", {}],
  ["POST", "/api/reconcile", {}],
  ["PATCH", "/api/staff", { id: NO_USER, name: "qa probe" }],
  ["GET", "/api/staff", undefined],
  ["POST", "/api/academics", { type: "reorder", orderedIds: [NO_GROUP] }],
  ["PATCH", "/api/center/capabilities", {}],
  ["GET", "/api/audit", undefined],
  ["POST", "/api/expenses", { amount: "-5", category: "OTHER" }],
  ["GET", "/api/accounting", undefined],
  ["GET", "/api/admin", undefined],
  ["GET", "/api/admin/analytics", undefined],
  ["GET", "/api/admin/backup", undefined],
  ["GET", "/api/payments?limit=1", undefined],
  ["GET", "/api/students?limit=1", undefined],
];

const matrix = {};
for (const [method, path, body] of probes) {
  const r = await req(method, path, { token: mgr2Tok, body });
  matrix[`${method} ${path.split("?")[0]}`] = { status: r.status, err: (r.json?.error || "").slice(0, 100) };
  if (method !== "GET") await new Promise(res => setTimeout(res, 150));
}
rec("MGR2_MATRIX", { matrix });

// mgr2 GET /api/staff — verify only SECOND center staff returned (no leak of main center)
const staff = await req("GET", "/api/staff", { token: mgr2Tok });
rec("MGR2_STAFF_SCOPE", {
  status: staff.status,
  staffCenterIds: [...new Set((staff.json?.staff || []).map(s => s.centerId))],
  names: (staff.json?.staff || []).map(s => s.name),
});

// mgr2 audit — only second center
const aud = await req("GET", "/api/audit", { token: mgr2Tok });
rec("MGR2_AUDIT_SCOPE", {
  status: aud.status,
  centerIds: [...new Set((aud.json?.logs || []).map(l => l.centerId))],
  total: aud.json?.total,
});

fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/t2b-mgr2.json", JSON.stringify({ mgr2Tok, matrix, results }, null, 2));
// update shared tokens file
const toks = JSON.parse(fs.readFileSync("/home/z/my-project/qa/tmp/agent4/tokens.json", "utf8"));
toks.mgr2 = mgr2Tok; toks.admin = adminTok;
fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/tokens.json", JSON.stringify(toks));
console.log("DONE_T2B");
