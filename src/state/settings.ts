import { autoName, clampMaxTokens, clampTimeout, createModel, MAX_TOKENS_DEFAULT, newId, suggestedProviders } from "../ai/catalog";
import { GEMINI_DEFAULT, GEMINI_URL } from "../ai/gemini";
import { OPENAI_PRESETS } from "../ai/openai";
import { SKILLS } from "../ai/skills";
import { defaultSlots, type SlotChoices, type SlotId } from "../ai/slots";
import type { AdapterId, Capability, ModelConfig, Provider, Tier } from "../ai/types";
import { readJson, writeJson } from "../utils/storage";

export interface Settings {
  version: number;
  onboarded: boolean;
  autoFallback: boolean;
  /** Ignora qualquer modelo pago, mesmo os permitidos. */
  freeOnly: boolean;
  /** Chaves, na ordem de prioridade do usuário. */
  providers: Provider[];
  /** Slot selecionado no topo do chat. */
  slot: SlotId;
  slots: SlotChoices;
  /** auto = sem teto fixo: vai até o máximo do modelo. */
  tokens: "auto" | "manual";
  /** Teto do modo manual. */
  tokensLimit: number;
  skillId: string;
  /** Prompts editados pelo usuário, por skill. */
  prompts: Record<string, string>;
  twoPass: boolean;
}

const VERSION = 3;
export const SETTINGS_KEY = "assistente-ia/settings";

export const defaultSettings = (): Settings => ({
  version: VERSION,
  onboarded: false,
  autoFallback: true,
  freeOnly: false,
  providers: suggestedProviders(),
  slot: "chat",
  slots: defaultSlots(),
  tokens: "auto",
  tokensLimit: MAX_TOKENS_DEFAULT,
  skillId: SKILLS[0].id,
  prompts: {},
  twoPass: false,
});

/** Teto enviado aos provedores; null = o máximo do modelo. */
export const maxTokensOf = (s: Pick<Settings, "tokens" | "tokensLimit">) => (s.tokens === "auto" ? null : s.tokensLimit);

/** IA das versões 1 e 2: um modelo com a própria cópia da chave. */
interface OldAi {
  id: string;
  name: string;
  adapter: AdapterId;
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens?: number;
  timeoutS?: number;
  enabled: boolean;
  billing?: Tier;
  allowPaid?: boolean;
  image?: boolean;
}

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

/** Modelos da versão 1, com a chave que já estava salva. */
function oldAis({ order = [], gemini, openai, ollama }: SettingsV1): OldAi[] {
  const old = (adapter: AdapterId, name: string, baseUrl: string, apiKey: string, model: string, enabled = true): OldAi => ({ id: newId(), adapter, name, baseUrl, apiKey, model, enabled });
  const preset = OPENAI_PRESETS.find((p) => p.baseUrl === openai?.baseUrl)?.label ?? "API compatível";
  // alias que muda de modelo sem aviso, sugerido pela versão 1
  const geminiModels = gemini?.apiKey ? [...new Set(gemini.models.map((m) => (m === "gemini-flash-latest" ? GEMINI_DEFAULT : m)))] : [];
  const groups = {
    gemini: geminiModels.map((model) => old("gemini", "Gemini", GEMINI_URL, gemini!.apiKey, model)),
    openai: (openai?.models ?? []).map((model) => old("openai", preset, openai!.baseUrl, openai!.apiKey, model)),
    ollama: ollama?.baseUrl ? ollama.nodes.map((n) => old("ollama", "Ollama local", ollama.baseUrl, "", n.tag, n.enabled)) : [],
  };
  // só preserva a ordem antiga se o usuário a tinha mudado
  const kept = order.length && order.join() !== V1_DEFAULT_ORDER ? order : (["gemini", "openai", "ollama"] as const);
  return [...new Set([...kept, "gemini", "openai", "ollama"] as const)].flatMap((k) => groups[k]);
}

const oldCaps = (a: OldAi): Capability[] => {
  if (a.image) return ["image"];
  const { caps } = createModel(a, a.model);
  // o usuário tinha dito que este modelo responde em texto
  return a.image === false && caps[0] === "image" ? ["chat", "code"] : caps;
};

/** Junta as IAs que usavam a mesma chave, sem mudar ordem, ligações nem permissões. */
function groupByKey(ais: OldAi[]): Provider[] {
  const keys = new Map<string, Provider>();
  for (const a of ais) {
    const id = [a.adapter, a.baseUrl, a.apiKey, a.billing].join("|");
    const { adapter, baseUrl, apiKey, billing, model } = a;
    const p = keys.get(id) ?? { id: newId(), name: a.name === autoName(a) ? autoName({ ...a, model: "" }) : a.name, adapter, baseUrl, apiKey, timeoutS: 0, enabled: false, ...(billing ? { billing } : {}), models: [] };
    // 45 s era o padrão também do Ollama, e curto demais para ele
    p.timeoutS = Math.max(p.timeoutS, clampTimeout(adapter === "ollama" && a.timeoutS === 45 ? undefined : a.timeoutS, adapter));
    p.enabled ||= a.enabled;
    if (model.trim() && !p.models.some((m) => m.model === model)) p.models.push(createModel(a, model, { id: a.id, enabled: a.enabled, allowPaid: a.allowPaid ?? false, caps: oldCaps(a) }));
    keys.set(id, p);
  }
  // chave desligada: basta ligar a chave para usar os modelos dela
  return [...keys.values()].map((p) => (p.enabled ? p : { ...p, models: p.models.map((m) => ({ ...m, enabled: true })) }));
}

function fromOldAis(ais: OldAi[]): Pick<Settings, "providers" | "slots" | "tokensLimit"> {
  const providers = groupByKey(ais);
  const slots = defaultSlots();
  // a fila antiga alternava entre chaves: o Chat continua exatamente naquela ordem
  const now = providers.flatMap((p) => (p.enabled ? p.models.filter((m) => m.enabled && m.caps.includes("chat")).map((m) => m.id) : []));
  const before = ais.map((a) => a.id).filter((id) => now.includes(id));
  if (now.join() !== before.join()) slots.chat = { mode: "manual", order: before };
  return { providers, slots, tokensLimit: ais.length ? Math.max(...ais.map((a) => clampMaxTokens(a.maxTokens))) : MAX_TOKENS_DEFAULT };
}

export function migrateSettings(saved: Partial<Settings> & SettingsV1 & { ais?: OldAi[] }): Settings {
  const base = defaultSettings();
  const version = saved.version ?? 1;
  if (version < 2) {
    const ais = oldAis(saved);
    return {
      ...base,
      onboarded: saved.onboarded ?? base.onboarded,
      autoFallback: saved.autoFallback ?? base.autoFallback,
      skillId: saved.skillId ?? base.skillId,
      prompts: saved.prompts ?? base.prompts,
      ...(ais.length ? fromOldAis(ais) : {}),
    };
  }
  const { ais, ...rest } = saved;
  const s: Settings = { ...base, ...rest, ...(version < 3 && ais ? fromOldAis(ais) : {}), version: VERSION };
  s.slots = { ...base.slots, ...s.slots };
  s.tokensLimit = clampMaxTokens(s.tokensLimit);
  s.providers = s.providers.map((p) => ({ ...p, timeoutS: clampTimeout(p.timeoutS, p.adapter) }));
  return s;
}

export const loadSettings = () => migrateSettings(readJson<Partial<Settings>>(SETTINGS_KEY) ?? {});

export const saveSettings = (s: Settings) => writeJson(SETTINGS_KEY, s);

export function activeSkill(s: Settings) {
  const skill = SKILLS.find((k) => k.id === s.skillId) ?? SKILLS[0];
  return { ...skill, prompt: s.prompts[skill.id] ?? skill.prompt };
}

/* ---------- listas ordenadas: chaves e modelos ---------- */

/** Atualiza o item de mesmo id ou acrescenta no fim. */
export const upsert = <T extends { id: string }>(list: T[], item: T) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);

export const remove = <T extends { id: string }>(list: T[], id: string) => list.filter((x) => x.id !== id);

export const patchItem = <T extends { id: string }>(list: T[], id: string, patch: Partial<T>) => list.map((x) => (x.id === id ? { ...x, ...patch } : x));

/** Troca de lugar com o vizinho: -1 sobe, 1 desce. */
export function move<T>(list: T[], i: number, step: -1 | 1) {
  const j = i + step;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export const patchModel = (providers: Provider[], id: string, patch: Partial<ModelConfig>) => providers.map((p) => ({ ...p, models: patchItem(p.models, id, patch) }));

/** Cópia logo abaixo da original, desligada até o usuário ajustar. */
export function duplicateProvider(providers: Provider[], id: string) {
  const i = providers.findIndex((p) => p.id === id);
  if (i < 0) return providers;
  const copy = { ...providers[i], id: newId(), name: `${providers[i].name} (cópia)`, enabled: false, models: providers[i].models.map((m) => ({ ...m, id: newId(), allowPaid: false })) };
  return [...providers.slice(0, i + 1), copy, ...providers.slice(i + 1)];
}
