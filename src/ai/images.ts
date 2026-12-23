import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { requestJson, streamSse } from "./http";
import { isOpenRouter } from "./openai";
import { ProviderError, type ImageRequest, type ImageResult } from "./types";

/** Reconhece modelos de imagem pelo ID, quando o provedor não informa. */
export const looksLikeImageModel = (model: string) =>
  /(^|[/\-_.])(image|imagen|images|nano-banana|dall-e|flux|seedream|recraft|riverflow|ideogram|stable-diffusion|sdxl)([/\-_.:\d]|$)/i.test(model);

/** O pedido é claramente por uma imagem, e não por código que desenha ou por uma imagem Docker. */
export function wantsImage(text: string) {
  if (/\b(html|css|svg|c[oó]digo|code|react|canvas|docker|iso|script|componente|p[aá]gina|site|tag)\b/i.test(text)) return false;
  return /^\s*(por favor,?\s+)?(ger[ea]r?|cri[ea]r?|desenh[ea]r?|fa(ça|z|zer)|ilustr[ea]r?|generate|create|draw|make)(\s+(me|uma?|umas|o|a|an|the|duas|tr[eê]s|\d|nov[oa]|bel[oa]|lind[oa]|bonit[oa]|pequen[oa]|nice|new|simples)){0,3}\s+(imagem|imagens|foto|fotografia|ilustra[cç][aã]o|desenho|logo|logotipo|[ií]cone|p[oô]ster|cartaz|wallpaper|image|picture|photo|illustration|drawing|poster)\b/i.test(text);
}

const MAGIC: [string, (b: Uint8Array) => boolean][] = [
  ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50],
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8],
  ["image/webp", (b) => b[8] === 0x57 && b[9] === 0x45],
  ["image/gif", (b) => b[0] === 0x47 && b[1] === 0x49],
];

export const fromBase64 = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

/** O tipo vem dos bytes: nem todo provedor informa, e o nome do arquivo depende dele. */
export function base64ToBlob(data: string, mime?: string): Blob {
  const bytes = fromBase64(data);
  const type = MAGIC.find(([, is]) => is(bytes))?.[0] ?? mime;
  if (!type?.startsWith("image/")) throw new ProviderError("5xx", "O provedor devolveu um arquivo que não é imagem");
  return new Blob([bytes], { type });
}

async function download(url: string, signal: AbortSignal): Promise<Blob> {
  try {
    const res = await fetch(url, { signal });
    if (res.ok) return await res.blob();
    throw new ProviderError("5xx", `HTTP ${res.status} ao baixar a imagem gerada`, { status: res.status });
  } catch (e) {
    if (signal.aborted || e instanceof ProviderError) throw e;
    if (!Capacitor.isNativePlatform()) throw new ProviderError("rede", "A imagem foi gerada, mas não deu para baixá-la do provedor");
    // a hospedagem não libera CORS: baixa pela camada nativa, que devolve base64
    const res = await CapacitorHttp.get({ url, responseType: "blob" });
    return base64ToBlob(res.data);
  }
}

/** POST /images (OpenRouter) ou /images/generations (OpenAI e compatíveis). */
export async function imageOpenAi(baseUrl: string, apiKey: string, req: ImageRequest): Promise<ImageResult> {
  const start = performance.now();
  const json = await requestJson<{ data?: { b64_json?: string; url?: string; media_type?: string }[] }>({
    url: `${baseUrl}${isOpenRouter(baseUrl) ? "/images" : "/images/generations"}`,
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    body: { model: req.model, prompt: req.prompt },
    signal: req.signal,
    timeoutMs: req.timeoutMs,
  });
  const images = await Promise.all((json.data ?? []).filter((d) => d.b64_json || d.url).map((d) => (d.b64_json ? base64ToBlob(d.b64_json, d.media_type) : download(d.url!, req.signal))));
  if (!images.length) throw new ProviderError("config", "O provedor respondeu sem nenhuma imagem");
  return { images, text: "", totalMs: performance.now() - start };
}

interface GeminiChunk {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean; inlineData?: { mimeType?: string; data?: string } }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

export async function imageGemini(baseUrl: string, apiKey: string, req: ImageRequest): Promise<ImageResult> {
  const start = performance.now();
  const images: Blob[] = [];
  let text = "";
  let reason: string | undefined;
  const events = streamSse<GeminiChunk>({
    url: `${baseUrl}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`,
    headers: { "x-goog-api-key": apiKey },
    body: {
      contents: [{ role: "user", parts: [{ text: req.prompt }] }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"], ...(req.maxTokens === null ? {} : { maxOutputTokens: req.maxTokens }) },
    },
    signal: req.signal,
    timeoutMs: req.timeoutMs,
  });
  for await (const e of events) {
    const c = e.candidates?.[0];
    for (const p of c?.content?.parts ?? []) {
      if (p.thought) continue; // rascunhos do raciocínio
      if (p.inlineData?.data) images.push(base64ToBlob(p.inlineData.data, p.inlineData.mimeType));
      else text += p.text ?? "";
    }
    reason = e.promptFeedback?.blockReason ?? c?.finishReason ?? reason;
  }
  if (!images.length) {
    if (reason === "MAX_TOKENS") throw new ProviderError("limite", "O max_tokens desta IA acabou antes de a imagem ficar pronta. Aumente o limite.");
    const said = text.trim().slice(0, 200);
    throw new ProviderError("config", said ? `O modelo respondeu só com texto: ${said}` : `O Gemini não gerou a imagem${reason ? ` (${reason})` : ""}`);
  }
  return { images, text: text.trim(), totalMs: performance.now() - start };
}
