import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { forcedFailure } from "../ai/debug";
import { answer, buildTargets, cooldownMs, rotate, type Answer, type Progress } from "../ai/engine";
import { listGeminiModels } from "../ai/gemini";
import { listOllamaModels, ollamaMemory } from "../ai/ollama";
import { listOpenAiModels } from "../ai/openai";
import { ProviderError, type ChatMessage, type FailureEvent, type ProviderId } from "../ai/types";
import { readJson, writeJson } from "../utils/storage";
import { activeSkill, loadSettings, saveSettings, type Settings } from "./settings";

export type Route = "local" | "cloud" | "fallback" | "offline";

export interface Check {
  status: "idle" | "testing" | "ok" | "error";
  ms: number;
  message: string;
}

export interface OllamaNode {
  tag: string;
  enabled: boolean;
  latencyMs: number;
  reachable: boolean;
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
const PING_MS = 30_000;
const IDLE: Check = { status: "idle", ms: 0, message: "" };

/** Consulta o provedor com a configuração dada e devolve os modelos disponíveis. */
export function probe(provider: ProviderId, s: Pick<Settings, ProviderId>): Promise<{ models: string[]; ms: number }> {
  switch (provider) {
    case "ollama":
      return listOllamaModels(s.ollama.baseUrl);
    case "gemini":
      return listGeminiModels(s.gemini.apiKey);
    case "openai":
      return listOpenAiModels(s.openai.baseUrl, s.openai.apiKey);
  }
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function useAiSystem() {
  const [settings, setSettings] = useState(loadSettings);
  const [checks, setChecks] = useState<Record<ProviderId, Check>>({ ollama: IDLE, gemini: IDLE, openai: IDLE });
  const [memory, setMemory] = useState<Metrics["memory"]>(null);
  const [log, setLog] = useState<FailureEvent[]>(() => readJson(LOG_KEY) ?? []);
  const [samples, setSamples] = useState<Sample[]>(() => readJson(SAMPLES_KEY) ?? []);
  const [cooldowns, setCooldowns] = useState<Record<string, number>>({});

  useEffect(() => void saveSettings(settings), [settings]);
  useEffect(() => void writeJson(LOG_KEY, log), [log]);
  useEffect(() => void writeJson(SAMPLES_KEY, samples), [samples]);

  const update = useCallback((patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) => {
    setSettings((s) => ({ ...s, ...(typeof patch === "function" ? patch(s) : patch) }));
  }, []);

  /* ---------- verificação dos provedores ---------- */
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const check = useCallback(async (provider: ProviderId, quiet = false) => {
    const set = (c: Check) => setChecks((cs) => ({ ...cs, [provider]: c }));
    if (!quiet) set({ status: "testing", ms: 0, message: "" });
    try {
      const { models, ms } = await probe(provider, settingsRef.current);
      set({ status: "ok", ms, message: "" });
      // teste manual bem-sucedido encerra o descanso do provedor
      if (!quiet) setCooldowns((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith(`${provider}/`))));
      if (provider === "ollama") {
        // some da lista o que foi removido do servidor; o que apareceu entra desligado
        setSettings((s) => {
          const known = s.ollama.nodes.filter((n) => models.includes(n.tag));
          const added = models.filter((m) => !known.some((n) => n.tag === m)).map((tag) => ({ tag, enabled: false }));
          return added.length || known.length !== s.ollama.nodes.length ? { ...s, ollama: { ...s.ollama, nodes: [...known, ...added] } } : s;
        });
        setMemory(await ollamaMemory(settingsRef.current.ollama.baseUrl).catch(() => null));
      }
    } catch (e) {
      set({ status: "error", ms: 0, message: errorText(e) });
      if (provider === "ollama") setMemory(null);
    }
  }, []);

  const { baseUrl: ollamaUrl } = settings.ollama;
  const geminiKey = settings.gemini.apiKey;
  const openaiConfig = `${settings.openai.baseUrl}|${settings.openai.apiKey}`;

  useEffect(() => {
    if (!ollamaUrl) return setChecks((c) => ({ ...c, ollama: IDLE }));
    void check("ollama");
    const id = setInterval(() => document.visibilityState === "visible" && void check("ollama", true), PING_MS);
    return () => clearInterval(id);
  }, [ollamaUrl, check]);
  useEffect(() => {
    if (geminiKey) void check("gemini");
    else setChecks((c) => ({ ...c, gemini: IDLE }));
  }, [geminiKey, check]);
  useEffect(() => {
    if (settingsRef.current.openai.baseUrl) void check("openai");
    else setChecks((c) => ({ ...c, openai: IDLE }));
  }, [openaiConfig, check]);

  /* ---------- fila ---------- */
  const targets = useMemo(() => buildTargets(settings), [settings]);
  const queue = useMemo(() => (settings.autoFallback ? rotate(targets, cooldowns) : targets), [targets, cooldowns, settings.autoFallback]);
  const active = queue[0] ?? null;
  const route: Route = !active ? "offline" : active.key !== targets[0].key ? "fallback" : active.provider === "ollama" ? "local" : "cloud";

  // devolve o alvo à sua posição quando o descanso termina
  useEffect(() => {
    const ends = Object.values(cooldowns);
    if (!ends.length) return;
    const id = setTimeout(
      () => setCooldowns((c) => Object.fromEntries(Object.entries(c).filter(([, until]) => until > Date.now()))),
      Math.max(0, Math.min(...ends) - Date.now()) + 50
    );
    return () => clearTimeout(id);
  }, [cooldowns]);

  const queueRef = useRef(queue);
  queueRef.current = queue;

  /** Gera uma resposta real pela fila atual, registrando falhas e medições. */
  const ask = useCallback(async (messages: ChatMessage[], signal: AbortSignal, onProgress: (p: Progress) => void): Promise<Answer> => {
    const s = settingsRef.current;
    const result = await answer({
      settings: s,
      targets: queueRef.current,
      system: activeSkill(s).prompt,
      messages,
      signal,
      forced: forcedFailure(),
      onProgress,
      onFailure: (t, e, event) => {
        setLog((l) => [event, ...l].slice(0, LOG_MAX));
        if (e instanceof ProviderError && e.retryable && !e.simulated) setCooldowns((c) => ({ ...c, [t.key]: Date.now() + cooldownMs(e) }));
      },
    });
    setSamples((x) => [{ latencyMs: result.firstTokenMs, tokensPerSecond: result.tokensPerSecond }, ...x].slice(0, SAMPLES_MAX));
    if (result.target.provider === "ollama") void ollamaMemory(s.ollama.baseUrl).then(setMemory, () => undefined);
    return result;
  }, []);

  const nodes: OllamaNode[] = settings.ollama.nodes.map((n) => ({
    ...n,
    latencyMs: checks.ollama.ms,
    reachable: checks.ollama.status !== "error",
  }));

  const metrics: Metrics = {
    latencyMs: avg(samples.map((x) => x.latencyMs)),
    tokensPerSecond: avg(samples.flatMap((x) => x.tokensPerSecond ?? [])),
    memory,
  };

  const toggleNode = useCallback(
    (tag: string, enabled: boolean) =>
      update((s) => ({ ollama: { ...s.ollama, nodes: s.ollama.nodes.map((n) => (n.tag === tag ? { ...n, enabled } : n)) } })),
    [update]
  );

  const clearLog = useCallback(() => setLog([]), []);

  return { settings, update, checks, check, targets, queue, active, route, nodes, toggleNode, metrics, log, clearLog, ask };
}

export type AiSystem = ReturnType<typeof useAiSystem>;
