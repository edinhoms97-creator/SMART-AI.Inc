import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { slotOf, type SlotId } from "../ai/slots";
import { readFile } from "../attach/read";
import type { AiSystem } from "../state/useAiSystem";
import type { Attachment, Msg } from "../state/chatStore";
import { useChat } from "../state/useChat";
import type { ScreenNav } from "../state/useScreenNav";
import { cn } from "../utils/cn";
import { COPY_LABEL, copyText, useCopy } from "../utils/clipboard";
import { deleteImage, readImage, saveImage } from "../utils/imageStore";
import { matches } from "../utils/search";
import { startDictation } from "../utils/speech";
import { webProject } from "../web/project";
import { AnswerCard } from "./AnswerCard";
import { routeName } from "./AnswerDetails";
import { HistoryDrawer } from "./HistoryDrawer";
import { CheckIcon, ChevronDownIcon, ClipIcon, CloseIcon, CopyIcon, GearIcon, ImageIcon, MenuIcon, MicIcon, SearchIcon, SendIcon, StopIcon } from "./icons";
import { StatusBar } from "./Phone";
import { SlotPicker } from "./SlotSheet";
import { Toast, useToast } from "./ui";
import { PreviewFullscreen } from "./WebCard";

const EXAMPLES = [
  { label: "Gerar código", prompt: "Gerar código para chamar o Ollama local via API" },
  { label: "Análise de logs", prompt: "Como fazer a análise de logs do Ollama local?" },
  { label: "Comentar módulo Python", prompt: "Mostre como comentar um módulo Python com docstrings, com um exemplo" },
];

export const HEADER_STYLE = {
  background:
    "radial-gradient(120% 90% at 85% 0%, rgba(214,232,222,.75) 0%, rgba(214,232,222,0) 55%), radial-gradient(90% 80% at 0% 100%, rgba(235,230,245,.7) 0%, rgba(235,230,245,0) 60%), linear-gradient(160deg,#fdfdfd 0%,#f3f4f2 55%,#eaeeea 100%)",
  boxShadow: "0 12px 30px -10px rgba(0,0,0,.7), inset 0 -1px 0 rgba(255,255,255,.9)",
};

const ROUTE_DOT = { local: "#3dbf6b", cloud: "#3dbf6b", fallback: "#e5a93d", offline: "#8a8a8f" };

const HEADER_BUTTON = "absolute flex h-[30px] items-center justify-center rounded-full bg-[#5b5b5e] text-white shadow-[inset_0_1px_0_rgba(255,255,255,.18)] transition active:scale-95 hover:bg-[#666669]";

const INPUT_MAX_H = 112;

const PLACEHOLDER: Partial<Record<SlotId, string>> = { image: "Descreva a imagem...", video: "Descreva o vídeo...", code: "O que vamos criar?", vision: "Anexe uma imagem...", audio: "Envie um áudio..." };

function AttachmentNote({ a }: { a: Attachment }) {
  const image = a.media?.find((x) => x.type.startsWith("image/") && x.type !== "image/heic");
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!image) return;
    let alive = true;
    let made = "";
    readImage(image.key).then(
      (blob) => blob && alive && setUrl((made = URL.createObjectURL(blob))),
      () => undefined
    );
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [image?.key]);
  return (
    <span className="mt-1 block type-micro text-[#86868b]">
      {url && <img src={url} alt={a.name} className="mb-[5px] mt-[6px] max-h-[180px] rounded-[8px]" />}
      Anexo: {a.name}
      {a.note && ` · ${a.note}`}
    </span>
  );
}

function UserBubble({ m }: { m: Msg }) {
  const { state, copy } = useCopy();
  return (
    <div className="flex flex-col items-end">
      <div className="w-fit max-w-[243px] whitespace-pre-wrap rounded-[16px] bg-[#252527] px-[12px] py-[8px] type-body text-[#ececee] [overflow-wrap:anywhere]">
        {m.text}
        {m.attachment && <AttachmentNote a={m.attachment} />}
      </div>
      <button type="button" aria-label="Copiar mensagem" onClick={() => void copy(() => copyText(m.text))} className="flex h-[26px] items-center gap-[5px] px-[6px] type-micro text-[#86868b] transition hover:text-white active:scale-95">
        {state === "ok" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
        <span role="status">{COPY_LABEL[state]}</span>
      </button>
    </div>
  );
}

export function ChatScreen({ system, nav, onOpenSettings }: { system: AiSystem; nav: ScreenNav; onOpenSettings: () => void }) {
  const { store, messages, busy, activeId, conversations, projects, storageFull } = useChat(system);
  const { send, regenerate, stop } = store;
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  /** Nome do arquivo sendo lido. */
  const [reading, setReading] = useState<string | null>(null);
  const [attachError, setAttachError] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  /** Próxima mensagem vira um pedido de imagem, mesmo sem dizer “gere uma imagem”. */
  const [draw, setDraw] = useState(false);
  const [listening, setListening] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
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
  const shownId = useRef<string | null>(null);
  useEffect(() => {
    const el = lastRef.current;
    bodyRef.current?.scrollTo({ top: el ? el.offsetTop - 14 : 0, behavior: shownId.current === activeId ? "smooth" : "auto" });
    shownId.current = activeId;
  }, [messages.length, activeId]);

  useEffect(() => {
    if (storageFull) show("Sem espaço para salvar. Apague conversas antigas");
  }, [storageFull, show]);

  // o campo cresce com o texto, para colar mensagens longas sem perder as quebras de linha
  useLayoutEffect(() => {
    const el = inputRef.current!;
    el.style.height = "auto";
    // vazio, o placeholder não conta: a barra fica com a altura do mockup
    if (input) el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_H)}px`;
  }, [input]);

  const submit = (text: string) => {
    if (busy) return stop();
    if (reading) return show("Aguarde a leitura do anexo");
    stopDictation.current?.();
    if (!send(text, attachment ?? undefined, draw && canDraw)) return;
    setDraw(false);
    setInput("");
    setAttachment(null);
    setQuery(null);
  };

  const revalidate = async (id: SlotId) => {
    const first = system.routeOf(id).first!;
    const result = await system.revalidate(id);
    show(result?.status === "ok" ? `Opção 1 respondeu: voltou a ${first.model}` : `Opção 1 ainda falha (${result?.message.match(/^(HTTP \d+|Timeout|Sem conexão)/)?.[0] ?? "motivo em Modo do chat"})`);
  };

  const pickExample = (prompt: string) => {
    if (busy) return show("Aguarde a resposta atual");
    setInput(prompt);
    inputRef.current?.focus({ preventScroll: true });
    window.clearTimeout(exampleTimer.current);
    exampleTimer.current = window.setTimeout(() => submit(prompt), 450);
  };

  const detach = () => {
    attachment?.media?.forEach((m) => void deleteImage(m.key));
    setAttachment(null);
  };

  const attach = async (file: File | undefined) => {
    if (!file || reading) return;
    setAttachError("");
    setReading(file.name);
    try {
      const { media, ...info } = await readFile(file);
      const refs = media.map((blob, i) => ({ key: `anexo-${Date.now().toString(36)}-${i}`, type: blob.type }));
      await Promise.all(refs.map((r, i) => saveImage(r.key, media[i])));
      detach();
      setAttachment({ name: file.name, ...info, ...(refs.length ? { media: refs } : {}) });
    } catch (e) {
      setAttachError(`${file.name}: ${e instanceof Error ? e.message : "não foi possível ler"}`);
    }
    setReading(null);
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

  const expandedText = nav.sheet?.startsWith("preview:") ? messages.find((m) => `preview:${m.id}` === nav.sheet)?.text : undefined;
  const expanded = useMemo(() => (expandedText ? webProject(expandedText) : null), [expandedText]);
  const { active, route } = system;
  const { slot } = system.settings;
  const { first, pinned } = system.routeOf(slot);
  // no modo Imagem o atalho não faz falta
  const canDraw = slot !== "image" && system.can("image");
  const visible = query ? messages.filter((m) => matches(query, m.text, m.attachment?.name, m.ai, m.model)) : messages;

  return (
    <div className="relative h-full w-full bg-[#121213] text-white">
      {/* ======== HEADER (light glass) ======== */}
      <header className="absolute inset-x-0 top-0 z-20 h-[calc(196px+var(--shift))] rounded-b-[38px]" style={HEADER_STYLE}>
        <StatusBar tone="dark" />

        <button
          aria-label="Conversas"
          onClick={() => {
            setQuery(null);
            nav.openSheet("historico");
          }}
          className={cn(HEADER_BUTTON, "left-4 top-[calc(54px+var(--shift))] w-[54px]")}
        >
          <MenuIcon size={17} />
        </button>

        <button
          aria-label="Configurações"
          onClick={onOpenSettings}
          className={cn(HEADER_BUTTON, "right-4 top-[calc(54px+var(--shift))] w-[53px]")}
        >
          <GearIcon size={16} />
        </button>

        {query === null ? (
          <h1 className="absolute left-4 top-[calc(104px+var(--shift))] text-[26px] font-bold leading-[34px] tracking-[-0.025em] text-[#0e0e10]">
            Neura AI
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
          className={cn(HEADER_BUTTON, "right-4 top-[calc(108px+var(--shift))] w-[53px]")}
        >
          {query === null ? <SearchIcon size={16} /> : <CloseIcon size={16} />}
        </button>

        <div className="absolute inset-x-4 top-[calc(147px+var(--shift))] flex items-center gap-[9px]">
          <span className="shrink-0 text-[14px] leading-[24px] text-[#6c6c71]">Modelo Ativo</span>
          <button
            type="button"
            aria-label={active ? `Modelo ativo: ${routeName(active.name, active.model)}` : "Nenhum modelo ativo"}
            onClick={() => nav.openSheet("slots")}
            className="flex h-[24px] min-w-0 items-center gap-[6px] rounded-full border border-black/[0.1] bg-white/60 px-[10px] text-[12px] font-medium text-[#2a2a2d] backdrop-blur"
            style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.9)" }}
          >
            <span className="h-[7px] w-[7px] shrink-0 rounded-full transition-colors" style={{ background: ROUTE_DOT[route] }} />
            <span className="truncate">{pinned && active!.name === first!.name ? active!.model : (active?.name ?? "Nenhum")}</span>
          </button>
          <button
            type="button"
            aria-label={`Modo do chat: ${slotOf(slot).name}`}
            onClick={() => nav.openSheet("slots")}
            className="ml-auto flex h-[24px] shrink-0 items-center gap-[4px] rounded-full bg-[#5b5b5e] pl-[10px] pr-[7px] text-[12px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,.18)] transition active:scale-95 hover:bg-[#666669]"
          >
            {slotOf(slot).short}
            <ChevronDownIcon size={11} />
          </button>
        </div>
      </header>

      {/* ======== BODY ======== */}
      <div ref={bodyRef} className="no-scrollbar absolute inset-x-0 bottom-0 top-[calc(196px+var(--shift))] overflow-y-auto px-4 pb-[calc(96px+var(--lift))] pt-5">
        <div className="relative space-y-3">
          {visible.map((m, i) => (
            <div key={m.id} ref={i === visible.length - 1 ? lastRef : undefined} className="animate-[fadeUp_.35s_ease-out]">
              {m.role === "user" ? (
                <UserBubble m={m} />
              ) : (
                <AnswerCard
                  m={m}
                  onRegen={() => regenerate(m.id)}
                  onSave={() => {
                    store.toggleSaved(m.id);
                    show(m.saved ? "Removido dos salvos" : "Resposta salva");
                  }}
                  onEnableFallback={() => {
                    system.update({ autoFallback: true });
                    show("Auto-Fallback ativado");
                    // espera o estado novo chegar à fila antes de repetir
                    window.setTimeout(() => regenerate(m.id), 0);
                  }}
                  onConfigure={onOpenSettings}
                  onContinue={() => store.continueAnswer(m.id)}
                  onAsText={() => regenerate(m.id, { asText: true })}
                  onExpand={() => nav.openSheet(`preview:${m.id}`)}
                  onNotice={show}
                  {...(!busy && m === messages.at(-1) && m.slot && system.routeOf(m.slot).pinned
                    ? { onRevalidate: () => void revalidate(m.slot!), revalidating: system.statusOf(system.routeOf(m.slot).first!)?.status === "testing" }
                    : {})}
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
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
        className="absolute inset-x-4 bottom-[calc(21px+var(--lift))] z-20 flex min-h-[41px] items-center rounded-[20.5px] border border-white/[0.12] py-[5px] pl-[13px] pr-[6px] backdrop-blur-xl"
        style={{ background: "linear-gradient(180deg,rgba(255,255,255,.11),rgba(255,255,255,.06))", boxShadow: "0 8px 24px -8px rgba(0,0,0,.8), inset 0 1px 0 rgba(255,255,255,.08)" }}
      >
        {(attachment || reading || attachError) && (
          <div className={cn("absolute bottom-full left-0 mb-[6px] flex max-w-full items-center gap-2 rounded-[14px] border bg-[#2a2a2c] py-[5px] pl-3 pr-1.5 text-[11px] leading-[15px]", attachError && !reading ? "border-[#c9806a]/40 text-[#d99a86]" : "border-white/[0.12] text-[#d6d6d9]")}>
            {reading ? (
              <span role="status" className="truncate pr-1.5">Lendo {reading}…</span>
            ) : attachError ? (
              <span role="alert" className="[overflow-wrap:anywhere]">{attachError}</span>
            ) : (
              <span className="min-w-0">
                <span className="block truncate">{attachment!.name}</span>
                {attachment!.kind && <span className="block text-[10px] leading-[13px] text-[#86868b]">{[attachment!.kind, attachment!.note].filter(Boolean).join(" · ")}</span>}
              </span>
            )}
            {!reading && (
              <button type="button" aria-label={attachError ? "Fechar aviso" : "Remover anexo"} onClick={() => (attachError ? setAttachError("") : detach())} className="flex h-[18px] w-[18px] shrink-0 items-center justify-center text-[#a5a5aa]">
                <CloseIcon size={12} />
              </button>
            )}
          </div>
        )}
        <textarea
          ref={inputRef}
          aria-label="Mensagem"
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={listening ? "Ouvindo…" : (PLACEHOLDER[draw ? "image" : slot] ?? (canDraw ? "Pergunte algo..." : "Pergunte qualquer coisa..."))}
          // Enter quebra a linha; só o botão envia
          enterKeyHint="enter"
          className="no-scrollbar min-w-0 flex-1 resize-none bg-transparent leading-[19px] text-[13px] text-white overflow-x-hidden outline-none placeholder:whitespace-nowrap placeholder:text-[#7d7d82]"
        />
        {canDraw && (
          <button type="button" aria-label="Gerar imagem" aria-pressed={draw} onClick={() => setDraw((v) => !v)} className={cn("flex h-[28px] w-[26px] shrink-0 items-center justify-center transition hover:text-white active:scale-90", draw ? "text-[#9fdcb6]" : "text-[#a5a5aa]")}>
            <ImageIcon size={17} />
          </button>
        )}
        <button
          type="button"
          aria-label={listening ? "Parar ditado" : "Microfone"}
          onClick={dictate}
          className={cn("flex h-[28px] w-[26px] shrink-0 items-center justify-center transition hover:text-white active:scale-90", listening ? "text-[#9fdcb6]" : "text-[#a5a5aa]")}
        >
          <MicIcon size={17} />
        </button>
        <button type="button" aria-label="Anexar" onClick={() => fileRef.current?.click()} className="mr-[6px] flex h-[28px] w-[26px] shrink-0 items-center justify-center text-[#a5a5aa] transition hover:text-white active:scale-90">
          <ClipIcon size={17} />
        </button>
        <input
          ref={fileRef}
          type="file"
          hidden
          aria-label="Arquivo"
          onChange={(e) => {
            void attach(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          type="submit"
          aria-label={busy ? "Parar" : "Enviar"}
          className={cn(
            "flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full bg-white text-[#111] shadow-[0_2px_8px_rgba(0,0,0,.4)] transition active:scale-90",
            !busy && !input.trim() && "opacity-90"
          )}
        >
          {busy ? <StopIcon size={14} /> : <SendIcon size={14} className="-translate-x-[0.5px] translate-y-[0.5px]" />}
        </button>
      </form>

      <Toast msg={toast} bottom={74} />
      {expanded && <PreviewFullscreen id={nav.sheet!} project={expanded} onClose={nav.back} />}

      {nav.sheet === "slots" && <SlotPicker system={system} nav={nav} />}
      {nav.sheet === "historico" && (
        <HistoryDrawer store={store} activeId={activeId} conversations={conversations} projects={projects} onClose={nav.back} onFind={setQuery} />
      )}
    </div>
  );
}
