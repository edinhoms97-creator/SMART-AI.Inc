import { useMemo, useState } from "react";
import { answerFiles } from "../files/answer";
import type { Msg } from "../state/chatStore";
import { cn } from "../utils/cn";
import { COPY_LABEL, copyImage, copyText, useCopy } from "../utils/clipboard";
import { webProject } from "../web/project";
import { AnswerDetails, hasDetails } from "./AnswerDetails";
import { AnswerFiles } from "./AnswerFiles";
import { GeneratedImage, GeneratedMedia } from "./GeneratedImage";
import { AlertIcon, BookmarkIcon, CheckIcon, ChevronDownIcon, CopyIcon, RefreshIcon } from "./icons";
import { Markdown } from "./Markdown";
import { Chip } from "./ui";
import { WebCard } from "./WebCard";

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

const NOTICE = "type-micro mt-[7px] text-[#e8c786]";

/** O corpo é só a resposta. Rota, falhas e tempos ficam em Detalhes, fechado por padrão. */
export function AnswerCard({ m, onRegen, onSave, onEnableFallback, onConfigure, onContinue, onAsText, onExpand, onNotice, onRevalidate, revalidating }: Props) {
  const { state, copy } = useCopy();
  const [details, setDetails] = useState(false);
  // só com a resposta pronta: durante a geração o código ainda está incompleto
  const web = useMemo(() => (m.status === "done" ? webProject(m.text) : null), [m.status, m.text]);
  const { files, zips } = useMemo(() => (m.status === "done" ? answerFiles(m.text) : { files: [], zips: [] }), [m.status, m.text]);

  const error = m.status === "error";
  const pending = m.status === "pending";
  const image = m.images?.[0];
  const regen = () => {
    setDetails(false);
    onRegen();
  };
  const detailsChip = hasDetails(m) && (
    <Chip expanded={details} onClick={() => setDetails((v) => !v)} icon={!error && !!m.events?.length && <span className="h-[5px] w-[5px] rounded-full bg-[#e5a93d]" />}>
      Detalhes
      <ChevronDownIcon size={10} className={cn("transition-transform", details && "rotate-180")} />
    </Chip>
  );

  return (
    <div
      data-testid="resposta"
      data-status={m.status}
      className={cn("answer rounded-[14px] border px-[11px] pb-[9px] pt-[10px]", error ? "border-white/[0.12]" : "border-white/[0.17]")}
      style={{
        background: error ? "rgba(255,255,255,.04)" : "linear-gradient(155deg,rgba(255,255,255,.11) 0%,rgba(255,255,255,.04) 45%,rgba(150,180,165,.09) 100%)",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,.12), 0 10px 24px -14px rgba(0,0,0,.8)",
      }}
    >
      {error ? (
        <p role="alert" className="type-body flex gap-[7px] text-[#d6d6d9] [overflow-wrap:anywhere]">
          <AlertIcon size={12} className="mt-[2px] shrink-0 text-[#d99a86]" />
          <span className="min-w-0">{m.text}</span>
        </p>
      ) : (
        <div data-testid="corpo">
          {m.text &&
            (web ? (
              <>
                {web.before && <Markdown text={web.before} onNotice={onNotice} />}
                <WebCard key={m.text} id={m.id} project={web} onExpand={onExpand} />
                {web.after && <Markdown text={web.after} onNotice={onNotice} />}
              </>
            ) : (
              <Markdown text={m.text} pending={pending} onNotice={onNotice} />
            ))}
          <AnswerFiles files={files} zips={zips} onNotice={onNotice} />
          {m.images?.map((id) => (
            <div key={id} className={cn(m.text && "mt-2")}>
              <GeneratedImage id={id} alt="Imagem gerada pela IA" onSaved={onNotice} />
            </div>
          ))}
          {m.video && <GeneratedMedia id={m.video} kind="video" onSaved={onNotice} />}
          {m.audio && <GeneratedMedia id={m.audio} kind="audio" onSaved={onNotice} />}
        </div>
      )}

      {pending && (
        <div role="status" className={cn("type-micro flex items-center gap-2 py-[2px] text-[#a9a9ae]", m.text && "mt-[6px]")}>
          <span className="flex shrink-0 gap-[3px]">
            {[0, 1, 2].map((d) => (
              <span key={d} className="h-[4px] w-[4px] animate-bounce rounded-full bg-[#cfd5cc]" style={{ animationDelay: `${d * 130}ms` }} />
            ))}
          </span>
          <span className={cn("min-w-0", m.text && m.phase !== "falar" && "sr-only")}>{!m.text && m.retryInMs ? "Tentando de novo…" : !m.text && m.after ? "Tentando outra opção…" : PHASE_LABEL[m.phase ?? "responder"]}</span>
        </div>
      )}

      {!pending && (
        <>
          {m.note && <p className={NOTICE}>{m.note}</p>}
          {m.truncatedAt !== undefined && <p className={NOTICE}>Resposta cortada no {m.truncatedAt ? `limite de ${m.truncatedAt} tokens` : "máximo do modelo"}.</p>}
          {m.continueError && (
            <p role="alert" className={NOTICE}>
              Não foi possível continuar a resposta.
            </p>
          )}
          <div className="answer-actions mt-[9px] flex flex-wrap items-center">
            {error ? (
              <>
                {m.fallbackDisabled && (
                  <Chip icon={<CheckIcon size={10} />} onClick={onEnableFallback}>
                    Ativar Auto-Fallback
                  </Chip>
                )}
                <Chip icon={<RefreshIcon size={10} />} onClick={regen}>
                  Tentar de novo
                </Chip>
                {(m.slot === "image" || m.slot === "video") && <Chip onClick={onAsText}>Responder em texto</Chip>}
                <Chip onClick={onConfigure}>Configurar</Chip>
              </>
            ) : (
              <>
                {(image || m.text) && (
                  <Chip icon={state === "ok" ? <CheckIcon size={10} /> : <CopyIcon size={10} />} onClick={() => void copy(() => (image ? copyImage(image, m.text) : copyText(m.text)))}>
                    {COPY_LABEL[state]}
                  </Chip>
                )}
                <Chip icon={<RefreshIcon size={10} />} onClick={regen}>
                  Regerar
                </Chip>
                <Chip icon={<BookmarkIcon size={10} fill={m.saved ? "currentColor" : "none"} />} onClick={onSave} active={m.saved}>
                  {m.saved ? "Salvo" : "Salvar"}
                </Chip>
                {m.truncatedAt !== undefined && <Chip onClick={onContinue}>Continuar</Chip>}
              </>
            )}
            {detailsChip}
          </div>
          {details && hasDetails(m) && <AnswerDetails m={m} onNotice={onNotice} onRevalidate={onRevalidate} revalidating={revalidating} />}
        </>
      )}
    </div>
  );
}
