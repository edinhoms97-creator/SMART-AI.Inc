import { createContext, useContext, useState, type ReactNode } from "react";
import { SKILLS } from "../ai/skills";
import { activeSkill } from "../state/settings";
import type { AiSystem } from "../state/useAiSystem";
import type { ScreenNav } from "../state/useScreenNav";
import { cn } from "../utils/cn";
import { matches } from "../utils/search";
import { AiQueue } from "./AiQueue";
import { AiSheet } from "./AiSheet";
import { failureLabel, failureSource } from "./AnswerCard";
import { CloseIcon, MenuIcon, SearchIcon } from "./icons";
import { StatusBar } from "./Phone";
import { Bar, Chip, FIELD, PrimaryButton, Sheet, Toast, Toggle, useToast } from "./ui";

const SearchContext = createContext("");
const DESC = "text-[10.5px] leading-[14px] text-[#7e7e83]";

/** `terms` são as palavras pelas quais o card é achado na busca. */
function Card({ title, terms, action, children, className }: { title: string; terms: string; action?: ReactNode; children: ReactNode; className?: string }) {
  const query = useContext(SearchContext);
  if (query && !matches(query, title, terms)) return null;
  return (
    <section
      aria-label={title}
      className={cn("relative rounded-[14px] border border-white/[0.07] bg-[#1b1b1d] px-[13px]", className)}
      style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.045), 0 8px 20px -14px rgba(0,0,0,.9)" }}
    >
      {action && <div className="absolute right-[13px] top-[14px] flex h-[17px] items-center">{action}</div>}
      {children}
    </section>
  );
}

const CardTitle = ({ children }: { children: ReactNode }) => <h3 className="text-[14px] font-semibold leading-[17px] text-[#f1f1f3]">{children}</h3>;

function TextAction({ children, onClick, label }: { children: ReactNode; onClick: () => void; label: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="-m-2 p-2 text-[11px] text-[#86868b] transition hover:text-white">
      {children}
    </button>
  );
}

function Metric({ label, value, fill }: { label: string; value: string; fill: number }) {
  return (
    <div>
      <div className="flex items-center justify-between text-[11px] leading-[14px]">
        <span className="text-[#8d8d92]">{label}</span>
        <span className="font-semibold tabular-nums text-white">{value}</span>
      </div>
      <Bar value={fill} height={5} className="mt-[6px]" />
    </div>
  );
}

function SkillSheet({ system, onClose }: { system: AiSystem; onClose: () => void }) {
  const skill = activeSkill(system.settings);
  const [prompt, setPrompt] = useState(skill.prompt);
  const original = SKILLS.find((s) => s.id === skill.id)!.prompt;
  return (
    <Sheet title={`Skill: ${skill.name}`} onClose={onClose}>
      <label className="block">
        <span className="text-[11px] text-[#8d8d92]">System prompt enviado em todas as chamadas</span>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={9}
          placeholder="Descreva como a IA deve se comportar"
          className={cn(FIELD, "mt-[5px] h-auto resize-none py-[9px] leading-[18px]")}
        />
      </label>
      {original && prompt !== original && (
        <button type="button" onClick={() => setPrompt(original)} className="mt-1 text-[11px] text-[#bcbcc1] underline underline-offset-2">
          Restaurar padrão
        </button>
      )}
      <div className="mt-3">
        <PrimaryButton
          onClick={() => {
            system.update((s) => ({ prompts: { ...s.prompts, [skill.id]: prompt.trim() } }));
            onClose();
          }}
        >
          Salvar
        </PrimaryButton>
      </div>
    </Sheet>
  );
}

const time = (at: number) => new Date(at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function SettingsScreen({ system, nav, bleed }: { system: AiSystem; nav: ScreenNav; bleed: boolean }) {
  const { settings, update, metrics, log, clearLog } = system;
  const { msg, show } = useToast();
  const [query, setQuery] = useState<string | null>(null);
  const [showAllLog, setShowAllLog] = useState(false);
  const dash = "—";
  const { latencyMs, tokensPerSecond, memory } = metrics;
  const skill = activeSkill(settings);
  // no primeiro uso, quem abre os painéis é o onboarding
  const aiSheet = settings.onboarded && nav.sheet?.startsWith("ia:") ? nav.sheet.slice(3) : null;
  const editing = settings.ais.find((a) => a.id === aiSheet);

  return (
    <div className="relative h-full w-full bg-[#121213] text-white" style={{ backgroundImage: "radial-gradient(90% 40% at 50% 0%, rgba(255,255,255,.04), transparent 70%)" }}>
      <StatusBar tone="light" />

      {/* top bar */}
      <div className="absolute inset-x-4 top-[calc(56px+var(--shift))] z-20 flex h-[30px] items-center justify-between gap-2">
        <button
          aria-label={bleed ? "Voltar ao chat" : "Menu"}
          onClick={() => (bleed ? nav.back() : show("O Chat está aberto ao lado"))}
          className="flex h-[30px] w-[54px] shrink-0 items-center justify-center rounded-full border border-white/[0.1] bg-[#1f1f21] text-white transition active:scale-95 hover:bg-[#28282a]"
        >
          <MenuIcon size={17} />
        </button>
        {query === null ? (
          <h1 className="text-[15px] font-medium tracking-[-0.01em] text-[#f2f2f4]">Painel de Controle</h1>
        ) : (
          <input
            autoFocus
            aria-label="Buscar configurações"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery(null)}
            placeholder="Buscar configurações"
            className="h-[30px] min-w-0 flex-1 rounded-full border border-white/[0.1] bg-[#1f1f21] px-3 text-[12.5px] text-white outline-none placeholder:text-[#7d7d82]"
          />
        )}
        <button
          aria-label={query === null ? "Buscar" : "Fechar busca"}
          onClick={() => setQuery(query === null ? "" : null)}
          className="flex h-[30px] w-[53px] shrink-0 items-center justify-center rounded-full border border-white/[0.1] bg-[#1f1f21] text-white transition active:scale-95 hover:bg-[#28282a]"
        >
          {query === null ? <SearchIcon size={16} /> : <CloseIcon size={16} />}
        </button>
      </div>

      {/* scroll content */}
      <div className="no-scrollbar absolute inset-x-0 bottom-0 top-[calc(96px+var(--shift))] overflow-y-auto px-4 pb-[calc(40px+var(--lift))] pt-[18px]">
        <h2 className="text-[20px] font-semibold leading-[26px] tracking-[-0.02em] text-[#f5f5f7]">Configurações de IA</h2>

        <SearchContext value={query ?? ""}>
          <div className="mt-[18px] space-y-[14px]">
            {/* Auto-Fallback */}
            <Card title="Auto-Fallback" terms="fallback falha redirecionar api" className="h-[77px] pt-[15px]">
              <CardTitle>Auto-Fallback</CardTitle>
              <p className={cn(DESC, "mt-[5px] whitespace-nowrap")}>
                Alternar em caso de falha •<br />
                Redirecionar para API se o nó local falhar
              </p>
              <div className="absolute right-[13px] top-[17px]">
                <Toggle
                  checked={settings.autoFallback}
                  onChange={(v) => {
                    update({ autoFallback: v });
                    show(v ? "Auto-Fallback ativado" : "Auto-Fallback desativado");
                  }}
                  label="Auto-Fallback"
                />
              </div>
            </Card>

            <Card title="Fila de IAs" terms={`free pago gratuito permitir pagos imagem provedor modelo api key chave ordem prioridade timeout max_tokens adicionar ${settings.ais.map((a) => `${a.name} ${a.model}`).join(" ")}`} className="pb-[13px] pt-[14px]">
              <CardTitle>Fila de IAs</CardTitle>
              <p className={cn(DESC, "mt-[5px]")}>Se a 1ª falhar, a próxima ativa responde</p>
              <AiQueue system={system} nav={nav} />
            </Card>

            {/* Consumo e Latência */}
            <Card title="Consumo e Latência" terms="métricas velocidade tokens vram memória" className="pb-[14px] pt-[14px]">
              <CardTitle>Consumo e Latência</CardTitle>
              <div className="mt-[11px] space-y-[12px]">
                <Metric
                  label="Latência média:"
                  value={latencyMs === null ? dash : latencyMs < 1000 ? `${Math.round(latencyMs)} ms` : `${(latencyMs / 1000).toFixed(1)} s`}
                  fill={(latencyMs ?? 0) / 3000}
                />
                <Metric label="Velocidade:" value={tokensPerSecond === null ? dash : `${tokensPerSecond.toFixed(1)} tokens/s`} fill={(tokensPerSecond ?? 0) / 107} />
                <Metric
                  label="Uso de VRAM:"
                  value={memory?.totalGb ? `${memory.vramGb.toFixed(1)} GB / ${memory.totalGb.toFixed(1)} GB` : dash}
                  fill={memory?.totalGb ? memory.vramGb / memory.totalGb : 0}
                />
              </div>
            </Card>

            {/* Skill */}
            <Card title="Skill ativa" terms={`system prompt preset dupla passagem planejar executar ${SKILLS.map((s) => s.name).join(" ")}`} className="pb-[13px] pt-[14px]" action={<TextAction label="Editar system prompt" onClick={() => nav.openSheet("skill")}>Editar</TextAction>}>
              <CardTitle>Skill ativa</CardTitle>
              <div className="mt-[10px] flex flex-wrap gap-[6px]">
                {SKILLS.map((s) => (
                  <Chip
                    key={s.id}
                    active={s.id === skill.id}
                    onClick={() => {
                      update({ skillId: s.id });
                      if (s.id === "custom" && !settings.prompts.custom) nav.openSheet("skill");
                    }}
                  >
                    {s.name}
                  </Chip>
                ))}
              </div>
              <p className={cn(DESC, "mt-[9px] line-clamp-3")}>{skill.prompt || "Sem system prompt"}</p>
              <div className="my-[10px] h-px bg-white/[0.08]" />
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium leading-[17px] text-[#f1f1f3]">Dupla passagem</div>
                  <p className={cn(DESC, "mt-[2px]")}>Planejar e depois executar: 2 chamadas por resposta</p>
                </div>
                <Toggle checked={settings.twoPass} onChange={(twoPass) => update({ twoPass })} label="Dupla passagem" />
              </div>
            </Card>

            {/* Log */}
            <Card title="Log de fallback" terms="motivo falhas histórico erro 429" className="pb-[13px] pt-[14px]" action={log.length > 0 && <TextAction label="Limpar log" onClick={clearLog}>Limpar</TextAction>}>
              <CardTitle>Log de fallback</CardTitle>
              {log.length ? (
                <ul className="mt-[4px] divide-y divide-white/[0.08]">
                  {(showAllLog ? log : log.slice(0, 4)).map((e, i) => (
                    <li key={`${e.at}-${i}`} className="py-[7px] text-[11px] leading-[15px] [overflow-wrap:anywhere]">
                      <div className="flex justify-between gap-2">
                        <span className="text-[#e8c786]">{failureLabel(e)}</span>
                        <span className="shrink-0 text-[10.5px] tabular-nums text-[#7e7e83]">{time(e.at)}</span>
                      </div>
                      <div className="text-[#d2d2d5]">
                        {failureSource(e)} → {e.to ?? "sem alternativa"}
                      </div>
                      <div className="line-clamp-3 text-[10.5px] leading-[14px] text-[#7e7e83]">{e.detail}</div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={cn(DESC, "mt-[5px]")}>Nenhuma falha registrada</p>
              )}
              {log.length > 4 && (
                <div className="mt-[4px] flex">
                  <Chip onClick={() => setShowAllLog((v) => !v)}>{showAllLog ? "Mostrar menos" : `Ver todas (${log.length})`}</Chip>
                </div>
              )}
            </Card>
          </div>
        </SearchContext>
        <button
          type="button"
          onClick={() => {
            if (bleed) nav.back(); // o onboarding fica sobre o chat
            update({ onboarded: false });
          }}
          className="mt-[14px] w-full py-[8px] text-[12px] text-[#86868b]"
        >
          Refazer configuração inicial
        </button>
      </div>

      <Toast msg={msg} bottom={22} />
      {(editing || aiSheet === "nova") && <AiSheet key={aiSheet} ai={editing} system={system} onClose={nav.back} />}
      {nav.sheet === "skill" && <SkillSheet key={skill.id} system={system} onClose={nav.back} />}
    </div>
  );
}
