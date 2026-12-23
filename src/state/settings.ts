import { clampMaxTokens, clampTimeout, createAi, newId, suggestedAis } from "../ai/catalog";
import { GEMINI_DEFAULT } from "../ai/gemini";
import { looksLikeImageModel } from "../ai/images";
import { OPENAI_PRESETS } from "../ai/openai";
import { SKILLS } from "../ai/skills";
import type { AiConfig } from "../ai/types";
import { readJson, writeJson } from "../utils/storage";

export interface Settings {
  version: number;
  onboarded: boolean;
  autoFallback: boolean;
  /** Ignora qualquer modelo pago, mesmo os permitidos. */
  freeOnly: boolean;
  /** Fila de IAs, na ordem de prioridade do usuário. */
  ais: AiConfig[];
  skillId: string;
  /** Prompts editados pelo usuário, por skill. */
  prompts: Record<string, string>;
  twoPass: boolean;
}

const VERSION = 2;
export const SETTINGS_KEY = "assistente-ia/settings";

export const defaultSettings = (): Settings => ({
  version: VERSION,
  onboarded: false,
  autoFallback: true,
  freeOnly: false,
  ais: suggestedAis(),
  skillId: SKILLS[0].id,
  prompts: {},
  twoPass: false,
});

/** Formato da versão 1: um bloco fixo por provedor. */
interface SettingsV1 {
  onboarded?: boolean;
  autoFallback?: boolean;
  skillId?: string;
  prompts?: Record<string, string>;
  order?: ("ollama" | "gemini" | "openai")[];
  gemini?: { apiKey: string; models: string[] };
  openai?: { baseUrl: string; apiKey: string; models: string[] };
  ollama?: { baseUrl: string; nodes: { tag: string; enabled: boolean }[] };
}

const V1_DEFAULT_ORDER = "ollama,gemini,openai";

/** Cada modelo da versão 1 vira uma IA da fila, com a chave que já estava salva. */
function migrateAis({ order = [], gemini, openai, ollama }: SettingsV1): AiConfig[] {
  const numbered = (name: string, i: number) => (i ? `${name} ${i + 1}` : name);
  const preset = OPENAI_PRESETS.find((p) => p.baseUrl === openai?.baseUrl)?.label ?? "API compatível";
  // alias que muda de modelo sem aviso, sugerido pela versão 1
  const geminiModels = gemini?.apiKey ? [...new Set(gemini.models.map((m) => (m === "gemini-flash-latest" ? GEMINI_DEFAULT : m)))] : [];
  const groups = {
    gemini: geminiModels.map((model, i) => createAi("gemini", { name: numbered("Gemini", i), apiKey: gemini!.apiKey, model })),
    openai: (openai?.models ?? []).map((model, i) => createAi("openai", { name: numbered(preset, i), baseUrl: openai!.baseUrl, apiKey: openai!.apiKey, model })),
    ollama: ollama?.baseUrl ? ollama.nodes.map((n) => createAi("ollama", { baseUrl: ollama.baseUrl, model: n.tag, enabled: n.enabled })) : [],
  };
  // só preserva a ordem antiga se o usuário a tinha mudado
  const kept = order.length && order.join() !== V1_DEFAULT_ORDER ? order : (["gemini", "openai", "ollama"] as const);
  return [...new Set([...kept, "gemini", "openai", "ollama"] as const)].flatMap((k) => groups[k]);
}

export function migrateSettings(saved: Partial<Settings> & SettingsV1): Settings {
  const base = defaultSettings();
  if ((saved.version ?? 1) < 2) {
    const ais = migrateAis(saved);
    return {
      ...base,
      onboarded: saved.onboarded ?? base.onboarded,
      autoFallback: saved.autoFallback ?? base.autoFallback,
      skillId: saved.skillId ?? base.skillId,
      prompts: saved.prompts ?? base.prompts,
      ais: ais.length ? ais : base.ais,
    };
  }
  const s: Settings = { ...base, ...saved, version: VERSION };
  // IAs salvas antes dos tiers: pagas começam sem permissão
  s.ais = s.ais.map((a) => ({ ...a, allowPaid: a.allowPaid ?? false, image: a.image ?? looksLikeImageModel(a.model), maxTokens: clampMaxTokens(a.maxTokens), timeoutS: clampTimeout(a.timeoutS) }));
  return s;
}

export const loadSettings = () => migrateSettings(readJson<Partial<Settings>>(SETTINGS_KEY) ?? {});

export const saveSettings = (s: Settings) => writeJson(SETTINGS_KEY, s);

export function activeSkill(s: Settings) {
  const skill = SKILLS.find((k) => k.id === s.skillId) ?? SKILLS[0];
  return { ...skill, prompt: s.prompts[skill.id] ?? skill.prompt };
}

/* ---------- operações da fila ---------- */

/** Atualiza a IA de mesmo id ou acrescenta no fim. */
export const upsertAi = (ais: AiConfig[], ai: AiConfig) => (ais.some((a) => a.id === ai.id) ? ais.map((a) => (a.id === ai.id ? ai : a)) : [...ais, ai]);

export const removeAi = (ais: AiConfig[], id: string) => ais.filter((a) => a.id !== id);

export const toggleAi = (ais: AiConfig[], id: string, enabled: boolean) => ais.map((a) => (a.id === id ? { ...a, enabled } : a));

/** Troca de lugar com a vizinha: -1 sobe, 1 desce. */
export function moveAi(ais: AiConfig[], id: string, step: -1 | 1) {
  const i = ais.findIndex((a) => a.id === id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= ais.length) return ais;
  const next = [...ais];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Cópia logo abaixo da original, desligada até o usuário ajustar. */
export function duplicateAi(ais: AiConfig[], id: string) {
  const i = ais.findIndex((a) => a.id === id);
  if (i < 0) return ais;
  return [...ais.slice(0, i + 1), { ...ais[i], id: newId(), name: `${ais[i].name} (cópia)`, enabled: false, allowPaid: false }, ...ais.slice(i + 1)];
}
