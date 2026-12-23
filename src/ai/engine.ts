import { chatWith, missingField } from "./catalog";
import { executeInstruction, PLAN_INSTRUCTION } from "./skills";
import { ProviderError, type AiConfig, type ChatMessage, type ChatResult, type FailureEvent } from "./types";

/** Quem será chamado, na ordem do usuário: IAs ativas e com a configuração completa. */
export const buildQueue = (ais: AiConfig[]) => ais.filter((a) => a.enabled && !missingField(a));

export type Phase = "planejar" | "executar" | "responder";

export interface Progress {
  phase: Phase;
  ai: AiConfig;
  text: string;
  /** Falha que trouxe a requisição até esta IA. */
  after?: FailureEvent;
  /** Aguardando para repetir na mesma IA, por não haver outra na fila. */
  retryInMs?: number;
}

export interface Answer extends ChatResult {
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
async function runQueue(o: AnswerOptions, phase: Phase, events: FailureEvent[]): Promise<ChatResult & { ai: AiConfig }> {
  const { queue, signal, backoffMs = BACKOFF_MS } = o;
  let after: FailureEvent | undefined;
  let attempt = 0;
  for (let i = 0; ; ) {
    const ai = queue[i];
    o.onProgress({ phase, ai, text: "", after });
    try {
      if (i === 0 && attempt === 0 && o.forced) throw o.forced;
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
  if (!o.queue.length) throw new AnswerError("Nenhuma IA ativa. Abra as Configurações, ligue uma IA da fila e informe a API key e o modelo.", events, false);
  if (!o.twoPass) return { ...(await runQueue(o, "responder", events)), events };

  const join = (extra: string) => [o.system, extra].filter(Boolean).join("\n\n");
  const planned = await runQueue({ ...o, system: join(PLAN_INSTRUCTION) }, "planejar", events);
  const queue = o.queue.slice(o.queue.indexOf(planned.ai));
  const done = await runQueue({ ...o, forced: null, queue, system: join(executeInstruction(planned.text)) }, "executar", events);
  return { ...done, totalMs: planned.totalMs + done.totalMs, plan: planned.text, events };
}
