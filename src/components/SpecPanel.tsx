import { useState } from "react";
import { DESIGN_TOKENS, SPEC, type ScreenId } from "../spec";

export function BboxOverlay({ screen }: { screen: ScreenId }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[60]">
      {SPEC.filter((c) => c.screen === screen).map((c) => (
        <div
          key={c.id}
          className="absolute border border-dashed border-[#9fe0bb]/80 bg-[#9fe0bb]/[0.05]"
          style={{ left: `${c.bbox_pct.x}%`, top: `${c.bbox_pct.y}%`, width: `${c.bbox_pct.w}%`, height: `${c.bbox_pct.h}%` }}
        >
          <span className="absolute -top-[7px] left-0 whitespace-nowrap rounded-sm bg-black/80 px-[2px] font-mono text-[5.5px] leading-[7px] text-[#9fe0bb]">
            {c.id}
          </span>
        </div>
      ))}
    </div>
  );
}

export function SpecDrawer({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const json = JSON.stringify({ design_tokens: DESIGN_TOKENS, COMPONENT_SPEC_JSON: SPEC }, null, 2);
  return (
    <aside className="fixed inset-y-0 right-0 z-[100] flex w-full max-w-[460px] flex-col border-l pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] border-white/10 bg-[#0f1011]/95 shadow-2xl backdrop-blur-xl">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div>
          <div className="text-[13px] font-semibold text-white">COMPONENT_SPEC_JSON</div>
          <div className="text-[11px] text-[#86868b]">{SPEC.length} componentes · bbox em % da tela (299×666)</div>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => {
              navigator.clipboard?.writeText(json).catch(() => undefined);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }}
            className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-[12px] text-white transition hover:bg-white/10"
          >
            {copied ? "Copiado ✓" : "Copiar JSON"}
          </button>
          <button onClick={onClose} className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-[12px] text-white transition hover:bg-white/10">
            Fechar
          </button>
        </div>
      </div>
      <pre className="flex-1 overflow-auto p-4 font-mono text-[10.5px] leading-[15px] text-[#c9d2cc]">{json}</pre>
    </aside>
  );
}
