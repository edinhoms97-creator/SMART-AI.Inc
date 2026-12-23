import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build } from "esbuild";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Empacota src/web/frame/* como texto: esses scripts rodam dentro do iframe isolado, não no app. */
function previewFrame(): Plugin {
  const id = "virtual:preview-frame";
  const frame = (name: string) => path.resolve(__dirname, `src/web/frame/${name}.ts`);
  return {
    name: "preview-frame",
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    async load(resolved) {
      if (resolved !== `\0${id}`) return;
      const bundle = async (name: string) => {
        this.addWatchFile(frame(name));
        const out = await build({ entryPoints: [frame(name)], bundle: true, minify: true, write: false, format: "iife", target: "es2020", define: { "process.env.NODE_ENV": '"production"' } });
        return `export const ${name} = ${JSON.stringify(out.outputFiles[0].text)};`;
      };
      return (await Promise.all(["guard", "react"].map(bundle))).join("\n");
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), previewFrame(), viteSingleFile()],
  server: { host: true, allowedHosts: [".e2b.app"] },
  preview: { host: true, allowedHosts: [".e2b.app"] },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
