import { createCollector, getJson, LIST_TIMEOUT_MS, streamSse } from "./http";
import type { ChatRequest, ChatResult } from "./types";

export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta";

interface ModelsResponse {
  models?: { name: string; supportedGenerationMethods?: string[] }[];
}

/** Lista os modelos que a chave pode usar; também valida a chave, sem consumir cota de geração. */
export async function listGeminiModels(apiKey: string, base = GEMINI_URL): Promise<{ models: string[]; ms: number }> {
  const start = performance.now();
  const json = await getJson<ModelsResponse>({ url: `${base}/models?pageSize=1000`, headers: { "x-goog-api-key": apiKey }, timeoutMs: LIST_TIMEOUT_MS });
  const models = (json.models ?? [])
    // vídeo e transcrição usam outra API (interactions), que a lista não anuncia
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent") || /omni|transcribe/.test(m.name))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((id) => /^(gemini|gemma-[4-9])/.test(id) && !/(native-audio|live|embedding|robotics|computer-use|decision)/.test(id));
  return { models, ms: Math.round(performance.now() - start) };
}

/** Modelo estável e rápido. Os aliases "-latest" mudam de modelo sem aviso; o 2.5 Flash foi descontinuado em 01/12/2026 em favor deste. */
export const GEMINI_DEFAULT = "gemini-3.5-flash-lite";

/** Padrão, se a chave tiver acesso; senão o Flash estável mais recente. */
export function suggestGeminiModel(models: string[]): string {
  if (!models.length || models.includes(GEMINI_DEFAULT)) return GEMINI_DEFAULT;
  const flash = models.filter((m) => /^gemini-[\d.]+-flash(-lite)?$/.test(m)).sort((a, b) => parseFloat(b.slice(7)) - parseFloat(a.slice(7)));
  return flash[0] ?? models[0];
}

/**
 * O raciocínio conta no teto de tokens e não envia dados enquanto acontece (parece timeout).
 * Reduz para "low" nos modelos 3+ que pensam por padrão; os Flash-Lite já vêm no mínimo.
 */
const thinksByDefault = (model: string) => /^gemini-([34]|helium)/.test(model) && !model.includes("flash-lite");

interface StreamChunk {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { candidatesTokenCount?: number };
}

export async function chatGemini(apiKey: string, req: ChatRequest, base = GEMINI_URL): Promise<ChatResult> {
  const out = createCollector(req.onText);
  let tokens: number | undefined;
  let reason: string | undefined;
  const events = streamSse<StreamChunk>({
    url: `${base}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`,
    headers: { "x-goog-api-key": apiKey },
    body: {
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [...(m.media ?? []).map((x) => ({ inlineData: { mimeType: x.type, data: x.data } })), { text: m.content }] })),
      generationConfig: {
        ...(req.maxTokens === null ? {} : { maxOutputTokens: req.maxTokens }),
        ...(thinksByDefault(req.model) ? { thinkingConfig: { thinkingLevel: "low" } } : {}),
      },
    },
    signal: req.signal,
    timeoutMs: req.timeoutMs,
  });
  for await (const e of events) {
    const c = e.candidates?.[0];
    for (const p of c?.content?.parts ?? []) if (!p.thought) out.push(p.text);
    reason = e.promptFeedback?.blockReason ?? c?.finishReason ?? reason;
    tokens = e.usageMetadata?.candidatesTokenCount ?? tokens;
  }
  return out.finish({ tokens, truncated: reason === "MAX_TOKENS", emptyReason: `O Gemini não gerou texto${reason ? ` (${reason})` : ""}` });
}
