// تنظيف داتا اختبار العارض: مسح الإعلان + أرشفة الطالب
const BASE = "https://alnokhba-centers-nine.vercel.app";
function cookiesFrom(res) { return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); }
async function api(path, opts = {}, cookie = "") {
  const res = await fetch(BASE + path, { ...opts, headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) }, signal: AbortSignal.timeout(30000) });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: cookiesFrom(res) };
}
const { cookie } = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "qae-mgr-99", password: "Qae#2026" }) });
const anns = await api("/api/announcements", {}, cookie);
for (const a of (anns.json.announcements ?? [])) {
  if (String(a.title).startsWith("اختبار عارض الصور") || String(a.title).startsWith("اختبار صورة حي")) {
    const d = await api(`/api/announcements/${a.id}`, { method: "DELETE" }, cookie);
    console.log(`مسح إعلان «${a.title}»: ${d.status}`);
  }
}
const studs = await api(`/api/students?status=ACTIVE&q=${encodeURIComponent("طالب عارض الصور")}`, {}, cookie);
for (const s of (studs.json.students ?? [])) {
  const a = await api(`/api/students/${s.id}`, { method: "PATCH", body: JSON.stringify({ status: "ARCHIVED" }) }, cookie);
  console.log(`أرشفة الطالب ${s.name} (${s.code}): ${a.status}`);
}
console.log("تنظيف تم");
