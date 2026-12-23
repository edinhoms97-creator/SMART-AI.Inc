import { looksLikeImageModel } from "./images";
import { hostIs, isOpenRouter, OPENROUTER_FREE } from "./openai";
import type { AiConfig, Capability } from "./types";

const part = (words: string) => new RegExp(`(^|[/\\-_.])(${words})([/\\-_.:\\d]|$)`, "i");
const STT = part("whisper|transcribe|transcription|stt|scribe");
const TTS = part("tts|orpheus|speech|eleven|playai");
const VIDEO = part("veo|gemini-omni|sora|kling|seedance|hailuo|wan|runway|video|ltx|pika");
const VISION = /gpt-(4o|4\.1|5)|claude|gemini|vision|[-_/.\d]vl\b|llava|llama-?4|pixtral|gemma-?[3-9]|qwen-?3\.[5-9]|moondream|minicpm-v|molmo|internvl/i;
export const CODER = part("coder|codestral|devstral|codellama|starcoder|code");

export type ModelKind = "chat" | "image" | "video" | "stt" | "tts";

/** Como o modelo é chamado, pelo ID. */
export function kindOf(model: string): ModelKind {
  if (STT.test(model)) return "stt";
  if (TTS.test(model)) return "tts";
  if (looksLikeImageModel(model)) return "image";
  return VIDEO.test(model) ? "video" : "chat";
}

/** Capacidades sugeridas pelo ID; o usuário pode corrigir. */
export function detectCaps({ adapter, baseUrl, model }: Pick<AiConfig, "adapter" | "baseUrl" | "model">): Capability[] {
  const kind = kindOf(model);
  if (kind === "image" || kind === "video") return adapter === "ollama" ? ["chat", "code"] : [kind];
  if (kind === "stt" || kind === "tts") return ["audio"];
  const caps: Capability[] = ["chat", "code"];
  if (model === OPENROUTER_FREE || VISION.test(model)) caps.push("vision");
  // no Groq o áudio passa pelo Whisper, e não pelos modelos de conversa
  if ((adapter === "gemini" && !model.startsWith("gemma")) || (adapter === "openai" && !hostIs(baseUrl, "groq.com") && /audio/i.test(model)) || (isOpenRouter(baseUrl) && /google\/gemini/i.test(model))) caps.push("audio");
  return caps;
}
