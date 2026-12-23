import { strToU8, zipSync } from "fflate";
import { parseDocument, type Run } from "./document";

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";

/** Escapa para XML e tira os caracteres de controle que fazem o Office recusar o arquivo. */
const esc = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const pack = (parts: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(parts).map(([path, xml]) => [path, strToU8(HEAD + xml)])));

const contentTypes = (overrides: [string, string][]) =>
  `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides
    .map(([part, type]) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`)
    .join("")}</Types>`;

const relationships = (rels: { id: string; type: string; target: string; external?: boolean }[]) =>
  `<Relationships xmlns="${PKG}/relationships">${rels
    .map((r) => `<Relationship Id="${r.id}" Type="${REL}/${r.type}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ""}/>`)
    .join("")}</Relationships>`;

/* ---------- Word ---------- */

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const HEADING_SIZE = [36, 30, 26, 24, 22, 22]; // meios-pontos

const wordStyles = `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${HEADING_SIZE.map(
  (size, i) =>
    `<w:style w:type="paragraph" w:styleId="Heading${i + 1}"><w:name w:val="heading ${i + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="${i ? 240 : 0}" w:after="120"/><w:outlineLvl w:val="${i}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`
).join("")}</w:styles>`;

const levels = (ordered: boolean) =>
  Array.from({ length: 9 }, (_, i) => {
    const format = ordered ? `<w:numFmt w:val="decimal"/><w:lvlText w:val="%${i + 1}."/>` : '<w:numFmt w:val="bullet"/><w:lvlText w:val="•"/>';
    return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/>${format}<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * 440}" w:hanging="360"/></w:pPr></w:lvl>`;
  }).join("");

export function buildDocx(markdown: string): Uint8Array {
  const blocks = parseDocument(markdown);
  const links: string[] = [];
  const lists = new Map<number, string>();

  const run = (r: Run) => {
    const props = [
      r.code && '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>',
      r.bold && "<w:b/>",
      r.italic && "<w:i/>",
      r.strike && "<w:strike/>",
      r.link && '<w:color w:val="0563C1"/>',
      r.code && '<w:sz w:val="20"/>',
      r.link && '<w:u w:val="single"/>',
    ].filter(Boolean);
    const text = r.text
      .split("\n")
      .map((t) => `<w:t xml:space="preserve">${esc(t)}</w:t>`)
      .join("<w:br/>");
    const xml = `<w:r>${props.length ? `<w:rPr>${props.join("")}</w:rPr>` : ""}${text}</w:r>`;
    if (!r.link) return xml;
    links.push(r.link);
    return `<w:hyperlink r:id="link${links.length}">${xml}</w:hyperlink>`;
  };
  const p = (runs: Run[], props = "") => `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${runs.map(run).join("")}</w:p>`;

  const body = blocks.map((b) => {
    switch (b.type) {
      case "heading":
        return p(b.runs, `<w:pStyle w:val="Heading${b.level}"/>`);
      case "paragraph":
        return p(b.runs, (b.quote ? '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="BFBFBF"/></w:pBdr>' : "") + (b.quote || b.indent ? `<w:ind w:left="${b.indent * 440 + (b.quote ? 240 : 0)}"/>` : ""));
      case "item": {
        const level = Math.min(b.level, 8);
        const id = b.list + 1;
        lists.set(id, `<w:num w:numId="${id}"><w:abstractNumId w:val="${b.ordered ? 1 : 0}"/>${b.ordered ? `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${b.start}"/></w:lvlOverride>` : ""}</w:num>`);
        return p(b.runs, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr><w:spacing w:after="60"/>`);
      }
      case "code":
        return p([{ text: b.text, code: true }], '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>');
      case "rule":
        return p([], '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr>');
      case "table": {
        const cols = Math.max(...b.rows.map((r) => r.length));
        const width = Math.floor(9026 / cols);
        const border = ["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join("");
        const rows = b.rows.map(
          (r, i) =>
            `<w:tr>${i ? "" : "<w:trPr><w:tblHeader/></w:trPr>"}${Array.from({ length: cols }, (_, c) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${p((r[c] ?? []).map((x) => (i ? x : { ...x, bold: true })), '<w:spacing w:before="40" w:after="40"/>')}</w:tc>`).join("")}</w:tr>`
        );
        return `<w:tbl><w:tblPr><w:tblW w:w="${width * cols}" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(cols)}</w:tblGrid>${rows.join("")}</w:tbl>${p([])}`;
      }
    }
  });

  return pack({
    "[Content_Types].xml": contentTypes([
      ["/word/document.xml", "wordprocessingml.document.main"],
      ["/word/styles.xml", "wordprocessingml.styles"],
      ["/word/numbering.xml", "wordprocessingml.numbering"],
    ]),
    "_rels/.rels": relationships([{ id: "rId1", type: "officeDocument", target: "word/document.xml" }]),
    "word/document.xml": `<w:document xmlns:w="${W}" xmlns:r="${REL}"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    "word/styles.xml": wordStyles,
    "word/numbering.xml": `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels(true)}</w:abstractNum>${[...lists.values()].join("")}</w:numbering>`,
    "word/_rels/document.xml.rels": relationships([
      { id: "rId1", type: "styles", target: "styles.xml" },
      { id: "rId2", type: "numbering", target: "numbering.xml" },
      ...links.map((target, i) => ({ id: `link${i + 1}`, type: "hyperlink", target, external: true })),
    ]),
  });
}

/* ---------- Excel ---------- */

/** CSV com aspas e quebras dentro da célula. O separador é o que mais aparece fora de aspas na 1ª linha. */
export function parseCsv(text: string): { rows: string[][]; delimiter: string } {
  const head = (text.trimStart().split("\n")[0] ?? "").replace(/"[^"]*"/g, "");
  const delimiter = [";", "\t", ","].map((d) => ({ d, n: head.split(d).length })).reduce((a, b) => (b.n > a.n ? b : a)).d;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    cell = "";
    if (row.length > 1 || row[0].trim()) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      cell = "";
      quoted = true;
    } else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
  }
  endRow();
  return { rows, delimiter };
}

const isTable = (text: string) => /^\s*\|.*\|\s*\n\s*\|[\s:|-]+\|/.test(text);
const tableRows = (text: string) => parseDocument(text).flatMap((b) => (b.type === "table" ? b.rows.map((r) => r.map((c) => c.map((x) => x.text).join(""))) : []));

const column = (i: number): string => (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

/** Número da célula, ou null se for texto. Zeros à esquerda (CEP, código) e mais de 15 dígitos (cartão) ficam como texto. */
function toNumber(raw: string, commaDecimal: boolean) {
  const v = raw.trim();
  if (!/^-?(0|[1-9]\d*)([.,]\d+)?$/.test(v) || (v.includes(",") && !commaDecimal) || v.replace(/\D/g, "").length > 15) return null;
  return v.replace(",", ".");
}

export function buildXlsx(source: string): Uint8Array {
  const pieces = source.split(/^={3}[ \t]*(.+?)[ \t]*={3}[ \t]*$/m);
  const raw: [string, string][] = [];
  if (pieces[0].trim()) raw.push(["Planilha", pieces[0]]);
  for (let i = 1; i < pieces.length; i += 2) raw.push([pieces[i], pieces[i + 1]]);
  if (!raw.length) throw new Error("A planilha veio vazia");

  const used = new Set<string>();
  const sheets = raw.map(([title, text]) => {
    const clean = title.replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").trim() || "Planilha";
    let name = clean.slice(0, 31);
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${clean.slice(0, 27)} ${i}`;
    used.add(name.toLowerCase());
    const { rows, delimiter } = isTable(text) ? { rows: tableRows(text), delimiter: "|" } : parseCsv(text.replace(/^\s*\n/, ""));
    const data = rows.map((r, y) => {
      const cells = r.map((v, x) => {
        const at = `r="${column(x)}${y + 1}"${y ? "" : ' s="1"'}`;
        const number = toNumber(v, delimiter !== ",");
        if (!v.trim()) return "";
        if (number !== null) return `<c ${at}><v>${number}</v></c>`;
        if (/^=\S/.test(v.trim())) return `<c ${at}><f>${esc(v.trim().slice(1))}</f></c>`;
        return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(v.trim())}</t></is></c>`;
      });
      return `<row r="${y + 1}">${cells.join("")}</row>`;
    });
    const widths = Array.from({ length: rows.reduce((n, r) => Math.max(n, r.length), 1) }, (_, x) => Math.min(60, 3 + rows.reduce((n, r) => Math.max(n, (r[x] ?? "").trim().length), 6)));
    const cols = widths.map((w, x) => `<col min="${x + 1}" max="${x + 1}" width="${w}" customWidth="1"/>`).join("");
    return { name, xml: `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${cols}</cols><sheetData>${data.join("")}</sheetData></worksheet>` };
  });

  const S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  return pack({
    "[Content_Types].xml": contentTypes([
      ["/xl/workbook.xml", "spreadsheetml.sheet.main"],
      ["/xl/styles.xml", "spreadsheetml.styles"],
      ...sheets.map((_, i): [string, string] => [`/xl/worksheets/sheet${i + 1}.xml`, "spreadsheetml.worksheet"]),
    ]),
    "_rels/.rels": relationships([{ id: "rId1", type: "officeDocument", target: "xl/workbook.xml" }]),
    "xl/workbook.xml": `<workbook xmlns="${S}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>`,
    "xl/_rels/workbook.xml.rels": relationships([
      ...sheets.map((_, i) => ({ id: `rId${i + 1}`, type: "worksheet", target: `worksheets/sheet${i + 1}.xml` })),
      { id: `rId${sheets.length + 1}`, type: "styles", target: "styles.xml" },
    ]),
    "xl/styles.xml": `<styleSheet xmlns="${S}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, s.xml])),
  });
}
