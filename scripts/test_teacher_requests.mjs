/* ============================================================
   اختبار تكاملي كامل — طلبات المدرسين وجداولهم (HTTP حقيقي)
   ------------------------------------------------------------
   بيشتغل ضد dev server حقيقي على 3100 بقاعدة التطوير الحقيقية
   (db/custom.db بعد scripts/seed_teacher_module.py).
   بيغطي: الصلاحيات، عزل السنتر/المدرس، منع التكرار، الاعتماد
   وتحديث الجدول الفعلي، التعارضات، تحذير السعة، stale، الإلغاء،
   الحصة الإضافية، التأخير، الإشعارات، سباق الاعتماد المتزامن،
   وسجل التدقيق.
   تشغيل: node scripts/test_teacher_requests.mjs
============================================================ */

const BASE = process.env.TEST_BASE ?? "http://localhost:3100";
const PASS = "test1234";

const jars = new Map(); // username → cookie
let passed = 0, failed = 0;
const failures = [];

function ok(name, cond, extra = "") {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(name); console.log(`  ❌ ${name} ${extra}`); }
}

async function login(username) {
  const res = await fetch(`${BASE}/api/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password: PASS }),
  });
  if (!res.ok) throw new Error(`login ${username} failed: ${res.status}`);
  const setCookie = res.headers.get("set-cookie") ?? "";
  const cookie = setCookie.split(";")[0];
  jars.set(username, cookie);
  return cookie;
}

async function api(username, path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? "GET",
    headers: {
      Cookie: jars.get(username) ?? "",
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 200) }; }
  return { status: res.status, data };
}

const mgr = "tr_mgr", rec = "tr_rec", t1 = "tr_t1", t2 = "tr_t2";
const CENTER = "ctr_trtest01", G1 = "grp_tr_math_g1", G2 = "grp_tr_arabic_g2";
const S1 = "slt_tr_sun_10", S2 = "slt_tr_tue_12", S3 = "slt_tr_sun_1030";

async function submit(user, body) {
  return api(user, "/api/teacher-requests", { method: "POST", body });
}

async function main() {
  console.log(`\n=== اختبار طلبات المدرسين ضد ${BASE} ===\n`);

  // ===== 0) دخول كل الأدوار =====
  for (const u of [mgr, rec, t1, t2]) await login(u);
  ok("دخول الأدوار الأربعة", jars.size === 4);

  // ===== 1) المدرس بيشوف جدوله هو بس حتى لو طلب جدول مدرس تاني =====
  let r = await api(t1, "/api/teacher-schedule?teacherId=FORGED_OTHER_ID");
  ok("جدولي للمدرس: هوية المدرس من الجلسة (الرابط المزور بيتتجاهل)", r.status === 200 && r.data.teacher?.id === "tch_tr_ahmed", JSON.stringify(r.data.teacher));

  r = await api(mgr, "/api/teacher-schedule");
  ok("قائمة المدرسين للموظف", r.status === 200 && r.data.teachers?.length === 2);

  // ===== 2) ملكية الحصة: المدرس مينفعش يبعت على حصة غيره =====
  r = await submit(t1, { type: "TIME_CHANGE", slotId: S3, payload: { startTime: "09:00" } });
  ok("رفض طلب على حصة مدرس تاني (403)", r.status === 403, `got ${r.status}`);

  // ===== 3) الإرسال العادي + منع التكرار =====
  r = await submit(t1, { type: "TIME_CHANGE", slotId: S1, payload: { startTime: "09:00", endTime: "10:30" }, reason: "عندي ظرف" });
  ok("إرسال TIME_CHANGE (201)", r.status === 201, JSON.stringify(r.data));
  const firstReq = r.data?.request;
  ok("رقم تسلسلي TR-", /^TR-\d{6}$/.test(firstReq?.number ?? ""));
  ok("إشعار موظفين ≥ 1", (r.data?.notifiedStaff ?? 0) >= 1);

  r = await submit(t1, { type: "TIME_CHANGE", slotId: S1, payload: { startTime: "08:00" } });
  ok("منع التكرار (نفس النوع والحصة معلقة → 409)", r.status === 409, `got ${r.status}`);

  // ===== 4) إلغاء من غير سبب → مرفوض =====
  r = await submit(t1, { type: "CANCEL", slotId: S1 });
  ok("إلغاء بدون سبب → 400", r.status === 400, `got ${r.status}`);

  // ===== 5) إشعار الاستقبال فقط (مش المدرس التاني) =====
  r = await api(mgr, "/api/notifications/staff");
  ok("المدير استلم إشعار TEACHER_REQUEST", (r.data?.notifications ?? []).some((n) => n.type === "TEACHER_REQUEST"));
  r = await api(t2, "/api/notifications/staff");
  ok("المدرس التاني ما استلمش إشعار الطلب", !(r.data?.notifications ?? []).some((n) => n.type === "TEACHER_REQUEST"));

  // ===== 6) المدرس مينفعش يقرر =====
  r = await api(t1, `/api/teacher-requests/${firstReq.id}/decide`, { method: "POST", body: { decision: "APPROVED" } });
  ok("المدرس مش بيعتمد (403)", r.status === 403, `got ${r.status}`);

  // ===== 7) تعارض قاعة: رفض أول مرة → تأكيد → تطبيق فعلي =====
  const rooms = (await api(mgr, "/api/schedule")).data.rooms;
  const bigRoom = rooms.find((x) => x.name === "قاعة كبيرة");
  const freeRoom = rooms.find((x) => x.name === "قاعة حرة");
  ok("القاعات موجودة بالسعة", !!bigRoom && bigRoom.capacity === 40 && !!freeRoom && freeRoom.capacity === null);

  r = await submit(t1, { type: "ROOM_CHANGE", slotId: S1, payload: { roomId: bigRoom.id }, reason: "عايز القاعة الكبيرة" });
  ok("إرسال ROOM_CHANGE", r.status === 201, JSON.stringify(r.data));
  const conflictReq = r.data?.request;

  r = await api(rec, `/api/teacher-requests/${conflictReq.id}/decide`, { method: "POST", body: { decision: "APPROVED" } });
  ok("اعتماد رغم تعارض → needsConfirm بدون تأكيد", r.status === 200 && r.data.needsConfirm === true && (r.data.conflicts ?? []).some((c) => c.type === "ROOM"), JSON.stringify(r.data).slice(0, 200));

  r = await api(rec, `/api/teacher-requests/${conflictReq.id}/decide`, { method: "POST", body: { decision: "APPROVED", confirmConflict: true } });
  ok("تأكيد بدون سبب → مرفوض", r.status === 400, `got ${r.status}`);

  r = await api(rec, `/api/teacher-requests/${conflictReq.id}/decide`, { method: "POST", body: { decision: "APPROVED", confirmConflict: true, conflictReason: "قرار إداري: ننقل المجموعة مؤقتًا" } });
  ok("اعتماد بالتأكيد والسبب → ok", r.status === 200 && r.data.ok === true, JSON.stringify(r.data).slice(0, 200));
  ok("التطبيق الفعلي: room اتغير", r.data.applied?.slot?.room === "قاعة كبيرة", JSON.stringify(r.data.applied));

  // الجدول الرسمي اتحدث فعلًا + علامة التجاوز
  const sched = (await api(mgr, "/api/schedule")).data;
  const s1row = sched.days.flatMap((d) => d.slots).find((s) => s.id === S1);
  ok("الجدول الرسمي: القاعة اتغيرت", s1row?.room === "قاعة كبيرة", JSON.stringify(s1row));
  ok("الجدول الرسمي: lastOverrideAt اتسجل", !!s1row?.lastOverrideAt);

  r = await api(rec, `/api/teacher-requests/${conflictReq.id}`);
  ok("التفاصيل: conflictOverride=true", r.data?.request?.conflictOverride === true);
  ok("التفاصيل: سجل تدقيق فيه الاعتماد", (r.data?.audit ?? []).length >= 2);

  // ===== 8) تحذير السعة: تجاوز مسموح كقرار إداري ومسجل =====
  r = await submit(t2, { type: "COUNT_CHANGE", slotId: S3, payload: { expectedCount: 50 } });
  ok("سارة تبعت COUNT_CHANGE 50", r.status === 201);
  const capReq = r.data?.request;

  r = await api(rec, `/api/teacher-requests/${capReq.id}/decide`, { method: "POST", body: { decision: "APPROVED", note: "هنزود كراسي" } });
  ok("اعتماد تجاوز السعة → ok مع تحذير", r.status === 200 && r.data.ok === true && r.data.capacityWarning?.capacity === 40 && r.data.capacityWarning?.expected === 50, JSON.stringify(r.data).slice(0, 250));
  ok("capacityOverride اتسجل", r.data.request?.capacityOverride === true);

  r = await api(rec, "/api/teacher-schedule?teacherId=tch_tr_sara");
  const s3row = r.data.days.flatMap((d) => d.slots).find((s) => s.id === S3);
  ok("expectedCount=50 على الجدول + علامة overCapacity", s3row?.expectedStudents === 50 && s3row?.overCapacity === true, JSON.stringify(s3row));

  // قاعة بدون سعة → مفيش تحذير ولا منع
  r = await submit(t1, { type: "ROOM_CHANGE", slotId: S2, payload: { roomId: freeRoom.id } });
  const freeReq = r.data?.request;
  r = await api(rec, `/api/teacher-requests/${freeReq.id}/decide`, { method: "POST", body: { decision: "APPROVED" } });
  ok("قاعة بدون سعة → اعتماد عادي بدون تحذير", r.status === 200 && r.data.ok === true && r.data.capacityWarning == null && r.data.request?.capacityOverride === false, JSON.stringify(r.data).slice(0, 200));

  // ===== 9) stale: الجدول اتعدل بعد الإرسال =====
  r = await submit(t1, { type: "ROOM_CHANGE", slotId: S1, payload: { roomId: freeRoom.id } });
  const staleReq = r.data?.request;

  // المدير يعدل الحصة من شاشة الجدول (نفس قفل التزامن) — تقليص بلا تعارض
  // (ملاحظة: slot1 دلوقتي في قاعة كبيرة وسارة محجوزاها 10:30-12:00 — التقليص لـ 10:30 بيتجنب أي تداخل)
  const sched2 = (await api(mgr, "/api/schedule")).data;
  const s1fresh = sched2.days.flatMap((d) => d.slots).find((s) => s.id === S1);
  r = await api(mgr, "/api/schedule", { method: "PATCH", body: { id: S1, endTime: "10:30", updatedAt: s1fresh.updatedAt } });
  ok("المدير عدّل الحصة بعد الإرسال (PATCH الجدول)", r.status === 200, JSON.stringify(r.data).slice(0, 150));

  r = await api(rec, `/api/teacher-requests/${staleReq.id}/decide`, { method: "POST", body: { decision: "APPROVED" } });
  ok("اعتماد بدون مراجعة → stale (ok:false)", r.status === 200 && r.data.stale === true && !!r.data.current, JSON.stringify(r.data).slice(0, 200));

  r = await api(rec, `/api/teacher-requests/${staleReq.id}/decide`, { method: "POST", body: { decision: "APPROVED", confirmStale: true } });
  ok("اعتماد بعد مراجعة الوضع المحدث → ok", r.status === 200 && r.data.ok === true, JSON.stringify(r.data).slice(0, 200));

  // ===== 10) إلغاء بسبب → الحصة بتتقفل من الجدول =====
  r = await submit(t1, { type: "CANCEL", slotId: S2, reason: "المجموعة مكتملة وسكّرنا الكورس" });
  ok("إلغاء بسبب → 201", r.status === 201);
  const cancelReq = r.data?.request;
  r = await api(rec, `/api/teacher-requests/${cancelReq.id}/decide`, { method: "POST", body: { decision: "APPROVED", note: "تمام" } });
  ok("اعتماد الإلغاء → ok", r.status === 200 && r.data.ok === true);
  r = await api(rec, "/api/teacher-schedule?teacherId=tch_tr_ahmed");
  ok("الحصة الملغاة اختفت من الجدول الرسمي", !(r.data.days.flatMap((d) => d.slots).some((s) => s.id === S2)));

  // ===== 11) حصة إضافية =====
  r = await submit(t1, { type: "EXTRA_CLASS", groupId: G2, payload: { dayOfWeek: 4, startTime: "14:00", endTime: "15:30" } });
  ok("حصة إضافية لمجموعة مش بتوعته → 403", r.status === 403, `got ${r.status}`);

  r = await submit(t1, { type: "EXTRA_CLASS", groupId: G1, payload: { dayOfWeek: 4, startTime: "14:00", endTime: "15:30", roomId: bigRoom.id } });
  ok("حصة إضافية لمجموعته → 201", r.status === 201, JSON.stringify(r.data));
  const extraReq = r.data?.request;
  r = await api(mgr, `/api/teacher-requests/${extraReq.id}/decide`, { method: "POST", body: { decision: "APPROVED" } });
  ok("اعتماد الحصة الإضافية → ok", r.status === 200 && r.data.ok === true);
  ok("سلوت جديد اتعمل فعليًا", !!r.data.applied?.slot?.id, JSON.stringify(r.data.applied));
  const extraSlotId = r.data.applied?.slot?.id;
  r = await api(rec, "/api/teacher-schedule?teacherId=tch_tr_ahmed");
  ok("الحصة الإضافية ظاهرة في الجدول الأسبوعي", r.data.days.find((d) => d.dayOfWeek === 4)?.slots?.some((s) => s.id === extraSlotId));

  // ===== 12) تأخير: إقرار بدون تغيير جدول =====
  const roomBefore = (await api(rec, "/api/teacher-schedule?teacherId=tch_tr_ahmed")).data.days.flatMap((d) => d.slots).find((s) => s.id === S1)?.room;
  r = await submit(t1, { type: "DELAY", slotId: S1, payload: { delayMinutes: 20 }, reason: "زحام المرور", urgent: true });
  ok("DELAY عاجل → 201", r.status === 201 && r.data.request);
  const delayReq = r.data?.request;
  r = await api(rec, `/api/teacher-requests/${delayReq.id}/decide`, { method: "POST", body: { decision: "APPROVED", note: "بالتوفيق" } });
  ok("اعتماد التأخير → ok", r.status === 200 && r.data.ok === true);
  const roomAfter = (await api(rec, "/api/teacher-schedule?teacherId=tch_tr_ahmed")).data.days.flatMap((d) => d.slots).find((s) => s.id === S1)?.room;
  ok("التأخير ما غيّرش الجدول", roomBefore === roomAfter);

  // ===== 13) رفض + وصول الرد للمدرس =====
  r = await api(rec, `/api/teacher-requests/${firstReq.id}/decide`, { method: "POST", body: { decision: "REJECTED" } });
  ok("رفض بدون سبب → 400", r.status === 400, `got ${r.status}`);
  r = await api(rec, `/api/teacher-requests/${firstReq.id}/decide`, { method: "POST", body: { decision: "REJECTED", note: "الميعاد القديم مناسب للقاعة" } });
  ok("رفض بسبب → ok", r.status === 200 && r.data.ok === true);

  r = await api(t1, "/api/notifications/staff");
  const decisionNotifs = (r.data?.notifications ?? []).filter((n) => n.type === "TEACHER_REQUEST_DECIDED");
  ok("المدرس استلم إشعارات القرارات", decisionNotifs.length >= 4, `got ${decisionNotifs.length}`);
  ok("إشعار الرفض فيه سبب الموظف", decisionNotifs.some((n) => (n.body ?? "").includes("الميعاد القديم")));

  r = await api(t1, "/api/teacher-requests");
  const mine = r.data?.requests ?? [];
  ok("طلباتي: المدرس شايف كل طلباته بحالاتها", mine.length >= 6 && mine.some((x) => x.status === "REJECTED" && x.reviewNote?.includes("الميعاد")));
  ok("طلباتي: كل الطلبات بتاعته هو بس", mine.every((x) => x.teacherId === "tch_tr_ahmed"));

  // ===== 14) عزل: المدرس التاني مش شايف ولا طلب لأحمد =====
  r = await api(t2, "/api/teacher-requests");
  ok("عزل المدرسين في القائمة", !(r.data?.requests ?? []).some((x) => x.teacherId === "tch_tr_ahmed"));
  r = await api(t2, `/api/teacher-requests/${firstReq.id}`);
  ok("عزل المدرسين في التفاصيل (404)", r.status === 404, `got ${r.status}`);

  // ===== 15) سباق الاعتماد المتزامن — واحد بس يكسب =====
  r = await submit(t1, { type: "COUNT_CHANGE", slotId: S1, payload: { expectedCount: 18 } });
  const raceReq = r.data?.request;
  const [a, b] = await Promise.all([
    api(rec, `/api/teacher-requests/${raceReq.id}/decide`, { method: "POST", body: { decision: "APPROVED", note: "A" } }),
    api(mgr, `/api/teacher-requests/${raceReq.id}/decide`, { method: "POST", body: { decision: "APPROVED", note: "B" } }),
  ]);
  const wins = [a, b].filter((x) => x.status === 200 && x.data.ok === true).length;
  const loses = [a, b].filter((x) => x.status === 409 || (x.status === 200 && x.data.ok === false && x.data.needsConfirm !== true && x.data.stale !== true)).length;
  ok("سباق متزامن: واحد كسب وواحد خسر", wins === 1 && loses === 1, `wins=${wins} loses=${loses} A=${a.status}/${JSON.stringify(a.data).slice(0, 80)} B=${b.status}/${JSON.stringify(b.data).slice(0, 80)}`);
  const s1final = (await api(rec, "/api/teacher-schedule?teacherId=tch_tr_ahmed")).data.days.flatMap((d) => d.slots).find((s) => s.id === S1);
  ok("التطبيق النهائي مرة واحدة (expectedCount=18)", s1final?.expectedStudents === 18, JSON.stringify(s1final));

  // ===== 16) صلاحيات القاعات: استقبال سعة آية واسم لأ، مدير كل حاجة =====
  r = await api(rec, "/api/rooms", { method: "PATCH", body: { id: freeRoom.id, capacity: 25, note: "بس كراسي جديدة" } });
  ok("الاستقبال يعدّل السعة والملاحظة", r.status === 200, `got ${r.status} ${JSON.stringify(r.data)}`);
  r = await api(rec, "/api/rooms", { method: "PATCH", body: { id: freeRoom.id, name: "قاعة مخترقة" } });
  ok("الاستقبال ما يغيّرش الاسم (403)", r.status === 403, `got ${r.status}`);
  r = await api(mgr, "/api/rooms", { method: "PATCH", body: { id: freeRoom.id, name: "قاعة حرة ب", capacity: null } });
  ok("المدير يغيّر الاسم + يشيل السعة", r.status === 200, `got ${r.status}`);

  // ===== 17) سجل التدقيق الكامل محفوظ (مفيش حذف) =====
  r = await api(mgr, `/api/teacher-requests/${conflictReq.id}`);
  const acts = (r.data?.audit ?? []).map((x) => x.action);
  ok("سجل التدقيق: إرسال + اعتماد + تجاوز محفوظين", acts.includes("إرسال طلب مدرس") && acts.includes("اعتماد طلب مدرس") && acts.includes("تجاوز تحذير في اعتماد طلب مدرس"), JSON.stringify(acts));

  // ===== الخلاصة =====
  console.log(`\n=== النتيجة: ${passed} نجح · ${failed} فشل ===`);
  if (failures.length) {
    console.log("الفاشل:", failures.join(" | "));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("TEST CRASH:", e);
  process.exit(1);
});
