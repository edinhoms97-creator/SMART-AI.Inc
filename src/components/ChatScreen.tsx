import { useEffect, useRef, useState } from "react";
import type { AiSystem } from "../state/useAiSystem";
import { activeSkill } from "../state/settings";
import { useChat, type Attachment } from "../state/useChat";
import type { ScreenNav } from "../state/useScreenNav";
import { cn } from "../utils/cn";
import { matches } from "../utils/search";
import { startDictation } from "../utils/speech";
import { AnswerCard } from "./AnswerCard";
import { ClipIcon, CloseIcon, MenuIcon, MicIcon, SearchIcon, SendIcon, StopIcon } from "./icons";
import { StatusBar } from "./Phone";
import { Sheet, Toast, useToast } from "./ui";

const EXAMPLES = [
  { label: "Gerar código", prompt: "Gerar código para chamar o Ollama local via API" },
  { label: "Análise de logs", prompt: "Como fazer a análise de logs do Ollama local?" },
  { label: "Comentar módulo Python", prompt: "Mostre como comentar um módulo Python com docstrings, com um exemplo" },
];

const AVATAR = "https://images.pexels.com/photos/16160809/pexels-photo-16160809.jpeg?auto=compress&cs=tinysrgb&dpr=2&h=120&w=160&fit=crop";
const ATTACHMENT_MAX = 60_000; // caracteres

export const HEADER_STYLE = {
  background:
    "radial-gradient(120% 90% at 85% 0%, rgba(214,232,222,.75) 0%, rgba(214,232,222,0) 55%), radial-gradient(90% 80% at 0% 100%, rgba(235,230,245,.7) 0%, rgba(235,230,245,0) 60%), linear-gradient(160deg,#fdfdfd 0%,#f3f4f2 55%,#eaeeea 100%)",
  boxShadow: "0 12px 30px -10px rgba(0,0,0,.7), inset 0 -1px 0 rgba(255,255,255,.9)",
};

const ROUTE_DOT = { local: "#3dbf6b", cloud: "#3dbf6b", fallback: "#e5a93d", offline: "#8a8a8f" };

export function ChatScreen({ system, nav, bleed }: { system: AiSystem; nav: ScreenNav; bleed: boolean }) {
  const { messages, busy, send, regenerate, stop, toggleSaved, clear } = useChat(system);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stopDictation = useRef<(() => void) | null>(null);
  const exampleTimer = useRef<number | undefined>(undefined);
  const { msg: toast, show } = useToast();

  useEffect(
    () => () => {
      window.clearTimeout(exampleTimer.current);
      stopDictation.current?.();
    },
    []
  );

  // ao abrir, já mostra o fim da conversa salva; depois acompanha cada nova resposta
  const firstRender = useRef(true);
  useEffect(() => {
    const el = lastRef.current;
    if (el && bodyRef.current) bodyRef.current.scrollTo({ top: el.offsetTop - 14, behavior: firstRender.current ? "auto" : "smooth" });
    firstRender.current = false;
  }, [messages.length]);

  const submit = (text: string) => {
    if (busy) return stop();
    stopDictation.current?.();
    if (!send(text, attachment ?? undefined)) return;
    setInput("");
    setAttachment(null);
    setQuery(null);
  };

  const pickExample = (prompt: string) => {
    if (busy) return show("Aguarde a resposta atual");
    setInput(prompt);
    inputRef.current?.focus({ preventScroll: true });
    window.clearTimeout(exampleTimer.current);
    exampleTimer.current = window.setTimeout(() => submit(prompt), 450);
  };

  const attach = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > ATTACHMENT_MAX * 4) return show("Arquivo grande demais (máx. 60 mil caracteres)");
    const content = await file.text().catch(() => null);
    if (content === null || content.includes("\u0000")) return show("Só arquivos de texto são aceitos");
    if (content.length > ATTACHMENT_MAX) return show("Arquivo grande demais (máx. 60 mil caracteres)");
    setAttachment({ name: file.name, content });
  };

  const dictate = () => {
    if (listening) return stopDictation.current?.();
    const base = input ? `${input} ` : "";
    const stopFn = startDictation({
      onText: (t) => setInput(base + t),
      onEnd: (error) => {
        setListening(false);
        stopDictation.current = null;
        if (error) show(error);
      },
    });
    if (!stopFn) return show("Ditado não suportado aqui. Use o microfone do teclado");
    stopDictation.current = stopFn;
    setListening(true);
  };

  const configure = () => (bleed ? nav.openSettings() : show("Configure no Painel ao lado"));
  const { active, route, settings } = system;
  const visible = query ? messages.filter((m) => matches(query, m.text, m.attachment?.name, m.model)) : messages;
  const saved = messages.filter((m) => m.saved);

  return (
    <div className="relative h-full w-full bg-[#121213] text-white">
      {/* ======== HEADER (light glass) ======== */}
      <header className="absolute inset-x-0 top-0 z-20 h-[calc(196px+var(--shift))] rounded-b-[38px]" style={HEADER_STYLE}>
        <StatusBar tone="dark" />

        <button
          aria-label={bleed ? "Abrir Painel de Controle" : "Menu"}
          onClick={() => (bleed ? nav.openSettings() : show("O Painel está aberto ao lado"))}
          className="absolute left-4 top-[calc(54px+var(--shift))] flex h-[30px] w-[54px] items-center justify-center rounded-full bg-[#5b5b5e] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.18)] transition active:scale-95 hover:bg-[#666669]"
        >
          <MenuIcon size={17} />
        </button>

        <button
          aria-label="Perfil e conversa"
          onClick={() => {
            setConfirmClear(false);
            nav.openSheet("perfil");
          }}
          className="absolute right-4 top-[calc(54px+var(--shift))] h-[30px] w-[53px] overflow-hidden rounded-full border border-black/10 bg-[#cfd3d0] transition active:scale-95"
        >
          <img src={AVATAR} alt="" className="h-full w-full object-cover object-top" onError={(e) => (e.currentTarget.style.display = "none")} />
        </button>

        {query === null ? (
          <h1 className="absolute left-4 top-[calc(104px+var(--shift))] text-[26px] font-bold leading-[34px] tracking-[-0.025em] text-[#0e0e10]">
            Assistente IA
          </h1>
        ) : (
          <input
            autoFocus
            aria-label="Buscar na conversa"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery(null)}
            placeholder="Buscar na conversa"
            className="absolute left-4 right-[79px] top-[calc(108px+var(--shift))] h-[30px] rounded-full border border-black/10 bg-white/60 px-3 text-[13px] text-[#0e0e10] outline-none placeholder:text-[#8a8a8f]"
          />
        )}

        <button
          aria-label={query === null ? "Buscar" : "Fechar busca"}
          onClick={() => setQuery(query === null ? "" : null)}
          className="absolute right-4 top-[calc(108px+var(--shift))] flex h-[30px] w-[53px] items-center justify-center rounded-full bg-[#5b5b5e] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.18)] transition active:scale-95 hover:bg-[#666669]"
        >
          {query === null ? <SearchIcon size={16} /> : <CloseIcon size={16} />}
        </button>

        <div className="absolute inset-x-4 top-[calc(147px+var(--shift))] flex items-center gap-[9px]">
          <span className="shrink-0 text-[14px] leading-[24px] text-[#6c6c71]">Modelo Ativo</span>
          <span
            className="flex h-[24px] min-w-0 items-center gap-[6px] rounded-full border border-black/[0.1] bg-white/60 px-[10px] text-[12px] font-medium text-[#2a2a2d] backdrop-blur"
            style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.9)" }}
          >
            <span className="h-[7px] w-[7px] shrink-0 rounded-full transition-colors" style={{ background: ROUTE_DOT[route] }} />
            <span className="truncate">{active?.label ?? "Nenhum"}</span>
          </span>
        </div>
      </header>

      {/* ======== BODY ======== */}
      <div ref={bodyRef} className="no-scrollbar absolute inset-x-0 bottom-0 top-[calc(196px+var(--shift))] overflow-y-auto px-4 pb-[calc(96px+var(--lift))] pt-5">
        <div className="relative space-y-3">
          {visible.map((m, i) => (
            <div key={m.id} ref={i === visible.length - 1 ? lastRef : undefined} className="animate-[fadeUp_.35s_ease-out]">
              {m.role === "user" ? (
                <div className="ml-auto w-fit max-w-[243px] whitespace-pre-wrap rounded-[16px] bg-[#252527] px-[13px] py-[12px] text-[14px] leading-[20px] text-[#ececee] [overflow-wrap:anywhere]">
                  {m.text}
                  {m.attachment && <span className="mt-1 block text-[11px] leading-[15px] text-[#86868b]">Anexo: {m.attachment.name}</span>}
                </div>
              ) : (
                <AnswerCard
                  m={m}
                  onRegen={() => regenerate(m.id)}
                  onSave={() => {
                    toggleSaved(m.id);
                    show(m.saved ? "Removido dos salvos" : "Resposta salva");
                  }}
                  onEnableFallback={() => {
                    system.update({ autoFallback: true });
                    show("Auto-Fallback ativado");
                    // espera o estado novo chegar à fila antes de repetir
                    window.setTimeout(() => regenerate(m.id), 0);
                  }}
                  onConfigure={configure}
                />
              )}
            </div>
          ))}
          {query && !visible.length && <p className="py-2 text-center text-[12px] text-[#86868b]">Nada encontrado na conversa</p>}

          {/* Exemplos de prompts */}
          {!query && (
            <section className="rounded-[14px] border border-white/[0.07] bg-[#1b1b1d] px-[13px] pb-1 pt-[13px]" style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.04)" }}>
              <h2 className="text-[13.5px] font-semibold leading-[18px] text-[#efeff1]">Exemplos de prompts</h2>
              <ul className="mt-1">
                {EXAMPLES.map((ex, i) => (
                  <li key={ex.label} className={cn(i < EXAMPLES.length - 1 && "border-b border-white/[0.08]")}>
                    <button
                      onClick={() => pickExample(ex.prompt)}
                      className="flex h-[36px] w-full items-center text-left text-[13.5px] text-[#d2d2d5] transition hover:text-white active:opacity-70"
                    >
                      {ex.label}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      {/* bottom fade */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[calc(84px+var(--lift))] bg-gradient-to-t from-[#121213] via-[#121213]/85 to-transparent" />

      {/* ======== INPUT BAR ======== */}
      {attachment && (
        <div className="absolute bottom-[calc(68px+var(--lift))] left-4 z-20 flex max-w-[80%] items-center gap-2 rounded-full border border-white/[0.12] bg-[#2a2a2c] py-1 pl-3 pr-1.5 text-[11px] text-[#d6d6d9]">
          <span className="truncate">{attachment.name}</span>
          <button type="button" aria-label="Remover anexo" onClick={() => setAttachment(null)} className="flex h-[18px] w-[18px] shrink-0 items-center justify-center text-[#a5a5aa]">
            <CloseIcon size={12} />
          </button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
        className="absolute inset-x-4 bottom-[calc(21px+var(--lift))] z-20 flex h-[41px] items-center rounded-full border border-white/[0.12] pl-[13px] pr-[6px] backdrop-blur-xl"
        style={{ background: "linear-gradient(180deg,rgba(255,255,255,.11),rgba(255,255,255,.06))", boxShadow: "0 8px 24px -8px rgba(0,0,0,.8), inset 0 1px 0 rgba(255,255,255,.08)" }}
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={listening ? "Ouvindo…" : "Pergunte qualquer coisa..."}
          enterKeyHint="send"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-[#7d7d82]"
        />
        <button
          type="button"
          aria-label={listening ? "Parar ditado" : "Microfone"}
          onClick={dictate}
          className={cn("flex h-[28px] w-[26px] items-center justify-center transition hover:text-white active:scale-90", listening ? "text-[#9fdcb6]" : "text-[#a5a5aa]")}
        >
          <MicIcon size={17} />
        </button>
        <button type="button" aria-label="Anexar" onClick={() => fileRef.current?.click()} className="mr-[6px] flex h-[28px] w-[26px] items-center justify-center text-[#a5a5aa] transition hover:text-white active:scale-90">
          <ClipIcon size={17} />
        </button>
        <input
          ref={fileRef}
          type="file"
          hidden
          aria-label="Arquivo de texto"
          onChange={(e) => {
            void attach(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          type="submit"
          aria-label={busy ? "Parar" : "Enviar"}
          className={cn(
            "flex h-[28px] w-[28px] items-center justify-center rounded-full bg-white text-[#111] shadow-[0_2px_8px_rgba(0,0,0,.4)] transition active:scale-90",
            !busy && !input.trim() && "opacity-90"
          )}
        >
          {busy ? <StopIcon size={14} /> : <SendIcon size={14} className="-translate-x-[0.5px] translate-y-[0.5px]" />}
        </button>
      </form>

      <Toast msg={toast} bottom={74} />

      {nav.sheet === "perfil" && (
        <Sheet title="Conversa" onClose={nav.back}>
          <dl className="space-y-[6px] text-[12px]">
            {[
              ["Skill ativa", activeSkill(settings).name + (settings.twoPass ? " · dupla passagem" : "")],
              ["Mensagens", String(messages.length)],
              ["Fila", system.queue.map((t) => t.model).join(" → ") || "nenhum provedor"],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="shrink-0 text-[#8d8d92]">{k}</dt>
                <dd className="min-w-0 text-right text-[#f1f1f3] [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
          </dl>
          {saved.length > 0 && (
            <div className="mt-3">
              <h3 className="text-[11px] text-[#8d8d92]">Respostas salvas</h3>
              <ul className="divide-y divide-white/[0.08]">
                {saved.map((m) => (
                  <li key={m.id}>
                    <button
                      className="block w-full truncate py-[8px] text-left text-[12.5px] text-[#d2d2d5]"
                      onClick={() => {
                        setQuery(m.text.slice(0, 40));
                        nav.back();
                      }}
                    >
                      {m.text}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-4 space-y-2">
            <button
              disabled={!messages.length}
              onClick={() => {
                if (!confirmClear) return setConfirmClear(true);
                clear();
                nav.back();
              }}
              className={cn(
                "h-[36px] w-full rounded-full border bg-[#232325] text-[12.5px] transition active:scale-[.98] disabled:opacity-50",
                confirmClear ? "border-[#c9806a]/40 text-[#d99a86]" : "border-white/[0.1] text-[#d6d6d9]"
              )}
            >
              {confirmClear ? `Apagar ${messages.length} mensagens${saved.length ? ", inclusive as salvas" : ""}?` : "Nova conversa"}
            </button>
            <button
              onClick={() => {
                system.update({ onboarded: false });
                nav.back();
              }}
              className="h-[36px] w-full rounded-full border border-white/[0.1] bg-[#232325] text-[12.5px] text-[#d6d6d9] transition active:scale-[.98]"
            >
              Refazer configuração inicial
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
