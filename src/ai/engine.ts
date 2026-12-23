import { kindOf } from "./caps";
import { chatWith, imageWith, speechWith, transcribeWith, videoWith } from "./catalog";
import { speakable } from "./media";
import { executeInstruction, PLAN_INSTRUCTION } from "./skills";
import { VIDEO_SCRIPT_PROMPT, type SlotId } from "./slots";
import { tierOf } from "./tier";
import { ProviderError, type AiConfig, type ChatMessage, type ChatResult, type FailureEvent } from "./types";

export type Phase = "planejar" | "executar" | "responder" | "desenhar" | "filmar" | "transcrever" | "falar";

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
  /** Ausente em mídia. */
  firstTokenMs?: number;
  images?: Blob[];
  video?: Blob;
  audio?: Blob;
  /** O que o usuário precisa saber sobre como a resposta foi feita. */
  note?: string;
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
  slot?: SlotId;
  /** Modelos do slot. */
  queue: AiConfig[];
  /** Modelos de conversa, para os slots de mídia que também escrevem. */
  textQueue?: AiConfig[];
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

type Call<T> = (ai: AiConfig, onText: (text: string) => void) => Promise<T>;

/**
 * Qualquer falha registra o motivo e passa ao próximo modelo na hora: primeiro os da mesma chave,
 * que têm cota própria, e depois a chave seguinte. Só quando não há próximo é que 429 e 5xx são
 * repetidos no mesmo modelo, com espera curta.
 */
async function rotate<T>(o: AnswerOptions, queue: AiConfig[], phase: Phase, events: FailureEvent[], call: Call<T>): Promise<T & { ai: AiConfig }> {
  const { signal, backoffMs = BACKOFF_MS } = o;
  if (!queue.length) throw new AnswerError("Nenhum modelo de conversa ativo para escrever a resposta.", events, false);
  // chave inválida, servidor fora do ar ou cota diária dos gratuitos: os outros modelos teriam a mesma falha
  const dead = new Set<string>();
  const skip = (ai: AiConfig) => dead.has(ai.keyId) || (dead.has(`${ai.keyId} free`) && tierOf(ai) === "free");
  let after: FailureEvent | undefined;
  let attempt = 0;
  for (let i = 0; ; ) {
    const ai = queue[i];
    let started = false;
    o.onProgress({ phase, ai, text: "", after });
    try {
      if (i === 0 && attempt === 0 && o.forced) throw o.forced;
      const result = await call(ai, (text) => {
        started = true;
        o.onProgress({ phase, ai, text });
      });
      return { ...result, ai };
    } catch (e) {
      if (signal.aborted) throw e;
      const err = e instanceof ProviderError ? e : new ProviderError("5xx", e instanceof Error ? e.message : String(e));
      const scope = err.scope ?? (err.kind === "rede" && !started ? "key" : undefined);
      if (scope) dead.add(scope === "key" ? ai.keyId : `${ai.keyId} free`);
      let n = i + 1;
      while (queue[n] && skip(queue[n])) n++;
      const next = queue[n];
      const moveOn = o.autoFallback && next;
      const wait = moveOn || err.scope ? null : retryDelay(err, attempt, backoffMs);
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
        to: moveOn ? (next.keyId === ai.keyId ? next.model : next.name) : null,
        kind: err.kind,
        status: err.status,
        detail: err.message,
        simulated: err.simulated,
        ...(n > i + 1 ? { skipped: n - i - 1 } : {}),
      };
      events.push(after);
      o.onFailure?.(ai, after);
      if (!moveOn) throw new AnswerError(err.message, events, !o.autoFallback && !!next);
      i = n;
      attempt = 0;
    }
  }
}

const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join("\n\n");
const write = (o: AnswerOptions, queue: AiConfig[], phase: Phase, events: FailureEvent[], system = o.system, messages = o.messages) =>
  rotate(o, queue, phase, events, (ai, onText) => chatWith(ai, { system, messages, signal: o.signal, onText }));

/** Responde usando a fila; na dupla passagem, planeja primeiro e executa a partir da IA que planejou. */
async function answerText(o: AnswerOptions, events: FailureEvent[]): Promise<Answer> {
  if (!o.queue.length) throw new AnswerError("Nenhuma IA ativa na fila.", events, false);
  if (!o.twoPass) return { ...(await write(o, o.queue, "responder", events)), events };
  const planned = await write(o, o.queue, "planejar", events, join(o.system, PLAN_INSTRUCTION));
  const queue = o.queue.slice(o.queue.indexOf(planned.ai));
  const done = await write({ ...o, forced: null }, queue, "executar", events, join(o.system, executeInstruction(planned.text)));
  return { ...done, totalMs: planned.totalMs + done.totalMs, plan: planned.text, events };
}

/** Sem modelo de vídeo, ou se todos falharem, entrega o roteiro e o prompt em texto, com aviso. */
async function answerVideo(o: AnswerOptions, events: FailureEvent[]): Promise<Answer> {
  const start = performance.now();
  if (o.queue.length) {
    try {
      const { ai, blob } = await rotate(o, o.queue, "filmar", events, async (ai) => ({ blob: await videoWith(ai, { prompt: o.messages.at(-1)?.content ?? "", signal: o.signal }) }));
      return { ai, video: blob, text: "", totalMs: performance.now() - start, events };
    } catch (e) {
      if (!(e instanceof AnswerError) || !o.autoFallback || !o.textQueue?.length) throw e;
    }
  }
  const script = await write({ ...o, forced: null }, o.textQueue ?? [], "responder", events, join(o.system, VIDEO_SCRIPT_PROMPT));
  return { ...script, totalMs: performance.now() - start, note: `${o.queue.length ? "Os modelos de vídeo falharam" : "Nenhum modelo de vídeo disponível"}: a resposta é um roteiro com prompt otimizado, e não um vídeo.`, events };
}

/** Pedido padrão de um áudio enviado sem texto. */
export const TRANSCRIBE_REQUEST = "Transcreva o áudio anexado.";

/** Transcreve o que foi anexado; com uma pergunta, responde a ela e lê a resposta em voz alta. */
async function answerAudio(o: AnswerOptions, events: FailureEvent[]): Promise<Answer> {
  const start = performance.now();
  const last = o.messages.at(-1)!;
  const media = last.media?.find((m) => /^(audio|video)\//.test(m.type));
  const voices = o.queue.filter((a) => kindOf(a.model) === "tts");
  const listeners = o.queue.filter((a) => kindOf(a.model) !== "tts");
  const textQueue = o.textQueue ?? [];
  let result: Omit<Answer, "events">;

  if (media) {
    if (!listeners.length) throw new AnswerError("Os modelos de Áudio / Voz ativos só geram voz. Adicione um que transcreva, como whisper-large-v3-turbo ou um Gemini Flash.", events, false);
    const onlyText = last.content.startsWith(TRANSCRIBE_REQUEST);
    const spoken = await rotate(o, listeners, "transcrever", events, async (ai, onText): Promise<Omit<Answer, "events" | "ai"> & { raw?: boolean }> => {
      if (kindOf(ai.model) === "stt") return { text: await transcribeWith(ai, { audio: media, signal: o.signal }), totalMs: performance.now() - start, raw: true };
      return chatWith(ai, { system: onlyText ? "Transcreva o áudio fielmente, no idioma original, sem comentar." : o.system, messages: o.messages, signal: o.signal, onText });
    });
    const { raw, ...rest } = spoken;
    if (onlyText || (raw && !textQueue.length)) return { ...rest, events };
    result = rest;
    if (raw) {
      const messages = [...o.messages.slice(0, -1), { role: "user" as const, content: `${last.content}\n\nTranscrição do áudio:\n${rest.text}` }];
      result = await write({ ...o, forced: null }, textQueue, "responder", events, o.system, messages);
    }
  } else {
    result = await write(o, textQueue, "responder", events);
  }

  // a voz é um extra: se falhar, o texto já está pronto
  const done = { ...result, events };
  const total = () => performance.now() - start;
  if (!voices.length) return { ...done, totalMs: total(), note: "Nenhum modelo de voz disponível: resposta só em texto. Adicione um modelo TTS, como gemini-3.8-flash-lite-tts." };
  const { text, cut } = speakable(result.text);
  if (!text) return { ...done, totalMs: total(), note: "A resposta só tem código: não foi lida em voz alta." };
  try {
    const { ai, audio } = await rotate({ ...o, forced: null, onProgress: (p) => o.onProgress({ ...p, text: result.text }) }, voices, "falar", [], async (ai) => ({ audio: await speechWith(ai, { text, signal: o.signal }) }));
    return { ...done, audio, totalMs: total(), note: `Voz: ${ai.name} · ${ai.model}${cut ? " (só o começo do texto)" : ""}` };
  } catch (e) {
    if (!(e instanceof AnswerError)) throw e;
    return { ...done, totalMs: total(), note: `A voz não foi gerada: ${e.message}` };
  }
}

export async function answer(o: AnswerOptions): Promise<Answer> {
  const events: FailureEvent[] = [];
  if (o.slot === "video") return answerVideo(o, events);
  if (o.slot === "audio") return answerAudio(o, events);
  if (o.slot !== "image") return answerText(o, events);
  if (!o.queue.length) throw new AnswerError("Nenhuma IA ativa na fila.", events, false);
  return { ...(await rotate(o, o.queue, "desenhar", events, (ai) => imageWith(ai, { prompt: o.messages.at(-1)?.content ?? "", signal: o.signal }))), events };
}
