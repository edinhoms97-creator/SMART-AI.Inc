import type { ReactNode } from "react";
import type { AiSystem, OllamaNode } from "../state/useAiSystem";
import { VRAM_TOTAL } from "../state/useAiSystem";
import { cn } from "../utils/cn";
import { CheckCircleIcon, CheckIcon, MenuIcon, SearchIcon, SpinnerIcon } from "./icons";
import { StatusBar } from "./Phone";
import { Bar, Toast, Toggle, useToast } from "./ui";

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={cn("rounded-[14px] border border-white/[0.07] bg-[#1b1b1d] px-[13px]", className)}
      style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.045), 0 8px 20px -14px rgba(0,0,0,.9)" }}
    >
      {children}
    </section>
  );
}

function NodeRow({ node, active, onToggle, withToggle }: { node: OllamaNode; active: boolean; onToggle: (v: boolean) => void; withToggle: boolean }) {
  const dot = !node.enabled ? "#6b6b70" : active ? "#3dbf6b" : "#e5a93d";
  const status = !node.enabled ? "Desligado" : active ? "Ativo" : "Pronto";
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
        <div className="text-[14px] font-medium leading-[18px] text-[#f1f1f3]">{node.tag}</div>
        <div className="flex h-[14px] items-center gap-[8px] text-[10.5px] text-[#86868b]">
          <span>
            {status}
            {node.enabled ? ` • ${node.latencyMs}ms` : ""}
          </span>
          {active && <Bar value={node.latencyMs / 25} height={4} className="w-[40px]" />}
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

export function SettingsScreen({ system, onMenu }: { system: AiSystem; onMenu?: () => void }) {
  const { nodes, toggleNode, autoFallback, setAutoFallback, gemini, testGemini, metrics, activeLocal } = system;
  const { msg, show } = useToast();
  const [llama, mistral] = nodes;
  const dash = "—";

  return (
    <div className="relative h-full w-full bg-[#121213] text-white" style={{ backgroundImage: "radial-gradient(90% 40% at 50% 0%, rgba(255,255,255,.04), transparent 70%)" }}>
      <StatusBar tone="light" />

      {/* top bar */}
      <div className="absolute inset-x-4 top-[calc(56px+var(--shift))] z-20 flex h-[30px] items-center justify-between">
        <button aria-label={onMenu ? "Voltar ao chat" : "Menu"} onClick={onMenu ?? (() => show("Menu"))} className="flex h-[30px] w-[54px] items-center justify-center rounded-full border border-white/[0.1] bg-[#1f1f21] text-white transition active:scale-95 hover:bg-[#28282a]">
          <MenuIcon size={17} />
        </button>
        <h1 className="text-[15px] font-medium tracking-[-0.01em] text-[#f2f2f4]">Painel de Controle</h1>
        <button aria-label="Buscar" onClick={() => show("Buscar configurações")} className="flex h-[30px] w-[53px] items-center justify-center rounded-full border border-white/[0.1] bg-[#1f1f21] text-white transition active:scale-95 hover:bg-[#28282a]">
          <SearchIcon size={16} />
        </button>
      </div>

      {/* scroll content */}
      <div className="no-scrollbar absolute inset-x-0 bottom-0 top-[calc(96px+var(--shift))] overflow-y-auto px-4 pb-[calc(40px+var(--lift))] pt-[18px]">
        <h2 className="text-[20px] font-semibold leading-[26px] tracking-[-0.02em] text-[#f5f5f7]">Configurações de IA</h2>

        <div className="mt-[18px] space-y-[14px]">
          {/* Card 1 — Auto-Fallback */}
          <Card className="flex h-[77px] items-start justify-between pt-[15px] bleed:h-auto bleed:min-h-[77px] bleed:pb-[13px]">
            <div>
              <h3 className="text-[14px] font-semibold leading-[17px] text-[#f1f1f3]">Auto-Fallback</h3>
              <p className="mt-[5px] text-[10.5px] leading-[14px] text-[#7e7e83]">
                Alternar em caso de falha •<br />
                Redirecionar para API se o nó local falhar
              </p>
            </div>
            <div className="pt-[2px]">
              <Toggle
                checked={autoFallback}
                onChange={(v) => {
                  setAutoFallback(v);
                  show(v ? "Auto-Fallback ativado" : "Auto-Fallback desativado");
                }}
                label="Auto-Fallback"
              />
            </div>
          </Card>

          {/* Card 2 — Nós Ollama */}
          <Card className="pb-[13px] pt-[14px]">
            <h3 className="text-[14px] font-semibold leading-[17px] text-[#f1f1f3]">Nós Ollama local</h3>
            <div className="mt-[10px]">
              <NodeRow node={llama} active={activeLocal?.id === "llama"} withToggle onToggle={(v) => toggleNode("llama", v)} />
              <div className="my-[9px] ml-[15px] h-px bg-white/[0.08]" />
              <NodeRow node={mistral} active={activeLocal?.id === "mistral"} withToggle={false} onToggle={(v) => toggleNode("mistral", v)} />
            </div>
          </Card>

          {/* Card 3 — Gemini */}
          <Card className="pb-[12px] pt-[14px]">
            <h3 className="text-[14px] font-semibold leading-[17px] text-[#f1f1f3]">Chave Gemini</h3>
            <p className="mt-[5px] text-[10.5px] leading-[14px] text-[#7e7e83]">
              Gemini 1.5 Pro • {gemini.status === "testing" ? "Testando…" : gemini.status === "ok" ? `Conectada · ${gemini.ms}ms` : "Conectada"}
            </p>
            <div className="mt-[10px] flex items-center gap-[7px]">
              <div className="flex h-[26px] w-[133px] items-center justify-between rounded-[8px] border border-white/[0.1] bg-[#232325] px-[10px] text-[11px] tracking-[0.02em] text-[#d6d6d9]">
                <span className="font-medium">···· ···· ···· 9B2C</span>
                <span
                  className={cn(
                    "flex h-[14px] w-[14px] items-center justify-center rounded-full text-white transition-colors",
                    gemini.status === "testing" ? "bg-transparent text-[#bdbdc2]" : "bg-[#3dbf6b]"
                  )}
                >
                  {gemini.status === "testing" ? <SpinnerIcon size={13} /> : <CheckIcon size={9} strokeWidth={3.2} />}
                </span>
              </div>
              <button
                onClick={testGemini}
                disabled={gemini.status === "testing"}
                className={cn(
                  "flex h-[26px] w-[101px] items-center justify-center gap-[5px] rounded-[8px] border bg-[#232325] text-[11px] transition active:scale-95",
                  gemini.status === "ok" ? "border-[#3dbf6b]/40 text-[#9fdcb6]" : "border-white/[0.1] text-[#d6d6d9] hover:bg-[#2a2a2d]",
                  gemini.status === "testing" && "cursor-wait opacity-80"
                )}
              >
                {gemini.status === "testing" ? <SpinnerIcon size={12} /> : <CheckCircleIcon size={12} />}
                {gemini.status === "testing" ? "Testando…" : gemini.status === "ok" ? "Conexão OK" : "Teste conexão"}
              </button>
            </div>
          </Card>

          {/* Card 4 — Consumo e Latência */}
          <Card className="pb-[14px] pt-[14px]">
            <h3 className="text-[14px] font-semibold leading-[17px] text-[#f1f1f3]">Consumo e Latência</h3>
            <div className="mt-[11px] space-y-[12px]">
              <Metric label="Latência média:" value={metrics.online ? `${Math.round(metrics.latency)} ms` : dash} fill={metrics.latencyFill} />
              <Metric label="Velocidade:" value={metrics.online ? `${metrics.speed.toFixed(1)} tokens/s` : dash} fill={metrics.speedFill} />
              <Metric label="Uso de VRAM:" value={`${metrics.vram.toFixed(1)} GB / ${VRAM_TOTAL} GB`} fill={metrics.vramFill} />
            </div>
          </Card>
        </div>
      </div>

      <Toast msg={msg} bottom={22} />
    </div>
  );
}
