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
  /** Posição do modelo na fila, a partir de 1. */
  option: number;
  /** Sobrecarga (503): aguardando para a única repetição no mesmo modelo. */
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
  /** Informação técnica, fora da resposta. */
  detail?: string;
  ai: AiConfig;
  /** Posição na fila de quem respondeu, a partir de 1. */
  option: number;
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
  /** Ordem das tentativas, com o modelo fixado primeiro. */
  arrange?: (slot: SlotId, queue: AiConfig[]) => AiConfig[];
  /** Posição de um modelo na fila configurada. */
  optionOf?: (slot: SlotId, ai: AiConfig) => number;
  /** Quem respondeu, entre os candidatos da fila. */
  onWinner?: (slot: SlotId, queue: AiConfig[], ai: AiConfig) => void;
  /** Todos os candidatos falharam: não há mais quem manter ativo. */
  onExhausted?: (slot: SlotId, queue: AiConfig[]) => void;
  /** Espera antes da única repetição em sobrecarga (503); por padrão, 400 a 800 ms. */
  retryMs?: number;
}

const RETRY_MIN_MS = 400;
const RETRY_MAX_MS = 800;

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

/** Sobrecarga passageira. Se o provedor pede uma espera maior, repetir logo não adianta. */
const worthRetry = (e: ProviderError) =>
  !e.simulated && !e.scope && (e.status === 503 || e.status === 529 || (e.kind === "5xx" && /overloaded/i.test(e.message))) && (e.retryAfterMs ?? 0) <= RETRY_MAX_MS;

type Call<T> = (ai: AiConfig, onText: (text: string) => void) => Promise<T>;

/**
 * Percorre a fila uma vez. Qualquer falha registra o motivo e passa ao próximo modelo na hora:
 * os da mesma chave, que têm cota própria, as outras chaves do provedor e depois os demais.
 * Só a sobrecarga (503) é repetida no mesmo modelo, uma vez e com espera curta.
 */
async function rotate<T>(o: AnswerOptions, slot: SlotId, queue: AiConfig[], phase: Phase, events: FailureEvent[], call: Call<T>, route = o.arrange?.(slot, queue) ?? queue): Promise<T & { ai: AiConfig; option: number }> {
  const { signal, retryMs = RETRY_MIN_MS + Math.random() * (RETRY_MAX_MS - RETRY_MIN_MS) } = o;
  if (!route.length) throw new AnswerError("Nenhum modelo de conversa ativo para escrever a resposta.", events, false);
  const optionOf = (ai: AiConfig) => o.optionOf?.(slot, ai) || queue.indexOf(ai) + 1;
  // chave inválida, servidor fora do ar ou cota diária dos gratuitos: os outros modelos teriam a mesma falha
  const dead = new Set<string>();
  const skip = (ai: AiConfig) => dead.has(ai.keyId) || (dead.has(`${ai.keyId} free`) && tierOf(ai) === "free");
  let after: FailureEvent | undefined;
  let retried = false;
  for (let i = 0; ; ) {
    const ai = route[i];
    const option = optionOf(ai);
    let started = false;
    signal.throwIfAborted();
    o.onProgress({ phase, ai, option, text: "", after });
    try {
      if (i === 0 && !retried && o.forced) throw o.forced;
      const result = await call(ai, (text) => {
        started = true;
        o.onProgress({ phase, ai, option, text });
      });
      o.onWinner?.(slot, queue, ai);
      return { ...result, ai, option };
    } catch (e) {
      if (signal.aborted) throw e;
      const err = e instanceof ProviderError ? e : new ProviderError("5xx", e instanceof Error ? e.message : String(e));
      if (!retried && !started && worthRetry(err)) {
        retried = true;
        o.onProgress({ phase, ai, option, text: "", after, retryInMs: retryMs });
        await sleep(retryMs, signal);
        continue;
      }
      const scope = err.scope ?? (err.kind === "rede" && !started ? "key" : undefined);
      if (scope) dead.add(scope === "key" ? ai.keyId : `${ai.keyId} free`);
      let n = i + 1;
      while (route[n] && skip(route[n])) n++;
      const next = route[n];
      const moveOn = o.autoFallback && next;
      after = {
        at: Date.now(),
        name: ai.name,
        from: ai.model,
        option,
        to: moveOn ? (next.keyId === ai.keyId ? next.model : next.name) : null,
        kind: err.kind,
        status: err.status,
        detail: err.message,
        simulated: err.simulated,
        ...(retried ? { tries: 2 } : {}),
        ...(n > i + 1 ? { skipped: n - i - 1 } : {}),
      };
      events.push(after);
      o.onFailure?.(ai, after);
      if (!next) o.onExhausted?.(slot, queue);
      if (!moveOn) throw new AnswerError(err.message, events, !o.autoFallback && !!next);
      i = n;
      retried = false;
    }
  }
}

const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join("\n\n");
/** Nos slots de mídia, quem escreve é a fila do Chat. */
const writerSlot = (o: AnswerOptions): SlotId => (!o.slot || o.slot === "video" || o.slot === "audio" ? "chat" : o.slot);
const write = (o: AnswerOptions, queue: AiConfig[], phase: Phase, events: FailureEvent[], system = o.system, messages = o.messages, route?: AiConfig[]) =>
  rotate(o, writerSlot(o), queue, phase, events, (ai, onText) => chatWith(ai, { system, messages, signal: o.signal, onText }), route);

/** Responde usando a fila; na dupla passagem, planeja primeiro e executa a partir da IA que planejou. */
async function answerText(o: AnswerOptions, events: FailureEvent[]): Promise<Answer> {
  if (!o.queue.length) throw new AnswerError("Nenhuma IA ativa na fila.", events, false);
  if (!o.twoPass) return { ...(await write(o, o.queue, "responder", events)), events };
  const planned = await write(o, o.queue, "planejar", events, join(o.system, PLAN_INSTRUCTION));
  // quem falhou no plano não é chamado de novo na mesma resposta
  const route = o.arrange?.(writerSlot(o), o.queue) ?? o.queue;
  const done = await write({ ...o, forced: null }, o.queue, "executar", events, join(o.system, executeInstruction(planned.text)), o.messages, route.slice(route.indexOf(planned.ai)));
  return { ...done, totalMs: planned.totalMs + done.totalMs, plan: planned.text, events };
}

/** Sem modelo de vídeo, ou se todos falharem, entrega o roteiro e o prompt em texto, com aviso. */
async function answerVideo(o: AnswerOptions, events: FailureEvent[]): Promise<Answer> {
  const start = performance.now();
  if (o.queue.length) {
    try {
      const { ai, option, blob } = await rotate(o, "video", o.queue, "filmar", events, async (ai) => ({ blob: await videoWith(ai, { prompt: o.messages.at(-1)?.content ?? "", signal: o.signal }) }));
      return { ai, option, video: blob, text: "", totalMs: performance.now() - start, events };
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
    const spoken = await rotate(o, "audio", listeners, "transcrever", events, async (ai, onText): Promise<Omit<Answer, "events" | "ai" | "option"> & { raw?: boolean }> => {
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
    const { ai, audio } = await rotate({ ...o, forced: null, onProgress: (p) => o.onProgress({ ...p, text: result.text }) }, "audio", voices, "falar", [], async (ai) => ({ audio: await speechWith(ai, { text, signal: o.signal }) }));
    return { ...done, audio, totalMs: total(), detail: `Voz: ${ai.name} / ${ai.model}`, ...(cut ? { note: "A voz lê só o começo do texto." } : {}) };
  } catch (e) {
    if (!(e instanceof AnswerError)) throw e;
    return { ...done, totalMs: total(), note: "A voz não foi gerada.", detail: `Voz: ${e.message}` };
  }
}

export async function answer(o: AnswerOptions): Promise<Answer> {
  const events: FailureEvent[] = [];
  if (o.slot === "video") return answerVideo(o, events);
  if (o.slot === "audio") return answerAudio(o, events);
  if (o.slot !== "image") return answerText(o, events);
  if (!o.queue.length) throw new AnswerError("Nenhuma IA ativa na fila.", events, false);
  return { ...(await rotate(o, "image", o.queue, "desenhar", events, (ai) => imageWith(ai, { prompt: o.messages.at(-1)?.content ?? "", signal: o.signal }))), events };
}
