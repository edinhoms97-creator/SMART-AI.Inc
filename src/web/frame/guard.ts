/** Primeiro script do iframe: avisa o app sobre erros, bloqueios e fim do carregamento, e responde medições. */
import { collect } from "./collect";

const host = window.parent;
const post = host.postMessage.bind(host);
const send = (m: object) => post({ preview: true, ...m }, "*");
const fail = (message: string) => send({ type: "erro", message: message.slice(0, 500) });

window.addEventListener(
  "error",
  (e) => {
    if (e instanceof ErrorEvent) fail(e.message.replace(/^Uncaught (Error: )?/, ""));
  },
  true
);
window.addEventListener("unhandledrejection", (e) => fail(e.reason instanceof Error ? e.reason.message : String(e.reason)));
document.addEventListener("securitypolicyviolation", (e) => {
  if (/^(https?|wss?):/.test(e.blockedURI)) send({ type: "bloqueado", url: e.blockedURI.slice(0, 200) });
});

// a origem do iframe é opaca, e nela o armazenamento lança erro: usa memória
for (const name of ["localStorage", "sessionStorage"] as const) {
  const data = new Map<string, string>();
  const store = {
    getItem: (k: string) => data.get(String(k)) ?? null,
    setItem: (k: string, v: string) => void data.set(String(k), String(v)),
    removeItem: (k: string) => void data.delete(String(k)),
    clear: () => data.clear(),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
  Object.defineProperty(window, name, { value: store, configurable: true });
}

// links e formulários não saem da página; âncoras e tratadores da própria página funcionam
document.addEventListener("click", (e) => {
  const href = e.target instanceof Element ? e.target.closest("a[href]")?.getAttribute("href") : null;
  if (href && !href.startsWith("#")) e.preventDefault();
});
window.addEventListener("submit", (e) => e.preventDefault());

/** `tailwind.config = {...}` do CDN v3 vira tema da v4 embutida: cores e fontes. */
Object.defineProperty(window, "tailwind", {
  configurable: true,
  value: {
    set config(c: { theme?: Record<string, any> }) {
      const pick = (key: string) => ({ ...c?.theme?.[key], ...c?.theme?.extend?.[key] }) as Record<string, unknown>;
      const lines: string[] = [];
      const flat = (prefix: string, v: unknown) => {
        if (typeof v === "string") lines.push(`${prefix}: ${v};`);
        else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) flat(k === "DEFAULT" ? prefix : `${prefix}-${k}`, x);
      };
      flat("--color", pick("colors"));
      for (const [k, v] of Object.entries(pick("fontFamily"))) lines.push(`--font-${k}: ${Array.isArray(v) ? v.join(", ") : String(v)};`);
      const style = document.createElement("style");
      style.setAttribute("type", "text/tailwindcss");
      style.textContent = `@theme { ${lines.join(" ")} }`;
      document.head.append(style);
    },
  },
});

window.addEventListener("message", (e) => {
  if (e.source !== host || e.data?.type !== "medir") return;
  try {
    send({ type: "medida", data: collect() });
  } catch (err) {
    fail(`Medição: ${err instanceof Error ? err.message : err}`);
  }
});

let ready = false;
const done = () => {
  if (!ready) send({ type: "pronto" });
  ready = true;
};
// folga para o Tailwind e o React desenharem; recursos externos lentos não seguram o aviso
window.addEventListener("load", () => setTimeout(done, 250));
document.addEventListener("DOMContentLoaded", () => setTimeout(done, 4000));
