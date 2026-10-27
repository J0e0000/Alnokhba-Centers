// اختبار حي end-toend لصور الإعلانات على الإنتاج (سنتر QAE التجريبي) — النسخة 2
// تغطي كمان الكود الجديد: الصور جوه إشعارات تاب الرسائل (/api/portal/notifications)
// الترتيب: الطالب الأول → النشر → التحقق (موظف + بورتال + إشعارات) → تنظيف كامل
const BASE = "https://alnokhba-centers-nine.vercel.app";
const TITLE = "اختبار صورة حي — تُمسح تلقائيًا";
const results = [];
function ok(name, cond, detail = "") {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? "PASS" : "FAIL"} — ${name}${detail ? ` | ${detail}` : ""}`);
}

// 1x1 PNG صالح (هيدر + IEND trailer — بنفس معايير الـ sniffing)
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const pngBytes = Uint8Array.from(Buffer.from(PNG_B64, "base64"));

function cookiesFrom(res) {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}

const staffCookie = await (async () => {
  const res = await fetch(`${BASE}/api/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "qae-mgr-99", password: "Qae#2026" }),
  });
  ok("دخول الموظف 200", res.status === 200, `status=${res.status}`);
  return cookiesFrom(res);
})();
if (!staffCookie) { console.log("مفيش جلسة موظف — وقفنا."); process.exit(1); }

// تنظيف إعلانات اختبار قديمة لو السكريبت اتوقف في نصه قبل كده
{
  const l = await fetch(`${BASE}/api/announcements`, { headers: { cookie: staffCookie } });
  const lj = await l.json();
  for (const old of (lj.announcements ?? []).filter((a) => a.title === TITLE)) {
    await fetch(`${BASE}/api/announcements/${old.id}`, { method: "DELETE", headers: { cookie: staffCookie } });
    console.log(`تنظيف إعلان قديم: ${old.id}`);
  }
}

// 1) طالب الاختبار الأول (عشان يشيل إشعار النشر)
const phone = `01000${Math.floor(100000 + Math.random() * 899999)}`.slice(0, 11);
const opts = await fetch(`${BASE}/api/announcements`, { headers: { cookie: staffCookie } });
const optsj = await opts.json();
const gradeId = optsj.audienceOptions?.grades?.[0]?.id ?? null;
const created = await fetch(`${BASE}/api/students`, {
  method: "POST",
  headers: { "Content-Type": "application/json", cookie: staffCookie },
  body: JSON.stringify({
    name: "طالب اختبار صورة", phone, gradeId,
    parentName: "ولي اختبار",
    parentPhone: `01100${Math.floor(100000 + Math.random() * 899999)}`.slice(0, 11),
  }),
});
const cj = await created.json().catch(() => ({}));
const stud = cj.student ?? {};
ok("إنشاء طالب الاختبار 201", created.status === 201, `status=${created.status} code=${stud.code} err=${cj.error ?? "-"}`);

let studentCookie = null;
if (stud.qrToken) {
  const login = await fetch(`${BASE}/api/portal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "qr-login", token: stud.qrToken }),
  });
  studentCookie = cookiesFrom(login);
  ok("دخول البورتال بالـ QR 200", login.status === 200, `status=${login.status}`);
}

// 2) نشر إعلان بصورة (الجمهور ALL → الطالب الجديد بيشيل إشعار فورًا)
const fd = new FormData();
fd.set("title", TITLE);
fd.set("body", "اختبار آلي للتحقق من عرض الصور في البورتال — هيتمسح بعد دقايق.");
fd.set("audienceType", "ALL");
fd.set("ttlHours", "24");
fd.append("images", new Blob([pngBytes], { type: "image/png" }), "t.png");
const post = await fetch(`${BASE}/api/announcements`, { method: "POST", headers: { cookie: staffCookie }, body: fd });
const postj = await post.json().catch(() => ({}));
ok("نشر إعلان بصورة 201", post.status === 201, `status=${post.status} images=${postj.images} err=${postj.error ?? "-"}`);
const annId = postj.announcement?.id;

let imageId = null;
if (annId) {
  const list = await fetch(`${BASE}/api/announcements`, { headers: { cookie: staffCookie } });
  const lj = await list.json();
  const mine = (lj.announcements ?? []).find((a) => a.id === annId);
  ok("قايمة الموظف فيها الصورة (غير منتهية)", mine?.images?.length === 1 && mine.images[0].expired === false,
    `images=${mine?.images?.length} expired=${mine?.images?.[0]?.expired}`);
  imageId = mine?.images?.[0]?.id ?? null;

  if (imageId) {
    const img = await fetch(`${BASE}/api/announcements/images/${imageId}`, { headers: { cookie: staffCookie } });
    const buf = new Uint8Array(await img.arrayBuffer());
    const same = buf.length === pngBytes.length && buf.every((b, i) => b === pngBytes[i]);
    ok("الموظف يستلم الصورة 200 + بايتات مطابقة", img.status === 200 && same,
      `status=${img.status} len=${buf.length} ct=${img.headers.get("content-type")}`);
  }
}

// 3) بورتال الطالب — تاب الإعلانات + تاب الرسائل (الكود الجديد)
if (studentCookie) {
  const pa = await fetch(`${BASE}/api/portal/announcements`, { headers: { cookie: studentCookie } });
  const paj = await pa.json().catch(() => ({}));
  const mine = (paj.announcements ?? []).find((a) => a.id === annId);
  ok("تاب الإعلانات: الإعلان + صورة غير منتهية",
    !!mine && mine.images?.length === 1 && mine.images[0].expired === false,
    `found=${!!mine} images=${mine?.images?.length} expired=${mine?.images?.[0]?.expired}`);

  const notif = await fetch(`${BASE}/api/portal/notifications`, { headers: { cookie: studentCookie } });
  const nj = await notif.json().catch(() => ({}));
  const n = (nj.notifications ?? []).find((x) => x.type === "ANNOUNCEMENT" && x.title === TITLE);
  ok("تاب الرسائل: الإشعار شيل metadata الصور (غير منتهية)",
    !!n && (n.images?.length ?? 0) === 1 && n.images[0].expired === false,
    `found=${!!n} images=${n?.images?.length} expired=${n?.images?.[0]?.expired}`);

  if (imageId) {
    const simg = await fetch(`${BASE}/api/announcements/images/${imageId}`, { headers: { cookie: studentCookie } });
    ok("الطالب يستلم الصورة 200", simg.status === 200,
      `status=${simg.status} ct=${simg.headers.get("content-type")}`);
  }
}

// 4) الحماية: بدون أي جلسة → 401
if (imageId) {
  const anon = await fetch(`${BASE}/api/announcements/images/${imageId}`);
  ok("بدون جلسة → 401", anon.status === 401, `status=${anon.status}`);
}

// 5) تنظيف كامل
if (annId) {
  const del = await fetch(`${BASE}/api/announcements/${annId}`, { method: "DELETE", headers: { cookie: staffCookie } });
  ok("حذف إعلان الاختبار 200", del.status === 200, `status=${del.status}`);
  if (imageId) {
    const after = await fetch(`${BASE}/api/announcements/images/${imageId}`, { headers: { cookie: staffCookie } });
    ok("بعد الحذف: الصورة 404 (cascade)", after.status === 404, `status=${after.status}`);
  }
}
if (stud.id) {
  const delS = await fetch(`${BASE}/api/students/${stud.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json", cookie: staffCookie },
    body: JSON.stringify({ status: "ARCHIVED" }),
  });
  ok("أرشفة طالب الاختبار", delS.status === 200, `status=${delS.status}`);
}

const fails = results.filter((r) => !r.pass);
console.log(`\n=== ${results.length - fails.length}/${results.length} PASS ===`);
process.exit(fails.length ? 1 : 0);
