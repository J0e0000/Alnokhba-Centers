/** تحقق من انتشار آخر build على الإنتاج: GET /api/admin لازم يرجع حقل teachers (ميزة شاشة الحسابات). */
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
const d = adm.json;
if (!d) { console.log("no data", adm.status); process.exit(1); }
if (Array.isArray(d.teachers)) {
  console.log("✓ النشر الجديد عايش — teachers:", d.teachers.length, "مدرس | users:", (d.users ?? []).length, "حساب");
  console.log("  عينة مدرسين:", d.teachers.slice(0, 3).map((t) => `${t.name} (#${t.loginCode ?? "—"}${t.staffUsername ? " · حساب: " + t.staffUsername : ""})`).join(" | "));
} else {
  console.log("✗ حقل teachers مش موجود — النشر لسه ماوصلش (جرب تاني بعد دقيقة)");
}
