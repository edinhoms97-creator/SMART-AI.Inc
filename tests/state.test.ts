import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAi } from "../src/ai/catalog";
import { buildQueue } from "../src/ai/engine";
import { GEMINI_DEFAULT } from "../src/ai/gemini";
import { ChatStore } from "../src/state/chatStore";
import { defaultSettings, duplicateAi, loadSettings, moveAi, removeAi, saveSettings, SETTINGS_KEY, toggleAi, upsertAi } from "../src/state/settings";

const disk = new Map<string, string>();
beforeEach(() => {
  disk.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => void disk.set(k, String(v)),
    removeItem: (k: string) => void disk.delete(k),
  });
});

describe("fila de IAs", () => {
  const names = (l: { name: string }[]) => l.map((a) => a.name);

  it("sugestão inicial: Gemini, OpenRouter e Ollama desligado; dupla passagem desligada", () => {
    const s = loadSettings();
    expect(s.ais).toMatchObject([
      { adapter: "gemini", name: "Gemini", model: GEMINI_DEFAULT, enabled: true, maxTokens: 2048, timeoutS: 45 },
      { adapter: "openai", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", enabled: true, maxTokens: 2048 },
      { adapter: "ollama", baseUrl: "http://127.0.0.1:11434", enabled: false },
    ]);
    expect(JSON.stringify(s)).not.toContain("arena");
    expect(s.twoPass).toBe(false);
    expect(buildQueue(s.ais, s)).toEqual([]); // sem chave, nada é chamado
  });

  it("adiciona, reordena, liga/desliga, duplica, exclui e persiste no localStorage", () => {
    let ais = defaultSettings().ais.slice(0, 0);
    for (const n of ["A", "B", "C", "D"]) ais = upsertAi(ais, createAi("openai", { name: n, baseUrl: "https://exemplo.com/v1", model: n, billing: "free", maxTokens: 1024, timeoutS: 30 }));
    ais = moveAi(ais, ais[3].id, -1); // A B D C
    ais = moveAi(ais, ais[0].id, 1); // B A D C
    expect(moveAi(ais, ais[0].id, -1)).toBe(ais); // a primeira não sobe
    ais = toggleAi(ais, ais[1].id, false); // A desligada
    saveSettings({ ...defaultSettings(), ais });

    let back = loadSettings().ais;
    expect(back).toEqual(ais);
    expect(names(back)).toEqual(["B", "A", "D", "C"]);
    expect(names(buildQueue(back, { freeOnly: false }))).toEqual(["B", "D", "C"]);

    back = duplicateAi(back, back[2].id);
    expect(back[3]).toMatchObject({ name: "D (cópia)", model: "D", enabled: false });
    expect(new Set(back.map((a) => a.id)).size).toBe(5);
    back = removeAi(back, back[0].id);
    back = upsertAi(back, { ...back[0], name: "A2", enabled: true });
    saveSettings({ ...loadSettings(), ais: back });
    expect(names(loadSettings().ais)).toEqual(["A2", "D", "D (cópia)", "C"]);
  });

  it("fila esvaziada pelo usuário continua vazia", () => {
    saveSettings({ ...defaultSettings(), ais: [] });
    expect(loadSettings().ais).toEqual([]);
  });

  it("corrige max_tokens inseguro que esteja salvo", () => {
    saveSettings({ ...defaultSettings(), ais: [createAi("openai", { maxTokens: 65536 })] });
    expect(loadSettings().ais[0].maxTokens).toBe(8192);
  });

  it("migra a configuração do APK anterior sem perder chaves", () => {
    disk.set(
      SETTINGS_KEY,
      JSON.stringify({
        onboarded: true,
        autoFallback: true,
        timeoutS: 15,
        order: ["ollama", "gemini", "openai"],
        twoPass: true,
        gemini: { apiKey: "G", models: ["gemini-flash-latest"] },
        openai: { baseUrl: "https://openrouter.ai/api/v1", apiKey: "O", models: ["google/gemma-4-26b-a4b-it:free", "x/y"] },
        ollama: { baseUrl: "http://pc:11434", nodes: [{ tag: "llama3.1:8b", enabled: true }] },
      })
    );
    const s = loadSettings();
    expect(s).toMatchObject({ onboarded: true, twoPass: false });
    expect(s.ais).toMatchObject([
      { name: "Gemini", apiKey: "G", model: GEMINI_DEFAULT, timeoutS: 45 },
      { name: "OpenRouter", apiKey: "O", model: "google/gemma-4-26b-a4b-it:free", maxTokens: 2048 },
      { name: "OpenRouter 2", apiKey: "O", model: "x/y" },
      { name: "Llama 3.1 (Local)", baseUrl: "http://pc:11434", enabled: true },
    ]);
  });
});

describe("conversas", () => {
  const ai = createAi("openai", { name: "Teste", model: "m" });
  const make = () =>
    new ChatStore(() => ({
      settings: defaultSettings(),
      ask: async (messages) => ({ text: `eco: ${messages.at(-1)!.content}`, firstTokenMs: 1, totalMs: 2, ai, events: [] }),
    }));
  const settled = () => new Promise((r) => setTimeout(r, 0));

  it("cria, lista, alterna e reabre após reiniciar", async () => {
    const store = make();
    store.send("primeira pergunta");
    await settled();
    const first = store.getSnapshot().activeId;
    store.create();
    expect(store.getSnapshot().messages).toEqual([]);
    store.send("segunda pergunta");
    await settled();
    expect(store.getSnapshot().conversations.map((c) => c.title)).toEqual(["segunda pergunta", "primeira pergunta"]);
    store.open(first);
    expect(store.getSnapshot().messages[1]).toMatchObject({ text: "eco: primeira pergunta", status: "done", ai: "Teste", model: "m" });

    const again = make().getSnapshot();
    expect(again.activeId).toBe(first);
    expect(again.messages.map((m) => m.text)).toEqual(["primeira pergunta", "eco: primeira pergunta"]);
  });

  it("a resposta chega à conversa certa depois de trocar", async () => {
    const store = make();
    store.send("a");
    const a = store.getSnapshot().activeId;
    store.create();
    await settled();
    expect(store.getSnapshot().messages).toEqual([]);
    store.open(a);
    expect(store.getSnapshot().messages[1].text).toBe("eco: a");
  });

  it("projetos agrupam conversas; excluir o projeto as mantém", async () => {
    const store = make();
    store.addProject("Trabalho");
    const { id } = store.getSnapshot().projects[0];
    store.create(id);
    store.send("no projeto");
    await settled();
    expect(store.getSnapshot().conversations[0].projectId).toBe(id);
    store.removeProject(id);
    expect(make().getSnapshot()).toMatchObject({ projects: [], conversations: [{ title: "no projeto", projectId: null }] });
  });

  it("exclui uma e apaga todas, sem deixar mensagens no armazenamento", async () => {
    const store = make();
    for (const t of ["x", "y"]) {
      store.create();
      store.send(t);
      await settled();
    }
    store.remove(store.getSnapshot().activeId);
    expect(store.getSnapshot()).toMatchObject({ messages: [], conversations: [{ title: "x" }] });
    store.clear();
    expect(store.getSnapshot().conversations).toEqual([]);
    expect([...disk.keys()]).toEqual(["assistente-ia/conversas"]);
  });

  it("traz a conversa única do APK anterior", () => {
    disk.set("assistente-ia/chat", JSON.stringify([{ id: "1", role: "user", text: "antiga" }, { id: "2", role: "ai", text: "resposta", status: "done" }]));
    expect(make().getSnapshot()).toMatchObject({ conversations: [{ title: "antiga" }], messages: [{ text: "antiga" }, { text: "resposta" }] });
    expect(disk.has("assistente-ia/chat")).toBe(false);
    expect(make().getSnapshot().conversations).toHaveLength(1);
  });
});
