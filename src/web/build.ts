import tailwind from "@tailwindcss/browser?raw";
import { transform } from "sucrase";
import { guard, react } from "virtual:preview-frame";
import { componentNames, mountsItself, type CodeFile, type WebProject } from "./project";

const script = (code: string, attrs = "") => `<script${attrs}>${code.replace(/<\/(script)/gi, "<\\/$1")}</script>`;
const style = (css: string) => `<style>${css.replace(/<\/(style)/gi, "<\\/$1")}</style>`;

/** Sem rede por padrão: um endereço externo escrito pelo modelo poderia levar dados da conversa. */
const csp = (external: boolean) => {
  const net = external ? " https:" : "";
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'${net}; style-src 'unsafe-inline'${net}; img-src data: blob:${net}; font-src data:${net}; media-src data: blob:${net}; connect-src${net || " 'none'"}; form-action 'none'; base-uri 'none'">`;
};

const TAILWIND_CDN = /<script\b[^>]*src=["'][^"']*(?:cdn\.tailwindcss\.com|@tailwindcss\/browser)[^"']*["'][^>]*>\s*<\/script>/gi;
const UTILITY = /(?:class|className)=(?:"|'|\{`|\{")[^"'`]*\b(?:(?:p|m|gap|w|h)[xytrbl]?-(?:\d+|full|screen|auto)|bg-\w+-\d{2,3}|text-(?:xs|sm|lg|xl|\dxl)|items-center|rounded-(?:lg|xl|full))\b/;

export const usesTailwind = (code: string) => code.search(TAILWIND_CDN) >= 0 || UTILITY.test(code);

const compile = ({ code, name }: CodeFile) => transform(code, { transforms: ["jsx", "typescript", "imports"], jsxRuntime: "automatic", production: true, filePath: name }).code;

function reactPage(files: CodeFile[]) {
  const scripts = files.filter((f) => f.lang === "jsx" || f.lang === "js");
  const components = scripts.filter((f) => f.lang === "jsx");
  const entry = scripts.find((f) => mountsItself(f.code)) ?? components.find((f) => /(^|\/)(App|index|page)\.\w+$/i.test(f.name)) ?? components.filter((f) => /export\s+default/.test(f.code)).pop() ?? components[components.length - 1];
  const modules = scripts.map((f) => {
    let code = compile(f);
    if (f === entry && !/export\s+default/.test(f.code) && !mountsItself(f.code)) {
      const names = componentNames(f.code);
      code += `\nexports.default = ${names.find((n) => n === "App") ?? names[names.length - 1]};`;
    }
    return `${JSON.stringify(f.name)}: function (require, module, exports) {\n${code}\n}`;
  });
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div>${script(react)}${script(`__run({${modules.join(",\n")}}, ${JSON.stringify(entry.name)}, ${!mountsItself(entry.code)})`)}</body></html>`;
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']?([^"'\\s>]+)`, "i"))?.[1] ?? "";
const isRemote = (url: string) => /^(https?:)?\/\//i.test(url);
const base = (path: string) => path.split(/[?#]/)[0].split("/").pop();

function htmlPage(files: CodeFile[]) {
  let page = files.find((f) => f.lang === "html")!.code;
  const pending = files.filter((f) => f.lang !== "html");
  const take = (path: string, lang: CodeFile["lang"]) => {
    const same = pending.filter((f) => f.lang === lang);
    const file = same.find((f) => base(f.name) === base(path)) ?? (same.length === 1 ? same[0] : undefined);
    if (file) pending.splice(pending.indexOf(file), 1);
    return file?.code;
  };
  // arquivos citados pela página entram no lugar em que ela os carrega
  page = page.replace(/<link\b[^>]*>/gi, (tag) => {
    const href = attr(tag, "href");
    if (!/stylesheet/i.test(tag) || isRemote(href)) return tag;
    const css = take(href, "css");
    return css === undefined ? "" : style(css);
  });
  let needsReact = false;
  page = page.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (tag, attrs: string, code: string) => {
    const src = attr(tag, "src");
    if (/(react(-dom)?(@[\w.^-]+)?\/|babel)/i.test(src)) {
      needsReact = true;
      return "";
    }
    if (/text\/babel/i.test(attrs)) {
      needsReact = true;
      return script(transform(code, { transforms: ["jsx", "typescript"], jsxRuntime: "classic", production: true }).code);
    }
    if (!src || isRemote(src)) return tag;
    const js = take(src, "js");
    return js === undefined ? "" : script(js, /module/i.test(attr(tag, "type")) ? ' type="module"' : "");
  });
  const css = pending.filter((f) => f.lang === "css").map((f) => style(f.code)).join("");
  const js = pending.filter((f) => f.lang === "js").map((f) => script(f.code)).join("");
  if (!/<html\b|<body\b|<head\b/i.test(page)) page = `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${page}</body></html>`;
  const before = (tag: RegExp, extra: string) => {
    if (!extra) return;
    const at = page.search(tag);
    page = at < 0 ? page + extra : page.slice(0, at) + extra + page.slice(at);
  };
  before(/<\/head>|<body\b/i, css);
  before(/<\/body>/i, js);
  return needsReact ? atStart(page, script(react)) : page;
}

/** Insere no começo do <head>, antes de qualquer script da página. */
function atStart(page: string, extra: string) {
  const head = page.match(/<head\b[^>]*>/i) ?? page.match(/<html\b[^>]*>/i) ?? page.match(/<!doctype[^>]*>/i);
  const at = head ? head.index! + head[0].length : 0;
  return page.slice(0, at) + extra + page.slice(at);
}

/** Página completa e autônoma para o iframe isolado. Lança o erro de sintaxe do código, se houver. */
export function buildPage(project: WebProject, external = false): string {
  const source = project.files.map((f) => f.code).join("\n");
  let page = project.kind === "react" ? reactPage(project.files) : htmlPage(project.files);
  const withTailwind = usesTailwind(source);
  page = page.replace(TAILWIND_CDN, "");
  if (!/<!doctype/i.test(page)) page = `<!doctype html>${page}`;
  return atStart(page, csp(external) + script(guard) + (withTailwind ? script(tailwind) : ""));
}
