import { getJson, LIST_TIMEOUT_MS, requestBlob, requestJson } from "./http";
import { fromBase64 } from "./images";
import { auth, hostIs, isOpenRouter } from "./openai";
import { ProviderError, type Media } from "./types";

interface Base {
  model: string;
  signal: AbortSignal;
  timeoutMs: number;
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(id);
      reject(signal.reason);
    };
    const id = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });

const POLL_MS = 8000;
const VIDEO_TOTAL_MS = 15 * 60_000;

async function poll<T>(check: () => Promise<T | null>, signal: AbortSignal, everyMs: number): Promise<T> {
  for (const end = Date.now() + VIDEO_TOTAL_MS; Date.now() < end; await wait(everyMs, signal)) {
    const done = await check();
    if (done !== null) return done;
  }
  throw new ProviderError("timeout", "Timeout: o vídeo não ficou pronto em 15 minutos");
}

/* ---------- Gemini ---------- */

const gemini = (key: string) => ({ "x-goog-api-key": key });

interface Interaction {
  status?: string;
  steps?: { type?: string; content?: { type?: string; text?: string; data?: string; uri?: string; mime_type?: string }[] }[];
  errors?: { message?: string }[];
}
const output = (i: Interaction) => (i.steps ?? []).filter((s) => s.type === "model_output").flatMap((s) => s.content ?? []);
const reason = (i: Interaction) => i.errors?.[0]?.message ?? i.status ?? "sem motivo informado";

export async function videoGemini(base: string, key: string, { model, prompt, signal, timeoutMs }: Base & { prompt: string }, everyMs = POLL_MS): Promise<Blob> {
  const made = await requestJson<Interaction>({
    url: `${base}/interactions`,
    headers: gemini(key),
    // acima de 4 MB o vídeo só vem por endereço
    body: { model, input: prompt, response_format: { type: "video", delivery: "uri" } },
    signal,
    timeoutMs,
  });
  const video = output(made).find((c) => c.data || c.uri);
  if (video?.data) return new Blob([fromBase64(video.data)], { type: video.mime_type ?? "video/mp4" });
  const file = video?.uri?.match(/files\/([\w-]+)/)?.[1];
  if (!file) throw new ProviderError("config", `O Gemini não gerou o vídeo (${reason(made)})`);
  await poll(async () => {
    const { state } = await getJson<{ state?: string }>({ url: `${base}/files/${file}`, headers: gemini(key), signal, timeoutMs: LIST_TIMEOUT_MS });
    if (state === "FAILED") throw new ProviderError("5xx", "O Gemini falhou ao preparar o vídeo");
    return state === "ACTIVE" ? true : null;
  }, signal, everyMs);
  // endereço montado aqui, e não o recebido: a chave só vai ao próprio servidor
  const blob = await requestBlob({ url: `${base}/files/${file}:download?alt=media`, headers: gemini(key), signal, timeoutMs });
  return new Blob([blob], { type: video?.mime_type ?? "video/mp4" });
}

export async function transcribeGemini(base: string, key: string, { model, audio, signal, timeoutMs }: Base & { audio: Media }): Promise<string> {
  const r = await requestJson<Interaction>({
    url: `${base}/interactions`,
    headers: gemini(key),
    body: { model, input: [{ type: "audio", data: audio.data, mime_type: audio.type }], store: false },
    signal,
    timeoutMs,
  });
  return heard(output(r).map((c) => c.text ?? "").join(""));
}

const heard = (text: string | undefined) => {
  if (!text?.trim()) throw new ProviderError("config", "O modelo não encontrou fala no áudio");
  return text.trim();
};

/** PCM de 16 bits sem cabeçalho não toca: acrescenta o do WAV. */
export function pcmToWav(pcm: Uint8Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const word = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  word(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  word(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  word(36, "data");
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

export async function speechGemini(base: string, key: string, { model, text, signal, timeoutMs }: Base & { text: string }): Promise<Blob> {
  const r = await requestJson<{ candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] }; finishReason?: string }[] }>({
    url: `${base}/models/${encodeURIComponent(model)}:generateContent`,
    headers: gemini(key),
    body: {
      contents: [{ role: "user", parts: [{ text }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } } },
    },
    signal,
    timeoutMs,
  });
  const c = r.candidates?.[0];
  const audio = c?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!audio) throw new ProviderError("config", `O Gemini não gerou a voz (${c?.finishReason ?? "sem motivo informado"})`);
  const bytes = fromBase64(audio.data!);
  const ready = String.fromCharCode(...bytes.slice(0, 4)) === "RIFF";
  return new Blob([ready ? bytes : (pcmToWav(bytes, Number(audio.mimeType?.match(/rate=(\d+)/)?.[1]) || 24000) as Uint8Array<ArrayBuffer>)], { type: "audio/wav" });
}

/* ---------- OpenRouter e APIs compatíveis com OpenAI ---------- */

interface VideoJob {
  id: string;
  status?: string;
  unsigned_urls?: string[];
  error?: string | { message?: string };
}

export async function videoOpenRouter(base: string, key: string, { model, prompt, signal, timeoutMs }: Base & { prompt: string }, everyMs = POLL_MS): Promise<Blob> {
  const headers = auth(key);
  const { id } = await requestJson<VideoJob>({ url: `${base}/videos`, headers, body: { model, prompt }, signal, timeoutMs });
  const url = await poll(async () => {
    const job = await getJson<VideoJob>({ url: `${base}/videos/${encodeURIComponent(id)}`, headers, signal, timeoutMs: LIST_TIMEOUT_MS });
    if (["failed", "cancelled", "expired"].includes(job.status ?? "")) throw new ProviderError("5xx", `O vídeo não foi gerado: ${(typeof job.error === "string" ? job.error : job.error?.message) ?? job.status}`);
    return job.status === "completed" ? (job.unsigned_urls?.[0] ?? "") : null;
  }, signal, everyMs);
  if (!url) throw new ProviderError("5xx", "O provedor concluiu sem entregar o vídeo");
  // a chave só vai ao próprio servidor
  const blob = await requestBlob({ url, headers: new URL(url).origin === new URL(base).origin ? headers : {}, signal, timeoutMs });
  return new Blob([blob], { type: blob.type.startsWith("video/") ? blob.type : "video/mp4" });
}

const EXTENSION: Record<string, string> = { mpeg: "mp3", mp4: "m4a", "x-m4a": "m4a", quicktime: "mp4", aiff: "aiff" };
const formatOf = (type: string) => EXTENSION[type.split("/")[1]] ?? type.split("/")[1];

export async function transcribeOpenAi(base: string, key: string, { model, audio, signal, timeoutMs }: Base & { audio: Media }): Promise<string> {
  const req = { url: `${base}/audio/transcriptions`, headers: auth(key), signal, timeoutMs };
  const format = formatOf(audio.type);
  if (isOpenRouter(base)) return heard((await requestJson<{ text?: string }>({ ...req, body: { model, input_audio: { data: audio.data, format } } })).text);
  const form = new FormData();
  form.append("model", model);
  form.append("file", new Blob([fromBase64(audio.data)], { type: audio.type }), `audio.${format}`);
  return heard((await requestJson<{ text?: string }>({ ...req, form })).text);
}

interface SpeechModel {
  output_modalities?: { type?: string; supported_parameters?: Record<string, { values?: string[] }> }[];
}

/** Cada modelo do OpenRouter tem as suas vozes e formatos. */
async function speechOptions(base: string, model: string, signal: AbortSignal) {
  const info = await getJson<SpeechModel & { data?: SpeechModel }>({ url: `${base}/audio/speech/models/${model}`, signal, timeoutMs: LIST_TIMEOUT_MS });
  const p = (info.data ?? info).output_modalities?.find((m) => m.type === "speech")?.supported_parameters;
  const formats = p?.response_format?.values ?? ["mp3"];
  return { voice: p?.voice?.values?.[0], response_format: ["mp3", "wav", "pcm"].find((f) => formats.includes(f)) ?? formats[0] };
}

export async function speechOpenAi(base: string, key: string, { model, text, signal, timeoutMs }: Base & { text: string }): Promise<Blob> {
  const groq = hostIs(base, "groq.com");
  const options = isOpenRouter(base) ? await speechOptions(base, model, signal) : { voice: groq ? (/arabic/.test(model) ? "fahad" : "hannah") : "alloy", response_format: groq ? "wav" : "mp3" };
  const blob = await requestBlob({ url: `${base}/audio/speech`, headers: auth(key), body: { model, input: text, ...options }, signal, timeoutMs });
  if (!blob.size) throw new ProviderError("5xx", "O provedor devolveu um áudio vazio");
  if (options.response_format !== "pcm") return new Blob([blob], { type: options.response_format === "mp3" ? "audio/mpeg" : `audio/${options.response_format}` });
  return new Blob([pcmToWav(new Uint8Array(await blob.arrayBuffer()), Number(blob.type.match(/rate=(\d+)/)?.[1]) || 24000) as Uint8Array<ArrayBuffer>], { type: "audio/wav" });
}

const SPEECH_MAX = 4000;
/** Tira o que não se lê em voz alta. */
export function speakable(text: string) {
  const plain = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*([-*+]|\d+\.|#{1,6}|>)\s+/gm, "")
    .replace(/[*_`~|#]/g, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
  if (plain.length <= SPEECH_MAX) return { text: plain, cut: false };
  const head = plain.slice(0, SPEECH_MAX);
  return { text: head.slice(0, Math.max(head.lastIndexOf(". ") + 1, SPEECH_MAX / 2)), cut: true };
}
