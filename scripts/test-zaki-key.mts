/**
 * اختبار مفتاح زكي (بوابة ZAI) — مفتاح صريح من البيئة + جولة حقيقية في الوكيل
 * التشغيل: بعد npm run build → npx tsx scripts/test-zaki-key.mts
 * المفتاح من .env.local (ZAKI_TEST_KEY) — مش بيتطبع ولا بيتخزن في أي ملف ملتزم.
 * التوكن بيتقري من /etc/.z-ai-config وقت التشغيل بس (بوابة ZAI بتطلب Bearer + X-Token).
 */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { startTestServer, type TestServer } from "./spec-tests/harness.mts";

let srv: TestServer;

function loadUserKey(): string {
  const fromEnv = process.env.ZAKI_TEST_KEY?.trim();
  if (fromEnv) return fromEnv;
  const m = readFileSync(".env.local", "utf-8").match(/^ZAKI_TEST_KEY=(.+)\s*$/m);
  if (!m) throw new Error("مفيش مفتاح — حط ZAKI_TEST_KEY في .env.local أو في البيئة");
  return m[1].trim();
}

function loadGatewayToken(): string | undefined {
  try {
    const cfg = JSON.parse(readFileSync("/etc/.z-ai-config", "utf-8")) as { token?: string };
    return typeof cfg.token === "string" && cfg.token ? cfg.token : undefined;
  } catch {
    return undefined; // مفيش توكن — الاختبار المباشر هيفشل بـmissing X-Token وده بيان صحيح
  }
}

type GatewayResult = { ok: true; text: string; latency: number } | { ok: false; status: number; err: string };

/** نداء مباشر للبوابة — نفس عقد explicitClient في zai-provider بالظبط */
async function gatewayCall(apiKey: string, token?: string, prompt = "قل: تمام"): Promise<GatewayResult> {
  const base = (process.env.ZAI_BASE_URL?.trim() || "https://internal-api.z.ai/v1").replace(/\/+$/, "");
  const started = Date.now();
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "X-Z-AI-From": "Z",
        ...(token ? { "X-Token": token } : {}),
      },
      body: JSON.stringify({ messages: [{ role: "user", content: prompt }], thinking: { type: "disabled" } }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { ok: false, status: res.status, err: (await res.text().catch(() => "")).slice(0, 120) };
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = j.choices?.[0]?.message?.content?.trim() ?? "";
    return text ? { ok: true, text, latency: Date.now() - started } : { ok: false, status: res.status, err: "empty-response" };
  } catch (e) {
    return { ok: false, status: 0, err: e instanceof Error ? e.message.slice(0, 120) : String(e) };
  }
}

async function main(): Promise<void> {
  const userKey = loadUserKey();
  const token = loadGatewayToken();
  const results: string[] = [];
  const fails: string[] = [];
  const check = (name: string, cond: boolean) => {
    results.push(`${cond ? "✅" : "❌"} ${name}`);
    if (!cond) fails.push(name);
  };

  // ===== 1) المفتاح الصريح ضد بوابة ZAI =====
  const good = await gatewayCall(userKey, token);
  check(`المفتاح الصريح اشتغل ضد بوابة ZAI (${good.ok ? `${good.latency}ms — الرد: ${good.text.slice(0, 60)}` : `فشل: ${good.status} ${good.err}`})`, good.ok);

  // تحكم: البوابة بتطلب توكن جهاز جنب المفتاح — من غير X-Token لازم ترفض
  const noTok = await gatewayCall(userKey, undefined);
  check(`من غير توكن البوابة بترفض (${noTok.ok ? "اتقبل! ⚠" : `مرفوض ${noTok.status} ✅`}) — التوكن جزء من المصادقة`, !noTok.ok);

  // ===== 2) زكي نفسه في التطبيق — الحالة + جولة حقيقية عبر /api/agent/message =====
  process.env.ZAI_API_KEY = userKey;
  process.env.ZAI_BASE_URL = "https://internal-api.z.ai/v1";
  if (token) process.env.ZAI_TOKEN = token;

  srv = await startTestServer();
  const client = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  const baseUrl = srv.baseUrl;
  const stamp = Date.now().toString(36);
  const center = await client.center.create({ data: { name: "سنتر اختبار زكي", slug: `zk-${stamp}` } });
  const mgr = await client.user.create({ data: { username: `zk-${stamp}`, passwordHash: "x", name: "مدير زكي", role: "MANAGER", centerId: center.id, isActive: true } });
  const tokenAuth = randomBytes(32).toString("hex");
  await client.authSession.create({ data: { token: tokenAuth, userId: mgr.id, expiresAt: new Date(Date.now() + 3600_000) } });
  const cookie = `nokhba_session=${tokenAuth}`;
  await client.$disconnect();

  // الحالة: المصنع لازم يختار المدمج بالمفتاح الصريح
  const st = await fetch(`${baseUrl}/api/agent/status`, { headers: { cookie } });
  const stj = (await st.json()) as { source?: string; model?: string };
  check(`حالة عقل زكي = ${stj.source ?? "?"} / ${stj.model ?? "?"} (المتوقع builtin/glm-4.6)`, stj.source === "builtin" && stj.model === "glm-4.6");

  // جولة حقيقية — SSE
  const turnRes = await fetch(`${baseUrl}/api/agent/message`, {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "عايز أعرف الحصة الجاية إمتى؟" }),
    signal: AbortSignal.timeout(110_000),
  });
  const raw = await turnRes.text();
  const events: { type: string; text?: string; status?: string; kind?: string; state?: string }[] = [];
  for (const chunk of raw.split(/\n\n|\n/)) {
    const line = chunk.trim().startsWith("data: ") ? chunk.trim() : "";
    if (!line) continue;
    try { events.push(JSON.parse(line.slice(6))); } catch { /* تجاهل */ }
  }
  const agentMsgs = events.filter((e) => e.type === "message" && e.text?.trim());
  const done = events.find((e) => e.type === "done");
  const kinds = [...new Set(events.map((e) => e.type))].join(",");
  check(`جولة زكي ردّت برسالة (${events.length} حدث [${kinds}] — أول رسالة: ${agentMsgs[0]?.text?.slice(0, 70) ?? "—"}…${events.length === 0 ? ` | أول الرد الخام: ${raw.slice(0, 200)}` : ""})`, agentMsgs.length > 0);
  check(`الجولة خلصت بحالة ${done?.status ?? "—"} (المتوقع COMPLETED)`, done?.status === "COMPLETED");

  // إثبات العقل: المهمة متسجلة بمزود zai (مش fallback الحتمي)
  const client2 = new PrismaClient({ datasources: { db: { url: `file:${srv.dbFile}` } } });
  const task = await client2.agentTask.findFirst({ where: { centerId: center.id }, orderBy: { createdAt: "desc" } });
  check(`العقل اللي خدم الجولة = ${task?.provider ?? "—"} (المتوقع zai:glm-4.6 — مش fallback)`, (task?.provider ?? "").startsWith("zai"));
  const usage = await client2.agentUsage.findFirst({ where: { centerId: center.id, kind: "llm_turn" }, orderBy: { createdAt: "desc" } });
  check(`استهلاك LLM مسجل (${usage ? `توكنز دخل/خرج: ${usage.inputTokens}/${usage.outputTokens}` : "—"})`, usage != null);
  await client2.$disconnect();

  console.log(results.join("\n"));
  console.log(fails.length === 0 ? "\n━━━ اختبار مفتاح زكي: كله تمام ━━━" : `\n━━━ فشل ${fails.length} فحص ━━━`);
  await srv.stop();
  if (fails.length > 0) process.exit(1);
}

main().catch(async (e) => {
  console.error("FATAL:", e instanceof Error ? e.message : e);
  try { await srv?.stop(); } catch { /* تجاهل */ }
  process.exit(1);
});
