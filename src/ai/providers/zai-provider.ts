import "server-only";
import type { LLMGenerateOptions, LLMGenerateResult, LLMMessage, LLMProvider } from "./llm-provider";

/* ============================================================
   ZAI PROVIDER — مزود GLM المدمج (بيشتغل بدون مفاتيح خارجية)
   ده الـ default في بيئة النشر الحالية. لو مش متاح، الـ factory
   بيستخدم OpenAI-compatible أو الـ fallback الحتمي.

   إضافة 2026-12: دعم مفتاح صريح من البيئة — ZAI_API_KEY (+ اختياري
   ZAI_BASE_URL و ZAI_TOKEN لأن بوابة ZAI بتطلب Bearer + X-Token معًا).
   المفتاح الصريح بيمشي على نفس شكل نداء البوابة (OpenAI-compatible
   على {base}/chat/completions) من غير ملف .z-ai-config — فزكي يشتغل
   بمفتاح خاص في أي بيئة (Vercel مثلاً) بثلاثة متغيرات بيئة.
============================================================ */

type ZaiChatMessage = { role: "system" | "user" | "assistant"; content: string };
type ZaiCompletion = {
  choices?: { message?: { content?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};
type ZaiClient = {
  chat: {
    completions: {
      create: (body: { messages: ZaiChatMessage[]; thinking?: { type: "enabled" | "disabled" } }) => Promise<ZaiCompletion>;
    };
  };
};

/** إعداد صريح لمفتاح ZAI — من البيئة، ومفيش قراءة لأي ملفات اعتماد */
export type ZaiExplicitConfig = { baseUrl: string; apiKey: string; token?: string };

/** مصانع العميل الصريح — نفس عقد النداء بتاع الـSDK بالظبط (Bearer + X-Token اختياري) */
function explicitClient(cfg: ZaiExplicitConfig): ZaiClient {
  const base = cfg.baseUrl.replace(/\/+$/, "");
  return {
    chat: {
      completions: {
        create: async (body) => {
          const res = await fetch(`${base}/chat/completions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${cfg.apiKey}`,
              "X-Z-AI-From": "Z",
              ...(cfg.token ? { "X-Token": cfg.token } : {}),
            },
            body: JSON.stringify({ ...body, thinking: body.thinking ?? { type: "disabled" } }),
            signal: AbortSignal.timeout(60_000),
          });
          if (!res.ok) {
            const detail = (await res.text().catch(() => "")).slice(0, 200);
            throw new Error(`zai-http-${res.status}${detail ? `: ${detail}` : ""}`);
          }
          return (await res.json()) as ZaiCompletion;
        },
      },
    },
  };
}

/** مفتاح ZAI من متغيرات البيئة — لو مش متظبط بيرجع null (مفيش سلوك جديد) */
export function zaiProviderFromEnv(): ZaiProvider | null {
  const apiKey = process.env.ZAI_API_KEY?.trim();
  if (!apiKey) return null;
  const baseUrl = process.env.ZAI_BASE_URL?.trim() || "https://internal-api.z.ai/v1";
  const token = process.env.ZAI_TOKEN?.trim() || undefined;
  return new ZaiProvider({ baseUrl, apiKey, token });
}

export class ZaiProvider implements LLMProvider {
  readonly name = "zai";
  readonly model = "glm-4.6";
  private cached: Promise<ZaiClient> | null = null;

  constructor(private explicit?: ZaiExplicitConfig) {}

  private client(): Promise<ZaiClient> {
    if (!this.cached) {
      this.cached = this.explicit
        ? Promise.resolve(explicitClient(this.explicit))
        : import("z-ai-web-dev-sdk").then((mod) => mod.default.create() as unknown as Promise<ZaiClient>);
    }
    return this.cached;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.client();
      return true;
    } catch {
      return false;
    }
  }

  async generate(messages: LLMMessage[], opts?: LLMGenerateOptions): Promise<LLMGenerateResult> {
    const zai = await this.client();
    const completion = await zai.chat.completions.create({
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      thinking: { type: "disabled" },
    });
    const text = completion.choices?.[0]?.message?.content ?? "";
    if (!text.trim()) throw new Error("zai-empty-response");
    return {
      text,
      provider: this.name,
      model: this.model,
      usage: completion.usage
        ? { inputTokens: completion.usage.prompt_tokens, outputTokens: completion.usage.completion_tokens }
        : undefined,
    };
  }
}
