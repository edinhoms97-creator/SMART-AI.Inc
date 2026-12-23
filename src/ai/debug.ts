import { ProviderError } from "./types";

/**
 * Simulação de falhas, só com a flag de debug: `?debug=1&falha=429|erro|timeout`.
 * Faz a primeira tentativa de cada resposta falhar; a resposta continua vindo de um provedor real.
 */
export function forcedFailure(search = typeof location === "undefined" ? "" : location.search): ProviderError | null {
  const q = new URLSearchParams(search);
  if (q.get("debug") !== "1") return null;
  switch (q.get("falha")) {
    case "429":
      return new ProviderError("429", "HTTP 429 simulado (debug)", { status: 429, simulated: true });
    case "erro":
      return new ProviderError("5xx", "HTTP 500 simulado (debug)", { status: 500, simulated: true });
    case "timeout":
      return new ProviderError("timeout", "Timeout simulado (debug)", { simulated: true });
    default:
      return null;
  }
}
