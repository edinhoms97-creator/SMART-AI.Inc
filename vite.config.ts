import fs from "fs";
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

/** Leitor de PDF em arquivos à parte (com extensão .js, que todo servidor entrega como script), carregado só ao anexar um PDF. */
function pdfReader(): Plugin {
  const from = (name: string) => path.resolve(__dirname, `node_modules/pdfjs-dist/legacy/build/${name}.min.mjs`);
  const files: Record<string, string> = { "pdfjs/pdf.js": from("pdf"), "pdfjs/worker.js": from("pdf.worker") };
  return {
    name: "pdf-reader",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files[(req.url ?? "").split("?")[0].slice(1)];
        if (!file) return next();
        res.setHeader("Content-Type", "text/javascript");
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const [fileName, file] of Object.entries(files)) this.emitFile({ type: "asset", fileName, source: fs.readFileSync(file) });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), previewFrame(), pdfReader(), viteSingleFile()],
  server: { host: true, allowedHosts: [".e2b.app"] },
  preview: { host: true, allowedHosts: [".e2b.app"] },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
