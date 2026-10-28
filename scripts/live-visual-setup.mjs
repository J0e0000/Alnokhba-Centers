// تجهيز اختبار بصري: طالب + إعلان بصورة حقيقية → طباعة بيانات الدخول للبراوزر
const BASE = "https://alnokhba-centers-nine.vercel.app";
import { readFileSync } from 'fs';

const auth = await fetch(`${BASE}/api/auth`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: "qae-mgr-99", password: "Qae#2026" }),
});
const ck = (auth.headers.getSetCookie() ?? []).map((c) => c.split(";")[0]).join("; ");
if (!ck) { console.log("NO_SESSION"); process.exit(1); }

const phone = `01000${Math.floor(100000 + Math.random() * 899999)}`.slice(0, 11);
const opts = await (await fetch(`${BASE}/api/announcements`, { headers: { cookie: ck } })).json();
const gradeId = opts.audienceOptions?.grades?.[0]?.id ?? null;

const created = await fetch(`${BASE}/api/students`, {
  method: "POST",
  headers: { "Content-Type": "application/json", cookie: ck },
  body: JSON.stringify({
    name: "طالب اختبار بصري", phone, gradeId,
    parentName: "ولي اختبار بصري",
    parentPhone: `01100${Math.floor(100000 + Math.random() * 899999)}`.slice(0, 11),
  }),
});
const stud = (await created.json()).student ?? {};
if (!stud?.code) { console.log("STUDENT_FAIL"); process.exit(1); }

const jpg = readFileSync("/tmp/ann-visual.jpg");
const fd = new FormData();
fd.set("title", "المجموعة النموذجية — امتحان التجربة 📢");
fd.set("body", "دي صورة تجربة للتأكد إن الصور بتظهر في الرسائل والإعلانات — هتتحذ بعد قليل.");
fd.set("audienceType", "ALL");
fd.set("ttlHours", "24");
fd.append("images", new Blob([new Uint8Array(jpg)], { type: "image/jpeg" }), "ann.jpg");
const post = await fetch(`${BASE}/api/announcements`, { method: "POST", headers: { cookie: ck }, body: fd });
const pj = await post.json();
console.log(JSON.stringify({
  code: stud.code, phone,
  annId: pj.announcement?.id ?? null,
  postStatus: post.status, images: pj.images ?? 0,
}, null, 2));
