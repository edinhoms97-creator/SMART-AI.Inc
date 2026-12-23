import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { convertImage } from "../files/raster";
import { copyNativeImage } from "./download";
import { readImage } from "./imageStore";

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

/** Copia uma imagem gerada, com o comentário do modelo se houver. Os navegadores só aceitam PNG. */
export async function copyImage(id: string, text = ""): Promise<boolean> {
  try {
    const blob = await readImage(id);
    if (!blob) return false;
    const png = blob.type === "image/png" ? blob : await convertImage(blob, "png");
    if (Capacitor.isNativePlatform()) await copyNativeImage(png, text);
    else await navigator.clipboard.write([new ClipboardItem({ "image/png": png, ...(text ? { "text/plain": new Blob([text], { type: "text/plain" }) } : {}) })]);
    return true;
  } catch {
    return false;
  }
}

export type CopyState = "idle" | "ok" | "erro";
export const COPY_LABEL: Record<CopyState, string> = { idle: "Copiar", ok: "Copiado!", erro: "Não copiou" };

/** Ação de copiar com o resultado visível por um instante. */
export function useCopy() {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = useCallback(async (action: () => Promise<boolean>) => {
    setState((await action()) ? "ok" : "erro");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 1500);
  }, []);
  return { state, copy };
}
