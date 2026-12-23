import { SKILLS } from "../ai/skills";
import type { ProviderId } from "../ai/types";
import { readJson, writeJson } from "../utils/storage";

export interface Settings {
  onboarded: boolean;
  autoFallback: boolean;
  timeoutS: number;
  order: ProviderId[];
  ollama: { baseUrl: string; nodes: { tag: string; enabled: boolean }[] };
  /** models: [principal, reserva] */
  gemini: { apiKey: string; models: string[] };
  openai: { baseUrl: string; apiKey: string; models: string[] };
  skillId: string;
  /** Prompts editados pelo usuário, por skill. */
  prompts: Record<string, string>;
  twoPass: boolean;
}

export const TIMEOUT_OPTIONS = [15, 30, 60, 120];

export const DEFAULT_SETTINGS: Settings = {
  onboarded: false,
  autoFallback: true,
  timeoutS: 60,
  order: ["ollama", "gemini", "openai"],
  ollama: { baseUrl: "", nodes: [] },
  gemini: { apiKey: "", models: [] },
  openai: { baseUrl: "", apiKey: "", models: [] },
  skillId: SKILLS[0].id,
  prompts: {},
  twoPass: false,
};

const KEY = "assistente-ia/settings";

export function loadSettings(): Settings {
  const saved = readJson<Partial<Settings>>(KEY) ?? {};
  const s = { ...DEFAULT_SETTINGS, ...saved };
  // provedores adicionados em versões futuras entram no fim da ordem salva
  s.order = [...new Set([...s.order, ...DEFAULT_SETTINGS.order])];
  return s;
}

export const saveSettings = (s: Settings) => writeJson(KEY, s);

export function activeSkill(s: Settings) {
  const skill = SKILLS.find((k) => k.id === s.skillId) ?? SKILLS[0];
  return { ...skill, prompt: s.prompts[skill.id] ?? skill.prompt };
}
