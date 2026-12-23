import { insideFence } from "../web/project";
import { AnswerError, TRANSCRIBE_REQUEST, type Phase } from "../ai/engine";
import { humanFailure } from "../ai/explain";
import { slotFor, type SlotId } from "../ai/slots";
import type { ChatMessage, FailureEvent } from "../ai/types";
import { toBase64 } from "../utils/base64";
import { deleteImage, readImage, saveImage } from "../utils/imageStore";
import { readJson, removeKey, writeJson } from "../utils/storage";
import { errorText, type AiSystem } from "./useAiSystem";

/** Imagem, áudio ou vídeo do anexo, guardado em imageStore. */
export interface MediaRef {
  key: string;
  type: string;
}

export interface Attachment {
  name: string;
  /** Texto extraído do arquivo. */
  content: string;
  kind?: string;
  /** O que não foi lido. */
  note?: string;
  media?: MediaRef[];
}

export interface Msg {
  id: string;
  role: "user" | "ai";
  /** Só a resposta do modelo ou, em erro, um aviso curto. Rota e falhas nunca entram aqui: é o que se lê, copia e reenvia. */
  text: string;
  attachment?: Attachment;
  status?: "pending" | "done" | "error";
  phase?: Phase;
  /** Última falha antes do modelo atual assumir. */
  after?: FailureEvent;
  retryInMs?: number;
  plan?: string;
  /** IA em uso: nome de exibição e modelo. */
  ai?: string;
  model?: string;
  /** Posição na fila de quem respondeu, a partir de 1. */
  option?: number;
  events?: FailureEvent[];
  ms?: number;
  /** Cortada neste teto de tokens; 0 = no máximo do próprio modelo. */
  truncatedAt?: number;
  fallbackDisabled?: boolean;
  /** Especialidade que atendeu; ausente em conversas de versões antigas. */
  slot?: SlotId;
  /** Ids das imagens geradas, guardadas em imageStore. */
  images?: string[];
  /** Ids do vídeo e da voz, no mesmo lugar. */
  video?: string;
  audio?: string;
  /** Como a resposta foi feita, quando foge do esperado. */
  note?: string;
  /** Informação técnica, só em Detalhes. */
  detail?: string;
  /** Por que a continuação desta resposta falhou. */
  continueError?: string;
  saved?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  projectId: string | null;
  updatedAt: number;
}

export interface Project {
  id: string;
  name: string;
}

interface Library {
  activeId: string;
  /** Projeto em que a conversa ativa entra ao receber a primeira mensagem. */
  draftProjectId: string | null;
  /** Da mais recente para a mais antiga. */
  conversations: Conversation[];
  projects: Project[];
}

export interface ChatSnapshot extends Library {
  messages: Msg[];
  busy: boolean;
  /** A última gravação falhou por falta de espaço. */
  storageFull: boolean;
}

const LIBRARY_KEY = "assistente-ia/conversas";
const LEGACY_KEY = "assistente-ia/chat"; // conversa única das versões anteriores
const chatKey = (id: string) => `assistente-ia/conversa/${id}`;
const STORED_MAX = 100;
const CONTEXT_MAX = 20;
const TITLE_MAX = 60;

let seq = 0;
const uid = () => `${Date.now().toString(36)}-${seq++}`;

const toTitle = (text: string) => {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}…` : line;
};

const CONTINUE = "Sua resposta foi cortada. Continue exatamente do caractere em que parou, sem repetir nada, sem comentar e sem abrir um novo bloco de código se já houver um aberto.";
const OVERLAP_MAX = 400;
const OVERLAP_MIN = 12;

/** Emenda a continuação, tirando a cerca reaberta e o trecho que o modelo repetiu. */
export function joinContinuation(text: string, more: string) {
  // cerca com linguagem ou nome de arquivo é reabertura; sem nada, é o fechamento do bloco cortado
  const next = insideFence(text) ? more.replace(/^\s*(`{3,}|~{3,})[ \t]*[^\s`][^\n`]*\n/, "") : more;
  for (let n = Math.min(OVERLAP_MAX, text.length, next.length); n >= OVERLAP_MIN; n--) if (text.endsWith(next.slice(0, n))) return text + next.slice(n);
  return text + next;
}

const dropMedia = (msgs: Msg[]) => msgs.forEach((m) => [...(m.images ?? []), ...(m.video ? [m.video] : []), ...(m.audio ? [m.audio] : []), ...(m.attachment?.media ?? []).map((x) => x.key)].forEach((id) => void deleteImage(id)));

function attachmentText({ name, content, kind, note }: Attachment) {
  const head = `Arquivo anexado "${name}"${kind ? ` (${[kind, note].filter(Boolean).join("; ")})` : ""}`;
  return content ? `${head}:\n\`\`\`\n${content}\n\`\`\`` : `${head}.`;
}

const toContent = (m: Msg) => (m.images ? `[Imagem gerada] ${m.text}`.trim() : m.video ? "[Vídeo gerado]" : m.attachment ? `${m.text}\n\n${attachmentText(m.attachment)}` : m.text);

/** Mensagem com os anexos ainda por ler do armazenamento. */
type ContextMessage = ChatMessage & { refs?: MediaRef[] };

const loadMedia = async (list: ContextMessage[]): Promise<ChatMessage[]> =>
  Promise.all(
    list.map(async ({ refs, ...m }) => {
      if (!refs) return m;
      const media = await Promise.all(
        refs.map(async ({ key, type }) => {
          const blob = await readImage(key).catch(() => undefined);
          if (!blob) throw new Error("O anexo não está mais neste aparelho. Anexe o arquivo de novo");
          return { type, data: await toBase64(blob) };
        })
      );
      return { ...m, media };
    })
  );

/** Histórico enviado ao modelo: só trocas concluídas, mais o pedido atual. */
export function buildContext(msgs: Msg[], answerId: string): ContextMessage[] {
  const end = msgs.findIndex((m) => m.id === answerId);
  const before = msgs.slice(0, end);
  // só o anexo mais recente vai de novo: repetir todos encareceria cada mensagem
  const latest = before.filter((m) => m.attachment).at(-1);
  return before
    .filter((m, i) => m.status === "done" || (m.role === "user" && (i === before.length - 1 || before[i + 1].status === "done")))
    .slice(-CONTEXT_MAX)
    .map((m) => ({ role: m.role === "ai" ? "assistant" : "user", content: toContent(m), ...(m === latest && m.attachment?.media?.length ? { refs: m.attachment.media } : {}) }));
}

/** Separa o aviso para o usuário do erro cru do provedor. `ours`: a mensagem já é do app, escrita para ele. */
function explain(raw: string, events: FailureEvent[] = [], fallbackDisabled = false, ours = true): Pick<Msg, "text" | "detail"> {
  if (events.at(-1)?.detail === raw) return { text: humanFailure(events, fallbackDisabled) }; // já está na lista de falhas
  return ours && !/\bHTTP \d{3}\b/.test(raw) ? { text: raw } : { text: humanFailure(events, fallbackDisabled), detail: raw };
}

/** Conversas salvas até a 1.6.0 guardavam erros crus no texto e nos avisos. */
function clean(m: Msg): Msg {
  if (m.status === "error") return { ...m, ...explain(m.text, m.events, m.fallbackDisabled) };
  if (m.note?.startsWith("Voz: ")) return { ...m, note: undefined, detail: m.note };
  const voice = m.note?.match(/^A voz não foi gerada: ([\s\S]+)/);
  return voice ? { ...m, note: "A voz não foi gerada.", detail: `Voz: ${voice[1]}` } : m;
}

const readMessages = (key: string): Msg[] =>
  (readJson<(Msg & { image?: boolean })[]>(key) ?? []).map(({ image, ...m }) => (image ? { ...m, slot: "image" as const } : m)).map((m) => (m.status === "pending" ? { ...m, status: "error" as const, text: "A geração foi interrompida antes de terminar." } : m)).map(clean);

/** Conversas e projetos, persistidos no aparelho. Cada conversa tem a sua geração, que continua ao trocar de conversa. */
export class ChatStore {
  private readonly system: () => Pick<AiSystem, "ask" | "settings" | "can">;
  private readonly listeners = new Set<() => void>();
  private readonly chats = new Map<string, Msg[]>();
  private readonly running = new Map<string, AbortController>();
  private lib: Library;
  private storageFull = false;
  private snapshot: ChatSnapshot;

  constructor(system: () => Pick<AiSystem, "ask" | "settings" | "can">) {
    this.system = system;
    this.lib = { activeId: uid(), draftProjectId: null, conversations: [], projects: [], ...readJson<Partial<Library>>(LIBRARY_KEY) };
    const legacy = readMessages(LEGACY_KEY);
    if (legacy.length) {
      const id = uid();
      this.chats.set(id, legacy);
      const conversation = { id, title: toTitle(legacy[0].text), projectId: null, updatedAt: Date.now() };
      this.lib = { ...this.lib, activeId: id, conversations: [conversation, ...this.lib.conversations] };
      if (writeJson(chatKey(id), legacy) && this.saveLibrary()) removeKey(LEGACY_KEY);
    }
    this.snapshot = this.compose();
  }

  readonly subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  readonly getSnapshot = () => this.snapshot;

  private compose(): ChatSnapshot {
    return { ...this.lib, messages: this.load(this.lib.activeId), busy: this.running.has(this.lib.activeId), storageFull: this.storageFull };
  }
  private emit() {
    this.snapshot = this.compose();
    for (const fn of this.listeners) fn();
  }
  private saveLibrary() {
    const ok = writeJson(LIBRARY_KEY, this.lib);
    this.storageFull = !ok;
    return ok;
  }
  private setLibrary(patch: Partial<Library>) {
    this.lib = { ...this.lib, ...patch };
    this.saveLibrary();
    this.emit();
  }
  private load(id: string): Msg[] {
    let msgs = this.chats.get(id);
    if (!msgs) this.chats.set(id, (msgs = readMessages(chatKey(id))));
    return msgs;
  }

  /** Atualiza uma conversa. Durante o streaming não grava: só ao começar e ao terminar. */
  private commit(id: string, msgs: Msg[], persist = true) {
    if (!this.lib.conversations.some((c) => c.id === id)) return; // excluída durante a geração
    this.chats.set(id, msgs);
    if (persist) this.storageFull = !writeJson(chatKey(id), msgs.slice(-STORED_MAX));
    this.emit();
  }
  private patch(id: string, msgId: string, p: Partial<Msg>, persist = true) {
    this.commit(
      id,
      this.load(id).map((m) => (m.id === msgId ? { ...m, ...p } : m)),
      persist
    );
  }

  /** Com `base`, continua uma resposta cortada em vez de começar outra. */
  private async run(id: string, answerId: string, base?: Msg) {
    const ctl = new AbortController();
    this.running.set(id, ctl);
    this.emit();
    const { ask } = this.system();
    let partial = "";
    const failures: FailureEvent[] = [];
    const whole = (more: string) => (base ? joinContinuation(base.text, more) : more);

    const work = async (): Promise<Partial<Msg>> => {
      const own = this.load(id).find((m) => m.id === answerId)?.slot ?? "chat";
      // o que falta de um roteiro ou de uma resposta falada é texto
      const slot = base && (own === "video" || own === "audio") ? "chat" : own;
      const context = buildContext(this.load(id), answerId);
      if (base) context.push({ role: "assistant", content: base.text }, { role: "user", content: CONTINUE });
      const messages = context.some((m) => m.refs) ? await loadMedia(context) : context;
      const r = await ask(messages, ctl.signal, (p) => {
        if (this.running.get(id) !== ctl) return; // já encerrada: nada volta a “tentando…”
        partial = p.phase === "planejar" ? "" : p.text;
        if (p.after && !failures.includes(p.after)) failures.push(p.after);
        this.patch(id, answerId, { phase: p.phase, ai: p.ai.name, model: p.ai.model, option: p.option, text: whole(partial), retryInMs: p.retryInMs, ...(p.after ? { after: p.after } : {}) }, false);
      }, { slot, continuing: !!base });
      const alive = this.lib.conversations.some((c) => c.id === id);
      const keep = async (blob: Blob | undefined) => {
        if (!blob) return undefined;
        const key = uid();
        if (alive) await saveImage(key, blob);
        return key;
      };
      const images = r.images && (await Promise.all(r.images.map((blob) => keep(blob) as Promise<string>)));
      return {
        status: "done",
        text: whole(r.text),
        images,
        video: await keep(r.video),
        audio: (await keep(r.audio)) ?? base?.audio,
        note: r.note ?? base?.note,
        detail: r.detail ?? base?.detail,
        plan: r.plan ?? base?.plan,
        ai: r.ai.name,
        model: r.ai.model,
        option: r.option,
        events: r.events,
        ms: r.totalMs + (base?.ms ?? 0),
        truncatedAt: r.truncated ? (r.limit ?? 0) : undefined,
      };
    };
    // parar encerra na hora, mesmo que a camada de rede não obedeça ao cancelamento
    const stopped = new Promise<never>((_, reject) => ctl.signal.addEventListener("abort", () => reject(ctl.signal.reason), { once: true }));

    let result: Partial<Msg>;
    try {
      result = await Promise.race([work(), stopped]);
    } catch (e) {
      const nobody = { ai: undefined, model: undefined, option: undefined };
      if (base) result = { status: "done", ai: base.ai, model: base.model, option: base.option, text: ctl.signal.aborted ? whole(partial) : base.text, continueError: ctl.signal.aborted ? undefined : errorText(e) };
      else if (ctl.signal.aborted) result = partial ? { status: "done", text: partial, events: failures } : { ...nobody, status: "error", text: "Geração interrompida.", events: failures };
      else {
        const a = e instanceof AnswerError ? e : null;
        result = { ...nobody, status: "error", events: a?.events ?? failures, fallbackDisabled: a?.fallbackDisabled, ...explain(errorText(e), a?.events ?? failures, a?.fallbackDisabled, !!a || (e as Error).name === "Error") };
      }
    }
    this.running.delete(id);
    ctl.abort(); // nada da requisição continua aberto
    this.patch(id, answerId, { phase: undefined, after: undefined, retryInMs: undefined, ...result });
    this.emit();
  }

  readonly send = (raw: string, attachment?: Attachment, draw = false) => {
    const id = this.lib.activeId;
    const { settings, can } = this.system();
    const slot = draw ? "image" : slotFor(settings.slot, attachment ? "" : raw, (attachment?.media ?? []).map((m) => m.type), can);
    const text = raw.trim() || (attachment ? (slot === "audio" && attachment.media ? TRANSCRIBE_REQUEST : "Analise o arquivo anexado.") : "");
    if (!text || this.running.has(id)) return false;
    const known = this.lib.conversations.find((c) => c.id === id);
    const conversation: Conversation = { ...(known ?? { id, title: toTitle(text), projectId: this.lib.draftProjectId }), updatedAt: Date.now() };
    this.setLibrary({ conversations: [conversation, ...this.lib.conversations.filter((c) => c.id !== id)] });
    const answerId = uid();
    this.commit(id, [...this.load(id), { id: uid(), role: "user", text, attachment }, { id: answerId, role: "ai", text: "", status: "pending", slot }]);
    void this.run(id, answerId);
    return true;
  };

  readonly regenerate = (msgId: string, { asText = false } = {}) => {
    const id = this.lib.activeId;
    if (this.running.has(id)) return;
    dropMedia(this.load(id).filter((m) => m.id === msgId));
    this.commit(
      id,
      this.load(id).map((m): Msg => (m.id === msgId ? { id: msgId, role: "ai", text: "", status: "pending", saved: m.saved, slot: asText ? "chat" : m.slot } : m))
    );
    void this.run(id, msgId);
  };

  /** Completa, na mesma mensagem, uma resposta cortada no limite de tokens. */
  readonly continueAnswer = (msgId: string) => {
    const id = this.lib.activeId;
    const base = this.load(id).find((m) => m.id === msgId);
    if (!base || this.running.has(id)) return;
    this.patch(id, msgId, { status: "pending", after: undefined, continueError: undefined }, false);
    void this.run(id, msgId, base);
  };

  readonly stop = () => this.running.get(this.lib.activeId)?.abort();
  readonly stopAll = () => this.running.forEach((c) => c.abort());

  readonly toggleSaved = (msgId: string) => {
    const id = this.lib.activeId;
    const saved = !this.load(id).find((m) => m.id === msgId)?.saved;
    this.patch(id, msgId, { saved });
  };

  /* ---------- conversas ---------- */

  readonly open = (id: string) => this.setLibrary({ activeId: id, draftProjectId: null });

  /** A conversa só entra no histórico quando recebe a primeira mensagem. */
  readonly create = (projectId: string | null = null) => this.setLibrary({ activeId: uid(), draftProjectId: projectId });

  readonly remove = (id: string) => {
    this.running.get(id)?.abort();
    dropMedia(this.load(id));
    const conversations = this.lib.conversations.filter((c) => c.id !== id);
    this.setLibrary({ conversations, ...(id === this.lib.activeId ? { activeId: uid(), draftProjectId: null } : {}) });
    this.chats.delete(id);
    removeKey(chatKey(id));
  };

  /** Apaga todas as conversas; os projetos ficam. */
  readonly clear = () => {
    const ids = this.lib.conversations.map((c) => c.id);
    ids.forEach((id) => dropMedia(this.load(id)));
    this.stopAll();
    this.setLibrary({ conversations: [], activeId: uid(), draftProjectId: null });
    for (const id of ids) {
      this.chats.delete(id);
      removeKey(chatKey(id));
    }
  };

  readonly move = (id: string, projectId: string | null) => this.setLibrary({ conversations: this.lib.conversations.map((c) => (c.id === id ? { ...c, projectId } : c)) });

  /** Respostas salvas em todas as conversas. */
  readonly saved = () => this.lib.conversations.flatMap((c) => this.load(c.id).flatMap((m) => (m.saved && m.status !== "error" ? [{ conversation: c, message: m }] : [])));

  /* ---------- projetos ---------- */

  readonly addProject = (name: string) => {
    const clean = toTitle(name);
    if (clean) this.setLibrary({ projects: [...this.lib.projects, { id: uid(), name: clean }] });
  };

  /** As conversas do projeto voltam para a lista geral. */
  readonly removeProject = (id: string) =>
    this.setLibrary({
      projects: this.lib.projects.filter((p) => p.id !== id),
      conversations: this.lib.conversations.map((c) => (c.projectId === id ? { ...c, projectId: null } : c)),
      draftProjectId: this.lib.draftProjectId === id ? null : this.lib.draftProjectId,
    });
}
