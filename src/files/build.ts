import { zipSync } from "fflate";
import type { AnswerFile } from "./answer";
import { extension } from "./info";
import { buildDocx, buildXlsx } from "./ooxml";
import { buildPdf } from "./pdf";
import { rasterizeSvg, svgSource } from "./raster";

const MIME: Record<string, string> = {
  html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript", json: "application/json", xml: "application/xml", svg: "image/svg+xml",
  csv: "text/csv", tsv: "text/tab-separated-values", md: "text/markdown", ics: "text/calendar", vcf: "text/vcard", pdf: "application/pdf", zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** Formatos binários que o app não monta. Gravar texto com essas extensões daria um arquivo que não abre. */
const UNSUPPORTED = /^(pptx?|docm?|xlsm?|xls|od[tsp]|rtf|epub|gif|ico|bmp|tiff?|avif|heic|psd|ai|mp3|wav|ogg|m4a|flac|mp4|mov|avi|mkv|webm|rar|7z|t?gz|tar|exe|msi|dmg|apk|aab|ipa|jar|dll|so|bin|ttf|otf|woff2?|sqlite|db)$/;
const INSTEAD: Record<string, string> = { ppt: "PDF", pptx: "PDF", doc: "DOCX", docm: "DOCX", odt: "DOCX", rtf: "DOCX", xls: "XLSX", xlsm: "XLSX", ods: "XLSX", gif: "PNG", ico: "PNG", bmp: "PNG", tif: "PNG", tiff: "PNG", avif: "WebP", heic: "JPG", rar: "ZIP", "7z": "ZIP", tar: "ZIP", gz: "ZIP", tgz: "ZIP" };

/** Motivo para não gerar o arquivo, ou null. */
export function unsupported(name: string): string | null {
  const ext = extension(name);
  if (ext === "zip") return "O .zip precisa vir com os arquivos separados. Peça de novo à IA";
  if (!UNSUPPORTED.test(ext)) return null;
  return `O app não gera .${ext}${INSTEAD[ext] ? `. Peça em ${INSTEAD[ext]}` : ""}`;
}

/** Monta o arquivo no formato que a extensão promete. */
export async function buildFile(name: string, content: string): Promise<Blob> {
  const problem = unsupported(name);
  if (problem) throw new Error(problem);
  const ext = extension(name);
  const type = MIME[ext] ?? "text/plain";
  const binary = (data: Uint8Array) => new Blob([data as BlobPart], { type });
  switch (ext) {
    case "pdf":
      return binary(await buildPdf(content));
    case "docx":
      return binary(buildDocx(content));
    case "xlsx":
      return binary(buildXlsx(content));
    case "png":
    case "webp":
      return rasterizeSvg(content, ext);
    case "jpg":
    case "jpeg":
      return rasterizeSvg(content, "jpg");
    case "svg":
      return new Blob([svgSource(content)], { type });
    case "csv":
      // sem o BOM, o Excel troca os acentos
      return new Blob(["\ufeff", content.replace(/^\ufeff/, "")], { type });
    default:
      return new Blob([content.endsWith("\n") ? content : `${content}\n`], { type });
  }
}

export async function buildZip(files: AnswerFile[]): Promise<Blob> {
  const entries = await Promise.all(
    files.map(async (f): Promise<[string, Uint8Array]> => {
      try {
        return [f.name, new Uint8Array(await (await buildFile(f.name, f.content)).arrayBuffer())];
      } catch (e) {
        throw new Error(`${f.name}: ${e instanceof Error ? e.message : e}`);
      }
    })
  );
  return new Blob([zipSync(Object.fromEntries(entries)) as BlobPart], { type: MIME.zip });
}
