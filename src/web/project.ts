import { extension, parseInfo, safePath } from "../files/info";

export interface CodeFile {
  name: string;
  lang: "html" | "css" | "js" | "jsx";
  code: string;
}

export interface WebProject {
  kind: "html" | "react";
  files: CodeFile[];
  /** Texto da resposta em volta do código que foi para o card. */
  before: string;
  after: string;
}

interface Block {
  info: string;
  code: string;
  start: number;
  end: number;
  /** Última linha de texto antes do bloco, onde costuma vir o nome do arquivo. */
  lead: string;
}

/** Blocos de código cercados por ``` ou ~~~. Uma cerca só fecha com outra igual ou maior, sem texto depois. */
export const codeBlocks = (text: string): Block[] => scan(text).blocks;

/** O texto termina dentro de um bloco que não fechou. */
export const insideFence = (text: string) => scan(text).open;

function scan(text: string): { blocks: Block[]; open: boolean } {
  const blocks: Block[] = [];
  let open: { fence: string; indent: number; info: string; start: number; from: number; lead: string } | null = null;
  let lead = "";
  for (let at = 0; at < text.length; ) {
    const nl = text.indexOf("\n", at);
    const end = nl < 0 ? text.length : nl + 1;
    const line = text.slice(at, end).trimEnd();
    const m = line.match(/^([ \t]*)(`{3,}|~{3,})(.*)$/);
    if (open) {
      if (m && m[2].startsWith(open.fence) && !m[3].trim()) {
        const { indent } = open;
        const code = text.slice(open.from, at).replace(/\n$/, "");
        blocks.push({ info: open.info, code: indent ? code.split("\n").map((l) => l.replace(new RegExp(`^[ \\t]{0,${indent}}`), "")).join("\n") : code, start: open.start, end, lead: open.lead });
        open = null;
        lead = "";
      }
    } else if (m && !m[3].includes("`")) open = { fence: m[2], indent: m[1].length, info: m[3].trim(), start: at, from: end, lead };
    else if (line.trim()) lead = line;
    at = end;
  }
  // cerca nunca fechada: resposta cortada no limite de tokens, o código não está completo
  return { blocks, open: !!open };
}

const FILE = /([\w@./-]*[\w-]\.(?:html?|css|jsx?|tsx?|mjs))\b/i;
const COMPONENT =
  /(?:function|class)\s+([A-Z]\w*[a-z]\w*)|(?:const|let|var)\s+([A-Z]\w*[a-z]\w*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function\b|\w+\s*=>|(?:React\.)?(?:memo|forwardRef)\b)/g;

export const componentNames = (code: string) => [...code.matchAll(COMPONENT)].map((m) => m[1] ?? m[2]);
export const mountsItself = (code: string) => /\b(createRoot|ReactDOM\.render)\s*\(/.test(code);

const hasJsx = (code: string) => /(^|[\s(=?&:>,])<(>|[A-Za-z][\w.]*[\s/>])/.test(code) && /(\/>|<\/[\w.]*>)/.test(code);
const isReact = (code: string) => !/from\s+["']react-native/.test(code) && hasJsx(code) && (componentNames(code).length > 0 || mountsItself(code));
const isServer = (code: string) => /\brequire\s*\(\s*["'](?!react)|\bmodule\.exports|\bprocess\.(env|argv)|from\s+["'](express|fs|path|http|vite|node:[\w/]+)["']/.test(code);
/** Página ou trecho com o que mostrar; uma tag solta em uma explicação não conta. */
const isPage = (code: string) => /<(!doctype html|html|body|style)\b/i.test(code) || (code.match(/<[a-z][\w-]*[\s>]/gi) ?? []).length >= 3;

function classify({ info, code }: Block): CodeFile["lang"] | null {
  const { lang, file } = parseInfo(info);
  // um .svg ou .pdf pedido como arquivo, ou o README, não faz parte da página
  if (file && !/^(html?|css|m?jsx?|tsx?)$/.test(extension(file))) return null;
  if (/^(html?|svg|xhtml)$/.test(lang) || (!lang || lang === "xml" ? /^\s*<(!doctype html|html|svg)\b/i.test(code) : false)) return isPage(code) ? "html" : null;
  if (lang === "css") return "css";
  if (/^(jsx|tsx|react|js|javascript|mjs|ts|typescript|)$/.test(lang)) {
    if (isReact(code)) return "jsx";
    return /^(js|javascript|mjs|jsx|tsx|ts|typescript)$/.test(lang) && !isServer(code) ? "js" : null;
  }
  return null;
}

const DEFAULT_NAME: Record<CodeFile["lang"], string> = { html: "index.html", css: "style.css", js: "script.js", jsx: "App.jsx" };

function fileName(b: Block, lang: CodeFile["lang"], taken: Set<string>) {
  const comment = b.code.slice(0, 200).match(/^\s*(?:\/\/|\/\*|<!--|\{\/\*)\s*([^\n]*)/)?.[1] ?? "";
  const { file } = parseInfo(b.info);
  const found = (file && safePath(file)) ?? comment.match(FILE)?.[1] ?? b.lead.slice(-100).match(FILE)?.[1];
  const name = found?.replace(/^\.?\//, "") ?? DEFAULT_NAME[lang];
  if (!taken.has(name)) return name;
  for (let i = 2; ; i++) {
    const next = name.replace(/(\.\w+)$/, `-${i}$1`);
    if (!taken.has(next)) return next;
  }
}

/** Reúne o código de interface de uma resposta, ou null se não houver o que mostrar em um preview. */
export function webProject(text: string): WebProject | null {
  const found = codeBlocks(text).flatMap((block) => {
    const lang = classify(block);
    return lang ? [{ block, lang }] : [];
  });
  const react = found.some((f) => f.lang === "jsx");
  const pages = found.filter((f) => f.lang === "html");
  if (!react && !pages.length) return null;
  // várias páginas são alternativas ou telas separadas: mostra a mais completa, o resto segue como código no texto
  const page = [...pages].sort((a, b) => Number(/<html\b/i.test(b.block.code)) - Number(/<html\b/i.test(a.block.code)) || b.block.code.length - a.block.code.length)[0];
  const used = found.filter((f) => f.lang !== "html" || (!react && f === page));

  const taken = new Set<string>();
  const files = used.map(({ block, lang }) => {
    const name = fileName(block, lang, taken);
    taken.add(name);
    return { name, lang, code: block.code };
  });
  const first = used[0].block;
  let after = "";
  let from = first.end;
  for (const { block } of used.slice(1)) {
    after += text.slice(from, block.start);
    from = block.end;
  }
  return { kind: react ? "react" : "html", files, before: text.slice(0, first.start).trim(), after: (after + text.slice(from)).trim() };
}
