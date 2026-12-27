/** قراءة AuditLog من الإنتاج — آخر لوجات بناء Vercel (vercel-build) + حالة أحدث deploy. */
const BASE = "https://alnokhba-centers-nine.vercel.app";
function cookieOf(res) { return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); }
async function api(path, opts = {}, cookie = "") {
  const res = await fetch(BASE + path, { ...opts, headers: { "Content-Type": "application/json", "Origin": BASE, ...(cookie ? { cookie } : {}) }, signal: AbortSignal.timeout(60000) });
  let json = null; try { json = JSON.parse(await res.text()); } catch {}
  return { status: res.status, json, cookie: cookieOf(res) };
}
const login = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "admin", password: "nokhba123" }) });
if (login.status !== 200) { console.log("login failed", login.status); process.exit(1); }
const adm = await api("/api/admin", {}, login.cookie);
const logs = adm.json?.recentLogs ?? [];
console.log("آخر", logs.length, "لوج:");
for (const l of logs) {
  const when = new Date(l.createdAt).toISOString().replace("T", " ").slice(0, 19);
  console.log(`[${when}] ${l.userName}: ${String(l.action).slice(0, 180)}`);
}
