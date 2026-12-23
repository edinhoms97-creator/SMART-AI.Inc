import { useEffect, useState } from "react";
import { PHONE_H, PHONE_W, SCREEN_W } from "../components/Phone";

export const GAP = 44;
export const OFFSET_Y = 101; // deslocamento vertical do 2º aparelho no mockup

/** Largura máxima do modo tela cheia (celular real / WebView). */
const BLEED_MAX_W = 639;
/** Teto de ampliação: cobre todos os celulares em retrato na proporção exata do mockup. */
const BLEED_MAX_SCALE = 1.45;

export interface Layout {
  /** true = sem moldura, uma tela por vez ocupando a viewport; false = vitrine com os dois aparelhos. */
  bleed: boolean;
  scale: number;
}

const isTouch = () => window.matchMedia("(pointer: coarse)").matches;
/** Celular deitado passa de 639px de largura, mas continua sendo um celular. */
const isPhoneDevice = () => isTouch() && Math.min(window.screen.width, window.screen.height) <= 500;

function computeLayout(w: number, h: number): Layout {
  if (w <= BLEED_MAX_W) return { bleed: true, scale: Math.min(BLEED_MAX_SCALE, w / SCREEN_W) };
  if (isPhoneDevice()) return { bleed: true, scale: 1 };

  // Em desktop a altura da viewport manda; em tablet o piso de 0.55 preserva a legibilidade.
  const floor = w >= 1024 ? 0.3 : 0.55;
  const fit = Math.min(1.15, (w - 48) / (PHONE_W * 2 + GAP), (h - 130) / (PHONE_H + OFFSET_Y));
  return { bleed: false, scale: Math.max(floor, fit) };
}

export function useLayout(): Layout {
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () =>
      setVp((prev) => {
        const next = { w: window.innerWidth, h: window.innerHeight };
        // Teclado virtual só reduz a altura: não reescala os aparelhos enquanto o usuário digita.
        const keyboard = next.w === prev.w && next.h < prev.h && isTouch() && document.activeElement instanceof HTMLInputElement;
        return keyboard ? prev : next;
      });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return computeLayout(vp.w, vp.h);
}
