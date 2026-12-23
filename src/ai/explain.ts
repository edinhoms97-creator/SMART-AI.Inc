import type { FailureEvent } from "./types";

/** Aviso curto para quando ninguém respondeu. Os motivos reais ficam nos Detalhes. */
export function humanFailure(events: FailureEvent[], fallbackDisabled = false) {
  const all = (test: (e: FailureEvent) => boolean) => events.length > 0 && events.every(test);
  if (fallbackDisabled) return "A IA não respondeu, e o Auto-Fallback está desligado.";
  if (all((e) => e.kind === "429" || e.kind === "402")) return "O limite de uso das IAs disponíveis foi atingido. Tente de novo mais tarde.";
  if (all((e) => e.kind === "rede")) return "Não foi possível conectar às IAs. Verifique a conexão e tente de novo.";
  if (all((e) => e.kind === "timeout")) return "A IA demorou demais para responder. Tente de novo.";
  if (all((e) => e.status === 401 || e.status === 403)) return "A API key foi recusada. Confira nas Configurações.";
  return "Nenhuma IA conseguiu responder agora. Tente de novo em instantes.";
}
