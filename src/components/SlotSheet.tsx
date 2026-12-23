import { SLOTS, slotOf, type SlotChoice, type SlotId } from "../ai/slots";
import { flattenProviders, missingField } from "../ai/catalog";
import { tierBlock, tierOf } from "../ai/tier";
import type { AiConfig } from "../ai/types";
import { move } from "../state/settings";
import type { AiSystem } from "../state/useAiSystem";
import type { ScreenNav } from "../state/useScreenNav";
import { cn } from "../utils/cn";
import { StatusLine } from "./AiQueue";
import { routeName } from "./AnswerDetails";
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, CloseIcon, PlusIcon } from "./icons";
import { Chip, IconAction, Sheet, TierBadge } from "./ui";

const HINT = "text-[10.5px] leading-[14px] text-[#7e7e83]";
const rest = (n: number) => (n > 1 ? ` +${n - 1}` : "");

/** "Auto · gemini-3.5-flash +2" */
export function slotSummary(system: AiSystem, id: SlotId) {
  const queue = system.queueFor(id);
  const mode = system.settings.slots[id].mode === "auto" ? "Auto" : "Manual";
  const { active, pinned, option } = system.routeOf(id);
  if (pinned) return `${mode} · opt-${option} ativa: ${active!.model}`;
  return `${mode} · ${queue.length ? `${queue[0].model}${rest(queue.length)}` : id === "video" ? "sem modelo: roteiro e prompt" : "nenhum modelo disponível"}`;
}

/** Aparece quando a opção 1 falhou e outra foi fixada no lugar dela. */
function RouteCard({ id, system }: { id: SlotId; system: AiSystem }) {
  const { active, first, option, pinned } = system.routeOf(id);
  if (!pinned) return null;
  const status = system.statusOf(first!);
  const testing = status?.status === "testing";
  return (
    <section aria-label="Rota ativa" className="mt-[10px] rounded-[10px] border border-[#e5a93d]/30 bg-[#e5a93d]/[0.07] px-[11px] py-[9px]">
      <p className="text-[12px] leading-[16px] text-[#f1f1f3] [overflow-wrap:anywhere]">
        Ativo: {routeName(active!.name, active!.model)} <span className="whitespace-nowrap text-[#e8c786]">· opt-{option}</span>
      </p>
      <p className={cn(HINT, "mt-[2px] [overflow-wrap:anywhere]")}>A opção 1, {routeName(first!.name, first!.model)}, falhou. As próximas mensagens continuam nesta.</p>
      <StatusLine status={status} />
      <div className="mt-[8px] flex flex-wrap gap-[6px]">
        <Chip disabled={testing} onClick={() => void system.revalidate(id)}>
          {testing ? "Testando opção 1…" : "Revalidar opção 1"}
        </Chip>
        <Chip onClick={() => system.resetRoute(id)}>Voltar ao topo da fila</Chip>
      </div>
    </section>
  );
}

function ModelName({ ai, note }: { ai: AiConfig; note?: string | null }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-[6px]">
        <span className="min-w-0 truncate text-[12px] leading-[15px] text-[#f1f1f3]">{ai.model}</span>
        <TierBadge tier={tierOf(ai)} />
      </span>
      <span className={cn(HINT, "block truncate")}>{[ai.name, note].filter(Boolean).join(" · ")}</span>
    </span>
  );
}

/** Quem atende um slot: escolha automática, ou modelos e ordem definidos pelo usuário. */
export function SlotSheet({ id, system, onClose }: { id: SlotId; system: AiSystem; onClose: () => void }) {
  const slot = slotOf(id);
  const { settings, update } = system;
  const choice = settings.slots[id];
  const queue = system.queueFor(id);
  const able = flattenProviders(settings.providers, null).filter((a) => a.caps.includes(id));
  const picked = choice.order.flatMap((x) => able.find((a) => a.id === x) ?? []);
  const others = able.filter((a) => !choice.order.includes(a.id));
  const set = (patch: Partial<SlotChoice>) => update((s) => ({ slots: { ...s.slots, [id]: { ...s.slots[id], ...patch } } }));
  const ids = picked.map((a) => a.id);
  const why = (a: AiConfig) => (a.enabled ? (missingField(a) ?? tierBlock(a, settings.freeOnly)) : "Desligado");

  return (
    <Sheet title={slot.name} onClose={onClose}>
      <p className={HINT}>{slot.description}</p>
      <RouteCard id={id} system={system} />
      <div className="mt-[10px] flex gap-[6px]">
        <Chip active={choice.mode === "auto"} onClick={() => set({ mode: "auto" })}>
          Auto (Melhor disponível)
        </Chip>
        {/* começa pela ordem que já valia no automático */}
        <Chip active={choice.mode === "manual"} onClick={() => choice.mode === "auto" && set({ mode: "manual", order: picked.length ? ids : queue.map((a) => a.id) })}>
          Manual
        </Chip>
      </div>
      {choice.mode === "auto" ? (
        <>
          <p className={cn(HINT, "mt-[10px]")}>{queue.length ? "Ordem de resposta agora, pela fila de chaves:" : id === "video" ? "Nenhum modelo de vídeo ativo: o pedido vira roteiro e prompt otimizado, com aviso." : `Nenhum modelo ativo com a capacidade ${slot.name}.`}</p>
          <ol aria-label="Ordem automática" className="mt-[4px] divide-y divide-white/[0.08]">
            {queue.map((a, i) => (
              <li key={a.id} className="flex items-center gap-[8px] py-[8px]">
                <span className="w-[14px] shrink-0 text-[11px] tabular-nums text-[#86868b]">{i + 1}.</span>
                <ModelName ai={a} />
              </li>
            ))}
          </ol>
        </>
      ) : (
        <>
          <p className={cn(HINT, "mt-[10px]")}>{picked.length ? "Só estes respondem, nesta ordem:" : "Escolha ao menos um modelo abaixo."}</p>
          <ol aria-label="Modelos escolhidos" className="mt-[4px] divide-y divide-white/[0.08]">
            {picked.map((a, i) => (
              <li key={a.id} aria-label={a.model} className="flex items-center gap-[3px] py-[8px]">
                <span className="mr-[5px] w-[14px] shrink-0 text-[11px] tabular-nums text-[#86868b]">{i + 1}.</span>
                <ModelName ai={a} note={why(a)} />
                <IconAction label={`Subir ${a.model}`} disabled={!i} onClick={() => set({ order: move(ids, i, -1) })}>
                  <ArrowUpIcon size={13} />
                </IconAction>
                <IconAction label={`Descer ${a.model}`} disabled={i === picked.length - 1} onClick={() => set({ order: move(ids, i, 1) })}>
                  <ArrowDownIcon size={13} />
                </IconAction>
                <IconAction label={`Tirar ${a.model}`} onClick={() => set({ order: ids.filter((x) => x !== a.id) })}>
                  <CloseIcon size={13} />
                </IconAction>
              </li>
            ))}
          </ol>
          {others.length > 0 && (
            <>
              <p className={cn(HINT, "mt-[10px]")}>Outros com esta capacidade:</p>
              <ul aria-label="Modelos disponíveis" className="mt-[2px] divide-y divide-white/[0.08]">
                {others.map((a) => (
                  <li key={a.id} className="flex items-center gap-[8px] py-[8px]">
                    <ModelName ai={a} note={why(a)} />
                    <IconAction label={`Escolher ${a.model}`} onClick={() => set({ order: [...ids, a.id] })}>
                      <PlusIcon size={13} />
                    </IconAction>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <p className={cn(HINT, "mt-[10px]")}>As capacidades de cada modelo são marcadas ao editar a chave, na Fila de IAs.</p>
    </Sheet>
  );
}

/** Seletor rápido do topo do chat. */
export function SlotPicker({ system, nav }: { system: AiSystem; nav: ScreenNav }) {
  const { slot } = system.settings;
  return (
    <Sheet title="Modo do chat" onClose={nav.back}>
      <RouteCard id={slot} system={system} />
      <ul className="divide-y divide-white/[0.08]">
        {SLOTS.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              aria-pressed={s.id === slot}
              onClick={() => {
                system.update({ slot: s.id });
                nav.back();
              }}
              className="flex w-full items-center gap-[10px] py-[9px] text-left transition active:opacity-70"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium leading-[18px] text-[#f1f1f3]">{s.name}</span>
                <span className={cn(HINT, "block")}>{s.description}</span>
                <span className="block truncate text-[10.5px] leading-[14px] text-[#a9a9ae]">{slotSummary(system, s.id)}</span>
              </span>
              {s.id === slot && <CheckIcon size={16} className="shrink-0 text-[#9fdcb6]" />}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
