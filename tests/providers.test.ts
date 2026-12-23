import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { forcedFailure } from "../src/ai/debug";
import { answer, AnswerError, buildTargets, prettyModel, rotate, type Progress } from "../src/ai/engine";
import { chatGemini, listGeminiModels, suggestGeminiModel } from "../src/ai/gemini";
import { normalizeOllamaUrl } from "../src/ai/ollama";
import { ProviderError, type ChatRequest } from "../src/ai/types";
import { buildContext, type Msg } from "../src/state/useChat";
import { DEFAULT_SETTINGS, type Settings } from "../src/state/settings";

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

const settings = (p: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, timeoutS: 0.4, ...p });
const two = (ollama: string, openai: string, extra: Partial<Settings> = {}) =>
  settings({
    ollama: { baseUrl: ollama, nodes: [{ tag: "llama3.1:8b", enabled: true }] },
    openai: { baseUrl: openai, apiKey: "k", models: ["reserva"] },
    ...extra,
  });
const run = (s: Settings, extra: Partial<Parameters<typeof answer>[0]> = {}) => {
  const progress: Progress[] = [];
  const p = answer({
    settings: s,
    targets: buildTargets(s),
    system: "SISTEMA",
    messages: [{ role: "user", content: "oi" }],
    signal: new AbortController().signal,
    onProgress: (x) => progress.push(x),
    ...extra,
  });
  return { p, progress };
};

describe("fila e fallback", () => {
  it("responde com o nó local e mede tokens/s a partir dos dados do Ollama", async () => {
    const seen: any[] = [];
    const url = await serve(ollamaOk(["Olá, ", "mundo"], seen));
    const { p, progress } = run(two(url, "http://127.0.0.1:1"));
    const r = await p;
    expect(r.text).toBe("Olá, mundo");
    expect(r.target.model).toBe("llama3.1:8b");
    expect(r.tokensPerSecond).toBe(20);
    expect(r.events).toEqual([]);
    expect(seen[0].messages[0]).toEqual({ role: "system", content: "SISTEMA" });
    expect(progress.map((x) => x.text)).toContain("Olá, ");
  });

  it.each([
    ["429", status(429, { error: "limite" }, { "Retry-After": "7" }), "429"],
    ["500", status(500, { error: "sem memória" }), "5xx"],
    ["503", status(503, {}), "5xx"],
  ])("HTTP %s passa ao próximo e registra o motivo", async (_n, handler, kind) => {
    const bad = await serve((q, b, r) => (q.url === "/api/version" ? r.end("{}") : (handler as Handler)(q, b, r)));
    const good = await serve(openaiOk("resposta reserva"));
    const failures: ProviderError[] = [];
    const r = await run(two(bad, good), { onFailure: (_t, e) => failures.push(e) }).p;
    expect(r.text).toBe("resposta reserva");
    expect(r.target.model).toBe("reserva");
    expect(r.events).toMatchObject([{ from: "llama3.1:8b", to: "reserva", kind, simulated: false }]);
    if (kind === "429") expect(failures[0].retryAfterMs).toBe(7000);
  });

  it("timeout sem resposta passa ao próximo", async () => {
    const hang = await serve((q, _b, r) => void (q.url === "/api/version" && r.end("{}")));
    const good = await serve(openaiOk("ok"));
    const r = await run(two(hang, good)).p;
    expect(r.events).toMatchObject([{ kind: "timeout", to: "reserva" }]);
  });

  it("nó fora do ar passa ao próximo", async () => {
    const r = await run(two("http://127.0.0.1:1", await serve(openaiOk("ok")))).p;
    expect(r.events[0].kind).toBe("rede");
  });

  it("queda no meio do stream descarta o parcial e recomeça no próximo", async () => {
    const broken = await serve((q, _b, r) => {
      if (q.url === "/api/version") return r.end("{}");
      r.write(JSON.stringify({ message: { content: "pela met" } }) + "\n");
      setTimeout(() => r.destroy(), 30);
    });
    const { p, progress } = run(two(broken, await serve(openaiOk("inteira"))));
    expect((await p).text).toBe("inteira");
    expect(progress.find((x) => x.after)?.text).toBe("");
  });

  it("erro 429 dentro do stream HTTP 200 (OpenRouter) também aciona a fila", async () => {
    const mid = await serve((_q, _b, r) => r.end(`data: ${JSON.stringify({ error: { code: 429, message: "rate" }, choices: [] })}\n\n`));
    const s = settings({ openai: { baseUrl: mid, apiKey: "k", models: ["a", "b"] } });
    await expect(run(s).p).rejects.toMatchObject({ events: [{ kind: "429", to: "b" }, { kind: "429", to: null }] });
  });

  it("chave inválida não é mascarada pelo fallback", async () => {
    const bad = await serve(status(401, { error: { message: "chave inválida" } }));
    const s = settings({ openai: { baseUrl: bad, apiKey: "x", models: ["a", "b"] } });
    await expect(run(s).p).rejects.toThrow("HTTP 401: chave inválida");
  });

  it("com Auto-Fallback desligado para na primeira falha e avisa que havia alternativa", async () => {
    const s = two("http://127.0.0.1:1", await serve(openaiOk("ok")), { autoFallback: false });
    const e = (await run(s).p.catch((x) => x)) as AnswerError;
    expect(e).toBeInstanceOf(AnswerError);
    expect(e.fallbackDisabled).toBe(true);
    expect(e.events[0].to).toBeNull();
  });

  it("cancelar não aciona o fallback", async () => {
    const hang = await serve((q, _b, r) => void (q.url === "/api/version" && r.end("{}")));
    const ctl = new AbortController();
    const failures: unknown[] = [];
    const { p } = run(two(hang, await serve(openaiOk("ok"))), { signal: ctl.signal, onFailure: () => failures.push(1) });
    setTimeout(() => ctl.abort(), 50);
    await expect(p).rejects.toBeTruthy();
    expect(failures).toEqual([]);
  });

  it("sem provedor configurado não inventa resposta", async () => {
    await expect(run(DEFAULT_SETTINGS).p).rejects.toThrow("Nenhum provedor configurado");
  });
});

describe("dupla passagem", () => {
  it("planeja, injeta o plano na execução e fica no modelo que planejou", async () => {
    const seen: any[] = [];
    const good = await serve(openaiOk("1. passo", seen));
    const r = await run(two("http://127.0.0.1:1", good, { twoPass: true })).p;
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

  it("lista só modelos de conversa e sugere o Flash mais novo", async () => {
    const m = (name: string, g = "generateContent") => ({ name: `models/${name}`, supportedGenerationMethods: [g] });
    const url = await serve(status(200, { models: [m("gemini-9-flash"), m("gemini-10.5-flash"), m("gemini-10.5-flash-image"), m("gemini-embedding", "embedContent"), m("gemma-3")] }));
    const { models } = await listGeminiModels("k", url);
    expect(models).toEqual(["gemini-9-flash", "gemini-10.5-flash"]);
    expect(suggestGeminiModel(models)).toBe("gemini-10.5-flash");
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
    const s = settings({ openai: { baseUrl: url, apiKey: "k", models: ["a", "b"] } });
    const r = await run(s, { forced: forcedFailure("?debug=1&falha=429") }).p;
    expect(r).toMatchObject({ text: "real", target: { model: "b" }, events: [{ simulated: true, to: "b" }] });
  });

  it("ordena a fila e põe quem está em descanso no fim", () => {
    const s = two("http://x", "http://y", { order: ["openai", "ollama", "gemini"] });
    const t = buildTargets(s);
    expect(t.map((x) => x.key)).toEqual(["openai/reserva", "ollama/llama3.1:8b"]);
    expect(rotate(t, { "openai/reserva": 100 }, 50)[0].provider).toBe("ollama");
    expect(rotate(t, { "openai/reserva": 100 }, 150)[0].provider).toBe("openai");
  });

  it("normaliza endereços do Ollama e nomes de modelo", () => {
    expect(normalizeOllamaUrl("192.168.0.10")).toBe("http://192.168.0.10:11434");
    expect(normalizeOllamaUrl(" http://pc:11434/api/ ")).toBe("http://pc:11434");
    expect(normalizeOllamaUrl("https://ia.exemplo.com")).toBe("https://ia.exemplo.com");
    expect(["llama3.1:8b", "mistral:7b", "qwen3:latest", "gemini-2.5-flash", "org/m:free"].map(prettyModel)).toEqual(["Llama 3.1", "Mistral 7B", "Qwen 3", "Gemini 2.5 Flash", "org/m:free"]);
  });

  it("o contexto exclui trocas que falharam", () => {
    const m = (id: string, role: Msg["role"], status?: Msg["status"]): Msg => ({ id, role, text: id, status });
    const ms = [m("u1", "user"), m("a1", "ai", "done"), m("u2", "user"), m("a2", "ai", "error"), m("u3", "user"), m("a3", "ai", "pending")];
    expect(buildContext(ms, "a3").map((x) => x.content)).toEqual(["u1", "a1", "u3"]);
  });
});
