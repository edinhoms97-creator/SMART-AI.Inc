import { createCollector, getJson, LIST_TIMEOUT_MS, streamSse, toHttpError } from "./http";
import { mediaRefused, type ChatMessage, type ChatRequest, type ChatResult, type Media } from "./types";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1";
/** Roteador do OpenRouter que escolhe um modelo gratuito disponível. */
export const OPENROUTER_FREE = "openrouter/free";

/** Atalhos de Base URL; qualquer outra API compatível também funciona. */
export const OPENAI_PRESETS = [
  { label: "OpenRouter", baseUrl: OPENROUTER_URL, model: OPENROUTER_FREE },
  { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "" },
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "" },
  { label: "Arena", baseUrl: "https://api.arena.ai/v1", model: "arena-auto" },
];

export const hostIs = (baseUrl: string, domain: string) => {
  try {
    const { hostname } = new URL(baseUrl);
    return hostname === domain || hostname.endsWith(`.${domain}`);
  } catch {
    return false;
  }
};
export const isOpenRouter = (baseUrl: string) => hostIs(baseUrl, "openrouter.ai");
const isOpenAi = (baseUrl: string) => hostIs(baseUrl, "openai.com");

/** Provedores hospedados exigem chave; servidores locais (LM Studio, vLLM) normalmente não. */
export const needsKey = (baseUrl: string) => ["openrouter.ai", "groq.com", "openai.com", "arena.ai"].some((d) => hostIs(baseUrl, d));

export function normalizeOpenAiUrl(input: string) {
  const s = input.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  return !s || /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

const auth = (apiKey: string): Record<string, string> => (apiKey ? { Authorization: `Bearer ${apiKey}` } : {});

export interface ModelList {
  models: string[];
  /** Quais geram imagem, quando o provedor informa. */
  imageModels?: string[];
  ms: number;
}

export async function listOpenAiModels(baseUrl: string, apiKey: string): Promise<ModelList> {
  const start = performance.now();
  const ids = async (path: string) => {
    const json = await getJson<{ data?: { id: string }[] }>({ url: `${baseUrl}${path}`, headers: auth(apiKey), timeoutMs: LIST_TIMEOUT_MS });
    return (json.data ?? []).map((m) => m.id);
  };
  // o OpenRouter lista os modelos de imagem em um endereço próprio
  const [text, imageModels] = await Promise.all([ids("/models"), isOpenRouter(baseUrl) ? ids("/images/models").catch(() => undefined) : undefined]);
  return { models: [...new Set([...text, ...(imageModels ?? [])])].sort(), imageModels, ms: Math.round(performance.now() - start) };
}

/** Valida a chave sem gerar nada. No OpenRouter a lista de modelos é pública e não serve para isso. */
export async function checkOpenAiKey(baseUrl: string, apiKey: string) {
  if (isOpenRouter(baseUrl)) await getJson({ url: `${baseUrl}/key`, headers: auth(apiKey), timeoutMs: LIST_TIMEOUT_MS });
}

function mediaPart(m: Media, openRouter: boolean) {
  if (/^image\/(jpeg|png|webp|gif)$/.test(m.type)) return { type: "image_url", image_url: { url: `data:${m.type};base64,${m.data}` } };
  const format = m.type.match(/^audio\/(mp3|wav|ogg|aac|flac|aiff|mp4)$/)?.[1];
  // a API da OpenAI só aceita mp3 e wav; o OpenRouter repassa os demais a quem os aceita
  if (format && (openRouter || format === "mp3" || format === "wav")) return { type: "input_audio", input_audio: { data: m.data, format: format === "mp4" ? "m4a" : format } };
  throw mediaRefused(m);
}

const toOpenAi = ({ role, content, media }: ChatMessage, openRouter: boolean) => ({ role, content: media?.length ? [{ type: "text", text: content }, ...media.map((m) => mediaPart(m, openRouter))] : content });

interface StreamChunk {
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
  usage?: { completion_tokens?: number } | null;
  error?: { code?: number | string; message?: string };
}

export async function chatOpenAi(baseUrl: string, apiKey: string, req: ChatRequest): Promise<ChatResult> {
  const out = createCollector(req.onText);
  let tokens: number | undefined;
  let reason: string | undefined;
  const events = streamSse<StreamChunk>({
    url: `${baseUrl}/chat/completions`,
    headers: auth(apiKey),
    body: {
      model: req.model,
      stream: true,
      // sem teto, o OpenRouter reserva saldo para a saída máxima do modelo (65536) e recusa com 402
      ...(isOpenAi(baseUrl) ? { max_completion_tokens: req.maxTokens } : { max_tokens: req.maxTokens }),
      // nem todo servidor compatível aceita este campo
      ...(isOpenRouter(baseUrl) || isOpenAi(baseUrl) ? { stream_options: { include_usage: true } } : {}),
      messages: [...(req.system ? [{ role: "system", content: req.system }] : []), ...req.messages.map((m) => toOpenAi(m, isOpenRouter(baseUrl)))],
    },
    signal: req.signal,
    timeoutMs: req.timeoutMs,
  });
  for await (const e of events) {
    // O OpenRouter pode falhar no meio do stream com HTTP 200 e o código real no corpo.
    if (e.error) throw toHttpError(Number(e.error.code) || 500, JSON.stringify({ error: e.error }));
    out.push(e.choices?.[0]?.delta?.content ?? undefined);
    reason = e.choices?.[0]?.finish_reason ?? reason;
    tokens = e.usage?.completion_tokens ?? tokens;
  }
  return out.finish({ tokens, truncated: reason === "length" });
}
