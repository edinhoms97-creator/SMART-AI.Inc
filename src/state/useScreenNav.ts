import { useCallback, useEffect, useState } from "react";
import type { ScreenId } from "../spec";

/** ia:<id> edita uma chave; ia:nova adiciona; slot:<id> configura um slot; slots troca o do chat; preview:<id> amplia a interface de uma resposta. */
export type SheetId = `ia:${string}` | `slot:${string}` | `preview:${string}` | "slots" | "skill" | "historico";

interface NavState {
  screen: ScreenId;
  sheet: SheetId | null;
}

const read = (): NavState => ({
  screen: window.history.state?.screen === "settings" ? "settings" : "chat",
  sheet: window.history.state?.sheet ?? null,
});

/** Tela e painel abertos ficam no histórico: o botão/gesto "voltar" fecha um passo de cada vez. */
export function useScreenNav() {
  const [state, setState] = useState<NavState>(read);

  useEffect(() => {
    const on = () => setState(read());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);

  const push = useCallback((next: Partial<NavState>) => {
    window.history.pushState({ ...read(), ...next }, "");
    setState(read());
  }, []);

  const openSettings = useCallback(() => push({ screen: "settings", sheet: null }), [push]);
  const openSheet = useCallback((sheet: SheetId) => push({ sheet }), [push]);
  const back = useCallback(() => window.history.back(), []);

  return { ...state, openSettings, openSheet, back };
}

export type ScreenNav = ReturnType<typeof useScreenNav>;
