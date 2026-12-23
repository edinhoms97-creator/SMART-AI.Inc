import { App as NativeApp } from "@capacitor/app";
import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from "@capacitor/core";
import type { ScreenId } from "../spec";

const isNative = Capacitor.isNativePlatform();

/** Integrações de inicialização: PWA no navegador, botão voltar no Android. */
export function setupPlatform() {
  if (isNative) {
    void NativeApp.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) window.history.back();
      else void NativeApp.exitApp();
    });
  } else if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => undefined));
  }

  // O iOS amplia a página ao focar campos com fonte < 16px; o composer do mockup usa 13px.
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (meta) meta.content += ", maximum-scale=1";
  }
}

/** Ícones da barra do sistema: escuros sobre o header claro do chat, claros sobre o painel. */
export function applySystemBars(screen: ScreenId | "showcase") {
  const color = screen === "chat" ? "#fdfdfd" : screen === "settings" ? "#121213" : "#0d0e0f";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  if (!isNative) return;
  void SystemBars.setStyle({ bar: SystemBarType.StatusBar, style: screen === "chat" ? SystemBarsStyle.Light : SystemBarsStyle.Dark });
  void SystemBars.setStyle({ bar: SystemBarType.NavigationBar, style: SystemBarsStyle.Dark });
}
