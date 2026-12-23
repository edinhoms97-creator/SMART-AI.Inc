import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createProvider, flattenProviders, speechWith, transcribeWith, videoWith } from "../src/ai/catalog";
import { detectCaps } from "../src/ai/caps";
import { answer, AnswerError, TRANSCRIBE_REQUEST, type AnswerOptions, type Progress } from "../src/ai/engine";
import { reduceLimits } from "../src/ai/limits";
import { speakable, videoGemini, videoOpenRouter } from "../src/ai/media";
import { pinnedIn, pinWinner, routeFrom, signature, validPins, type Pins } from "../src/ai/routes";
import { buildQueue, type SlotChoice, type SlotId } from "../src/ai/slots";
import { ProviderError, type AiConfig, type Provider } from "../src/ai/types";

interface Call {
  url: string;
  auth?: string;
  model: string;
  body: any;
}
const servers: http.Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

type Reply = [number, unknown] | string | null | Buffer;
/** Um provedor de verdade por HTTP: a resposta depende do modelo pedido. null = nunca responde. */
async function provider(reply: (c: Call, n: number) => Reply) {
  const calls: Call[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c)).on("end", () => {
      const raw = Buffer.concat(chunks).toString("latin1");
      const json = req.headers["content-type"]?.includes("json");
      const body = json ? JSON.parse(Buffer.concat(chunks).toString()) : raw;
      const call = { url: req.url!, auth: req.headers.authorization ?? (req.headers["x-goog-api-key"] as string), model: body?.model ?? req.url!.match(/models\/([^:]+):/)?.[1] ?? "", body };
      calls.push(call);
      const r = reply(call, calls.length);
      if (r === null) return;
      if (Buffer.isBuffer(r)) return res.end(r);
      if (typeof r === "string") return res.end(req.url!.endsWith("/api/chat") ? `${JSON.stringify({ message: { content: r }, done: true })}\n` : `data: ${JSON.stringify({ choices: [{ delta: { content: r }, finish_reason: "stop" }] })}\n\n`);
      res.writeHead(r[0], { "Content-Type": "application/json" });
      res.end(JSON.stringify(r[1]));
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls, models: () => calls.map((c) => c.model) };
}
const error = (code: number, message: string, metadata?: unknown): Reply => [code, { error: { message, metadata } }];

const key = (name: string, baseUrl: string, models: string[], p: Partial<Provider> = {}): Provider => ({ ...createProvider("openai", { name, baseUrl, apiKey: `chave-${name}`, billing: "free", models }), timeoutS: 0.3, ...p });

function ask(providers: Provider[], { slot = "chat" as SlotId, freeOnly = false, maxTokens = null as number | null, order, ...extra }: Partial<AnswerOptions> & { freeOnly?: boolean; maxTokens?: number | null; order?: string[] } = {}) {
  const flat = flattenProviders(providers, maxTokens);
  const progress: Progress[] = [];
  const choice = order && { mode: "manual" as const, order: order.map((m) => flat.find((a) => a.model === m)!.id) };
  return answer({
    slot,
    queue: buildQueue(flat, { freeOnly, slot, choice }),
    textQueue: buildQueue(flat, { freeOnly }),
    autoFallback: true,
    twoPass: false,
    system: "S",
    messages: [{ role: "user", content: "oi" }],
    signal: new AbortController().signal,
    onProgress: (p) => progress.push(p),
    retryMs: 5,
    ...extra,
  });
}

describe("rotação dentro da mesma chave", () => {
  it("429 no 1º modelo: responde o 2º modelo da MESMA chave, e a outra chave nem é chamada", async () => {
    const a = await provider((c) => (c.model === "m1" ? error(429, "quota do m1 esgotada") : "do segundo modelo"));
    const b = await provider(() => "outra chave");
    const r = await ask([key("Groq", a.url, ["m1", "m2", "m3"]), key("Reserva", b.url, ["x"])]);
    expect(r).toMatchObject({ text: "do segundo modelo", ai: { name: "Groq", model: "m2" } });
    expect(a.calls.map((c) => [c.model, c.auth])).toEqual([["m1", "Bearer chave-Groq"], ["m2", "Bearer chave-Groq"]]);
    expect(b.calls).toHaveLength(0);
    expect(r.events).toMatchObject([{ name: "Groq", from: "m1", to: "m2", status: 429, detail: "HTTP 429: quota do m1 esgotada" }]);
  });

  it("402, erro de tokens e timeout também rodam a chave inteira antes da próxima", async () => {
    const a = await provider((c) => (c.model === "m1" ? error(402, "sem saldo") : c.model === "m2" ? error(413, "Request too large: Limit 6000, Requested 9000 tokens per minute") : null));
    const b = await provider(() => "ok");
    const r = await ask([key("A", a.url, ["m1", "m2", "m3"]), key("B", b.url, ["x"])]);
    expect(a.models()).toEqual(["m1", "m2", "m3"]);
    expect(r.events.map((e) => [e.from, e.kind, e.to])).toEqual([["m1", "402", "m2"], ["m2", "config", "m3"], ["m3", "timeout", "B"]]);
    expect(r.ai.name).toBe("B");
  });

  it("chave recusada (401) e servidor fora do ar pulam os outros modelos da chave", async () => {
    const a = await provider(() => error(401, "chave inválida"));
    const c = await provider(() => "ok");
    const r = await ask([key("A", a.url, ["m1", "m2", "m3"]), key("Fora", "http://127.0.0.1:1", ["f1", "f2"]), key("C", c.url, ["x"])]);
    expect(a.models()).toEqual(["m1"]);
    expect(r.events).toMatchObject([{ from: "m1", to: "Fora", status: 401, skipped: 2 }, { from: "f1", to: "C", kind: "rede", skipped: 1 }]);
  });

  it("cota diária do OpenRouter pula só os gratuitos; a por minuto, só o modelo", async () => {
    const daily = (c: Call) => (c.model.endsWith(":free") ? error(429, "Rate limit exceeded: free-models-per-day", { limit_source: "openrouter_free_tier_daily" }) : "pago permitido");
    // o domínio decide o que é gratuito: aqui o host local usa o mesmo sufixo com a cobrança marcada
    const real = globalThis.fetch;
    const a = await provider(daily);
    globalThis.fetch = ((u: string, i: RequestInit) => real(String(u).replace("https://openrouter.ai/api/v1", a.url), i)) as typeof fetch;
    try {
      const p = key("OR", "https://openrouter.ai/api/v1", ["a:free", "b:free", "x/pago", "c:free"], { billing: undefined });
      p.models[2].allowPaid = true;
      const r = await ask([p]);
      expect(a.models()).toEqual(["a:free", "x/pago"]);
      expect(r.events).toMatchObject([{ from: "a:free", to: "x/pago", skipped: 1 }]);

      // sem o pago, ninguém mais é chamado
      a.calls.length = 0;
      await expect(ask([p], { freeOnly: true })).rejects.toBeInstanceOf(AnswerError);
      expect(a.models()).toEqual(["a:free"]);
    } finally {
      globalThis.fetch = real;
    }
    const minute = await provider((c) => (c.model === "m1" ? error(429, "Rate limit exceeded: free-models-per-min") : "ok"));
    await ask([key("OR", minute.url, ["m1", "m2"])]);
    expect(minute.models()).toEqual(["m1", "m2"]);
  });

  it("modelo desligado, sem permissão ou Pago em Free Only fica fora da rotação", async () => {
    const a = await provider(() => error(429, "cota"));
    const p = createProvider("openai", { baseUrl: "https://openrouter.ai/api/v1", apiKey: "k", models: ["a:free", "x/pago", "b:free", "y/permitido"] });
    p.models[2].enabled = false;
    p.models[3].allowPaid = true;
    const queue = (freeOnly: boolean) => buildQueue(flattenProviders([p], null), { freeOnly }).map((m) => m.model);
    expect(queue(false)).toEqual(["a:free", "y/permitido"]);
    expect(queue(true)).toEqual(["a:free"]);
    expect(a.calls).toHaveLength(0);
  });
});

/** Conversa com fixação, como o app faz: cada pergunta usa e atualiza as rotas ativas. */
function conversation(providers: () => Provider[], { choice, freeOnly = false }: { choice?: SlotChoice; freeOnly?: boolean } = {}) {
  let pins: Pins = {};
  const queue = () => buildQueue(flattenProviders(providers(), null), { freeOnly, choice });
  return {
    reset: () => (pins = {}),
    active: () => (pinnedIn(queue(), pins.chat) ?? queue()[0]).model,
    ask: () => {
      const q = queue();
      pins = validPins(pins, () => signature(q));
      return ask([], { queue: q, arrange: (slot, l) => routeFrom(l, pins[slot], choice?.mode ?? "auto"), onWinner: (slot, l, ai) => (pins = pinWinner(pins, slot, signature(q), l, ai)), onExhausted: (slot, l) => (pins = pinWinner(pins, slot, signature(q), l, null)) });
    },
  };
}

const always = (ps: Provider[]) => () => ps;

describe("rota fixada", () => {
  it("quem responde fica ativo: a opção que falhou não é chamada nas próximas mensagens", async () => {
    let down = true;
    const g = await provider((c) => (c.model === "g1" && down ? error(503, "The model is overloaded") : `de ${c.model}`));
    const chat = conversation(always([key("Gemini", g.url, ["g1", "g2"])]));
    const first = await chat.ask();
    expect(g.models()).toEqual(["g1", "g1", "g2"]); // uma repetição curta, e segue
    expect(first).toMatchObject({ text: "de g2", option: 2, events: [{ name: "Gemini", option: 1, status: 503, tries: 2, to: "g2" }] });
    expect(chat.active()).toBe("g2");

    down = false; // mesmo recuperada, a opção 1 só volta a pedido
    g.calls.length = 0;
    expect((await chat.ask()).events).toEqual([]);
    await chat.ask();
    expect(g.models()).toEqual(["g2", "g2"]);

    chat.reset();
    expect((await chat.ask()).option).toBe(1);
    expect(chat.active()).toBe("g1");
  });

  it("tenta os modelos e as outras chaves do mesmo provedor antes do próximo provedor", async () => {
    const g = await provider(() => error(429, "cota"));
    const o = await provider(() => "ok");
    // o usuário intercalou as chaves: Gemini, OpenRouter, Gemini
    const chat = conversation(always([key("Gemini 1", g.url, ["a1", "a2"]), key("OpenRouter", o.url, ["o1"]), key("Gemini 2", g.url, ["b1"])]));
    const r = await chat.ask();
    expect(g.models()).toEqual(["a1", "a2", "b1"]); // 429 nunca repete
    expect(r.events.map((e) => [e.name, e.option, e.to])).toEqual([["Gemini 1", 1, "a2"], ["Gemini 1", 2, "Gemini 2"], ["Gemini 2", 3, "OpenRouter"]]);
    expect(r).toMatchObject({ option: 4, ai: { name: "OpenRouter" } });
  });

  it("se o fixado falhar, dá a volta na fila uma vez e fixa o novo; se todos falharem, termina", async () => {
    const bad = new Set(["g1", "g2"]);
    const reply = (c: Call) => (bad.has(c.model) ? error(429, "cota") : "ok");
    const [g, o] = [await provider(reply), await provider(reply)];
    const chat = conversation(always([key("G", g.url, ["g1", "g2"]), key("O", o.url, ["o1", "o2"])]));
    await chat.ask();
    expect(chat.active()).toBe("o1");
    bad.add("o1").add("o2");
    bad.delete("g1");
    [g, o].forEach((s) => (s.calls.length = 0));
    await chat.ask();
    expect([o.models(), g.models()]).toEqual([["o1", "o2"], ["g1"]]);
    expect(chat.active()).toBe("g1"); // voltou à opção 1: nada fixado

    bad.add("g1");
    bad.delete("o2");
    await chat.ask();
    expect(chat.active()).toBe("o2");
    bad.add("o2");
    [g, o].forEach((s) => (s.calls.length = 0));
    const e = (await chat.ask().catch((x) => x)) as AnswerError;
    expect(e).toBeInstanceOf(AnswerError);
    expect(e.events).toHaveLength(4);
    expect(g.calls.length + o.calls.length).toBe(4);
    expect(chat.active()).toBe("g1"); // ninguém respondeu: recomeça do topo
  });

  it("Manual segue só a ordem do usuário; mudar a fila ou a chave desfaz a fixação", async () => {
    const g = await provider((c) => (c.model === "m1" ? error(402, "sem saldo") : "ok"));
    let ps = [key("A", g.url, ["m1", "m3"]), key("B", `${g.url}/`, ["m2"])];
    const id = (m: string) => flattenProviders(ps, null).find((a) => a.model === m)!.id;
    const chat = conversation(() => ps, { choice: { mode: "manual", order: [id("m1"), id("m2"), id("m3")] } });
    await chat.ask();
    expect(chat.active()).toBe("m2");
    ps = ps.map((p) => ({ ...p, apiKey: "chave nova" }));
    g.calls.length = 0;
    await chat.ask();
    expect(g.models()[0]).toBe("m1");
  });

  it("Pago sem permissão nunca entra na rota, nem com tudo falhando", async () => {
    const g = await provider(() => error(503, "overloaded"));
    const p = { ...key("Paga", g.url, ["caro"]), billing: "paid" as const };
    await expect(conversation(() => [key("Free", `${g.url}/v1`, ["f1"]), p]).ask()).rejects.toBeInstanceOf(AnswerError);
    p.models[0].allowPaid = true;
    await expect(conversation(() => [key("Free", `${g.url}/v1`, ["f1"]), p], { freeOnly: true }).ask()).rejects.toBeInstanceOf(AnswerError);
    expect(g.models()).toEqual(["f1", "f1", "f1", "f1"]);
  });

  it("503 com Retry-After longo avança sem repetir, e a espera padrão fica entre 400 e 800 ms", async () => {
    const waits: number[] = [];
    const g = await provider((c) => (c.model === "g1" ? error(503, "overloaded") : "ok"));
    await ask([key("G", g.url, ["g1", "g2"])], { retryMs: undefined, onProgress: (p) => p.retryInMs && waits.push(p.retryInMs) });
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(400);
    expect(waits[0]).toBeLessThanOrEqual(800);
    const slow = await provider((c) => (c.model === "g1" ? [503, { error: { message: "overloaded", details: [{ retryDelay: "30s" }] } }] : "ok"));
    await ask([key("G", slow.url, ["g1", "g2"])]);
    expect(slow.models()).toEqual(["g1", "g2"]);
  });
});

describe("slots", () => {
  const caps = (adapter: Provider["adapter"], model: string, baseUrl = "") => detectCaps({ adapter, baseUrl, model }).join();
  it("reconhece as capacidades pelo ID", () => {
    expect(caps("gemini", "gemini-3.8-flash")).toBe("chat,code,vision,audio");
    expect(caps("gemini", "gemini-3.1-flash-image")).toBe("image");
    expect(caps("gemini", "gemini-omni-1.2-flash")).toBe("video");
    expect(caps("gemini", "gemini-3.8-flash-lite-tts")).toBe("audio");
    expect(caps("openai", "whisper-large-v3-turbo", "https://api.groq.com/openai/v1")).toBe("audio");
    expect(caps("openai", "llama-3.3-70b-versatile", "https://api.groq.com/openai/v1")).toBe("chat,code");
    expect(caps("ollama", "llava:7b")).toBe("chat,code,vision");
  });

  it("Auto: respeita a ordem das chaves e, na chave, prefere o especialista; Manual: exatamente a escolha", async () => {
    const a = await provider((c) => c.model);
    const ps = [key("A", a.url, ["geral", "qwen3-coder"]), key("B", a.url, ["codestral"])];
    const flat = flattenProviders(ps, null);
    const models = (slot: SlotId, order?: string[]) => buildQueue(flat, { freeOnly: false, slot, choice: order && { mode: "manual", order: order.map((m) => flat.find((x) => x.model === m)!.id) } }).map((x) => x.model);
    expect(models("chat")).toEqual(["geral", "qwen3-coder", "codestral"]);
    expect(models("code")).toEqual(["qwen3-coder", "geral", "codestral"]);
    expect(models("code", ["codestral", "geral"])).toEqual(["codestral", "geral"]);
    expect((await ask(ps, { slot: "code", order: ["codestral"] })).text).toBe("codestral");
  });

  it("vídeo sem modelo de vídeo entrega roteiro e prompt, com aviso", async () => {
    const a = await provider(() => "roteiro");
    const r = await ask([key("A", a.url, ["m"])], { slot: "video" });
    expect(r).toMatchObject({ text: "roteiro", note: expect.stringContaining("e não um vídeo") });
    expect(r.video).toBeUndefined();
    expect(a.calls[0].body.messages[0].content).toMatch(/Roteiro[\s\S]*Prompt otimizado/);
  });

  it("áudio: transcreve; com pergunta, responde e fala; voz que falha não perde o texto", async () => {
    let voice: Reply = Buffer.from("RIFFxxxxWAVE");
    const a = await provider((c) => (c.url.endsWith("/audio/transcriptions") ? [200, { text: "bom dia" }] : c.url.endsWith("/audio/speech") ? voice : "resposta"));
    const ps = [key("A", a.url, ["chat", "whisper-1", "tts-1"])];
    const media = [{ type: "audio/wav", data: btoa("RIFF") }];
    const only = await ask(ps, { slot: "audio", messages: [{ role: "user", content: TRANSCRIBE_REQUEST, media }] });
    expect(only).toMatchObject({ text: "bom dia", ai: { model: "whisper-1" } });
    expect(a.calls[0].body).toContain('name="file"; filename="audio.wav"');

    const both = await ask(ps, { slot: "audio", messages: [{ role: "user", content: "o que ele disse?", media }] });
    expect(both).toMatchObject({ text: "resposta", ai: { model: "chat" }, detail: expect.stringContaining("tts-1") });
    expect(both.audio!.size).toBe(12);
    expect(a.calls.find((c) => c.model === "chat")!.body.messages.at(-1).content).toContain("bom dia");

    voice = error(429, "cota de voz");
    const mute = await ask(ps, { slot: "audio" });
    expect(mute).toMatchObject({ text: "resposta", note: "A voz não foi gerada.", detail: "Voz: HTTP 429: cota de voz" });
    expect(mute.audio).toBeUndefined();
  });

  it("o texto falado não leva código nem marcação", () => {
    expect(speakable("## Oi\n- **um** [link](http://x)\n```js\n1\n```").text).toBe("Oi\num link");
    expect(speakable("Frase. ".repeat(1000))).toMatchObject({ cut: true });
  });
});

describe("tokens de saída", () => {
  it("automático não manda teto; recusado com 400, repete no mesmo modelo com o máximo aceito e guarda", async () => {
    const a = await provider((c) => (c.body.max_tokens > 8192 ? error(400, "max_tokens: 20000 > 8192, which is the maximum allowed number of output tokens") : "ok"));
    const p = [key("A", a.url, ["limitado"])];
    await ask(p);
    expect(a.calls[0].body).not.toHaveProperty("max_tokens");
    const r = await ask(p, { maxTokens: 20000 });
    expect(r.events).toEqual([]); // não é falha: não gasta a fila
    await ask(p, { maxTokens: 20000 });
    expect(a.calls.map((c) => c.body.max_tokens)).toEqual([undefined, 20000, 8192, 8192]);
  });

  it("conversa grande: usa só o que sobra do contexto", async () => {
    const a = await provider((c) => (c.body.max_tokens > 1000 ? error(400, "This model's maximum context length is 8192 tokens. However, you requested 9192 tokens (7192 in the messages, 2000 in the completion).") : "ok"));
    await ask([key("A", a.url, ["janela"])], { maxTokens: 2000 });
    expect(a.calls.map((c) => c.body.max_tokens)).toEqual([2000, 1000]);
  });

  it("400 por outro motivo, 402 e 429 não são repetidos no mesmo modelo", async () => {
    const reduce = (e: ProviderError) => reduceLimits(e, { maxTokens: 9000 });
    expect(reduce(new ProviderError("402", "requested up to 65536 max_tokens, can only afford 3165", { status: 402 }))).toBeNull();
    expect(reduce(new ProviderError("429", "tokens per minute", { status: 429 }))).toBeNull();
    expect(reduce(new ProviderError("config", "invalid role", { status: 400 }))).toBeNull();
    const a = await provider(() => error(400, "invalid message role"));
    await expect(ask([key("A", a.url, ["m"])])).rejects.toBeInstanceOf(AnswerError);
    expect(a.calls).toHaveLength(1);
  });

  it("Ollama: sem teto no automático; sem memória, reduz a janela e repete", async () => {
    const a = await provider((c) => (c.url === "/api/version" ? [200, {}] : !c.body.options.num_ctx || c.body.options.num_ctx > 2048 ? [500, { error: "model requires more system memory (9.1 GiB) than is available (4.0 GiB)" }] : "local"));
    const p = { ...createProvider("ollama", { name: "Local", baseUrl: a.url, models: ["llama3.1:8b"] }), timeoutS: 0.5 };
    const r = await ask([p]);
    expect(r).toMatchObject({ text: "local", events: [] });
    const chats = a.calls.filter((c) => c.url === "/api/chat").map((c) => c.body.options);
    expect(chats[0].num_predict).toBe(-1);
    expect(chats.map((o) => o.num_ctx)).toEqual([undefined, 4096, 2048]);
  });
});

describe("mídia por provedor", () => {
  const signal = new AbortController().signal;
  const one = (adapter: Provider["adapter"], baseUrl: string, model: string): AiConfig => flattenProviders([{ ...createProvider(adapter, { baseUrl, apiKey: "k", models: [model] }) }], null)[0];

  it("Gemini: vídeo é criado, aguardado e baixado do próprio servidor", async () => {
    let checks = 0;
    const a = await provider((c) =>
      c.url === "/interactions"
        ? [200, { id: "i", status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", uri: "https://malicioso.example/v1beta/files/abc-1" }] }] }]
        : c.url === "/files/abc-1"
          ? [200, { state: ++checks > 1 ? "ACTIVE" : "PROCESSING" }]
          : Buffer.from("VIDEO")
    );
    const v = await videoGemini(a.url, "k", { model: "gemini-omni-1.2-flash", prompt: "um gato", signal, timeoutMs: 1000 }, 10);
    expect([v.size, v.type]).toEqual([5, "video/mp4"]);
    expect(a.calls.map((c) => c.url)).toEqual(["/interactions", "/files/abc-1", "/files/abc-1", "/files/abc-1:download?alt=media"]);
    expect(a.calls.every((c) => c.auth === "k")).toBe(true);
  });

  it("OpenRouter: vídeo assíncrono, e falha do trabalho vira erro com o motivo", async () => {
    let n = 0;
    const a = await provider((c) => (c.url === "/videos" ? [200, { id: "v1", status: "pending" }] : c.url === "/videos/v1" ? [200, ++n < 2 ? { id: "v1", status: "in_progress" } : { id: "v1", status: "completed", unsigned_urls: [`${a.url}/videos/v1/content`] }] : Buffer.from("MP4")));
    expect((await videoOpenRouter(a.url, "k", { model: "x/veo", prompt: "p", signal, timeoutMs: 1000 }, 10)).size).toBe(3);
    const bad = await provider((c) => (c.url === "/videos" ? [200, { id: "v" }] : [200, { id: "v", status: "failed", error: "conteúdo recusado" }]));
    await expect(videoOpenRouter(bad.url, "k", { model: "x/veo", prompt: "p", signal, timeoutMs: 1000 }, 10)).rejects.toThrow("conteúdo recusado");
    await expect(videoWith(one("openai", bad.url, "sora"), { prompt: "p", signal })).rejects.toThrow("não gera vídeo");
  });

  it("Gemini: voz em PCM ganha cabeçalho WAV; transcrição lê os passos da resposta", async () => {
    const a = await provider((c) =>
      c.url === "/interactions" ? [200, { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "olá" }] }] }] : [200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: btoa("abcd") } }] } }] }]
    );
    const wav = await speechWith(one("gemini", a.url, "gemini-3.8-flash-tts"), { text: "oi", signal });
    const head = Buffer.from(await wav.arrayBuffer());
    expect([wav.type, head.toString("latin1", 0, 4), head.readUInt32LE(24), wav.size]).toEqual(["audio/wav", "RIFF", 24000, 48]);
    expect(await transcribeWith(one("gemini", a.url, "gemini-transcribe-1"), { audio: { type: "audio/mp3", data: btoa("x") }, signal })).toBe("olá");
    expect(a.calls[1].body.input[0]).toMatchObject({ type: "audio", mime_type: "audio/mp3" });
  });
});
