import { useCallback, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import type { Tier } from "../ai/types";
import { COPY_LABEL, copyText, useCopy } from "../utils/clipboard";
import { cn } from "../utils/cn";
import { CheckIcon, CopyIcon } from "./icons";

/* ---------- Toggle (38 x 22) ---------- */
export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={cn(
        "relative h-[22px] w-[38px] shrink-0 rounded-full outline-none transition-colors duration-200",
        "focus-visible:ring-2 focus-visible:ring-white/40 active:scale-95",
        checked ? "bg-[#c3d3c9]" : "bg-[#3a3a3d]"
      )}
      style={{ boxShadow: "inset 0 1px 2px rgba(0,0,0,.25)" }}
    >
      <span
        className={cn(
          "absolute top-[2px] h-[18px] w-[18px] rounded-full transition-all duration-200",
          checked ? "left-[18px] bg-white" : "left-[2px] bg-[#8e8e93]"
        )}
        style={{ boxShadow: "0 1px 3px rgba(0,0,0,.4)" }}
      />
    </button>
  );
}

/* ---------- Horizontal metric bar ---------- */
export function Bar({ value, height = 5, className }: { value: number; height?: number; className?: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div className={cn("w-full overflow-hidden rounded-full bg-[#38383b]", className)} style={{ height }}>
      <div
        className="h-full rounded-full transition-[width] duration-700 ease-out"
        style={{
          width: `${pct}%`,
          background: "linear-gradient(90deg,#8d8e92 0%,#cfd5cc 60%,#eef3ea 100%)",
          boxShadow: "0 0 8px rgba(233,239,230,.28)",
        }}
      />
    </div>
  );
}

/* ---------- Toast ---------- */
export function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  const t = useRef<number | undefined>(undefined);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => setMsg(null), 1800);
  }, []);
  useEffect(() => () => window.clearTimeout(t.current), []);
  return { msg, show };
}

export function Toast({ msg, bottom = 78, light = false }: { msg: string | null; bottom?: number; light?: boolean }) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full border px-3 py-1.5 text-[11px] font-medium backdrop-blur-md transition-all duration-300",
        light ? "border-black/10 bg-white/90 text-black" : "border-white/15 bg-[#2a2a2c]/95 text-white",
        msg ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0"
      )}
      style={{ bottom: `calc(${bottom}px + var(--lift))` }}
      role="status"
    >
      {msg ?? ""}
    </div>
  );
}

/* ---------- Chip de ação ---------- */
export function Chip({ icon, children, onClick, active, label, disabled, expanded }: { /** Para chips que abrem um painel. */ expanded?: boolean; icon?: ReactNode; children: ReactNode; onClick: () => void; active?: boolean; /** Nome acessível, para chips só com ícone. */ label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-expanded={expanded}
      aria-label={label}
      title={label}
      disabled={disabled}
      className={cn(
        "flex h-[22px] shrink-0 items-center gap-[5px] rounded-[8px] border px-[8px] text-[11px] transition active:scale-95 disabled:opacity-50",
        active ? "border-white/30 bg-white/15 text-white" : "border-white/[0.12] bg-white/[0.05] text-[#bcbcc1] hover:bg-white/10 hover:text-white"
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function CopyChip({ text, label = "Copiar", disabled }: { text: () => string; label?: string; disabled?: boolean }) {
  const { state, copy } = useCopy();
  return (
    <Chip icon={state === "ok" ? <CheckIcon size={11} /> : <CopyIcon size={11} />} disabled={disabled} onClick={() => void copy(() => copyText(text()))}>
      {state === "idle" ? label : COPY_LABEL[state]}
    </Chip>
  );
}

/* ---------- Botões de ação das listas ---------- */
export const ACTION = "flex h-[26px] items-center justify-center rounded-[8px] border border-white/[0.1] bg-[#232325] text-[#d6d6d9] transition hover:bg-[#2a2a2d] active:scale-95 disabled:opacity-35";

export function IconAction({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className={cn(ACTION, "w-[26px] shrink-0")}>
      {children}
    </button>
  );
}

/* ---------- Free / Pago ---------- */
export function TierBadge({ tier }: { tier: Tier }) {
  return (
    <span className={cn("shrink-0 rounded-full border px-[6px] text-[9.5px] font-medium leading-[14px]", tier === "free" ? "border-[#3dbf6b]/35 text-[#9fdcb6]" : "border-[#e5a93d]/35 text-[#e8c786]")}>
      {tier === "free" ? "Free" : "Pago"}
    </span>
  );
}

/* ---------- Campos dos painéis ---------- */
export const FIELD = "h-[36px] w-full rounded-[8px] border border-white/[0.1] bg-[#232325] px-[10px] text-[13px] text-[#f1f1f3] outline-none placeholder:text-[#6b6b70] focus:border-white/30";

export function Field({ label, hint, ...props }: { label: string; hint?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  const hintId = useId();
  return (
    <div>
      <label className="block">
        <span className="text-[11px] text-[#8d8d92]">{label}</span>
        <input {...props} aria-describedby={hint ? hintId : undefined} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" className={cn(FIELD, "mt-[5px]")} />
      </label>
      {hint && (
        <p id={hintId} className="mt-[5px] text-[10.5px] leading-[14px] text-[#7e7e83]">
          {hint}
        </p>
      )}
    </div>
  );
}

export function PrimaryButton({ children, ...props }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className="flex h-[38px] w-full items-center justify-center rounded-full bg-white text-[13px] font-semibold text-[#111] transition active:scale-[.98] disabled:bg-white/15 disabled:text-[#7d7d82]"
    >
      {children}
    </button>
  );
}

export function useEscape(onClose: () => void) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [onClose]);
}

/* ---------- Painel inferior ---------- */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEscape(onClose);
  return (
    <div className="absolute inset-0 z-[55] flex flex-col justify-end bg-black/60" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="no-scrollbar max-h-[86%] animate-[fadeUp_.25s_ease-out] overflow-y-auto rounded-t-[24px] border-t border-white/[0.12] bg-[#1b1b1d] px-4 pb-[calc(24px+var(--lift))] pt-4"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[#f5f5f7]">{title}</h2>
          <button type="button" onClick={onClose} className="h-[26px] rounded-full border border-white/[0.1] bg-[#232325] px-3 text-[11px] text-[#d6d6d9] transition active:scale-95">
            Fechar
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
