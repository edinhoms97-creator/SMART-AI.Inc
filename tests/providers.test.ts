import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { chatWith, createAi, createProvider, normalizeProvider, testAi } from "../src/ai/catalog";
import { forcedFailure } from "../src/ai/debug";
import { answer, AnswerError, type Progress } from "../src/ai/engine";
import { chatGemini, GEMINI_DEFAULT, listGeminiModels, suggestGeminiModel } from "../src/ai/gemini";
import { normalizeOllamaUrl } from "../src/ai/ollama";
import { buildQueue } from "../src/ai/slots";
import type { AiConfig, ChatRequest, FailureEvent } from "../src/ai/types";
import { buildContext, type Msg } from "../src/state/chatStore";

type Handler = (req: http.IncomingMessage, body: any, res: http.ServerResponse) => void;
const servers: http.Server[] = [];

/** Servidor HTTP real em porta livre: exercita fetch, streaming, status e timeout de verdade. */
async function serve(handler: Handler) {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => handler(req, raw ? JSON.parse(raw) : null, res));
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

const ollamaOk =
  (words: string[], seen: any[] = []): Handler =>
  (req, body, res) => {
    if (req.url === "/api/version") return res.end('{"version":"0"}');
    seen.push(body);
    for (const w of words) res.write(JSON.stringify({ message: { content: w }, done: false }) + "\n");
    res.end(JSON.stringify({ message: { content: "" }, done: true, eval_count: 10, eval_duration: 5e8 }) + "\n");
  };
const openaiOk =
  (text: string, seen: any[] = []): Handler =>
  (_req, body, res) => {
    seen.push(body);
    // corta um evento no meio para testar a remontagem das linhas
    const e = `: keepalive\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
    res.write(e.slice(0, 30));
    setTimeout(() => res.end(e.slice(30) + "data: [DONE]\n\n"), 20);
  };
const status =
  (code: number, body: unknown, headers = {}): Handler =>
  (_q, _b, res) => {
    res.writeHead(code, { "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };

const local = (baseUrl: string, p: Partial<AiConfig> = {}) => createAi("ollama", { name: "Local", baseUrl, model: "llama3.1:8b", timeoutS: 0.4, ...p });
const cloud = (baseUrl: string, name: string, p: Partial<AiConfig> = {}) => createAi("openai", { name, baseUrl, apiKey: "k", model: `modelo-${name}`, timeoutS: 0.4, ...p });
const DEAD = "http://127.0.0.1:1";

const run = (ais: AiConfig[], extra: Partial<Parameters<typeof answer>[0]> = {}) => {
  const progress: Progress[] = [];
  const p = answer({
    queue: buildQueue(ais, { freeOnly: false }),
    autoFallback: true,
    twoPass: false,
    system: "SISTEMA",
    messages: [{ role: "user", content: "oi" }],
    signal: new AbortController().signal,
    onProgress: (x) => progress.push(x),
    retryMs: 5,
    ...extra,
  });
  return { p, progress };
};

describe("fila e fallback", () => {
  it("responde com o nó local e mede tokens/s a partir dos dados do Ollama", async () => {
    const seen: any[] = [];
    const url = await serve(ollamaOk(["Olá, ", "mundo"], seen));
    const { p, progress } = run([local(url), cloud(DEAD, "b")]);
    const r = await p;
    expect(r).toMatchObject({ text: "Olá, mundo", tokensPerSecond: 20, events: [], ai: { name: "Local" } });
    expect(seen[0].messages[0]).toEqual({ role: "system", content: "SISTEMA" });
    expect(seen[0].options.num_predict).toBe(2048);
    expect(progress.map((x) => x.text)).toContain("Olá, ");
  });

  it("cascata: 1ª dá 429, 2ª dá 402, 3ª responde 200 e o log registra as duas anteriores", async () => {
    const order: string[] = [];
    const tag = (name: string, h: Handler): Handler => (q, b, r) => (order.push(name), h(q, b, r));
    const a = await serve(tag("a", status(429, { error: { message: "Rate limit exceeded: free-models-per-min" } }, { "Retry-After": "7" })));
    const b = await serve(tag("b", status(402, { error: { message: "You requested up to 65536 tokens, but can only afford 3165" } })));
    const c = await serve(tag("c", openaiOk("resposta da terceira")));
    const log: FailureEvent[] = [];
    const started = Date.now();
    const r = await run([cloud(a, "Um"), cloud(b, "Dois"), cloud(c, "Três")], { retryMs: undefined, onFailure: (_ai, e) => log.push(e) }).p;
    expect(r).toMatchObject({ text: "resposta da terceira", ai: { name: "Três", model: "modelo-Três" } });
    expect(order).toEqual(["a", "b", "c"]);
    expect(Date.now() - started).toBeLessThan(700); // sem esperar o Retry-After: pula na hora
    expect(log).toMatchObject([
      { name: "Um", from: "modelo-Um", to: "Dois", kind: "429", status: 429, detail: "HTTP 429: Rate limit exceeded: free-models-per-min" },
      { name: "Dois", from: "modelo-Dois", to: "Três", kind: "402", status: 402, detail: "HTTP 402: You requested up to 65536 tokens, but can only afford 3165" },
    ]);
    expect(r.events).toEqual(log);
  });

  it.each([
    [401, "config"],
    [403, "config"],
    [404, "config"],
    [429, "429"],
    [500, "5xx"],
    [503, "5xx"],
  ])("HTTP %i passa à próxima com o motivo real", async (code, kind) => {
    const bad = await serve(status(code, { error: { message: "motivo do provedor" } }));
    const r = await run([cloud(bad, "a"), cloud(await serve(openaiOk("ok")), "b")]).p;
    expect(r.ai.name).toBe("b");
    expect(r.events).toMatchObject([{ name: "a", to: "b", kind, status: code, detail: `HTTP ${code}: motivo do provedor`, simulated: false }]);
  });

  it("timeout passa à próxima, mesmo com o servidor enviando só keepalives", async () => {
    const hang = await serve((_q, _b, r) => {
      const id = setInterval(() => r.write(": OPENROUTER PROCESSING\n\n"), 50);
      r.on("close", () => clearInterval(id));
    });
    const r = await run([cloud(hang, "a"), cloud(await serve(openaiOk("ok")), "b")]).p;
    expect(r.events).toMatchObject([{ kind: "timeout", to: "b", detail: "Timeout: sem resposta em 0.4s" }]);
  });

  it("servidor fora do ar passa à próxima", async () => {
    const r = await run([local(DEAD), cloud(await serve(openaiOk("ok")), "b")]).p;
    expect(r.events[0].kind).toBe("rede");
  });

  it("queda no meio do stream descarta o parcial e recomeça na próxima", async () => {
    const broken = await serve((q, _b, r) => {
      if (q.url === "/api/version") return r.end("{}");
      r.write(JSON.stringify({ message: { content: "pela met" } }) + "\n");
      setTimeout(() => r.destroy(), 30);
    });
    const { p, progress } = run([local(broken), cloud(await serve(openaiOk("inteira")), "b")]);
    expect((await p).text).toBe("inteira");
    expect(progress.find((x) => x.after)?.text).toBe("");
  });

  it("se todas falharem, o erro traz cada tentativa com código e motivo", async () => {
    const mid = await serve((_q, _b, r) => r.end(`data: ${JSON.stringify({ error: { code: 429, message: "rate" }, choices: [] })}\n\n`));
    const key = await serve(status(401, { error: { message: "chave inválida" } }));
    const e = (await run([cloud(mid, "a"), cloud(key, "b"), local(DEAD)]).p.catch((x) => x)) as AnswerError;
    expect(e).toBeInstanceOf(AnswerError);
    expect(e.events).toMatchObject([
      { name: "a", status: 429, detail: "HTTP 429: rate", to: "b" }, // erro dentro de um stream HTTP 200
      { name: "b", status: 401, detail: "HTTP 401: chave inválida", to: "Local" },
      { name: "Local", kind: "rede", to: null },
    ]);
  });

  it.each([402, 429, 500, 503])("HTTP %i sozinho na fila: só o 503 é repetido, uma única vez", async (code) => {
    let calls = 0;
    const url = await serve((q, b, r) => (calls++, status(code, {})(q, b, r)));
    const { p, progress } = run([cloud(url, "a")]);
    const e = (await p.catch((x) => x)) as AnswerError;
    expect(e.events).toHaveLength(1);
    expect(calls).toBe(code === 503 ? 2 : 1);
    expect(progress.filter((x) => x.retryInMs)).toHaveLength(code === 503 ? 1 : 0);
  });

  it("IA desligada ou incompleta não é chamada", async () => {
    const seen: any[] = [];
    const url = await serve(openaiOk("ok", seen));
    const r = await run([cloud(url, "a", { enabled: false }), createAi("gemini"), cloud(url, "c")]).p;
    expect(r.ai.name).toBe("c");
    expect(seen).toHaveLength(1);
  });

  it("com Auto-Fallback desligado para na primeira falha e avisa que havia alternativa", async () => {
    const e = (await run([local(DEAD), cloud(await serve(openaiOk("ok")), "b")], { autoFallback: false }).p.catch((x) => x)) as AnswerError;
    expect(e.fallbackDisabled).toBe(true);
    expect(e.events).toMatchObject([{ to: null }]);
  });

  it("cancelar não aciona o fallback", async () => {
    const hang = await serve(() => undefined);
    const ctl = new AbortController();
    const failures: unknown[] = [];
    const { p } = run([cloud(hang, "a"), cloud(await serve(openaiOk("ok")), "b")], { signal: ctl.signal, onFailure: () => failures.push(1) });
    setTimeout(() => ctl.abort(), 50);
    await expect(p).rejects.toBeTruthy();
    expect(failures).toEqual([]);
  });

  it("sem IA ativa não inventa resposta", async () => {
    await expect(run([]).p).rejects.toThrow("Nenhuma IA ativa");
  });
});

describe("limites por IA", () => {
  const chat = (ai: AiConfig) => chatWith(ai, { system: "", messages: [{ role: "user", content: "x" }], signal: new AbortController().signal, onText: () => {} });

  it("max_tokens: omitido no automático, e o valor do usuário no manual", async () => {
    const seen: any[] = [];
    const url = await serve(openaiOk("ok", seen));
    for (const maxTokens of [null, 1024, 8192, NaN]) await chat(cloud(url, "a", { maxTokens }));
    expect(seen.map((b) => b.max_tokens)).toEqual([undefined, 1024, 8192, 2048]);
    expect(Object.keys(seen[0])).not.toContain("max_tokens");
  });

  it("envia a chave como Bearer para a Base URL da própria IA", async () => {
    let got: any;
    const url = await serve((q, b, r) => {
      got = { url: q.url, auth: q.headers.authorization, model: b.model };
      openaiOk("ok")(q, b, r);
    });
    await chat(cloud(`${url}/v1`, "a", { apiKey: "SEGREDO" }));
    expect(got).toEqual({ url: "/v1/chat/completions", auth: "Bearer SEGREDO", model: "modelo-a" });
  });

  it("avisa quando a resposta foi cortada e quando o limite acabou antes do texto", async () => {
    const cut = (content: string) => serve((_q, _b, r) => r.end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "length" }] })}\n\n`));
    expect(await chat(cloud(await cut("meia respos"), "a"))).toMatchObject({ text: "meia respos", truncated: true });
    await expect(chat(cloud(await cut(""), "a"))).rejects.toMatchObject({ kind: "limite" });
  });

  it("Testar conexão faz uma chamada real: latência em ms ou código e mensagem", async () => {
    const seen: any[] = [];
    const { ms } = await testAi(cloud(await serve(openaiOk("ok", seen)), "a"));
    expect(ms).toBeGreaterThan(0);
    expect(seen[0]).toMatchObject({ model: "modelo-a", max_tokens: 256 });
    await expect(testAi(cloud(await serve(status(402, { error: { message: "sem saldo" } })), "a"))).rejects.toThrow("HTTP 402: sem saldo");
  });
});

describe("dupla passagem", () => {
  it("planeja, injeta o plano na execução e fica na IA que planejou", async () => {
    const seen: any[] = [];
    const r = await run([local(DEAD), cloud(await serve(openaiOk("1. passo", seen)), "b")], { twoPass: true }).p;
    expect(r.plan).toBe("1. passo");
    expect(r.events).toHaveLength(1); // o nó morto não é tentado de novo na execução
    expect(seen).toHaveLength(2);
    expect(seen[0].messages[0].content).toMatch(/^SISTEMA[\s\S]*PLANEJAMENTO/);
    expect(seen[1].messages[0].content).toMatch(/^SISTEMA[\s\S]*EXECUÇÃO[\s\S]*1\. passo/);
  });
});

describe("Gemini", () => {
  const req = (onText = () => {}): ChatRequest => ({
    model: "gemini-x-flash",
    system: "S",
    messages: [
      { role: "user", content: "a" },
      { role: "assistant", content: "b" },
      { role: "user", content: "c" },
    ],
    signal: new AbortController().signal,
    timeoutMs: 500,
    maxTokens: 2048,
    onText,
  });

  it("envia system, papéis e chave no cabeçalho; ignora trechos de raciocínio", async () => {
    let got: any;
    const url = await serve((q, body, res) => {
      got = { url: q.url, key: q.headers["x-goog-api-key"], body };
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "pensando", thought: true }, { text: "Oi" }] } }] })}\r\n\r\n`);
      res.end(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "!" }] }, finishReason: "STOP" }], usageMetadata: { candidatesTokenCount: 4 } })}\r\n\r\n`);
    });
    const r = await chatGemini("SEGREDO", req(), url);
    expect(r.text).toBe("Oi!");
    expect(r.tokensPerSecond).toBeGreaterThan(0);
    expect(got.body.generationConfig.maxOutputTokens).toBe(2048);
    expect(got.key).toBe("SEGREDO");
    expect(got.url).not.toContain("SEGREDO");
    expect(got.body.systemInstruction.parts[0].text).toBe("S");
    expect(got.body.contents.map((c: any) => c.role)).toEqual(["user", "model", "user"]);
  });

  it("lê o retryDelay do 429 e explica bloqueios", async () => {
    const limited = await serve(status(429, { error: { message: "quota", details: [{ retryDelay: "21s" }] } }));
    await expect(chatGemini("k", req(), limited)).rejects.toMatchObject({ kind: "429", retryAfterMs: 21000 });
    const blocked = await serve((_q, _b, r) => r.end(`data: ${JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } })}\n\n`));
    await expect(chatGemini("k", req(), blocked)).rejects.toThrow("SAFETY");
  });

  it("lista modelos de conversa e de imagem, e sugere o modelo estável, ou o Flash mais novo", async () => {
    const m = (name: string, g = "generateContent") => ({ name: `models/${name}`, supportedGenerationMethods: [g] });
    const url = await serve(status(200, { models: [m("gemini-9-flash"), m("gemini-10.5-flash"), m("gemini-10.5-flash-image"), m("gemini-embedding", "embedContent"), m("gemma-3")] }));
    const { models } = await listGeminiModels("k", url);
    expect(models).toEqual(["gemini-9-flash", "gemini-10.5-flash", "gemini-10.5-flash-image"]);
    expect(suggestGeminiModel(models)).toBe("gemini-10.5-flash");
    expect(suggestGeminiModel([...models, GEMINI_DEFAULT])).toBe(GEMINI_DEFAULT);
  });
});

describe("regras auxiliares", () => {
  it("simulação de falha só existe com debug=1", () => {
    expect(forcedFailure("?falha=429")).toBeNull();
    expect(forcedFailure("?debug=1")).toBeNull();
    expect(forcedFailure("?debug=1&falha=429")).toMatchObject({ kind: "429", simulated: true });
    expect(forcedFailure("?debug=1&falha=erro")?.kind).toBe("5xx");
    expect(forcedFailure("?debug=1&falha=timeout")?.kind).toBe("timeout");
  });

  it("falha simulada passa à próxima IA real", async () => {
    const url = await serve(openaiOk("real"));
    const r = await run([cloud(url, "a"), cloud(url, "b")], { forced: forcedFailure("?debug=1&falha=429") }).p;
    expect(r).toMatchObject({ text: "real", ai: { name: "b" }, events: [{ simulated: true, to: "b" }] });
  });

  it("normaliza endereços e sugere nomes", () => {
    expect(normalizeOllamaUrl("192.168.0.10")).toBe("http://192.168.0.10:11434");
    expect(normalizeOllamaUrl(" http://pc:11434/api/ ")).toBe("http://pc:11434");
    expect(normalizeProvider(createProvider("openai", { name: " ", baseUrl: "api.groq.com/openai/v1/chat/completions" }))).toMatchObject({ name: "Groq", baseUrl: "https://api.groq.com/openai/v1" });
    expect(createAi("ollama", { model: "llama3.1:8b" }).name).toBe("Llama 3.1 (Local)");
  });

  it("o contexto exclui trocas que falharam", () => {
    const m = (id: string, role: Msg["role"], status?: Msg["status"]): Msg => ({ id, role, text: id, status });
    const ms = [m("u1", "user"), m("a1", "ai", "done"), m("u2", "user"), m("a2", "ai", "error"), m("u3", "user"), m("a3", "ai", "pending")];
    expect(buildContext(ms, "a3").map((x) => x.content)).toEqual(["u1", "a1", "u3"]);
  });
});
