// تنظيف موضعي لمخلفات أول تشغيل + فحص باندل البورتال المصحّح
const BASE = "https://alnokhba-centers-nine.vercel.app";
function cookiesFrom(res) { return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); }
async function api(path, opts = {}, cookie = "") {
  const res = await fetch(BASE + path, { ...opts, headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) }, signal: AbortSignal.timeout(30000) });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: cookiesFrom(res) };
}
const login = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "qae-mgr-99", password: "Qae#2026" }) });
const staffCookie = login.cookie;

// 1) الطلاب المؤرشفين اللي اسمهم "طالب فتح تلقائي" → شيل تسجيلهم من مجموعات "اختبار فتح تلقائي *"
const studs = await api("/api/students?q=" + encodeURIComponent("طالب فتح تلقائي"), {}, staffCookie);
for (const s of (studs.json.students ?? [])) {
  const detail = await api(`/api/students/${s.id}`, {}, staffCookie);
  const regs = detail.json.student?.registrations ?? [];
  const testGroupIds = regs.filter((r) => String(r.group?.name ?? r.groupName ?? "").includes("اختبار فتح تلقائي")).map((r) => r.groupId ?? r.group?.id);
  if (testGroupIds.length) {
    const rg = await api(`/api/students/${s.id}`, { method: "PATCH", body: JSON.stringify({ removeGroupIds: testGroupIds }) }, staffCookie);
    console.log(`إلغاء تسجيل ${s.name} (${s.code}) من ${testGroupIds.length} مجموعة: ${rg.status}`);
    for (const gid of testGroupIds) {
      const dg = await api(`/api/academics?type=group&id=${gid}`, { method: "DELETE" }, staffCookie);
      console.log(`  محاولة مسح مجموعة ${gid}: ${dg.status} ${dg.status === 200 ? "اتمسحت" : (dg.json.error ?? "")}`);
    }
  }
}

// 2) فحص باندل البورتال — strings الـ lightbox الحقيقية
const html = await (await fetch(`${BASE}/portal`, { signal: AbortSignal.timeout(30000) })).text();
const chunks = [...new Set([...html.matchAll(/\/_next\/static\/[^"']+\.js/g)].map((m) => m[0]))];
let hit = null;
for (const c of chunks) {
  const js = await (await fetch(BASE + c, { signal: AbortSignal.timeout(30000) })).text();
  const marks = ["اسحب لتحت للإغلاق", "قفل عارض الصورة", "الصورة مش متاحة حاليًا"];
  const found = marks.filter((m) => js.includes(m));
  if (found.length) { hit = { chunk: c.split("/").pop(), found }; break; }
}
console.log(hit ? `BUNDLE PASS — ${hit.chunk} فيه: ${hit.found.join(" + ")} (من ${chunks.length} chunk)` : `BUNDLE FAIL — مفيش من ${chunks.length} chunk`);
