import type { AiSystem, Route } from "./useAiSystem";

/** Falhas do nó local que disparam o Auto-Fallback. */
export type FailureKind = "erro" | "429" | "timeout";

export class ProviderFailure extends Error {
  readonly kind: FailureKind;
  constructor(kind: FailureKind) {
    super(`Nó local falhou: ${kind}`);
    this.kind = kind;
  }
}

export const LOCAL_TIMEOUT_MS = 5000;
export const FALLBACK_DELAY_MS = 1900;
export const FALLBACK_MODEL = "Gemini 1.5 Pro (API)";

export interface AnswerRoute {
  route: Route;
  model?: string;
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      window.clearTimeout(t);
      reject(signal.reason);
    };
    const t = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

/** `?falha=erro|429|timeout` faz o nó local falhar, para exercitar o fallback sem alterar a interface. */
function simulatedFailure(): FailureKind | null {
  const v = new URLSearchParams(window.location.search).get("falha");
  return v === "erro" || v === "429" || v === "timeout" ? v : null;
}

/**
 * Chamada ao nó local. Os provedores são simulados, como no preview;
 * para usar o Ollama real, troque o corpo desta função e lance `ProviderFailure` em caso de erro.
 */
async function callLocal(delay: number, signal: AbortSignal) {
  const failure = simulatedFailure();
  if (failure === "timeout") return new Promise<never>(() => undefined);
  await wait(delay, signal);
  if (failure) throw new ProviderFailure(failure);
}

async function deadline(ms: number, signal: AbortSignal): Promise<never> {
  await wait(ms, signal);
  throw new ProviderFailure("timeout");
}

/** Resolve qual rota responde ao prompt: nó local → Gemini (se o Auto-Fallback permitir) → offline. */
export async function requestAnswer({
  getSystem,
  delay,
  signal,
  onRedirect,
}: {
  getSystem: () => AiSystem;
  delay: number;
  signal: AbortSignal;
  onRedirect: () => void;
}): Promise<AnswerRoute> {
  if (getSystem().route === "local") {
    try {
      await Promise.race([callLocal(delay, signal), deadline(LOCAL_TIMEOUT_MS, signal)]);
    } catch (e) {
      if (!(e instanceof ProviderFailure)) throw e;
      if (!getSystem().autoFallback) return { route: "offline" };
      onRedirect();
      await wait(FALLBACK_DELAY_MS, signal);
      return { route: "fallback", model: FALLBACK_MODEL };
    }
  } else {
    await wait(delay, signal);
  }

  // O usuário pode ter mudado os nós no painel durante a geração: vale o estado atual.
  const s = getSystem();
  if (s.route === "local" && s.activeLocal) return { route: "local", model: s.activeLocal.label };
  if (s.route === "fallback") return { route: "fallback", model: FALLBACK_MODEL };
  return { route: "offline" };
}
