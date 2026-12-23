export type AdapterId = "gemini" | "openai" | "ollama";

export type Tier = "free" | "paid";

/** Uma IA da fila: um modelo em um provedor, com seus próprios limites. */
export interface AiConfig {
  id: string;
  /** Nome de exibição. */
  name: string;
  adapter: AdapterId;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Teto de tokens de cada resposta. */
  maxTokens: number;
  /** Tempo máximo sem receber dados, em segundos. */
  timeoutS: number;
  enabled: boolean;
  /** Perfil da chave, para provedores em que a cobrança depende da conta. */
  billing?: Tier;
  /** Liberação explícita do usuário: sem ela, um modelo pago nunca é chamado. */
  allowPaid: boolean;
  /** Gera imagens em vez de texto. */
  image: boolean;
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
  /** Teto de tokens da resposta, enviado em toda chamada. */
  maxTokens: number;
  /** Recebe o texto acumulado a cada trecho. */
  onText: (text: string) => void;
}

export interface ImageRequest {
  model: string;
  prompt: string;
  signal: AbortSignal;
  timeoutMs: number;
  maxTokens: number;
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
}

/** limite = o modelo gastou o teto de tokens sem escrever a resposta. */
export type FailureKind = "402" | "429" | "5xx" | "timeout" | "rede" | "limite" | "config";

interface ErrorDetails {
  /** Código HTTP real, quando houve resposta. */
  status?: number;
  retryAfterMs?: number;
  simulated?: boolean;
}

export class ProviderError extends Error {
  readonly kind: FailureKind;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly simulated: boolean;
  constructor(kind: FailureKind, message: string, d: ErrorDetails = {}) {
    super(message);
    this.kind = kind;
    this.status = d.status;
    this.retryAfterMs = d.retryAfterMs;
    this.simulated = d.simulated ?? false;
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
  /** Quem assumiu, ou null se ninguém. */
  to: string | null;
  kind: FailureKind;
  status?: number;
  /** Mensagem real do provedor. */
  detail: string;
  simulated: boolean;
}
