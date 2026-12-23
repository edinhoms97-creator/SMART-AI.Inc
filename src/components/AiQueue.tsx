import { useState } from "react";
import { flattenProviders, missingField } from "../ai/catalog";
import { tierBlock, tierOf } from "../ai/tier";
import type { Provider } from "../ai/types";
import { duplicateProvider, move, patchItem, patchModel, remove } from "../state/settings";
import type { AiStatus, AiSystem } from "../state/useAiSystem";
import type { ScreenNav } from "../state/useScreenNav";
import { cn } from "../utils/cn";
import { ArrowDownIcon, ArrowUpIcon, CopyIcon, PencilIcon, PlusIcon, SpinnerIcon, TrashIcon } from "./icons";
import { ACTION, Chip, IconAction, TierBadge, Toggle } from "./ui";

export function StatusLine({ status }: { status: AiStatus | null }) {
  if (!status || status.status === "testing") return null;
  return status.status === "ok" ? (
    <p role="status" className="text-[10.5px] leading-[14px] text-[#9fdcb6]">
      OK · {status.ms} ms{status.message && ` · ${status.message}`}
    </p>
  ) : (
    <p role="alert" className="text-[10.5px] leading-[14px] text-[#d99a86] [overflow-wrap:anywhere]">
      {status.message}
    </p>
  );
}

function KeyRow({ provider: p, index, total, system, onEdit }: { provider: Provider; index: number; total: number; system: AiSystem; onEdit: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const { freeOnly } = system.settings;
  const models = flattenProviders([{ ...p, enabled: true }], null).filter((a) => a.enabled);
  const missing = missingField({ ...p, model: models[0]?.model ?? "" });
  const usable = missing ? [] : models.filter((a) => !tierBlock(a, freeOnly));
  const testing = models.some((a) => system.statusOf(a)?.status === "testing");
  const change = (fn: (l: Provider[]) => Provider[]) => system.update((s) => ({ providers: fn(s.providers) }));

  const [dot, text] = !p.enabled
    ? ["#6b6b70", "Desligada"]
    : missing
      ? ["#d99a86", missing]
      : !usable.length
        ? ["#8a8a8f", tierBlock(models[0], freeOnly)]
        : usable.every((a) => system.statusOf(a)?.status === "error")
          ? ["#d99a86", "Falhou"]
          : system.active?.keyId === p.id
            ? ["#3dbf6b", "Ativa"]
            : ["#e5a93d", "Pronta"];

  return (
    <li aria-label={p.name} className="py-[11px]">
      <div className="flex items-center">
        <span className="mr-[7px] h-[8px] w-[8px] shrink-0 rounded-full transition-colors" style={{ background: dot!, boxShadow: p.enabled ? `0 0 6px ${dot}66` : "none" }} />
        <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-[14px] font-medium leading-[18px] text-[#f1f1f3]">
            {index + 1}. {p.name}
          </span>
          <span className="block truncate text-[10.5px] leading-[14px] text-[#86868b]">
            {text} • {models.length} {models.length === 1 ? "modelo" : "modelos"}
          </span>
        </button>
        <div className="ml-2 flex">
          <Toggle checked={p.enabled} onChange={(enabled) => change((l) => patchItem(l, p.id, { enabled }))} label={`Ligar ${p.name}`} />
        </div>
      </div>
      {models.length > 0 && (
        <ol aria-label={`Modelos de ${p.name}`} className="mt-[7px] space-y-[5px] border-l border-white/[0.12] pl-[9px]">
          {models.map((a) => {
            const status = system.statusOf(a);
            const paid = tierOf(a) === "paid";
            return (
              <li key={a.id}>
                <div className="flex min-h-[18px] items-center gap-[6px]">
                  <span className={cn("min-w-0 truncate text-[11px] leading-[15px]", !missing && tierBlock(a, freeOnly) ? "text-[#7e7e83]" : "text-[#d2d2d5]")}>{a.model}</span>
                  <TierBadge tier={paid ? "paid" : "free"} />
                  {system.active?.id === a.id && <span className="shrink-0 text-[9.5px] text-[#9fdcb6]">em uso</span>}
                  {status?.status === "testing" && <SpinnerIcon size={10} className="shrink-0" />}
                </div>
                {paid && !freeOnly && (
                  <div className="mt-[4px] flex items-center gap-[6px]">
                    <span className="min-w-0 flex-1 text-[10.5px] leading-[14px] text-[#7e7e83]">{a.allowPaid ? "Pode gerar cobrança na sua conta" : "Não será chamado sem permissão"}</span>
                    <Chip active={a.allowPaid} onClick={() => change((l) => patchModel(l, a.id, { allowPaid: !a.allowPaid }))}>
                      {a.allowPaid ? "Pago permitido" : "Permitir Pagos"}
                    </Chip>
                  </div>
                )}
                <StatusLine status={status} />
              </li>
            );
          })}
        </ol>
      )}
      <div className="mt-[8px] flex gap-[3px]">
        <button type="button" aria-label={`Testar conexão: ${p.name}`} onClick={() => void system.testKey(p)} disabled={!usable.length || testing} className={cn(ACTION, "min-w-0 flex-1 gap-[4px] whitespace-nowrap text-[11px]")}>
          {testing && <SpinnerIcon size={11} />}
          {testing ? "Testando…" : "Testar conexão"}
        </button>
        <IconAction label={`Subir ${p.name}`} disabled={!index} onClick={() => change((l) => move(l, index, -1))}>
          <ArrowUpIcon size={13} />
        </IconAction>
        <IconAction label={`Descer ${p.name}`} disabled={index === total - 1} onClick={() => change((l) => move(l, index, 1))}>
          <ArrowDownIcon size={13} />
        </IconAction>
        <IconAction label={`Editar ${p.name}`} onClick={onEdit}>
          <PencilIcon size={13} />
        </IconAction>
        <IconAction label={`Duplicar ${p.name}`} onClick={() => change((l) => duplicateProvider(l, p.id))}>
          <CopyIcon size={13} />
        </IconAction>
        <IconAction label={`Excluir ${p.name}`} onClick={() => setConfirming((v) => !v)}>
          <TrashIcon size={13} />
        </IconAction>
      </div>
      {confirming && (
        <div className="mt-[8px] flex items-center gap-[6px]">
          <span className="min-w-0 flex-1 text-[11px] text-[#d99a86]">Excluir a chave e os modelos dela?</span>
          <Chip onClick={() => setConfirming(false)}>Cancelar</Chip>
          <Chip onClick={() => change((l) => remove(l, p.id))}>Excluir</Chip>
        </div>
      )}
    </li>
  );
}

/** Fila de chaves e, dentro de cada uma, de modelos: a ordem é do usuário. */
export function AiQueue({ system, nav }: { system: AiSystem; nav: ScreenNav }) {
  const { providers } = system.settings;
  return (
    <>
      <div className="mt-[10px] flex items-center justify-between gap-3 border-b border-white/[0.08] pb-[11px]">
        <div>
          <div className="text-[13px] font-medium leading-[17px] text-[#f1f1f3]">Apenas modelos Free</div>
          <p className="mt-[2px] text-[10.5px] leading-[14px] text-[#7e7e83]">Ignora tudo que for Pago na fila</p>
        </div>
        <Toggle checked={system.settings.freeOnly} onChange={(freeOnly) => system.update({ freeOnly })} label="Apenas modelos Free" />
      </div>
      {providers.length > 0 && (
        <ul aria-label="Fila de IAs" className="mt-[2px] divide-y divide-white/[0.08]">
          {providers.map((p, i) => (
            <KeyRow key={p.id} provider={p} index={i} total={providers.length} system={system} onEdit={() => nav.openSheet(`ia:${p.id}`)} />
          ))}
        </ul>
      )}
      <button type="button" onClick={() => nav.openSheet("ia:nova")} className={cn(ACTION, "mt-[8px] h-[32px] w-full gap-[6px] text-[12px]")}>
        <PlusIcon size={13} /> Adicionar IA
      </button>
    </>
  );
}
