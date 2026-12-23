import { detectCaps, kindOf } from "./caps";
import { chatGemini, GEMINI_DEFAULT, GEMINI_URL, listGeminiModels } from "./gemini";
import { imageGemini, imageOpenAi } from "./images";
import { withLimits } from "./limits";
import { speechGemini, speechOpenAi, transcribeGemini, transcribeOpenAi, videoGemini, videoOpenRouter } from "./media";
import { chatOllama, listOllamaModels, normalizeOllamaUrl, OLLAMA_DEFAULT_URL } from "./ollama";
import { chatOpenAi, checkOpenAiKey, isOpenRouter, listOpenAiModels, needsKey, type ModelList, normalizeOpenAiUrl, OPENAI_PRESETS, OPENROUTER_FREE, OPENROUTER_URL } from "./openai";
import { ProviderError, type AdapterId, type AiConfig, type ChatRequest, type ChatResult, type ImageResult, type Media, type ModelConfig, type Provider } from "./types";

export const ADAPTER_NAME: Record<AdapterId, string> = { gemini: "Google Gemini", openai: "Compatível com OpenAI", ollama: "Ollama local" };

export const MAX_TOKENS_DEFAULT = 2048;
const MAX_TOKENS_CEILING = 65536;
const TIMEOUT_DEFAULT = 45;
/** Um modelo local pode levar mais de um minuto só para carregar. */
const TIMEOUT_LOCAL = 120;

const clamp = (n: unknown, min: number, max: number, fallback: number) => {
  const v = Math.floor(Number(n));
  return v > 0 ? Math.min(max, Math.max(min, v)) : fallback;
};
/** Limite do modo manual. */
export const clampMaxTokens = (n: unknown) => clamp(n, 16, MAX_TOKENS_CEILING, MAX_TOKENS_DEFAULT);
export const clampTimeout = (n: unknown, adapter: AdapterId) => (adapter === "ollama" ? clamp(n, 90, 600, TIMEOUT_LOCAL) : clamp(n, 5, 300, TIMEOUT_DEFAULT));

let seq = 0;
export const newId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** "llama3.1:8b" → "Llama 3.1"; "gemini-2.5-flash" → "Gemini 2.5 Flash". Nomes fora do padrão ficam intactos. */
export function prettyModel(id: string) {
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const local = id.match(/^([a-z]+)([\d.]*)(?::(\w+))?$/i);
  if (local) {
    const [, name, version, size] = local;
    const suffix = version || (size && size !== "latest" ? size.toUpperCase() : "");
    return `${cap(name)}${suffix ? ` ${suffix}` : ""}`;
  }
  if (id.startsWith("gemini-")) return id.split("-").map(cap).join(" ");
  return id;
}

/** Nome sugerido enquanto o usuário não escreve um. */
export function autoName({ adapter, baseUrl, model }: Pick<AiConfig, "adapter" | "baseUrl" | "model">) {
  if (adapter === "gemini") return "Gemini";
  if (adapter === "ollama") return model ? `${prettyModel(model)} (Local)` : "Ollama local";
  return OPENAI_PRESETS.find((p) => p.baseUrl === baseUrl)?.label ?? (baseUrl.replace(/^https?:\/\//i, "").split("/")[0] || "API compatível");
}

/** Modelo avulso, com a própria chave. */
export function createAi(adapter: AdapterId, patch: Partial<AiConfig> = {}): AiConfig {
  const base = {
    gemini: { baseUrl: GEMINI_URL, model: GEMINI_DEFAULT },
    openai: { baseUrl: OPENROUTER_URL, model: OPENROUTER_FREE },
    ollama: { baseUrl: OLLAMA_DEFAULT_URL, model: "" },
  }[adapter];
  const id = newId();
  const ai = { id, keyId: id, name: "", adapter, ...base, apiKey: "", maxTokens: MAX_TOKENS_DEFAULT, timeoutS: adapter === "ollama" ? TIMEOUT_LOCAL : TIMEOUT_DEFAULT, enabled: true, allowPaid: false, ...patch };
  return { ...ai, caps: patch.caps ?? detectCaps(ai), name: ai.name || autoName(ai) };
}

type Endpoint = Pick<Provider, "adapter" | "baseUrl">;
export const createModel = (key: Endpoint, model: string, patch: Partial<ModelConfig> = {}): ModelConfig => ({ id: newId(), model, enabled: true, allowPaid: false, caps: detectCaps({ ...key, model }), ...patch });

/** Rotação inicial de uma chave do Gemini: todos têm tier gratuito. */
const GEMINI_START = [GEMINI_DEFAULT, "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.8-flash-lite-tts"];

/** Chave nova, com os modelos sugeridos para o provedor. */
export function createProvider(adapter: AdapterId, patch: Partial<Omit<Provider, "models">> & { models?: string[] } = {}): Provider {
  const { baseUrl, timeoutS } = createAi(adapter);
  const { models, ...rest } = patch;
  const p = { id: newId(), name: "", adapter, baseUrl, apiKey: "", timeoutS, enabled: true, ...rest };
  const start = models ?? (adapter === "gemini" ? GEMINI_START : adapter === "openai" ? (OPENAI_PRESETS.find((x) => x.baseUrl === p.baseUrl)?.models ?? []) : []);
  return { ...p, name: p.name || autoName({ ...p, model: "" }), models: start.map((m) => createModel(p, m)) };
}

/** Todos os modelos, na ordem das chaves e, em cada uma, na ordem dos modelos. */
export const flattenProviders = (providers: Provider[], maxTokens: number | null): AiConfig[] =>
  providers.flatMap(({ models, id: keyId, ...p }) => models.map((m) => ({ ...p, ...m, keyId, enabled: p.enabled && m.enabled, maxTokens })));

/** Chaves sugeridas no primeiro uso: Gemini, OpenRouter e Ollama desligado. */
export const suggestedProviders = (): Provider[] => [createProvider("gemini"), createProvider("openai"), createProvider("ollama", { enabled: false })];

/** Limpa o que foi digitado, para salvar ou testar. */
export function normalizeProvider(p: Provider): Provider {
  const baseUrl = p.adapter === "ollama" ? normalizeOllamaUrl(p.baseUrl) : normalizeOpenAiUrl(p.baseUrl);
  return {
    ...p,
    baseUrl,
    name: p.name.trim() || autoName({ ...p, baseUrl, model: "" }),
    apiKey: p.adapter === "ollama" ? "" : p.apiKey.trim(),
    timeoutS: clampTimeout(p.timeoutS, p.adapter),
  };
}

/** O que falta para a IA poder ser chamada, ou null se está pronta. */
export function missingField(ai: Pick<AiConfig, "adapter" | "baseUrl" | "apiKey" | "model">): string | null {
  if (!ai.baseUrl.trim()) return "Falta a Base URL";
  if (!ai.apiKey.trim() && (ai.adapter === "gemini" || (ai.adapter === "openai" && needsKey(ai.baseUrl)))) return "Falta a API key";
  return ai.model.trim() ? null : "Falta o modelo";
}

export function listModels(ai: Pick<Provider, "adapter" | "baseUrl" | "apiKey">): Promise<ModelList> {
  switch (ai.adapter) {
    case "gemini":
      return listGeminiModels(ai.apiKey, ai.baseUrl);
    case "openai":
      return listOpenAiModels(ai.baseUrl, ai.apiKey);
    case "ollama":
      return listOllamaModels(ai.baseUrl);
  }
}

const limitsId = (ai: AiConfig) => `${ai.baseUrl}|${ai.model}`;
const asked = (ai: AiConfig) => (ai.maxTokens === null ? null : clampMaxTokens(ai.maxTokens));

/** Chama a IA com o teto do modo atual, reduzido se o servidor o recusar. */
export function chatWith(ai: AiConfig, input: Pick<ChatRequest, "system" | "messages" | "signal" | "onText">): Promise<ChatResult> {
  return withLimits(limitsId(ai), asked(ai), async (limits) => {
    const req: ChatRequest = { ...input, ...limits, model: ai.model, timeoutMs: ai.timeoutS * 1000 };
    const r = await (ai.adapter === "gemini" ? chatGemini(ai.apiKey, req, ai.baseUrl) : ai.adapter === "openai" ? chatOpenAi(ai.baseUrl, ai.apiKey, req) : chatOllama(ai.baseUrl, req));
    return { ...r, ...(limits.maxTokens === null ? {} : { limit: limits.maxTokens }) };
  });
}

/** Gerar mídia leva mais que escrever a primeira palavra. */
const mediaTimeout = (ai: AiConfig, seconds: number) => Math.max(ai.timeoutS, seconds) * 1000;

export function imageWith(ai: AiConfig, { prompt, signal }: { prompt: string; signal: AbortSignal }): Promise<ImageResult> {
  if (ai.adapter === "ollama") return Promise.reject(new ProviderError("config", "O Ollama não gera imagens por esta API"));
  return withLimits(limitsId(ai), asked(ai), ({ maxTokens }) => {
    const req = { model: ai.model, prompt, signal, maxTokens, timeoutMs: ai.timeoutS * 1000 };
    return ai.adapter === "gemini" ? imageGemini(ai.baseUrl, ai.apiKey, req) : imageOpenAi(ai.baseUrl, ai.apiKey, req);
  });
}

export async function videoWith(ai: AiConfig, { prompt, signal }: { prompt: string; signal: AbortSignal }): Promise<Blob> {
  const req = { model: ai.model, prompt, signal, timeoutMs: mediaTimeout(ai, 300) };
  if (ai.adapter === "gemini") return videoGemini(ai.baseUrl, ai.apiKey, req);
  if (ai.adapter === "openai" && isOpenRouter(ai.baseUrl)) return videoOpenRouter(ai.baseUrl, ai.apiKey, req);
  throw new ProviderError("config", "Este provedor não gera vídeo por uma API que o app conhece");
}

export async function transcribeWith(ai: AiConfig, { audio, signal }: { audio: Media; signal: AbortSignal }): Promise<string> {
  const req = { model: ai.model, audio, signal, timeoutMs: mediaTimeout(ai, 90) };
  if (ai.adapter === "gemini") return transcribeGemini(ai.baseUrl, ai.apiKey, req);
  if (ai.adapter === "openai") return transcribeOpenAi(ai.baseUrl, ai.apiKey, req);
  throw new ProviderError("config", "O Ollama não transcreve áudio");
}

export async function speechWith(ai: AiConfig, { text, signal }: { text: string; signal: AbortSignal }): Promise<Blob> {
  const req = { model: ai.model, text, signal, timeoutMs: mediaTimeout(ai, 90) };
  if (ai.adapter === "gemini") return speechGemini(ai.baseUrl, ai.apiKey, req);
  if (ai.adapter === "openai") return speechOpenAi(ai.baseUrl, ai.apiKey, req);
  throw new ProviderError("config", "O Ollama não gera voz");
}

const TEST_MAX_TOKENS = 256;

/**
 * Teste de conexão de verdade: uma conversa mínima com o modelo. Lança o erro real do provedor.
 * Em modelo de mídia confere a chave e o ID, para não cobrar uma geração por teste.
 */
export async function testAi(ai: AiConfig): Promise<{ ms: number; note?: string }> {
  const start = performance.now();
  if (kindOf(ai.model) !== "chat" || !ai.caps.some((c) => c !== "image" && c !== "video")) {
    if (ai.adapter === "openai") await checkOpenAiKey(ai.baseUrl, ai.apiKey);
    const { models } = await listModels(ai);
    if (!models.includes(ai.model)) throw new ProviderError("config", `A chave funciona, mas o modelo ${ai.model} não está na lista do provedor`);
    return { ms: Math.round(performance.now() - start), note: "chave e modelo conferidos, sem gerar mídia" };
  }
  try {
    await chatWith(
      { ...ai, maxTokens: Math.min(TEST_MAX_TOKENS, asked(ai) ?? TEST_MAX_TOKENS) },
      { system: "", messages: [{ role: "user", content: "Responda apenas: ok" }], signal: new AbortController().signal, onText: () => undefined }
    );
  } catch (e) {
    // gastar o teto curto do teste raciocinando ainda prova que o modelo responde
    if (!(e instanceof ProviderError && e.kind === "limite")) throw e;
  }
  return { ms: Math.round(performance.now() - start) };
}
