import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAi, createProvider, flattenProviders } from "../src/ai/catalog";
import { GEMINI_DEFAULT } from "../src/ai/gemini";
import { buildQueue, slotFor } from "../src/ai/slots";
import { tierOf } from "../src/ai/tier";
import { AnswerError, type Progress } from "../src/ai/engine";
import type { FailureEvent, Provider } from "../src/ai/types";
import { ChatStore } from "../src/state/chatStore";
import { defaultSettings, duplicateProvider, loadSettings, maxTokensOf, move, patchItem, patchModel, remove, saveSettings, SETTINGS_KEY, type Settings, upsert } from "../src/state/settings";

const disk = new Map<string, string>();
beforeEach(() => {
  disk.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => void disk.set(k, String(v)),
    removeItem: (k: string) => void disk.delete(k),
  });
});

describe("chaves e modelos", () => {
  const names = (l: { name: string }[]) => l.map((a) => a.name);
  const flat = (s: Settings) => flattenProviders(s.providers, maxTokensOf(s));

  it("sugestão inicial: Gemini, OpenRouter e Ollama desligado; tokens no automático", () => {
    const s = loadSettings();
    expect(s.providers).toMatchObject([
      { adapter: "gemini", name: "Gemini", enabled: true, timeoutS: 45 },
      { adapter: "openai", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", enabled: true, models: [{ model: "openrouter/free" }] },
      { adapter: "ollama", baseUrl: "http://127.0.0.1:11434", enabled: false, timeoutS: 120, models: [] },
    ]);
    expect(s.providers[0].models[0].model).toBe(GEMINI_DEFAULT);
    expect(s.providers[0].models.length).toBeGreaterThan(1); // já rotaciona dentro da chave
    expect(JSON.stringify(s)).not.toContain("arena");
    expect(s).toMatchObject({ twoPass: false, tokens: "auto", slot: "chat" });
    expect(flat(s).every((a) => a.maxTokens === null && tierOf(a) === "free")).toBe(true);
    expect(buildQueue(flat(s), s)).toEqual([]); // sem chave, nada é chamado
  });

  it("chaves e modelos: adiciona, reordena, liga/desliga, duplica, exclui e persiste", () => {
    let l: Provider[] = [];
    for (const n of ["A", "B", "C"]) l = upsert(l, createProvider("openai", { name: n, baseUrl: "https://exemplo.com/v1", billing: "free", models: [`${n}1`, `${n}2`] }));
    l = move(l, 2, -1); // A C B
    expect(move(l, 0, -1)).toBe(l); // a primeira não sobe
    l = patchItem(l, l[1].id, { enabled: false }); // C desligada
    l = l.map((p) => (p.name === "A" ? { ...p, models: move(p.models, 0, 1) } : p)); // A2 A1
    l = patchModel(l, l[2].models[0].id, { enabled: false }); // B1 desligado
    saveSettings({ ...defaultSettings(), providers: l });

    const s = loadSettings();
    expect(s.providers).toEqual(l);
    expect(names(s.providers)).toEqual(["A", "C", "B"]);
    expect(buildQueue(flat(s), { freeOnly: false }).map((a) => a.model)).toEqual(["A2", "A1", "B2"]);

    const back = duplicateProvider(s.providers, s.providers[0].id);
    expect(back[1]).toMatchObject({ name: "A (cópia)", enabled: false });
    expect(new Set(back.flatMap((p) => [p.id, ...p.models.map((m) => m.id)])).size).toBe(4 + 8);
    expect(names(remove(back, back[0].id))).toEqual(["A (cópia)", "C", "B"]);
  });

  it("fila esvaziada pelo usuário continua vazia; limite manual fica na faixa aceita", () => {
    saveSettings({ ...defaultSettings(), providers: [], tokens: "manual", tokensLimit: 999999 });
    expect(loadSettings()).toMatchObject({ providers: [], tokensLimit: 65536 });
    expect(maxTokensOf(loadSettings())).toBe(65536);
  });

  const v2 = (name: string, adapter: string, baseUrl: string, apiKey: string, model: string, extra = {}) => ({ id: name, name, adapter, baseUrl, apiKey, model, maxTokens: 2048, timeoutS: 45, enabled: true, allowPaid: false, image: false, ...extra });
  const GEM = "https://generativelanguage.googleapis.com/v1beta";
  const GROQ = "https://api.groq.com/openai/v1";

  it("migra a versão 1.4: IAs da mesma chave viram modelos dela, com permissões e estado", () => {
    disk.set(
      SETTINGS_KEY,
      JSON.stringify({
        version: 2,
        onboarded: true,
        freeOnly: true,
        ais: [
          v2("Gemini", "gemini", GEM, "G", "gemini-3.5-flash-lite", { maxTokens: 4096 }),
          v2("Gemini reserva", "gemini", GEM, "G", "gemini-3.8-flash", { enabled: false }),
          v2("Gemini imagem", "gemini", GEM, "G", "gemini-3.1-flash-image", { image: true, allowPaid: true }),
          v2("Outra conta", "gemini", GEM, "G2", "gemini-3.5-flash-lite"),
          v2("Local", "ollama", "http://pc:11434", "", "llama3.1:8b", { enabled: false }),
        ],
      })
    );
    const s = loadSettings();
    expect(s).toMatchObject({ version: 3, onboarded: true, freeOnly: true, tokens: "auto", tokensLimit: 4096, slots: { chat: { mode: "auto" } } });
    expect(s).not.toHaveProperty("ais");
    expect(s.providers).toMatchObject([
      {
        name: "Gemini",
        apiKey: "G",
        enabled: true,
        models: [
          { model: "gemini-3.5-flash-lite", enabled: true },
          { model: "gemini-3.8-flash", enabled: false },
          { model: "gemini-3.1-flash-image", allowPaid: true, caps: ["image"] },
        ],
      },
      { name: "Outra conta", apiKey: "G2", models: [{ model: "gemini-3.5-flash-lite" }] },
      { name: "Local", enabled: false, timeoutS: 120, models: [{ model: "llama3.1:8b", enabled: true }] },
    ]);
    // salvar e reabrir não muda nada
    saveSettings(s);
    expect(loadSettings()).toEqual(s);
  });

  it("migração não muda a ordem de uma fila que alternava entre chaves", () => {
    disk.set(SETTINGS_KEY, JSON.stringify({ version: 2, ais: [v2("g1", "openai", GROQ, "Q", "m1"), v2("gem", "gemini", GEM, "G", "gemini-3.8-flash"), v2("g2", "openai", GROQ, "Q", "m2")] }));
    const s = loadSettings();
    expect(s.providers).toHaveLength(2);
    expect(buildQueue(flat(s), { freeOnly: false, choice: s.slots.chat }).map((a) => a.model)).toEqual(["m1", "gemini-3.8-flash", "m2"]);
  });

  it("migra a configuração do primeiro APK sem perder chaves", () => {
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
    expect(s.providers).toMatchObject([
      { name: "Gemini", apiKey: "G", timeoutS: 45, models: [{ model: GEMINI_DEFAULT }] },
      { name: "OpenRouter", apiKey: "O", models: [{ model: "google/gemma-4-26b-a4b-it:free" }, { model: "x/y", allowPaid: false }] },
      { name: "Ollama local", baseUrl: "http://pc:11434", enabled: true, timeoutS: 120, models: [{ model: "llama3.1:8b" }] },
    ]);
  });
});

describe("conversas", () => {
  const ai = createAi("openai", { name: "Teste", model: "m" });
  const make = () =>
    new ChatStore(() => ({
      settings: defaultSettings(),
      can: () => true,
      ask: async (messages) => ({ text: `eco: ${messages.at(-1)!.content}`, firstTokenMs: 1, totalMs: 2, ai, option: 1, events: [] }),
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

  it("manda cada pedido ao slot certo e guarda qual atendeu", async () => {
    const asked: string[] = [];
    let slot: Settings["slot"] = "chat";
    const store = new ChatStore(() => ({
      settings: { ...defaultSettings(), slot },
      can: (s) => s === "vision",
      ask: async (_m, _s, _p, o) => (asked.push(o!.slot!), { text: "ok", totalMs: 1, ai, option: 1, events: [] }),
    }));
    const go = async (...a: Parameters<ChatStore["send"]>) => (store.send(...a), settled());
    await go("oi");
    await go("Gere uma imagem de um gato");
    await go("crie um vídeo de um gato");
    slot = "code";
    await go("crie uma imagem de botão");
    expect(asked).toEqual(["chat", "image", "video", "code"]);
    expect(store.getSnapshot().messages.at(-1)).toMatchObject({ slot: "code", ai: "Teste", model: "m" });
    expect(slotFor("chat", "leia", ["image/png"], (s) => s === "vision")).toBe("vision");
    expect(slotFor("chat", "leia", ["image/png"], () => false)).toBe("chat"); // sem modelo de visão, tenta o chat e mostra o motivo
    expect(slotFor("chat", "", ["audio/mp3"], () => true)).toBe("audio");
  });

  it("parar encerra na hora, mesmo que o provedor ignore o cancelamento, e nada reabre o “tentando…”", async () => {
    let late: ((p: Progress) => void) | undefined;
    const failed: FailureEvent = { at: 1, name: "Gemini", from: "g1", option: 1, to: "g2", kind: "5xx", status: 503, detail: "HTTP 503: overloaded", simulated: false };
    const store = new ChatStore(() => ({
      settings: defaultSettings(),
      can: () => true,
      ask: (_m, _s, onProgress) => ((late = onProgress), onProgress({ phase: "responder", ai, option: 2, text: "", after: failed }), new Promise<never>(() => undefined)),
    }));
    store.send("oi");
    await settled();
    expect(store.getSnapshot()).toMatchObject({ busy: true });
    expect(store.getSnapshot().messages[1]).toMatchObject({ status: "pending", model: "m", option: 2 });
    store.stop();
    await settled();
    const check = () => {
      expect(store.getSnapshot().busy).toBe(false);
      expect(store.getSnapshot().messages[1]).toMatchObject({ status: "error", text: "Geração interrompida.", after: undefined, retryInMs: undefined, model: undefined, events: [failed] });
    };
    check();
    late!({ phase: "responder", ai, option: 3, text: "atrasado" });
    check();
  });

  it("fila esgotada: encerra a geração, com o resumo das falhas, e aceita outra mensagem", async () => {
    const events: FailureEvent[] = [{ at: 1, name: "A", from: "m", option: 1, to: null, kind: "429", status: 429, detail: "HTTP 429: cota", simulated: false }];
    let signal: AbortSignal | undefined;
    const store = new ChatStore(() => ({
      settings: defaultSettings(),
      can: () => true,
      ask: async (_m, s) => {
        signal = s;
        throw new AnswerError("HTTP 429: cota", events, false);
      },
    }));
    store.send("oi");
    await settled();
    expect(store.getSnapshot()).toMatchObject({ busy: false, messages: [{ text: "oi" }, { status: "error", events }] });
    expect(signal!.aborted).toBe(true);
    expect(store.send("de novo")).toBe(true);
  });

  it("cada mensagem guarda só a própria resposta: falhas ficam à parte e não passam para a seguinte", async () => {
    const quota = "HTTP 429: You exceeded your current quota. https://ai.google.dev/gemini-api/docs/rate-limits";
    const failed: FailureEvent = { at: 1, name: "Gemini", from: "g1", option: 1, to: "m", kind: "429", status: 429, detail: quota, simulated: false };
    const sent: string[] = [];
    let turn = 0;
    const store = new ChatStore(() => ({
      settings: defaultSettings(),
      can: () => true,
      ask: async (messages, _s, onProgress) => {
        sent.push(JSON.stringify(messages));
        turn++;
        if (turn === 3) throw new AnswerError(quota, [{ ...failed, to: null }], false);
        if (turn === 1) onProgress({ phase: "responder", ai, option: 2, text: "", after: failed });
        return { text: `Resposta ${turn}.`, totalMs: 1, ai, option: 2, events: turn === 1 ? [failed] : [] };
      },
    }));
    for (const q of ["a", "b", "c", "d"]) {
      store.send(q);
      await settled();
    }
    const [first, second, third, fourth] = store.getSnapshot().messages.filter((m) => m.role === "ai");
    expect(first).toMatchObject({ status: "done", text: "Resposta 1.", events: [failed], after: undefined });
    expect(third).toMatchObject({ status: "error", text: "O limite de uso das IAs disponíveis foi atingido. Tente de novo mais tarde.", events: [{ detail: quota }] });
    for (const [m, text] of [[second, "Resposta 2."], [fourth, "Resposta 4."]] as const) {
      expect(m).toMatchObject({ status: "done", text });
      expect(JSON.stringify(m)).not.toMatch(/429|quota|Gemini/);
    }
    expect(sent.join()).not.toMatch(/429|quota|limite de uso/); // nem o histórico enviado à IA
  });

  it("conversas antigas: o erro cru sai do texto e vai para os detalhes, sem mexer nas respostas", () => {
    const failed = { at: 1, name: "A", from: "m", to: null, kind: "5xx", status: 503, detail: "HTTP 503: overloaded", simulated: false };
    const ai = (id: string, p: object) => ({ id, role: "ai", status: "done", text: "", ...p });
    const old = [
      { id: "0", role: "user", text: "oi" },
      ai("1", { status: "error", text: "HTTP 503: overloaded", events: [failed] }),
      ai("2", { status: "error", text: "HTTP 400: bad request" }),
      ai("3", { status: "error", text: "Nenhuma IA ativa na fila." }),
      ai("4", { text: "HTTP 429 significa excesso de pedidos." }),
      ai("5", { text: "fala", note: "A voz não foi gerada: HTTP 500: x" }),
    ];
    disk.set("assistente-ia/chat", JSON.stringify(old));
    const generic = "Nenhuma IA conseguiu responder agora. Tente de novo em instantes.";
    const expected = [
      { text: "oi" },
      { text: generic, events: [failed] },
      { text: generic, detail: "HTTP 400: bad request" },
      { text: "Nenhuma IA ativa na fila." },
      { text: "HTTP 429 significa excesso de pedidos." },
      { text: "fala", note: "A voz não foi gerada.", detail: "Voz: HTTP 500: x" },
    ];
    expect(make().getSnapshot().messages).toMatchObject(expected);
    expect(make().getSnapshot().messages).toMatchObject(expected); // relido do disco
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
