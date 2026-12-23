import fs from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { answerFiles } from "../src/files/answer";
import { buildFile, buildZip, unsupported } from "../src/files/build";
import { fenceClosed, parseInfo, safePath } from "../src/files/info";
import { parseCsv } from "../src/files/ooxml";
import { joinContinuation } from "../src/state/chatStore";
import { webProject } from "../src/web/project";
import { DELIVERY_INSTRUCTION } from "../src/ai/skills";

const F = "```";
const bytes = async (name: string, content: string) => new Uint8Array(await (await buildFile(name, content)).arrayBuffer());
const parts = async (name: string, content: string) => Object.fromEntries(Object.entries(unzipSync(await bytes(name, content))).map(([k, v]) => [k, strFromU8(v)]));

export const DOC = `# Proposta comercial

Olá, **Ação & Reação** <ltda>: segue o *orçamento* com ~~desconto~~ e \`código\`.

## Itens

1. Primeiro
2. Segundo
   - Sub-item
   - Outro

Texto com [link](https://example.com/a?b=1&c=2).

5. Recomeça no cinco

| Item | Preço |
|---|---|
| Café | R$ 10,50 |
| Pão **doce** | R$ 3,00 |

> Citação

${F}js
const a = 1 < 2;
  if (a) b();
${F}

---

Fim.`;
export const SHEET = `=== Vendas ===
Produto,Qtd,Preço,Total,CEP
"Café, moído",2,10.5,=B2*C2,01310
"Aspas ""duplas""",1,-3,=B3*C3,99999
Total,=SUM(B2:B3),,=SUM(D2:D3),
=== Metas/2026 ===
Mês;Valor
Jan;1500,75`;

describe("blocos da resposta", () => {
  it("reconhece balão de copiar, nome do arquivo e pacote", () => {
    expect(parseInfo("copiar")).toMatchObject({ copy: true, file: undefined });
    expect(parseInfo("html arquivo=index.html zip=site.zip")).toEqual({ lang: "html", copy: false, file: "index.html", zip: "site.zip" });
    expect(parseInfo('markdown arquivo="Proposta final.pdf"').file).toBe("Proposta final.pdf");
    expect(parseInfo("index.html").file).toBe("index.html");
    expect(parseInfo("css:css/a.css").file).toBe("css/a.css");
    expect(parseInfo('js title="src/app.js"').file).toBe("src/app.js");
    expect(parseInfo('js title="Exemplo"').file).toBeUndefined();
    expect(parseInfo("js").file).toBeUndefined();
    expect(parseInfo("asp.net").file).toBeUndefined();
  });

  it("só libera um arquivo cuja cerca fechou", () => {
    expect(fenceClosed(`${F}html arquivo=a.html\n<p>\n${F}`)).toBe(true);
    expect(fenceClosed(`${F}html arquivo=a.html\n<p>`)).toBe(false);
    expect(fenceClosed(`${F}\`md arquivo=a.md\n${F}js\n1\n${F}`)).toBe(false);
    expect(answerFiles(`${F}html arquivo=a.html\n<p>`).files).toEqual([]);
  });

  it("Continuar emenda um arquivo cortado, com a cerca reaberta ou só fechada", () => {
    const cut = `${F}html arquivo=a.html\n<h1>Um</h1>\n`;
    const whole = `${cut}<p>Dois</p>\n${F}`;
    expect(joinContinuation(cut, `${F}html arquivo=a.html\n<p>Dois</p>\n${F}`)).toBe(whole);
    expect(joinContinuation(cut, `<p>Dois</p>\n${F}`)).toBe(whole);
    expect(answerFiles(joinContinuation(cut, `${F}\n\nPronto.`)).files).toMatchObject([{ name: "a.html", content: "<h1>Um</h1>" }]);
  });

  it("nomes não sobem pastas nem usam caracteres proibidos", () => {
    expect(safePath("../../etc/./a:b?.txt")).toBe("etc/a_b_.txt");
    expect(safePath("C:\\temp\\x.txt")).toBe("C_/temp/x.txt");
    expect(safePath("..")).toBe("arquivo.txt");
  });

  it("reúne os arquivos da resposta no pacote pedido", () => {
    const text = [
      `${F}html arquivo=index.html zip=site.zip\n<!doctype html><html><body><h1>Oi</h1></body></html>\n${F}`,
      `${F}css arquivo=css/style.css zip=site.zip\nh1{color:red}\n${F}`,
      `${F}\`md arquivo=README.md zip=site.zip\n# Leia\n${F}sh\nnpm i\n${F}\n${F}\``,
      `${F}sh\nnpm start\n${F}`,
    ].join("\n\n");
    const { files, zips } = answerFiles(text);
    expect(files.map((f) => [f.name, f.web])).toEqual([["index.html", true], ["css/style.css", true], ["README.md", false]]);
    expect(files[2].content).toBe(`# Leia\n${F}sh\nnpm i\n${F}`);
    expect(zips.map((z) => [z.name, z.files.length])).toEqual([["site.zip", 3]]);
  });

  it("uma página sem nome também pode ser baixada, e nomes repetidos não se perdem", () => {
    expect(answerFiles(`${F}html\n<!doctype html><html><body><p>a</p></body></html>\n${F}`)).toMatchObject({ files: [{ name: "index.html", web: true }], zips: [] });
    const two = answerFiles(`${F}txt arquivo=a.txt\n1\n${F}\n${F}txt arquivo=a.txt\n2\n${F}`);
    expect(two.files.map((f) => f.name)).toEqual(["a.txt", "a-2.txt"]);
    expect(two.zips[0].name).toBe("arquivos.zip");
  });

  it("um SVG pedido como .png é arquivo, não preview de página", () => {
    const svg = '<svg viewBox="0 0 10 10"><g><path d="M0 0"/><path d="M1 1"/></g></svg>';
    expect(webProject(`${F}svg arquivo=logo.png\n${svg}\n${F}`)).toBeNull();
    expect(webProject(`${F}svg\n${svg}\n${F}`)?.kind).toBe("html");
  });

  it("o modelo recebe as regras de entrega", () => {
    for (const s of ["copiar", "arquivo=index.html", "zip=site.zip", ".xlsx", ".docx", ".pdf"]) expect(DELIVERY_INSTRUCTION).toContain(s);
  });
});

describe("formatos", () => {
  it("texto, CSV e SVG", async () => {
    expect((await buildFile("a.html", "<p>é</p>")).type).toBe("text/html");
    expect([...(await bytes("a.csv", "a;b\nç;1"))].slice(0, 3)).toEqual([0xef, 0xbb, 0xbf]);
    expect(await (await buildFile("a.svg", '<svg viewBox="0 0 1 1"></svg>')).text()).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it("não grava texto com extensão de um formato que não sabe montar", async () => {
    expect(unsupported("a.pptx")).toContain("PDF");
    await expect(buildFile("a.mp3", "x")).rejects.toThrow("não gera .mp3");
    await expect(buildFile("a.zip", "x")).rejects.toThrow("separados");
    await expect(buildFile("a.png", "sem desenho")).rejects.toThrow("SVG");
    expect(unsupported("a.html")).toBeNull();
  });

  it("DOCX com títulos, listas, tabela e link", async () => {
    const z = await parts("a.docx", DOC);
    const xml = z["word/document.xml"];
    expect(xml).toContain('<w:pStyle w:val="Heading1"/>');
    expect(xml).toContain("Ação &amp; Reação");
    expect(xml).toContain("&lt;ltda&gt;");
    expect(xml).toContain("<w:tbl>");
    expect(xml.match(/<w:numPr>/g)).toHaveLength(5);
    expect(z["word/_rels/document.xml.rels"]).toContain("https://example.com/a?b=1&amp;c=2");
  });

  it("XLSX com abas, números, fórmulas e códigos preservados", async () => {
    const z = await parts("a.xlsx", SHEET);
    const s1 = z["xl/worksheets/sheet1.xml"];
    expect(s1).toContain("<f>B2*C2</f>");
    expect(s1).toContain("<v>10.5</v>");
    expect(s1).toMatch(/<t[^>]*>01310<\/t>/);
    expect(s1).toContain("Café, moído");
    expect(z["xl/worksheets/sheet2.xml"]).toContain("<v>1500.75</v>");
    expect(z["xl/workbook.xml"]).toContain('name="Metas 2026"');
    expect((await parts("t.xlsx", "| A | B |\n|---|---|\n| x | 2 |"))["xl/worksheets/sheet1.xml"]).toContain("<v>2</v>");
    expect(parseCsv('a;"b\nc"\n\n1;2').rows).toEqual([["a", "b\nc"], ["1", "2"]]);
  });

  it("PDF latino; outro alfabeto dá um erro claro em vez de sumir", async () => {
    const pdf = await bytes("a.pdf", `${DOC}\n\nAção → pronta ✅ 🎉 ${"palavra ".repeat(900)}`);
    expect(strFromU8(pdf.slice(0, 5))).toBe("%PDF-");
    await expect(buildFile("a.pdf", "Привет")).rejects.toThrow(".docx");
  });

  it("ZIP com pastas e formatos convertidos", async () => {
    const { files, zips } = answerFiles(`${F}md arquivo=docs/a.pdf zip=kit.zip\n# Oi\n${F}\n${F}json arquivo=dados.json zip=kit.zip\n{"a":1}\n${F}`);
    expect(files).toHaveLength(2);
    const z = unzipSync(new Uint8Array(await (await buildZip(zips[0].files)).arrayBuffer()));
    expect(Object.keys(z)).toEqual(["docs/a.pdf", "dados.json"]);
    expect(strFromU8(z["docs/a.pdf"].slice(0, 5))).toBe("%PDF-");
    expect(JSON.parse(strFromU8(z["dados.json"]))).toEqual({ a: 1 });
  });

  // grava os arquivos para conferir em leitores independentes
  it.runIf(process.env.FILES_OUT)("exporta amostras", async () => {
    const out = process.env.FILES_OUT!;
    fs.mkdirSync(out, { recursive: true });
    const wide = `\n\n| Coluna | Descrição |\n|---|---|\n${Array.from({ length: 60 }, (_, i) => `| ${i} | ${"texto longo ".repeat(12)} |`).join("\n")}`;
    fs.writeFileSync(`${out}/a.pdf`, await bytes("a.pdf", DOC + wide));
    fs.writeFileSync(`${out}/a.docx`, await bytes("a.docx", DOC + wide));
    fs.writeFileSync(`${out}/a.xlsx`, await bytes("a.xlsx", SHEET));
  });
});
