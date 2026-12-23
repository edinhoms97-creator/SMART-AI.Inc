import { createCollector, getJson, LIST_TIMEOUT_MS, streamSse, toHttpError } from "./http";
import { mediaRefused, type Capability, type ChatMessage, type ChatRequest, type ChatResult, type Media } from "./types";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1";
/** Roteador do OpenRouter que escolhe um modelo gratuito disponível. */
export const OPENROUTER_FREE = "openrouter/free";

/** Atalhos de Base URL; qualquer outra API compatível também funciona. */
export const OPENAI_PRESETS = [
  { label: "OpenRouter", baseUrl: OPENROUTER_URL, models: [OPENROUTER_FREE] },
  { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", models: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "whisper-large-v3-turbo"] },
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1", models: [] as string[] },
  { label: "Arena", baseUrl: "https://api.arena.ai/v1", models: ["arena-auto"] },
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
/** A Arena recusa (422) pedidos sem teto: o automático manda um alto, reduzido se ela não aceitar. */
const ARENA_CEILING = 65536;
const isOpenAi = (baseUrl: string) => hostIs(baseUrl, "openai.com");

/** Provedores hospedados exigem chave; servidores locais (LM Studio, vLLM) normalmente não. */
export const needsKey = (baseUrl: string) => ["openrouter.ai", "groq.com", "openai.com", "arena.ai"].some((d) => hostIs(baseUrl, d));

export function normalizeOpenAiUrl(input: string) {
  const s = input.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  return !s || /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

export const auth = (apiKey: string): Record<string, string> => (apiKey ? { Authorization: `Bearer ${apiKey}` } : {});

export interface ModelList {
  models: string[];
  /** Capacidades por modelo, quando o provedor informa. */
  caps?: Record<string, Capability[]>;
  ms: number;
}

export async function listOpenAiModels(baseUrl: string, apiKey: string): Promise<ModelList> {
  const start = performance.now();
  const list = async (path: string) =>
    (await getJson<{ data?: { id: string; architecture?: { input_modalities?: string[] } }[] }>({ url: `${baseUrl}${path}`, headers: auth(apiKey), timeoutMs: LIST_TIMEOUT_MS })).data ?? [];
  if (!isOpenRouter(baseUrl)) return { models: (await list("/models")).map((m) => m.id).sort(), ms: Math.round(performance.now() - start) };

  // o OpenRouter informa as entradas de cada modelo e lista mídia em endereços próprios
  const media = [["/images/models", "image"], ["/videos/models", "video"], ["/audio/speech/models", "audio"], ["/audio/transcriptions/models", "audio"]] as const;
  const [text, ...others] = await Promise.all([list("/models"), ...media.map(([path]) => list(path).catch(() => []))]);
  const caps: Record<string, Capability[]> = {};
  for (const m of text) {
    const input = m.architecture?.input_modalities;
    if (input) caps[m.id] = ["chat", "code", ...(input.includes("image") ? (["vision"] as const) : []), ...(input.includes("audio") ? (["audio"] as const) : [])];
  }
  others.forEach((l, i) => l.forEach((m) => (caps[m.id] = [media[i][1]])));
  return { models: [...new Set([...text, ...others.flat()].map((m) => m.id))].sort(), caps, ms: Math.round(performance.now() - start) };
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
  const maxTokens = req.maxTokens ?? (hostIs(baseUrl, "arena.ai") ? ARENA_CEILING : null);
  const out = createCollector(req.onText);
  let tokens: number | undefined;
  let reason: string | undefined;
  const events = streamSse<StreamChunk>({
    url: `${baseUrl}/chat/completions`,
    headers: auth(apiKey),
    body: {
      model: req.model,
      stream: true,
      // sem o campo, o servidor usa o máximo do modelo
      ...(maxTokens === null ? {} : isOpenAi(baseUrl) ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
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
