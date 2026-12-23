import { App as NativeApp } from "@capacitor/app";
import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from "@capacitor/core";
import type { ScreenId } from "../spec";

const isNative = Capacitor.isNativePlatform();

/** Integrações de inicialização: PWA no navegador, botão voltar no Android. */
export function setupPlatform() {
  if (isNative) {
    void NativeApp.addListener("backButton", () => {
      // o canGoBack do WebView ignora entradas criadas sem gesto; vale o que useScreenNav gravou
      const { screen, sheet } = window.history.state ?? {};
      if (screen === "settings" || sheet) window.history.back();
      else void NativeApp.exitApp();
    });
    // os insets chegam depois do primeiro desenho
    window.addEventListener("resize", styleSystemBars);
    window.setTimeout(styleSystemBars, 800);
  } else if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => undefined));
  }

  // O iOS amplia a página ao focar campos com fonte < 16px; o composer do mockup usa 13px.
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (meta) meta.content += ", maximum-scale=1";
  }
}

let currentScreen: ScreenId | "showcase" = "chat";

/** Em WebViews antigas o Capacitor recua a página, e a barra fica sobre o fundo escuro da janela. */
function drawsBehindStatusBar() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;height:env(safe-area-inset-top,0px)";
  document.body.append(probe);
  const inset = probe.offsetHeight;
  probe.remove();
  return inset > 0;
}

function styleSystemBars() {
  const lightHeader = currentScreen === "chat" && drawsBehindStatusBar();
  void SystemBars.setStyle({ bar: SystemBarType.StatusBar, style: lightHeader ? SystemBarsStyle.Light : SystemBarsStyle.Dark });
  void SystemBars.setStyle({ bar: SystemBarType.NavigationBar, style: SystemBarsStyle.Dark });
}

/** Ícones da barra do sistema: escuros sobre o header claro do chat, claros sobre o painel. */
export function applySystemBars(screen: ScreenId | "showcase") {
  currentScreen = screen;
  const color = screen === "chat" ? "#fdfdfd" : screen === "settings" ? "#121213" : "#0d0e0f";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  if (isNative) styleSystemBars();
}
