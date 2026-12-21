// T1 — Authentication tests
import { req, login, tokenOf, USERS, sleep } from "./harness.mjs";
import fs from "node:fs";

const results = [];
const rec = (name, detail) => { results.push({ name, ...detail }); console.log(name, JSON.stringify(detail)); };

// ---------- 0) login + Set-Cookie flags ----------
const mgrLogin = await login(USERS.mgr.username, USERS.mgr.password);
rec("LOGIN_MGR", { status: mgrLogin.status, hasUser: !!mgrLogin.json?.user, setCookie: mgrLogin.headers["set-cookie"]?.slice(0, 160) });
const tokens = { mgr: tokenOf(mgrLogin) };
for (const [k, u] of [["recRich", USERS.recRich], ["recPoor", USERS.recPoor], ["mgr2", USERS.mgr2], ["teach1", USERS.teach1]]) {
  const r = await login(u.username, u.password);
  tokens[k] = tokenOf(r) || u.token;
  rec(`LOGIN_${k.toUpperCase()}`, { status: r.status, tokenFromSeed: !tokenOf(r) });
}

// cookie flags analysis (local http => expected httpOnly, SameSite=Lax, no Secure)
const sc = mgrLogin.headers["set-cookie"] || "";
rec("COOKIE_FLAGS", {
  httpOnly: /httponly/i.test(sc),
  sameSiteLax: /samesite=lax/i.test(sc),
  secure: /secure/i.test(sc),
  maxAgePresent: /max-age/i.test(sc),
  pathRoot: /path=\//i.test(sc),
  note: "local http build: VERCEL!=1 → Lax without Secure/Partitioned (production uses SameSite=None+Partitioned+Secure)",
});

// ---------- 1) brute force: 10 wrong passwords fast on a fake username ----------
const bruteUser = "qa-bf-nonexistent-" + Math.random().toString(36).slice(2, 8);
const statuses = [];
for (let i = 0; i < 10; i++) {
  const r = await login(bruteUser, "WrongPass" + i);
  statuses.push(r.status);
  if (i < 2) rec(`BRUTE_${i + 1}`, { status: r.status, err: r.json?.error?.slice(0, 60) });
}
rec("BRUTE_ALL10", { statuses, got429: statuses.includes(429), first429At: statuses.indexOf(429) + 1 });

// ---------- 2) brute force real username shape: does correct login still work? ----------
const mgrOk = await login(USERS.mgr2.username, USERS.mgr2.password);
rec("LOGIN_MGR2_AFTER_BRUTE_OTHER_USER", { status: mgrOk.status, works: !!tokenOf(mgrOk) });
tokens.mgr2 = tokenOf(mgrOk) || tokens.mgr2;

// ---------- 3) per-username durable limit on a REAL account (10 wrong passwords) ----------
// Uses mgr2 (not the main mgr) to avoid blocking other agents; window resets in 60s.
const statuses2 = [];
for (let i = 0; i < 10; i++) {
  const r = await login(USERS.mgr2.username, "Wrong" + i);
  statuses2.push(r.status);
}
rec("BRUTE_REAL_MGR2_10WRONG", { statuses2, got429: statuses2.includes(429), first429At: statuses2.indexOf(429) + 1 });
const mgr2Post = await login(USERS.mgr2.username, USERS.mgr2.password);
rec("LOGIN_MGR2_RIGHT_AFTER_FAILURES", { status: mgr2Post.status, blocked: mgr2Post.status === 429 });
// wait for the 60s window to reset, then confirm recovery
await sleep(62_000);
const mgr2Recover = await login(USERS.mgr2.username, USERS.mgr2.password);
rec("LOGIN_MGR2_AFTER_WINDOW", { status: mgr2Recover.status, recovered: !!tokenOf(mgr2Recover) });
if (tokenOf(mgr2Recover)) tokens.mgr2 = tokenOf(mgr2Recover);

// ---------- 4) garbage / empty / expired session tokens ----------
for (const [label, tok] of [
  ["GARBAGE_TOKEN", "deadbeef".repeat(8)],
  ["EMPTY_TOKEN", ""],
  ["SQLI_TOKEN", "' OR 1=1 --"],
  ["LONG_TOKEN", "a".repeat(300)],
]) {
  const r = await req("GET", "/api/students?limit=1", { token: tok || undefined, headers: tok ? {} : { cookie: "nokhba_session=" } });
  rec(`SESSION_${label}`, { status: r.status, err: r.json?.error?.slice(0, 60) });
}
const noCookie = await req("GET", "/api/students?limit=1");
rec("SESSION_NO_COOKIE", { status: noCookie.status, err: noCookie.json?.error?.slice(0, 60) });

// ---------- 5) logout then reuse (session fixation / replay) ----------
const t = tokens.mgr2;
const out = await req("DELETE", "/api/auth", { token: t });
rec("LOGOUT", { status: out.status, body: out.json });
const reuse = await req("GET", "/api/auth", { token: t });
rec("REUSE_AFTER_LOGOUT_GET_AUTH", { status: reuse.status, userNull: reuse.json?.user === null || reuse.json?.user === undefined });
const reusePay = await req("GET", "/api/payments?limit=1", { token: t });
rec("REUSE_AFTER_LOGOUT_PROTECTED", { status: reusePay.status, err: reusePay.json?.error?.slice(0, 60) });
const delAgain = await req("DELETE", "/api/auth", { token: t });
rec("SECOND_LOGOUT_SAME_TOKEN", { status: delAgain.status });

// ---------- 6) token entropy check ----------
rec("TOKEN_FORMAT", { mgrTokenLen: tokens.mgr?.length, hex: /^[a-f0-9]+$/.test(tokens.mgr || "") });

fs.writeFileSync("/home/z/my-project/qa/tmp/agent4/t1-auth.json", JSON.stringify(results, null, 2));
console.log("DONE_T1", results.length);
