import { useState, type ReactNode } from "react";
import { missingField } from "../ai/catalog";
import { tierBlock, tierOf } from "../ai/tier";
import type { AiConfig } from "../ai/types";
import { duplicateAi, moveAi, removeAi, toggleAi, upsertAi } from "../state/settings";
import type { AiSystem } from "../state/useAiSystem";
import type { ScreenNav } from "../state/useScreenNav";
import { cn } from "../utils/cn";
import { StatusLine } from "./AiSheet";
import { ArrowDownIcon, ArrowUpIcon, CopyIcon, PencilIcon, PlusIcon, SpinnerIcon, TrashIcon } from "./icons";
import { Chip, TierBadge, Toggle } from "./ui";

const ACTION = "flex h-[26px] items-center justify-center rounded-[8px] border border-white/[0.1] bg-[#232325] text-[#d6d6d9] transition hover:bg-[#2a2a2d] active:scale-95 disabled:opacity-35";

function IconAction({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className={cn(ACTION, "w-[26px]")}>
      {children}
    </button>
  );
}

function AiRow({ ai, index, total, system, onEdit }: { ai: AiConfig; index: number; total: number; system: AiSystem; onEdit: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const status = system.statusOf(ai);
  const missing = missingField(ai);
  const tier = tierOf(ai);
  const { freeOnly } = system.settings;
  const blocked = tierBlock(ai, freeOnly);
  const testing = status?.status === "testing";
  const change = (fn: (ais: AiConfig[]) => AiConfig[]) => system.update((s) => ({ ais: fn(s.ais) }));

  const [dot, text] = !ai.enabled
    ? ["#6b6b70", "Desligada"]
    : missing
      ? ["#d99a86", missing]
      : blocked
        ? ["#8a8a8f", blocked]
      : status?.status === "error"
        ? ["#d99a86", "Falhou"]
        : system.active?.id === ai.id
          ? ["#3dbf6b", "Ativa"]
          : ["#e5a93d", "Pronta"];

  return (
    <li aria-label={ai.name} className="py-[11px]">
      <div className="flex items-center">
        <span className="mr-[7px] h-[8px] w-[8px] shrink-0 rounded-full transition-colors" style={{ background: dot, boxShadow: ai.enabled ? `0 0 6px ${dot}66` : "none" }} />
        <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
          <span className="flex items-center gap-[6px]">
            <span className="truncate text-[14px] font-medium leading-[18px] text-[#f1f1f3]">
              {index + 1}. {ai.name}
            </span>
            <TierBadge tier={tier} />
          </span>
          <span className="block truncate text-[10.5px] leading-[14px] text-[#86868b]">
            {text}
            {ai.image && " • Imagem"}
            {ai.model && ` • ${ai.model}`}
          </span>
        </button>
        <div className="ml-2 flex">
          <Toggle checked={ai.enabled} onChange={(v) => change((l) => toggleAi(l, ai.id, v))} label={`Ligar ${ai.name}`} />
        </div>
      </div>
      <div className="mt-[8px] flex gap-[3px]">
        <button type="button" aria-label={`Testar conexão: ${ai.name}`} onClick={() => void system.test(ai)} disabled={!!missing || !!blocked || testing} className={cn(ACTION, "min-w-0 flex-1 gap-[4px] whitespace-nowrap text-[11px]")}>
          {testing && <SpinnerIcon size={11} />}
          {testing ? "Testando…" : "Testar conexão"}
        </button>
        <IconAction label={`Subir ${ai.name}`} disabled={!index} onClick={() => change((l) => moveAi(l, ai.id, -1))}>
          <ArrowUpIcon size={13} />
        </IconAction>
        <IconAction label={`Descer ${ai.name}`} disabled={index === total - 1} onClick={() => change((l) => moveAi(l, ai.id, 1))}>
          <ArrowDownIcon size={13} />
        </IconAction>
        <IconAction label={`Editar ${ai.name}`} onClick={onEdit}>
          <PencilIcon size={13} />
        </IconAction>
        <IconAction label={`Duplicar ${ai.name}`} onClick={() => change((l) => duplicateAi(l, ai.id))}>
          <CopyIcon size={13} />
        </IconAction>
        <IconAction label={`Excluir ${ai.name}`} onClick={() => setConfirming((v) => !v)}>
          <TrashIcon size={13} />
        </IconAction>
      </div>
      {tier === "paid" && !freeOnly && (
        <div className="mt-[8px] flex items-center gap-[6px]">
          <span className="min-w-0 flex-1 text-[10.5px] leading-[14px] text-[#7e7e83]">{ai.allowPaid ? "Pode gerar cobrança na sua conta" : "Não será chamada sem permissão"}</span>
          <Chip active={ai.allowPaid} onClick={() => change((l) => upsertAi(l, { ...ai, allowPaid: !ai.allowPaid }))}>
            {ai.allowPaid ? "Pago permitido" : "Permitir Pagos"}
          </Chip>
        </div>
      )}
      {confirming && (
        <div className="mt-[8px] flex items-center gap-[6px]">
          <span className="min-w-0 flex-1 text-[11px] text-[#d99a86]">Excluir esta IA?</span>
          <Chip onClick={() => setConfirming(false)}>Cancelar</Chip>
          <Chip onClick={() => change((l) => removeAi(l, ai.id))}>Excluir</Chip>
        </div>
      )}
      {status && !testing && (
        <div className="mt-[7px]">
          <StatusLine status={status} />
        </div>
      )}
    </li>
  );
}

/** Fila de IAs: ordem de resposta e de fallback, definida pelo usuário. */
export function AiQueue({ system, nav }: { system: AiSystem; nav: ScreenNav }) {
  const { ais } = system.settings;
  return (
    <>
      <div className="mt-[10px] flex items-center justify-between gap-3 border-b border-white/[0.08] pb-[11px]">
        <div>
          <div className="text-[13px] font-medium leading-[17px] text-[#f1f1f3]">Apenas modelos Free</div>
          <p className="mt-[2px] text-[10.5px] leading-[14px] text-[#7e7e83]">Ignora tudo que for Pago na fila</p>
        </div>
        <Toggle checked={system.settings.freeOnly} onChange={(freeOnly) => system.update({ freeOnly })} label="Apenas modelos Free" />
      </div>
      {ais.length > 0 && (
        <ul aria-label="Fila de IAs" className="mt-[2px] divide-y divide-white/[0.08]">
          {ais.map((ai, i) => (
            <AiRow key={ai.id} ai={ai} index={i} total={ais.length} system={system} onEdit={() => nav.openSheet(`ia:${ai.id}`)} />
          ))}
        </ul>
      )}
      <button type="button" onClick={() => nav.openSheet("ia:nova")} className={cn(ACTION, "mt-[8px] h-[32px] w-full gap-[6px] text-[12px]")}>
        <PlusIcon size={13} /> Adicionar IA
      </button>
    </>
  );
}
