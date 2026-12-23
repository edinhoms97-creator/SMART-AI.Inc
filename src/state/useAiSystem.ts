import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flattenProviders, missingField, testAi } from "../ai/catalog";
import { forcedFailure } from "../ai/debug";
import { tierBlock } from "../ai/tier";
import { answer, AnswerError, type Answer, type Progress } from "../ai/engine";
import { pinnedIn, pinWinner, routeFrom, signature, validPins, type Pins } from "../ai/routes";
import { buildQueue, explainEmpty, slotPrompt, type SlotId } from "../ai/slots";
import { DELIVERY_INSTRUCTION } from "../ai/skills";
import { ollamaMemory } from "../ai/ollama";
import { ProviderError, type AiConfig, type ChatMessage, type FailureEvent, type Provider } from "../ai/types";
import { readJson, writeJson } from "../utils/storage";
import { activeSkill, loadSettings, maxTokensOf, saveSettings, type Settings } from "./settings";

export type Route = "local" | "cloud" | "fallback" | "offline";

/** Resultado do último uso ou teste de uma IA. */
export interface AiStatus {
  status: "testing" | "ok" | "error";
  ms: number;
  message: string;
  /** A falha vale para todos os modelos da chave. */
  keyWide?: boolean;
}

export interface Metrics {
  /** Média do tempo até o primeiro token nas últimas respostas; null = ainda sem medição. */
  latencyMs: number | null;
  tokensPerSecond: number | null;
  memory: { vramGb: number; totalGb: number } | null;
}

interface Sample {
  latencyMs: number;
  tokensPerSecond?: number;
}

const PINS_KEY = "assistente-ia/rotas";
const LOG_KEY = "assistente-ia/log";
const SAMPLES_KEY = "assistente-ia/samples";
const LOG_MAX = 50;
const SAMPLES_MAX = 20;

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** O status só vale para a configuração com que foi obtido. */
const connection = (a: AiConfig) => [a.adapter, a.baseUrl, a.apiKey, a.model].join("|");

const queueOf = (s: Settings, slot: SlotId, withImage = false) => buildQueue(flattenProviders(s.providers, maxTokensOf(s)), { freeOnly: s.freeOnly, slot, choice: s.slots[slot], withImage });

const pruned = (pins: Pins, s: Settings) => validPins(pins, (slot) => signature(queueOf(s, slot)));

export function useAiSystem() {
  const [settings, setSettings] = useState(loadSettings);
  const [statuses, setStatuses] = useState<Record<string, AiStatus & { of: string }>>({});
  const [memory, setMemory] = useState<Metrics["memory"]>(null);
  const [log, setLog] = useState<FailureEvent[]>(() => readJson(LOG_KEY) ?? []);
  const [samples, setSamples] = useState<Sample[]>(() => readJson(SAMPLES_KEY) ?? []);
  /** Por slot, quem respondeu quando a opção 1 falhou: continua respondendo nas próximas mensagens. */
  const [pins, setPins] = useState<Pins>(() => pruned(readJson(PINS_KEY) ?? {}, settings));

  useEffect(() => void saveSettings(settings), [settings]);
  useEffect(() => void writeJson(LOG_KEY, log), [log]);
  useEffect(() => void writeJson(SAMPLES_KEY, samples), [samples]);
  useEffect(() => void writeJson(PINS_KEY, pins), [pins]);
  // fila alterada: a próxima mensagem começa pela opção 1 de novo
  useEffect(() => setPins((p) => pruned(p, settings)), [settings.providers, settings.freeOnly, settings.slots]);

  const update = useCallback((patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) => {
    setSettings((s) => ({ ...s, ...(typeof patch === "function" ? patch(s) : patch) }));
  }, []);

  /** Fila do slot selecionado no chat. */
  const queue = useMemo(() => queueOf(settings, settings.slot), [settings]);
  const latest = useRef(settings);
  latest.current = settings;
  const latestPins = useRef(pins);
  latestPins.current = pins;

  const setStatus = useCallback((ai: AiConfig, s: AiStatus) => setStatuses((all) => ({ ...all, [ai.id]: { ...s, of: connection(ai) } })), []);
  const readMemory = useCallback((ai: AiConfig) => void (ai.adapter === "ollama" && ollamaMemory(ai.baseUrl).then(setMemory, () => setMemory(null))), []);

  /** Testa uma IA com uma chamada real ao modelo. Aceita um rascunho ainda não salvo. */
  const test = useCallback(
    async (ai: AiConfig): Promise<AiStatus> => {
      const blocked = tierBlock(ai, latest.current.freeOnly);
      if (blocked) return { status: "error", ms: 0, message: blocked };
      setStatus(ai, { status: "testing", ms: 0, message: "" });
      const result: AiStatus = await testAi(ai).then(
        ({ ms, note }) => ({ status: "ok", ms, message: note ?? "" }),
        (e) => ({ status: "error", ms: 0, message: errorText(e), keyWide: e instanceof ProviderError && (e.scope === "key" || e.kind === "rede") })
      );
      setStatus(ai, result);
      readMemory(ai);
      return result;
    },
    [readMemory, setStatus]
  );

  /** Testa os modelos ligados de uma chave, um por vez; se o problema for da chave, para no primeiro. */
  const testKey = useCallback(
    async (p: Provider) => {
      const { freeOnly } = latest.current;
      for (const ai of flattenProviders([{ ...p, enabled: true }], maxTokensOf(latest.current))) {
        if (!ai.enabled || missingField(ai) || tierBlock(ai, freeOnly)) continue;
        const { keyWide } = await test(ai);
        if (keyWide) return;
      }
    },
    [test]
  );

  const queueFor = (slot: SlotId) => queueOf(settings, slot);
  /** Quem responde agora no slot. `pinned`: a opção 1 falhou, e este assumiu. */
  const routeOf = (slot: SlotId) => {
    const q = queueFor(slot);
    const pinned = settings.autoFallback ? pinnedIn(q, pins[slot]) : null;
    const active = pinned ?? q[0] ?? null;
    return { active, first: q[0] ?? null, option: active ? q.indexOf(active) + 1 : 0, pinned: !!pinned };
  };
  /** Desfaz a fixação: a próxima mensagem começa pela opção 1. */
  const resetRoute = useCallback((slot: SlotId) => setPins(({ [slot]: _, ...rest }) => rest), []);
  /** Testa a opção 1 de verdade e só volta a ela se responder. */
  const revalidate = useCallback(
    async (slot: SlotId): Promise<AiStatus | null> => {
      const first = queueOf(latest.current, slot)[0];
      if (!first) return null;
      const result = await test(first);
      if (result.status === "ok") resetRoute(slot);
      return result;
    },
    [test, resetRoute]
  );
  const can = useCallback((slot: SlotId) => queueOf(latest.current, slot).length > 0, []);

  const statusOf = (ai: AiConfig): AiStatus | null => (statuses[ai.id]?.of === connection(ai) ? statuses[ai.id] : null);

  /** Gera uma resposta real pela fila do slot, registrando falhas e medições. */
  const ask = useCallback(
    async (messages: ChatMessage[], signal: AbortSignal, onProgress: (p: Progress) => void, { slot = "chat", continuing = false }: { slot?: SlotId; continuing?: boolean } = {}): Promise<Answer> => {
      const s = latest.current;
      const withImage = messages.some((m) => m.media?.some((x) => x.type.startsWith("image/")));
      const q = queueOf(s, slot, withImage);
      // vídeo sem modelo de vídeo vira roteiro; no áudio, a pergunta por texto é respondida por um modelo de conversa
      const textQueue = slot === "video" || slot === "audio" ? queueOf(s, "chat") : [];
      if (!q.length && !textQueue.length) throw new AnswerError(explainEmpty(flattenProviders(s.providers, null), { freeOnly: s.freeOnly, slot, choice: s.slots[slot] }), [], false);
      const pin = (slot: SlotId, queue: AiConfig[], ai: AiConfig | null) => setPins((p) => pinWinner(p, slot, signature(queueOf(s, slot)), queue, ai));
      const result = await answer({
        slot,
        queue: q,
        textQueue,
        autoFallback: s.autoFallback,
        twoPass: s.twoPass && !continuing,
        system: [activeSkill(s).prompt, slotPrompt(slot), slot !== "audio" && DELIVERY_INSTRUCTION].filter(Boolean).join("\n\n"),
        messages,
        signal,
        forced: forcedFailure(),
        // sem Auto-Fallback, só a opção 1 responde
        arrange: s.autoFallback ? (slot, queue) => routeFrom(queue, latestPins.current[slot], s.slots[slot].mode) : undefined,
        optionOf: (slot, ai) => queueOf(s, slot).findIndex((a) => a.id === ai.id) + 1,
        onWinner: (slot, queue, ai) => s.autoFallback && pin(slot, queue, ai),
        onExhausted: (slot, queue) => pin(slot, queue, null),
        onProgress,
        onFailure: (ai, event) => {
          setLog((l) => [event, ...l].slice(0, LOG_MAX));
          if (!event.simulated) setStatus(ai, { status: "error", ms: 0, message: event.detail });
        },
      });
      const { firstTokenMs, tokensPerSecond } = result;
      setStatus(result.ai, { status: "ok", ms: Math.round(firstTokenMs ?? result.totalMs), message: "" });
      if (firstTokenMs !== undefined) {
        setSamples((x) => [{ latencyMs: firstTokenMs, tokensPerSecond }, ...x].slice(0, SAMPLES_MAX));
      }
      readMemory(result.ai);
      return result;
    },
    [readMemory, setStatus]
  );

  const { active, pinned } = routeOf(settings.slot);
  const route: Route = !active ? "offline" : pinned ? "fallback" : active.adapter === "ollama" ? "local" : "cloud";

  const metrics: Metrics = {
    latencyMs: avg(samples.map((x) => x.latencyMs)),
    tokensPerSecond: avg(samples.flatMap((x) => x.tokensPerSecond ?? [])),
    memory,
  };

  const clearLog = useCallback(() => setLog([]), []);

  return { settings, update, queue, queueFor, can, active, route, routeOf, resetRoute, revalidate, test, testKey, statusOf, metrics, log, clearLog, ask };
}

export type AiSystem = ReturnType<typeof useAiSystem>;
