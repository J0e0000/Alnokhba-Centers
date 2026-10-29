// إعداد اختبار الـ lightbox + الـ gallery: طالب جديد (بدون مجموعة — البورتال محتاج كود+تليفون بس)
// + إعلان بـ 3 صور حقيقية مختلفة → عشان تمرير الـ gallery يتقاس بصريًا (كل صورة شكلها مختلف)
import { readFileSync } from "node:fs";
const BASE = "https://alnokhba-centers-nine.vercel.app";
function cookiesFrom(res) { return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); }
async function api(path, opts = {}, cookie = "") {
  const res = await fetch(BASE + path, { ...opts, headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) }, signal: AbortSignal.timeout(30000) });
  return { status: res.status, json: await res.json().catch(() => ({})), cookie: cookiesFrom(res) };
}
const { cookie: staffCookie } = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "qae-mgr-99", password: "Qae#2026" }) });
if (!staffCookie) { console.log("فشل الدخول"); process.exit(1); }

const acad = await api("/api/academics", {}, staffCookie);
const gradeId = acad.json.grades?.[0]?.id ?? null;
const phone = `0100${Math.floor(1000000 + Math.random() * 8999999)}`.slice(0, 11);
const st = await api("/api/students", { method: "POST", body: JSON.stringify({ name: "طالب عارض الصور", phone, gradeId, parentName: "ولي", parentPhone: `0110${Math.floor(1000000 + Math.random() * 8999999)}`.slice(0, 11) }) }, staffCookie);
const stud = st.json.student ?? {};
if (!stud.code) { console.log("فشل إنشاء الطالب", st.status, st.json.error); process.exit(1); }

// 3 صور حقيقية مختلفة المحتوى من الريبو — عشان التمرير بينها يبان بصريًا
const FILES = [
  ["public/icon-512.png", "icon-512.png"],
  ["public/logo-full.png", "logo-full.png"],
  ["public/apple-touch-icon.png", "apple-touch-icon.png"],
];
const TITLE = `اختبار عارض الصور ${Date.now() % 100000}`;
const fd = new FormData();
fd.set("title", TITLE);
fd.set("body", "دوس على أي صورة — المفروض تفتح ملء الشاشة، وبعدين اسحب يمين/شمال أو استخدم الأسهم للتنقل بين الـ 3 صور.");
fd.set("audienceType", "ALL");
fd.set("ttlHours", "24");
for (const [p, name] of FILES) fd.append("images", new Blob([readFileSync(p)], { type: "image/png" }), name);
const post = await fetch(`${BASE}/api/announcements`, { method: "POST", headers: { cookie: staffCookie }, body: fd });
const pj = await post.json().catch(() => ({}));
console.log(JSON.stringify({ ok: post.status === 201, title: TITLE, code: stud.code, phone: stud.phone ?? phone, qrToken: stud.qrToken ?? null, annId: pj.announcement?.id ?? null, imageCount: (pj.images ?? []).length, err: pj.error ?? null }));
