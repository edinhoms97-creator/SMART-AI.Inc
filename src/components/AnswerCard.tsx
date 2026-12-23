import { useMemo } from "react";
import { slotOf } from "../ai/slots";
import type { FailureEvent } from "../ai/types";
import type { Msg } from "../state/chatStore";
import { cn } from "../utils/cn";
import { COPY_LABEL, useCopy } from "../utils/clipboard";
import { webProject } from "../web/project";
import { answerFiles } from "../files/answer";
import { AnswerFiles } from "./AnswerFiles";
import { GeneratedImage, GeneratedMedia } from "./GeneratedImage";
import { AlertIcon, BookmarkIcon, CheckIcon, CopyIcon, RefreshIcon } from "./icons";
import { Markdown } from "./Markdown";
import { Chip } from "./ui";
import { WebCard } from "./WebCard";

const KIND_LABEL: Record<FailureEvent["kind"], string> = {
  "402": "HTTP 402",
  "429": "HTTP 429",
  "5xx": "Erro do servidor",
  timeout: "Timeout",
  rede: "Sem conexão",
  limite: "max_tokens esgotado",
  config: "Configuração",
};
export const failureLabel = (e: FailureEvent) => (e.status ? `HTTP ${e.status}` : KIND_LABEL[e.kind]) + (e.simulated ? " (simulado)" : "");
/** "Gemini opt-1" */
const optionName = (name: string, option: number | undefined) => (option ? `${name} opt-${option}` : name);
/** "Gemini opt-1 (gemini-3.5-flash-lite)" */
export const failureSource = (e: FailureEvent) => (e.name && e.name !== e.from ? `${optionName(e.name, e.option)} (${e.from})` : optionName(e.from, e.option));
/** "Gemini / gemini-3.5-flash-lite" */
export const routeName = (name: string | undefined, model: string | undefined) => (name && model && name !== model ? `${name} / ${model}` : (model ?? name ?? ""));

/** O que está acontecendo agora, com o modelo que está sendo chamado. */
function pendingText(m: Msg) {
  const current = routeName(m.ai, m.model);
  if (m.retryInMs) return `${optionName(m.ai ?? "", m.option)}: ${m.retryAfter?.status ?? "sobrecarga"} · repetindo uma vez ${current}…`;
  if (m.after && !m.text) return `${optionName(m.after.name ?? m.after.from, m.after.option)}: ${m.after.status ?? failureLabel(m.after)} · tentando opt-${m.option}: ${current}…`;
  return `${PHASE_LABEL[m.phase ?? "responder"]}${current && ` · ${current}`}`;
}

const PHASE_LABEL = { planejar: "Planejando…", executar: "Executando o plano…", responder: "Gerando resposta…", desenhar: "Gerando imagem…", filmar: "Gerando vídeo… pode levar alguns minutos", transcrever: "Ouvindo o áudio…", falar: "Gerando a voz…" };

interface Props {
  m: Msg;
  onRegen: () => void;
  onSave: () => void;
  onEnableFallback: () => void;
  onConfigure: () => void;
  onContinue: () => void;
  /** Responde em texto um pedido de mídia que falhou. */
  onAsText: () => void;
  onExpand: () => void;
  onNotice: (message: string) => void;
  /** Só na última resposta, enquanto outra opção responde no lugar da 1. */
  onRevalidate?: () => void;
  revalidating?: boolean;
}

export function AnswerCard({ m, onRegen, onSave, onEnableFallback, onConfigure, onContinue, onAsText, onExpand, onNotice, onRevalidate, revalidating }: Props) {
  const { state, copy } = useCopy();
  // só com a resposta pronta: durante a geração o código ainda está incompleto
  const web = useMemo(() => (m.status === "done" ? webProject(m.text) : null), [m.status, m.text]);
  const { files, zips } = useMemo(() => (m.status === "done" ? answerFiles(m.text) : { files: [], zips: [] }), [m.status, m.text]);

  const error = m.status === "error";
  const pending = m.status === "pending";
  const attempts = m.events ?? [];
  const usedFallback = m.status === "done" && !!m.events?.length;

  return (
    <div
      className={cn("rounded-[14px] border px-3 pb-[10px] pt-[13px]", error ? "border-[#c9806a]/30" : "border-white/[0.17]")}
      style={{
        background: error
          ? "linear-gradient(160deg,rgba(201,128,106,.10),rgba(255,255,255,.03))"
          : "linear-gradient(155deg,rgba(255,255,255,.11) 0%,rgba(255,255,255,.04) 45%,rgba(150,180,165,.09) 100%)",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,.12), 0 10px 24px -14px rgba(0,0,0,.8)",
      }}
    >
      {usedFallback && (
        <div className="mb-2 inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#e5a93d]/30 bg-[#e5a93d]/10 px-2 py-[2px] text-[10px] font-medium text-[#e8c786]">
          <span className="h-[5px] w-[5px] shrink-0 rounded-full bg-[#e5a93d]" />
          <span className="truncate">Fallback · {attempts.at(-1)?.name === m.ai ? m.model : (m.ai ?? m.model)}</span>
        </div>
      )}
      {error && (
        <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-medium text-[#d99a86]">
          <AlertIcon size={12} /> Sem resposta{attempts.length > 1 && ` · ${attempts.length} tentativas`}
        </div>
      )}

      {m.text && !(error && attempts.at(-1)?.detail === m.text) && (error ? <p className="text-[13.5px] leading-[19px] text-[#ececee] [overflow-wrap:anywhere]">{m.text}</p> : web ? (
        <>
          {web.before && <Markdown text={web.before} onNotice={onNotice} />}
          <WebCard key={m.text} id={m.id} project={web} onExpand={onExpand} />
          {web.after && <Markdown text={web.after} onNotice={onNotice} />}
        </>
      ) : <Markdown text={m.text} pending={pending} onNotice={onNotice} />)}
      <AnswerFiles files={files} zips={zips} onNotice={onNotice} />
      {m.images?.map((id) => <div key={id} className={cn(m.text && "mt-2")}><GeneratedImage id={id} alt="Imagem gerada pela IA" onSaved={onNotice} /></div>)}
      {m.video && <GeneratedMedia id={m.video} kind="video" onSaved={onNotice} />}
      {m.audio && <GeneratedMedia id={m.audio} kind="audio" onSaved={onNotice} />}

      {pending && (
        <div className={cn("flex items-center gap-2 py-1 text-[12px] text-[#a9a9ae]", m.text && "mt-1.5")}>
          <span className="flex shrink-0 gap-[3px]">
            {[0, 1, 2].map((d) => (
              <span key={d} className="h-[5px] w-[5px] animate-bounce rounded-full bg-[#cfd5cc]" style={{ animationDelay: `${d * 130}ms` }} />
            ))}
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {pendingText(m)}
          </span>
        </div>
      )}

      {!pending && (
        <>
          {attempts.length > 0 && (
            <ol aria-label="Tentativas" className={cn("text-[#86868b] [overflow-wrap:anywhere]", error && attempts.at(-1)?.detail !== m.text && "mt-2", error ? "space-y-[7px] text-[12px] leading-[16px]" : "mt-2 space-y-[3px] text-[10.5px] leading-[14px]")}>
              {attempts.map((e, i) => (
                <li key={i}>
                  <span className={error ? "block text-[#ececee]" : "text-[#a9a9ae]"}>
                    {error && `${i + 1}. `}
                    {failureSource(e)}
                    {!error && ": "}
                  </span>
                  <span className={cn(error && "text-[#d99a86]")}>{e.detail}{!!e.tries && ` (${e.tries} tentativas)`}</span>
                </li>
              ))}
            </ol>
          )}
          {m.plan && (
            <details className="mt-2 text-[11px] text-[#a9a9ae]">
              <summary className="cursor-pointer">Ver plano</summary>
              <div className="mt-1.5 border-l border-white/[0.17] pl-2.5 opacity-80">
                <Markdown text={m.plan} onNotice={onNotice} />
              </div>
            </details>
          )}
          {m.model && (
            <p data-testid="respondido" className="mt-[9px] text-[10.5px] leading-[14px] text-[#7e7e83] [overflow-wrap:anywhere]">
              {`${m.slot ? `${slotOf(m.slot).short} · ` : ""}Usando: `}
              <span className="text-[#bcbcc1]">{routeName(m.ai, m.model)}</span>
              {!!m.option && m.option > 1 && ` · opt-${m.option}`}
              {m.ms !== undefined && ` · ${(m.ms / 1000).toFixed(1)}\u00a0s`}
            </p>
          )}
          {m.note && <p className="mt-[6px] text-[10.5px] leading-[14px] text-[#e8c786] [overflow-wrap:anywhere]">{m.note}</p>}
          {m.truncatedAt !== undefined && <p className="mt-[6px] text-[10.5px] leading-[14px] text-[#e8c786]">Resposta cortada no {m.truncatedAt ? `limite de ${m.truncatedAt} tokens` : "máximo do modelo"}.</p>}
          {m.continueError && <p role="alert" className="mt-[4px] text-[10.5px] leading-[14px] text-[#d99a86] [overflow-wrap:anywhere]">Não continuou: {m.continueError}</p>}
          <div className="mt-[10px] flex flex-wrap items-center gap-[6px]">
            {error ? (
              <>
                {m.fallbackDisabled && (
                  <Chip icon={<CheckIcon size={11} />} onClick={onEnableFallback}>
                    Ativar Auto-Fallback
                  </Chip>
                )}
                <Chip icon={<RefreshIcon size={11} />} onClick={onRegen}>
                  Tentar de novo
                </Chip>
                {(m.slot === "image" || m.slot === "video") && <Chip onClick={onAsText}>Responder em texto</Chip>}
                <Chip onClick={onConfigure}>Configurar</Chip>
              </>
            ) : (
              <>
                {m.text && (
                  <Chip icon={state === "ok" ? <CheckIcon size={11} /> : <CopyIcon size={11} />} onClick={() => void copy(m.text)}>
                    {COPY_LABEL[state]}
                  </Chip>
                )}
                <Chip icon={<RefreshIcon size={11} />} onClick={onRegen}>
                  Regerar
                </Chip>
                <Chip icon={<BookmarkIcon size={11} fill={m.saved ? "currentColor" : "none"} />} onClick={onSave} active={m.saved}>
                  {m.saved ? "Salvo" : "Salvar"}
                </Chip>
                {m.truncatedAt !== undefined && <Chip onClick={onContinue}>Continuar</Chip>}
                {onRevalidate && (
                  <Chip disabled={revalidating} onClick={onRevalidate}>
                    {revalidating ? "Testando opção 1…" : "Revalidar opção 1"}
                  </Chip>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
