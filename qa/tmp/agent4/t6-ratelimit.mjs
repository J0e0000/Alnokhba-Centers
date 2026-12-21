// T6 — Rate limiting map: signup, teacher message-students, students POST spam
import { req, login, tokenOf, USERS } from "./harness.mjs";
import fs from "node:fs";

const results = [];
const rec = (name, detail) => { results.push({ name, ...detail }); console.log(name, JSON.stringify(detail).slice(0, 400)); };

// ---------- signup limit (5/hour per IP) ----------
const su = [];
for (let i = 0; i < 7; i++) {
  const r = await req("POST", "/api/auth", { body: { action: "signup", name: "QA دوبلكيت " + i, username: "qa4-signup-" + Date.now() + "-" + i, password: "SignupQa!2026x", phone: "01000000" + String(500 + i) } });
  su.push(r.status);
  if (r.status !== 201 && i < 2) rec("SIGNUP_ERR", { i, err: r.json?.error?.slice(0, 60) });
  await new Promise(res => setTimeout(res, 80));
}
rec("SIGNUP_7X", { statuses: su, got429: su.includes(429), first429At: su.indexOf(429) + 1 });

// ---------- teacher portal login + message-students (5/hour per teacher) ----------
const tlogin = await req("POST", "/api/teacher-portal", { body: { phone: "01000000001", code: "1101" } });
const tCookies = tlogin.setCookies || [];
const tSess = (tCookies.find(c => c.startsWith("nokhba_teacher")) || "").split(";")[0];
rec("TEACHER_PORTAL_LOGIN", { status: tlogin.status, cookies: tCookies.map(c => c.split("=")[0] + (c.toLowerCase().includes("httponly") ? " [HttpOnly]" : "")) });
const msg = [];
for (let i = 0; i < 7; i++) {
  const r = await req("POST", "/api/teacher-portal/message-students", {
    headers: { cookie: tSess },
    body: { targetType: "student", studentId: "cmxwusxvm002tvlkhmxc5q9mn", text: "رسالة اختبار QA rate limit " + i },
  });
  msg.push(r.status);
  if (r.status !== 201 && r.status !== 200) rec("TMSG_ERR", { i, status: r.status, err: r.json?.error?.slice(0, 70) });
  await new Promise(res => setTimeout(res, 80));
}
rec("TMSG_7X", { statuses: msg, got429: msg.includes(429), first429At: msg.indexOf(429) + 1 });

// ---------- students POST spam (invalid bodies to avoid creation) ----------
const sp = [];
for (let i = 0; i < 8; i++) {
  const r = await req("POST", "/api/students", { token: USERS.mgr.token, body: { name: "x" } });
  sp.push(r.status);
  await new Promise(res => setTimeout(res, 60));
}
rec("STUDENTS_POST_SPAM_8X_INVALID", { statuses: sp, got429: sp.includes(429), first429At: sp.indexOf(429) + 1 });

// ---------- zaki / misc endpoints limit probe (GET students spam) ----------
const gs = [];
for (let i = 0; i < 30; i++) {
  const r = await req("GET", "/api/students?limit=1", { token: USERS.mgr.token });
  gs.push(r.status);
}
rec("STUDENTS_GET_SPAM_30X", { distinct: [...new Set(gs)], got429: gs.includes(429) });

fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/t6-ratelimit.json", JSON.stringify(results, null, 2));
console.log("DONE_T6");
