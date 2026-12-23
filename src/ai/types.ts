export type AdapterId = "gemini" | "openai" | "ollama";

export type Tier = "free" | "paid";

/** O que um modelo faz. Cada capacidade tem um slot de mesmo nome. */
export type Capability = "chat" | "image" | "video" | "code" | "vision" | "audio";

/** Um modelo dentro de uma chave. */
export interface ModelConfig {
  id: string;
  model: string;
  enabled: boolean;
  /** Liberação explícita do usuário: sem ela, um modelo pago nunca é chamado. */
  allowPaid: boolean;
  caps: Capability[];
}

/** Uma API key (ou servidor) com seus modelos, na ordem de rotação. */
export interface Provider {
  id: string;
  name: string;
  adapter: AdapterId;
  baseUrl: string;
  apiKey: string;
  /** Tempo máximo sem receber dados, em segundos. */
  timeoutS: number;
  enabled: boolean;
  /** Perfil da conta, quando a cobrança depende dela. */
  billing?: Tier;
  models: ModelConfig[];
}

/** O que o roteador chama: um modelo com os dados da sua chave. */
export interface AiConfig {
  /** Id do modelo. */
  id: string;
  /** Modelos da mesma chave têm o mesmo keyId. */
  keyId: string;
  /** Nome de exibição da chave. */
  name: string;
  adapter: AdapterId;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Teto de tokens de cada resposta; null = o máximo do modelo. */
  maxTokens: number | null;
  /** Tempo máximo sem receber dados, em segundos. */
  timeoutS: number;
  enabled: boolean;
  /** Perfil da chave, para provedores em que a cobrança depende da conta. */
  billing?: Tier;
  /** Liberação explícita do usuário: sem ela, um modelo pago nunca é chamado. */
  allowPaid: boolean;
  caps: Capability[];
}

/** Imagem, áudio ou vídeo anexado, em base64. */
export interface Media {
  type: string;
  data: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  media?: Media[];
}

export interface ChatRequest {
  model: string;
  system: string;
  messages: ChatMessage[];
  signal: AbortSignal;
  /** Tempo máximo sem receber dados: vale para o primeiro token e entre trechos. */
  timeoutMs: number;
  /** Teto de tokens da resposta; null = o máximo do modelo. */
  maxTokens: number | null;
  /** Só no Ollama: janela de contexto reduzida por falta de memória. */
  numCtx?: number;
  /** Recebe o texto acumulado a cada trecho. */
  onText: (text: string) => void;
}

export interface ImageRequest {
  model: string;
  prompt: string;
  signal: AbortSignal;
  timeoutMs: number;
  maxTokens: number | null;
}

export interface ImageResult {
  images: Blob[];
  /** Comentário do modelo, se houver. */
  text: string;
  totalMs: number;
}

export interface ChatResult {
  text: string;
  firstTokenMs: number;
  totalMs: number;
  tokensPerSecond?: number;
  /** A resposta parou no teto de tokens. */
  truncated?: boolean;
  /** Teto usado na chamada; ausente quando foi o máximo do modelo. */
  limit?: number;
}

/** limite = o modelo gastou o teto de tokens sem escrever a resposta. */
export type FailureKind = "402" | "429" | "5xx" | "timeout" | "rede" | "limite" | "config";

interface ErrorDetails {
  /** Código HTTP real, quando houve resposta. */
  status?: number;
  retryAfterMs?: number;
  simulated?: boolean;
  /** A falha atinge também os outros modelos da mesma chave: todos, ou só os gratuitos. */
  scope?: "key" | "free";
}

export class ProviderError extends Error {
  readonly kind: FailureKind;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly simulated: boolean;
  readonly scope?: "key" | "free";
  constructor(kind: FailureKind, message: string, d: ErrorDetails = {}) {
    super(message);
    this.kind = kind;
    this.status = d.status;
    this.retryAfterMs = d.retryAfterMs;
    this.simulated = d.simulated ?? false;
    this.scope = d.scope;
  }
}

const MEDIA_NAME: Record<string, string> = { image: "esta imagem", audio: "áudio", video: "vídeo" };
/** A fila segue para a próxima IA, com este motivo no log. */
export const mediaRefused = (m: Media) => new ProviderError("config", `Esta IA não recebe ${MEDIA_NAME[m.type.split("/")[0]] ?? "este anexo"} (${m.type})`);

/** Uma tentativa que falhou. */
export interface FailureEvent {
  at: number;
  /** Nome de exibição da IA; ausente em registros de versões antigas. */
  name?: string;
  /** Modelo que falhou. */
  from: string;
  /** Posição do modelo na fila, a partir de 1. */
  option?: number;
  /** Chamadas feitas a ele, quando houve repetição. */
  tries?: number;
  /** Quantos modelos da mesma chave foram pulados, por terem o mesmo problema. */
  skipped?: number;
  /** Quem assumiu, ou null se ninguém: o modelo, se for da mesma chave, ou o nome da outra chave. */
  to: string | null;
  kind: FailureKind;
  status?: number;
  /** Mensagem real do provedor. */
  detail: string;
  simulated: boolean;
}
