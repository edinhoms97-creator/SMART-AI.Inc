import { flattenProviders, missingField } from "../ai/catalog";
import { tierBlock, tierOf } from "../ai/tier";
import type { AdapterId } from "../ai/types";
import type { AiSystem } from "../state/useAiSystem";
import type { ScreenNav } from "../state/useScreenNav";
import { AiSheet } from "./AiSheet";
import { HEADER_STYLE } from "./ChatScreen";
import { PlusIcon } from "./icons";
import { StatusBar } from "./Phone";
import { PrimaryButton, TierBadge } from "./ui";

const DESCRIPTION: Record<AdapterId, string> = {
  gemini: "Nuvem do Google. Precisa de uma API key do AI Studio.",
  openai: "OpenRouter, Groq, OpenAI ou qualquer API compatível.",
  ollama: "Modelos no seu PC ou rede local, sem enviar dados para fora.",
};

/** Primeiro uso: conecta ao menos um provedor real antes de conversar. */
export function Onboarding({ system, nav }: { system: AiSystem; nav: ScreenNav }) {
  const { settings, update } = system;
  const sheet = nav.sheet?.startsWith("ia:") ? nav.sheet.slice(3) : null;
  const editing = settings.providers.find((a) => a.id === sheet);
  const finish = () => update({ onboarded: true });
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#121213] text-white">
      <header className="relative h-[calc(196px+var(--shift))] shrink-0 rounded-b-[38px]" style={HEADER_STYLE}>
        <StatusBar tone="dark" />
        <h1 className="absolute bottom-[58px] left-4 text-[26px] font-bold leading-[34px] tracking-[-0.025em] text-[#0e0e10]">Neura AI</h1>
        <p className="absolute bottom-[25px] left-4 text-[14px] leading-[24px] text-[#6c6c71]">Conecte sua IA para começar</p>
      </header>
      <div className="no-scrollbar flex-1 overflow-y-auto px-4 pb-4 pt-5">
        <div className="space-y-3">
          {settings.providers.map((p) => {
            const models = flattenProviders([p], null);
            const ready = models.filter((a) => a.enabled && !missingField(a) && !tierBlock(a, settings.freeOnly));
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => nav.openSheet(`ia:${p.id}`)}
                className="block w-full rounded-[14px] border border-white/[0.07] bg-[#1b1b1d] px-[13px] py-[12px] text-left transition active:scale-[.99]"
                style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.045)" }}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-[6px]">
                    <span className="truncate text-[14px] font-semibold leading-[17px] text-[#f1f1f3]">{p.name}</span>
                    <TierBadge tier={models.length && models.every((a) => tierOf(a) === "paid") ? "paid" : "free"} />
                  </span>
                  <span className="flex shrink-0 items-center gap-[5px] text-[10.5px] text-[#86868b]">
                    <span className="h-[7px] w-[7px] rounded-full" style={{ background: ready.length ? "#3dbf6b" : "#6b6b70" }} />
                    {ready.length ? "Na fila" : "Configurar"}
                  </span>
                </span>
                <span className="mt-[5px] block text-[11px] leading-[15px] text-[#7e7e83] [overflow-wrap:anywhere]">
                  {ready.length ? ready.map((a) => a.model).join(" → ") : DESCRIPTION[p.adapter]}
                </span>
              </button>
            );
          })}
          <button type="button" onClick={() => nav.openSheet("ia:nova")} className="flex h-[36px] w-full items-center justify-center gap-[6px] rounded-full border border-white/[0.1] bg-[#232325] text-[12.5px] text-[#d6d6d9] transition active:scale-[.98]">
            <PlusIcon size={13} /> Adicionar IA
          </button>
        </div>
        <p className="mt-3 text-[10.5px] leading-[14px] text-[#7e7e83]">Cada chave aceita vários modelos: se um atingir a cota, o próximo responde. A ordem pode ser mudada em Configurações.</p>
      </div>
      <div className="shrink-0 px-4 pb-[calc(21px+var(--lift))]">
        <PrimaryButton onClick={finish} disabled={!system.queueFor("chat").length}>
          Começar
        </PrimaryButton>
        <button type="button" onClick={finish} className="mt-1 w-full py-1.5 text-[12px] text-[#86868b]">
          Configurar depois
        </button>
      </div>
      {(editing || sheet === "nova") && <AiSheet key={sheet} provider={editing} activate system={system} onClose={nav.back} />}
    </div>
  );
}
