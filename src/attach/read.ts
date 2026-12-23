import { readZip } from "./office";
import { readPdf } from "./pdf";
import { decodeText, readableStrings, rtfText } from "./text";

/** Caracteres de um anexo enviados à IA. */
export const TEXT_MAX = 60_000;
/** O Gemini aceita 20 MB por pedido, e o base64 aumenta o arquivo em um terço. */
const MEDIA_MAX = 14_000_000;
const DOCUMENT_MAX = 60_000_000;
/** De um binário ou texto enorme, basta o começo. */
const HEAD = 6_000_000;
const IMAGE_SIDE = 1568;

export interface ReadFile {
  /** O que é, para a IA e para o usuário. */
  kind: string;
  content: string;
  /** Aviso sobre o que não foi lido. */
  note?: string;
  /** Imagens, áudio ou vídeo que vão junto da mensagem. */
  media: Blob[];
}

const MEDIA_EXT: Record<string, string> = {
  mp3: "audio/mp3", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", aiff: "audio/aiff", aif: "audio/aiff", amr: "audio/amr",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mpeg: "video/mpeg", mpg: "video/mpeg", avi: "video/x-msvideo", mkv: "video/x-matroska", "3gp": "video/3gpp", wmv: "video/x-ms-wmv",
};
const MEDIA_ALIAS: Record<string, string> = { "audio/mpeg": "audio/mp3", "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "audio/vnd.wave": "audio/wav", "audio/opus": "audio/ogg", "audio/x-m4a": "audio/mp4", "audio/x-aac": "audio/aac", "audio/x-flac": "audio/flac", "application/ogg": "audio/ogg" };

export const megabytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

function mediaType(file: File) {
  const ext = file.name.match(/\.(\w+)$/)?.[1].toLowerCase() ?? "";
  const type = file.type.split(";")[0].toLowerCase();
  if (/^(audio|video)\//.test(type) || MEDIA_ALIAS[type]) return MEDIA_ALIAS[type] ?? type;
  return MEDIA_EXT[ext] ?? null;
}

/** Reduz a foto ao tamanho que os modelos usam: menos dados móveis, menos tokens. */
async function shrink(file: Blob): Promise<Blob | null> {
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) return null;
  const scale = Math.min(1, IMAGE_SIDE / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) });
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // JPG não tem transparência
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
}

function clip(kind: string, text: string, total = text.length): ReadFile {
  if (text.length <= TEXT_MAX && total <= text.length) return { kind, content: text, media: [] };
  return { kind, content: text.slice(0, TEXT_MAX), note: `só o começo foi lido (${TEXT_MAX / 1000} mil caracteres)`, media: [] };
}

/** Prepara qualquer arquivo para a IA. Só falha quando não há como enviar, com o motivo. */
export async function readFile(file: File): Promise<ReadFile> {
  if (!file.size) throw new Error("O arquivo está vazio");
  const slice = async (n: number) => new Uint8Array(await file.slice(0, n).arrayBuffer());
  let head: Uint8Array;
  try {
    head = await slice(16);
  } catch {
    throw new Error("O aparelho não liberou a leitura deste arquivo. Baixe-o para o aparelho e tente de novo");
  }
  const magic = String.fromCharCode(...head);

  const whole = async () => {
    if (file.size > DOCUMENT_MAX) throw new Error(`Arquivo de ${megabytes(file.size)}: o limite para documentos é ${megabytes(DOCUMENT_MAX)}`);
    return slice(file.size);
  };

  if (magic.startsWith("%PDF")) {
    const pdf = await readPdf(await whole(), TEXT_MAX);
    const kind = `PDF de ${pdf.pages} ${pdf.pages === 1 ? "página" : "páginas"}`;
    if (!pdf.images.length) return clip(kind, pdf.text);
    return { kind, content: pdf.text, media: pdf.images, note: `sem texto: enviado como imagem${pdf.pages > pdf.images.length ? ` (${pdf.images.length} primeiras páginas)` : ""}` };
  }
  if (magic.startsWith("PK\u0003\u0004")) {
    const bytes = await whole();
    try {
      const { kind, text, note } = readZip(bytes, TEXT_MAX);
      const read = clip(kind, text);
      return { ...read, ...(note ? { note: [read.note, note].filter(Boolean).join("; ") } : {}) };
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Documento grande")) throw e;
      return { kind: "pacote compactado", content: "", note: "não foi possível abrir: está danificado, tem senha ou usa uma compactação sem suporte", media: [] };
    }
  }

  const svg = /svg/.test(file.type) || /\.svg$/i.test(file.name);
  if (!svg && (/^image\//.test(file.type) || /^(\u0089PNG|\u00ff\u00d8\u00ff|GIF8|BM)/.test(magic) || magic.slice(8, 12) === "WEBP" || /^ftyp(hei|mif1|avif)/.test(magic.slice(4)))) {
    const image = await shrink(file);
    if (image) return { kind: "imagem", content: "", media: [image] };
    // foto do iPhone: o Android não desenha, mas o Gemini lê
    if (/hei[cf]/i.test(file.type + file.name) && file.size <= MEDIA_MAX) return { kind: "imagem HEIC", content: "", media: [file.slice(0, file.size, "image/heic")], note: "só o Gemini abre HEIC" };
  }

  // antes de áudio e vídeo: o sistema chama .ts (TypeScript) de vídeo
  const start = await slice(HEAD);
  const text = decodeText(start);
  if (text !== null) return magic.startsWith("{\\rtf") ? clip("documento RTF", rtfText(text)) : clip("texto", text, file.size > HEAD ? Infinity : text.length);

  const media = mediaType(file);
  if (media) {
    const name = media.startsWith("audio") ? "áudio" : "vídeo";
    if (file.size > MEDIA_MAX) throw new Error(`${name === "áudio" ? "Áudio" : "Vídeo"} de ${megabytes(file.size)}: o limite é ${megabytes(MEDIA_MAX)}. Envie um trecho menor`);
    return { kind: name, content: "", media: [file.slice(0, file.size, media)] };
  }

  const strings = readableStrings(start, TEXT_MAX);
  return { kind: `arquivo binário${file.type ? ` (${file.type})` : ""}`, content: strings, note: strings ? "formato sem leitor: só os trechos de texto legíveis" : "formato sem leitor: só nome, tipo e tamanho", media: [] };
}
