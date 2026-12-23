import { chatGemini, GEMINI_DEFAULT, GEMINI_URL, listGeminiModels } from "./gemini";
import { imageGemini, imageOpenAi, looksLikeImageModel } from "./images";
import { chatOllama, listOllamaModels, normalizeOllamaUrl, OLLAMA_DEFAULT_URL } from "./ollama";
import { chatOpenAi, checkOpenAiKey, listOpenAiModels, needsKey, type ModelList, normalizeOpenAiUrl, OPENAI_PRESETS, OPENROUTER_FREE, OPENROUTER_URL } from "./openai";
import { ProviderError, type AdapterId, type AiConfig, type ChatRequest, type ChatResult, type ImageResult } from "./types";

export const ADAPTER_NAME: Record<AdapterId, string> = { gemini: "Google Gemini", openai: "Compatível com OpenAI", ollama: "Ollama local" };

const MAX_TOKENS_DEFAULT = 2048;
const MAX_TOKENS_CEILING = 8192;
const TIMEOUT_DEFAULT = 45;

const clamp = (n: unknown, min: number, max: number, fallback: number) => {
  const v = Math.floor(Number(n));
  return v > 0 ? Math.min(max, Math.max(min, v)) : fallback;
};
/** Nenhum valor salvo ou digitado faz o app pedir mais que o teto. */
export const clampMaxTokens = (n: unknown) => clamp(n, 16, MAX_TOKENS_CEILING, MAX_TOKENS_DEFAULT);
export const clampTimeout = (n: unknown) => clamp(n, 5, 300, TIMEOUT_DEFAULT);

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

/** IA nova com os valores seguros do tipo escolhido. */
export function createAi(adapter: AdapterId, patch: Partial<AiConfig> = {}): AiConfig {
  const base = {
    gemini: { baseUrl: GEMINI_URL, model: GEMINI_DEFAULT },
    openai: { baseUrl: OPENROUTER_URL, model: OPENROUTER_FREE },
    ollama: { baseUrl: OLLAMA_DEFAULT_URL, model: "" },
  }[adapter];
  const ai = { id: newId(), name: "", adapter, ...base, apiKey: "", maxTokens: MAX_TOKENS_DEFAULT, timeoutS: TIMEOUT_DEFAULT, enabled: true, allowPaid: false, image: looksLikeImageModel(patch.model ?? base.model), ...patch };
  return { ...ai, name: ai.name || autoName(ai) };
}

/** Fila sugerida no primeiro uso: Gemini, OpenRouter e Ollama desligado. */
export const suggestedAis = (): AiConfig[] => [createAi("gemini"), createAi("openai"), createAi("ollama", { enabled: false })];

/** Limpa o que foi digitado, para salvar ou testar. */
export function normalizeAi(ai: AiConfig): AiConfig {
  const baseUrl = ai.adapter === "ollama" ? normalizeOllamaUrl(ai.baseUrl) : normalizeOpenAiUrl(ai.baseUrl);
  const model = ai.model.trim();
  return {
    ...ai,
    baseUrl,
    model,
    name: ai.name.trim() || autoName({ ...ai, baseUrl, model }),
    apiKey: ai.adapter === "ollama" ? "" : ai.apiKey.trim(),
    maxTokens: clampMaxTokens(ai.maxTokens),
    timeoutS: clampTimeout(ai.timeoutS),
  };
}

/** O que falta para a IA poder ser chamada, ou null se está pronta. */
export function missingField(ai: AiConfig): string | null {
  if (!ai.baseUrl.trim()) return "Falta a Base URL";
  if (!ai.apiKey.trim() && (ai.adapter === "gemini" || (ai.adapter === "openai" && needsKey(ai.baseUrl)))) return "Falta a API key";
  return ai.model.trim() ? null : "Falta o modelo";
}

export function listModels(ai: AiConfig): Promise<ModelList> {
  switch (ai.adapter) {
    case "gemini":
      return listGeminiModels(ai.apiKey, ai.baseUrl);
    case "openai":
      return listOpenAiModels(ai.baseUrl, ai.apiKey);
    case "ollama":
      return listOllamaModels(ai.baseUrl);
  }
}

/** Chama a IA com os limites configurados nela. */
export function chatWith(ai: AiConfig, input: Pick<ChatRequest, "system" | "messages" | "signal" | "onText">): Promise<ChatResult> {
  const req: ChatRequest = { ...input, model: ai.model, maxTokens: clampMaxTokens(ai.maxTokens), timeoutMs: ai.timeoutS * 1000 };
  switch (ai.adapter) {
    case "gemini":
      return chatGemini(ai.apiKey, req, ai.baseUrl);
    case "openai":
      return chatOpenAi(ai.baseUrl, ai.apiKey, req);
    case "ollama":
      return chatOllama(ai.baseUrl, req);
  }
}

export function imageWith(ai: AiConfig, { prompt, signal }: { prompt: string; signal: AbortSignal }): Promise<ImageResult> {
  const req = { model: ai.model, prompt, signal, maxTokens: clampMaxTokens(ai.maxTokens), timeoutMs: ai.timeoutS * 1000 };
  switch (ai.adapter) {
    case "gemini":
      return imageGemini(ai.baseUrl, ai.apiKey, req);
    case "openai":
      return imageOpenAi(ai.baseUrl, ai.apiKey, req);
    case "ollama":
      return Promise.reject(new ProviderError("config", "O Ollama não gera imagens por esta API"));
  }
}

const TEST_MAX_TOKENS = 256;

/**
 * Teste de conexão de verdade: uma conversa mínima com o modelo. Lança o erro real do provedor.
 * Em modelo de imagem confere a chave e o ID, para não cobrar uma imagem por teste.
 */
export async function testAi(ai: AiConfig): Promise<{ ms: number; note?: string }> {
  const start = performance.now();
  if (ai.image) {
    if (ai.adapter === "openai") await checkOpenAiKey(ai.baseUrl, ai.apiKey);
    const { models } = await listModels(ai);
    if (!models.includes(ai.model)) throw new ProviderError("config", `A chave funciona, mas o modelo ${ai.model} não está na lista do provedor`);
    return { ms: Math.round(performance.now() - start), note: "chave e modelo conferidos, sem gerar imagem" };
  }
  try {
    await chatWith(
      { ...ai, maxTokens: Math.min(TEST_MAX_TOKENS, clampMaxTokens(ai.maxTokens)) },
      { system: "", messages: [{ role: "user", content: "Responda apenas: ok" }], signal: new AbortController().signal, onText: () => undefined }
    );
  } catch (e) {
    // gastar o teto curto do teste raciocinando ainda prova que o modelo responde
    if (!(e instanceof ProviderError && e.kind === "limite")) throw e;
  }
  return { ms: Math.round(performance.now() - start) };
}
