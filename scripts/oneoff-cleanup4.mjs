const BASE = "https://alnokhba-centers-nine.vercel.app";
function cookiesFrom(res) { return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); }
async function api(path, opts = {}, cookie = "") {
  const res = await fetch(BASE + path, { ...opts, headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) }, signal: AbortSignal.timeout(30000) });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: cookiesFrom(res) };
}
const { cookie } = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "qae-mgr-99", password: "Qae#2026" }) });
const studs = await api(`/api/students?status=ARCHIVED&q=${encodeURIComponent("فتح تلقائي")}`, {}, cookie);
const acad = await api("/api/academics", {}, cookie);
const groups = (acad.json.groups ?? []).filter((g) => String(g.name).includes("اختبار فتح تلقائي"));
for (const s of (studs.json.students ?? [])) {
  for (const g of groups) {
    const rg = await api(`/api/students/${s.id}`, { method: "PATCH", body: JSON.stringify({ removeGroupIds: [g.id] }) }, cookie);
    console.log(`إلغاء تسجيل ${s.code} من ${g.name}: ${rg.status}`);
  }
}
for (const g of groups) {
  const dg = await api(`/api/academics?type=group&id=${g.id}`, { method: "DELETE" }, cookie);
  console.log(`مسح «${g.name}»: ${dg.status} ${dg.status === 200 ? "تمسحت ✓" : (dg.json.error ?? "")}`);
}
