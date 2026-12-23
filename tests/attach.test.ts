import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chatWith, createAi } from "../src/ai/catalog";
import type { AdapterId, ChatMessage } from "../src/ai/types";
import { readZip } from "../src/attach/office";
import { readFile, TEXT_MAX } from "../src/attach/read";
import { decodeText, rtfText } from "../src/attach/text";
import { buildContext, type Msg } from "../src/state/chatStore";

const fixture = (name: string) => new Uint8Array(fs.readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const file = (data: BlobPart, name: string, type = "") => new File([data], name, { type });

describe("leitura de anexos", () => {
  it("Word, com tabela e acentos", () => {
    const { kind, text } = readZip(fixture("relatorio.docx"), TEXT_MAX);
    expect(kind).toContain("Word");
    expect(text).toBe("Relatório anual\nAção & reação: R$ 10 < R$ 20.\nMês | Valor\nMarço | 30");
  });

  it("Excel, com abas, datas e fórmulas", () => {
    expect(readZip(fixture("vendas.xlsx"), TEXT_MAX).text).toBe('=== Vendas ===\nProduto,Preço,Data\n"Café, moído",10.5,2026-12-23\n,=SUM(B2:B2),VERDADEIRO\n\n=== Metas ===\nAção');
  });

  it("PowerPoint e ZIP", () => {
    expect(readZip(fixture("aula.pptx"), TEXT_MAX).text).toBe("--- Slide 1 ---\nOlá, São Paulo\nPonto um\nPonto dois");
    const zip = readZip(fixture("projeto.zip"), TEXT_MAX).text;
    expect(zip).toContain("2 arquivos:");
    expect(zip).toContain('--- src/main.py ---\nprint("olá")');
  });

  it("texto em outras codificações e RTF", () => {
    expect(decodeText(new Uint8Array([0x41, 0xe7, 0xe3, 0x6f]))).toBe("Ação");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41, 0, 0xe7, 0]))).toBe("Aç");
    expect(decodeText(new Uint8Array([1, 0, 2]))).toBeNull();
    expect(rtfText("{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0 A\\'e7\\'e3o \\b forte\\b0\\par Fim}")).toBe("Ação forte\nFim");
  });

  it("qualquer tipo é aceito; o que não tem leitor vai identificado", async () => {
    expect(await readFile(file("const a = 1;", "a.ts", "video/mp2t"))).toMatchObject({ kind: "texto", content: "const a = 1;", media: [] });
    const audio = await readFile(file(new Uint8Array([79, 103, 103, 83, 0, 2, 0, 1]), "voz.opus"));
    expect([audio.kind, audio.media[0].type]).toEqual(["áudio", "audio/ogg"]);
    const old = await readFile(file(new Uint8Array([0xd0, 0xcf, 0, 0, ...[..."Texto antigo"].flatMap((c) => [c.charCodeAt(0), 0]), 0, 0]), "a.doc", "application/msword"));
    expect(old).toMatchObject({ content: "Texto antigo", kind: "arquivo binário (application/msword)" });
    expect(await readFile(file(new Uint8Array([0, 1, 2, 3]), "a.xyz"))).toMatchObject({ kind: "arquivo binário", content: "" });
    expect((await readFile(file(new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]), "ruim.zip"))).note).toContain("não foi possível abrir");
  });

  it("texto longo é lido até o limite, com aviso; vazio e vídeo grande explicam o motivo", async () => {
    const long = await readFile(file("a".repeat(TEXT_MAX + 5), "a.txt"));
    expect(long.content).toHaveLength(TEXT_MAX);
    expect(long.note).toContain("só o começo");
    await expect(readFile(file("", "a.txt"))).rejects.toThrow("vazio");
    await expect(readFile(file(new Uint8Array(15_000_000), "a.mp4", "video/mp4"))).rejects.toThrow("limite é 14,0 MB");
  });

  it("o contexto leva o texto do anexo e só a mídia mais recente", () => {
    const photo = (id: string): Msg => ({ id, role: "user", text: id, attachment: { name: `${id}.jpg`, content: "", kind: "imagem", media: [{ key: id, type: "image/jpeg" }] } });
    const ctx = buildContext([photo("a"), { id: "b", role: "ai", text: "ok", status: "done" }, photo("c"), { id: "d", role: "ai", text: "", status: "pending" }], "d");
    expect(ctx.map((m) => m.refs?.[0].key)).toEqual([undefined, undefined, "c"]);
    expect(ctx[0].content).toBe('a\n\nArquivo anexado "a.jpg" (imagem).');
    // um arquivo de texto mais novo dispensa a foto antiga, que uma IA só de texto recusaria
    const next: Msg = { id: "e", role: "user", text: "e", attachment: { name: "e.txt", content: "x" } };
    expect(buildContext([photo("a"), { id: "b", role: "ai", text: "ok", status: "done" }, next, { id: "f", role: "ai", text: "", status: "pending" }], "f").some((m) => m.refs)).toBe(false);
  });
});

describe("envio de mídia a cada provedor", () => {
  let server: http.Server;
  let base = "";
  let body: any;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c)).on("end", () => {
        if (req.url!.endsWith("/api/version")) return res.end("{}");
        body = JSON.parse(raw);
        if (req.url!.endsWith("/api/chat")) return res.end('{"message":{"content":"ok"},"done_reason":"stop"}\n');
        res.end(`data: ${JSON.stringify(req.url!.includes("Generate") ? { candidates: [{ content: { parts: [{ text: "ok" }] } }] } : { choices: [{ delta: { content: "ok" } }] })}\n\n`);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  const send = (adapter: AdapterId, type: string) => {
    const messages: ChatMessage[] = [{ role: "user", content: "o que é?", media: [{ type, data: "QUJD" }] }];
    return chatWith({ ...createAi(adapter), baseUrl: base, apiKey: "k", model: "m" }, { system: "", messages, signal: new AbortController().signal, onText: () => undefined });
  };

  it("Gemini recebe inlineData de qualquer tipo", async () => {
    await send("gemini", "video/mp4");
    expect(body.contents[0].parts).toEqual([{ inlineData: { mimeType: "video/mp4", data: "QUJD" } }, { text: "o que é?" }]);
  });

  it("compatível com OpenAI recebe image_url e input_audio, e recusa vídeo com o motivo", async () => {
    await send("openai", "image/jpeg");
    expect(body.messages[0].content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } });
    await send("openai", "audio/mp3");
    expect(body.messages[0].content[1]).toEqual({ type: "input_audio", input_audio: { data: "QUJD", format: "mp3" } });
    await expect(send("openai", "video/mp4")).rejects.toThrow("não recebe vídeo");
  });

  it("Ollama recebe images e recusa áudio", async () => {
    await send("ollama", "image/jpeg");
    expect(body.messages[0]).toEqual({ role: "user", content: "o que é?", images: ["QUJD"] });
    await expect(send("ollama", "audio/ogg")).rejects.toThrow("não recebe áudio");
  });
});
