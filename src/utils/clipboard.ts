import { useCallback, useEffect, useRef, useState } from "react";

/** Copia o texto inteiro. O segundo caminho cobre WebViews e iframes que negam a API de clipboard. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.readOnly = true;
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

export type CopyState = "idle" | "ok" | "erro";
export const COPY_LABEL: Record<CopyState, string> = { idle: "Copiar", ok: "Copiado!", erro: "Não copiou" };

/** Ação de copiar com o resultado visível por um instante. */
export function useCopy() {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = useCallback(async (text: string) => {
    setState((await copyText(text)) ? "ok" : "erro");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 1500);
  }, []);
  return { state, copy };
}
