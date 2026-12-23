import { CODER } from "./caps";
import { missingField } from "./catalog";
import { wantsImage } from "./images";
import { sameProvider } from "./routes";
import { tierBlock } from "./tier";
import type { AiConfig, Capability } from "./types";

export type SlotId = Capability;

export interface Slot {
  id: SlotId;
  name: string;
  /** Para o seletor no topo do chat. */
  short: string;
  description: string;
}

export const SLOTS: Slot[] = [
  { id: "chat", name: "Chatbot / Agente", short: "Chat", description: "Conversa, raciocínio em etapas e automações" },
  { id: "image", name: "Image Creator", short: "Imagem", description: "Gera imagens" },
  { id: "video", name: "Video Creator", short: "Vídeo", description: "Gera vídeo; sem modelo de vídeo, entrega roteiro e prompt" },
  { id: "code", name: "Code", short: "Code", description: "Código, preview ao vivo e mapeamento em JSON" },
  { id: "vision", name: "Visão / OCR", short: "Visão", description: "Lê imagens, prints e documentos digitalizados" },
  { id: "audio", name: "Áudio / Voz", short: "Áudio", description: "Transcreve áudios e responde com voz" },
];
export const slotOf = (id: SlotId | undefined) => SLOTS.find((s) => s.id === id) ?? SLOTS[0];

/** Nos modos manuais, só os modelos escolhidos, na ordem do usuário. */
export interface SlotChoice {
  mode: "auto" | "manual";
  /** Ids dos modelos. */
  order: string[];
}
export type SlotChoices = Record<SlotId, SlotChoice>;
export const defaultSlots = () => Object.fromEntries(SLOTS.map((s) => [s.id, { mode: "auto", order: [] }])) as unknown as SlotChoices;

/** Feito para o slot, e não só capaz dele. */
const specialist = (ai: AiConfig, slot: SlotId) => (slot === "code" ? CODER.test(ai.model) : slot === "vision" ? /vision|ocr|[-_/.\d]vl\b/i.test(ai.model) : false);

export interface QueueOptions {
  freeOnly: boolean;
  slot?: SlotId;
  choice?: SlotChoice;
  /** A mensagem leva uma imagem: modelos sem visão ficam de fora, se houver outro. */
  withImage?: boolean;
}

/**
 * Quem será chamado, em ordem. Manual: a lista do usuário. Auto: os provedores na ordem do usuário,
 * com as chaves de um mesmo provedor juntas e, em cada chave, os especializados no slot primeiro.
 */
export function buildQueue(ais: AiConfig[], { freeOnly, slot = "chat", choice, withImage }: QueueOptions): AiConfig[] {
  const usable = ais.filter((a) => a.enabled && !missingField(a) && a.caps.includes(slot) && !tierBlock(a, freeOnly));
  let queue: AiConfig[];
  if (choice?.mode === "manual") queue = choice.order.flatMap((id) => usable.find((a) => a.id === id) ?? []);
  else {
    const providers = usable.filter((a, i) => usable.findIndex((b) => sameProvider(a, b)) === i);
    const keys = [...new Set(providers.flatMap((p) => usable.filter((a) => sameProvider(a, p))).map((a) => a.keyId))];
    queue = keys.flatMap((k) => {
      const own = usable.filter((a) => a.keyId === k);
      return [...own.filter((a) => specialist(a, slot)), ...own.filter((a) => !specialist(a, slot))];
    });
  }
  const seeing = withImage ? queue.filter((a) => a.caps.includes("vision")) : [];
  return seeing.length ? seeing : queue;
}

/** Explica uma fila vazia, com o que o usuário precisa mudar. */
export function explainEmpty(ais: AiConfig[], { freeOnly, slot = "chat", choice }: QueueOptions) {
  const enabled = ais.filter((a) => a.enabled);
  const { name } = slotOf(slot);
  if (!enabled.length) return "Nenhum modelo ativo. Abra as Configurações, ligue uma chave e informe a API key e ao menos um modelo.";
  const names = (l: AiConfig[]) => l.map((a) => `${a.name} · ${a.model || "sem modelo"}`).join(", ");
  const able = enabled.filter((a) => a.caps.includes(slot));
  if (!able.length) return `Nenhum modelo ativo tem a capacidade ${name}. Adicione um modelo ou marque a capacidade nas Configurações.`;
  const picked = choice?.mode === "manual" ? able.filter((a) => choice.order.includes(a.id)) : able;
  if (!picked.length) return `${name} está em modo Manual sem nenhum modelo ativo escolhido. Escolha um em Configurações → Especialidades ou volte para Auto.`;
  const incomplete = picked.filter(missingField);
  const blocked = picked.filter((a) => !missingField(a) && tierBlock(a, freeOnly));
  return [
    `Nenhum modelo disponível em ${name}.`,
    blocked.length && (freeOnly ? `“Apenas modelos Free” está ligado e bloqueou: ${names(blocked)}.` : `O uso pago não foi permitido em: ${names(blocked)}. Libere nas Configurações se quiser usar.`),
    incomplete.length && `Falta completar: ${names(incomplete)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

const SLOT_PROMPT: Record<SlotId, string> = {
  chat: "Em tarefas com várias etapas, resolva uma de cada vez, em ordem, e entregue o resultado final completo.",
  code: "Entregue código completo e pronto para rodar, sem trechos omitidos. Para telas e páginas, use um único bloco HTML completo ou um componente React com export default: o app mostra o preview ao vivo e gera o mapeamento dos componentes.",
  vision: "Analise a imagem com atenção. Em prints e documentos, transcreva o texto fielmente, mantendo a ordem e as tabelas, e marque como [ilegível] o que não der para ler. Não invente conteúdo.",
  audio: "Sua resposta será lida em voz alta: escreva frases naturais e curtas, sem tabelas, listas, código ou símbolos.",
  image: "",
  video: "",
};
export const slotPrompt = (id: SlotId) => SLOT_PROMPT[id];

/** Vídeo sem modelo de vídeo: a melhor entrega em texto. */
export const VIDEO_SCRIPT_PROMPT = `Nenhum modelo de vídeo está disponível, então não gere nem prometa um vídeo. Entregue:
1. **Roteiro**: uma tabela com cena, tempo, imagem, movimento de câmera, áudio e fala.
2. **Prompt otimizado**: em inglês, em um bloco \`\`\`copiar, pronto para colar em um gerador de vídeo, com sujeito, ação, cenário, câmera, luz, estilo, som, duração e proporção.`;

const VERBS = "ger[ea]r?|cri[ea]r?|fa(ça|z|zer)|produz(a|ir)|anim[ea]r?|generate|create|make";
/** O pedido é claramente por um vídeo. */
const wantsVideo = (text: string) => !/\b(html|css|c[oó]digo|code|react|site|p[aá]gina|player|tag|roteiro|script)\b/i.test(text) && new RegExp(`^\\s*(por favor,?\\s+)?(${VERBS})(\\s+(me|uma?|o|a|an|the|nov[oa]|curt[oa]|short)){0,3}\\s+(v[ií]deo|clipe|anima[cç][aã]o|video|clip|animation)\\b`, "i").test(text);

/**
 * O slot escolhido no topo do chat vale sempre. Só o Chat, que é o padrão, passa o pedido a um
 * especialista quando ele é evidente; anexos, apenas se houver um modelo que os receba.
 */
export function slotFor(selected: SlotId, text: string, media: string[], can: (slot: SlotId) => boolean): SlotId {
  if (selected !== "chat") return selected;
  if (media.some((t) => t.startsWith("image/")) && can("vision")) return "vision";
  if (media.some((t) => t.startsWith("audio/")) && can("audio")) return "audio";
  if (media.length) return "chat";
  return wantsImage(text) ? "image" : wantsVideo(text) ? "video" : "chat";
}
