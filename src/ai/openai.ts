import { createCollector, getJson, streamSse, toHttpError } from "./http";
import type { ChatRequest, ChatResult } from "./types";

export const OPENAI_PRESETS = [
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
];

/** Provedores hospedados exigem chave; servidores locais (LM Studio, vLLM) normalmente não. */
export const needsKey = (baseUrl: string) => /openrouter\.ai|openai\.com/.test(baseUrl);

export function normalizeOpenAiUrl(input: string) {
  const s = input.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  return !s || /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

const auth = (apiKey: string): Record<string, string> => (apiKey ? { Authorization: `Bearer ${apiKey}` } : {});

export async function listOpenAiModels(baseUrl: string, apiKey: string): Promise<{ models: string[]; ms: number }> {
  const start = performance.now();
  const headers = auth(apiKey);
  // A lista do OpenRouter é pública: a chave só é validada em /key.
  if (baseUrl.includes("openrouter.ai")) await getJson({ url: `${baseUrl}/key`, headers, timeoutMs: 10_000 });
  const json = await getJson<{ data?: { id: string }[] }>({ url: `${baseUrl}/models`, headers, timeoutMs: 10_000 });
  const models = (json.data ?? []).map((m) => m.id).sort();
  return { models, ms: Math.round(performance.now() - start) };
}

interface StreamChunk {
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: { completion_tokens?: number } | null;
  error?: { code?: number | string; message?: string };
}

export async function chatOpenAi(baseUrl: string, apiKey: string, req: ChatRequest): Promise<ChatResult> {
  const out = createCollector(req.onText);
  let tokens: number | undefined;
  const events = streamSse<StreamChunk>({
    url: `${baseUrl}/chat/completions`,
    headers: auth(apiKey),
    body: {
      model: req.model,
      stream: true,
      // nem todo servidor compatível aceita este campo
      ...(needsKey(baseUrl) ? { stream_options: { include_usage: true } } : {}),
      messages: [...(req.system ? [{ role: "system", content: req.system }] : []), ...req.messages],
    },
    signal: req.signal,
    timeoutMs: req.timeoutMs,
  });
  for await (const e of events) {
    // O OpenRouter pode falhar no meio do stream com HTTP 200 e o código real no corpo.
    if (e.error) throw toHttpError(Number(e.error.code) || 500, JSON.stringify({ error: e.error }));
    out.push(e.choices?.[0]?.delta?.content ?? undefined);
    tokens = e.usage?.completion_tokens ?? tokens;
  }
  return out.finish(tokens);
}
