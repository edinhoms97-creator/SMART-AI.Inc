/** React embutido no iframe, para componentes gerados funcionarem sem internet. */
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";

type Module = (require: (id: string) => unknown, module: { exports: any }, exports: any) => void;

/** O pacote de ícones não vem embutido: cada ícone aparece como um círculo do tamanho certo. */
const icons = new Proxy({} as Record<string, unknown>, {
  get: (cache, name) => {
    if (name === "__esModule") return true;
    if (typeof name !== "string") return undefined;
    return (cache[name] ??= Object.defineProperty(
      ({ size = 24, color = "currentColor", strokeWidth = 2, ...rest }: Record<string, any>) =>
        React.createElement("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: color, strokeWidth, "aria-label": `ícone ${name}`, ...rest }, React.createElement("circle", { cx: 12, cy: 12, r: 8 })),
      "name",
      { value: name }
    ));
  },
});

const BUILT_IN: Record<string, unknown> = { react: { ...React, default: React }, "react/jsx-runtime": jsx, "react-dom": { ...ReactDOM, default: ReactDOM }, "react-dom/client": { ...ReactDOMClient, default: ReactDOMClient }, "lucide-react": icons };

const stem = (path: string) => path.split("/").pop()!.replace(/\.\w+$/, "").toLowerCase();

function run(files: Record<string, Module>, entry: string, mount: boolean) {
  const cache: Record<string, { exports: any }> = {};
  const load = (name: string) => {
    if (cache[name]) return cache[name].exports;
    const module = (cache[name] = { exports: {} as any });
    files[name](require, module, module.exports);
    return module.exports;
  };
  const require = (id: string): unknown => {
    if (BUILT_IN[id]) return BUILT_IN[id];
    if (/\.(css|scss|svg|png|jpe?g|webp)$/.test(id)) return { default: "" };
    const local = Object.keys(files).find((f) => stem(f) === stem(id));
    if (local && /^[.@~/]/.test(id)) return load(local);
    throw new Error(/^[.@~/]/.test(id) ? `O arquivo “${id}” não veio na resposta` : `A biblioteca “${id}” não está disponível no preview`);
  };
  const exported = load(entry);
  if (!mount) return;
  const Component = exported.default ?? Object.values(exported).find((v) => typeof v === "function");
  if (!Component) throw new Error("Nenhum componente exportado para mostrar");
  ReactDOMClient.createRoot(document.getElementById("root")!).render(React.createElement(Component));
}

Object.assign(window, { React, ReactDOM: { ...ReactDOM, ...ReactDOMClient }, __run: run });
