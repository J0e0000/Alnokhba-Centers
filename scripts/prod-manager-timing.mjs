/** قياس زمن endpoints اليومية بدخول مدير سنتر (قراءة فقط) — تشخيص البطء. */
const BASE = "https://alnokhba-centers-nine.vercel.app";
function cookieOf(res) { return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); }
async function api(path, opts = {}, cookie = "") {
  const t0 = Date.now();
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { "Content-Type": "application/json", "Origin": BASE, ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
    signal: AbortSignal.timeout(60000),
  });
  const ms = Date.now() - t0;
  let json = null; try { json = JSON.parse(await res.text()); } catch {}
  return { status: res.status, json, ms, cookie: cookieOf(res) };
}
const login = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "manager", password: "nokhba123" }) });
console.log("manager login:", login.status, `${login.ms}ms`);
if (login.status !== 200) { console.log("manager seed login failed — stop"); process.exit(0); }
const c = login.cookie;
for (const p of ["/api/auth", "/api/dashboard", "/api/students?pageSize=50", "/api/sessions?days=7", "/api/attendance/today", "/api/reception"]) {
  const times = [];
  let st = 0;
  for (let i = 0; i < 3; i++) { const r = await api(p, {}, c); times.push(r.ms); st = r.status; }
  console.log(`timing ${p}: ${times.join(" / ")} ms (status ${st})`);
}
