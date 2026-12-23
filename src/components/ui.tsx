import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../utils/cn";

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
