/**
 * Teste do APK instalado em um emulador/aparelho via adb, usando um Ollama real do computador.
 * Uso: node tests/android.e2e.mjs <app.apk>   (10.0.2.2 = computador, visto do emulador)
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { _android } from "playwright-core";

const PKG = "inc.smartai.assistente";
const HOST = process.env.OLLAMA_FROM_DEVICE ?? "http://10.0.2.2:11434";
const MODEL = process.env.OLLAMA_MODEL ?? "smollm2:135m";
const OUT = "e2e-out";
const LONG = 180_000;

fs.mkdirSync(OUT, { recursive: true });

/** IA compatível com OpenAI no computador, com respostas fixas: o que se testa aqui é o app, não o modelo. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const APP = `import { useState } from "react";
const Cartao = ({ nome }) => <article className="rounded-xl bg-white p-4 shadow">{nome}</article>;
export default function App() {
  const [n, setN] = useState(0);
  return <main className="grid gap-4 bg-slate-100 p-4 md:grid-cols-2"><Cartao nome="Um" /><Cartao nome="Dois" /><button className="rounded-lg bg-emerald-600 p-3 text-white" onClick={() => setN(n + 1)}>Cliques: {n}</button></main>;
}`;
const block = (info, body) => `\`\`\`${info}\n${body}\n\`\`\``;
const DELIVERY = [
  block("copiar", "Olá! Sua encomenda chegou.\nPode retirar até as 18h."),
  block("markdown arquivo=proposta.pdf zip=kit.zip", "# Proposta\n\nOlá, **São Paulo**."),
  block("csv arquivo=vendas.xlsx zip=kit.zip", "Produto,Total\nCafé,10"),
  block("svg arquivo=logo.png zip=kit.zip", '<svg viewBox="0 0 100 50"><rect width="100" height="50" fill="#c00"/></svg>'),
  block("jsx arquivo=notas.jsx zip=kit.zip", "export const nota = 1;"),
].join("\n\n");
const calls = [];
let received; // conteúdo da última mensagem
let sent; // corpo da última chamada
let down = 429; // como o modelo Cota falha; 0 = responde
let allDown = false;
/** 1 s de silêncio. */
const WAV = Buffer.alloc(44 + 16000);
WAV.write("RIFF", 0);
WAV.writeUInt32LE(36 + 16000, 4);
WAV.write("WAVEfmt ", 8);
[[16, 16, 4], [1, 20, 2], [1, 22, 2], [8000, 24, 4], [16000, 28, 4], [2, 32, 2], [16, 34, 2], [16000, 40, 4]].forEach(([v, at, n]) => WAV.writeUIntLE(v, at, n));
WAV.write("data", 36);
const PORT = 4600;
const fake = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c)).on("end", () => {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
    const body = JSON.parse(raw);
    const { model, messages } = body;
    calls.push(model);
    sent = body;
    if (model === "Cota" && down) return res.writeHead(down, cors).end(JSON.stringify({ error: { message: down === 503 ? "The model is overloaded" : "cota do modelo esgotada" } }));
    if (model === "Gratis" && allDown) return res.writeHead(429, cors).end(JSON.stringify({ error: { message: "cota do modelo esgotada" } }));
    res.writeHead(200, cors);
    if (req.url.endsWith("/audio/speech")) return res.end(WAV);
    if (req.url.endsWith("/images/generations")) return res.end(JSON.stringify({ data: [{ b64_json: PNG }] }));
    received = messages.at(-1).content;
    const last = Array.isArray(received) ? received[0].text : received;
    const content = /entregas/.test(last) ? DELIVERY : /tela/.test(last) ? `Pronto:\n\n\`\`\`jsx\n${APP}\n\`\`\`` : "Certo.";
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\n`);
  });
});
fake.listen(PORT, "0.0.0.0");

/** Respostas concluídas. */
const answered = (page) => page.locator('[data-testid="resposta"][data-status="done"]');
/** Abre os Detalhes da última resposta, longe da barra de mensagem, que cobre o fim da tela. */
const openDetails = async (page) => {
  const card = page.getByTestId("resposta").last();
  const button = card.getByRole("button", { name: "Detalhes", exact: true });
  await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  return card.getByRole("region", { name: "Detalhes da resposta" });
};
/** O card fechado não pode mostrar rota, tentativa nem erro. */
const TELEMETRY = /HTTP \d|Fallback|opt-\d|Usando:|tentativa|overloaded|quota/i;

const report = (msg) => {
  console.log(msg);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=E2E Android::${msg}`);
};

const [device] = await _android.devices();
assert(device, "nenhum aparelho no adb");
device.setDefaultTimeout(90_000);
const shot = async (name) => fs.writeFileSync(`${OUT}/${name}.png`, await device.screenshot());

const start = async () => {
  await device.shell(`am start -W -n ${PKG}/.MainActivity`);
  const page = await (await device.webView({ pkg: PKG })).page();
  page.setDefaultTimeout(60_000);
  return page;
};

try {
  execSync(`adb install -r "${process.argv[2]}"`, { stdio: "inherit" });
  // o launcher do emulador trava em máquinas lentas e o aviso cobre o app
  await device.shell("settings put global hide_error_dialogs 1");
  await device.shell("am force-stop com.google.android.apps.nexuslauncher");
  const page = await start();
  await page.getByText("Conecte sua IA para começar").waitFor();
  const env = await page.evaluate(() => ({ url: location.href, ua: navigator.userAgent.match(/Chrome\/(\d+)/)?.[1], w: innerWidth, h: innerHeight }));
  report(`App abriu em ${env.url}, WebView ${env.ua}, ${env.w}x${env.h}`);
  await page.waitForTimeout(1500);
  await shot("1-onboarding");
  let ui = "";
  // logo após abrir, o uiautomator pode responder "null root node" enquanto a janela se estabiliza
  for (let i = 0; i < 10 && !ui.includes(PKG); i++) {
    if (i) await page.waitForTimeout(3000);
    ui = (await device.shell("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml")).toString();
  }
  assert(ui.includes(PKG), `tela do app não encontrada: ${ui.slice(0, 300)}`);
  assert(!ui.includes("id/action_bar\""), "a barra de título nativa cobre o app");

  await page.getByText("Ollama local").first().click();
  await page.getByLabel("Base URL").fill(HOST);
  await page.getByText("Buscar modelos disponíveis").click();
  await page.getByText(/modelos? encontrados?/).waitFor();
  await page.getByLabel("Adicionar modelo (ID)").fill(MODEL);
  await page.getByRole("button", { name: "Adicionar modelo", exact: true }).click();
  await page.getByLabel("Timeout (segundos)").fill("180");
  await page.getByRole("button", { name: "Testar conexão" }).click();
  await page.getByRole("dialog").getByText(/^OK · \d+ ms$/).waitFor({ timeout: LONG });
  report(`Ollama em HTTP pela rede (${HOST}) conectado`);
  await shot("2-ollama");
  await page.getByRole("dialog").getByText("Salvar", { exact: true }).click();
  await page.getByText("Começar", { exact: true }).click();

  // o modelo pequeno pode divagar por minutos: usa o limite manual
  await page.getByLabel("Configurações", { exact: true }).click();
  const tokens = page.getByRole("region", { name: "Tokens de saída" });
  await tokens.getByRole("button", { name: "Manual" }).click();
  await tokens.getByLabel("Limite por resposta (tokens)").fill("64");
  await tokens.getByLabel("Limite por resposta (tokens)").blur();
  await page.waitForTimeout(500);
  await shot("2-tokens");
  await page.getByLabel("Voltar ao chat").click();

  await page.getByLabel("Mensagem", { exact: true }).fill("What is the capital of France?");
  await page.getByLabel("Enviar").click();
  await answered(page).first().waitFor({ timeout: LONG });
  report(`Resposta real no APK: ${JSON.stringify((await page.locator(".md").first().innerText()).slice(0, 160))}`);
  await page.waitForTimeout(800);
  await shot("3-resposta");

  await page.getByLabel("Configurações", { exact: true }).click();
  await page.waitForTimeout(800);
  await shot("4-painel");
  await device.shell("input keyevent 4");
  await page
    .getByLabel("Configurações", { exact: true })
    .waitFor({ timeout: 8000 })
    .catch(async () => {
      const state = await page.evaluate(() => JSON.stringify({ h: history.state, n: history.length, foco: document.activeElement?.tagName, alturaVisivel: visualViewport.height }));
      const win = (await device.shell("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'")).toString();
      const ime = (await device.shell("dumpsys input_method | grep -E 'mInputShown|mImeWindowVis'")).toString();
      assert.fail(`voltar deveria retornar ao chat: ${state}\n${win}\n${ime}`);
    });
  report("Botão voltar retorna do Painel ao Chat");

  await page.getByLabel("Conversas", { exact: true }).click();
  await page.getByRole("dialog").getByText("What is the capital of France?").waitFor();
  await page.waitForTimeout(500);
  await shot("5-conversas");
  await page.getByRole("dialog").getByText("Nova conversa", { exact: true }).click();
  await answered(page).first().waitFor({ state: "detached" });
  report("Menu lateral lista a conversa e abre uma nova");

  // cascata real: porta fechada, modelo inexistente (HTTP 404) e por fim a API compatível
  await page.evaluate(
    ([host, model]) => {
      const key = "assistente-ia/settings";
      const s = JSON.parse(localStorage.getItem(key));
      const local = s.providers.find((p) => p.adapter === "ollama");
      const one = (id, name, model, p) => ({ ...local, id, name, enabled: true, models: [{ ...local.models[0], id: `m${id}`, model }], ...p });
      s.providers = [
        one("1", "Fora do ar", model, { baseUrl: "http://10.0.2.2:9" }),
        one("2", "Sem modelo", "nao-existe", { adapter: "openai", baseUrl: `${host}/v1`, billing: "free" }),
        one("3", "Terceira", model, { adapter: "openai", baseUrl: `${host}/v1`, billing: "free" }),
      ];
      localStorage.setItem(key, JSON.stringify(s));
    },
    [HOST, MODEL]
  );
  await page.reload();
  await page.getByLabel("Conversas", { exact: true }).click();
  await page.getByRole("dialog").getByText("What is the capital of France?").click();
  await answered(page).first().waitFor();
  report("Configuração e conversa persistiram após recarregar");
  await page.getByLabel("Mensagem", { exact: true }).fill("Say hello");
  await page.getByLabel("Enviar").click();
  await answered(page).nth(1).waitFor({ timeout: LONG });
  assert.doesNotMatch(await answered(page).last().innerText(), TELEMETRY);
  const cascade = await openDetails(page);
  await cascade.getByText("Terceira /").waitFor();
  report(`Cascata real, só em Detalhes: ${JSON.stringify(await cascade.getByLabel("Tentativas").innerText())} e a Terceira respondeu`);
  await page.waitForTimeout(800);
  await shot("6-fallback");

  // Free / Pago, preview de interface, cópia e imagem
  await page.evaluate((baseUrl) => {
    const key = "assistente-ia/settings";
    const s = JSON.parse(localStorage.getItem(key));
    const model = (id, caps, p) => ({ id, model: id, enabled: true, allowPaid: false, caps, ...p });
    const one = (name, billing, models) => ({ id: name, name, adapter: "openai", baseUrl, apiKey: "k", timeoutS: 45, enabled: true, billing, models });
    const text = ["chat", "code", "vision"];
    s.providers = [one("Paga", "paid", [model("Cara", text, { allowPaid: true })]), one("Gratuita", "free", [model("Cota", text), model("Gratis", text), model("tts-1", ["audio"])]), one("Pintora", "free", [model("Quadro", ["image"])])];
    s.tokens = "auto";
    s.freeOnly = false;
    localStorage.setItem(key, JSON.stringify(s));
  }, `http://10.0.2.2:${PORT}/v1`);
  await page.reload();
  await page.getByLabel("Configurações", { exact: true }).click();
  await page.getByRole("switch", { name: "Apenas modelos Free" }).click();
  await page.waitForTimeout(500);
  await shot("7-free-only");
  await page.getByLabel("Voltar ao chat").click();
  await page.getByLabel("Conversas", { exact: true }).click();
  await page.getByRole("dialog").getByText("Nova conversa", { exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const ask = async (text) => {
    const before = await answered(page).count();
    // de uma vez, como ao colar: fill() digita linha a linha e leva minutos com 50 mil caracteres
    await page.getByLabel("Mensagem", { exact: true }).evaluate((el, value) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, text);
    await page.getByLabel("Enviar").click();
    await answered(page).nth(before).waitFor();
  };

  /** Avisos somem em até 2 s: a espera começa antes da ação, senão um emulador lento os perde. */
  const seen = (text, action) => Promise.all([page.getByText(text).first().waitFor(), action()]);
  /** Toque de dedo; click() simula um mouse, e o teclado fechando entre apertar e soltar desloca o alvo. */
  const cdp = await page.context().newCDPSession(page);
  const tap = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await locator.boundingBox();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };

  const long = Array.from({ length: 2000 }, (_, i) => `linha ${i}: ação completa`).join("\n");
  await ask(long);
  assert.deepEqual(calls, ["Cota", "Gratis"], "429 no 1º modelo leva ao 2º da mesma chave, sem chamar a paga");
  assert(!("max_tokens" in sent), "no automático, nenhum teto é enviado");
  assert.doesNotMatch(await answered(page).last().innerText(), TELEMETRY);
  const route = async () => (await openDetails(page)).getByTestId("rota").innerText();
  const footer = await route();
  assert.match(footer, /^Chat · Usando: Gratuita \/ Gratis · opt-2 · \d+\.\d\ss$/);
  report(`Rotação na mesma chave: 429 em "Cota", respondido por "${footer}"; a chave Paga, 1ª da fila, não foi chamada; sem max_tokens no automático`);
  await seen("Copiado!", () => page.getByLabel("Copiar mensagem").last().click());
  await page.getByLabel("Mensagem", { exact: true }).click();
  await device.shell("input keyevent 279"); // colar, pela área de transferência do Android
  await page.waitForTimeout(1500);
  assert.equal(await page.getByLabel("Mensagem", { exact: true }).inputValue(), long, "o texto colado difere da mensagem");
  report(`Copiar mensagem: ${long.length} caracteres e ${long.split("\n").length} linhas, coladas idênticas pela área de transferência do Android`);
  await page.getByLabel("Mensagem", { exact: true }).fill("");

  const field = page.getByLabel("Mensagem", { exact: true });
  await field.click();
  await device.shell("input text linha1");
  await device.shell("input keyevent 66"); // Enter do teclado do Android
  await device.shell("input text linha2");
  await page.waitForTimeout(1000);
  assert.equal(await field.inputValue(), "linha1\nlinha2", "Enter deve só quebrar a linha");
  assert.equal(calls.length, 2, "Enter não pode enviar");
  await field.fill("");
  report("Enter do teclado quebra a linha e não envia");

  await ask("mande as entregas");
  await seen("Copiado!", () => tap(page.getByLabel("Mensagem para copiar")));
  await field.click();
  await device.shell("input keyevent 279");
  await page.waitForTimeout(800);
  assert.equal(await field.inputValue(), "Olá! Sua encomenda chegou.\nPode retirar até as 18h.");
  await field.fill("");
  for (const name of ["proposta.pdf", "vendas.xlsx", "logo.png", "notas.jsx", "kit.zip"]) {
    await seen("Salvo em Downloads/Neura AI", () => page.getByRole("button", { name: `Baixar ${name}` }).click());
    await page.waitForTimeout(2200); // o aviso some antes do próximo
  }
  const downloads = "/sdcard/Download/Neura AI";
  const magic = async (name) => (await device.shell(`head -c 4 '${downloads}/${name}' | xxd -p`)).toString().trim();
  assert.deepEqual(await Promise.all(["proposta.pdf", "vendas.xlsx", "logo.png", "kit.zip"].map(magic)), ["25504446", "504b0304", "89504e47", "504b0304"]);
  assert.match((await device.shell(`cat '${downloads}/notas.jsx'`)).toString(), /export const nota = 1;/);
  const kit = (await device.shell(`unzip -l '${downloads}/kit.zip'`)).toString();
  assert.deepEqual(kit.match(/\S+\.(pdf|xlsx|png|jsx)$/gm)?.sort(), ["logo.png", "notas.jsx", "proposta.pdf", "vendas.xlsx"], kit);
  report("Balão copia com um toque; PDF, XLSX, PNG, JSX e ZIP salvos em Downloads/Neura AI com o formato certo");
  await shot("8-arquivos");

  for (const [name, expected] of [
    ["contrato.pdf", /PDF de 2 páginas[\s\S]*pagina 2: valor de R\$ 1\.234,00/],
    ["relatorio.docx", /documento Word[\s\S]*Março \| 30/],
    ["vendas.xlsx", /planilha Excel[\s\S]*"Café, moído",10\.5,2026-12-23/],
    ["projeto.zip", /src\/main\.py[\s\S]*print\("olá"\)/],
    ["escaneado.pdf", "image_url"],
  ]) {
    // conteúdo, e não caminho: o arquivo está no computador, e o app, no aparelho
    await page.getByLabel("Arquivo", { exact: true }).setInputFiles({ name, mimeType: "application/octet-stream", buffer: fs.readFileSync(new URL(`fixtures/${name}`, import.meta.url)) });
    await page.getByLabel("Remover anexo").or(page.getByRole("alert")).waitFor();
    await ask(`resuma ${name}`);
    if (typeof expected === "string") assert.equal(received[1]?.type, expected);
    else assert.match(received, expected);
  }
  report("Anexos: PDF, PDF digitalizado (como imagem), Word, Excel e ZIP lidos no aparelho e enviados à IA");
  await shot("9-anexos");

  // rota fixada, 503 com uma só repetição, revalidação e fila esgotada
  const since = () => calls.splice(0);
  since();
  await ask("continua no que respondeu?");
  assert.deepEqual(since(), ["Gratis"], "o modelo que falhou não pode ser chamado de novo");
  assert.equal(await (await openDetails(page)).getByLabel("Tentativas").count(), 0, "a falha anterior não aparece na resposta seguinte");
  down = 503;
  await openDetails(page);
  await tap(page.getByRole("button", { name: "Revalidar opção 1" }));
  await page.getByText("Opção 1 ainda falha (HTTP 503)").waitFor();
  assert.deepEqual(since(), ["Cota"]);
  await page.getByRole("button", { name: /^Modelo ativo/ }).click();
  const active = page.getByRole("region", { name: "Rota ativa" });
  assert.match(await active.innerText(), /Ativo: Gratuita \/ Gratis[\s\S]*A opção 1, Gratuita \/ Cota, falhou/);
  await page.waitForTimeout(500);
  await shot("9b-rota");
  await active.getByText("Voltar ao topo da fila").click();
  await active.waitFor({ state: "detached" });
  await page.getByLabel("Fechar", { exact: true }).or(page.getByText("Fechar", { exact: true })).first().click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await ask("e com 503?");
  assert.deepEqual(since(), ["Cota", "Cota", "Gratis"], "503: uma repetição e segue");
  assert.match(await (await openDetails(page)).getByLabel("Tentativas").innerText(), /^Gratuita opt-1 \(Cota\): HTTP 503: The model is overloaded \(2 tentativas\)$/);
  allDown = true;
  await page.getByLabel("Mensagem", { exact: true }).fill("todas fora");
  await page.getByLabel("Enviar").click();
  const failed = page.locator('[data-testid="resposta"][data-status="error"]');
  await failed.getByText("Nenhuma IA conseguiu responder agora").waitFor();
  assert.doesNotMatch(await failed.innerText(), TELEMETRY);
  await page.getByLabel("Enviar").waitFor({ timeout: 3000 }); // o botão de parar sumiu
  assert.equal(await page.getByText(/^Tentando/).count(), 0);
  assert.equal(await (await openDetails(page)).getByRole("listitem").count(), 2);
  assert.deepEqual(since(), ["Gratis", "Cota", "Cota"], "a fila é percorrida uma vez só");
  allDown = false;
  await ask("voltou?");
  assert.deepEqual(since(), ["Cota", "Cota", "Gratis"], "depois de esgotar, recomeça do topo");
  down = 0;
  await openDetails(page);
  await tap(page.getByRole("button", { name: "Revalidar opção 1" }));
  await page.getByText("Opção 1 respondeu: voltou a Cota").waitFor();
  since();
  await ask("quem responde agora?");
  assert.deepEqual(since(), ["Cota"]);
  down = 429;
  report("Rota fixada: quem respondeu continua; 503 repete uma vez e avança; fila esgotada encerra com um aviso curto; os erros ficam só em Detalhes, sem passar para outra mensagem; Revalidar opção 1 volta ao topo");

  const mode = async (name) => {
    await page.getByRole("button", { name: /^Modo do chat/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
  };
  await mode("Code");
  await ask("crie uma tela");
  assert.match(await route(), /^Code · Usando: Gratuita \/ Gratis/);
  const card = page.getByLabel("Preview da interface");
  const frame = card.frameLocator("iframe");
  await page.waitForTimeout(800); // rolagem até a resposta
  // longe da barra de mensagem, que cobre o fim da tela
  await card.locator("iframe").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await frame.getByText("Cliques: 0").click();
  await frame.getByText("Cliques: 1").waitFor();
  const isolation = await frame.locator("body").evaluate(() => {
    const attempt = (fn) => {
      try {
        return String(fn());
      } catch (e) {
        return e.name;
      }
    };
    return { origin: self.origin, app: attempt(() => parent.localStorage.length), ponte: typeof window.androidBridge };
  });
  assert.deepEqual(isolation, { origin: "null", app: "SecurityError", ponte: "undefined" });
  await page.waitForTimeout(800);
  await shot("10-preview");
  await card.getByRole("tab", { name: "Mapeamento" }).click();
  await card.getByText("JSON", { exact: true }).click();
  const map = JSON.parse(await card.locator("pre").innerText());
  assert.deepEqual(map.componentes.map((c) => [c.nome, c.quantidade ?? 1]), [["App", 1], ["Cartao", 2], ["Button", 1]]);
  await shot("11-mapeamento");
  await seen("Copiado!", () => card.getByText("Copiar Pacote p/ Arena").click());
  report("Preview React isolado (sem acesso às chaves nem à ponte nativa), mapeamento e pacote p/ Arena funcionam no WebView");

  await mode("Chatbot");
  await ask("Gere uma imagem de um gato");
  assert.match(await route(), /^Imagem · Usando: Pintora \/ Quadro/);
  await page.getByAltText("Imagem gerada pela IA").waitFor();
  await seen("Imagem salva na galeria", () => page.getByText("Salvar imagem").click());
  const saved = (await device.shell("content query --uri content://media/external/images/media --projection relative_path:_display_name:_size:is_pending")).toString();
  assert.match(saved, /relative_path=Pictures\/Neura AI\/, _display_name=neura-ai-[\d-]+\.png, _size=70, is_pending=0/);
  report("Imagem gerada aparece no chat e foi salva em Imagens/Neura AI");
  await seen("Copiado!", () => tap(answered(page).last().getByRole("button", { name: "Copiar", exact: true })));
  assert.equal((await device.shell("run-as inc.smartai.assistente sh -c 'head -c 4 cache/copiadas/*.png | xxd -p'")).toString().trim(), "89504e47");
  report("Copiar põe a imagem gerada na área de transferência do Android");
  await shot("12-imagem");

  await mode("Áudio");
  await ask("bom dia");
  await page.waitForFunction(() => document.querySelector("audio")?.duration === 1);
  report("Modo Áudio / Voz: resposta em texto e em voz, tocável no WebView");
  await mode("Video");
  await ask("um gato no telhado");
  await page.getByText(/a resposta é um roteiro/).waitFor();
  report("Video Creator sem modelo de vídeo: roteiro com aviso");
  await shot("13-modos");
} catch (e) {
  await shot("erro").catch(() => undefined);
  const log = execSync(`adb logcat -d -t 400 | grep -v "To native\|methodData" | grep -iE "capacitor|chromium|AndroidRuntime|${PKG}" | tail -25 || true`).toString();
  console.log(`::error title=E2E Android::${`${e.stack.slice(0, 1500)}\n${log}`.slice(0, 3500).replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}`);
  process.exitCode = 1;
} finally {
  fake.close();
  fake.closeAllConnections();
  await device.close();
}
