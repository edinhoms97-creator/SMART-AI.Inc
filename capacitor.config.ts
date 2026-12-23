import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "inc.smartai.assistente",
  appName: "Assistente IA",
  webDir: "dist",
  backgroundColor: "#121213",
  plugins: {
    SystemBars: { insetsHandling: "native", initialViewportFitValueHint: "cover" },
  },
};

export default config;
