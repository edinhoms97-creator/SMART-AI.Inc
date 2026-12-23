import { describe, expect, it } from "vitest";
import { createAi } from "../src/ai/catalog";
import { answer } from "../src/ai/engine";
import { listOllamaModels, ollamaMemory } from "../src/ai/ollama";
import { listOpenAiModels } from "../src/ai/openai";
import type { AiConfig } from "../src/ai/types";

/** Contra um Ollama de verdade: OLLAMA_URL=http://127.0.0.1:11434 OLLAMA_MODEL=smollm2:135m npm test */
const url = process.env.OLLAMA_URL;
const model = process.env.OLLAMA_MODEL ?? "smollm2:135m";

const ask = (queue: AiConfig[], { chunks = [] as string[], twoPass = false } = {}) =>
  answer({
    queue,
    autoFallback: true,
    twoPass,
    system: "Answer in one short sentence.",
    messages: [{ role: "user", content: "What is the capital of France?" }],
    signal: new AbortController().signal,
    onProgress: (p) => p.text && chunks.push(p.text),
  });

describe.skipIf(!url)("Ollama real", { timeout: 180_000 }, () => {
  const node = createAi("ollama", { baseUrl: url!, model, timeoutS: 120 });

  it("lista modelos e responde com streaming e métricas", async () => {
    expect((await listOllamaModels(url!)).models).toContain(model);
    const chunks: string[] = [];
    const r = await ask([node], { chunks });
    expect(r.text.length).toBeGreaterThan(3);
    expect(chunks.length).toBeGreaterThan(1);
    expect(r.tokensPerSecond).toBeGreaterThan(0);
    expect((await ollamaMemory(url!)).totalGb).toBeGreaterThan(0);
  });

  it("API compatível com OpenAI assume quando o nó local está fora", async () => {
    const baseUrl = `${url}/v1`;
    expect((await listOpenAiModels(baseUrl, "")).models).toContain(model);
    const r = await ask([{ ...node, baseUrl: "http://127.0.0.1:9" }, createAi("openai", { name: "Compatível", baseUrl, model, timeoutS: 120 })]);
    expect(r.ai.adapter).toBe("openai");
    expect(r.events[0]).toMatchObject({ kind: "rede", to: "Compatível" });
    expect(r.text.length).toBeGreaterThan(3);
  });

  it("modelo que falha passa a vez ao próximo do mesmo servidor", async () => {
    const r = await ask([{ ...node, id: "outro", model: "nao-existe:1b" }, node]);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ from: "nao-existe:1b", to: model });
    expect(r.ai.model).toBe(model);
    expect(r.text.length).toBeGreaterThan(3);
  });

  it("dupla passagem gera plano e resposta", async () => {
    const r = await ask([node], { twoPass: true });
    expect(r.plan!.length).toBeGreaterThan(3);
    expect(r.text.length).toBeGreaterThan(3);
  });
});
