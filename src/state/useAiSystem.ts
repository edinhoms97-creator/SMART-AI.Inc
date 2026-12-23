import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { testAi } from "../ai/catalog";
import { forcedFailure } from "../ai/debug";
import { tierBlock } from "../ai/tier";
import { answer, AnswerError, buildQueue, explainEmpty, type Answer, type Progress } from "../ai/engine";
import { DELIVERY_INSTRUCTION } from "../ai/skills";
import { ollamaMemory } from "../ai/ollama";
import type { AiConfig, ChatMessage, FailureEvent } from "../ai/types";
import { readJson, writeJson } from "../utils/storage";
import { activeSkill, loadSettings, saveSettings, type Settings } from "./settings";

export type Route = "local" | "cloud" | "fallback" | "offline";

/** Resultado do último uso ou teste de uma IA. */
export interface AiStatus {
  status: "testing" | "ok" | "error";
  ms: number;
  message: string;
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

const LOG_KEY = "assistente-ia/log";
const SAMPLES_KEY = "assistente-ia/samples";
const LOG_MAX = 50;
const SAMPLES_MAX = 20;

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** O status só vale para a configuração com que foi obtido. */
const connection = (a: AiConfig) => [a.adapter, a.baseUrl, a.apiKey, a.model, a.maxTokens, a.timeoutS].join("|");

export function useAiSystem() {
  const [settings, setSettings] = useState(loadSettings);
  const [statuses, setStatuses] = useState<Record<string, AiStatus & { of: string }>>({});
  const [memory, setMemory] = useState<Metrics["memory"]>(null);
  const [log, setLog] = useState<FailureEvent[]>(() => readJson(LOG_KEY) ?? []);
  const [samples, setSamples] = useState<Sample[]>(() => readJson(SAMPLES_KEY) ?? []);
  /** IA que deu a última resposta por fallback; null quando a primeira da fila respondeu. */
  const [fallbackId, setFallbackId] = useState<string | null>(null);

  useEffect(() => void saveSettings(settings), [settings]);
  useEffect(() => void writeJson(LOG_KEY, log), [log]);
  useEffect(() => void writeJson(SAMPLES_KEY, samples), [samples]);
  // fila alterada: a próxima mensagem começa pela primeira de novo
  useEffect(() => setFallbackId(null), [settings.ais, settings.freeOnly]);

  const update = useCallback((patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) => {
    setSettings((s) => ({ ...s, ...(typeof patch === "function" ? patch(s) : patch) }));
  }, []);

  const queue = useMemo(() => buildQueue(settings.ais, { freeOnly: settings.freeOnly }), [settings.ais, settings.freeOnly]);
  const canDraw = useMemo(() => buildQueue(settings.ais, { freeOnly: settings.freeOnly, image: true }).length > 0, [settings.ais, settings.freeOnly]);
  const latest = useRef(settings);
  latest.current = settings;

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
        (e) => ({ status: "error", ms: 0, message: errorText(e) })
      );
      setStatus(ai, result);
      readMemory(ai);
      return result;
    },
    [readMemory, setStatus]
  );

  const statusOf = (ai: AiConfig): AiStatus | null => (statuses[ai.id]?.of === connection(ai) ? statuses[ai.id] : null);

  /** Gera uma resposta real pela fila atual, registrando falhas e medições. */
  const ask = useCallback(
    async (messages: ChatMessage[], signal: AbortSignal, onProgress: (p: Progress) => void, { image = false, continuing = false } = {}): Promise<Answer> => {
      const s = latest.current;
      const options = { freeOnly: s.freeOnly, image };
      const q = buildQueue(s.ais, options);
      if (!q.length) throw new AnswerError(explainEmpty(s.ais, options), [], false);
      const result = await answer({
        queue: q,
        autoFallback: s.autoFallback,
        twoPass: s.twoPass && !continuing,
        image,
        system: [activeSkill(s).prompt, DELIVERY_INSTRUCTION].filter(Boolean).join("\n\n"),
        messages,
        signal,
        forced: forcedFailure(),
        onProgress,
        onFailure: (ai, event) => {
          setLog((l) => [event, ...l].slice(0, LOG_MAX));
          if (!event.simulated) setStatus(ai, { status: "error", ms: 0, message: event.detail });
        },
      });
      const { firstTokenMs, tokensPerSecond } = result;
      setStatus(result.ai, { status: "ok", ms: Math.round(firstTokenMs ?? result.totalMs), message: "" });
      if (firstTokenMs !== undefined) {
        setFallbackId(result.ai.id === q[0].id ? null : result.ai.id);
        setSamples((x) => [{ latencyMs: firstTokenMs, tokensPerSecond }, ...x].slice(0, SAMPLES_MAX));
      }
      readMemory(result.ai);
      return result;
    },
    [readMemory, setStatus]
  );

  const fallback = queue.find((a) => a.id === fallbackId);
  const active = fallback ?? queue[0] ?? null;
  const route: Route = !active ? "offline" : fallback ? "fallback" : active.adapter === "ollama" ? "local" : "cloud";

  const metrics: Metrics = {
    latencyMs: avg(samples.map((x) => x.latencyMs)),
    tokensPerSecond: avg(samples.flatMap((x) => x.tokensPerSecond ?? [])),
    memory,
  };

  const clearLog = useCallback(() => setLog([]), []);

  return { settings, update, queue, canDraw, active, route, test, statusOf, metrics, log, clearLog, ask };
}

export type AiSystem = ReturnType<typeof useAiSystem>;
