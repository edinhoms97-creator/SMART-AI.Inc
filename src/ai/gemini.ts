import { createCollector, getJson, streamSse } from "./http";
import type { ChatRequest, ChatResult } from "./types";

const DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta";

interface ModelsResponse {
  models?: { name: string; supportedGenerationMethods?: string[] }[];
}

/** Lista os modelos que a chave pode usar; também valida a chave, sem consumir cota de geração. */
export async function listGeminiModels(apiKey: string, base = DEFAULT_BASE): Promise<{ models: string[]; ms: number }> {
  const start = performance.now();
  const json = await getJson<ModelsResponse>({ url: `${base}/models?pageSize=1000`, headers: { "x-goog-api-key": apiKey }, timeoutMs: 10_000 });
  const models = (json.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((id) => id.startsWith("gemini") && !/(image|tts|audio|live|embedding|robotics|computer-use)/.test(id));
  return { models, ms: Math.round(performance.now() - start) };
}

/** Sugestão inicial: o Flash mais recente entre os disponíveis para a chave. */
export function suggestGeminiModel(models: string[]): string {
  if (models.includes("gemini-flash-latest")) return "gemini-flash-latest";
  const flash = models.filter((m) => /^gemini-[\d.]+-flash$/.test(m)).sort((a, b) => parseFloat(b.slice(7)) - parseFloat(a.slice(7)));
  return flash[0] ?? models[0] ?? "";
}

interface StreamChunk {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { candidatesTokenCount?: number };
}

export async function chatGemini(apiKey: string, req: ChatRequest, base = DEFAULT_BASE): Promise<ChatResult> {
  const out = createCollector(req.onText);
  let tokens: number | undefined;
  let reason: string | undefined;
  const events = streamSse<StreamChunk>({
    url: `${base}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`,
    headers: { "x-goog-api-key": apiKey },
    body: {
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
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
  return out.finish(tokens, undefined, `O Gemini não gerou texto${reason ? ` (${reason})` : ""}`);
}
