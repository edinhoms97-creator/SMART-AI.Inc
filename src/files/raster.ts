export type RasterType = "png" | "jpg" | "webp";

const MIME: Record<RasterType, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const MIN_SIDE = 1024;
const MAX_SIDE = 4096;

/** O SVG da resposta, com o namespace que um arquivo solto exige. */
export function svgSource(content: string) {
  const svg = content.match(/<svg\b[\s\S]*<\/svg>/i)?.[0];
  if (!svg) throw new Error("A IA não entregou um desenho em SVG para esta imagem. Peça de novo");
  return /<svg\b[^>]*\sxmlns=/i.test(svg) ? svg : svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

async function encode(source: CanvasImageSource, w: number, h: number, type: RasterType): Promise<Blob> {
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = canvas.getContext("2d")!;
  if (type === "jpg") {
    // JPG não tem transparência: sem isso o fundo sai preto
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(source, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, MIME[type], 0.92));
  if (blob?.type !== MIME[type]) throw new Error(`Este aparelho não gera .${type}`);
  return blob;
}

/** Desenha o SVG em um arquivo de imagem de verdade. */
export async function rasterizeSvg(content: string, type: RasterType): Promise<Blob> {
  const svg = svgSource(content);
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (doc.querySelector("parsererror")) throw new Error("O SVG desta imagem tem um erro. Peça de novo à IA");
  const root = doc.documentElement;
  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const px = (name: string) => (/^[\d.]+(px)?$/.test(root.getAttribute(name) ?? "") ? parseFloat(root.getAttribute(name)!) : 0);
  const w = px("width") || box[2] || 1024;
  const h = px("height") || box[3] || w;
  if (box.length !== 4) root.setAttribute("viewBox", `0 0 ${w} ${h}`);
  const long = Math.max(w, h);
  const scale = Math.min(MAX_SIDE, Math.max(MIN_SIDE, long)) / long;
  const size = [w, h].map((v) => Math.max(1, Math.round(v * scale)));
  root.setAttribute("width", String(size[0]));
  root.setAttribute("height", String(size[1]));
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
  await image.decode();
  return encode(image, size[0], size[1], type);
}

export async function convertImage(blob: Blob, type: RasterType): Promise<Blob> {
  const image = await createImageBitmap(blob);
  try {
    return await encode(image, image.width, image.height, type);
  } finally {
    image.close();
  }
}
