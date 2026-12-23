import type { ProviderId } from "../ai/types";
import type { AiSystem } from "../state/useAiSystem";
import type { ScreenNav } from "../state/useScreenNav";
import { HEADER_STYLE } from "./ChatScreen";
import { StatusBar } from "./Phone";
import { PROVIDER_NAME, ProviderSheet } from "./ProviderSheet";
import { PrimaryButton } from "./ui";

const OPTIONS: { id: ProviderId; description: string }[] = [
  { id: "gemini", description: "Nuvem do Google. Precisa de uma API key do AI Studio." },
  { id: "ollama", description: "Modelos no seu PC ou rede local, sem enviar dados para fora." },
  { id: "openai", description: "OpenAI, OpenRouter ou qualquer API compatível." },
];

/** Primeiro uso: conecta ao menos um provedor real antes de conversar. */
export function Onboarding({ system, nav }: { system: AiSystem; nav: ScreenNav }) {
  const { targets, update } = system;
  const finish = () => update({ onboarded: true });
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-[#121213] text-white">
      <header className="relative h-[calc(196px+var(--shift))] shrink-0 rounded-b-[38px]" style={HEADER_STYLE}>
        <StatusBar tone="dark" />
        <h1 className="absolute bottom-[58px] left-4 text-[26px] font-bold leading-[34px] tracking-[-0.025em] text-[#0e0e10]">Assistente IA</h1>
        <p className="absolute bottom-[25px] left-4 text-[14px] leading-[24px] text-[#6c6c71]">Conecte sua IA para começar</p>
      </header>
      <div className="no-scrollbar flex-1 overflow-y-auto px-4 pb-4 pt-5">
        <div className="space-y-3">
          {OPTIONS.map(({ id, description }) => {
            const models = targets.filter((t) => t.provider === id);
            return (
              <button
                key={id}
                type="button"
                onClick={() => nav.openSheet(id)}
                className="block w-full rounded-[14px] border border-white/[0.07] bg-[#1b1b1d] px-[13px] py-[12px] text-left transition active:scale-[.99]"
                style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.045)" }}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold leading-[17px] text-[#f1f1f3]">{PROVIDER_NAME[id]}</span>
                  <span className="flex shrink-0 items-center gap-[5px] text-[10.5px] text-[#86868b]">
                    <span className="h-[7px] w-[7px] rounded-full" style={{ background: models.length ? "#3dbf6b" : "#6b6b70" }} />
                    {models.length ? "Conectado" : "Configurar"}
                  </span>
                </span>
                <span className="mt-[5px] block text-[11px] leading-[15px] text-[#7e7e83] [overflow-wrap:anywhere]">
                  {models.length ? models.map((t) => t.model).join(" · ") : description}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[10.5px] leading-[14px] text-[#7e7e83]">Com mais de um provedor, o Auto-Fallback assume quando um deles falha.</p>
      </div>
      <div className="shrink-0 px-4 pb-[calc(21px+var(--lift))]">
        <PrimaryButton onClick={finish} disabled={!targets.length}>
          Começar
        </PrimaryButton>
        <button type="button" onClick={finish} className="mt-1 w-full py-1.5 text-[12px] text-[#86868b]">
          Configurar depois
        </button>
      </div>
      {(nav.sheet === "ollama" || nav.sheet === "gemini" || nav.sheet === "openai") && <ProviderSheet key={nav.sheet} provider={nav.sheet} system={system} onClose={nav.back} />}
    </div>
  );
}
