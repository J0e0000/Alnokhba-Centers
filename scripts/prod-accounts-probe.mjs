/** فحص حي للإنتاج (قراءة فقط): عدد حسابات الأدمن + السنترات + الموظفين + المدرسين
 *  وقياس زمن الاستجابة لأهم endpoints عشان تشخيص البطء.
 *  الدخول بحساب الأدمن الحالي من الـ seed (admin/nokhba123) — بدون أي تعديل بيانات. */
const BASE = "https://alnokhba-centers-nine.vercel.app";

function cookieOf(res) {
  const set = res.headers.getSetCookie?.() ?? [];
  return set.map((c) => c.split(";")[0]).join("; ");
}
async function api(path, opts = {}, cookie = "") {
  const t0 = Date.now();
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { "Content-Type": "application/json", "Origin": BASE, ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
    signal: AbortSignal.timeout(60000),
  });
  const ms = Date.now() - t0;
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, ms, cookie: cookieOf(res) };
}

const login = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "admin", password: "nokhba123" }) });
console.log("login:", login.status, `${login.ms}ms`);
if (login.status !== 200) process.exit(1);
const c = login.cookie;

const adm = await api("/api/admin", {}, c);
console.log("GET /api/admin:", adm.status, `${adm.ms}ms`);
const d = adm.json;
if (d) {
  const admins = (d.users ?? []).filter((u) => u.role === "ADMIN" && u.centerId === null);
  console.log("platform admins:", JSON.stringify(admins.map((a) => ({ username: a.username, name: a.name, isActive: a.isActive }))));
  console.log("centers:", (d.centers ?? []).map((x) => ({ name: x.name, slug: x.slug, users: x._count?.users, students: x._count?.students?.ACTIVE ?? x._count?.students })));
  console.log("center staff count:", (d.users ?? []).filter((u) => u.centerId !== null).length);
}

// قياس زمن أهم endpoints (قراءة فقط) — 3 مرات لكل واحد ونآخذ المتوسط
const probes = ["/api/auth", "/api/dashboard", "/api/students?pageSize=50", "/api/teachers", "/api/groups", "/api/sessions?days=7", "/api/admin"];
for (const p of probes) {
  const times = [];
  for (let i = 0; i < 3; i++) {
    const r = await api(p, {}, c);
    times.push(r.ms);
  }
  console.log(`timing ${p}: ${times.join(" / ")} ms (status ${await api(p, {}, c).then((x) => x.status)})`);
}
