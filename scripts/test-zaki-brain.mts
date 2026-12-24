/**
 * اختبار عقل زكي — «أي سؤال» على داتا سنتر حقيقية (مش الأسئلة الجاهزة)
 * التشغيل: بعد npm run build → npx tsx scripts/test-zaki-brain.mts
 * Seed: سنتر + مجموعة فيزياء + ٤ طلاب + حصة النهاردة (٣ حاضرين وواحد غايب مُشتق)
 *       + مدفوعات/ديون + امتحان بنتايج — وبعدين أسئلة تحليلية للوكيل.
 * المفتاح من .env.local (ZAI_*) والتوكن من /etc/.z-ai-config وقت التشغيل بس.
 */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./spec-tests/harness.mts";

let srv: TestServer;

function loadEnv(): { apiKey: string; token?: string } {
  const envLocal = readFileSync(".env.local", "utf-8");
  const key = process.env.ZAI_API_KEY?.trim() || envLocal.match(/^ZAI_API_KEY=(.+)\s*$/m)?.[1]?.trim();
  if (!key) throw new Error("مفيش ZAI_API_KEY في البيئة أو .env.local");
  let token: string | undefined;
  try {
    token = (JSON.parse(readFileSync("/etc/.z-ai-config", "utf-8")) as { token?: string }).token;
  } catch { /* من غير توكن البوابة هترفض — الاختبار هيبين ده بوضوح */ }
  return { apiKey: key, token: token || undefined };
}

type Ev = { type: string; text?: string; status?: string; kind?: string; taskId?: string };

async function ask(baseUrl: string, cookie: string, text: string): Promise<{ events: Ev[]; raw: string }> {
  const res = await fetch(`${baseUrl}/api/agent/message`, {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(110_000),
  });
  const raw = await res.text();
  const events: Ev[] = [];
  for (const chunk of raw.split(/\n\n|\n/)) {
    const line = chunk.trim();
    if (!line.startsWith("data: ")) continue;
    try { events.push(JSON.parse(line.slice(6))); } catch { /* تجاهل */ }
  }
  return { events, raw };
}

async function main(): Promise<void> {
  const { apiKey, token } = loadEnv();
  process.env.ZAI_API_KEY = apiKey;
  process.env.ZAI_BASE_URL = "https://internal-api.z.ai/v1";
  if (token) process.env.ZAI_TOKEN = token;

  srv = await startTestServer();
  const results: string[] = [];
  const fails: string[] = [];
  const check = (name: string, cond: boolean) => {
    results.push(`${cond ? "✅" : "❌"} ${name}`);
    if (!cond) fails.push(name);
  };

  // ====== Seed داتا السنتر ======
  const client = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  const stamp = Date.now().toString(36);
  const center = await client.center.create({ data: { name: "سنتر اختبار العقل", slug: `zb-${stamp}` } });
  const mgr = await client.user.create({ data: { username: `zb-${stamp}`, passwordHash: "x", name: "مدير العقل", role: "MANAGER", centerId: center.id, isActive: true } });
  const auth = randomBytes(32).toString("hex");
  await client.authSession.create({ data: { token: auth, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const cookie = `nokhba_session=${auth}`;

  const grade = await client.grade.create({ data: { centerId: center.id, name: "الأول الثانوي" } });
  const subject = await client.subject.create({ data: { centerId: center.id, name: "فيزياء" } });
  const group = await client.group.create({ data: { centerId: center.id, name: `فيزياء A`, gradeId: grade.id, subjectId: subject.id, sessionPrice: 2500 } });
  const names = ["أحمد سمير", "محمد سالم", "عمر خالد", "يوسف عادل"];
  const students = [];
  for (let i = 0; i < names.length; i++) {
    const st = await client.student.create({
      data: { centerId: center.id, code: `9100${i + 1}`, qrToken: `zb-${stamp}-${i}`, name: names[i] },
    });
    await client.studentGroup.create({ data: { studentId: st.id, groupId: group.id } });
    students.push(st);
  }
  const today = new Date().toISOString().slice(0, 10);
  const session = await client.sessionInstance.create({ data: { centerId: center.id, groupId: group.id, date: today, startTime: "16:00", endTime: "17:30", price: 2500, teacherPercent: 60, name: "حصة النهاردة" } });
  // حاضرين: أحمد ومحمد ويوسف — عمر من غير صف حضور = غايب مُشتق (نظام الكشف)
  for (const st of [students[0], students[1], students[3]]) {
    await client.attendance.create({ data: { centerId: center.id, sessionId: session.id, studentId: st.id, status: "PRESENT" } });
  }
  // مالية: عمر عليه 300ج (اتقاسي 400 ودفع 100) — أحمد له 600ج
  await client.studentTransaction.create({ data: { centerId: center.id, studentId: students[2].id, type: "CHARGE", amount: -40000, createdBy: mgr.id } });
  await client.studentTransaction.create({ data: { centerId: center.id, studentId: students[2].id, type: "PAYMENT", amount: 10000, createdBy: mgr.id } });
  await client.studentTransaction.create({ data: { centerId: center.id, studentId: students[0].id, type: "PAYMENT", amount: 60000, createdBy: mgr.id } });
  // امتحان منتصف الترم: أحمد 90، محمد 70، يوسف 50 → متوسط 70 بالظبط
  const exam = await client.exam.create({
    data: {
      centerId: center.id, groupId: group.id, title: "امتحان منتصف الترم",
      startAt: new Date(Date.now() - 2 * 86400_000), endAt: new Date(Date.now() - 2 * 86400_000 + 3600_000),
      durationMin: 60, maxScore: 100, status: "CLOSED",
    },
  });
  const scores = [90, 70, 50];
  for (let i = 0; i < 3; i++) {
    await client.examAttempt.create({
      data: { examId: exam.id, centerId: center.id, studentId: students[i].id, score: scores[i], status: "SUBMITTED", expiresAt: new Date(Date.now() + 86400_000), questionOrder: "[]" },
    });
  }
  await client.$disconnect();

  // ====== الأسئلة — كل واحد مهمة مستقلة ======
  type Turn = { q: string; mustContain: string[]; label: string };
  const turns: Turn[] = [
    { q: "مين غايب معانا النهاردة؟", mustContain: ["عمر"], label: "سؤال قصير كان بيخطفه المخ الحتمي → غياب النهاردة" },
    { q: "كام طالب في مجموعة الفيزياء؟ وهم مين؟", mustContain: ["4", "أحمد سمير", "عمر خالد"], label: "سؤال تحليلي → عدد الطلاب + أسماؤهم الحقيقية" },
    { q: "متوسط درجات امتحان منتصف الترم طلع كام؟", mustContain: ["70"], label: "نتايج الامتحانات (الأدوات الجديدة) → المتوسط 70" },
    { q: "مين أكبر مدين عندنا دلوقتي وبكام؟", mustContain: ["عمر", "300"], label: "مالية → أكبر مدين ومبلغه" },
    { q: "اقترحلي فكرة ذكية أزود بيها تحصيل المرتبات من الأولياء", mustContain: [], label: "سؤال عام/نصيحة من غير أرقام" },
  ];

  const db2 = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 8000)); // فاصل — البوابة بتحد المعدل والاختبار مش سباق
    const { events, raw } = await ask(srv.baseUrl, cookie, t.q);
    const task = events.find((e) => e.type === "task");
    const msgs = events.filter((e) => e.type === "message" && e.text?.trim());
    const done = events.find((e) => e.type === "done");
    const answer = msgs.map((m) => m.text).join(" ");
    let taskProvider = "";
    let llmUsed = false;
    if (task?.taskId) {
      const row = await db2.agentTask.findUnique({ where: { id: task.taskId }, select: { provider: true } });
      taskProvider = row?.provider ?? "";
      const usage = await db2.agentUsage.findFirst({ where: { taskId: task.taskId, provider: { startsWith: "zai" } } });
      llmUsed = !!usage || taskProvider.startsWith("zai");
    }
    const missing = t.mustContain.filter((s) => !answer.includes(s));
    const brain = taskProvider.startsWith("zai") || taskProvider === "llm" ? taskProvider : `${taskProvider} (+موديل ${llmUsed ? "شارك" : "مشاركش"})`;
    check(`[${i + 1}] ${t.label} → العقل ${brain}، ${done?.status ?? "—"}`, llmUsed && done?.status === "COMPLETED");
    check(`[${i + 1}] الرد فيه المطلوب ${t.mustContain.length ? `(${t.mustContain.join(" + ")})` : "(رد مفيد)"}${missing.length ? ` — ناقص: ${missing.join(",")}` : ""} | «${answer.slice(0, 90)}…»`, missing.length === 0 && answer.trim().length > 0);
    if (!msgs.length) console.error(`[debug turn ${i + 1}] raw:`, raw.slice(0, 300));
  }
  await db2.$disconnect();

  console.log(results.join("\n"));
  console.log(fails.length === 0 ? "\n━━━ عقل زكي: جاوب على كل الأنواع — تمام ━━━" : `\n━━━ فشل ${fails.length} فحص ━━━`);
  await srv.stop();
  if (fails.length > 0) process.exit(1);
}

main().catch(async (e) => {
  console.error("FATAL:", e instanceof Error ? e.message : e);
  try { await srv?.stop(); } catch { /* تجاهل */ }
  process.exit(1);
});
