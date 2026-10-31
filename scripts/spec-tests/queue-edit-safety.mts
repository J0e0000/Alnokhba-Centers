/**
 * اختبارات «الطابور الذكي» — تعديل الرسائل + حماية الرقم من حظر واتساب.
 * ------------------------------------------------------------------
 * يغطي:
 *  1  GET /api/queue بيرجع safety (سقف يومي + عدادات) من غير دفعة
 *  2  إنشاء دفعة «all» لطلاب بأرقام صحيحة → رسايل QUEUED بنص القالب الافتراضي
 *  3  edit-text على رسالة QUEUED → النص بيتغير وwaUrl بيتحدث بنفس النص
 *  4  edit-text مرفوض على SENDING (اللي اتبعتت) + مرفوض لنص أقصر من حرفين
 *  5  rebuild-texts: قالب جديد للسنتر → نصوص الانتظار بتتبني منه، والمرسلة ماتتلمسش
 *  6  pacing: 10+ فتحات في آخر ساعة (lockedAt) → الفتح الجاي بيرجع blocked=true
 *     waitSeconds>0 — والفتح مايحصلش (الحالة بتفضل QUEUED)
 *  7  بعد تفريغ lockedAt → الفتح بينجح (SENDING) + safety بترجع مع الرد
 *  8  السقف اليومي: NK_WA_DAILY_CAP=2 → بعد رسالتين SENT الفتح بيرجع blocked reason=daily
 *  9  audit: تعديل النص + إعادة البناء مسجلين
 *
 * سيرفر معزول بقاعدة SQLite مؤقتة — صفر لمس لأي بيانات حقيقية.
 * التشغيل: npm run build ثم npx tsx scripts/spec-tests/queue-edit-safety.mts
 */
process.env.NK_WA_DAILY_CAP = "2"; // سقف منخفض للسيرفر الاختباري — اختبار السقف اليومي
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./harness.mts";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.log(`  ❌ ${name}`, extra ?? ""); }
}

async function call(srv: TestServer, token: string, path: string, opts: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`${srv.baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", Cookie: `nokhba_session=${token}` },
    body: opts.body != null ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json } as { status: number; json: Record<string, unknown> };
}

async function main() {
  const srv = await startTestServer();
  const db = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });

  try {
    console.log("\n━━━ تجهيز: سنتر + مدير + 5 طلاب بأرقام صحيحة ━━━");
    const stamp = Date.now().toString(36);
    const center = await db.center.create({ data: { name: `سنتر الطابور-${stamp}`, slug: `q-${stamp}` } });
    const centerId = center.id;
    const mgr0 = await db.user.create({
      data: { centerId, username: `mgr-${stamp}`, name: "مدير الطابور", role: "MANAGER", passwordHash: "x" },
    });
    const token = randomBytes(32).toString("hex");
    await db.authSession.create({ data: { token, userId: mgr0.id, expiresAt: new Date(Date.now() + 86400_000) } });

    const grade = await db.grade.create({ data: { centerId, name: "ثانوي عام", order: 1 } });
    const students = [];
    for (let i = 1; i <= 5; i++) {
      students.push(await db.student.create({
        data: {
          centerId, code: `Q${stamp}${i}`, qrToken: randomBytes(16).toString("hex"),
          name: `طالب ${i}`, gradeId: grade.id, parentName: `ولي أمر ${i}`, parentPhone: "0101234567" + i,
        },
      }));
    }

    console.log("\n━━━ 1) safety موجودة حتى من غير أي دفعة ━━━");
    const g0 = await call(srv, token, "/api/queue");
    check("GET → 200", g0.status === 200, g0.status);
    const s0 = g0.json.safety as Record<string, unknown> | undefined;
    check("safety بترجع (سقف=2 من الـ env + عدادات صفر)", !!s0 && s0.dailyCap === 2 && s0.sentToday === 0 && s0.opensLastHour === 0 && s0.cooldownRemaining === 0, s0);

    console.log("\n━━━ 2) إنشاء دفعة «كل الطلاب» ━━━");
    const create = await call(srv, token, "/api/queue", { method: "POST", body: { source: "all" } });
    check("POST → 201 + created=5", create.status === 201 && create.json.created === 5, create.json);
    const g1 = await call(srv, token, "/api/queue");
    const stats = g1.json.stats as { total: number; queued: number };
    check("الطابور فيه 5 في الانتظار", stats?.total === 5 && stats?.queued === 5, stats);
    const current1 = g1.json.current as { id: string; messageText: string; waUrl: string };
    check("نص الرسالة الحالية جاي من القالب الافتراضي (فيه اسم السنتر)", current1.messageText.includes(center.name), current1.messageText);

    console.log("\n━━━ 3) تعديل نص رسالة في الانتظار ━━━");
    const CUSTOM = "رسالة معدولة خصيصًا لولي الأمر — التجربة.";
    const ed1 = await call(srv, token, "/api/queue", { method: "PATCH", body: { action: "edit-text", itemId: current1.id, text: CUSTOM } });
    check("edit-text → 200", ed1.status === 200, ed1.json);
    const g2 = await call(srv, token, "/api/queue");
    const current2 = g2.json.current as { id: string; messageText: string; waUrl: string };
    check("النص اتغير فعلًا", current2.messageText === CUSTOM, current2.messageText);
    check("waUrl اتجدد بالنص الجديد (encoded)", current2.waUrl.includes(encodeURIComponent(CUSTOM)), current2.waUrl.slice(0, 120));

    console.log("\n━━━ 4) حدود التعديل ━━━");
    const items1 = g2.json.items as { id: string; status: string }[];
    const secondQueued = items1.find((i) => i.id !== current1.id && i.status === "QUEUED")!;
    const ed2 = await call(srv, token, "/api/queue", { method: "PATCH", body: { action: "edit-text", itemId: secondQueued.id, text: "خ" } });
    check("نص أقصر من حرفين → مرفوض 400", ed2.status === 400, ed2.json);
    // نفتح الرسالة التانية عشان تبقى SENDING (لازم تظبيط التبريد الأول — هنعديه تحت)
    // هنا بنستخدم skip بدل open عشان منبوظش التبريد
    const sk = await call(srv, token, "/api/queue", { method: "PATCH", body: { action: "skip", itemId: secondQueued.id } });
    check("skip رسالة → 200", sk.status === 200, sk.json);
    const ed3 = await call(srv, token, "/api/queue", { method: "PATCH", body: { action: "edit-text", itemId: secondQueued.id, text: "محاولة تعديل بعد التخطي" } });
    check("تعديل رسالة SKIPPED → مرفوض 400", ed3.status === 400, ed3.json);

    console.log("\n━━━ 5) rebuild-texts من قالب جديد — والمرسلة ماتتلمسش ━━━");
    const st = students[0]!;
    const sentItemId = current1.id; // هنبعتها يدويًا في الداتابيز (SENT) عشان نجرب الحماية
    await db.messageQueueItem.update({
      where: { id: sentItemId },
      data: { status: "SENT", sentAt: new Date() },
    });
    await db.whatsAppTemplate.create({
      data: { centerId, name: "رسالة عامة", body: "قالب جديد محدث — للطالب {student_name} من {center_name}." },
    });
    const rb = await call(srv, token, "/api/queue", { method: "PATCH", body: { action: "rebuild-texts" } });
    check("rebuild-texts → 200 + حدّث 3 (QUEUED الباقيين)", rb.status === 200 && rb.json.updated === 3, rb.json);
    const g3 = await call(srv, token, "/api/queue");
    const items3 = g3.json.items as { id: string; status: string; messageText: string }[];
    const rebuilt = items3.find((i) => i.status === "QUEUED" && i.id !== sentItemId)!;
    check("نصوص الانتظار بقت من القالب الجديد", rebuilt.messageText.includes("قالب جديد محدث"), rebuilt.messageText);
    check("الرسالة المرسلة (SENT) نصها ماتغيرش", items3.find((i) => i.id === sentItemId)!.messageText === CUSTOM);

    console.log("\n━━━ 6) pacing: 10+ فتحات في الساعة → الفتح بيتأجل ━━━");
    // نحط lockedAt=دلوقتي على 10 صفوف (صفوف الطابور الخمسة ممكن تتلمس أكتر من مرة؟ لأ — العد بالصفوف)
    // الحل: نعمل 6 رسايل تانية في دفعة قديمة بlockedAt حديثة — يعني 10+ صفوف بlockedAt
    const oldBatch = `OLD${stamp}`;
    for (let i = 0; i < 6; i++) {
      await db.messageQueueItem.create({
        data: {
          centerId, batchId: oldBatch, batchLabel: "دفعة قديمة", studentId: st.id,
          recipientPhone: "01012345671", recipientName: "طالب قديم", channel: "WA_HANDOFF",
          templateKey: "campaign", messageText: "قديمة", dedupeKey: `old:${i}:${stamp}`,
          status: "SENT", sentAt: new Date(Date.now() - 7 * 86400_000), // أسبوع — مش اليوم
          lockedAt: new Date(),
          createdBy: mgr0.id,
        },
      });
    }
    // دلوقتي: 6 صفوف قديمة بlockedAt + أي فتح حقيقي هيبقى 7 — نزود 4 صفوف كمان
    for (let i = 0; i < 4; i++) {
      await db.messageQueueItem.create({
        data: {
          centerId, batchId: oldBatch, batchLabel: "دفعة قديمة", studentId: st.id,
          recipientPhone: "01012345671", recipientName: "طالب قديم", channel: "WA_HANDOFF",
          templateKey: "campaign", messageText: "قديمة", dedupeKey: `old2:${i}:${stamp}`,
          status: "CANCELLED", lockedAt: new Date(), createdBy: mgr0.id,
        },
      });
    }
    const nextQueued = (await call(srv, token, "/api/queue")).json.current as { id: string; status: string };
    const open1 = await call(srv, token, "/api/queue", { method: "PATCH", body: { action: "open", itemId: nextQueued.id } });
    check("الفتح اترفض ببلوك pacing (blocked=true)", open1.status === 200 && open1.json.blocked === true && open1.json.reason === "pacing", open1.json);
    check("waitSeconds > 0", Number(open1.json.waitSeconds) > 0, open1.json.waitSeconds);
    const after1 = await call(srv, token, "/api/queue");
    check("الرسالة لسه QUEUED — ماتفتحتش", (after1.json.items as { id: string; status: string }[]).find((i) => i.id === nextQueued.id)!.status === "QUEUED");

    console.log("\n━━━ 7) تفريغ التبريد → الفتح بينجح ━━━");
    await db.messageQueueItem.updateMany({ where: { centerId, batchId: oldBatch }, data: { lockedAt: null } });
    const open2 = await call(srv, token, "/api/queue", { method: "PATCH", body: { action: "open", itemId: nextQueued.id } });
    check("الفتح نجح → SENDING + safety في الرد", open2.status === 200 && open2.json.status === "SENDING" && !!open2.json.safety, open2.json);
    const safety2 = open2.json.safety as { opensLastHour: number };
    check("opensLastHour بتحسب الفتح الحقيقي (=1)", safety2.opensLastHour === 1, safety2);

    console.log("\n━━━ 8) السقف اليومي (cap=2 من env) ━━━");
    // SENT لليوم: رسالة واحدة (sentItemId بتاع خطوة 5) — نزود واحدة كمان → ع بعدها الفتح متقفل
    await db.messageQueueItem.update({
      where: { id: nextQueued.id },
      data: { status: "SENT", sentAt: new Date() },
    });
    const afterSent = await call(srv, token, "/api/queue");
    const safety3 = afterSent.json.safety as { sentToday: number; dailyCapped: boolean };
    check("sentToday=2 + dailyCapped=true", safety3.sentToday === 2 && safety3.dailyCapped === true, safety3);
    const thirdQueued = (afterSent.json.items as { id: string; status: string }[]).find((i) => i.status === "QUEUED")!;
    const open3 = await call(srv, token, "/api/queue", { method: "PATCH", body: { action: "open", itemId: thirdQueued.id } });
    check("الفتح بعد السقف → blocked reason=daily", open3.json.blocked === true && open3.json.reason === "daily", open3.json);
    check("waitSeconds للسقف = لحد آخر اليوم (>1000ث)", Number(open3.json.waitSeconds) > 1000, open3.json.waitSeconds);

    console.log("\n━━━ 9) audit مسجل ━━━");
    const audits = await db.auditLog.count({ where: { action: "تعديل نص رسالة في الطابور" } });
    check("تعديل النص مسجل في الـ audit", audits >= 1, audits);
    const auditsRb = await db.auditLog.count({ where: { action: "تحديث نصوص الطابور من القالب" } });
    check("إعادة البناء مسجلة في الـ audit", auditsRb >= 1, auditsRb);

    console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
    console.log(`النتيجة: ${passed} نجح · ${failed} فشل`);
    if (failed > 0) process.exit(1);
  } finally {
    await db.$disconnect();
    await srv.stop();
  }
}

main().catch((e) => { console.error("❌ فشل تشغيل الاختبار:", e); process.exit(1); });
