import { createCollector, getJson, streamLines } from "./http";
import { mediaRefused, ProviderError, type ChatMessage, type ChatRequest, type ChatResult } from "./types";

export const OLLAMA_DEFAULT_URL = "http://127.0.0.1:11434";

/** Aceita "192.168.0.10:11434", com barra final ou com /api. */
export function normalizeOllamaUrl(input: string) {
  const s = input.trim().replace(/\/+$/, "").replace(/\/api$/, "");
  if (!s) return "";
  const url = /^https?:\/\//i.test(s) ? s : `http://${s}`;
  return /^http:\/\/[^/:]+$/i.test(url) ? `${url}:11434` : url;
}

interface TagsResponse {
  models?: { name: string; details?: { family?: string } }[];
}

export async function listOllamaModels(baseUrl: string, timeoutMs = 8000): Promise<{ models: string[]; ms: number }> {
  const start = performance.now();
  const json = await getJson<TagsResponse>({ url: `${baseUrl}/api/tags`, timeoutMs });
  if (!Array.isArray(json.models)) throw new ProviderError("config", "O endereço respondeu, mas não parece ser um servidor Ollama");
  // modelos de embedding (família bert) não conversam
  const models = json.models.filter((m) => !m.details?.family?.includes("bert")).map((m) => m.name);
  return { models, ms: Math.round(performance.now() - start) };
}

/** Memória real dos modelos carregados: quanto está na GPU e o total ocupado. */
export async function ollamaMemory(baseUrl: string): Promise<{ vramGb: number; totalGb: number }> {
  const json = await getJson<{ models?: { size?: number; size_vram?: number }[] }>({ url: `${baseUrl}/api/ps`, timeoutMs: 8000 });
  const sum = (k: "size" | "size_vram") => (json.models ?? []).reduce((a, m) => a + (m[k] ?? 0), 0) / 1e9;
  return { vramGb: sum("size_vram"), totalGb: sum("size") };
}

interface ChatChunk {
  message?: { content?: string };
  error?: string;
  done_reason?: string;
  eval_count?: number;
  eval_duration?: number;
}

function toOllama({ role, content, media }: ChatMessage) {
  const refused = media?.find((m) => !/^image\/(jpeg|png|webp)$/.test(m.type));
  if (refused) throw mediaRefused(refused);
  return { role, content, ...(media?.length ? { images: media.map((m) => m.data) } : {}) };
}

export async function chatOllama(baseUrl: string, req: ChatRequest): Promise<ChatResult> {
  // Nó desligado é detectado em segundos, sem gastar o tempo limite inteiro da geração.
  await getJson({ url: `${baseUrl}/api/version`, signal: req.signal, timeoutMs: Math.min(4000, req.timeoutMs) });

  const messages = req.messages.map(toOllama);
  const out = createCollector(req.onText);
  let last: ChatChunk = {};
  const lines = streamLines({
    url: `${baseUrl}/api/chat`,
    body: { model: req.model, stream: true, options: { num_predict: req.maxTokens ?? -1, ...(req.numCtx ? { num_ctx: req.numCtx } : {}) }, messages: [...(req.system ? [{ role: "system", content: req.system }] : []), ...messages] },
    signal: req.signal,
    timeoutMs: req.timeoutMs,
  });
  for await (const line of lines) {
    last = JSON.parse(line) as ChatChunk;
    if (last.error) throw new ProviderError("5xx", `Ollama: ${last.error}`);
    out.push(last.message?.content);
  }
  return out.finish({ tokens: last.eval_count, seconds: (last.eval_duration ?? 0) / 1e9, truncated: last.done_reason === "length" });
}
