import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FALLBACK_DELAY_MS, requestAnswer } from "../state/aiRequest";
import type { AiSystem, Route } from "../state/useAiSystem";
import { cn } from "../utils/cn";
import {
  AlertIcon,
  BookmarkIcon,
  CheckIcon,
  ClipIcon,
  CopyIcon,
  MenuIcon,
  MicIcon,
  RefreshIcon,
  SearchIcon,
  SendIcon,
} from "./icons";
import { StatusBar } from "./Phone";
import { Toast, useToast } from "./ui";

interface Msg {
  id: number;
  role: "user" | "ai";
  text?: string;
  prompt?: string;
  status?: "pending" | "done";
  intro?: string;
  bullets?: string[];
  code?: string;
  route?: Route;
  /** o nó local falhou e a resposta está sendo pedida ao Gemini */
  redirecting?: boolean;
  model?: string;
  saved?: boolean;
  copied?: boolean;
}

const EXAMPLES = [
  { label: "Gerar código", prompt: "Gerar código para chamar o Ollama local via API" },
  { label: "Análise de logs", prompt: "Análise de logs do Ollama local" },
  { label: "Comentar módulo Python", prompt: "Comentar módulo Python com docstrings" },
];

const AVATAR = "https://images.pexels.com/photos/16160809/pexels-photo-16160809.jpeg?auto=compress&cs=tinysrgb&dpr=2&h=120&w=160&fit=crop";

function craft(prompt: string): Pick<Msg, "intro" | "bullets" | "code"> {
  const p = prompt.toLowerCase();
  if (p.includes("código") || p.includes("codigo")) {
    return {
      intro: "Exemplo mínimo de chamada ao Ollama local:",
      code: 'const res = await fetch(\n  "http://localhost:11434/api/generate",\n  { method: "POST", body: JSON.stringify({\n    model: "llama3.1:8b", prompt, stream: true }) }\n);',
      bullets: ["Mantenha stream: true para menor latência percebida", "Reutilize a conexão (keep-alive)"],
    };
  }
  if (p.includes("log")) {
    return {
      intro: "Para analisar os logs do Ollama:",
      bullets: [
        'Filtre por level=WARN e level=ERROR',
        "Confira as camadas offloaded para a GPU",
        "Compare load_duration e eval_duration",
      ],
    };
  }
  if (p.includes("módulo") || p.includes("modulo") || p.includes("comentar")) {
    return {
      intro: "Boas práticas para comentar o módulo:",
      bullets: ["Docstring de módulo com propósito e exemplo", "Type hints em todas as funções públicas", "Comentários só para o “porquê”, não o “o quê”"],
    };
  }
  return {
    intro: "Entendi. Resumo rápido:",
    bullets: ["Defina o objetivo e o contexto da tarefa", "Escolha o modelo local mais leve que resolva", "Use o fallback em API apenas quando necessário"],
  };
}

export function ChatScreen({ system, onMenu }: { system: AiSystem; onMenu?: () => void }) {
  const [messages, setMessages] = useState<Msg[]>([
    { id: 1, role: "user", text: "Como otimizar a latência no Ollama local?" },
    {
      id: 2,
      role: "ai",
      status: "done",
      route: "local",
      model: "Llama 3.1 (Local)",
      prompt: "Como otimizar a latência no Ollama local?",
      intro: "Para otimizar o Ollama local:",
      bullets: ["Use quantização de modelo (Q4_K_M)", "Ative offload para GPU", "Habilite fallback automático se necessário"],
    },
  ]);
  const [input, setInput] = useState("");
  const idRef = useRef(2);
  const sysRef = useRef(system);
  sysRef.current = system;
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const firstRender = useRef(true);
  const timers = useRef<number[]>([]);
  const abortRef = useRef(new AbortController());
  const { msg: toast, show } = useToast();

  useEffect(() => {
    if (abortRef.current.signal.aborted) abortRef.current = new AbortController();
    return () => {
      abortRef.current.abort();
      timers.current.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const el = lastRef.current;
    if (el && bodyRef.current) bodyRef.current.scrollTo({ top: el.offsetTop - 14, behavior: "smooth" });
  }, [messages.length]);

  const finish = useCallback(async (aid: number, prompt: string, delay: number) => {
    const signal = abortRef.current.signal;
    const patch = (p: Partial<Msg>) => setMessages((ms) => ms.map((m) => (m.id === aid ? { ...m, ...p } : m)));
    try {
      const answer = await requestAnswer({
        getSystem: () => sysRef.current,
        delay,
        signal,
        onRedirect: () => patch({ redirecting: true }),
      });
      const body: Partial<Msg> =
        answer.route === "offline"
          ? { intro: "Nó local indisponível e o Auto-Fallback está desativado.", bullets: undefined, code: undefined }
          : { bullets: undefined, code: undefined, ...craft(prompt) };
      patch({ ...body, ...answer, status: "done", redirecting: false });
    } catch (e) {
      if (!signal.aborted) throw e; // cancelado ao desmontar a tela
    }
  }, []);

  const send = useCallback(
    (text: string) => {
      const t = text.trim();
      if (!t) return;
      const uid = ++idRef.current;
      const aid = ++idRef.current;
      setMessages((ms) => [
        ...ms,
        { id: uid, role: "user", text: t },
        { id: aid, role: "ai", status: "pending", prompt: t },
      ]);
      setInput("");
      void finish(aid, t, sysRef.current.route === "fallback" ? FALLBACK_DELAY_MS : 1200);
    },
    [finish]
  );

  const pickExample = (prompt: string) => {
    setInput(prompt);
    inputRef.current?.focus({ preventScroll: true });
    const t = window.setTimeout(() => send(prompt), 450);
    timers.current.push(t);
  };

  const regenerate = (m: Msg) => {
    if (!m.prompt) return;
    setMessages((ms) => ms.map((x) => (x.id === m.id ? { ...x, status: "pending", copied: false } : x)));
    void finish(m.id, m.prompt, sysRef.current.route === "fallback" ? FALLBACK_DELAY_MS : 1100);
  };

  const copy = (m: Msg) => {
    const txt = [m.intro, ...(m.bullets ?? []).map((b) => `• ${b}`), m.code].filter(Boolean).join("\n");
    navigator.clipboard?.writeText(txt).catch(() => undefined);
    setMessages((ms) => ms.map((x) => (x.id === m.id ? { ...x, copied: true } : x)));
    const t = window.setTimeout(() => setMessages((ms) => ms.map((x) => (x.id === m.id ? { ...x, copied: false } : x))), 1500);
    timers.current.push(t);
  };

  const save = (m: Msg) => {
    setMessages((ms) => ms.map((x) => (x.id === m.id ? { ...x, saved: !x.saved } : x)));
    show(m.saved ? "Removido dos salvos" : "Resposta salva");
  };

  /* ---------- header chip ---------- */
  const chip =
    system.route === "local" && system.activeLocal
      ? { label: system.activeLocal.label, dot: "#3dbf6b" }
      : system.route === "fallback"
        ? { label: "Gemini 1.5 Pro (API)", dot: "#e5a93d" }
        : { label: "Offline", dot: "#8a8a8f" };

  return (
    <div className="relative h-full w-full bg-[#121213] text-white">
      {/* ======== HEADER (light glass) ======== */}
      <header
        className="absolute inset-x-0 top-0 z-20 h-[calc(196px+var(--shift))] rounded-b-[38px]"
        style={{
          background:
            "radial-gradient(120% 90% at 85% 0%, rgba(214,232,222,.75) 0%, rgba(214,232,222,0) 55%), radial-gradient(90% 80% at 0% 100%, rgba(235,230,245,.7) 0%, rgba(235,230,245,0) 60%), linear-gradient(160deg,#fdfdfd 0%,#f3f4f2 55%,#eaeeea 100%)",
          boxShadow: "0 12px 30px -10px rgba(0,0,0,.7), inset 0 -1px 0 rgba(255,255,255,.9)",
        }}
      >
        <StatusBar tone="dark" />

        <button
          aria-label={onMenu ? "Abrir Painel de Controle" : "Menu"}
          onClick={onMenu ?? (() => show("Menu"))}
          className="absolute left-4 top-[calc(54px+var(--shift))] flex h-[30px] w-[54px] items-center justify-center rounded-full bg-[#5b5b5e] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.18)] transition active:scale-95 hover:bg-[#666669]"
        >
          <MenuIcon size={17} />
        </button>

        <button
          aria-label="Perfil"
          onClick={() => show("Perfil")}
          className="absolute right-4 top-[calc(54px+var(--shift))] h-[30px] w-[53px] overflow-hidden rounded-full border border-black/10 bg-[#cfd3d0] transition active:scale-95"
        >
          <img src={AVATAR} alt="" className="h-full w-full object-cover object-top" onError={(e) => (e.currentTarget.style.display = "none")} />
        </button>

        <h1 className="absolute left-4 top-[calc(104px+var(--shift))] text-[26px] font-bold leading-[34px] tracking-[-0.025em] text-[#0e0e10]">
          Assistente IA
        </h1>

        <button
          aria-label="Buscar"
          onClick={() => show("Busca no histórico")}
          className="absolute right-4 top-[calc(108px+var(--shift))] flex h-[30px] w-[53px] items-center justify-center rounded-full bg-[#5b5b5e] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.18)] transition active:scale-95 hover:bg-[#666669]"
        >
          <SearchIcon size={16} />
        </button>

        <div className="absolute left-4 top-[calc(147px+var(--shift))] flex items-center gap-[9px]">
          <span className="text-[14px] leading-[24px] text-[#6c6c71]">Modelo Ativo</span>
          <span
            className="flex h-[24px] items-center gap-[6px] rounded-full border border-black/[0.1] bg-white/60 px-[10px] text-[12px] font-medium text-[#2a2a2d] backdrop-blur"
            style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.9)" }}
          >
            <span className="h-[7px] w-[7px] rounded-full transition-colors" style={{ background: chip.dot }} />
            {chip.label}
          </span>
        </div>
      </header>

      {/* ======== BODY ======== */}
      <div ref={bodyRef} className="no-scrollbar absolute inset-x-0 bottom-0 top-[calc(196px+var(--shift))] overflow-y-auto px-4 pb-[calc(96px+var(--lift))] pt-5">
        <div className="relative space-y-3">
          {messages.map((m, i) => {
            const isLast = i === messages.length - 1;
            return (
              <div key={m.id} ref={isLast ? lastRef : undefined} className="animate-[fadeUp_.35s_ease-out]">
                {m.role === "user" ? (
                  <div className="ml-auto w-fit max-w-[243px] rounded-[16px] bg-[#252527] px-[13px] py-[12px] text-[14px] leading-[20px] text-[#ececee]">
                    {m.text}
                  </div>
                ) : (
                  <AnswerCard
                    m={m}
                    pendingLabel={system.route === "fallback" || m.redirecting ? "Nó local offline · redirecionando para Gemini…" : "Gerando resposta…"}
                    onCopy={() => copy(m)}
                    onRegen={() => regenerate(m)}
                    onSave={() => save(m)}
                    onEnableFallback={() => {
                      system.setAutoFallback(true);
                      show("Auto-Fallback ativado");
                      regenerate(m);
                    }}
                  />
                )}
              </div>
            );
          })}

          {/* Exemplos de prompts */}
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
        </div>
      </div>

      {/* bottom fade */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[calc(84px+var(--lift))] bg-gradient-to-t from-[#121213] via-[#121213]/85 to-transparent" />

      {/* ======== INPUT BAR ======== */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="absolute inset-x-4 bottom-[calc(21px+var(--lift))] z-20 flex h-[41px] items-center rounded-full border border-white/[0.12] pl-[13px] pr-[6px] backdrop-blur-xl"
        style={{ background: "linear-gradient(180deg,rgba(255,255,255,.11),rgba(255,255,255,.06))", boxShadow: "0 8px 24px -8px rgba(0,0,0,.8), inset 0 1px 0 rgba(255,255,255,.08)" }}
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Pergunte qualquer coisa..."
          className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-[#7d7d82]"
        />
        <button type="button" aria-label="Microfone" onClick={() => show("Entrada por voz indisponível no preview")} className="flex h-[28px] w-[26px] items-center justify-center text-[#a5a5aa] transition hover:text-white active:scale-90">
          <MicIcon size={17} />
        </button>
        <button type="button" aria-label="Anexar" onClick={() => show("Anexar arquivo")} className="mr-[6px] flex h-[28px] w-[26px] items-center justify-center text-[#a5a5aa] transition hover:text-white active:scale-90">
          <ClipIcon size={17} />
        </button>
        <button
          type="submit"
          aria-label="Enviar"
          className={cn(
            "flex h-[28px] w-[28px] items-center justify-center rounded-full bg-white text-[#111] shadow-[0_2px_8px_rgba(0,0,0,.4)] transition active:scale-90",
            !input.trim() && "opacity-90"
          )}
        >
          <SendIcon size={14} className="-translate-x-[0.5px] translate-y-[0.5px]" />
        </button>
      </form>

      <Toast msg={toast} bottom={74} />
    </div>
  );
}

/* ---------- Answer card ---------- */
function AnswerCard({
  m,
  pendingLabel,
  onCopy,
  onRegen,
  onSave,
  onEnableFallback,
}: {
  m: Msg;
  pendingLabel: string;
  onCopy: () => void;
  onRegen: () => void;
  onSave: () => void;
  onEnableFallback: () => void;
}) {
  const offline = m.route === "offline";
  return (
    <div
      className={cn("rounded-[14px] border px-3 pb-[10px] pt-[13px]", offline ? "border-[#c9806a]/30" : "border-white/[0.17]")}
      style={{
        background: offline
          ? "linear-gradient(160deg,rgba(201,128,106,.10),rgba(255,255,255,.03))"
          : "linear-gradient(155deg,rgba(255,255,255,.11) 0%,rgba(255,255,255,.04) 45%,rgba(150,180,165,.09) 100%)",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,.12), 0 10px 24px -14px rgba(0,0,0,.8)",
      }}
    >
      {m.status === "pending" ? (
        <div className="flex items-center gap-2 py-1 text-[12px] text-[#a9a9ae]">
          <span className="flex gap-[3px]">
            {[0, 1, 2].map((d) => (
              <span key={d} className="h-[5px] w-[5px] animate-bounce rounded-full bg-[#cfd5cc]" style={{ animationDelay: `${d * 130}ms` }} />
            ))}
          </span>
          {pendingLabel}
        </div>
      ) : (
        <>
          {m.route === "fallback" && (
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-[#e5a93d]/30 bg-[#e5a93d]/10 px-2 py-[2px] text-[10px] font-medium text-[#e8c786]">
              <span className="h-[5px] w-[5px] rounded-full bg-[#e5a93d]" /> Fallback · {m.model}
            </div>
          )}
          {offline && (
            <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-medium text-[#d99a86]">
              <AlertIcon size={12} /> Sem rota disponível
            </div>
          )}
          <p className="text-[13.5px] leading-[19px] text-[#ececee]">{m.intro}</p>
          {m.bullets && (
            <ul className="mt-[9px] space-y-[6px] pl-2">
              {m.bullets.map((b) => (
                <li key={b} className="flex gap-[11px] text-[13.5px] leading-[19px] text-[#e4e4e7]">
                  <span className="mt-[1px] text-[#bdbdc2]">•</span>
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          )}
          {m.code && (
            <pre className="no-scrollbar mt-2.5 overflow-x-auto rounded-lg border border-white/10 bg-black/40 p-2.5 font-mono text-[10px] leading-[15px] text-[#cfd5cc]">
              {m.code}
            </pre>
          )}
          <div className="mt-[10px] flex flex-wrap items-center gap-[6px]">
            {offline ? (
              <Chip icon={<CheckIcon size={11} />} onClick={onEnableFallback}>
                Ativar Auto-Fallback
              </Chip>
            ) : (
              <>
                <Chip icon={m.copied ? <CheckIcon size={11} /> : <CopyIcon size={11} />} onClick={onCopy}>
                  {m.copied ? "Copiado" : "Copiar"}
                </Chip>
                <Chip icon={<RefreshIcon size={11} />} onClick={onRegen}>
                  Regerar
                </Chip>
                <Chip icon={<BookmarkIcon size={11} fill={m.saved ? "currentColor" : "none"} />} onClick={onSave} active={m.saved}>
                  {m.saved ? "Salvo" : "Salvar"}
                </Chip>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Chip({ icon, children, onClick, active }: { icon: ReactNode; children: ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex h-[22px] items-center gap-[5px] rounded-[8px] border px-[8px] text-[11px] transition active:scale-95",
        active ? "border-white/30 bg-white/15 text-white" : "border-white/[0.12] bg-white/[0.05] text-[#bcbcc1] hover:bg-white/10 hover:text-white"
      )}
    >
      {icon}
      {children}
    </button>
  );
}
