import { ProviderError } from "./types";

/** Teto de saída de uma chamada. */
export interface Limits {
  /** null = automático: vai até o máximo do modelo. */
  maxTokens: number | null;
  /** Janela de contexto do Ollama, reduzida quando falta memória. */
  numCtx?: number;
}

const MEMORY = /more system memory|out of memory|insufficient memory|(unable|failed) to allocate|runner process has terminated/i;
const TOKENS = /max_?(completion_|output_|new_)?tokens|maxOutputTokens|max(imum)? (context|output|completion)|completion tokens|output tokens|tokens per minute/i;
const MIN = 16;

const first = (text: string, ...patterns: RegExp[]) => {
  for (const p of patterns) {
    const n = Number(text.match(p)?.[1]);
    if (n > 0) return n;
  }
  return null;
};

/**
 * O provedor recusou o tamanho pedido: devolve o maior que ele aceita, lido da mensagem de erro,
 * ou metade do atual. null = o erro é outro, e a fila segue. 402 e 429 nunca passam por aqui.
 */
export function reduceLimits(e: unknown, current: Limits): { limits: Limits; /** Vale para as próximas mensagens. */ keep: boolean } | null {
  if (!(e instanceof ProviderError)) return null;
  if (e.kind === "5xx" && MEMORY.test(e.message)) {
    const numCtx = current.numCtx ? current.numCtx / 2 : 4096;
    return numCtx < 1024 ? null : { limits: { maxTokens: Math.min(current.maxTokens ?? numCtx, numCtx), numCtx }, keep: true };
  }
  if (![400, 413, 422].includes(e.status ?? 0) || !TOKENS.test(e.message) || /unsupported parameter/i.test(e.message)) return null;

  const text = e.message.replace(/(\d),(?=\d{3}\b)/g, "$1");
  const sent = current.maxTokens;
  const valid = (n: number | null) => n !== null && n >= MIN && (sent === null || n < sent);

  // o teto depende do tamanho desta conversa: não serve para a próxima
  const window = first(text, /maximum context length (?:is|of) (\d+)/i, /limit:? (\d+), requested/i);
  if (window) {
    const requested = first(text, /requested:?(?: about)? (\d+)/i);
    const input = first(text, /\((\d+) (?:of text input|in the messages)/i, /(\d+) (?:input|prompt) tokens/i) ?? (requested && sent ? requested - sent : null);
    if (input === null) return null;
    const room = window - input;
    return valid(room) ? { limits: { ...current, maxTokens: room }, keep: false } : null;
  }

  const exclusive = first(text, /to (\d+) \(exclusive\)/i);
  const max = exclusive ? exclusive - 1 : first(text, /less than or equal to `?(\d+)/i, /at most (\d+)/i, /> (\d+)/, /(\d+),? which is the maximum/i, /max(?:imum)?[^\d]{0,60}? (?:is|of|to|:) `?(\d+)/i);
  const next = valid(max) ? max! : Math.floor((sent ?? 16384) / 2);
  return next < 256 && next !== max ? null : { limits: { ...current, maxTokens: next }, keep: true };
}

const TRIES = 5;
/** Tetos descobertos nesta sessão, por servidor e modelo. */
const known = new Map<string, Limits>();

/** Faz a chamada e, se o tamanho for recusado, repete no mesmo modelo com o máximo aceito. */
export async function withLimits<T>(id: string, asked: number | null, call: (l: Limits) => Promise<T>): Promise<T> {
  const learned = known.get(id);
  let limits: Limits = learned ? { ...learned, maxTokens: Math.min(learned.maxTokens ?? Infinity, asked ?? Infinity) } : { maxTokens: asked };
  if (limits.maxTokens === Infinity) limits.maxTokens = null;
  for (let i = 1; ; i++) {
    try {
      return await call(limits);
    } catch (e) {
      const reduced = i < TRIES ? reduceLimits(e, limits) : null;
      if (!reduced) throw e;
      limits = reduced.limits;
      if (reduced.keep) known.set(id, limits);
    }
  }
}
