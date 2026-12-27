/** تبديل حساب أدمن المنصة على الإنتاج (قرار المالك 27/12/2026):
 *  1) إنشاء الحساب الجديد الوحيد (joussef.soliman87) بكلمة سر قوية متولدة.
 *  2) التحقق من الدخول بالحساب الجديد.
 *  3) حذف كل حسابات الأدمن القديمة من جلسة الحساب الجديد (بحمايات admin-remove:
 *     مش آخر أدمن، ومش نفسك — ولو الحساب مرتبط بسجلات يتعطّل بدل الحذف).
 *  4) تأكيد نهائي: حساب أدمن واحد نشط بالظبط.
 *  الكلمة السر بتطبع مرة واحدة في آخر تشغيل ناجح — مش بتتخزن في أي لوج. */
import { randomInt } from "crypto";

const BASE = "https://alnokhba-centers-nine.vercel.app";
const NEW_USERNAME = "joussef.soliman87";
const NEW_NAME = "يوسف سليمان";

function cookieOf(res) { return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); }
async function api(path, opts = {}, cookie = "") {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { "Content-Type": "application/json", "Origin": BASE, ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
    signal: AbortSignal.timeout(60000),
  });
  let json = null; try { json = JSON.parse(await res.text()); } catch {}
  return { status: res.status, json, cookie: cookieOf(res) };
}

function genPassword() {
  const alpha = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ";
  const digits = "23456789";
  const all = alpha + digits;
  const chars = [alpha[randomInt(alpha.length)], alpha[randomInt(alpha.length)], digits[randomInt(digits.length)], digits[randomInt(digits.length)]];
  for (let i = 0; i < 12; i++) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}

const password = genPassword();
const report = { created: null, verified: false, removed: [], disabled: [], remaining: [] };

try {
  // 1) دخول بالأدمن القديم
  const oldLogin = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "admin", password: "nokhba123" }) });
  if (oldLogin.status !== 200) throw new Error(`فشل دخول الأدمن القديم (${oldLogin.status}) — متأكد إن الحساب لسه موجود؟`);
  const oldCookie = oldLogin.cookie;

  // 2) إنشاء الحساب الجديد
  const created = await api("/api/admin", {
    method: "POST",
    body: JSON.stringify({ action: "admin-create", newUsername: NEW_USERNAME, newName: NEW_NAME, newPassword: password }),
  }, oldCookie);
  if (created.status === 409) throw new Error("اسم المستخدم موجود بالفعل — الحساب اتخلق في تشغيل سابق؟ شغّل سكريبت التحقق بدل ده.");
  if (created.status !== 201) throw new Error(`فشل إنشاء الحساب الجديد (${created.status}): ${JSON.stringify(created.json ?? {}).slice(0, 200)}`);
  report.created = created.json?.admin?.username ?? NEW_USERNAME;
  console.log("✓ الحساب الجديد ااتنشأ:", report.created);

  // 3) دخول بالحساب الجديد (تحقق حي)
  const newLogin = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: NEW_USERNAME, password }) });
  if (newLogin.status !== 200 || newLogin.json?.user?.role !== "ADMIN") throw new Error(`فشل الدخول بالحساب الجديد (${newLogin.status}) — مش هكمل حذف القديم قبل التأكد.`);
  report.verified = true;
  const newCookie = newLogin.cookie;
  console.log("✓ الدخول بالحساب الجديد شغال (ADMIN)");

  // 4) حذف كل الأدمنات القديمين من جلسة الحساب الجديد
  const adm = await api("/api/admin", {}, newCookie);
  const admins = (adm.json?.users ?? []).filter((u) => u.role === "ADMIN" && u.centerId === null && u.username !== NEW_USERNAME);
  console.log("→ حسابات أدمن قديمة:", admins.map((a) => a.username).join(", "));

  // 4ب) فحص حي لأكشن تعيين كلمة السر على حساب الأدمن القديم نفسه (رايح يتشال على أي حال):
  // توليد قوي → دخول بالكلمة المولدة → تأكد إن أكشن admin-set-password شغال في الإنتاج.
  const oldAcc = admins.find((a) => a.username === "admin");
  if (oldAcc) {
    const pw = await api("/api/admin", { method: "POST", body: JSON.stringify({ action: "admin-set-password", targetUserId: oldAcc.id, generate: true }) }, newCookie);
    if (pw.status === 200 && pw.json?.password) {
      const relogin = await api("/api/auth", { method: "POST", body: JSON.stringify({ username: "admin", password: pw.json.password }) });
      console.log(relogin.status === 200 ? "✓ فحص تعيين كلمة السر: توليد + دخول بالجديدة شغالين" : `✗ فشل دخول بالكلمة المولدة (${relogin.status})`);
    } else {
      console.log(`✗ فحص تعيين كلمة السر فشل (${pw.status}): ${JSON.stringify(pw.json ?? {}).slice(0, 160)}`);
    }
  }
  for (const a of admins) {
    const del = await api("/api/admin", { method: "POST", body: JSON.stringify({ action: "admin-remove", targetUserId: a.id }) }, newCookie);
    if (del.status === 200) { report.removed.push(a.username); console.log("✓ اتمسح:", a.username); }
    else if (del.status === 409) {
      // مرتبط بسجلات اعتماد/فرق — التعطيل هو البديل الآمن (بيحقق «أكاونت واحد نشط»)
      const dis = await api("/api/admin", { method: "POST", body: JSON.stringify({ action: "set-user-status", targetUserId: a.id, userStatus: false }) }, newCookie);
      if (dis.status === 200) { report.disabled.push(a.username); console.log("⚠ مرتبط بسجلات — اتوقف بدل الحذف:", a.username); }
      else console.log("✗ فشل تعطيل:", a.username, dis.status, JSON.stringify(dis.json ?? {}).slice(0, 120));
    } else {
      console.log("✗ فشل حذف:", a.username, del.status, JSON.stringify(del.json ?? {}).slice(0, 160));
    }
  }

  // 5) تأكيد نهائي
  const final = await api("/api/admin", {}, newCookie);
  const finalAdmins = (final.json?.users ?? []).filter((u) => u.role === "ADMIN" && u.centerId === null);
  report.remaining = finalAdmins.map((a) => ({ username: a.username, isActive: a.isActive }));
  console.log("→ الأدمن النهائيين:", JSON.stringify(report.remaining));

  const activeOnes = report.remaining.filter((a) => a.isActive);
  if (report.verified && activeOnes.length === 1 && activeOnes[0].username === NEW_USERNAME) {
    console.log("\n===== نجح التبديل — بيانات الدخول الجديدة (للمالك فقط) =====");
    console.log("الرابط: " + BASE + "/login");
    console.log("اسم المستخدم: " + NEW_USERNAME);
    console.log("كلمة السر: " + password);
    console.log("==========================================");
  } else {
    console.log("\n⚠ التبديل مش مكتمل — راجع الأدمن النهائيين فوق.");
  }
} catch (e) {
  console.log("✗ فشل:", e instanceof Error ? e.message : e);
  if (report.created) {
    console.log("\nالحساب الجديد ااتنشأ بس الخطوات مش مكتملة. كلمة السر كانت:");
    console.log(NEW_USERNAME + " / " + password);
  }
}
