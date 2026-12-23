import { describe, expect, it } from "vitest";
import { answer, buildTargets } from "../src/ai/engine";
import { listOllamaModels, ollamaMemory } from "../src/ai/ollama";
import { listOpenAiModels } from "../src/ai/openai";
import { DEFAULT_SETTINGS, type Settings } from "../src/state/settings";

/** Contra um Ollama de verdade: OLLAMA_URL=http://127.0.0.1:11434 OLLAMA_MODEL=smollm2:135m npm test */
const url = process.env.OLLAMA_URL;
const model = process.env.OLLAMA_MODEL ?? "smollm2:135m";

const ask = (s: Partial<Settings>, chunks: string[] = []) => {
  const settings: Settings = { ...DEFAULT_SETTINGS, timeoutS: 120, ...s };
  return answer({
    settings,
    targets: buildTargets(settings),
    system: "Answer in one short sentence.",
    messages: [{ role: "user", content: "What is the capital of France?" }],
    signal: new AbortController().signal,
    onProgress: (p) => p.text && chunks.push(p.text),
  });
};

describe.skipIf(!url)("Ollama real", { timeout: 180_000 }, () => {
  const node = { baseUrl: url!, nodes: [{ tag: model, enabled: true }] };

  it("lista modelos e responde com streaming e métricas", async () => {
    expect((await listOllamaModels(url!)).models).toContain(model);
    const chunks: string[] = [];
    const r = await ask({ ollama: node }, chunks);
    expect(r.text.length).toBeGreaterThan(3);
    expect(chunks.length).toBeGreaterThan(1);
    expect(r.tokensPerSecond).toBeGreaterThan(0);
    expect((await ollamaMemory(url!)).totalGb).toBeGreaterThan(0);
  });

  it("API compatível com OpenAI assume quando o nó local está fora", async () => {
    const baseUrl = `${url}/v1`;
    expect((await listOpenAiModels(baseUrl, "")).models).toContain(model);
    const r = await ask({ ollama: { ...node, baseUrl: "http://127.0.0.1:9" }, openai: { baseUrl, apiKey: "", models: [model] } });
    expect(r.target.provider).toBe("openai");
    expect(r.events[0]).toMatchObject({ kind: "rede", to: model });
    expect(r.text.length).toBeGreaterThan(3);
  });

  it("dupla passagem gera plano e resposta", async () => {
    const r = await ask({ ollama: node, twoPass: true });
    expect(r.plan!.length).toBeGreaterThan(3);
    expect(r.text.length).toBeGreaterThan(3);
  });
});
