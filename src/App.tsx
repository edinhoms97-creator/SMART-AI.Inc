import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChatScreen } from "./components/ChatScreen";
import { Onboarding } from "./components/Onboarding";
import { PHONE_H, PHONE_W, Phone, SCREEN_W } from "./components/Phone";
import { SettingsScreen } from "./components/SettingsScreen";
import { BboxOverlay, SpecDrawer } from "./components/SpecPanel";
import { useAiSystem } from "./state/useAiSystem";
import { GAP, OFFSET_Y, useLayout } from "./state/useLayout";
import { useScreenNav } from "./state/useScreenNav";
import { cn } from "./utils/cn";
import { applySystemBars } from "./utils/platform";

const SHOWCASE_BG =
  "radial-gradient(60% 45% at 0% 58%, rgba(125,140,130,.38) 0%, transparent 70%), radial-gradient(55% 45% at 100% 42%, rgba(145,135,92,.30) 0%, transparent 70%), radial-gradient(70% 50% at 50% 100%, rgba(255,255,255,.04) 0%, transparent 70%), #0d0e0f";

function Scaled({ scale, bleed, children }: { scale: number; bleed: boolean; children: ReactNode }) {
  const outer: CSSProperties = bleed ? { width: "100%", height: "100%" } : { width: PHONE_W * scale, height: PHONE_H * scale };
  const inner: CSSProperties = bleed ? { width: `${100 / scale}%`, height: `${100 / scale}%` } : { width: PHONE_W, height: PHONE_H };
  return (
    <div style={outer} className="shrink-0">
      <div style={{ ...inner, transform: `scale(${scale})`, transformOrigin: "top left" }}>{children}</div>
    </div>
  );
}

export default function App() {
  const system = useAiSystem();
  const { bleed, scale } = useLayout();
  const nav = useScreenNav();
  const { screen } = nav;
  const [showBbox, setShowBbox] = useState(false);
  // `?spec` abre o inspetor também no celular, onde a barra da vitrine não aparece.
  const [showSpec, setShowSpec] = useState(() => new URLSearchParams(window.location.search).has("spec"));

  useEffect(() => applySystemBars(bleed ? screen : "showcase"), [bleed, screen]);

  /** No celular troca de tela; na vitrine o Painel já está ao lado, então só o destaca. */
  const panelRef = useRef<HTMLDivElement>(null);
  const openSettings = () => {
    if (bleed) return nav.openSettings();
    panelRef.current?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    panelRef.current?.animate([{ transform: "none" }, { transform: "translateY(-10px)" }, { transform: "none" }], { duration: 420, easing: "ease-in-out" });
  };

  // As duas telas ficam sempre montadas: trocar de tela não perde conversa nem rolagem.
  const slot = (id: typeof screen) =>
    bleed ? { className: cn("absolute inset-0", screen !== id && "invisible"), inert: screen !== id } : {};

  return (
    <div
      data-bleed={bleed || undefined}
      className="relative min-h-screen overflow-x-hidden text-white"
      style={{ background: bleed ? "#121213" : SHOWCASE_BG, "--scale": scale, "--u": `${bleed ? 1 / scale : SCREEN_W / 390}px` } as CSSProperties}
    >
      {/* toolbar */}
      {!bleed && (
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div>
            <div className="text-[13px] font-semibold tracking-tight text-white">Neura AI · Visão dupla</div>
            <div className="text-[11px] text-[#86868b]">Chat + Painel de Controle · estado compartilhado entre as telas</div>
          </div>
          <div className="flex gap-2">
            <ToolBtn active={showBbox} onClick={() => setShowBbox((v) => !v)}>
              Mostrar bbox
            </ToolBtn>
            <ToolBtn active={showSpec} onClick={() => setShowSpec((v) => !v)}>
              Spec JSON
            </ToolBtn>
          </div>
        </div>
      )}

      <main
        className={
          bleed
            ? "fixed left-[env(safe-area-inset-left)] right-[env(safe-area-inset-right)] top-0 h-dvh overflow-hidden"
            : "relative z-10 flex items-start justify-center pb-10 pt-2"
        }
        style={bleed ? undefined : { gap: GAP * scale }}
      >
        <div {...slot("chat")}>
          <Scaled scale={scale} bleed={bleed}>
            <Phone label="Tela 1 — Neura AI" bare={bleed}>
              <ChatScreen system={system} nav={nav} onOpenSettings={openSettings} />
              {!system.settings.onboarded && <Onboarding system={system} nav={nav} />}
              {showBbox && !bleed && <BboxOverlay screen="chat" />}
            </Phone>
          </Scaled>
        </div>
        <div ref={panelRef} {...slot("settings")} style={bleed ? undefined : { marginTop: OFFSET_Y * scale }}>
          <Scaled scale={scale} bleed={bleed}>
            <Phone label="Tela 2 — Painel de Controle" bare={bleed}>
              <SettingsScreen system={system} nav={nav} bleed={bleed} />
              {showBbox && !bleed && <BboxOverlay screen="settings" />}
            </Phone>
          </Scaled>
        </div>
      </main>

      {/* live route indicator */}
      {!bleed && (
        <p className="relative z-10 pb-6 text-center text-[11px] text-[#7e7e83]">
          Rota atual:{" "}
          <span className="font-medium text-[#cfd5cc]">
            {system.active ? `${system.route === "fallback" ? "Fallback · " : ""}${system.active.name} · ${system.active.model}` : "nenhum provedor configurado"}
          </span>
          {system.queue.length > 1 && ` — fila: ${system.queue.map((a) => a.model).join(" → ")}`}
        </p>
      )}

      {showSpec && <SpecDrawer onClose={() => setShowSpec(false)} />}
    </div>
  );
}

function ToolBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-full border px-3.5 py-1.5 text-[12px] font-medium transition",
        active ? "border-white/40 bg-white text-black" : "border-white/15 bg-white/[0.06] text-white hover:bg-white/10"
      )}
    >
      {children}
    </button>
  );
}
