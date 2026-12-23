import { afterEach, describe, expect, it, vi } from "vitest";
import { joinContinuation } from "../src/state/chatStore";
import { copyText } from "../src/utils/clipboard";
import { buildPage, usesTailwind } from "../src/web/build";
import { arenaPackage, buildMapping, mappingMarkdown, type RawMeasure, type RawNode } from "../src/web/mapping";
import { codeBlocks, webProject } from "../src/web/project";

const F = "```";
const block = (lang: string, code: string) => `${F}${lang}\n${code}\n${F}`;
const PAGE = `<!DOCTYPE html>\n<html><head><title>Loja</title><link rel="stylesheet" href="style.css"></head><body><header class="topo">Oi</header><script src="./script.js"></script></body></html>`;

describe("parser de blocos de código", () => {
  it("HTML + CSS + JS viram um projeto; o texto em volta fica na resposta", () => {
    const p = webProject(`Segue a página:\n\n${block("html", PAGE)}\n\nEstilo:\n${block("css", ".topo { color: red }")}\n${block("js", "document.title = 'x'")}\n\nAbra no navegador.`)!;
    expect(p.kind).toBe("html");
    expect(p.files.map((f) => [f.name, f.lang])).toEqual([["index.html", "html"], ["style.css", "css"], ["script.js", "js"]]);
    expect(p.files[0].code).toBe(PAGE);
    expect(p.before).toBe("Segue a página:");
    expect(p.after).toMatch(/^Estilo:\s+Abra no navegador\.$/);
  });

  it("componente React com nomes de arquivo no comentário, na cerca ou na linha anterior", () => {
    const p = webProject(
      [`**src/Card.jsx**`, block("jsx", "export function Card() { return <div>oi</div>; }"), block("tsx", "// src/App.tsx\nimport { Card } from './Card';\nexport default function App() { return <Card />; }"), block('css title="tema.css"', "body{}")].join("\n")
    )!;
    expect(p.kind).toBe("react");
    expect(p.files.map((f) => f.name)).toEqual(["src/Card.jsx", "src/App.tsx", "tema.css"]);
  });

  it.each([
    ["texto sem código", "Olá, tudo bem?"],
    ["Python", block("python", "print('<div></div>')")],
    ["Node", block("js", "const express = require('express');")],
    ["só CSS", block("css", "a{}")],
    ["uma tag citada", block("html", '<a href="#">x</a>')],
    ["JSON", block("json", '{"a":"<b></b>"}')],
    ["código cortado, sem fechar a cerca", `${F}html\n${PAGE}`],
    ["genéricos do TypeScript", block("ts", "const x: Array<string> = []; function Foo<T>(a: T) { return a < 1 }")],
  ])("não abre preview para %s", (_n, text) => expect(webProject(text)).toBeNull());

  it("cerca maior com cercas dentro e bloco indentado em lista", () => {
    const b = codeBlocks("````md\n```html\nx\n```\n````\n1. passo\n   ```css\n   a {\n     b: c\n   }\n   ```\n");
    expect(b.map((x) => x.info)).toEqual(["md", "css"]);
    expect(b[1].code).toBe("a {\n  b: c\n}");
  });
});

describe("página do preview", () => {
  it("embute CSS e JS no lugar em que a página os carrega, com a rede bloqueada antes de tudo", () => {
    const html = buildPage(webProject([block("html", PAGE), block("css", ".topo { color: red }"), block("js", "window.ok = '</script>'")].join("\n"))!);
    expect(html).toContain("<style>.topo { color: red }</style>");
    expect(html).toContain("window.ok = '<\\/script>'");
    expect(html).not.toContain('href="style.css"');
    expect(html).toContain("default-src 'none'");
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<script"));
    expect(html).not.toMatch(/https:;/);
  });

  it("compila TSX e monta o componente exportado, ou o último quando não há export", () => {
    const build = (code: string) => buildPage(webProject(block("tsx", code))!).split("__run(").pop();
    expect(build("type P = { a: string };\nexport default function Tela({ a }: P) { return <b className='x'>{a}</b>; }")).toMatch(/exports\.default = Tela/);
    expect(build("const Tela = () => <b>oi</b>;")).toContain("exports.default = Tela");
    expect(() => build("export default function A() { return <b>; }</b>")).toThrow();
  });

  it("detecta Tailwind pelo CDN ou pelas classes", () => {
    expect(usesTailwind('<script src="https://cdn.tailwindcss.com"></script>')).toBe(true);
    expect(usesTailwind('<div className="flex items-center p-4">')).toBe(true);
    expect(usesTailwind('<div class="card">')).toBe(false);
  });
});

const node = (path: string, tag: string, p: Partial<RawNode> = {}): RawNode => ({
  path, tag, id: "", classes: [], label: "", component: "", text: "", rect: { x: 0, y: 0, w: 390, h: 56 },
  ...p,
  style: { color: "#111111", background: "", display: "block", fontSize: "16px", fontWeight: "400", lineHeight: "24px", fontFamily: "Inter", padding: "0px", margin: "0px", gap: "normal", borderRadius: "0px", boxShadow: "none", ...p.style },
});
const measure = (width: number, nodes: RawNode[]): RawMeasure => ({
  title: "Loja", width, viewportHeight: width === 390 ? 844 : 800, pageHeight: 1200, nodes,
  media: [{ condition: "(min-width: 768px)", rule: ".grade { grid-template-columns: 1fr 1fr 1fr; }" }], vars: { "--cor": "#ff0000" },
});
const tree = (w: number, cols: string, menu: boolean) => [
  node("0", "body", { rect: { x: 0, y: 0, w, h: 1200 } }),
  node("0>0", "header", { classes: ["topo"], rect: { x: 0, y: 0, w, h: 56 }, style: { background: "#ffffff", padding: "16px" } }),
  node("0>0>0", "nav", { rect: menu ? { x: 0, y: 0, w: 300, h: 40 } : null }),
  node("0>1", "section", { component: "Grade", rect: { x: 0, y: 56, w, h: 600 }, style: { display: "grid", gridTemplateColumns: cols, gap: "24px" } }),
  ...[0, 1, 2].flatMap((i) => [
    node(`0>1>${i}`, "article", { classes: ["flex", "p-4", "card"], text: `Item ${i}`, rect: { x: 0, y: 0, w: w / 3, h: 100 }, style: { background: "#eeeeee", borderRadius: "12px" } }),
    node(`0>1>${i}>0`, "button", { text: "Comprar" }),
  ]),
];

describe("mapeamento e pacote", () => {
  const m = buildMapping("react", measure(390, tree(390, "390px", false)), measure(1280, tree(1280, "426px 426px 426px", true)));

  it("lista componentes com nome, proporção e o que muda entre as larguras", () => {
    expect(m.componentes.map((c) => [c.nome, c.nivel, c.quantidade ?? 1])).toEqual([["Topo", 0, 1], ["Nav", 1, 1], ["Grade", 0, 1], ["Card", 1, 3], ["Button", 2, 1]]);
    expect(m.componentes[0]).toMatchObject({ elemento: "header.topo", mobile: { w: 390, h: 56, larguraPct: 100, alturaPct: 6.6 }, desktop: { larguraPct: 100, alturaPct: 7 }, estilo: { fundo: "#ffffff", padding: "16px" } });
    expect(m.componentes[1]).toMatchObject({ mobile: "oculto", responsivo: ["só aparece no desktop"] });
    expect(m.componentes[2]).toMatchObject({ responsivo: ["colunas: 1 → 3"], estilo: { layout: "grid 1 col", gap: "24px" } });
    expect(m.componentes[3].textos).toEqual(["Item 0", "Item 1", "Item 2"]);
  });

  it("traz cores, espaçamentos, variáveis e regras de responsividade", () => {
    expect(m.tokens).toMatchObject({ espacamentos: ["16px", "24px"], raios: ["12px"], variaveis: { "--cor": "#ff0000" } });
    expect(m.tokens.cores.find((c) => c.valor === "#eeeeee")).toEqual({ valor: "#eeeeee", uso: ["fundo"], vezes: 3 });
    expect(m.responsividade).toEqual([{ condicao: "(min-width: 768px)", regras: [".grade { grid-template-columns: 1fr 1fr 1fr; }"] }]);
    const md = mappingMarkdown(m);
    expect(md).toContain("↳ Card ×3 (Item 0, Item 1, Item 2)");
    expect(md).toContain("@media (min-width: 768px)");
  });

  it("o pacote leva prompt, JSON válido e o código inteiro, mesmo com cercas dentro dele", () => {
    const code = "export default function App() { return <pre>{'```'}</pre>; }";
    const p = arenaPackage({ kind: "react", files: [{ name: "App.jsx", lang: "jsx", code }], before: "", after: "" }, m);
    const blocks = codeBlocks(p);
    expect(p).toMatch(/^Recrie a interface/);
    expect(blocks.map((b) => b.info)).toEqual(["json", "jsx"]);
    expect(JSON.parse(blocks[0].code)).toEqual(JSON.parse(JSON.stringify(m)));
    expect(blocks[1].code).toBe(code);
    expect(arenaPackage({ kind: "html", files: [], before: "", after: "" }, null, "erro x")).toContain("Não foi possível medir a página: erro x");
  });
});

describe("copiar e continuar", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("copia uma mensagem longa inteira, com quebras de linha, acentos e emoji", async () => {
    let clip = "";
    vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => void (clip = t) } });
    const long = Array.from({ length: 5000 }, (_, i) => `linha ${i}: ação 🚀\t"fim"`).join("\n");
    expect(long.length).toBeGreaterThan(100_000);
    expect(await copyText(long)).toBe(true);
    expect(clip).toBe(long);
  });

  it("emenda a continuação sem repetir trecho nem reabrir a cerca", () => {
    expect(joinContinuation(`${F}html\n<div class="a`, `${F}html\nbc">`)).toBe(`${F}html\n<div class="abc">`);
    expect(joinContinuation("um texto que foi cortado aqui", "que foi cortado aqui e seguiu")).toBe("um texto que foi cortado aqui e seguiu");
    expect(joinContinuation("abc", " def")).toBe("abc def");
  });
});
