import { useState } from "react";
import type { ChatStore, Conversation, Project } from "../state/chatStore";
import { cn } from "../utils/cn";
import { CloseIcon, MoreIcon, PlusIcon } from "./icons";
import { Chip, FIELD, PrimaryButton, useEscape } from "./ui";

const LABEL = "text-[11px] font-medium text-[#8d8d92]";
const LINK = "-m-2 p-2 text-[11px] text-[#bcbcc1] transition hover:text-white";

function when(at: number) {
  const d = new Date(at);
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

interface Props {
  store: ChatStore;
  activeId: string;
  conversations: Conversation[];
  projects: Project[];
  onClose: () => void;
  /** Abre a busca na conversa com o trecho da resposta salva. */
  onFind: (text: string) => void;
}

/** Menu lateral: conversas recentes, projetos e respostas salvas. */
export function HistoryDrawer({ store, activeId, conversations, projects, onClose, onFind }: Props) {
  useEscape(onClose);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [newProject, setNewProject] = useState<string | null>(null);
  const saved = store.saved();

  /** Pede um segundo toque antes de apagar. */
  const confirmThen = (id: string, action: () => void) => {
    if (confirming !== id) return setConfirming(id);
    setConfirming(null);
    action();
  };
  const go = (action: () => void) => {
    action();
    onClose();
  };

  const row = (c: Conversation) => (
    <li key={c.id}>
      <div className={cn("flex items-center rounded-[10px] pl-[10px]", c.id === activeId && "bg-white/[0.08]")}>
        <button type="button" aria-current={c.id === activeId || undefined} onClick={() => go(() => store.open(c.id))} className="min-w-0 flex-1 py-[8px] text-left">
          <span className="block truncate text-[13px] leading-[17px] text-[#ececee]">{c.title}</span>
          <span className="block text-[10.5px] leading-[14px] text-[#7e7e83]">{when(c.updatedAt)}</span>
        </button>
        <button
          type="button"
          aria-label={`Opções: ${c.title}`}
          aria-expanded={expanded === c.id}
          onClick={() => {
            setExpanded(expanded === c.id ? null : c.id);
            setConfirming(null);
          }}
          className="flex h-[36px] w-[34px] shrink-0 items-center justify-center text-[#a5a5aa]"
        >
          <MoreIcon size={16} />
        </button>
      </div>
      {expanded === c.id && (
        <div className="flex flex-wrap gap-[6px] px-[10px] pb-[8px] pt-[4px]">
          {projects
            .filter((p) => p.id !== c.projectId)
            .map((p) => (
              <Chip key={p.id} onClick={() => store.move(c.id, p.id)}>
                <span className="max-w-[150px] truncate">Mover para {p.name}</span>
              </Chip>
            ))}
          {c.projectId && <Chip onClick={() => store.move(c.id, null)}>Tirar do projeto</Chip>}
          <Chip active={confirming === c.id} onClick={() => confirmThen(c.id, () => store.remove(c.id))}>
            {confirming === c.id ? "Confirmar exclusão" : "Excluir"}
          </Chip>
        </div>
      )}
    </li>
  );

  const known = new Set(projects.map((p) => p.id));
  const loose = conversations.filter((c) => !c.projectId || !known.has(c.projectId));

  return (
    <div className="absolute inset-0 z-[45] bg-black/60" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Conversas"
        className="flex h-full w-[86%] animate-[slideIn_.22s_ease-out] flex-col rounded-r-[24px] border-r border-white/[0.12] bg-[#1b1b1d] pt-[calc(52px+var(--shift))]"
      >
        <div className="flex shrink-0 items-center justify-between px-4">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#f5f5f7]">Conversas</h2>
          <button type="button" aria-label="Fechar" onClick={onClose} className="-mr-2 flex h-[34px] w-[34px] items-center justify-center text-[#bcbcc1]">
            <CloseIcon size={16} />
          </button>
        </div>
        <div className="shrink-0 px-4 pb-[14px] pt-[8px]">
          <PrimaryButton onClick={() => go(() => store.create())}>
            <PlusIcon size={14} strokeWidth={2.2} />
            <span className="ml-[6px]">Nova conversa</span>
          </PrimaryButton>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 space-y-[18px] overflow-y-auto px-4 pb-[calc(24px+var(--lift))]">
          <section>
            <div className="flex items-center justify-between">
              <h3 className={LABEL}>Projetos</h3>
              <button type="button" onClick={() => setNewProject(newProject === null ? "" : null)} className={LINK}>
                {newProject === null ? "Novo projeto" : "Cancelar"}
              </button>
            </div>
            {newProject !== null && (
              <form
                className="mt-[6px] flex items-center gap-[6px]"
                onSubmit={(e) => {
                  e.preventDefault();
                  store.addProject(newProject);
                  setNewProject(null);
                }}
              >
                <input autoFocus aria-label="Nome do projeto" value={newProject} onChange={(e) => setNewProject(e.target.value)} placeholder="Nome do projeto" className={FIELD} />
                <button type="submit" disabled={!newProject.trim()} className="h-[36px] shrink-0 rounded-[8px] border border-white/[0.1] bg-[#232325] px-3 text-[12px] text-[#f1f1f3] disabled:opacity-50">
                  Criar
                </button>
              </form>
            )}
            {!projects.length && newProject === null && <p className="mt-[4px] text-[11px] leading-[15px] text-[#7e7e83]">Agrupe conversas do mesmo assunto.</p>}
            {projects.map((p) => {
              const items = conversations.filter((c) => c.projectId === p.id);
              return (
                <details key={p.id} open={items.some((c) => c.id === activeId)} className="mt-[4px]">
                  <summary className="cursor-pointer truncate py-[7px] text-[13px] text-[#ececee]">
                    {p.name} <span className="text-[11px] text-[#7e7e83]">({items.length})</span>
                  </summary>
                  <div className="border-l border-white/[0.12] pl-[6px]">
                    <ul>{items.map(row)}</ul>
                    <div className="flex flex-wrap gap-[6px] py-[6px] pl-[4px]">
                      <Chip onClick={() => go(() => store.create(p.id))}>Nova conversa aqui</Chip>
                      <Chip active={confirming === p.id} onClick={() => confirmThen(p.id, () => store.removeProject(p.id))}>
                        {confirming === p.id ? "Confirmar (mantém conversas)" : "Excluir projeto"}
                      </Chip>
                    </div>
                  </div>
                </details>
              );
            })}
          </section>

          <section>
            <h3 className={LABEL}>Recentes</h3>
            {loose.length ? <ul className="-mx-[10px] mt-[4px]">{loose.map(row)}</ul> : <p className="mt-[4px] text-[11px] leading-[15px] text-[#7e7e83]">Nenhuma conversa ainda.</p>}
          </section>

          {saved.length > 0 && (
            <section>
              <h3 className={LABEL}>Respostas salvas</h3>
              <ul className="divide-y divide-white/[0.08]">
                {saved.map(({ conversation, message }) => (
                  <li key={message.id}>
                    <button
                      type="button"
                      className="block w-full truncate py-[8px] text-left text-[12.5px] text-[#d2d2d5]"
                      onClick={() =>
                        go(() => {
                          store.open(conversation.id);
                          onFind(message.text.slice(0, 40));
                        })
                      }
                    >
                      {message.text || "Imagem gerada"}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {conversations.length > 0 && (
            <button type="button" onClick={() => confirmThen("tudo", store.clear)} className="w-full py-[6px] text-[12px] text-[#d99a86]">
              {confirming === "tudo" ? `Confirmar: apagar ${conversations.length} ${conversations.length === 1 ? "conversa" : "conversas"}` : "Apagar todas as conversas"}
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
