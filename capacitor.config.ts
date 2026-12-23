import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "inc.smartai.assistente",
  appName: "Assistente IA",
  webDir: "dist",
  backgroundColor: "#121213",
  android: {
    // O app roda em https://localhost e precisa falar com o Ollama em http:// na rede local.
    allowMixedContent: true,
  },
  plugins: {
    SystemBars: { insetsHandling: "native", initialViewportFitValueHint: "cover" },
  },
};

export default config;
