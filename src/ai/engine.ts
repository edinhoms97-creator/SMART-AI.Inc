import { chatWith, imageWith, missingField } from "./catalog";
import { executeInstruction, PLAN_INSTRUCTION } from "./skills";
import { tierBlock } from "./tier";
import { ProviderError, type AiConfig, type ChatMessage, type ChatResult, type FailureEvent } from "./types";

export interface QueueOptions {
  freeOnly: boolean;
  /** true = só IAs que geram imagem; false = só as de texto. */
  image?: boolean;
}

/** Quem será chamado, na ordem do usuário: IAs ativas, completas, do tipo pedido e permitidas pelo tier. */
export const buildQueue = (ais: AiConfig[], { freeOnly, image = false }: QueueOptions) =>
  ais.filter((a) => a.enabled && !missingField(a) && a.image === image && !tierBlock(a, freeOnly));

/** Explica uma fila vazia, com o que o usuário precisa mudar. */
export function explainEmpty(ais: AiConfig[], { freeOnly, image = false }: QueueOptions) {
  const enabled = ais.filter((a) => a.enabled);
  if (!enabled.length) return "Nenhuma IA ativa. Abra as Configurações, ligue uma IA da fila e informe a API key e o modelo.";
  const names = (l: AiConfig[]) => l.map((a) => a.name).join(", ");
  const right = enabled.filter((a) => a.image === image);
  if (!right.length)
    return image
      ? `Nenhuma IA ativa gera imagens (só texto: ${names(enabled)}). Adicione um modelo de imagem nas Configurações.`
      : `As IAs ativas só geram imagens (${names(enabled)}). Adicione um modelo de texto nas Configurações.`;
  const incomplete = right.filter(missingField);
  const blocked = right.filter((a) => !missingField(a) && tierBlock(a, freeOnly));
  return [
    `Nenhuma IA de ${image ? "imagem" : "texto"} disponível.`,
    blocked.length && (freeOnly ? `“Apenas modelos Free” está ligado e bloqueou: ${names(blocked)}.` : `O uso pago não foi permitido em: ${names(blocked)}. Libere nas Configurações se quiser usar.`),
    incomplete.length && `Falta completar: ${names(incomplete)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export type Phase = "planejar" | "executar" | "responder" | "desenhar";

export interface Progress {
  phase: Phase;
  ai: AiConfig;
  text: string;
  /** Falha que trouxe a requisição até esta IA. */
  after?: FailureEvent;
  /** Aguardando para repetir na mesma IA, por não haver outra na fila. */
  retryInMs?: number;
}

export interface Answer extends Omit<ChatResult, "firstTokenMs"> {
  /** Ausente em imagens. */
  firstTokenMs?: number;
  images?: Blob[];
  ai: AiConfig;
  plan?: string;
  events: FailureEvent[];
}

/** Nenhuma IA respondeu. */
export class AnswerError extends Error {
  readonly events: FailureEvent[];
  /** Havia outra IA disponível, mas o Auto-Fallback está desligado. */
  readonly fallbackDisabled: boolean;
  constructor(message: string, events: FailureEvent[], fallbackDisabled: boolean) {
    super(message);
    this.events = events;
    this.fallbackDisabled = fallbackDisabled;
  }
}

export interface AnswerOptions {
  queue: AiConfig[];
  autoFallback: boolean;
  twoPass: boolean;
  /** Gera uma imagem a partir da última mensagem. */
  image?: boolean;
  system: string;
  messages: ChatMessage[];
  signal: AbortSignal;
  forced?: ProviderError | null;
  onProgress: (p: Progress) => void;
  onFailure?: (ai: AiConfig, event: FailureEvent) => void;
  /** Esperas antes de repetir a última IA da fila em 429 e 5xx. */
  backoffMs?: number[];
}

const BACKOFF_MS = [1000, 3000];
const MAX_RETRY_WAIT_MS = 8000;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(id);
      reject(signal.reason);
    };
    const id = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });

/** Quanto esperar para repetir, ou null se não vale a pena (erro definitivo ou espera longa). */
function retryDelay(e: ProviderError, attempt: number, backoff: number[]) {
  if ((e.kind !== "429" && e.kind !== "5xx") || attempt >= backoff.length) return null;
  const wait = Math.max(backoff[attempt], e.retryAfterMs ?? 0);
  return wait <= MAX_RETRY_WAIT_MS ? wait : null;
}

/**
 * Qualquer falha registra o motivo e passa à próxima da fila na hora. Só quando não há próxima
 * é que 429 e 5xx são repetidos na mesma IA, com espera curta.
 */
async function runQueue(o: AnswerOptions, phase: Phase, events: FailureEvent[]): Promise<Omit<Answer, "events">> {
  const { queue, signal, backoffMs = BACKOFF_MS } = o;
  let after: FailureEvent | undefined;
  let attempt = 0;
  for (let i = 0; ; ) {
    const ai = queue[i];
    o.onProgress({ phase, ai, text: "", after });
    try {
      if (i === 0 && attempt === 0 && o.forced) throw o.forced;
      if (o.image) return { ...(await imageWith(ai, { prompt: o.messages.at(-1)?.content ?? "", signal })), ai };
      const result = await chatWith(ai, { system: o.system, messages: o.messages, signal, onText: (text) => o.onProgress({ phase, ai, text }) });
      return { ...result, ai };
    } catch (e) {
      if (signal.aborted) throw e;
      const err = e instanceof ProviderError ? e : new ProviderError("5xx", e instanceof Error ? e.message : String(e));
      const next = queue[i + 1];
      const moveOn = o.autoFallback && next;
      const wait = moveOn ? null : retryDelay(err, attempt, backoffMs);
      if (wait !== null) {
        attempt++;
        o.onProgress({ phase, ai, text: "", after, retryInMs: wait });
        await sleep(wait, signal);
        continue;
      }
      after = {
        at: Date.now(),
        name: ai.name,
        from: ai.model,
        to: moveOn ? next.name : null,
        kind: err.kind,
        status: err.status,
        detail: err.message,
        simulated: err.simulated,
      };
      events.push(after);
      o.onFailure?.(ai, after);
      if (!moveOn) throw new AnswerError(err.message, events, !o.autoFallback && !!next);
      i++;
      attempt = 0;
    }
  }
}

/** Responde usando a fila; na dupla passagem, planeja primeiro e executa a partir da IA que planejou. */
export async function answer(o: AnswerOptions): Promise<Answer> {
  const events: FailureEvent[] = [];
  if (!o.queue.length) throw new AnswerError("Nenhuma IA ativa na fila.", events, false);
  if (o.image) return { ...(await runQueue(o, "desenhar", events)), events };
  if (!o.twoPass) return { ...(await runQueue(o, "responder", events)), events };

  const join = (extra: string) => [o.system, extra].filter(Boolean).join("\n\n");
  const planned = await runQueue({ ...o, system: join(PLAN_INSTRUCTION) }, "planejar", events);
  const queue = o.queue.slice(o.queue.indexOf(planned.ai));
  const done = await runQueue({ ...o, forced: null, queue, system: join(executeInstruction(planned.text)) }, "executar", events);
  return { ...done, totalMs: planned.totalMs + done.totalMs, plan: planned.text, events };
}
