import type { SlotChoice, SlotId } from "./slots";
import type { AiConfig } from "./types";

/** Quem respondeu depois que as opções anteriores falharam. Vale até um pedido do usuário ou uma mudança na fila. */
export interface Pin {
  /** Fila em que foi fixado: se ela mudar, a fixação cai. */
  of: string;
  /** Ids dos modelos. No Áudio pode haver um para ouvir e outro para falar. */
  ids: string[];
}
export type Pins = Partial<Record<SlotId, Pin>>;

export const sameProvider = (a: AiConfig, b: AiConfig) => a.adapter === b.adapter && a.baseUrl === b.baseUrl;

/** Identifica a fila sem guardar as chaves: um resumo de 32 bits. */
export function signature(queue: AiConfig[]) {
  let h = 5381;
  for (const c of JSON.stringify(queue.map((a) => [a.id, a.adapter, a.baseUrl, a.apiKey, a.model]))) h = ((h * 33) ^ c.charCodeAt(0)) | 0;
  return `${queue.length}:${(h >>> 0).toString(36)}`;
}

export const pinnedIn = (queue: AiConfig[], pin: Pin | undefined) => queue.find((a) => pin?.ids.includes(a.id)) ?? null;

/**
 * Ordem das tentativas a partir do modelo fixado: ele, os demais do mesmo provedor e depois os
 * outros, dando a volta na fila. No Manual vale só a ordem do usuário, também em volta.
 */
export function routeFrom(queue: AiConfig[], pin: Pin | undefined, mode: SlotChoice["mode"]): AiConfig[] {
  const start = pinnedIn(queue, pin);
  if (!start) return queue;
  const at = queue.indexOf(start);
  const round = [...queue.slice(at), ...queue.slice(0, at)];
  return mode === "manual" ? round : [...round.filter((a) => sameProvider(a, start)), ...round.filter((a) => !sameProvider(a, start))];
}

/** `queue` são os candidatos da chamada. Se a opção 1 deles respondeu, ou ninguém (null), nada fica fixado. */
export function pinWinner(pins: Pins, slot: SlotId, of: string, queue: AiConfig[], winner: AiConfig | null): Pins {
  const current = pins[slot]?.of === of ? pins[slot].ids : [];
  const ids = [...current.filter((id) => !queue.some((a) => a.id === id)), ...(!winner || winner.id === queue[0].id ? [] : [winner.id])];
  const { [slot]: _, ...rest } = pins;
  return ids.length ? { ...rest, [slot]: { of, ids } } : rest;
}

/** Só as fixações cuja fila continua igual. */
export const validPins = (pins: Pins, signatureOf: (slot: SlotId) => string): Pins =>
  Object.fromEntries(Object.entries(pins).filter(([slot, pin]) => Array.isArray(pin?.ids) && pin.of === signatureOf(slot as SlotId)));
