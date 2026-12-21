// Agent 4 harness — HTTP helpers for QA against staging :4311
import fs from "node:fs";
const BASE = "http://127.0.0.1:4311";
const CREDS = JSON.parse(fs.readFileSync("/home/z/my-project/qa/staging-credentials.json", "utf8"));

export function creds() { return CREDS; }

export function userByLabel(labelPart) {
  return CREDS.users.find(u => (u.label || "").includes(labelPart) || (u.username || "").startsWith(labelPart));
}

export const USERS = {
  mgr: CREDS.users.find(u => u.username.startsWith("qa-mgr-")),
  recRich: CREDS.users.find(u => u.username.includes("rec-rich")),
  recPoor: CREDS.users.find(u => u.username.includes("rec-poor")),
  mgr2: CREDS.users.find(u => u.username.startsWith("qa-mgr2")),
  admin: CREDS.users.find(u => u.role === "ADMIN"),
  teach1: CREDS.users.find(u => u.username.includes("teach-1")),
};

export async function req(method, path, { token, body, headers = {}, raw = false } = {}) {
  const h = { ...headers };
  if (token) h.cookie = `nokhba_session=${token}`;
  if (body !== undefined && body !== null && !(body instanceof Buffer) && !(body instanceof ArrayBuffer)) {
    h["content-type"] = "application/json";
  }
  const res = await fetch(BASE + path, {
    method,
    headers: h,
    body: body === undefined || body === null ? undefined : (typeof body === "string" || body instanceof Buffer || body instanceof ArrayBuffer ? body : JSON.stringify(body)),
    redirect: "manual",
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  return raw ? res : { status: res.status, headers: Object.fromEntries(res.headers.entries()), setCookies, json, text: json ? undefined : text.slice(0, 300), bodyLen: text.length };
}

export async function login(username, password) {
  const res = await req("POST", "/api/auth", { body: { username, password } });
  return res; // {status, headers, json}
}

export function tokenOf(res) {
  const list = res.setCookies || [res.headers?.["set-cookie"] || ""];
  for (const sc of list) {
    const m = (sc || "").match(/nokhba_session=([a-f0-9]+)/);
    if (m) return m[1];
  }
  return null;
}

// refresh all tokens by login; fall back to seeded tokens
export async function refreshTokens() {
  const out = {};
  for (const [k, u] of Object.entries(USERS)) {
    if (!u) continue;
    const r = await login(u.username, u.password);
    out[k] = { token: tokenOf(r) || u.token, status: r.status, setCookie: r.headers["set-cookie"] || "" };
  }
  return out;
}

export function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
