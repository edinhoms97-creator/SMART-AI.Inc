import type * as PdfJs from "pdfjs-dist";

const PAGES_AS_IMAGE = 8;
const IMAGE_SIDE = 1400;

let lib: Promise<typeof PdfJs> | null = null;

/** O leitor de PDF é grande: fica fora do index.html e só é carregado quando alguém anexa um PDF. */
function load() {
  const url = (name: string) => new URL(`pdfjs/${name}.js`, document.baseURI).href;
  lib ??= (import(/* @vite-ignore */ url("pdf")) as Promise<typeof PdfJs>).then((m) => {
    m.GlobalWorkerOptions.workerSrc = url("worker");
    return m;
  });
  lib.catch(() => (lib = null));
  return lib;
}

export interface PdfContent {
  pages: number;
  text: string;
  /** Páginas desenhadas, quando o PDF é digitalizado e não tem texto. */
  images: Blob[];
}

export async function readPdf(data: Uint8Array, max: number): Promise<PdfContent> {
  const pdfjs = await load().catch(() => {
    throw new Error("Não foi possível abrir o leitor de PDF. Verifique a conexão e tente de novo");
  });
  const task = pdfjs.getDocument({ data, isEvalSupported: false });
  try {
    const doc = await task.promise.catch((e: Error) => {
      throw new Error(e.name === "PasswordException" ? "Este PDF tem senha. Remova a senha e anexe de novo" : "Este PDF está danificado");
    });
    let text = "";
    let letters = 0;
    for (let n = 1; n <= doc.numPages && text.length < max; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      const body = items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join("").trim();
      letters += body.length;
      text += `--- Página ${n} ---\n${body}\n\n`;
    }
    const images: Blob[] = [];
    // digitalizado: quase nenhum texto por página
    if (letters < 20 * Math.min(doc.numPages, 10)) {
      for (let n = 1; n <= Math.min(doc.numPages, PAGES_AS_IMAGE); n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: IMAGE_SIDE / Math.max(base.width, base.height) });
        const canvas = Object.assign(document.createElement("canvas"), { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
        await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
        if (blob) images.push(blob);
      }
    }
    return { pages: doc.numPages, text: letters ? text.trim() : "", images };
  } finally {
    void task.destroy();
  }
}
