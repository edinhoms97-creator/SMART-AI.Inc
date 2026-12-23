import { strFromU8, unzipSync } from "fflate";
import { decodeText, tidy, unescapeXml } from "./text";

const PART_MAX = 40_000_000; // descompactado: um pacote malicioso não pode encher a memória
const TEXT_IN_ZIP = /\.(txt|md|csv|tsv|json|xml|ya?ml|toml|ini|cfg|conf|env|log|html?|css|scss|less|m?[jt]sx?|vue|svelte|py|java|kt|php|rb|go|rs|c|cc|cpp|h|hpp|cs|swift|dart|lua|r|sql|sh|bat|ps1|gradle|properties|svg|srt|vtt|tex|gitignore)$|(^|\/)(dockerfile|makefile|license|readme)$/i;

export interface Extracted {
  kind: string;
  text: string;
  /** O que ficou de fora. */
  note?: string;
}

/** Lista o pacote sem descompactar nada. */
function list(bytes: Uint8Array) {
  const entries: { name: string; size: number }[] = [];
  unzipSync(bytes, {
    filter: (f) => {
      if (!f.name.endsWith("/")) entries.push({ name: f.name, size: f.originalSize });
      return false;
    },
  });
  return entries;
}

function read(bytes: Uint8Array, wanted: (name: string) => boolean): Record<string, Uint8Array> {
  let total = 0;
  return unzipSync(bytes, {
    filter: (f) => {
      if (!wanted(f.name)) return false;
      if ((total += f.originalSize) > PART_MAX) throw new Error("Documento grande demais para ler no aparelho. Divida-o em partes menores");
      return true;
    },
  });
}

const byNumber = (a: string, b: string) => Number(a.match(/(\d+)\.xml$/)?.[1]) - Number(b.match(/(\d+)\.xml$/)?.[1]);

function wordText(xml: string) {
  let out = "";
  for (const m of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>|<\/w:p>|<\/w:tc>|<\/w:tr>/g)) {
    if (m[1] !== undefined) out += unescapeXml(m[1]);
    else if (m[0] === "<w:tab/>") out += "\t";
    else if (m[0] === "</w:tc>") out = `${out.trimEnd()} | `;
    else if (m[0] === "</w:tr>") out = `${out.replace(/ \| $/, "")}\n`;
    else out += "\n";
  }
  return tidy(out);
}

/** Formatos de número que são data, embutidos ou criados pelo usuário. */
function dateStyles(xml: string) {
  const custom = new Set([...xml.matchAll(/<numFmt\b[^>]*>/g)].filter((m) => /formatCode="[^"]*[dmy]/i.test(m[0].replace(/\[[^\]]*\]|&quot;.*?&quot;/g, "")) && !/General/.test(m[0])).map((m) => m[0].match(/numFmtId="(\d+)"/)?.[1]));
  const xfs = xml.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)?.[0] ?? "";
  return [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = m[0].match(/numFmtId="(\d+)"/)?.[1] ?? "0";
    return (Number(id) >= 14 && Number(id) <= 22) || custom.has(id);
  });
}

const excelDate = (serial: number) => {
  const iso = new Date(Math.round((serial - 25569) * 86_400_000)).toISOString();
  return serial % 1 ? iso.slice(0, 16).replace("T", " ") : iso.slice(0, 10);
};

const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => unescapeXml(m[1])).join("");
const colIndex = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

function sheetText(parts: Record<string, string>) {
  const shared = [...(parts["xl/sharedStrings.xml"] ?? "").matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => texts((m[1] ?? "").replace(/<rPh\b[\s\S]*?<\/rPh>/g, "")));
  const dates = dateStyles(parts["xl/styles.xml"] ?? "");
  const targets = new Map([...(parts["xl/_rels/workbook.xml.rels"] ?? "").matchAll(/<Relationship\b[^>]*>/g)].map((m) => [m[0].match(/\bId="([^"]+)"/)?.[1], m[0].match(/\bTarget="([^"]+)"/)?.[1]]));
  const sheets = [...(parts["xl/workbook.xml"] ?? "").matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const target = targets.get(m[0].match(/\br:id="([^"]+)"/)?.[1]) ?? "";
    return { name: unescapeXml(m[0].match(/\bname="([^"]*)"/)?.[1] ?? "Planilha"), xml: parts[target.startsWith("/") ? target.slice(1) : `xl/${target}`] ?? "" };
  });
  return sheets
    .map(({ name, xml }) => {
      const rows = [...xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map((r) => {
        const cells: string[] = [];
        for (const c of (r[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const at = c[1].match(/\br="([A-Z]+)\d+"/)?.[1];
          const type = c[1].match(/\bt="(\w+)"/)?.[1];
          const inner = c[2] ?? "";
          const v = unescapeXml(inner.match(/<v>([^<]*)<\/v>/)?.[1] ?? "");
          const formula = inner.match(/<f\b[^>]*>([^<]*)<\/f>/)?.[1];
          const isDate = dates[Number(c[1].match(/\bs="(\d+)"/)?.[1] ?? 0)] && v !== "" && (!type || type === "n");
          const i = at ? colIndex(at) : cells.length;
          cells[i] = type === "s" ? (shared[Number(v)] ?? "") : type === "inlineStr" ? texts(inner) : type === "b" ? (v === "1" ? "VERDADEIRO" : "FALSO") : isDate ? excelDate(Number(v)) : v || (formula ? `=${unescapeXml(formula)}` : "");
        }
        return Array.from(cells, (v) => csvCell(v ?? "")).join(",");
      });
      return `=== ${name} ===\n${rows.filter((r) => r.replace(/,/g, "")).join("\n")}`;
    })
    .join("\n\n");
}

const htmlText = (html: string) =>
  tidy(
    unescapeXml(
      html
        .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, "")
        .replace(/\s+/g, " ")
        .replace(/<(br|\/p|\/div|\/h\d|\/li|\/tr)\b[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, "")
    )
  );

/** Lê um pacote ZIP: documentos do Office, LibreOffice e EPUB pelo conteúdo; os demais, pela lista e pelos textos. */
export function readZip(bytes: Uint8Array, max: number): Extracted {
  const entries = list(bytes);
  const has = (name: string) => entries.some((e) => e.name === name);
  const xml = (wanted: (name: string) => boolean) => Object.fromEntries(Object.entries(read(bytes, wanted)).map(([k, v]) => [k, strFromU8(v)]));

  const pictures = entries.some((e) => /^(word|xl|ppt)\/media\/|^Pictures\//.test(e.name)) ? { note: "as imagens de dentro do arquivo não foram lidas" } : {};

  if (has("word/document.xml")) {
    const parts = xml((n) => /^word\/(document|footnotes|endnotes|comments)\.xml$/.test(n));
    return { kind: "documento Word", text: ["document", "footnotes", "endnotes", "comments"].map((p) => wordText(parts[`word/${p}.xml`] ?? "")).filter(Boolean).join("\n\n"), ...pictures };
  }
  if (has("xl/workbook.xml")) return { kind: "planilha Excel, em CSV", ...pictures, text: sheetText(xml((n) => /^xl\/(workbook|sharedStrings|styles)\.xml$|^xl\/_rels\/workbook\.xml\.rels$|^xl\/worksheets\/[^/]+\.xml$/.test(n))) };
  if (has("ppt/presentation.xml")) {
    const slides = xml((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    const text = Object.keys(slides)
      .sort(byNumber)
      .map((k, i) => `--- Slide ${i + 1} ---\n${tidy([...slides[k].matchAll(/<a:t>([^<]*)<\/a:t>|<\/a:p>|<a:br\b[^>]*\/>/g)].map((m) => (m[1] === undefined ? "\n" : unescapeXml(m[1]))).join(""))}`);
    return { kind: "apresentação PowerPoint", text: text.join("\n\n"), ...pictures };
  }
  if (has("content.xml") && has("mimetype")) {
    const { "content.xml": content = "" } = xml((n) => n === "content.xml");
    const body = content.replace(/^[\s\S]*?<office:body>/, "").replace(/<text:tab\/>/g, "\t").replace(/<text:s\b[^>]*\/>/g, " ").replace(/<\/text:p>\s*<\/table:table-cell>/g, " | ").replace(/<text:line-break\/>|<\/text:(p|h)>|<\/table:table-row>/g, "\n");
    return { kind: "documento OpenDocument", ...pictures, text: tidy(unescapeXml(body.replace(/<[^>]+>/g, ""))) };
  }
  if (has("META-INF/container.xml") && entries.some((e) => /\.x?html$/.test(e.name))) {
    const pages = xml((n) => /\.x?html$/.test(n));
    return { kind: "livro EPUB", text: Object.values(pages).map(htmlText).filter(Boolean).join("\n\n") };
  }

  const shown = entries.slice(0, 300).map((e) => `${e.name} (${e.size} bytes)`);
  if (entries.length > shown.length) shown.push(`… e mais ${entries.length - shown.length}`);
  let text = `${entries.length} arquivos:\n${shown.join("\n")}`;
  // lê só o que ainda cabe: um projeto grande teria milhares de arquivos
  let budget = max;
  let left = 0;
  const files = unzipSync(bytes, { filter: (f) => TEXT_IN_ZIP.test(f.name) && !/(^|\/)(node_modules|\.git)\//.test(f.name) && (f.originalSize <= budget ? ((budget -= f.originalSize), true) : (left++, false)) });
  for (const [name, data] of Object.entries(files)) {
    const content = decodeText(data);
    if (content?.trim()) text += `\n\n--- ${name} ---\n${content.trimEnd()}`;
  }
  return { kind: "pacote compactado", text, ...(left ? { note: `${left} ${left === 1 ? "arquivo de texto não coube e foi só listado" : "arquivos de texto não couberam e foram só listados"}` } : {}) };
}
