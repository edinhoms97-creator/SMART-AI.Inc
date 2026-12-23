export type ProviderId = "ollama" | "gemini" | "openai";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  model: string;
  system: string;
  messages: ChatMessage[];
  signal: AbortSignal;
  /** Tempo máximo sem receber dados: vale para o primeiro token e entre trechos. */
  timeoutMs: number;
  /** Recebe o texto acumulado a cada trecho. */
  onText: (text: string) => void;
}

export interface ChatResult {
  text: string;
  firstTokenMs: number;
  totalMs: number;
  tokensPerSecond?: number;
}

/** Um modelo específico em um provedor: a unidade da fila de fallback. */
export interface Target {
  key: string;
  provider: ProviderId;
  model: string;
  label: string;
}

export type FailureKind = "429" | "5xx" | "timeout" | "rede" | "config";

export class ProviderError extends Error {
  readonly kind: FailureKind;
  readonly retryAfterMs?: number;
  readonly simulated: boolean;
  constructor(kind: FailureKind, message: string, opts: { retryAfterMs?: number; simulated?: boolean } = {}) {
    super(message);
    this.kind = kind;
    this.retryAfterMs = opts.retryAfterMs;
    this.simulated = opts.simulated ?? false;
  }
  /** Erros de configuração (chave inválida, modelo inexistente) precisam ser corrigidos, não contornados. */
  get retryable() {
    return this.kind !== "config";
  }
}

export interface FailureEvent {
  at: number;
  from: string;
  to: string | null;
  kind: FailureKind;
  detail: string;
  simulated: boolean;
}
