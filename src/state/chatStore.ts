import { AnswerError, type Phase } from "../ai/engine";
import type { ChatMessage, FailureEvent } from "../ai/types";
import { readJson, removeKey, writeJson } from "../utils/storage";
import { activeSkill } from "./settings";
import { errorText, type AiSystem } from "./useAiSystem";

export interface Attachment {
  name: string;
  content: string;
}

export interface Msg {
  id: string;
  role: "user" | "ai";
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
  events?: FailureEvent[];
  skill?: string;
  ms?: number;
  /** Cortada neste teto de tokens. */
  truncatedAt?: number;
  fallbackDisabled?: boolean;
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

const toContent = (m: Msg) => (m.attachment ? `${m.text}\n\nArquivo "${m.attachment.name}":\n\`\`\`\n${m.attachment.content}\n\`\`\`` : m.text);

/** Histórico enviado ao modelo: só trocas concluídas, mais o pedido atual. */
export function buildContext(msgs: Msg[], answerId: string): ChatMessage[] {
  const end = msgs.findIndex((m) => m.id === answerId);
  const before = msgs.slice(0, end);
  return before
    .filter((m, i) => m.status === "done" || (m.role === "user" && (i === before.length - 1 || before[i + 1].status === "done")))
    .slice(-CONTEXT_MAX)
    .map((m) => ({ role: m.role === "ai" ? "assistant" : "user", content: toContent(m) }));
}

const readMessages = (key: string): Msg[] =>
  (readJson<Msg[]>(key) ?? []).map((m) => (m.status === "pending" ? { ...m, status: "error", text: "A geração foi interrompida antes de terminar." } : m));

/** Conversas e projetos, persistidos no aparelho. Cada conversa tem a sua geração, que continua ao trocar de conversa. */
export class ChatStore {
  private readonly system: () => Pick<AiSystem, "ask" | "settings">;
  private readonly listeners = new Set<() => void>();
  private readonly chats = new Map<string, Msg[]>();
  private readonly running = new Map<string, AbortController>();
  private lib: Library;
  private storageFull = false;
  private snapshot: ChatSnapshot;

  constructor(system: () => Pick<AiSystem, "ask" | "settings">) {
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

  private async run(id: string, answerId: string) {
    const ctl = new AbortController();
    this.running.set(id, ctl);
    this.emit();
    const { settings, ask } = this.system();
    const skill = activeSkill(settings).name;
    let partial = "";
    let result: Partial<Msg>;
    try {
      const r = await ask(buildContext(this.load(id), answerId), ctl.signal, (p) => {
        partial = p.phase === "planejar" ? "" : p.text;
        this.patch(id, answerId, { phase: p.phase, ai: p.ai.name, text: partial, retryInMs: p.retryInMs, ...(p.after ? { after: p.after } : {}) }, false);
      });
      result = {
        status: "done",
        text: r.text,
        plan: r.plan,
        ai: r.ai.name,
        model: r.ai.model,
        events: r.events,
        ms: r.totalMs,
        truncatedAt: r.truncated ? r.ai.maxTokens : undefined,
        skill,
      };
    } catch (e) {
      if (ctl.signal.aborted) result = partial ? { status: "done", text: partial, skill } : { status: "error", text: "Geração interrompida." };
      else {
        const a = e instanceof AnswerError ? e : null;
        result = { status: "error", text: errorText(e), events: a?.events, fallbackDisabled: a?.fallbackDisabled };
      }
    }
    this.running.delete(id);
    this.patch(id, answerId, result);
  }

  readonly send = (raw: string, attachment?: Attachment) => {
    const id = this.lib.activeId;
    const text = raw.trim() || (attachment ? "Analise o arquivo anexado." : "");
    if (!text || this.running.has(id)) return false;
    const known = this.lib.conversations.find((c) => c.id === id);
    const conversation: Conversation = { ...(known ?? { id, title: toTitle(text), projectId: this.lib.draftProjectId }), updatedAt: Date.now() };
    this.setLibrary({ conversations: [conversation, ...this.lib.conversations.filter((c) => c.id !== id)] });
    const answerId = uid();
    this.commit(id, [...this.load(id), { id: uid(), role: "user", text, attachment }, { id: answerId, role: "ai", text: "", status: "pending" }]);
    void this.run(id, answerId);
    return true;
  };

  readonly regenerate = (msgId: string) => {
    const id = this.lib.activeId;
    if (this.running.has(id)) return;
    this.commit(
      id,
      this.load(id).map((m): Msg => (m.id === msgId ? { id: msgId, role: "ai", text: "", status: "pending", saved: m.saved } : m))
    );
    void this.run(id, msgId);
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
    const conversations = this.lib.conversations.filter((c) => c.id !== id);
    this.setLibrary({ conversations, ...(id === this.lib.activeId ? { activeId: uid(), draftProjectId: null } : {}) });
    this.chats.delete(id);
    removeKey(chatKey(id));
  };

  /** Apaga todas as conversas; os projetos ficam. */
  readonly clear = () => {
    const ids = this.lib.conversations.map((c) => c.id);
    this.stopAll();
    this.setLibrary({ conversations: [], activeId: uid(), draftProjectId: null });
    for (const id of ids) {
      this.chats.delete(id);
      removeKey(chatKey(id));
    }
  };

  readonly move = (id: string, projectId: string | null) => this.setLibrary({ conversations: this.lib.conversations.map((c) => (c.id === id ? { ...c, projectId } : c)) });

  /** Respostas salvas em todas as conversas. */
  readonly saved = () => this.lib.conversations.flatMap((c) => this.load(c.id).flatMap((m) => (m.saved ? [{ conversation: c, message: m }] : [])));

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
