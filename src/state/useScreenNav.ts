import { useCallback, useEffect, useState } from "react";
import type { ScreenId } from "../spec";

const readScreen = (): ScreenId => (window.history.state?.screen === "settings" ? "settings" : "chat");

/** Alternância Chat ↔ Configurações no modo tela cheia, integrada ao botão/gesto "voltar". */
export function useScreenNav() {
  const [screen, setScreen] = useState<ScreenId>(readScreen);

  useEffect(() => {
    const on = () => setScreen(readScreen());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);

  const openSettings = useCallback(() => {
    window.history.pushState({ screen: "settings" }, "");
    setScreen("settings");
  }, []);
  const openChat = useCallback(() => window.history.back(), []);

  return { screen, openSettings, openChat };
}
