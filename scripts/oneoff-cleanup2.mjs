const BASE = "https://alnokhba-centers-nine.vercel.app";
function cookiesFrom(res) { return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); }
async function api(path, opts = {}, cookie = "") {
  const res = await fetch(BASE + path, { ...opts, headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) }, signal: AbortSignal.timeout(30000) });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: cookiesFrom(res) };
}
const { cookie } = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "qae-mgr-99", password: "Qae#2026" }) });
for (const status of ["ARCHIVED", "ACTIVE"]) {
  const studs = await api(`/api/students?status=${status}&q=${encodeURIComponent("فتح تلقائي")}`, {}, cookie);
  for (const s of (studs.json.students ?? [])) {
    const detail = await api(`/api/students/${s.id}`, {}, cookie);
    const regs = detail.json.student?.registrations ?? detail.json.registrations ?? [];
    const gids = regs.map((r) => r.groupId ?? r.group?.id).filter(Boolean);
    console.log(`طالب ${s.name} (${s.code}) status=${s.status} regs=${JSON.stringify(regs.map(r => ({ g: r.group?.name ?? r.groupName, id: r.groupId })))}`);
    if (gids.length) {
      const rg = await api(`/api/students/${s.id}`, { method: "PATCH", body: JSON.stringify({ removeGroupIds: gids }) }, cookie);
      console.log(`  إلغاء التسجيل: ${rg.status}`);
      for (const gid of gids) {
        const dg = await api(`/api/academics?type=group&id=${gid}`, { method: "DELETE" }, cookie);
        console.log(`  مسح المجموعة: ${dg.status} ${dg.status === 200 ? "تمسحت ✓" : (dg.json.error ?? "")}`);
      }
    }
  }
}
