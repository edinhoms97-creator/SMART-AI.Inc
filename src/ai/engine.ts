import type { Settings } from "../state/settings";
import { chatGemini } from "./gemini";
import { chatOllama } from "./ollama";
import { chatOpenAi, needsKey } from "./openai";
import { executeInstruction, PLAN_INSTRUCTION } from "./skills";
import { ProviderError, type ChatMessage, type ChatRequest, type ChatResult, type FailureEvent, type Target } from "./types";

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

/** Fila completa, na ordem configurada pelo usuário. */
export function buildTargets(s: Settings): Target[] {
  const make = (provider: Target["provider"], model: string): Target => ({
    key: `${provider}/${model}`,
    provider,
    model,
    label: `${prettyModel(model)} (${provider === "ollama" ? "Local" : "API"})`,
  });
  const byProvider: Record<Target["provider"], string[]> = {
    ollama: s.ollama.baseUrl ? s.ollama.nodes.filter((n) => n.enabled).map((n) => n.tag) : [],
    gemini: s.gemini.apiKey ? s.gemini.models : [],
    openai: s.openai.baseUrl && (s.openai.apiKey || !needsKey(s.openai.baseUrl)) ? s.openai.models : [],
  };
  return s.order.flatMap((p) => byProvider[p].filter(Boolean).map((m) => make(p, m)));
}

/** Rotatividade: quem falhou há pouco vai para o fim da fila até o descanso acabar. */
export function rotate(targets: Target[], cooldowns: Record<string, number>, now = Date.now()) {
  const resting = (t: Target) => (cooldowns[t.key] ?? 0) > now;
  return [...targets.filter((t) => !resting(t)), ...targets.filter(resting)];
}

export const cooldownMs = (e: ProviderError) => (e.kind === "429" ? Math.min(e.retryAfterMs ?? 60_000, 600_000) : 30_000);

export function chatWith(t: Target, s: Settings, req: ChatRequest): Promise<ChatResult> {
  switch (t.provider) {
    case "ollama":
      return chatOllama(s.ollama.baseUrl, req);
    case "gemini":
      return chatGemini(s.gemini.apiKey, req);
    case "openai":
      return chatOpenAi(s.openai.baseUrl, s.openai.apiKey, req);
  }
}

export type Phase = "planejar" | "executar" | "responder";

export interface Progress {
  phase: Phase;
  target: Target;
  text: string;
  /** Falha que trouxe a requisição até este alvo. */
  after?: FailureEvent;
}

export interface Answer extends ChatResult {
  target: Target;
  plan?: string;
  events: FailureEvent[];
}

/** Nenhum alvo respondeu. */
export class AnswerError extends Error {
  readonly events: FailureEvent[];
  /** Havia outro alvo disponível, mas o Auto-Fallback está desligado. */
  readonly fallbackDisabled: boolean;
  constructor(message: string, events: FailureEvent[], fallbackDisabled: boolean) {
    super(message);
    this.events = events;
    this.fallbackDisabled = fallbackDisabled;
  }
}

export interface AnswerOptions {
  settings: Settings;
  targets: Target[];
  system: string;
  messages: ChatMessage[];
  signal: AbortSignal;
  forced?: ProviderError | null;
  onProgress: (p: Progress) => void;
  onFailure?: (t: Target, e: ProviderError, event: FailureEvent) => void;
  chat?: typeof chatWith;
}

async function runQueue(o: AnswerOptions, phase: Phase, events: FailureEvent[]): Promise<ChatResult & { target: Target }> {
  const { targets, settings, signal, chat = chatWith } = o;
  let after: FailureEvent | undefined;
  for (let i = 0; ; i++) {
    const target = targets[i];
    o.onProgress({ phase, target, text: "", after });
    try {
      if (i === 0 && o.forced) throw o.forced;
      const result = await chat(target, settings, {
        model: target.model,
        system: o.system,
        messages: o.messages,
        signal,
        timeoutMs: settings.timeoutS * 1000,
        onText: (text) => o.onProgress({ phase, target, text }),
      });
      return { ...result, target };
    } catch (e) {
      if (signal.aborted) throw e;
      const err = e instanceof ProviderError ? e : new ProviderError("5xx", e instanceof Error ? e.message : String(e));
      const next = targets[i + 1];
      const moveOn = err.retryable && settings.autoFallback && next;
      after = { at: Date.now(), from: target.model, to: moveOn ? next.model : null, kind: err.kind, detail: err.message, simulated: err.simulated };
      events.push(after);
      o.onFailure?.(target, err, after);
      if (!moveOn) throw new AnswerError(err.message, events, err.retryable && !settings.autoFallback && !!next);
    }
  }
}

/** Responde usando a fila; na dupla passagem, planeja primeiro e executa com o mesmo modelo que planejou. */
export async function answer(o: AnswerOptions): Promise<Answer> {
  const events: FailureEvent[] = [];
  if (!o.targets.length) throw new AnswerError("Nenhum provedor configurado. Adicione o Ollama, o Gemini ou um provedor compatível com OpenAI.", events, false);
  if (!o.settings.twoPass) return { ...(await runQueue(o, "responder", events)), events };

  const join = (extra: string) => [o.system, extra].filter(Boolean).join("\n\n");
  const planned = await runQueue({ ...o, system: join(PLAN_INSTRUCTION) }, "planejar", events);
  const targets = o.targets.slice(o.targets.findIndex((t) => t.key === planned.target.key));
  const done = await runQueue({ ...o, forced: null, targets, system: join(executeInstruction(planned.text)) }, "executar", events);
  return { ...done, totalMs: planned.totalMs + done.totalMs, plan: planned.text, events };
}
