import { useCallback, useEffect, useRef, useState } from "react";
import { AnswerError, type Phase } from "../ai/engine";
import type { ChatMessage, FailureEvent } from "../ai/types";
import { readJson, writeJson } from "../utils/storage";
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
  plan?: string;
  model?: string;
  label?: string;
  events?: FailureEvent[];
  skill?: string;
  ms?: number;
  fallbackDisabled?: boolean;
  saved?: boolean;
}

const KEY = "assistente-ia/chat";
const STORED_MAX = 100;
const CONTEXT_MAX = 20;

let seq = 0;
const uid = () => `${Date.now().toString(36)}-${seq++}`;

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

function loadMessages(): Msg[] {
  return (readJson<Msg[]>(KEY) ?? []).map((m) =>
    m.status === "pending" ? { ...m, status: "error", text: "A geração foi interrompida antes de terminar." } : m
  );
}

export function useChat(system: AiSystem) {
  const [messages, setMessages] = useState<Msg[]>(loadMessages);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const sysRef = useRef(system);
  sysRef.current = system;
  const running = useRef<AbortController | null>(null);

  const busy = messages.some((m) => m.status === "pending");
  // não grava a cada trecho do stream: só ao começar e ao terminar
  useEffect(() => void writeJson(KEY, messagesRef.current.slice(-STORED_MAX)), [messages.length, busy]);
  useEffect(() => () => running.current?.abort(), []);

  const patch = useCallback((id: string, p: Partial<Msg>) => setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, ...p } : m))), []);

  const run = useCallback(
    async (id: string, all: Msg[]) => {
      const ctl = new AbortController();
      running.current = ctl;
      const skill = activeSkill(sysRef.current.settings).name;
      let partial = "";
      try {
        const r = await sysRef.current.ask(buildContext(all, id), ctl.signal, (p) => {
          partial = p.phase === "planejar" ? "" : p.text;
          patch(id, { phase: p.phase, label: p.target.label, text: partial, ...(p.after ? { after: p.after } : {}) });
        });
        patch(id, { status: "done", text: r.text, plan: r.plan, model: r.target.model, label: r.target.label, events: r.events, ms: r.totalMs, skill });
      } catch (e) {
        if (ctl.signal.aborted) {
          patch(id, partial ? { status: "done", text: partial, skill } : { status: "error", text: "Geração interrompida." });
        } else {
          const a = e instanceof AnswerError ? e : null;
          patch(id, { status: "error", text: errorText(e), events: a?.events, fallbackDisabled: a?.fallbackDisabled });
        }
      } finally {
        if (running.current === ctl) running.current = null;
      }
    },
    [patch]
  );

  const send = useCallback(
    (raw: string, attachment?: Attachment) => {
      const text = raw.trim() || (attachment ? "Analise o arquivo anexado." : "");
      if (!text || running.current) return false;
      const aid = uid();
      const next: Msg[] = [
        ...messagesRef.current,
        { id: uid(), role: "user", text, attachment },
        { id: aid, role: "ai", text: "", status: "pending" },
      ];
      setMessages(next);
      void run(aid, next);
      return true;
    },
    [run]
  );

  const regenerate = useCallback(
    (id: string) => {
      if (running.current) return;
      const next = messagesRef.current.map((m): Msg => (m.id === id ? { id, role: "ai", text: "", status: "pending", saved: m.saved } : m));
      setMessages(next);
      void run(id, next);
    },
    [run]
  );

  const stop = useCallback(() => running.current?.abort(), []);
  const toggleSaved = useCallback((id: string) => setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, saved: !m.saved } : m))), []);
  const clear = useCallback(() => {
    running.current?.abort();
    setMessages([]);
  }, []);

  return { messages, busy, send, regenerate, stop, toggleSaved, clear };
}
