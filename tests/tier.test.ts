import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAi, createProvider, flattenProviders, testAi } from "../src/ai/catalog";
import { answer } from "../src/ai/engine";
import { buildQueue, explainEmpty } from "../src/ai/slots";
import { base64ToBlob, looksLikeImageModel, wantsImage } from "../src/ai/images";
import { tierBlock, tierOf } from "../src/ai/tier";
import type { AiConfig, FailureEvent } from "../src/ai/types";
import { duplicateProvider, loadSettings, SETTINGS_KEY } from "../src/state/settings";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const OPENROUTER = "https://openrouter.ai/api/v1";
const ai = (name: string, p: Partial<AiConfig> = {}) => createAi("openai", { name, baseUrl: OPENROUTER, apiKey: "k", ...p });
const names = (l: AiConfig[]) => l.map((a) => a.name);

const servers: http.Server[] = [];
/** Servidor real que conta as chamadas recebidas. */
async function serve(status: number, body: unknown, sse = false) {
  const calls: { url: string; body: any; auth?: string }[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      calls.push({ url: req.url!, body: raw ? JSON.parse(raw) : null, auth: req.headers.authorization });
      if (status === 0) return; // nunca responde
      res.writeHead(status);
      res.end(sse ? `data: ${JSON.stringify(body)}\n\n` : JSON.stringify(body));
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls };
}
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});
const text = (t: string) => ({ choices: [{ delta: { content: t }, finish_reason: "stop" }] });
const run = (queue: AiConfig[], extra = {}) =>
  answer({ queue, autoFallback: true, twoPass: false, system: "", messages: [{ role: "user", content: "gere uma imagem de um gato" }], signal: new AbortController().signal, onProgress: () => undefined, backoffMs: [], ...extra });

describe("Free / Pago", () => {
  it.each([
    [{ model: "openrouter/free" }, "free"],
    [{ model: "google/gemma-4-26b-a4b-it:free" }, "free"],
    [{ model: "openai/gpt-5" }, "paid"],
    [{ model: "black-forest-labs/flux" }, "paid"],
    [{ baseUrl: "https://api.openai.com/v1", model: "x" }, "paid"],
    [{ baseUrl: "https://api.arena.ai/v1", model: "arena-auto" }, "paid"],
    [{ baseUrl: "https://desconhecido.com/v1", model: "x" }, "paid"],
    [{ baseUrl: "https://desconhecido.com/v1", model: "x", billing: "free" }, "free"],
    [{ baseUrl: "https://api.groq.com/openai/v1", model: "x" }, "free"],
    [{ baseUrl: "https://api.groq.com/openai/v1", model: "x", billing: "paid" }, "paid"],
    // a chave marcada como Free não libera um modelo pago
    [{ model: "openai/gpt-5", billing: "free" }, "paid"],
  ] as [Partial<AiConfig>, string][])("%o é %s", (p, tier) => expect(tierOf(ai("x", p))).toBe(tier));

  it("Gemini: Flash tem tier gratuito; Pro, imagem e desconhecidos são pagos", () => {
    const g = (model: string, p = {}) => tierOf(createAi("gemini", { model, ...p }));
    expect(["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-helium", "gemini-4-hydrogen"].map((m) => g(m))).toEqual(Array(4).fill("free"));
    expect(["gemini-3.1-pro-preview", "gemini-4-carbon", "gemini-3.1-flash-image", "gemini-nano-banana-3", "gemini-99"].map((m) => g(m))).toEqual(Array(5).fill("paid"));
    expect(g("gemini-3.5-flash-lite", { billing: "paid" })).toBe("paid");
  });

  it("Free Only ignora todo Pago, mesmo permitido, e mantém a ordem do usuário", () => {
    const ais = [ai("Pago1", { model: "openai/gpt-5", allowPaid: true }), ai("Free1", { model: "a/b:free" }), ai("Pago2", { model: "x/y", allowPaid: true }), ai("Free2", { model: "openrouter/free" })];
    expect(names(buildQueue(ais, { freeOnly: true }))).toEqual(["Free1", "Free2"]);
    expect(names(buildQueue(ais, { freeOnly: false }))).toEqual(["Pago1", "Free1", "Pago2", "Free2"]);
  });

  it("sem Free Only, Pago só entra com permissão explícita", () => {
    const ais = [ai("Pago", { model: "openai/gpt-5" }), ai("Free", { model: "openrouter/free" })];
    expect(names(buildQueue(ais, { freeOnly: false }))).toEqual(["Free"]);
    expect(tierBlock(ais[0], false)).toBe("Uso pago não permitido");
    expect(tierBlock({ ...ais[0], allowPaid: true }, true)).toMatch(/apenas modelos Free/);
    const p = createProvider("openai", { models: ["openai/gpt-5"] });
    p.models[0].allowPaid = true;
    expect(duplicateProvider([p], p.id)[1].models[0].allowPaid).toBe(false);
  });

  it("nenhuma requisição chega ao servidor Pago, nem quando as Free falham", async () => {
    const paid = await serve(200, text("pago"), true);
    const free = await serve(429, { error: { message: "limite" } });
    const ais = [ai("Pago", { baseUrl: paid.url, billing: "paid" }), ai("Free", { baseUrl: free.url, billing: "free" })];
    await expect(run(buildQueue(ais, { freeOnly: true }))).rejects.toMatchObject({ events: [{ name: "Free", status: 429 }] });
    expect(paid.calls).toHaveLength(0);
    expect(free.calls.length).toBeGreaterThan(0);
    expect(explainEmpty([ais[0]], { freeOnly: true })).toContain("bloqueou: Pago");
  });

  it("402, 429 e timeout avançam na hora até a que responde, com o motivo no log", async () => {
    const list = [await serve(402, { error: { message: "sem créditos" } }), await serve(429, { error: { message: "limite" } }), await serve(0, null), await serve(200, text("ok"), true)];
    const log: FailureEvent[] = [];
    const r = await run(buildQueue(list.map((s, i) => ai(`IA${i}`, { baseUrl: s.url, timeoutS: 0.3 })), { freeOnly: true }), { onFailure: (_: AiConfig, e: FailureEvent) => log.push(e) });
    expect(r).toMatchObject({ text: "ok", ai: { name: "IA3" } });
    expect(log.map((e) => [e.kind, e.to])).toEqual([["402", "IA1"], ["429", "IA2"], ["timeout", "IA3"]]);
    expect(list[0].calls[0].body.max_tokens).toBe(2048);
  });

  it("configuração salva antes dos tiers: pagas voltam sem permissão", () => {
    const { allowPaid: _a, caps: _c, keyId: _k, ...old } = ai("Antiga", { model: "openai/gpt-5" });
    vi.stubGlobal("localStorage", { getItem: (k: string) => (k === SETTINGS_KEY ? JSON.stringify({ version: 2, ais: [old] }) : null) });
    const s = loadSettings();
    expect(s).toMatchObject({ freeOnly: false, providers: [{ name: "Antiga", apiKey: "k", timeoutS: 45, models: [{ model: "openai/gpt-5", allowPaid: false, caps: ["chat", "code", "vision"] }] }] });
    expect(buildQueue(flattenProviders(s.providers, null), s)).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe("imagens", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("reconhece modelos e pedidos de imagem", () => {
    expect(["gemini-3.1-flash-lite-image", "gemini-nano-banana-3", "openai/gpt-image-1", "black-forest-labs/flux.2-pro"].every(looksLikeImageModel)).toBe(true);
    expect(["gemini-3.5-flash-lite", "openrouter/free", "llama3.1:8b"].some(looksLikeImageModel)).toBe(false);
    expect(["Gere uma imagem de um gato", "crie um logo para padaria", "desenhe uma ilustração do mar", "Generate a picture of a dog"].every(wantsImage)).toBe(true);
    expect(["crie uma imagem docker para node", "como otimizar uma imagem?", "crie um componente React de foto", "gere um relatório sobre fotografia", "faça a descrição da imagem", "crie uma tag de imagem"].some(wantsImage)).toBe(false);
  });

  it("pedido de imagem usa só IAs de imagem, e texto só as de texto", () => {
    const ais = [ai("Texto", { model: "openrouter/free" }), ai("Imagem", { model: "x/flux", allowPaid: true, caps: ["image"] })];
    expect(names(buildQueue(ais, { freeOnly: false }))).toEqual(["Texto"]);
    expect(names(buildQueue(ais, { freeOnly: false, slot: "image" }))).toEqual(["Imagem"]);
    expect(explainEmpty([ais[0]], { freeOnly: false, slot: "image" })).toContain("Nenhum modelo ativo tem a capacidade Image Creator");
  });

  it("primeira falha com 402, segunda devolve a imagem em base64", async () => {
    const a = await serve(402, { error: { message: "sem créditos" } });
    const b = await serve(200, { data: [{ b64_json: PNG }] });
    const r = await run([ai("A", { baseUrl: a.url, caps: ["image"] }), ai("B", { baseUrl: b.url, model: "img", caps: ["image"] })], { slot: "image" });
    expect(r.images).toHaveLength(1);
    expect(r.images![0]).toMatchObject({ type: "image/png", size: 70 });
    expect(r.events).toMatchObject([{ name: "A", to: "B", status: 402 }]);
    expect(b.calls[0]).toMatchObject({ url: "/images/generations", auth: "Bearer k", body: { model: "img", prompt: "gere uma imagem de um gato" } });
  });

  it("Gemini: lê a imagem do stream e avisa quando o modelo só devolve texto", async () => {
    const chunk = (parts: unknown[]) => ({ candidates: [{ content: { parts }, finishReason: "STOP" }] });
    const good = await serve(200, chunk([{ text: "Aqui está" }, { inlineData: { mimeType: "image/png", data: PNG } }]), true);
    const onlyText = await serve(200, chunk([{ text: "Não gero imagens" }]), true);
    const g = (baseUrl: string, name: string) => createAi("gemini", { name, baseUrl, apiKey: "k", model: "gemini-3.1-flash-lite-image" });
    const r = await run([g(onlyText.url, "SóTexto"), g(good.url, "Imagem")], { slot: "image" });
    expect(r).toMatchObject({ text: "Aqui está", ai: { name: "Imagem" }, events: [{ detail: "O modelo respondeu só com texto: Não gero imagens" }] });
    expect(good.calls[0].body.generationConfig).toEqual({ responseModalities: ["TEXT", "IMAGE"], maxOutputTokens: 2048 });
  });

  it("o teste de conexão de um modelo de imagem não gera imagem", async () => {
    const s = await serve(200, { data: [{ id: "img" }] });
    await expect(testAi(ai("A", { baseUrl: s.url, model: "img", caps: ["image"] }))).resolves.toMatchObject({ note: expect.stringContaining("sem gerar") });
    expect(s.calls.map((c) => c.url)).toEqual(["/models"]);
  });

  it("arquivo que não é imagem é recusado", () => {
    expect(() => base64ToBlob(btoa("<html></html>"), "text/html")).toThrow(/não é imagem/);
  });
});
