import { createContext, useContext, useState, type ReactNode } from "react";
import { prettyModel } from "../ai/engine";
import { SKILLS } from "../ai/skills";
import type { ProviderId } from "../ai/types";
import { activeSkill, TIMEOUT_OPTIONS } from "../state/settings";
import type { AiSystem, OllamaNode } from "../state/useAiSystem";
import type { ScreenNav } from "../state/useScreenNav";
import { cn } from "../utils/cn";
import { matches } from "../utils/search";
import { failureLabel } from "./AnswerCard";
import { ArrowUpIcon, CheckCircleIcon, CheckIcon, CloseIcon, MenuIcon, SearchIcon, SpinnerIcon } from "./icons";
import { StatusBar } from "./Phone";
import { PROVIDER_NAME, ProviderSheet } from "./ProviderSheet";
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

function NodeRow({ node, active, onToggle, withToggle }: { node: OllamaNode; active: boolean; onToggle: (v: boolean) => void; withToggle: boolean }) {
  const [dot, status] = !node.enabled ? ["#6b6b70", "Desligado"] : !node.reachable ? ["#d99a86", "Sem conexão"] : active ? ["#3dbf6b", "Ativo"] : ["#e5a93d", "Pronto"];
  return (
    <div
      role={withToggle ? undefined : "switch"}
      aria-checked={withToggle ? undefined : node.enabled}
      aria-label={withToggle ? undefined : `${node.tag}: alternar`}
      tabIndex={withToggle ? undefined : 0}
      onClick={withToggle ? undefined : () => onToggle(!node.enabled)}
      onKeyDown={
        withToggle
          ? undefined
          : (e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault(); // espaço rolaria o painel
              onToggle(!node.enabled);
            }
      }
      className={cn("flex items-center", !withToggle && "cursor-pointer outline-none transition active:opacity-70")}
    >
      <span className="mr-[7px] h-[8px] w-[8px] shrink-0 rounded-full transition-colors" style={{ background: dot, boxShadow: node.enabled ? `0 0 6px ${dot}66` : "none" }} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium leading-[18px] text-[#f1f1f3]">{node.tag}</div>
        <div className="flex h-[14px] items-center gap-[8px] text-[10.5px] text-[#86868b]">
          <span>
            {status}
            {node.enabled && node.reachable && node.latencyMs > 0 ? ` • ${node.latencyMs}ms` : ""}
          </span>
          {active && node.reachable && <Bar value={node.latencyMs / 25} height={4} className="w-[40px]" />}
        </div>
      </div>
      {withToggle && <Toggle checked={node.enabled} onChange={onToggle} label={`Ligar nó ${node.tag}`} />}
    </div>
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

/** Chave mascarada + teste de conexão, no formato do card Gemini do mockup. */
function KeyCard({ provider, title, terms, system, onEdit }: { provider: "gemini" | "openai"; title: string; terms: string; system: AiSystem; onEdit: () => void }) {
  const { apiKey, models } = system.settings[provider];
  const { status, ms, message } = system.checks[provider];
  const configured = !!models.length;
  const testing = status === "testing";
  const ok = status === "ok";
  return (
    <Card title={title} terms={terms} className="pb-[12px] pt-[14px]" action={configured && <TextAction label={`Editar ${title}`} onClick={onEdit}>Editar</TextAction>}>
      <CardTitle>{title}</CardTitle>
      <p className={cn(DESC, "mt-[5px] truncate")}>
        {configured ? `${prettyModel(models[0])} • ${testing ? "Testando…" : ok ? `Conectada · ${ms}ms` : status === "error" ? "Falhou" : "Não testada"}` : "Não configurado"}
      </p>
      <div className="mt-[10px] flex items-center gap-[7px]">
        <button
          type="button"
          aria-label={`${title}: editar`}
          onClick={onEdit}
          className="flex h-[26px] w-[133px] items-center justify-between rounded-[8px] border border-white/[0.1] bg-[#232325] px-[10px] text-[11px] tracking-[0.02em] text-[#d6d6d9]"
        >
          <span className="font-medium">{apiKey ? `···· ···· ···· ${apiKey.slice(-4)}` : "Sem chave"}</span>
          {configured && (
            <span
              className={cn(
                "flex h-[14px] w-[14px] items-center justify-center rounded-full text-white transition-colors",
                testing ? "bg-transparent text-[#bdbdc2]" : ok ? "bg-[#3dbf6b]" : status === "error" ? "bg-[#c9806a]" : "bg-[#6b6b70]"
              )}
            >
              {testing ? <SpinnerIcon size={13} /> : ok ? <CheckIcon size={9} strokeWidth={3.2} /> : status === "error" ? <CloseIcon size={9} strokeWidth={3.2} /> : null}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={configured ? () => void system.check(provider) : onEdit}
          disabled={testing}
          className={cn(
            "flex h-[26px] w-[101px] items-center justify-center gap-[5px] rounded-[8px] border bg-[#232325] text-[11px] transition active:scale-95",
            "border-white/[0.1] text-[#d6d6d9] hover:bg-[#2a2a2d]",
            testing && "cursor-wait opacity-80"
          )}
        >
          {testing ? <SpinnerIcon size={12} /> : <CheckCircleIcon size={12} />}
          {testing ? "Testando…" : configured ? "Teste conexão" : "Configurar"}
        </button>
      </div>
      {status === "error" && <p className="mt-[8px] text-[10.5px] leading-[14px] text-[#d99a86] [overflow-wrap:anywhere]">{message}</p>}
    </Card>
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
  const { settings, update, nodes, toggleNode, metrics, active, targets, log, clearLog, checks, check } = system;
  const { msg, show } = useToast();
  const [query, setQuery] = useState<string | null>(null);
  const [showAllLog, setShowAllLog] = useState(false);
  const dash = "—";
  const { latencyMs, tokensPerSecond, memory } = metrics;
  const skill = activeSkill(settings);
  const canSheet = settings.onboarded; // no primeiro uso, quem abre os painéis é o onboarding

  const raise = (id: ProviderId) =>
    update((s) => {
      const i = s.order.indexOf(id);
      const order = [...s.order];
      [order[i - 1], order[i]] = [order[i], order[i - 1]];
      return { order };
    });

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

            {/* Nós Ollama */}
            <Card
              title="Nós Ollama local"
              terms={`ollama modelo url servidor ${nodes.map((n) => n.tag).join(" ")}`}
              className="pb-[13px] pt-[14px]"
              action={settings.ollama.baseUrl && <TextAction label="Editar Ollama" onClick={() => nav.openSheet("ollama")}>Editar</TextAction>}
            >
              <CardTitle>Nós Ollama local</CardTitle>
              {nodes.length ? (
                <div className="mt-[10px]">
                  {nodes.map((n, i) => (
                    <div key={n.tag}>
                      {i > 0 && <div className="my-[9px] ml-[15px] h-px bg-white/[0.08]" />}
                      <NodeRow node={n} active={active?.provider === "ollama" && active.model === n.tag} withToggle={i === 0} onToggle={(v) => toggleNode(n.tag, v)} />
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <p className={cn(DESC, "mt-[5px]")}>{settings.ollama.baseUrl ? "Nenhum modelo encontrado no servidor" : "Não configurado"}</p>
                  <div className="mt-[10px] flex">
                    <Chip onClick={() => nav.openSheet("ollama")}>Configurar Ollama</Chip>
                  </div>
                </>
              )}
              {checks.ollama.status === "error" && (
                <div className="mt-[10px] space-y-[8px]">
                  <p className="text-[10.5px] leading-[14px] text-[#d99a86] [overflow-wrap:anywhere]">{checks.ollama.message}</p>
                  <div className="flex">
                    <Chip onClick={() => void check("ollama")}>Tentar de novo</Chip>
                  </div>
                </div>
              )}
            </Card>

            <KeyCard provider="gemini" title="Chave Gemini" terms="google ai studio api key modelo" system={system} onEdit={() => nav.openSheet("gemini")} />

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

            <KeyCard provider="openai" title="OpenAI / OpenRouter" terms="api key chave base url compatível modelo" system={system} onEdit={() => nav.openSheet("openai")} />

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

            {/* Fila */}
            <Card title="Fila de provedores" terms="ordem prioridade rotatividade tempo limite timeout" className="pb-[13px] pt-[14px]">
              <CardTitle>Fila de provedores</CardTitle>
              <p className={cn(DESC, "mt-[5px]")}>Em 429, 5xx, timeout ou queda, o próximo da fila responde</p>
              <ol className="mt-[6px] divide-y divide-white/[0.08]">
                {settings.order.map((id, i) => {
                  const models = targets.filter((t) => t.provider === id).map((t) => t.model);
                  return (
                    <li key={id} className="flex items-center gap-[9px] py-[8px]">
                      <span className="w-[8px] text-[11px] tabular-nums text-[#86868b]">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className={cn("text-[12.5px] leading-[16px]", models.length ? "text-[#f1f1f3]" : "text-[#7e7e83]")}>{PROVIDER_NAME[id]}</div>
                        <div className={cn(DESC, "truncate")}>{models.join(" → ") || "Fora da fila"}</div>
                      </div>
                      {i > 0 && (
                        <button type="button" aria-label={`Subir ${PROVIDER_NAME[id]}`} onClick={() => raise(id)} className="flex h-[26px] w-[30px] items-center justify-center rounded-[8px] border border-white/[0.12] bg-white/[0.05] text-[#bcbcc1] active:scale-95">
                          <ArrowUpIcon size={13} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
              <div className="mt-[4px] flex items-center justify-between">
                <span className="text-[11px] text-[#8d8d92]">Tempo limite</span>
                <div className="flex gap-[5px]">
                  {TIMEOUT_OPTIONS.map((t) => (
                    <Chip key={t} active={settings.timeoutS === t} onClick={() => update({ timeoutS: t })}>
                      {t}s
                    </Chip>
                  ))}
                </div>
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
                        {e.from} → {e.to ?? "sem alternativa"}
                      </div>
                      <div className="line-clamp-2 text-[10.5px] leading-[14px] text-[#7e7e83]">{e.detail}</div>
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
      </div>

      <Toast msg={msg} bottom={22} />
      {canSheet && (nav.sheet === "ollama" || nav.sheet === "gemini" || nav.sheet === "openai") && (
        <ProviderSheet key={nav.sheet} provider={nav.sheet} system={system} onClose={nav.back} />
      )}
      {nav.sheet === "skill" && <SkillSheet key={skill.id} system={system} onClose={nav.back} />}
    </div>
  );
}
