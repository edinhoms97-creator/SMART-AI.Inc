import type { ReactNode } from "react";
import { cn } from "../utils/cn";
import { BatteryGlyph, SignalGlyph, WifiGlyph } from "./icons";

export const PHONE_W = 313;
export const PHONE_H = 680;
export const SCREEN_W = 299; // PHONE_W menos o bezel de 7px de cada lado

export function StatusBar({ tone }: { tone: "dark" | "light" }) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 z-30 h-[40px] select-none bleed:hidden",
        tone === "dark" ? "text-[#0b0b0c]" : "text-white"
      )}
    >
      <span className="absolute left-[32px] top-[11px] text-[13px] font-semibold leading-[16px] tracking-tight">9:41</span>
      <div className="absolute right-[27px] top-[13px] flex items-center gap-[5px]">
        <SignalGlyph />
        <WifiGlyph />
        <BatteryGlyph />
      </div>
    </div>
  );
}

/** `bare` remove a moldura sem desmontar a tela, preservando a conversa ao girar/redimensionar. */
export function Phone({ children, label, bare = false }: { children: ReactNode; label: string; bare?: boolean }) {
  return (
    <div
      aria-label={label}
      className={bare ? "relative h-full w-full" : "relative rounded-[54px] p-[7px]"}
      style={bare ? undefined : {
        width: PHONE_W,
        height: PHONE_H,
        background:
          "linear-gradient(145deg,#55565a 0%,#202022 22%,#2f3033 52%,#151516 78%,#3b3c3f 100%)",
        boxShadow:
          "0 0 0 1px rgba(0,0,0,.9), inset 0 0 0 1px rgba(255,255,255,.14), 0 40px 80px -20px rgba(0,0,0,.85), 0 12px 30px rgba(0,0,0,.5)",
      }}
    >
      {/* side buttons */}
      {!bare && (
        <>
          <span className="absolute -left-[2px] top-[96px] h-[22px] w-[3px] rounded-l bg-[#2a2a2c]" />
          <span className="absolute -left-[2px] top-[140px] h-[40px] w-[3px] rounded-l bg-[#2a2a2c]" />
          <span className="absolute -left-[2px] top-[192px] h-[40px] w-[3px] rounded-l bg-[#2a2a2c]" />
          <span className="absolute -right-[2px] top-[160px] h-[62px] w-[3px] rounded-r bg-[#2a2a2c]" />
        </>
      )}

      <div
        className={cn("relative h-full w-full overflow-hidden bg-black", !bare && "rounded-[47px]")}
        style={bare ? undefined : { boxShadow: "0 0 0 3px #050505" }}
      >
        {children}
        {/* dynamic island */}
        {!bare && (
          <div className="absolute left-1/2 top-[11px] z-50 h-[26px] w-[91px] -translate-x-1/2 rounded-full bg-black">
            <span
              className="absolute right-[12px] top-1/2 h-[7px] w-[7px] -translate-y-1/2 rounded-full"
              style={{ background: "radial-gradient(circle at 35% 35%,#2b3550,#0a0c14 70%)" }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
