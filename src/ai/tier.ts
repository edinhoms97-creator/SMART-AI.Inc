import { isPrivateUrl } from "./http";
import { hostIs, isOpenRouter, OPENROUTER_FREE } from "./openai";
import type { AiConfig, Tier } from "./types";

type Billable = Pick<AiConfig, "adapter" | "baseUrl" | "model" | "billing">;

/**
 * Gemini com tier gratuito na tabela de preços oficial (dez/2026). Pro, Carbon, Neon e todos os
 * modelos de imagem e vídeo ficam de fora, e um modelo desconhecido é tratado como pago.
 */
const GEMINI_FREE = /^(gemini-(helium|4-hydrogen|\d+(\.\d+)?-flash(-lite)?|flash(-lite)?-latest|3-flash-preview|3\.8-flash(-lite)?-tts|3\.1-flash-tts-preview|2\.5-flash-preview-tts|3\.5-transcribe|transcribe-1)|gemma-.+)$/;

export interface TierInfo {
  tier: Tier;
  /** true = o próprio modelo define; false = depende da chave, e o usuário escolhe. */
  fixed: boolean;
  reason: string;
}

/** Classifica pelo que se sabe do provedor. Na dúvida, pago. */
export function tierInfo(ai: Billable): TierInfo {
  if (ai.adapter === "ollama") return { tier: "free", fixed: true, reason: "Roda no seu computador, sem cobrança por uso." };
  if (ai.adapter === "gemini") {
    if (!GEMINI_FREE.test(ai.model.trim())) return { tier: "paid", fixed: true, reason: "Este modelo não tem tier gratuito na API do Gemini." };
    return { tier: ai.billing ?? "free", fixed: false, reason: "Gratuito só se o projeto da chave estiver sem faturamento no Google. Com faturamento ativo, marque Pago." };
  }
  if (isOpenRouter(ai.baseUrl)) {
    // preço 0 na lista não basta: modelos de imagem têm prompt 0 e cobram pela imagem
    const free = ai.model.trim() === OPENROUTER_FREE || ai.model.trim().endsWith(":free");
    return { tier: free ? "free" : "paid", fixed: true, reason: free ? "Modelo gratuito do OpenRouter." : "No OpenRouter, só openrouter/free e os modelos terminados em “:free” são gratuitos." };
  }
  if (hostIs(ai.baseUrl, "openai.com") || hostIs(ai.baseUrl, "arena.ai")) return { tier: "paid", fixed: true, reason: "Este provedor cobra por uso." };
  if (hostIs(ai.baseUrl, "groq.com")) return { tier: ai.billing ?? "free", fixed: false, reason: "Gratuito só se a chave for de uma conta no plano Free do Groq. Em plano pago, marque Pago." };
  if (isPrivateUrl(ai.baseUrl)) return { tier: ai.billing ?? "free", fixed: false, reason: "Servidor local ou na sua rede." };
  return { tier: ai.billing ?? "paid", fixed: false, reason: "Não dá para saber se este provedor cobra. Marque Free se a sua chave não gera cobrança." };
}

export const tierOf = (ai: Billable) => tierInfo(ai).tier;

/** Por que esta IA não pode ser chamada agora, ou null se pode. Vale para mensagens e testes. */
export function tierBlock(ai: AiConfig, freeOnly: boolean): string | null {
  if (tierOf(ai) === "free") return null;
  if (freeOnly) return "Bloqueada: apenas modelos Free";
  return ai.allowPaid ? null : "Uso pago não permitido";
}
