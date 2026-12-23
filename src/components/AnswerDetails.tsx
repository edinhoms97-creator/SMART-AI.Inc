import type { ReactNode } from "react";
import { slotOf } from "../ai/slots";
import type { FailureEvent } from "../ai/types";
import type { Msg } from "../state/chatStore";
import { Markdown } from "./Markdown";
import { Chip } from "./ui";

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

export const hasDetails = (m: Msg) => !!(m.model || m.events?.length || m.detail || m.continueError || m.plan);

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3 className="font-medium text-[#a9a9ae]">{title}</h3>
    {children}
  </section>
);

/** Rota, tempo e falhas desta mensagem. Nada daqui faz parte da resposta nem do que é copiado. */
export function AnswerDetails({ m, onNotice, onRevalidate, revalidating }: { m: Msg; onNotice: (message: string) => void; onRevalidate?: () => void; revalidating?: boolean }) {
  const technical = [m.detail, m.continueError].filter(Boolean);
  return (
    <div role="region" aria-label="Detalhes da resposta" className="type-micro mt-[9px] space-y-[8px] border-t border-white/[0.1] pt-[9px] text-[#86868b] [overflow-wrap:anywhere]">
      {m.model && (
        <p data-testid="rota">
          {`${m.slot ? `${slotOf(m.slot).short} · ` : ""}Usando: `}
          <span className="text-[#bcbcc1]">{routeName(m.ai, m.model)}</span>
          {!!m.option && m.option > 1 && ` · opt-${m.option}`}
          {m.ms !== undefined && ` · ${(m.ms / 1000).toFixed(1)}\u00a0s`}
        </p>
      )}
      {!!m.events?.length && (
        <Section title="Não responderam">
          <ol aria-label="Tentativas" className="mt-[3px] space-y-[4px]">
            {m.events.map((e, i) => (
              <li key={i}>
                <span className="text-[#bcbcc1]">{failureSource(e)}: </span>
                {e.detail}
                {!!e.tries && ` (${e.tries} tentativas)`}
              </li>
            ))}
          </ol>
        </Section>
      )}
      {technical.length > 0 && (
        <Section title="Informação técnica">
          {technical.map((t) => (
            <p key={t} className="mt-[3px]">
              {t}
            </p>
          ))}
        </Section>
      )}
      {m.plan && (
        <details>
          <summary className="cursor-pointer text-[#a9a9ae]">Ver plano</summary>
          <div className="mt-1.5 border-l border-white/[0.17] pl-2.5 opacity-80">
            <Markdown text={m.plan} onNotice={onNotice} />
          </div>
        </details>
      )}
      {onRevalidate && (
        <div className="flex">
          <Chip disabled={revalidating} onClick={onRevalidate}>
            {revalidating ? "Testando opção 1…" : "Revalidar opção 1"}
          </Chip>
        </div>
      )}
    </div>
  );
}
