import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type NodeId = "llama" | "mistral";

export interface OllamaNode {
  id: NodeId;
  tag: string;
  label: string;
  enabled: boolean;
  latencyMs: number;
  avgMs: number;
  speed: number;
  vram: number;
}

export type GeminiStatus = "idle" | "testing" | "ok";
export type Route = "local" | "fallback" | "offline";

const INITIAL_NODES: OllamaNode[] = [
  { id: "llama", tag: "llama3.1:8b", label: "Llama 3.1 (Local)", enabled: true, latencyMs: 14, avgMs: 142, speed: 48.2, vram: 5.4 },
  { id: "mistral", tag: "mistral:7b", label: "Mistral 7B (Local)", enabled: true, latencyMs: 18, avgMs: 158, speed: 54.6, vram: 4.1 },
];

export const VRAM_TOTAL = 8;

export interface Metrics {
  latency: number;
  speed: number;
  vram: number;
  latencyFill: number;
  speedFill: number;
  vramFill: number;
  online: boolean;
}

export function useAiSystem() {
  const [autoFallback, setAutoFallback] = useState(true);
  const [nodes, setNodes] = useState<OllamaNode[]>(INITIAL_NODES);
  const [gemini, setGemini] = useState<{ status: GeminiStatus; ms: number }>({ status: "idle", ms: 0 });
  const [jitter, setJitter] = useState(0);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const id = window.setInterval(() => setJitter(Math.random() * 2 - 1), 2400);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const toggleNode = useCallback((id: NodeId, value?: boolean) => {
    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, enabled: value ?? !n.enabled } : n)));
  }, []);

  const testGemini = useCallback(() => {
    setGemini((g) => {
      if (g.status === "testing") return g;
      const t1 = window.setTimeout(() => {
        setGemini({ status: "ok", ms: 160 + Math.round(Math.random() * 80) });
        const t2 = window.setTimeout(() => setGemini((x) => ({ ...x, status: "idle" })), 2800);
        timers.current.push(t2);
      }, 1500);
      timers.current.push(t1);
      return { status: "testing", ms: 0 };
    });
  }, []);

  const activeLocal = nodes.find((n) => n.enabled) ?? null;
  const route: Route = activeLocal ? "local" : autoFallback ? "fallback" : "offline";

  const metrics: Metrics = useMemo(() => {
    let latency = 0;
    let speed = 0;
    let vram = 0;
    if (route === "local" && activeLocal) {
      latency = activeLocal.avgMs + jitter * 8;
      speed = activeLocal.speed + jitter * 2.1;
      vram = Math.min(7.9, nodes.filter((n) => n.enabled).reduce((a, n) => a + n.vram, 0));
    } else if (route === "fallback") {
      latency = 312 + jitter * 18;
      speed = 71.4 + jitter * 3;
    }
    return {
      latency,
      speed,
      vram,
      latencyFill: latency / 270,
      speedFill: speed / 107,
      vramFill: vram / VRAM_TOTAL,
      online: route !== "offline",
    };
  }, [route, activeLocal, jitter, nodes]);

  return { autoFallback, setAutoFallback, nodes, toggleNode, activeLocal, route, gemini, testGemini, metrics };
}

export type AiSystem = ReturnType<typeof useAiSystem>;
