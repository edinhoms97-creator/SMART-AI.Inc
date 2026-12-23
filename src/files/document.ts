import type { PhrasingContent, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: string;
}

export type Block =
  | { type: "heading"; level: number; runs: Run[] }
  | { type: "paragraph"; runs: Run[]; quote: boolean; /** Continuação de um item de lista. */ indent: number }
  | { type: "item"; runs: Run[]; level: number; ordered: boolean; list: number; start: number; number: number }
  | { type: "code"; text: string }
  | { type: "table"; rows: Run[][][] }
  | { type: "rule" };

/** Só tags de HTML saem: “Olá, <nome>” é texto do documento. */
const HTML_TAG = /<\/?(a|abbr|b|blockquote|big|center|code|dd|del|details|div|dl|dt|em|figure|font|footer|h[1-6]|header|hr|i|img|ins|kbd|li|main|mark|ol|p|pre|q|s|section|small|span|strong|style|sub|summary|sup|table|tbody|td|tfoot|th|thead|tr|u|ul)\b[^>]*>/gi;

const stripTags = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(HTML_TAG, "");

function inline(nodes: PhrasingContent[], style: Omit<Run, "text"> = {}): Run[] {
  return nodes.flatMap((n): Run[] => {
    switch (n.type) {
      case "text":
        return [{ ...style, text: n.value.replace(/\s*\n\s*/g, " ") }];
      case "strong":
        return inline(n.children, { ...style, bold: true });
      case "emphasis":
        return inline(n.children, { ...style, italic: true });
      case "delete":
        return inline(n.children, { ...style, strike: true });
      case "inlineCode":
        return [{ ...style, code: true, text: n.value }];
      case "break":
        return [{ ...style, text: "\n" }];
      case "link":
        return inline(n.children, { ...style, link: /^(https?:|mailto:)/i.test(n.url) ? n.url : undefined });
      case "image":
        return n.alt ? [{ ...style, italic: true, text: `[${n.alt}]` }] : [];
      case "html": {
        const text = stripTags(n.value);
        return text ? [{ ...style, text }] : [];
      }
      default:
        return "children" in n ? inline(n.children as PhrasingContent[], style) : [];
    }
  });
}

/** Lê o Markdown em blocos simples, a base comum do PDF e do Word. */
export function parseDocument(markdown: string): Block[] {
  let lists = 0;
  const walk = (nodes: RootContent[], quote = false, depth = 0): Block[] =>
    nodes.flatMap((n): Block[] => {
      switch (n.type) {
        case "heading":
          return [{ type: "heading", level: n.depth, runs: inline(n.children) }];
        case "paragraph":
          return [{ type: "paragraph", runs: inline(n.children), quote, indent: depth }];
        case "blockquote":
          return walk(n.children, true, depth);
        case "list": {
          const list = lists++;
          const start = n.start ?? 1;
          return n.children.flatMap((item, i): Block[] => {
            const [first, ...rest] = item.children;
            const runs = first?.type === "paragraph" ? inline(first.children) : [];
            if (typeof item.checked === "boolean") runs.unshift({ text: item.checked ? "[x] " : "[ ] " });
            return [
              { type: "item", runs, level: depth, ordered: !!n.ordered, list, start, number: start + i },
              ...walk(first?.type === "paragraph" ? rest : item.children, quote, depth + 1),
            ];
          });
        }
        case "code":
          return [{ type: "code", text: n.value }];
        case "table":
          return [{ type: "table", rows: n.children.map((r) => r.children.map((c) => inline(c.children))) }];
        case "thematicBreak":
          return [{ type: "rule" }];
        case "html": {
          const text = stripTags(n.value).trim();
          return text ? [{ type: "paragraph", runs: [{ text }], quote, indent: depth }] : [];
        }
        default:
          return [];
      }
    });
  return walk(unified().use(remarkParse).use(remarkGfm).parse(markdown).children);
}
